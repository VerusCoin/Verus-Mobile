import {Buffer} from 'buffer';
import BigNumber from 'bignumber.js';
import {Transaction, networks} from '@bitgo/utxo-lib';
import {
  AuthorizationStorageBindingCredential,
  ContentMultiMap,
  ContentMultiMapRemove,
  ContentMultiMapRemoveKey,
  CredentialKey,
  DataDescriptor,
  DataDescriptorKey,
  Identity,
  IdentityScript,
  VdxfUniValue,
} from 'verus-typescript-primitives';
import {
  defaultIdentityUpdateFeeCap,
  identityUpdateFeeCap,
} from 'verusid-ts-client/lib/identity/updateFundingVerification';
import {nativeAmount} from 'verusid-ts-client/lib/identity/fundingPrimitives';
import {identityUpdateFeeFactor} from '../identityManagement/identityDefinition';
import {toTransferDestination} from '../spendableKey/claimHelpers';

const ATOMIC_UNITS_PER_COIN = 100000000;
const REMOVAL_FEE_MARGIN = '1.25';
const AUTHENTICATION_TAG_BYTES = 16;
const EPHEMERAL_PUBLIC_KEY_BYTES = 32;

// A completed transparent transaction gets three outputs in its base relay fee.
// fundrawtransaction sets aside two of those slots for change when quoting
// an unfunded update. Only the identity scripts can exceed the size thresholds.
export const authorizationFee = (updates, paymentCount, outputAllowance) => {
  const identityUnits = updates.reduce(
    (sum, {identity}) => sum + identityUpdateFeeFactor(identity), 0,
  );
  const extraOutputs = Math.max(0, updates.length + paymentCount - outputAllowance);
  let units = Math.max(1, identityUnits) + extraOutputs;

  if (!identityUnits || extraOutputs) {
    for (const {identity} of updates) {
      const size = IdentityScript.fromIdentity(identity).toBuffer().length;
      if (size > 2000) units++;
      if (size > 4000) units++;
    }
  }

  return units * 10000;
};

/** Match the serialized size of a replacement credential in the removal fee estimate. */
const storageReplacementPlaceholder = payload => {
  const credential =
    AuthorizationStorageBindingCredential.fromPayload(payload).toCredential();
  const innerDescriptor = new DataDescriptor({
    objectdata: new VdxfUniValue({
      values: [{[CredentialKey.vdxfid]: credential}],
    }).toBuffer(),
  });
  const plaintextLength = new VdxfUniValue({
    values: [{[DataDescriptorKey.vdxfid]: innerDescriptor}],
  }).getByteLength();

  // The tag, public key and CompactSize length prefixes count toward the fee.
  // Zero-filled fields are sufficient for this unsigned template.
  const descriptor = new DataDescriptor({
    flags: DataDescriptor.FLAG_ENCRYPTED_DATA,
    objectdata: Buffer.alloc(plaintextLength + AUTHENTICATION_TAG_BYTES),
    epk: Buffer.alloc(EPHEMERAL_PUBLIC_KEY_BYTES),
  });
  return new VdxfUniValue({
    values: [{[DataDescriptorKey.vdxfid]: descriptor}],
  })
    .toBuffer()
    .toString('hex');
};

/** Allocate a gift using the existing size-aware fee policy, without an RPC quote. */
export const prepareAuthorizationGiftFunding = (
  updates,
  {
    userIdentityID,
    storageIdentities,
    existingRemovals = [],
    storageSystemReplacements,
  },
  fundingUtxos,
  systemID,
) => {
  const userUpdate = updates.find(
    update => update.identity.getIdentityAddress() === userIdentityID,
  );
  if (!userUpdate) {
    throw new Error('Gift funding needs the authorizing user identity.');
  }

  const storage = storageIdentities.map(json => Identity.fromJson(json));
  const storageIDs = storage.map(identity => identity.getIdentityAddress());
  if (
    new Set(storageIDs).size !== storageIDs.length ||
    storageIDs.includes(userIdentityID)
  ) {
    throw new Error('Gift funding needs distinct user and storage identities.');
  }

  // Estimate cleanup for existing approvals and the credentials being added.
  // Keeping every storage signing key in the template allows for a larger
  // output than the wallet-only key list used during removal.
  const userRemoval = new Identity();
  userRemoval.fromBuffer(userUpdate.identity.toBuffer());
  const newRemovals = [
    ...userRemoval.contentMultiMap.kvContent.entries(),
  ].flatMap(([key, values]) =>
    values.map(value =>
      ContentMultiMapRemove.removeStoredValue(
        key.toString(),
        Buffer.isBuffer(value) ? value : value.toBuffer(),
      ),
    ),
  );
  userRemoval.clearContentMultiMap();

  const removals = [
    ...existingRemovals,
    ...newRemovals.map(removal => removal.toJson()),
  ];
  const removalContent = {};

  if (removals.length) {
    removalContent[ContentMultiMapRemoveKey.vdxfid] = removals.map(removal => ({
      [ContentMultiMapRemoveKey.vdxfid]: removal,
    }));
  }

  if (storageSystemReplacements?.payloads.length) {
    // A surviving binding must retain its inherited non-root system after its
    // grant is deleted. Reserve both its removal marker and replacement value.
    removalContent[storageSystemReplacements.outerKey] =
      storageSystemReplacements.payloads.map(storageReplacementPlaceholder);
  }

  userRemoval.contentMultiMap = ContentMultiMap.fromJson(removalContent);
  storage.forEach(identity => identity.clearContentMultiMap());

  // The fee policy sizes the outputs. Reuse the network header and leave the
  // template unsigned. Round the removal allowance up to a whole atomic unit.
  const template = Transaction.fromHex(
    userUpdate.rawIdentityTransaction,
    networks.verus,
  );
  template.ins = [];
  template.outs = [userRemoval, ...storage].map(identity => ({
    value: 0,
    script: IdentityScript.fromIdentity(identity).toBuffer(),
  }));
  const reserve = new BigNumber(
    identityUpdateFeeCap(defaultIdentityUpdateFeeCap(template.toHex())),
  )
    .times(REMOVAL_FEE_MARGIN)
    .integerValue(BigNumber.ROUND_CEIL);

  const recipients = [userIdentityID, ...storageIDs];
  // Spend the relay fee for the actual outputs. The builder still enforces its
  // independent fee ceiling, and the larger removal allowance stays with U.
  const nativeFee = String(authorizationFee(updates, recipients.length, 3));
  const total = fundingUtxos.reduce(
    (sum, utxo) => sum.plus(nativeAmount(utxo.satoshis)),
    new BigNumber(0),
  );
  nativeAmount(total.toNumber());

  const available = total.minus(nativeFee);
  if (available.lt(reserve.plus(storageIDs.length))) {
    throw new Error(
      'The gift needs more native funds for setup, the access-removal reserve, and app storage.',
    );
  }

  // The user keeps the removal allowance, or the whole balance for a gift
  // without storage. The last storage recipient receives any division remainder.
  const userAmount = storageIDs.length ? reserve : available;
  const remaining = available.minus(userAmount);
  const share = storageIDs.length
    ? remaining.dividedToIntegerBy(storageIDs.length)
    : new BigNumber(0);
  const allocations = [
    userAmount,
    ...storageIDs.map((_, index) =>
      index === storageIDs.length - 1
        ? remaining.minus(share.times(index))
        : share,
    ),
  ].map((value, index) => ({
    identityID: recipients[index],
    atomic: value.toFixed(0),
    coins: value.dividedBy(ATOMIC_UNITS_PER_COIN).toFixed(),
  }));

  return {
    nativeFee,
    changeAddress: recipients[recipients.length - 1],
    allocatedAtomic: available.toFixed(0),
    currencyTransferOutputs: allocations.map(({identityID, atomic}) => ({
      address: toTransferDestination(identityID),
      currencies: {[systemID]: atomic},
    })),
    allocation: {
      currency: systemID,
      reserve: allocations[0],
      storage: allocations.slice(1),
    },
  };
};
