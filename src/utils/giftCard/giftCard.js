import BigNumber from 'bignumber.js';
import {
  assertIdentityFundingSource,
  identityOutputAmounts,
  isEmptyIdentityMetadata,
} from '../identityManagement/identityFunds';
import {captureIdentityUpdateContext, assertIdentityUpdateContext, validateIdentityUpdateContext, inspectIdentityUpdateContext} from '../identityUpdate/verifiedSubmission';
import {Buffer} from 'buffer';
import {entropyToMnemonic} from 'bip39';
import {v4 as uuidv4} from 'uuid';
import {
  CreateWalletBackupDetails,
  CreateWalletBackupDetailsOrdinalVDXFObject,
  GenericRequest,
  SpendableKeyDetails,
  SpendableKeyDetailsOrdinalVDXFObject,
} from 'verus-typescript-primitives';
import {ECPair, Transaction, networks, smarttxs} from '@bitgo/utxo-lib';
import {VerusIdInterface} from 'verusid-ts-client';
import {randomBytes} from '../crypto/randomBytes';
import {
  SEED_DETAILS_ENCRYPTION_ITERS_LOW,
  buildSeedDetails,
} from '../seedDetails/seedDetails';
import {
  SPENDABLE_KEY_CLAIM_FEE_COINS,
  SPENDABLE_KEY_CLAIM_FEE_SATS,
  SPENDABLE_KEY_CLAIM_IDENTITY_SWEEP_FEE_COINS,
  SPENDABLE_KEY_CLAIM_IDENTITY_SWEEP_FEE_SATS,
  SPENDABLE_KEY_CLAIM_NON_NATIVE_FEE_SATS,
  deriveSpendableKeyAddresses,
  discoverSpendableKeyAddressClaims,
  spendableKeyDetailsOrdinalToMnemonic,
  spendableKeyDetailsRequiresPassword,
} from '../spendableKey/spendableKey';
import {coinsToSats, satsToCoins} from '../math';
import {VRPC} from '../constants/intervalConstants';
import {
  fundRawTransaction,
  getBlock,
  getBlockHash,
  getAddressMempool,
  getAddressUtxos,
  getInfo,
  getFundingPrevouts,
  getSpendableUtxos,
  getUsedUtxos,
  getSignedFundingUtxos,
  isSupportedFundingUtxo,
  getTransaction,
} from '../api/channels/vrpc/callCreators';
import {getIdentity} from '../api/channels/verusid/callCreators';
import {
  createUpdateIdentityTxWithUtxos,
  createUpdateIdentityWithCurrencyTransferTx,
  extractIdOutputFromTx,
  getUpdatableIdentity,
  signUpdateIdentityTx,
} from '../api/channels/verusid/requests/updateIdentity';
import {requestPrivKey} from '../auth/authBox';
import {
  broadcastPendingTransactions,
  createPendingBroadcast,
  createPendingBroadcastTransaction,
  loadMatchingPendingBroadcast,
  verifyPendingIdentityFunding,
  verifyPendingIdentityFundingAtActiveHeight,
} from '../spendableKey/durableBroadcast';
import {
  assertGiftIdentitySupported,
  checkGiftFundingFees,
  getCurrencyDisplay,
  getIdentityFromResult,
  getIdentityPrimaryAddresses,
  toCurrencyTransferOutputs,
  toTransferDestination,
} from '../spendableKey/claimHelpers';

const {getFundedTxBuilder, validateFundedCurrencyTransfer} = smarttxs;

export const GIFT_CARD_STORAGE_VERSION = 1;
export const GIFT_CARD_STATUS_NEW = 'new';
export const GIFT_CARD_STATUS_FUNDED = 'funded';
export const GIFT_CARD_STATUS_REDEEMED = 'redeemed';
export const GIFT_CARD_FUNDING_FUNDS = 'funds';
export const GIFT_CARD_FUNDING_IDENTITY = 'identity';
export const GIFT_CARD_FUNDING_BOTH = 'both';
export const GIFT_CARD_FUNDING_STATUS_PENDING = 'pending';
export const GIFT_CARD_FUNDING_STATUS_CONFIRMED = 'confirmed';
export const GIFT_CARD_SHARE_ATTEMPT_TIMEOUT_MS = 10 * 60 * 1000;
export const GIFT_CARD_SHARE_IN_PROGRESS_MESSAGE =
  'Gift card sharing is in progress. Wait for it to finish before funding.';
export const GIFT_CARD_REDEEMED_SHARE_MESSAGE =
  'Claimed gift cards cannot be shared.';

const DEFAULT_LABEL = 'Gift Card';
const getUtxoKey = utxo => `${utxo.txid}:${utxo.outputIndex}`;

const uniqueUtxos = utxos => {
  const seen = new Set();
  const unique = [];

  for (const utxo of utxos || []) {
    const key = getUtxoKey(utxo);

    if (!seen.has(key)) {
      seen.add(key);
      unique.push(utxo);
    }
  }

  return unique;
};

const excludeUtxos = (utxos, excludedUtxos = []) => {
  const excludedKeys = new Set(excludedUtxos.map(getUtxoKey));

  return uniqueUtxos(utxos).filter(
    utxo => !excludedKeys.has(getUtxoKey(utxo)),
  );
};

const selectUtxosForAmount = (
  utxos,
  amountSats,
  getUtxoSats = utxo => BigNumber(utxo.satoshis || 0),
) => {
  if (BigNumber(amountSats).isLessThanOrEqualTo(0)) {
    return [];
  }

  const selected = [];
  let total = BigNumber(0);

  for (const utxo of utxos || []) {
    selected.push(utxo);
    total = total.plus(getUtxoSats(utxo));

    if (total.isGreaterThanOrEqualTo(amountSats)) {
      return selected;
    }
  }

  return null;
};

const getUtxoNativeSatoshis = (systemId, utxo) => {
  const nativeSats = BigNumber(utxo?.satoshis || 0);

  if (nativeSats.isGreaterThan(0)) return nativeSats;

  const nativeCurrencyValue = (utxo?.currencyvalues || {})[systemId];

  return nativeCurrencyValue == null
    ? BigNumber(0)
    : coinsToSats(BigNumber(nativeCurrencyValue));
};

const isSpendableUtxo = utxo => {
  return utxo?.isspendable === true || utxo?.isspendable === 1;
};

const isNativeFeeUtxo = systemId => utxo => {
  return (
    isSpendableUtxo(utxo) &&
    getUtxoNativeSatoshis(systemId, utxo).isGreaterThan(0)
  );
};

const getNativeBalance = (systemId, utxos = []) => {
  return (utxos || []).reduce((total, utxo) => {
    return total.plus(getUtxoNativeSatoshis(systemId, utxo));
  }, BigNumber(0));
};

const getIdentityFeeUtxos = (
  systemId,
  identity,
  feeSats,
  nativeSatsAvailable = BigNumber(0),
  excludedUtxos = [],
) => {
  const feeCandidates = excludeUtxos(
    identity?.utxos || [],
    excludedUtxos,
  ).filter(
    isNativeFeeUtxo(systemId),
  );
  const requiredFeeSats = BigNumber(feeSats)
    .minus(nativeSatsAvailable)
    .integerValue(BigNumber.ROUND_CEIL);

  return selectUtxosForAmount(
    feeCandidates,
    requiredFeeSats,
    utxo => getUtxoNativeSatoshis(systemId, utxo),
  );
};

const getTransferDestinationKey = address => {
  return address.getAddressString();
};

const getGiftCardId = requestBufferString => {
  // Good enough for a local id; this is not used as a cryptographic commitment.
  return `${Date.now()}-${requestBufferString.slice(0, 16)}`;
};

const hasNegativeCurrencyValue = currencyValues => {
  return Object.values(currencyValues || {}).some(value =>
    BigNumber(value || 0).isLessThan(0),
  );
};

const isClaimDelta = delta => {
  if (!delta) return false;

  if (delta.satoshis != null || delta.currencyvalues != null) {
    return (
      BigNumber(delta.satoshis || 0).isLessThan(0) ||
      hasNegativeCurrencyValue(delta.currencyvalues)
    );
  }

  return delta.sent?.outputs != null;
};

const getDeltaTime = delta => {
  const blocktime = Number(delta?.blocktime);

  if (!Number.isFinite(blocktime) || blocktime <= 0) return null;

  return blocktime < 10000000000 ? blocktime * 1000 : blocktime;
};

const compareClaimDeltas = (a, b) => {
  const aTime = getDeltaTime(a) || 0;
  const bTime = getDeltaTime(b) || 0;

  if (aTime !== bTime) return aTime - bTime;

  const aHeight = Number(a?.height || 0);
  const bHeight = Number(b?.height || 0);

  if (aHeight !== bHeight) return aHeight - bHeight;

  const aBlockIndex = Number(a?.blockindex || 0);
  const bBlockIndex = Number(b?.blockindex || 0);

  if (aBlockIndex !== bBlockIndex) return aBlockIndex - bBlockIndex;

  return Number(a?.index || 0) - Number(b?.index || 0);
};

const normalizeOutputAddresses = addresses => {
  if (Array.isArray(addresses)) return addresses;
  if (addresses == null) return [];

  return [addresses];
};

const getClaimedByAddresses = (delta, claimAddress) => {
  const seen = new Set();
  const claimedByAddresses = [];

  for (const output of delta?.sent?.outputs || []) {
    for (const address of normalizeOutputAddresses(output.addresses)) {
      if (!address || address === claimAddress || seen.has(address)) continue;

      seen.add(address);
      claimedByAddresses.push(address);
    }
  }

  return claimedByAddresses;
};

const normalizeChainTime = timestamp => {
  const normalized = Number(timestamp);

  if (!Number.isFinite(normalized) || normalized <= 0) return null;

  return normalized < 10000000000 ? normalized * 1000 : normalized;
};

const getIdentityResultHeight = identityResult => {
  return (
    identityResult?.blockheight ||
    identityResult?.height ||
    identityResult?.txout?.height ||
    null
  );
};

const getIdentityResultTxid = identityResult => {
  return identityResult?.txid || identityResult?.txout?.txid || null;
};

const getIdentityResultTime = identityResult => {
  return normalizeChainTime(
    identityResult?.blocktime ||
      identityResult?.time ||
      identityResult?.txout?.blocktime ||
      identityResult?.txout?.time,
  );
};

const getBlockClaimTime = async (systemId, height) => {
  if (!height) return null;

  try {
    const hashRes = await getBlockHash(systemId, Number(height));

    if (hashRes.error) throw new Error(hashRes.error.message);

    const blockRes = await getBlock(systemId, hashRes.result, true);

    if (blockRes.error) throw new Error(blockRes.error.message);

    return normalizeChainTime(
      blockRes.result?.time || blockRes.result?.blocktime,
    );
  } catch (e) {
    console.warn(e.message);
    return null;
  }
};

const getIdentityRedemptionClaimInfo = redemption => {
  return {
    systemId: redemption.systemId,
    coinObj: redemption.coinObj,
    claimAddress: redemption.claimAddress || null,
    txid: redemption.txid || null,
    height: redemption.height || null,
    claimedAt: redemption.claimedAt || null,
    claimedByAddresses: redemption.claimedByAddresses || [],
    identities: redemption.identities || [],
  };
};

const statusSystemBelongsToCard = (card, system) => {
  const expectedAddress = card?.addressesBySystem?.[system?.systemId];

  return (
    expectedAddress != null &&
    system?.claimAddress != null &&
    system.claimAddress === expectedAddress
  );
};

const identityRedemptionBelongsToCard = (card, redemption) => {
  const expectedAddress = card?.addressesBySystem?.[redemption?.systemId];

  if (!expectedAddress) return false;
  if (redemption?.claimAddress) return redemption.claimAddress === expectedAddress;

  return (card?.status?.systems || []).some(system =>
    statusSystemBelongsToCard(card, system) &&
    system.systemId === redemption.systemId,
  );
};

export const getGiftCardClaimInfo = card => {
  const isRedeemed =
    card?.status?.state === GIFT_CARD_STATUS_REDEEMED ||
    card?.status?.redeemed;

  if (!isRedeemed) {
    return null;
  }

  const deltaSystems = (card.status?.systems || [])
    .filter(system => statusSystemBelongsToCard(card, system))
    .map(system => {
      const deltas = (system.deltas || [])
        .filter(isClaimDelta)
        .sort(compareClaimDeltas);
      const claimDelta = deltas[deltas.length - 1];

      if (!claimDelta) return null;

      const claimedAt = getDeltaTime(claimDelta);

      return {
        systemId: system.systemId,
        coinObj: system.coinObj,
        txid: claimDelta.txid || null,
        height: claimDelta.height || null,
        claimedAt,
        claimedByAddresses: getClaimedByAddresses(
          claimDelta,
          system.claimAddress,
        ),
      };
    })
    .filter(system => system != null);
  const identityRedemptionSystems = (card.status?.identityRedemptions || [])
    .filter(redemption => identityRedemptionBelongsToCard(card, redemption))
    .map(getIdentityRedemptionClaimInfo)
    .filter(system => system.claimedByAddresses.length > 0);
  const systems = [...deltaSystems, ...identityRedemptionSystems];

  if (systems.length === 0) return null;

  const claimedByAddresses = [];
  const seenAddresses = new Set();

  for (const system of systems) {
    for (const address of system.claimedByAddresses) {
      if (seenAddresses.has(address)) continue;

      seenAddresses.add(address);
      claimedByAddresses.push(address);
    }
  }

  const latestSystem = systems.reduce((latest, system) => {
    if (latest == null) return system;

    const systemSort = [
      Number(system.claimedAt || 0),
      Number(system.height || 0),
    ];
    const latestSort = [
      Number(latest.claimedAt || 0),
      Number(latest.height || 0),
    ];

    return systemSort[0] > latestSort[0] ||
      (systemSort[0] === latestSort[0] && systemSort[1] > latestSort[1])
      ? system
      : latest;
  }, null);

  return {
    systems,
    claimedByAddresses,
    claimedAt: latestSystem?.claimedAt || null,
    height: latestSystem?.height || null,
    txid: latestSystem?.txid || null,
  };
};

const normalizeCardLabel = label => {
  const normalized = typeof label === 'string' ? label.trim() : '';

  return normalized.length > 0 ? normalized : DEFAULT_LABEL;
};

const buildSpendableKeyRequest = ({spendableKeyOrdinal, requestIsTestnet}) => {
  return new GenericRequest({
    details: [spendableKeyOrdinal],
    flags: requestIsTestnet
      ? GenericRequest.FLAG_IS_TESTNET
      : GenericRequest.BASE_FLAGS,
  });
};

export const parseGiftCardRequest = card => {
  const request = card.requestUri
    ? GenericRequest.fromWalletDeeplinkUri(card.requestUri)
    : (() => {
        const req = new GenericRequest();
        req.fromBuffer(Buffer.from(card.requestBufferString, 'hex'), 0);
        return req;
      })();
  const spendableKeyOrdinal = request.details.find(
    detail => detail instanceof SpendableKeyDetailsOrdinalVDXFObject,
  );

  if (!spendableKeyOrdinal) {
    throw new Error('Gift card does not contain spendable key details.');
  }

  return {
    request,
    spendableKeyOrdinal,
  };
};

export const createGiftCard = async ({
  label,
  password,
  kdfIters = SEED_DETAILS_ENCRYPTION_ITERS_LOW,
  requestIsTestnet,
  activeCoinsForUser,
  onProgress,
}) => {
  const entropy = Buffer.from(await randomBytes(32));
  const mnemonic = entropyToMnemonic(entropy.toString('hex'));
  onProgress?.({phase: 'protecting'});
  const spendableKey = await buildSeedDetails({
    SeedDetailsClass: SpendableKeyDetails,
    mnemonic,
    password,
    kdfIters,
  });
  const spendableKeyOrdinal = new SpendableKeyDetailsOrdinalVDXFObject({
    data: spendableKey,
  });
  const request = buildSpendableKeyRequest({
    spendableKeyOrdinal,
    requestIsTestnet,
  });
  const requestBufferString = request.toBuffer().toString('hex');
  const requestUri = request.toWalletDeeplinkUri();
  onProgress?.({phase: 'deriving-addresses'});
  const derived = await deriveSpendableKeyAddresses({
    mnemonic,
    requestIsTestnet,
    activeCoinsForUser,
  });
  const encrypted = spendableKeyDetailsRequiresPassword(spendableKeyOrdinal);
  const now = Date.now();

  return {
    id: getGiftCardId(requestBufferString),
    version: GIFT_CARD_STORAGE_VERSION,
    label: normalizeCardLabel(label),
    createdAt: now,
    updatedAt: now,
    requestIsTestnet,
    encrypted,
    kdfIters: encrypted ? Number(kdfIters) : 0,
    sharedAt: null,
    shareAttempt: null,
    requestUri,
    requestBufferString,
    addressesBySystem: derived.addressesBySystem,
    status: {
      state: GIFT_CARD_STATUS_NEW,
      systems: [],
      hasClaims: false,
      redeemed: false,
      lastCheckedAt: null,
    },
    fundingHistory: [],
  };
};

export const getGiftCardMnemonic = ({card, password}) => {
  const {spendableKeyOrdinal} = parseGiftCardRequest(card);

  return spendableKeyDetailsOrdinalToMnemonic({
    spendableKeyOrdinal,
    password,
  });
};

export const verifyGiftCardAddresses = async ({
  card,
  password,
  activeCoinsForUser,
  systems,
}) => {
  const mnemonic = getGiftCardMnemonic({card, password});
  const derived = await deriveSpendableKeyAddresses({
    mnemonic,
    requestIsTestnet: card.requestIsTestnet,
    activeCoinsForUser,
  });
  const requestedSystems = systems || Object.keys(card.addressesBySystem || {});

  for (const systemId of requestedSystems) {
    const savedAddress = card.addressesBySystem && card.addressesBySystem[systemId];
    const derivedAddress = derived.addressesBySystem[systemId];

    if (!savedAddress || !derivedAddress || savedAddress !== derivedAddress) {
      throw new Error(`Gift card address verification failed for ${systemId}.`);
    }
  }

  return derived;
};

export const buildGiftCardNfcDeeplinkUri = card => {
  const {spendableKeyOrdinal} = parseGiftCardRequest(card);
  const request = new GenericRequest({
    details: [
      new CreateWalletBackupDetailsOrdinalVDXFObject({
        data: new CreateWalletBackupDetails(),
      }),
      spendableKeyOrdinal,
    ],
    flags: card.requestIsTestnet
      ? GenericRequest.FLAG_IS_TESTNET
      : GenericRequest.BASE_FLAGS,
  });

  return request.toWalletDeeplinkUri();
};

const getCardStateFromClaims = claims => {
  if (
    claims.redeemed ||
    ((claims.identityRedemptions || []).length > 0 && !claims.hasClaims)
  ) {
    return GIFT_CARD_STATUS_REDEEMED;
  }

  if (claims.hasClaims) return GIFT_CARD_STATUS_FUNDED;
  return GIFT_CARD_STATUS_NEW;
};

export const hasGiftCardClaims = card => {
  const status = card && card.status;

  return (
    status?.hasClaims === true ||
    (status?.systems || []).some(
      system =>
        (system.currencies || []).length > 0 ||
        (system.identities || []).length > 0,
    )
  );
};

export const getGiftCardPendingFundings = card => {
  return (card?.fundingHistory || []).filter(entry => {
    return (
      entry?.status === GIFT_CARD_FUNDING_STATUS_PENDING ||
      entry?.pending === true
    );
  });
};

export const hasPendingGiftCardFunding = card => {
  return getGiftCardPendingFundings(card).length > 0;
};

export const getRetryableGiftCardFunding = card => {
  return getGiftCardPendingFundings(card).find(entry =>
    Array.isArray(entry?.transactions) &&
    entry.transactions.length > 0 &&
    entry.transactions.every(
      transaction =>
        typeof transaction?.rawTx === 'string' &&
        transaction.rawTx.length > 0 &&
        typeof transaction?.txid === 'string' &&
        transaction.txid.length > 0,
    ),
  ) || null;
};

export const hasGiftCardBeenShared = card => {
  const sharedAt = Number(card?.sharedAt);

  return Number.isFinite(sharedAt) && sharedAt > 0;
};

export const getGiftCardShareAttempt = card => {
  if (hasGiftCardBeenShared(card)) return null;

  const attemptId = card?.shareAttempt?.id;
  const startedAt = Number(card?.shareAttempt?.startedAt);

  if (
    typeof attemptId !== 'string' ||
    attemptId.length === 0 ||
    !Number.isFinite(startedAt) ||
    startedAt <= 0
  ) {
    return null;
  }

  return {
    id: attemptId,
    startedAt,
  };
};

export const hasGiftCardShareReservation = card => {
  return getGiftCardShareAttempt(card) != null;
};

export const hasGiftCardShareInProgress = (card, now = Date.now()) => {
  const attempt = getGiftCardShareAttempt(card);
  const currentTime = Number(now);

  if (attempt == null || !Number.isFinite(currentTime)) return false;
  if (attempt.startedAt > currentTime) return true;

  return (
    currentTime - attempt.startedAt < GIFT_CARD_SHARE_ATTEMPT_TIMEOUT_MS
  );
};

export const getGiftCardCapabilities = (card, now = Date.now()) => {
  const isRedeemed =
    card?.status?.state === GIFT_CARD_STATUS_REDEEMED ||
    card?.status?.redeemed === true;
  const isShared = hasGiftCardBeenShared(card);
  const hasClaims = hasGiftCardClaims(card);
  const hasPendingFunding = hasPendingGiftCardFunding(card);
  const sharingInProgress = hasGiftCardShareInProgress(card, now);

  return {
    isRedeemed,
    canShare:
      !isRedeemed &&
      !sharingInProgress &&
      (isShared || !hasPendingFunding),
    canFund:
      canStartGiftCardFunding(card) &&
      !hasGiftCardShareReservation(card) &&
      !hasPendingFunding,
    canCancel: !isRedeemed && hasClaims && !hasPendingFunding,
    showFundingAddresses: canStartGiftCardFunding(card),
  };
};

export const beginGiftCardShare = (
  card,
  attemptId = uuidv4(),
  startedAt = Date.now(),
) => {
  if (hasGiftCardBeenShared(card)) return card;
  if (hasGiftCardShareInProgress(card, startedAt)) {
    throw new Error(GIFT_CARD_SHARE_IN_PROGRESS_MESSAGE);
  }

  if (typeof attemptId !== 'string' || attemptId.length === 0) {
    throw new Error('Gift card share attempt must have an id.');
  }

  const normalizedStartedAt = Number(startedAt);

  if (!Number.isFinite(normalizedStartedAt) || normalizedStartedAt <= 0) {
    throw new Error('Gift card share attempt must have a valid start time.');
  }

  return {
    ...card,
    shareAttempt: {
      id: attemptId,
      startedAt: normalizedStartedAt,
    },
    updatedAt: normalizedStartedAt,
  };
};

export const canStartGiftCardFunding = card => {
  if (
    card?.status?.state === GIFT_CARD_STATUS_REDEEMED ||
    card?.status?.redeemed
  ) {
    return false;
  }

  if (!hasGiftCardBeenShared(card)) return true;

  return (
    !hasGiftCardClaims(card) &&
    (card?.fundingHistory || []).length === 0
  );
};

export const markGiftCardShared = (card, sharedAt = Date.now()) => {
  if (hasGiftCardBeenShared(card)) return card;

  const normalizedSharedAt = Number(sharedAt);

  if (!Number.isFinite(normalizedSharedAt) || normalizedSharedAt <= 0) {
    throw new Error('Gift card share time must be a positive timestamp.');
  }

  return {
    ...card,
    sharedAt: normalizedSharedAt,
    updatedAt: Date.now(),
  };
};

export const completeGiftCardShare = (
  card,
  attemptId,
  sharedAt = Date.now(),
) => {
  if (hasGiftCardBeenShared(card)) {
    return card?.shareAttempt == null
      ? card
      : {
          ...card,
          shareAttempt: null,
        };
  }

  if (card?.shareAttempt?.id !== attemptId) {
    throw new Error('Gift card share attempt is no longer active.');
  }

  return {
    ...markGiftCardShared(card, sharedAt),
    shareAttempt: null,
  };
};

export const cancelGiftCardShare = (card, attemptId) => {
  if (card?.shareAttempt?.id !== attemptId) return card;

  return {
    ...card,
    shareAttempt: null,
    updatedAt: Date.now(),
  };
};

export const getGiftCardIdentityLookupErrors = card => {
  return (card?.status?.systems || []).filter(system => {
    return (
      statusSystemBelongsToCard(card, system) &&
      typeof system.identityLookupError === 'string' &&
      system.identityLookupError.length > 0
    );
  });
};

const getFundingIdentityAddress = identity => {
  return identity?.identityAddress || identity?.identityaddress;
};

const getFundingIdentitySystemId = identity => {
  return identity?.systemId || identity?.systemid;
};

const normalizeFundingIdentity = identity => {
  const identityAddress = getFundingIdentityAddress(identity);
  const systemId = getFundingIdentitySystemId(identity);

  if (!identityAddress || !systemId) return null;

  return {
    chain: identity.chain,
    systemId,
    identityAddress,
    fullyQualifiedName:
      identity.fullyQualifiedName ||
      identity.fullyqualifiedname ||
      identity.friendlyname ||
      identity.name,
  };
};

const addExpectedFundingIdentity = (identities, seen, identity) => {
  const normalized = normalizeFundingIdentity(identity);

  if (!normalized) return;

  const key = `${normalized.systemId}:${normalized.identityAddress}`;

  if (seen.has(key)) return;

  seen.add(key);
  identities.push(normalized);
};

const getExpectedFundingIdentities = card => {
  const identities = [];
  const seen = new Set();

  for (const entry of card?.fundingHistory || []) {
    for (const identity of entry.identities || []) {
      addExpectedFundingIdentity(identities, seen, identity);
    }
  }

  for (const system of card?.status?.systems || []) {
    if (!statusSystemBelongsToCard(card, system)) continue;

    for (const identity of system.identities || []) {
      addExpectedFundingIdentity(identities, seen, {
        ...identity,
        systemId: system.systemId,
      });
    }
  }

  for (const redemption of card?.status?.identityRedemptions || []) {
    if (!identityRedemptionBelongsToCard(card, redemption)) continue;

    for (const identity of redemption.identities || []) {
      addExpectedFundingIdentity(identities, seen, {
        ...identity,
        systemId: redemption.systemId,
      });
    }
  }

  return identities;
};

const getStatusExpectedIdentity = (status, expectedIdentity, card) => {
  for (const system of status?.systems || []) {
    if (system.systemId !== expectedIdentity.systemId) continue;
    if (card != null && !statusSystemBelongsToCard(card, system)) continue;

    const identity = (system.identities || []).find(
      candidate =>
        getFundingIdentityAddress(candidate) === expectedIdentity.identityAddress,
    );

    if (identity != null) return identity;
  }

  return null;
};

const statusHasExpectedIdentity = (status, expectedIdentity, card) => {
  return getStatusExpectedIdentity(status, expectedIdentity, card) != null;
};

const statusSystemHasClaims = system => {
  return (
    (system.currencies || []).length > 0 ||
    (system.identities || []).length > 0
  );
};

const statusSystemsHaveClaims = systems => {
  return (systems || []).some(statusSystemHasClaims);
};

const identityRedemptionsHaveExpectedIdentity = (
  identityRedemptions,
  expectedIdentity,
) => {
  return (identityRedemptions || []).some(redemption => {
    return (
      redemption.systemId === expectedIdentity.systemId &&
      (redemption.identities || []).some(
        identity =>
          getFundingIdentityAddress(identity) ===
          expectedIdentity.identityAddress,
      )
    );
  });
};

const identityStateIsNewerThanObservation = (identityResult, observation) => {
  const observedResult = observation?.result || observation;
  const identityHeight = Number(getIdentityResultHeight(identityResult));
  const observedHeight = Number(getIdentityResultHeight(observedResult));

  if (
    Number.isFinite(identityHeight) &&
    identityHeight > 0 &&
    Number.isFinite(observedHeight) &&
    observedHeight > 0
  ) {
    return identityHeight >= observedHeight;
  }

  return false;
};

const preserveObservedIdentityClaims = ({
  card,
  claims,
  expectedIdentities,
  identityRedemptions,
}) => {
  let systems = claims.systems || [];
  let changed = false;

  for (const expectedIdentity of expectedIdentities || []) {
    if (statusHasExpectedIdentity({systems}, expectedIdentity)) continue;
    if (
      identityRedemptionsHaveExpectedIdentity(
        identityRedemptions,
        expectedIdentity,
      )
    ) {
      continue;
    }

    const observedIdentity = getStatusExpectedIdentity(
      card?.status,
      expectedIdentity,
      card,
    );

    if (observedIdentity == null) continue;

    const previousSystem = (card?.status?.systems || []).find(system => {
      return (
        system.systemId === expectedIdentity.systemId &&
        statusSystemBelongsToCard(card, system)
      );
    });
    const systemIndex = systems.findIndex(
      system => system.systemId === expectedIdentity.systemId,
    );

    if (systemIndex >= 0) {
      systems = systems.map((system, index) => {
        if (index !== systemIndex) return system;

        return {
          ...system,
          identities: [...(system.identities || []), observedIdentity],
          redeemed: false,
        };
      });
    } else if (previousSystem != null) {
      systems = [
        ...systems,
        {
          ...previousSystem,
          currencies: previousSystem.currencies || [],
          identities: [observedIdentity],
          deltas: [],
          deltaCount: 0,
          redeemed: false,
        },
      ];
    }

    changed = true;
  }

  if (!changed) return claims;

  return {
    ...claims,
    systems,
    hasClaims: statusSystemsHaveClaims(systems),
    redeemed: systems.length > 0 && systems.every(system => system.redeemed),
  };
};

const discoverGiftCardIdentityRedemptions = async ({
  card,
  claims,
  expectedIdentities,
}) => {
  const redemptions = [];

  for (const expectedIdentity of expectedIdentities || []) {
    if (statusHasExpectedIdentity(claims, expectedIdentity)) continue;

    const observedOnCard = getStatusExpectedIdentity(
      card?.status,
      expectedIdentity,
      card,
    );

    if (observedOnCard == null) continue;

    try {
      const identityRes = await getIdentity(
        expectedIdentity.systemId,
        expectedIdentity.identityAddress,
      );

      if (identityRes.error) throw new Error(identityRes.error.message);

      const identityResult = identityRes.result;
      const identity = getIdentityFromResult(identityResult);
      const claimAddress = card.addressesBySystem?.[expectedIdentity.systemId];
      const primaryAddresses = getIdentityPrimaryAddresses(identity);
      const claimedByAddresses = primaryAddresses.filter(
        address => address && address !== claimAddress,
      );

      if (claimedByAddresses.length === 0) continue;
      if (!identityStateIsNewerThanObservation(identityResult, observedOnCard)) {
        continue;
      }

      const height = getIdentityResultHeight(identityResult);

      redemptions.push({
        systemId: expectedIdentity.systemId,
        coinObj: (claims.systems || []).find(
          system => system.systemId === expectedIdentity.systemId,
        )?.coinObj,
        claimAddress,
        txid: getIdentityResultTxid(identityResult),
        height,
        claimedAt:
          getIdentityResultTime(identityResult) ||
          (await getBlockClaimTime(expectedIdentity.systemId, height)),
        claimedByAddresses,
        identities: [
          {
            identityAddress: expectedIdentity.identityAddress,
            fullyQualifiedName: expectedIdentity.fullyQualifiedName,
          },
        ],
      });
    } catch (e) {
      console.warn(e.message);
    }
  }

  return redemptions;
};

const getPendingFundingTransactions = entry => {
  if (Array.isArray(entry?.transactions)) {
    return entry.transactions.filter(
      transaction =>
        typeof transaction?.txid === 'string' &&
        transaction.txid.length > 0 &&
        typeof transaction?.systemId === 'string' &&
        transaction.systemId.length > 0,
    );
  }

  return (entry?.txids || [])
    .map((txid, index) => ({
      txid,
      systemId: entry?.systems?.[index],
    }))
    .filter(
      transaction =>
        typeof transaction.txid === 'string' &&
        transaction.txid.length > 0 &&
        typeof transaction.systemId === 'string' &&
        transaction.systemId.length > 0,
    );
};

const getStatusConfirmedTransactionIds = status => {
  const txids = new Set();
  const addTxid = txid => {
    if (typeof txid === 'string' && txid.length > 0) {
      txids.add(txid);
    }
  };

  for (const system of status?.systems || []) {
    for (const utxo of system.utxos || []) addTxid(utxo?.txid);
    for (const delta of system.deltas || []) addTxid(delta?.txid);

    for (const identity of system.identities || []) {
      addTxid(identity?.txid);
      addTxid(identity?.result?.txid);
      addTxid(identity?.result?.txout?.txid);
    }
  }

  for (const redemption of status?.identityRedemptions || []) {
    addTxid(redemption?.txid);

    for (const identity of redemption.identities || []) {
      addTxid(identity?.txid);
      addTxid(identity?.result?.txid);
      addTxid(identity?.result?.txout?.txid);
    }
  }

  return txids;
};

const fundingTransactionIsConfirmed = async (
  transaction,
  confirmedTransactionIds,
) => {
  if (confirmedTransactionIds.has(transaction.txid)) return true;

  try {
    const result = await getTransaction(
      transaction.systemId,
      transaction.txid,
      1,
    );

    return (
      result?.error == null &&
      Number(result?.result?.confirmations || 0) > 0
    );
  } catch (_) {
    return false;
  }
};

const isPendingFundingResolved = async (entry, status) => {
  const expectedIdentities = (entry.identities || [])
    .map(normalizeFundingIdentity)
    .filter(identity => identity != null);
  const transactions = getPendingFundingTransactions(entry);
  const confirmedTransactionIds = getStatusConfirmedTransactionIds(status);
  const identitiesResolved =
    expectedIdentities.length === 0 ||
    expectedIdentities.every(
      identity =>
        statusHasExpectedIdentity(status, identity) ||
        identityRedemptionsHaveExpectedIdentity(
          status?.identityRedemptions,
          identity,
        ),
    );

  if (!identitiesResolved) return false;

  if (transactions.length === 0) {
    return expectedIdentities.length > 0;
  }

  const confirmations = await Promise.all(
    transactions.map(transaction =>
      fundingTransactionIsConfirmed(
        transaction,
        confirmedTransactionIds,
      ),
    ),
  );

  return confirmations.every(Boolean);
};

const resolveFundingHistory = async (fundingHistory, status) => {
  return Promise.all((fundingHistory || []).map(async entry => {
    const normalizedStatus =
      entry.status || (entry.pending ? GIFT_CARD_FUNDING_STATUS_PENDING : null);

    if (
      normalizedStatus === GIFT_CARD_FUNDING_STATUS_PENDING &&
      await isPendingFundingResolved(entry, status)
    ) {
      return {
        ...entry,
        status: GIFT_CARD_FUNDING_STATUS_CONFIRMED,
        pending: false,
        confirmedAt: Date.now(),
      };
    }

    return entry;
  }));
};

export const getSubmittedGiftCardFundingIdentities = fundingResult => {
  const results = fundingResult?.results || [];
  const selectedIdentities =
    fundingResult?.preflightPlan?.selections?.identities || [];
  const submittedIdentityResults = results.filter(result => {
    return (
      result?.type === 'identity' &&
      result?.systemId &&
      result?.identity?.identityAddress
    );
  });

  if (
    submittedIdentityResults.length === 0 &&
    results.every(result => result?.type == null)
  ) {
    return selectedIdentities
      .map(normalizeFundingIdentity)
      .filter(identity => identity != null);
  }

  const submittedKeys = new Set(
    submittedIdentityResults.map(
      result => `${result.systemId}:${result.identity.identityAddress}`,
    ),
  );
  const submittedByKey = submittedIdentityResults.reduce((mapped, result) => {
    const key = `${result.systemId}:${result.identity.identityAddress}`;
    const normalized = normalizeFundingIdentity({
      ...result.identity,
      systemId: result.systemId,
    });

    if (normalized != null) mapped.set(key, normalized);
    return mapped;
  }, new Map());
  const identities = [];
  const seen = new Set();

  for (const identity of selectedIdentities) {
    const normalized = normalizeFundingIdentity(identity);
    if (!normalized) continue;

    const key = `${normalized.systemId}:${normalized.identityAddress}`;
    if (!submittedKeys.has(key) || seen.has(key)) continue;

    seen.add(key);
    identities.push(normalized);
  }

  for (const [key, identity] of submittedByKey.entries()) {
    if (seen.has(key)) continue;

    seen.add(key);
    identities.push(identity);
  }

  return identities;
};

export const addGiftCardPendingFunding = (card, fundingResult) => {
  const now = Date.now();
  const pendingBroadcast = fundingResult?.pendingBroadcast;
  const sourceTransactions = pendingBroadcast?.transactions ||
    fundingResult?.results || [];
  const transactions = sourceTransactions
    .filter(
      result =>
        typeof result?.txid === 'string' &&
        result.txid.length > 0 &&
        typeof result?.systemId === 'string' &&
        result.systemId.length > 0,
    )
    .map(result => ({
      ...result,
      txid: result.txid,
      systemId: result.systemId,
      type: result.type || null,
    }));
  const txids = transactions
    .map(result => result.txid)
    .filter(txid => typeof txid === 'string' && txid.length > 0);

  const fundingEntry = {
    id: pendingBroadcast?.id || null,
    kind: pendingBroadcast?.kind || 'gift-card-funding',
    ownerAccountHash: pendingBroadcast?.ownerAccountHash || fundingResult?.preflightPlan?.ownerAccountHash,
    ownerWalletBinding: pendingBroadcast?.ownerWalletBinding,
    createdAt: pendingBroadcast?.createdAt || now,
    updatedAt: pendingBroadcast?.updatedAt || now,
    status: GIFT_CARD_FUNDING_STATUS_PENDING,
    pending: true,
    txids,
    transactions,
    systems: transactions.map(result => result.systemId),
    identities: getSubmittedGiftCardFundingIdentities({
      ...fundingResult,
      results: transactions,
    }),
  };
  const existingIndex = fundingEntry.id == null
    ? -1
    : (card.fundingHistory || []).findIndex(
        entry => entry?.id === fundingEntry.id,
      );
  const fundingHistory = existingIndex === -1
    ? [...(card.fundingHistory || []), fundingEntry]
    : (card.fundingHistory || []).map((entry, index) =>
        index === existingIndex
          ? {
              ...entry,
              ...fundingEntry,
              createdAt: entry.createdAt || fundingEntry.createdAt,
            }
          : entry,
      );

  return {
    ...card,
    updatedAt: now,
    fundingHistory,
  };
};

export const unlinkGiftCardFundingIdentitiesFromVerusIdData = (
  verusIdData = {},
  identities = [],
) => {
  const currentLinkedIds = verusIdData.linked_ids || {};
  const nextLinkedIds = Object.keys(currentLinkedIds).reduce((linked, chain) => {
    linked[chain] = {...currentLinkedIds[chain]};
    return linked;
  }, {});
  let changed = false;

  for (const identity of identities || []) {
    const identityAddress = identity?.identityAddress;
    const chains = identity?.chain ? [identity.chain] : Object.keys(nextLinkedIds);

    if (!identityAddress) continue;

    for (const chain of chains) {
      if (nextLinkedIds[chain]?.[identityAddress] == null) continue;

      delete nextLinkedIds[chain][identityAddress];
      changed = true;

      if (Object.keys(nextLinkedIds[chain]).length === 0) {
        delete nextLinkedIds[chain];
      }
    }
  }

  if (!changed) return verusIdData;

  return {
    ...verusIdData,
    linked_ids: nextLinkedIds,
  };
};

export const refreshGiftCardStatus = async ({
  card,
  activeCoinsForUser,
}) => {
  const expectedIdentities = getExpectedFundingIdentities(card);
  const claims = await discoverSpendableKeyAddressClaims({
    addressesBySystem: card.addressesBySystem,
    requestIsTestnet: card.requestIsTestnet,
    activeCoinsForUser,
    expectedIdentities,
  });
  const identityRedemptions = await discoverGiftCardIdentityRedemptions({
    card,
    claims,
    expectedIdentities,
  });
  const claimsWithPreservedIdentities = preserveObservedIdentityClaims({
    card,
    claims,
    expectedIdentities,
    identityRedemptions,
  });
  const claimsWithRedemptions = {
    ...claimsWithPreservedIdentities,
    identityRedemptions,
  };
  const state = getCardStateFromClaims(claimsWithRedemptions);
  const status = {
    ...claimsWithRedemptions,
    redeemed: state === GIFT_CARD_STATUS_REDEEMED,
    state,
    lastCheckedAt: Date.now(),
  };

  return {
    ...card,
    status,
    fundingHistory: await resolveFundingHistory(card.fundingHistory, status),
    updatedAt: Date.now(),
  };
};

export const canDeleteGiftCard = card => {
  const status = card && card.status;

  return (
    status != null &&
    !hasPendingGiftCardFunding(card) &&
    !hasGiftCardClaims(card) &&
    getGiftCardIdentityLookupErrors(card).length === 0
  );
};

export const hasGiftCardMempoolTransactions = async card => {
  const addresses = Object.entries(card?.addressesBySystem || {}).filter(
    ([systemId, address]) =>
      typeof systemId === 'string' &&
      systemId.length > 0 &&
      typeof address === 'string' &&
      address.length > 0,
  );
  const results = await Promise.all(
    addresses.map(async ([systemId, address]) => {
      const response = await getAddressMempool(systemId, [address], true, 1);

      if (response?.error) {
        throw new Error(
          response.error.message ||
            `Unable to check pending transactions on ${systemId}.`,
        );
      }

      if (!Array.isArray(response?.result)) {
        throw new Error(
          `Unable to check pending transactions on ${systemId}.`,
        );
      }

      return response.result;
    }),
  );

  return results.some(entries => entries.length > 0);
};

const getActiveVrpcCoinForSystem = (systemId, activeCoinsForUser, activeAccount) => {
  const candidates = (activeCoinsForUser || []).filter(coinObj => {
    return (
      coinObj &&
      coinObj.system_id === systemId &&
      Array.isArray(coinObj.compatible_channels) &&
      coinObj.compatible_channels.includes(VRPC) &&
      activeAccount?.keys?.[coinObj.id]?.[VRPC]?.addresses?.length > 0
    );
  });

  return (
    candidates.find(coinObj => coinObj.currency_id === systemId) ||
    candidates[0] ||
    null
  );
};

const getSourceCoinForCurrency = (
  systemId,
  currencyId,
  activeCoinsForUser,
  activeAccount,
) => {
  const exactCoin = (activeCoinsForUser || []).find(coinObj => {
    return (
      coinObj &&
      coinObj.system_id === systemId &&
      coinObj.currency_id === currencyId &&
      activeAccount?.keys?.[coinObj.id]?.[VRPC]?.addresses?.length > 0
    );
  });

  return (
    exactCoin ||
    getActiveVrpcCoinForSystem(systemId, activeCoinsForUser, activeAccount)
  );
};

const getSourceAddress = (coinObj, activeAccount) => {
  const source = activeAccount?.keys?.[coinObj.id]?.[VRPC]?.addresses?.[0];

  if (!source) {
    throw new Error(`No VRPC source address found for ${coinObj.display_ticker || coinObj.id}.`);
  }

  return source;
};

const getFundingGroups = selections => {
  const groups = new Map();

  const getGroup = systemId => {
    if (!groups.has(systemId)) {
      groups.set(systemId, {
        systemId,
        funds: [],
        identities: [],
      });
    }

    return groups.get(systemId);
  };

  for (const fund of selections?.funds || []) {
    if (!fund || !fund.systemId || !fund.currencyId) continue;

    const sats = coinsToSats(BigNumber(fund.amount || 0))
      .integerValue(BigNumber.ROUND_FLOOR);

    if (sats.isLessThanOrEqualTo(0)) continue;

    getGroup(fund.systemId).funds.push({
      ...fund,
      satoshis: sats.toString(),
    });
  }

  for (const identity of selections?.identities || []) {
    if (!identity || !identity.systemId || !identity.identityAddress) continue;

    getGroup(identity.systemId).identities.push(identity);
  }

  return Array.from(groups.values());
};

const getIdentityFundingKey = identity => {
  return `${identity.systemId}:${identity.identityAddress}`;
};

const getIdentityFundingByKey = identityFunding => {
  return (identityFunding || []).reduce((mapped, identity) => {
    if (!identity?.systemId || !identity?.identityAddress) return mapped;

    mapped.set(getIdentityFundingKey(identity), identity);
    return mapped;
  }, new Map());
};

const getCurrencyFundingSats = currency => {
  if (currency?.satoshis != null) return BigNumber(currency.satoshis);
  if (currency?.amount != null) return coinsToSats(BigNumber(currency.amount));

  return BigNumber(0);
};

const getIdentityNativeFundingSats = (identity, identityFundingByKey) => {
  const fundedIdentity =
    identityFundingByKey.get(getIdentityFundingKey(identity)) || identity;

  if (Array.isArray(fundedIdentity?.utxos)) {
    return getNativeBalance(
      identity.systemId,
      fundedIdentity.utxos.filter(isNativeFeeUtxo(identity.systemId)),
    );
  }

  return (fundedIdentity?.currencies || []).reduce((total, currency) => {
    if (currency?.currencyId !== identity.systemId) return total;

    return total.plus(getCurrencyFundingSats(currency));
  }, BigNumber(0));
};

const identityHasNativeFeeFunds = (
  identity,
  identityFundingByKey,
  feeSats,
) => {
  return getIdentityNativeFundingSats(identity, identityFundingByKey)
    .isGreaterThanOrEqualTo(feeSats);
};

const getIdentityOnlyRequiredFeeSats = (identities, identityFundingByKey) => {
  return identities.reduce((total, identity) => {
    return identityHasNativeFeeFunds(
      identity,
      identityFundingByKey,
      SPENDABLE_KEY_CLAIM_FEE_SATS,
    )
      ? total
      : total.plus(SPENDABLE_KEY_CLAIM_FEE_SATS);
  }, BigNumber(0));
};

const getIdentityAndFundsRequiredFeeSats = (
  identities,
  identityFundingByKey,
) => {
  const [combinedIdentity, ...remainingIdentities] = identities;
  const standaloneFeeSats = getIdentityOnlyRequiredFeeSats(
    remainingIdentities,
    identityFundingByKey,
  );

  if (combinedIdentity == null) return standaloneFeeSats;

  const combinedIdentityNativeSats = getIdentityNativeFundingSats(
    combinedIdentity,
    identityFundingByKey,
  );
  const combinedFeeSats = SPENDABLE_KEY_CLAIM_IDENTITY_SWEEP_FEE_SATS.minus(
    combinedIdentityNativeSats,
  );

  return standaloneFeeSats.plus(
    combinedFeeSats.isGreaterThan(0) ? combinedFeeSats : BigNumber(0),
  );
};

export const getGiftCardFundingTopups = (
  selections,
  {identityFunding = selections?.identityFunding || []} = {},
) => {
  const identityFundingByKey = getIdentityFundingByKey(identityFunding);

  return getFundingGroups(selections).reduce((topups, group) => {
    const hasIdentity = group.identities.length > 0;
    const hasNonNative = group.funds.some(fund => fund.currencyId !== group.systemId);
    const nativeSelectedSats = group.funds.reduce((total, fund) => {
      return fund.currencyId === group.systemId
        ? total.plus(fund.satoshis)
        : total;
    }, BigNumber(0));
    let requiredFeeSats = BigNumber(0);

    if (hasIdentity && group.funds.length > 0) {
      requiredFeeSats = getIdentityAndFundsRequiredFeeSats(
        group.identities,
        identityFundingByKey,
      );
    } else if (hasIdentity) {
      requiredFeeSats = getIdentityOnlyRequiredFeeSats(
        group.identities,
        identityFundingByKey,
      );
    } else if (hasNonNative) {
      requiredFeeSats = SPENDABLE_KEY_CLAIM_NON_NATIVE_FEE_SATS;
    } else if (group.funds.length > 0) {
      requiredFeeSats = SPENDABLE_KEY_CLAIM_FEE_SATS;
    }

    const topupSats = requiredFeeSats.minus(nativeSelectedSats);

    if (topupSats.isGreaterThan(0)) {
      topups[group.systemId] = {
        systemId: group.systemId,
        satoshis: topupSats.toString(),
        amount: satsToCoins(topupSats).toString(),
        requiredFeeSats: requiredFeeSats.toString(),
      };
    }

    return topups;
  }, {});
};

const addUtxoBalance = (balances, currencyId, satoshis) => {
  const sats = BigNumber(satoshis || 0);

  if (sats.isLessThanOrEqualTo(0)) return;

  balances.set(currencyId, (balances.get(currencyId) || BigNumber(0)).plus(sats));
};

const sumAddressUtxoBalances = (systemId, utxos = []) => {
  const balances = new Map();

  for (const utxo of utxos) {
    const currencyValues = utxo.currencyvalues || {};
    const nativeSats = BigNumber(utxo.satoshis || 0);

    if (nativeSats.isGreaterThan(0)) {
      addUtxoBalance(balances, systemId, nativeSats);
    } else if (currencyValues[systemId] != null) {
      addUtxoBalance(
        balances,
        systemId,
        coinsToSats(BigNumber(currencyValues[systemId])),
      );
    }

    for (const currencyId of Object.keys(currencyValues)) {
      if (currencyId === systemId) continue;

      addUtxoBalance(
        balances,
        currencyId,
        coinsToSats(BigNumber(currencyValues[currencyId])),
      );
    }
  }

  return balances;
};

export const discoverGiftCardIdentityFunds = async ({identities}) => {
  const fundedIdentities = [];

  for (const identity of identities || []) {
    if (!identity?.systemId || !identity?.identityAddress) continue;

    const utxosRes = await getAddressUtxos(
      identity.systemId,
      [identity.identityAddress],
      true,
    );

    if (utxosRes.error) throw new Error(utxosRes.error.message);

    const balanceMap = sumAddressUtxoBalances(
      identity.systemId,
      utxosRes.result || [],
    );
    const currencies = [];

    for (const [currencyId, sats] of balanceMap.entries()) {
      if (sats.isLessThanOrEqualTo(0)) continue;

      currencies.push({
        currencyId,
        satoshis: sats.toString(),
        amount: satsToCoins(sats).toString(),
        display: await getCurrencyDisplay(identity.systemId, currencyId),
      });
    }

    if (currencies.length > 0) {
      fundedIdentities.push({
        ...identity,
        utxos: utxosRes.result || [],
        currencies,
      });
    }
  }

  return fundedIdentities;
};

const addTopupsToGroups = (groups, topups, activeCoinsForUser, activeAccount) => {
  return groups.map(group => {
    const topup = topups[group.systemId];

    if (!topup) return group;

    const sourceCoin = getSourceCoinForCurrency(
      group.systemId,
      group.systemId,
      activeCoinsForUser,
      activeAccount,
    );

    if (!sourceCoin) {
      throw new Error(`No native VRPC wallet found to add fee funds on ${group.systemId}.`);
    }

    return {
      ...group,
      funds: [
        ...group.funds,
        {
          systemId: group.systemId,
          currencyId: group.systemId,
          amount: topup.amount,
          satoshis: topup.satoshis,
          coinObj: sourceCoin,
          isFeeTopup: true,
        },
      ],
    };
  });
};

const UNSUPPORTED_FUNDING_OUTPUTS_HINT =
  'Some funds at this address are in outputs that a gift card cannot be funded from. Send your balance to your own address in an ordinary transaction first, then try again.';

// Gift funding signs only simple outputs that the source address controls by
// itself. The address index also lists others there, such as a staking output
// or one that names a second controller. They are never offered as inputs, so
// one of them cannot stop the funding. An ordinary send can still spend them.
const selectFundingUtxos = (systemId, sourceAddress, utxos, excludedUtxos) => {
  const supported = utxos.filter(utxo =>
    isSupportedFundingUtxo(systemId, utxo, sourceAddress),
  );

  return {
    utxos: excludeUtxos(supported, excludedUtxos),
    hasUnsupported: supported.length < utxos.length,
  };
};

// The outputs left out above can be the reason funds fall short. Say how to
// make them usable.
const withUnsupportedFundingHint = (message, hasUnsupported) =>
  hasUnsupported ? `${message} ${UNSUPPORTED_FUNDING_OUTPUTS_HINT}` : message;

const getFundingUtxos = async (
  systemId,
  sourceAddress,
  outputs,
  excludedUtxos = [],
) => {
  const currencies = [systemId, ...(outputs || []).map(output => output.currency)];
  const utxos = await getSpendableUtxos(systemId, currencies, [sourceAddress]);

  return selectFundingUtxos(systemId, sourceAddress, utxos, excludedUtxos);
};

// Fresh outputs use currency. Saved receipts keep the same ID as currencyId.
const getParentFeeSats = (systemId, outputs) => {
  const hasNonNative = (outputs || []).some(output =>
    (output.currency || output.currencyId) !== systemId,
  );

  return hasNonNative
    ? SPENDABLE_KEY_CLAIM_NON_NATIVE_FEE_SATS
    : SPENDABLE_KEY_CLAIM_FEE_SATS;
};

const makeOutputSummaries = outputs => {
  return outputs.map(output => ({
    currencyId: output.currency,
    satoshis: output.satoshis,
    amount: satsToCoins(BigNumber(output.satoshis)).toString(),
    isFeeTopup: output.isFeeTopup === true,
  }));
};

const validateGiftCardCurrencyFunding = (validation, outputs, systemId) => {
  checkGiftFundingFees(validation, systemId, getParentFeeSats(systemId, outputs), 'gift card funding');

  const expectedSent = (outputs || []).reduce((totals, output) => {
    totals.set(
      output.currency,
      (totals.get(output.currency) || BigNumber(0)).plus(output.satoshis),
    );
    return totals;
  }, new Map());
  const sentCurrencies = new Set([
    ...expectedSent.keys(),
    ...Object.keys(validation.sent || {}),
  ]);

  for (const currencyId of sentCurrencies) {
    const expected = expectedSent.get(currencyId) || BigNumber(0);
    const actual = BigNumber((validation.sent || {})[currencyId] || 0);

    if (!actual.isEqualTo(expected)) {
      throw new Error(
        `Gift card funding amount changed for ${currencyId}.`,
      );
    }
  }
};

const buildCurrencyFundingTransaction = async ({
  group,
  sourceCoin,
  sourceAddress,
  cardAddress,
}) => {
  const infoRes = await getInfo(group.systemId);
  if (infoRes.error) throw new Error(infoRes.error.message);

  const destination = toTransferDestination(cardAddress);
  const outputs = group.funds.map(fund => ({
    systemId: group.systemId,
    currency: fund.currencyId,
    satoshis: fund.satoshis,
    address: destination,
    isFeeTopup: fund.isFeeTopup,
  }));
  const unfundedTxHex = VerusIdInterface.createUnfundedCurrencyTransferTransaction(
    group.systemId,
    toCurrencyTransferOutputs(outputs, getTransferDestinationKey),
    Number(BigNumber(infoRes.result.longestchain).plus(100).toString()),
  );
  const {utxos: fundingUtxos, hasUnsupported} = await getFundingUtxos(
    group.systemId,
    sourceAddress,
    outputs,
  );
  const fundRes = await fundRawTransaction(
    group.systemId,
    unfundedTxHex,
    fundingUtxos.map(utxo => ({
      voutnum: utxo.outputIndex,
      txid: utxo.txid,
    })),
    sourceAddress,
    satsToCoins(getParentFeeSats(group.systemId, outputs)).toNumber(),
  );

  if (fundRes.error) {
    throw new Error(
      withUnsupportedFundingHint(
        fundRes.error.message,
        hasUnsupported && /insufficient funds/i.test(fundRes.error.message),
      ),
    );
  }

  const inputs = getSignedFundingUtxos(
    group.systemId,
    getUsedUtxos(fundRes.result.hex, fundingUtxos),
    sourceAddress,
  );
  const validation = validateFundedCurrencyTransfer(
    group.systemId,
    fundRes.result.hex,
    unfundedTxHex,
    sourceAddress,
    networks.verus,
    inputs,
  );

  validateGiftCardCurrencyFunding(validation, outputs, group.systemId);

  return {
    type: 'currency',
    systemId: group.systemId,
    txHex: fundRes.result.hex,
    inputs,
    signingCoinId: sourceCoin.id,
    sourceAddress,
    outputs: makeOutputSummaries(outputs),
    validation,
  };
};

const getIdentityUpdate = async (systemId, identityAddress) => {
  const identityRes = await getIdentity(systemId, identityAddress);

  if (identityRes.error) throw new Error(identityRes.error.message);

  const updatableIdentity = await getUpdatableIdentity(
    systemId,
    identityRes.result,
  );

  assertGiftIdentitySupported(updatableIdentity.identity);

  return {
    identityResult: identityRes.result,
    updatableIdentity,
  };
};



const getIdentityFunding = (identity, identityFundingByKey) => {
  return identityFundingByKey?.get(getIdentityFundingKey(identity)) || identity;
};

const getIdentityFundingInputPlan = async ({
  group,
  identity,
  sourceAddress,
  outputs,
  identityFundingByKey,
  excludedUtxos = [],
}) => {
  const usesCurrencyTransfer = outputs.length > 0;
  const {utxos: sourceUtxos, hasUnsupported} = usesCurrencyTransfer
    ? await getFundingUtxos(
        group.systemId,
        sourceAddress,
        outputs,
        excludedUtxos,
      )
    : selectFundingUtxos(
        group.systemId,
        sourceAddress,
        await getSpendableUtxos(
          group.systemId,
          group.systemId,
          [sourceAddress],
        ),
        excludedUtxos,
      );
  const requiredFeeSats = usesCurrencyTransfer
    ? SPENDABLE_KEY_CLAIM_IDENTITY_SWEEP_FEE_SATS
    : SPENDABLE_KEY_CLAIM_FEE_SATS;
  const nativeOutputSats = outputs.reduce((total, output) => {
    return output.currency === group.systemId
      ? total.plus(output.satoshis)
      : total;
  }, BigNumber(0));
  const walletRequiredNativeSats = requiredFeeSats.plus(nativeOutputSats);

  if (
    getNativeBalance(group.systemId, sourceUtxos)
      .isGreaterThanOrEqualTo(walletRequiredNativeSats)
  ) {
    return {
      utxos: sourceUtxos,
      changeAddress: sourceAddress,
      usesIdentityFeeFunds: false,
      expectedFeeSats: requiredFeeSats,
    };
  }

  if (usesCurrencyTransfer) {
    throw new Error(
      withUnsupportedFundingHint(
        `Wallet does not contain enough native funds for the gift card outputs and transaction fee on ${group.systemId}.`,
        hasUnsupported,
      ),
    );
  }

  const identityFeeUtxos = getIdentityFeeUtxos(
    group.systemId,
    getIdentityFunding(identity, identityFundingByKey),
    requiredFeeSats.plus(SPENDABLE_KEY_CLAIM_FEE_SATS),
    BigNumber(0),
    excludedUtxos,
  );

  if (identityFeeUtxos == null) {
    throw new Error(
      withUnsupportedFundingHint(
        `Wallet cannot fund the transaction fee, and the VerusID does not contain enough native funds to pay it while retaining the gift card claim fee on ${group.systemId}.`,
        hasUnsupported,
      ),
    );
  }

  return {
    utxos: identityFeeUtxos,
    changeAddress: identity.identityAddress,
    usesIdentityFeeFunds: true,
    expectedFeeSats: requiredFeeSats,
  };
};

const buildIdentityFundingTransaction = async ({
  group,
  identity,
  sourceCoin,
  sourceAddress,
  cardAddress,
  outputs = [],
  identityFundingByKey,
  requestIsTestnet,
  excludedUtxos = [],
}) => {
  const {identityResult, updatableIdentity} = await getIdentityUpdate(
    group.systemId,
    identity.identityAddress,
  );

  updatableIdentity.identity.setPrimaryAddresses([cardAddress]);

  const inputPlan = await getIdentityFundingInputPlan({
    group,
    identity,
    sourceAddress,
    outputs,
    identityFundingByKey,
    excludedUtxos,
  });
  const updateTx = outputs.length > 0
    ? await createUpdateIdentityWithCurrencyTransferTx({
        systemId: group.systemId,
        identity: updatableIdentity.identity,
        changeAaddr: inputPlan.changeAddress,
        rawIdTx: updatableIdentity.tx,
        idHeight: identityResult.blockheight,
        currencyTransferOutputs: toCurrencyTransferOutputs(outputs, getTransferDestinationKey),
        utxos: inputPlan.utxos,
        maxFee: SPENDABLE_KEY_CLAIM_IDENTITY_SWEEP_FEE_COINS,
        expectedIdentityPrimaryAddress: cardAddress,
        isTestnet: requestIsTestnet,
      })
    : await createUpdateIdentityTxWithUtxos({
        systemId: group.systemId,
        identity: updatableIdentity.identity,
        changeAaddr: inputPlan.changeAddress,
        rawIdTx: updatableIdentity.tx,
        idHeight: identityResult.blockheight,
        utxos: inputPlan.utxos,
        maxFee: SPENDABLE_KEY_CLAIM_FEE_COINS,
        expectedIdentityPrimaryAddress: cardAddress,
        isTestnet: requestIsTestnet,
      });
  await verifyPendingIdentityFundingAtActiveHeight({type: 'identity', systemId: group.systemId, txHex: updateTx.hex, inputs: updateTx.utxos, fundingApproval: updateTx.fundingApproval});
  assertIdentityFundingSource(updateTx, group.systemId, inputPlan.changeAddress);
  const actualFeeSats = BigNumber(updateTx.fundingApproval.nativeFee);

  return {
    type: 'identity',
    systemId: group.systemId,
    txHex: updateTx.hex,
    inputs: updateTx.utxos,
    fundingApproval: updateTx.fundingApproval,
    signingCoinId: sourceCoin.id,
    sourceAddress,
    identity: {
      identityAddress: identity.identityAddress,
      fullyQualifiedName: identity.fullyQualifiedName || identity.name,
    },
    outputs: makeOutputSummaries(outputs),
    includesFunds: outputs.length > 0,
    usesIdentityFeeFunds: inputPlan.usesIdentityFeeFunds,
    feeSource: inputPlan.usesIdentityFeeFunds ? 'identity' : 'wallet',
    feeSats: actualFeeSats.toString(),
    deltas: updateTx.deltas,
    requestIsTestnet,
  };
};

export const preflightGiftCardFunding = async ({
  card,
  password,
  selections,
  identityFunding,
  activeCoinsForUser,
  activeAccount,
  onProgress,
}) => {
  const reviewContext = captureIdentityUpdateContext();
  if (!canStartGiftCardFunding(card) && hasGiftCardBeenShared(card)) {
    throw new Error(
      'Shared gift cards are single-use and cannot be funded after funds or a funding attempt have been recorded. Create a new gift card instead.',
    );
  }

  if (hasGiftCardShareReservation(card)) {
    throw new Error(GIFT_CARD_SHARE_IN_PROGRESS_MESSAGE);
  }

  if (card?.status?.state === GIFT_CARD_STATUS_REDEEMED || card?.status?.redeemed) {
    throw new Error('Redeemed gift cards cannot be funded.');
  }

  const baseGroups = getFundingGroups(selections);

  if (baseGroups.length === 0) {
    throw new Error('Select funds, a VerusID, or both before continuing.');
  }

  const topups = getGiftCardFundingTopups(selections, {identityFunding});
  const identityFundingByKey = getIdentityFundingByKey(identityFunding);
  const groups = addTopupsToGroups(
    baseGroups,
    topups,
    activeCoinsForUser,
    activeAccount,
  );
  const requestedSystems = groups.map(group => group.systemId);

  onProgress?.({phase: 'checking-protected-card'});
  await verifyGiftCardAddresses({
    card,
    password,
    activeCoinsForUser,
    systems: requestedSystems,
  });

  const transactions = [];

  for (const [groupIndex, group] of groups.entries()) {
    onProgress?.({
      phase: 'calculating-fees',
      current: groupIndex + 1,
      total: groups.length,
    });
    let reservedFundingUtxos = [];
    const cardAddress = card.addressesBySystem[group.systemId];
    const sourceCoin =
      group.funds[0]?.coinObj ||
      getActiveVrpcCoinForSystem(group.systemId, activeCoinsForUser, activeAccount);

    if (!sourceCoin) {
      throw new Error(`No active VRPC wallet found for ${group.systemId}.`);
    }

    const sourceAddress = getSourceAddress(sourceCoin, activeAccount);
    const destination = toTransferDestination(cardAddress);
    const fundOutputs = group.funds.map(fund => ({
      systemId: group.systemId,
      currency: fund.currencyId,
      satoshis: fund.satoshis,
      address: destination,
      isFeeTopup: fund.isFeeTopup,
    }));

    if (group.identities.length > 0) {
      const [firstIdentity, ...remainingIdentities] = group.identities;

      const firstTransaction = await buildIdentityFundingTransaction({
        group,
        identity: firstIdentity,
        sourceCoin,
        sourceAddress,
        cardAddress,
        outputs: fundOutputs,
        identityFundingByKey,
        requestIsTestnet: card.requestIsTestnet,
        excludedUtxos: reservedFundingUtxos,
      });
      transactions.push(firstTransaction);
      reservedFundingUtxos = uniqueUtxos([
        ...reservedFundingUtxos,
        ...firstTransaction.inputs,
      ]);

      for (const identity of remainingIdentities) {
        const transaction = await buildIdentityFundingTransaction({
          group,
          identity,
          sourceCoin,
          sourceAddress,
          cardAddress,
          identityFundingByKey,
          requestIsTestnet: card.requestIsTestnet,
          excludedUtxos: reservedFundingUtxos,
        });
        transactions.push(transaction);
        reservedFundingUtxos = uniqueUtxos([
          ...reservedFundingUtxos,
          ...transaction.inputs,
        ]);
      }
    } else if (fundOutputs.length > 0) {
      transactions.push(
        await buildCurrencyFundingTransaction({
          group,
          sourceCoin,
          sourceAddress,
          cardAddress,
        }),
      );
    }
  }

  assertIdentityUpdateContext(reviewContext);
  return {
    reviewContext,
    ownerAccountHash: reviewContext.sessionScope.accountHash,
    cardId: card.id,
    selections,
    topups,
    transactions,
    createdAt: Date.now(),
  };
};

const signCurrencyFundingTransaction = async transaction => {
  const spendingKey = await requestPrivKey(transaction.signingCoinId, VRPC);
  const signer = ECPair.fromWIF(spendingKey, networks.verus);
  const txb = getFundedTxBuilder(
    transaction.txHex,
    networks.verus,
    transaction.inputs.map(input => Buffer.from(input.script, 'hex')),
  );

  for (let i = 0; i < transaction.inputs.length; i++) {
    txb.sign(
      i,
      signer,
      null,
      Transaction.SIGHASH_ALL,
      transaction.inputs[i].satoshis,
    );
  }

  return txb.build().toHex();
};

const prepareGiftCardFundingBroadcast = async (preflightPlan, context) => {
  const transactions = [];

  for (const transaction of preflightPlan.transactions) {
    let rawTx;
    let identitySnapshots = [];

    if (transaction.type === 'identity') {
      assertIdentityUpdateContext(context);
      const spendingKey = await requestPrivKey(transaction.signingCoinId, VRPC);
      assertIdentityUpdateContext(context);
      const keys = transaction.inputs.map(() => [spendingKey]);
      // One read group checks the live state and resolves the signing authorities.
      const inspected = await inspectIdentityUpdateContext({...context, systemId: transaction.systemId}, {
        hex: transaction.txHex, utxos: transaction.inputs, fundingApproval: transaction.fundingApproval,
      }, {keys});
      identitySnapshots = inspected.identitySnapshots;
      verifyPendingIdentityFunding(transaction, inspected.lockContext);
      rawTx = signUpdateIdentityTx(
        transaction.systemId,
        transaction.txHex,
        transaction.inputs,
        keys,
        transaction.fundingApproval,
        inspected.lockContext,
      );
    } else if (transaction.type === 'currency') {
      rawTx = await signCurrencyFundingTransaction(transaction);
    } else {
      throw new Error(`Unsupported gift-card transaction type: ${transaction.type}`);
    }

    transactions.push({
      ...createPendingBroadcastTransaction({transaction: {...transaction, identitySnapshots}, rawTx}),
      fundingAddress: transaction.usesIdentityFeeFunds
        ? transaction.identity.identityAddress
        : transaction.sourceAddress,
    });
  }

  return createPendingBroadcast({
    kind: 'gift-card-funding',
    ownerAccountHash: context.sessionScope.accountHash,
    ownerWalletBinding: context.walletBinding,
    transactions,
  });
};

// A previously signed card can predate payer checks. Verify its immutable inputs
// only if reconciliation determines that the saved bytes still need to be sent.
const verifySavedFundingSource = async (receipt, activeCoinsForUser, activeAccount) => {
  const {fundingApproval, systemId} = receipt;
  if (receipt.type === 'identity') {
    // Older versions could prepare cards that the recipient cannot control.
    assertGiftIdentitySupported(extractIdOutputFromTx(receipt.rawTx));
  }

  if (fundingApproval) {
    // The durable broadcaster checks these input scripts against the SDK receipt.
    assertIdentityFundingSource(
      {fundingApproval, utxos: receipt.inputs},
      systemId,
      fundingApproval.changeAddress,
    );
    return;
  }

  let payer = receipt.fundingAddress;
  if (!payer && receipt.usesIdentityFeeFunds) payer = receipt.identity?.identityAddress;
  if (!payer) {
    // Released cards selected their VRPC wallet from the first currency funded.
    const currency = receipt.outputs?.[0]?.currencyId || systemId;
    const coin = getSourceCoinForCurrency(systemId, currency, activeCoinsForUser, activeAccount);
    if (!coin) throw new Error('Open the original funding wallet to retry this gift card.');
    payer = getSourceAddress(coin, activeAccount);
  }

  const used = getUsedUtxos(receipt.rawTx, receipt.inputs);
  const inputs = await getFundingPrevouts(systemId, used);
  const signed = Transaction.fromHex(receipt.rawTx, networks.verus);
  signed.ins = signed.ins.filter((_, index) => {
    const input = inputs[index];
    const output = {value: input.satoshis, script: Buffer.from(input.script, 'hex')};
    if (receipt.type === 'identity' && isEmptyIdentityMetadata(output)) return false;

    identityOutputAmounts(output, systemId, payer);
    return true;
  });

  // The released receipt retains the exact signed outputs. Count those outputs
  // against the authenticated monetary inputs, omitting only zero-value metadata.
  const fundedHex = signed.toHex();
  signed.ins = [];
  const validation = validateFundedCurrencyTransfer(
    systemId, fundedHex, signed.toHex(), payer, networks.verus, inputs,
  );
  const maximum = receipt.type === 'identity' && receipt.outputs?.length
    ? SPENDABLE_KEY_CLAIM_IDENTITY_SWEEP_FEE_SATS
    : getParentFeeSats(systemId, receipt.outputs);

  checkGiftFundingFees(validation, systemId, maximum, 'gift card funding');
};

export const broadcastGiftCardFunding = async ({
  activeAccount,
  activeCoinsForUser,
  preflightPlan = null,
  pendingBroadcast = null,
  loadPendingBroadcast,
  persistPendingBroadcast,
  requestTimeoutMs,
}) => {
  if (pendingBroadcast == null && preflightPlan == null) {
    throw new Error('Gift-card funding requires a preflight plan or pending broadcast.');
  }

  // A fresh review must retain its original session. Only persisted signed
  // receipts resume with a newly captured runtime context.
  const operationContext = pendingBroadcast != null
    ? captureIdentityUpdateContext() : preflightPlan?.reviewContext;
  if (!operationContext) throw new Error('The transaction review is incomplete. Review it again before signing.');
  assertIdentityUpdateContext(operationContext);
  if (pendingBroadcast == null && preflightPlan.ownerAccountHash !== operationContext.sessionScope.accountHash) {
    throw new Error('The reviewed transaction belongs to another profile.');
  }

  let durableBroadcast = pendingBroadcast ||
    await prepareGiftCardFundingBroadcast(preflightPlan, operationContext);

  // Released gift records predate owner bindings and identity funding approvals.
  // Recover only the authoritative signed batch from this profile's gift store.
  const resumeSavedTransactions = pendingBroadcast != null && (
    (pendingBroadcast.ownerAccountHash == null &&
      pendingBroadcast.ownerWalletBinding == null) ||
    pendingBroadcast.transactions?.some(transaction =>
      transaction.type === 'identity' && transaction.fundingApproval == null,
    )
  );

  if (resumeSavedTransactions) {
    durableBroadcast = await loadMatchingPendingBroadcast(
      pendingBroadcast,
      loadPendingBroadcast,
    );
    assertIdentityUpdateContext(operationContext);
  }

  const storedWithoutOwner = resumeSavedTransactions &&
    durableBroadcast.ownerAccountHash == null &&
    durableBroadcast.ownerWalletBinding == null;

  if (!storedWithoutOwner &&
      durableBroadcast.ownerAccountHash !== operationContext.sessionScope.accountHash) {
    throw new Error('This saved funding operation belongs to another profile or is missing its profile binding.');
  }

  if (!storedWithoutOwner &&
      durableBroadcast.ownerWalletBinding !== operationContext.walletBinding) {
    throw new Error('This saved funding operation belongs to different wallet addresses.');
  }

  const verifiedSources = new Set();

  try {
    const result = await broadcastPendingTransactions({
      pendingBroadcast: durableBroadcast,
      resumeSavedTransactions,
      identityContext: operationContext,
      persistPendingBroadcast,
      requestTimeoutMs,
      assertCurrent: () => assertIdentityUpdateContext(operationContext),
      beforeSend: async transaction => {
        assertIdentityUpdateContext(operationContext);
        if (pendingBroadcast && !verifiedSources.has(transaction.txid)) {
          await verifySavedFundingSource(transaction, activeCoinsForUser, activeAccount);
          assertIdentityUpdateContext(operationContext);
          verifiedSources.add(transaction.txid);
        }

        if (
          transaction.type === 'identity' &&
          !(resumeSavedTransactions && transaction.fundingApproval == null)
        ) {
          await validateIdentityUpdateContext({...operationContext, systemId: transaction.systemId, identitySnapshots: transaction.identitySnapshots}, {
            hex: transaction.rawTx, utxos: transaction.inputs, fundingApproval: transaction.fundingApproval,
          });
        }
      },
    });

    return {
      preflightPlan,
      ...result,
    };
  } catch (e) {
    const error = e instanceof Error ? e : new Error(String(e));

    error.preflightPlan = preflightPlan;
    throw error;
  }
};

export const getGiftCardServiceDefaults = () => ({
  version: GIFT_CARD_STORAGE_VERSION,
  introSeen: false,
  cards: {},
});

const normalizeGiftCardCards = cards => {
  if (cards == null || typeof cards !== 'object') return {};

  return Object.keys(cards).reduce((normalizedCards, key) => {
    const card = cards[key];

    if (card == null || typeof card !== 'object') return normalizedCards;

    const cardId =
      typeof card.id === 'string' && card.id.length > 0 ? card.id : key;

    normalizedCards[cardId] = {
      ...card,
      id: cardId,
      sharedAt: hasGiftCardBeenShared(card) ? Number(card.sharedAt) : null,
      shareAttempt: getGiftCardShareAttempt(card),
    };

    return normalizedCards;
  }, {});
};

export const normalizeGiftCardServiceData = data => {
  const defaults = getGiftCardServiceDefaults();

  if (data == null || typeof data !== 'object') return defaults;

  return {
    ...defaults,
    ...data,
    cards: normalizeGiftCardCards(data.cards),
  };
};

export const upsertGiftCard = (serviceData, card) => {
  const normalized = normalizeGiftCardServiceData(serviceData);
  const cards = Object.keys(normalized.cards).reduce((nextCards, key) => {
    const existingCard = normalized.cards[key];

    if (key === card.id || existingCard?.id === card.id) return nextCards;

    nextCards[key] = existingCard;
    return nextCards;
  }, {});

  return {
    ...normalized,
    cards: {
      ...cards,
      [card.id]: card,
    },
  };
};

const getGiftCardPersistenceSnapshot = card => {
  if (card == null) return null;

  return {
    id: card.id,
    version: card.version,
    label: card.label,
    createdAt: card.createdAt,
    updatedAt: card.updatedAt,
    sharedAt: hasGiftCardBeenShared(card) ? Number(card.sharedAt) : null,
    shareAttempt: getGiftCardShareAttempt(card),
    requestIsTestnet: card.requestIsTestnet,
    encrypted: card.encrypted,
    kdfIters: card.kdfIters,
    requestUri: card.requestUri,
    requestBufferString: card.requestBufferString,
    addressesBySystem: card.addressesBySystem || {},
    status: card.status || null,
    fundingHistory: card.fundingHistory || [],
  };
};

export const upsertGiftCardIfUnchanged = (
  serviceData,
  expectedCard,
  nextCard,
) => {
  const normalized = normalizeGiftCardServiceData(serviceData);
  const currentCard = normalized.cards?.[expectedCard?.id];

  if (currentCard == null) return normalized;

  if (
    JSON.stringify(getGiftCardPersistenceSnapshot(currentCard)) !==
    JSON.stringify(getGiftCardPersistenceSnapshot(expectedCard))
  ) {
    return normalized;
  }

  return upsertGiftCard(normalized, nextCard);
};

export const removeGiftCard = (serviceData, cardId) => {
  const normalized = normalizeGiftCardServiceData(serviceData);
  const cards = Object.keys(normalized.cards).reduce((nextCards, key) => {
    const card = normalized.cards[key];

    if (key === cardId || card?.id === cardId) return nextCards;

    nextCards[key] = card;
    return nextCards;
  }, {});

  return {
    ...normalized,
    cards,
  };
};

export const removeGiftCardIfUnchangedAndDeletable = (
  serviceData,
  expectedCard,
) => {
  const normalized = normalizeGiftCardServiceData(serviceData);
  const currentCard = normalized.cards?.[expectedCard?.id];

  if (currentCard == null) return normalized;

  if (
    JSON.stringify(getGiftCardPersistenceSnapshot(currentCard)) !==
      JSON.stringify(getGiftCardPersistenceSnapshot(expectedCard)) ||
    !canDeleteGiftCard(currentCard)
  ) {
    return normalized;
  }

  return removeGiftCard(normalized, expectedCard.id);
};
