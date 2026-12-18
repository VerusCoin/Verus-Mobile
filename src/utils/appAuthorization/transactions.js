import BigNumber from 'bignumber.js';
import {ContentMultiMap} from 'verus-typescript-primitives';
import {ECPair, Transaction, networks} from '@bitgo/utxo-lib';
import {normalizeIdentityKeyID} from 'verusid-ts-client';

import store from '../../store';
import {getIdentity} from '../api/channels/verusid/requests/getIdentity';
import {getTransaction} from '../api/channels/vrpc/callCreators';
import {
  getUpdatableIdentity,
  createUpdateIdentityTxWithUtxos,
} from '../api/channels/verusid/requests/updateIdentity';
import {getSpendableUtxos} from '../api/channels/vrpc/requests/getAddressUtxos';
import {buildModifiedIdentity} from '../identityManagement/identityDefinition';
import {assertIdentityFundingSource} from '../identityManagement/identityFunds';
import {
  captureIdentityUpdateContext,
  getIdentityUpdateLockContext,
  submitReviewedIdentityUpdate,
} from '../identityUpdate/verifiedSubmission';
import {CoinDirectory} from '../CoinData/CoinDirectory';
import VrpcProvider from '../vrpc/vrpcInterface';
import {requestPrivKey} from '../auth/authBox';
import {
  confirmVerifiedClaimFees,
  verifiedClaimFees,
} from '../spendableKey/reviewFees';
import {
  assertIndependentIdentityControl,
  walletAuthorizationKeys,
} from './controls';
import {
  assertAuthorizationContext,
  captureAuthorizationContext,
  updateAuthorizationJob,
  watchAuthorizationJobs,
} from './jobs';
import {rpcResult} from './identityState';
import {authorizationFee, prepareAuthorizationGiftFunding} from './funding';
import {satsToCoins} from '../math';

export const AUTHORIZATION_MIN_CONFIRMATIONS = 1;

// All the SDK's builders say when the node declines to fund an update. The
// node's own reason, usually insufficient funds, does not come back with it.
const FUNDING_FAILURE = /fund raw transaction/i;

/** Share exact, verified fees with the review screen without exposing raw plans. */
export const confirmAuthorizationFees = async (
  transactions,
  details,
  context,
) => {
  assertAuthorizationContext(context);

  const currencyName = currency => {
    try {
      const coin = CoinDirectory.getBasicCoinObj(currency);
      return coin.display_ticker || coin.id;
    } catch (_) {
      return currency;
    }
  };

  const allocation = details.giftAllocation;
  const fundingDescription = allocation
    ? '\n\nGift funds after fees:\n' +
      [
        `${allocation.reserve.coins} ${currencyName(
          allocation.currency,
        )} reserved at ${allocation.reserve.identityID} for removing access.`,
        ...allocation.storage.map(
          item =>
            `${item.coins} ${currencyName(allocation.currency)} to ${
              item.identityID
            } for app storage.`,
        ),
      ].join('\n')
    : '';

  const approved = context.confirmFees
    ? await context.confirmFees({
        type: details.type,
        identityID: details.identityID,
        systemID: details.systemID,
        transactionCount: transactions.length,
        ...(details.paidFromGift ? {paidFromGift: true} : {}),
        ...(details.giftAllocation
          ? {giftAllocation: details.giftAllocation}
          : {}),
        fees: verifiedClaimFees(transactions).map(fee => ({
          ...fee,
          ticker: currencyName(fee.currency),
        })),
      })
    : await confirmVerifiedClaimFees({transactions}, currencyName, {
        title: 'Confirm network fee',
        actionLabel: 'Continue',
        description:
          (details.paidFromGift
            ? 'This single transaction transfers the gift, sets up shared storage, and records app access. Its network fee is paid from the gift funds.'
            : 'This verified network fee will be paid from your wallet or selected identity funds.') +
          fundingDescription,
      });

  // A screen can disappear or switch wallets while its fee review is open.
  assertAuthorizationContext(context);
  return approved === true;
};

// Whether the endpoint's active chain holds the saved transaction. A mempool
// acknowledgement alone cannot establish inclusion: the node reports
// confirmations only for a transaction in a block of its active chain. With
// `checkExpiry`, a transaction the node does not know is `expired` once the
// chain has passed its last valid block, and `missing` until then.
export const getAuthorizationTransactionStatus = async (
  receipt,
  options,
  {checkExpiry = false} = {},
) => {
  const context = captureAuthorizationContext(options);
  assertAuthorizationContext(context);
  if (!receipt?.systemId || !receipt.txid)
    throw new Error('The saved authorization transaction is incomplete.');

  const coin = CoinDirectory.getBasicCoinObj(receipt.systemId);
  if (coin?.system_id !== receipt.systemId || !coin.vrpc_endpoints?.[0]) {
    throw new Error(
      'The saved authorization transaction belongs to an unsupported network.',
    );
  }

  VrpcProvider.initEndpoint(receipt.systemId, coin.vrpc_endpoints[0]);
  const response = await getTransaction(receipt.systemId, receipt.txid, 1);

  if (response?.error?.code === -5) {
    if (checkExpiry && receipt.expiryHeight > 0) {
      const tip = await getIdentityUpdateLockContext(
        captureIdentityUpdateContext({...context, systemId: receipt.systemId}),
      );
      if (tip.nextBlockHeight > receipt.expiryHeight) {
        // Check absence again after reading the tip. The transaction could
        // have been mined in its last valid block between the two reads.
        const status = await getAuthorizationTransactionStatus(
          receipt,
          context,
        );
        return status === 'missing' ? 'expired' : status;
      }
    }
    return 'missing';
  }

  const transaction = rpcResult(response);
  if (
    !Number.isSafeInteger(transaction.confirmations) ||
    transaction.confirmations < AUTHORIZATION_MIN_CONFIRMATIONS
  )
    return 'pending';

  if (
    transaction.txid !== receipt.txid ||
    Transaction.fromHex(transaction.hex, networks.verus).getId() !==
      receipt.txid
  ) {
    throw new Error(
      'The confirmed transaction does not match the saved authorization update.',
    );
  }

  return 'confirmed';
};

export const confirmAuthorizationTransaction = async (receipt, options) =>
  (await getAuthorizationTransactionStatus(receipt, options)) === 'confirmed';

/**
 * Open every private key an update needs: its signing identities, the wallet
 * keys approved for shared storage, and any gift donor key. The caller clears
 * the returned list.
 */
export const collectAuthorizationSigningKeys = async (options, context) => {
  const {identityID, systemID} = options;
  const coin = CoinDirectory.getBasicCoinObj(systemID);
  const keyMap = new Map();

  try {
    const signingIdentities = options.updates
      ? options.signingIdentities || []
      : [
          options.signingIdentity || {identityID, systemID},
          ...(options.signingIdentities || []),
        ];
    const seen = new Set();
    for (const signingIdentity of signingIdentities) {
      const binding = `${signingIdentity.systemID}:${signingIdentity.identityID}`;
      if (seen.has(binding)) continue;
      seen.add(binding);
      // Await the complete check before using any collected key.
      await assertIndependentIdentityControl(
        signingIdentity,
        context,
        key => {
          keyMap.set(
            normalizeIdentityKeyID(key.getPublicKeyBuffer()),
            key.toWIF(),
          );
        },
      );
    }

    // Shared storage can use a different wallet key from the user identity.
    // Match the private key to the storage key approved during review.
    const candidates = walletAuthorizationKeys(
      store.getState().authentication.activeAccount,
      !!coin.testnet,
    );
    for (const keyID of options.signingKeyIDs || []) {
      if (keyMap.has(keyID)) continue;
      const candidate = candidates.find(key => key.keyID === keyID);
      if (!candidate)
        throw new Error(
          'The selected storage signing key is unavailable in this profile.',
        );
      const wif = await requestPrivKey(
        candidate.coin.id,
        candidate.channel,
        context,
      );
      assertAuthorizationContext(context);
      const pair = ECPair.fromWIF(
        wif,
        networks[candidate.coin.bitgojs_network_key],
      );
      if (normalizeIdentityKeyID(pair.getPublicKeyBuffer()) !== keyID) {
        throw new Error(
          'The storage private key does not match the approved wallet key.',
        );
      }
      keyMap.set(keyID, pair.toWIF());
    }

    for (const wif of options.donorKeys || []) {
      const pair = ECPair.fromWIF(wif, networks.verus);
      keyMap.set(
        normalizeIdentityKeyID(pair.getPublicKeyBuffer()),
        pair.toWIF(),
      );
    }

    if (!keyMap.size)
      throw new Error('No usable signing keys for this identity.');
    return [...keyMap.values()];
  } finally {
    keyMap.clear();
  }
};

/**
 * Build, fee-review, sign and broadcast one identity update for a job.
 *
 * No signed transaction is stored. Once the bytes were handed to the network,
 * one unconditional write adds `{txid, systemId, expiryHeight}` to the job's
 * receipts. A definite node rejection records nothing.
 *
 * `job` is the caller's current copy of the job, `options.signingKeys` keys it
 * has already opened, and `options.reviewedIdentities` identity revisions it
 * has just read. The last two are loaded here when omitted.
 *
 * Without a job nothing is saved: the update is reviewed, sent once and its
 * transaction ID returned. Access removal uses that form.
 */
export const submitAuthorizationUpdate = async (
  job,
  options,
  requestContext,
) => {
  const context = captureAuthorizationContext(requestContext);
  const {identityID, systemID, contentmultimap, changes, beforeSend} = options;
  const coin = CoinDirectory.getBasicCoinObj(systemID);
  if (!coin?.vrpc_endpoints?.[0])
    throw new Error('Unsupported authorization identity chain.');
  VrpcProvider.initEndpoint(systemID, coin.vrpc_endpoints[0]);
  if (job && systemID !== job.systemId) {
    const remote = VrpcProvider.getVerusIdInterface(systemID).interface;
    const info = rpcResult(await remote.getInfo());
    if (info.chainid !== systemID)
      throw new Error('The endpoint is on a different storage system.');
  }

  // Verify monetary inputs against the payer independently of the address
  // index. Gift change is distributed to the recipients approved in review.
  const checkFundingSource = (built, expectedChange) => {
    let payer = built.fundingApproval?.changeAddress;
    if (
      !payer ||
      !built.utxos?.length ||
      (expectedChange && payer !== expectedChange)
    ) {
      throw new Error(
        'The update does not match the reviewed funding source and change address.',
      );
    }

    if (options.sweepFunding) {
      const donor = ECPair.fromWIF(options.donorKeys[0], networks.verus);
      payer = donor.getAddress();

      const walletKeys = walletAuthorizationKeys(
        store.getState().authentication.activeAccount,
        !!coin.testnet,
      );
      const donorKeyID = normalizeIdentityKeyID(payer);
      if (walletKeys.some(key => key.keyID === donorKeyID)) {
        throw new Error(
          'A wallet-owned address cannot fund an authorization as a gift.',
        );
      }
    }

    return assertIdentityFundingSource(built, systemID, payer);
  };

  const definitions = options.updates || [
    {identityID, changes, contentmultimap},
  ];
  const updates = await Promise.all(
    definitions.map(async definition => {
      // A revision the caller has just read is used as it is. The checks
      // before signing pin every identity outpoint again.
      const current =
        options.reviewedIdentities?.find(
          reviewed =>
            reviewed.systemID === systemID &&
            reviewed.identity.identityaddress === definition.identityID,
        ) || rpcResult(await getIdentity(systemID, definition.identityID));
      if (
        definition.reviewedRevision &&
        (current.txid !== definition.reviewedRevision.txid ||
          current.vout !== definition.reviewedRevision.vout)
      ) {
        throw new Error(
          'An identity changed after authorization review. Review it again.',
        );
      }

      const {tx, identity} = await getUpdatableIdentity(systemID, current);
      const updated = definition.changes
        ? buildModifiedIdentity(identity, definition.changes)
        : identity;

      // Keep only the reviewed receiving address. Additional private
      // addresses would leave part of the gift under donor control.
      if (definition.replacePrivateAddresses) {
        updated.privateAddresses = updated.privateAddresses.slice(0, 1);
      }

      // This transaction carries only the content operations approved in review.
      updated.clearContentMultiMap();
      if (definition.contentmultimap) {
        updated.contentMultiMap = ContentMultiMap.fromJson(
          definition.contentmultimap,
        );
      }

      return {
        identity: updated,
        rawIdentityTransaction: tx,
        identityTransactionHeight: current.blockheight,
      };
    }),
  );

  // Opened keys never outlive this call, whoever opened them.
  const keys = options.signingKeys || [];
  try {
    if (!options.signingKeys) {
      keys.push(...(await collectAuthorizationSigningKeys(options, context)));
    }

    let utxos = options.fundingUtxos;
    const giftFunding = options.sweepFunding
      ? prepareAuthorizationGiftFunding(
          updates,
          options.giftFunding,
          utxos,
          systemID,
        )
      : null;

    let changeAddress = giftFunding?.changeAddress;
    // Why the wallet's own funds cannot pay, in amounts the user can act on.
    let describeShortfall;
    if (!giftFunding) {
      // An update has one change output. Pick one payer with sufficient funds
      // of its own, so a fee never moves another address's remaining balance.
      const addresses = new Set([options.changeAddress || identityID, identityID]);
      if (job?.selectedIdentity?.systemID === systemID) {
        addresses.add(job.selectedIdentity.identityID);
      }

      for (const wif of keys) {
        addresses.add(ECPair.fromWIF(wif, networks.verus).getAddress());
      }

      const available = await getSpendableUtxos(systemID, systemID, [
        ...addresses,
      ]);

      // Use the preferred address (including a gift's removal reserve) when
      // it can pay. Let the builder try the largest balance if the estimate
      // differs from the node's fee. Verified scripts determine the final payer.
      const estimatedFee = authorizationFee(updates, 0, 1);
      let largestBalance = 0;
      for (const address of addresses) {
        const inputs = available.filter(input => input.address === address);
        const balance = inputs.reduce(
          (sum, input) => sum + Number(input.satoshis), 0,
        );

        if (balance > largestBalance) {
          largestBalance = balance;
          changeAddress = address;
          utxos = inputs;
        }
        if (balance >= estimatedFee) break;
      }

      // One address pays the whole fee. Name the amounts and where funds can
      // be sent: the identity being updated, or the wallet's own address.
      const ticker = coin.display_ticker || coin.id;
      const coins = atomic => satsToCoins(BigNumber(atomic)).toString();
      describeShortfall = () => {
        const held = !largestBalance
          ? `It needs about ${coins(estimatedFee)} ${ticker} at one address, and none of the eligible addresses holds any.`
          : largestBalance < estimatedFee
          ? `It needs about ${coins(estimatedFee)} ${ticker} at one address, and the most any eligible address holds is ${coins(largestBalance)} ${ticker} (${changeAddress}).`
          : `The network asked for more than the ${coins(largestBalance)} ${ticker} held at ${changeAddress}.`;

        return Object.assign(
          new Error(
            `Not enough ${ticker} to pay the network fee for this update. ${held} Funds held by your other identities and addresses cannot pay this fee. Send ${ticker} to ${[
              ...addresses,
            ].join(' or ')}, wait for it to confirm, then review the fee again.`,
          ),
          {code: 'AUTHORIZATION_FEE_UNFUNDED'},
        );
      };
      if (!changeAddress) throw describeShortfall();
    }

    let built;
    try {
      built = options.updates
        ? await VrpcProvider.getVerusIdInterface(
            systemID,
          ).createUpdateIdentitiesTransaction(updates, changeAddress, utxos, {
            chainIAddr: systemID,
            parseVdxfObjects: true,
            isTestnet: !!coin.testnet,
            useAllFundingInputs: options.sweepFunding === true,
            ...(giftFunding
              ? {
                  currencyTransferOutputs: giftFunding.currencyTransferOutputs,
                  nativeFee: giftFunding.nativeFee,
                }
              : {}),
          })
        : await createUpdateIdentityTxWithUtxos({
            systemId: systemID,
            identity: updates[0].identity,
            changeAaddr: changeAddress,
            rawIdTx: updates[0].rawIdentityTransaction,
            idHeight: updates[0].identityTransactionHeight,
            utxos,
            isTestnet: !!coin.testnet,
          });
    } catch (error) {
      // The builder reports only that the node could not fund the update.
      // That is a shortfall whenever the payer it tried holds less than the
      // estimate; any other failure keeps its own message.
      if (describeShortfall && FUNDING_FAILURE.test(error?.message || '')) {
        throw describeShortfall();
      }
      throw error;
    }

    // The verified SDK receipt distinguishes monetary inputs from the
    // zero-valued definitions that sign for the identities being updated.
    const monetaryInputs = checkFundingSource(built, changeAddress);
    const unsigned = Transaction.fromHex(built.hex, networks.verus);

    if (giftFunding) {
      // The builder verifies the source outputs. Check the total paid and fee
      // against the planned gift allocation before showing the fee review.
      const paid = unsigned.outs.reduce(
        (sum, output) => sum + output.value,
        0,
      );
      if (
        !Number.isSafeInteger(paid) ||
        String(paid) !== giftFunding.allocatedAtomic ||
        built.fundingApproval.nativeFee !== giftFunding.nativeFee
      ) {
        throw new Error(
          'The verified gift balance changed. Review the gift funding again.',
        );
      }
    }

    const approved = await confirmAuthorizationFees(
      [
        {
          type: 'identity',
          systemId: systemID,
          txHex: built.hex,
          inputs: built.utxos,
          fundingApproval: built.fundingApproval,
        },
      ],
      {
        type:
          options.feeType || (options.updates ? 'authorization' : 'removal'),
        identityID,
        systemID,
        paidFromGift: options.sweepFunding === true,
        giftAllocation: giftFunding?.allocation,
      },
      context,
    );
    if (!approved)
      throw Object.assign(
        new Error('Authorization update cancelled before signing.'),
        {code: 'AUTHORIZATION_FEES_DECLINED'},
      );

    // The one write of a submission, bound to the session alone: no policy
    // may refuse to record a transaction that was already broadcast.
    const record = txid =>
      updateAuthorizationJob(
        job.id,
        current => ({
          ...current,
          receipts: [
            ...(current.receipts || []).filter(
              receipt => receipt.systemId !== systemID,
            ),
            {txid, systemId: systemID, expiryHeight: unsigned.expiryHeight},
          ],
        }),
        {sessionScope: context.sessionScope, network: context.network},
      );

    let txid;
    try {
      ({txid} = await submitReviewedIdentityUpdate({
        built,
        context: captureIdentityUpdateContext({
          sessionScope: context.sessionScope,
          signal: context.signal,
          systemId: systemID,
          assertActive: () => assertAuthorizationContext(context),
        }),
        // Only definition inputs may need both the wallet and donor keys.
        getKeys: async () => built.utxos.map(input =>
          giftFunding && monetaryInputs.has(input) ? [options.donorKeys[0]] : keys,
        ),
        beforeSend: async () => {
          await beforeSend?.();
          assertAuthorizationContext(context);
          // Chain reads can outlast the signed deadline. Nothing is read
          // between this check and the handoff, so every recorded transaction
          // was handed over before the deadline.
          if (job && !(Date.now() < job.expiryTime * 1000))
            throw new Error('The authorization request has expired.');
        },
      }));
    } catch (error) {
      if (!error?.submitted || (!job && !error.nodeRejected)) throw error;
      if (error.nodeRejected) {
        throw new Error(
          `The network rejected the transaction, so nothing was sent: ${error.rejection}`,
        );
      }
      // The bytes may have reached the network. Record the transaction so it
      // is waited for until it confirms or expires.
      try {
        await record(error.txid);
        watchAuthorizationJobs(context);
      } catch (_) {
        // The delivery failure below already tells the user what happened.
      }
      throw error;
    }

    if (!job) return {txid};

    try {
      const recorded = await record(txid);
      watchAuthorizationJobs(context);
      return {txid, job: recorded};
    } catch (error) {
      throw Object.assign(error, {submitted: true, txid});
    }
  } finally {
    keys.length = 0;
  }
};

/** One reviewed removal update, sent once and never saved. Returns its txid. */
export const submitAccessRemoval = async (options, context) =>
  (
    await submitAuthorizationUpdate(
      null,
      {...options, feeType: 'removal'},
      context,
    )
  ).txid;
