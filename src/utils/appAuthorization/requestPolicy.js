import {Buffer} from 'buffer';
import {
  AuthorizationCredential,
  AuthorizationStorageBindingCredential,
  ContentMultiMapRemove,
  ContentMultiMapRemoveKey,
  Credential,
  DataDescriptor,
  DataDescriptorKey,
  FqnVdxfUniValue,
  fromBase58Check,
  getDataKey,
  I_ADDR_VERSION,
  toBase58Check,
  VdxfUniValue,
} from 'verus-typescript-primitives';
import {getKnownVDXFKeyName} from '../vdxf/vdxfTypeLabels';

const AUTHORIZATION_CREDENTIAL_KEYS = new Set([
  AuthorizationCredential.CREDENTIAL_KEY,
  AuthorizationStorageBindingCredential.CREDENTIAL_KEY,
]);
const MAX_REVIEW_DEPTH = 32;

/**
 * Generic credential import cannot substitute for app authorization consent.
 * Inspect typed and serialized plaintext before local encryption or upload
 * building; the dedicated authorization writer creates these records itself.
 */
export const assertNoAppAuthorizationCredentials = input => {
  const ancestors = new Set();
  const visit = (value, depth = 0) => {
    if (depth > MAX_REVIEW_DEPTH)
      throw new Error('Credential data is nested too deeply.');
    if (value == null) return;

    if (
      AUTHORIZATION_CREDENTIAL_KEYS.has(
        value.credentialKey || value.credentialkey,
      )
    ) {
      throw new Error(
        'App approvals and storage-management records require the dedicated app authorization review.',
      );
    }

    if (value instanceof Credential) return;
    if (
      Buffer.isBuffer(value) ||
      (typeof value === 'string' && /^(?:[0-9a-f]{2})+$/i.test(value))
    ) {
      const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value, 'hex');
      const decoded = new VdxfUniValue();
      try {
        if (
          decoded.fromBuffer(bytes) !== bytes.length ||
          !decoded.toBuffer().equals(bytes)
        )
          return;
      } catch (_) {
        return; // Unrecognized binary remains subject to the ordinary upload policy.
      }
      // Avoid rediscovering an opaque raw byte vector as its own wrapper.
      for (const entry of decoded.values) {
        for (const [key, child] of Object.entries(entry)) {
          if (key) visit(child, depth + 1);
        }
      }
      return;
    }

    if (typeof value !== 'object' || ancestors.has(value)) return;
    ancestors.add(value);
    try {
      if (value instanceof DataDescriptor) {
        if (!value.hasEncryptedData()) visit(value.objectdata, depth + 1);
      } else if (value instanceof FqnVdxfUniValue) {
        for (const [, child] of value.entries()) visit(child, depth + 1);
      } else if (value instanceof VdxfUniValue) {
        visit(value.values, depth + 1);
      } else if (value instanceof Map) {
        for (const child of value.values()) visit(child, depth + 1);
      } else {
        for (const child of Object.values(value)) visit(child, depth + 1);
      }
    } finally {
      ancestors.delete(value);
    }
  };
  visit(input);
};

const REMOVE_KEY = ContentMultiMapRemoveKey.vdxfid;
const AUTHORIZATION_REMOVAL_ERROR =
  'Removing app authorization records requires Connected apps.';
const unverifiableRemoval = () =>
  new Error(
    `This identity update contains a content removal that cannot be verified. ${AUTHORIZATION_REMOVAL_ERROR}`,
  );
const isPlainObject = value =>
  value != null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  !Buffer.isBuffer(value);

/** Accept a typed removal or its JSON form, including a doubly keyed one. */
const toRemoval = (value, depth = 0) => {
  if (depth > MAX_REVIEW_DEPTH) throw unverifiableRemoval();
  let removal = value;

  if (!(removal instanceof ContentMultiMapRemove)) {
    if (!isPlainObject(value)) throw unverifiableRemoval();
    if (isPlainObject(value[REMOVE_KEY])) {
      return toRemoval(value[REMOVE_KEY], depth + 1);
    }
    try {
      removal = ContentMultiMapRemove.fromJson(value);
    } catch (_) {
      throw unverifiableRemoval();
    }
  }

  let action;
  try {
    action = removal.action.toNumber();
    if (
      !removal.version.gte(ContentMultiMapRemove.VERSION_FIRST) ||
      !removal.version.lte(ContentMultiMapRemove.VERSION_LAST)
    ) {
      throw unverifiableRemoval();
    }
  } catch (_) {
    throw unverifiableRemoval();
  }

  if (action === ContentMultiMapRemove.ACTION_CLEAR_MAP.toNumber()) {
    return {clearMap: true};
  }
  if (
    action !== ContentMultiMapRemove.ACTION_REMOVE_ONE_KEYVALUE.toNumber() &&
    action !== ContentMultiMapRemove.ACTION_REMOVE_ALL_KEYVALUE.toNumber() &&
    action !== ContentMultiMapRemove.ACTION_REMOVE_ALL_KEY.toNumber()
  ) {
    throw unverifiableRemoval();
  }

  try {
    const decoded = fromBase58Check(removal.entryKey);
    if (decoded.version !== I_ADDR_VERSION || decoded.hash.length !== 20) {
      throw unverifiableRemoval();
    }
    // Compare the canonical address, not the caller's spelling of it.
    return {entryKey: toBase58Check(decoded.hash, I_ADDR_VERSION)};
  } catch (_) {
    throw unverifiableRemoval();
  }
};

const decodeRemovalBytes = bytes => {
  // Requests carry either the daemon's 20-byte key form or the compact-key
  // form used inside a PartialIdentity. Only a complete, canonical decoding
  // that yields typed entries is trusted.
  for (const Wrapper of [FqnVdxfUniValue, VdxfUniValue]) {
    const decoded = new Wrapper();
    try {
      if (
        decoded.fromBuffer(bytes) !== bytes.length ||
        !decoded.toBuffer().equals(bytes)
      )
        continue;
    } catch (_) {
      continue;
    }
    if (wrapperEntries(decoded).length) return decoded;
  }
  throw unverifiableRemoval();
};

const wrapperEntries = value => {
  if (value instanceof FqnVdxfUniValue) {
    return [...value.entries()].map(([key, child]) => [key.toAddress(), child]);
  }
  return (value.values || []).flatMap(entry => Object.entries(entry));
};

/**
 * Decode every removal instruction in one value stored under the remove key.
 * Anything that is not recognizably a removal fails closed: the wallet cannot
 * prove that an instruction it cannot read leaves authorization records alone.
 */
const collectRemovals = (value, removals, depth = 0) => {
  if (depth > MAX_REVIEW_DEPTH || value == null) throw unverifiableRemoval();

  if (Array.isArray(value)) {
    if (!value.length) throw unverifiableRemoval();
    value.forEach(child => collectRemovals(child, removals, depth + 1));
    return;
  }

  if (
    Buffer.isBuffer(value) ||
    (typeof value === 'string' && /^(?:[0-9a-f]{2})+$/i.test(value))
  ) {
    const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value, 'hex');
    collectRemovals(decodeRemovalBytes(bytes), removals, depth + 1);
    return;
  }

  if (value instanceof ContentMultiMapRemove) {
    removals.push(toRemoval(value));
    return;
  }

  if (value instanceof DataDescriptor) {
    if (value.hasEncryptedData() || !value.objectdata) {
      throw unverifiableRemoval();
    }
    collectRemovals(value.objectdata, removals, depth + 1);
    return;
  }

  if (value instanceof VdxfUniValue) {
    const entries = wrapperEntries(value);
    if (!entries.length) throw unverifiableRemoval();
    for (const [key, child] of entries) {
      if (key === REMOVE_KEY) removals.push(toRemoval(child));
      else if (key === DataDescriptorKey.vdxfid) {
        collectRemovals(
          child instanceof DataDescriptor ? child : new DataDescriptor(child),
          removals,
          depth + 1,
        );
      } else throw unverifiableRemoval();
    }
    return;
  }

  // JSON form: {[removeKey]: {version, action, entrykey, valuehash}}.
  if (isPlainObject(value) && isPlainObject(value[REMOVE_KEY])) {
    removals.push(toRemoval(value));
    return;
  }

  throw unverifiableRemoval();
};

/**
 * An opaque historical ciphertext is enough to resurrect a deleted approval,
 * and a removal is enough to delete one. Generic requests may add reviewed
 * plaintext credentials through the existing encryptor, but may neither write
 * directly into the derived self-credential bucket nor remove records from it.
 * Authorization and storage-management records are only deleted by the
 * dedicated Connected apps flows, which do not pass through this check.
 */
export const assertNoDirectAuthorizationBucketUpdates = async (
  details,
  subject,
  coin,
  context = {},
) => {
  assertNoAppAuthorizationCredentials(details);
  const cmm = details.identity?.contentMultiMap?.kvContent;
  const writes = [
    ...[...(cmm?.entries() || [])].filter(([, values]) => values.length),
    ...(details.signDataMap?.entries() || []),
  ];
  // A public name proves which bucket a key addresses. For compact keys,
  // verify the reviewed definition against the actual destination before
  // using it.
  const isOpaqueKey = (address, name = context.cmmDataKeys?.[address]?.vdxfuri) =>
    !getKnownVDXFKeyName(address) &&
    (typeof name !== 'string' ||
      !name.includes('::') ||
      getDataKey(name).id !== address);
  const opaqueKeys = new Set();
  for (const [key] of writes) {
    const address = key.toAddress();
    if (isOpaqueKey(address, key.isFQN() ? key.toString() : undefined)) {
      opaqueKeys.add(address);
    }
  }

  // The daemon executes removal instructions stored under the remove key.
  const removalValues = [...(cmm?.entries() || [])]
    .filter(([key, values]) => key.toAddress() === REMOVE_KEY && values.length)
    .flatMap(([, values]) => values);
  // An upload stored under the remove key has no reviewable removal content.
  const uploadsRemoval = [...(details.signDataMap?.entries() || [])].some(
    ([key]) => key.toAddress() === REMOVE_KEY,
  );
  if (!opaqueKeys.size && !removalValues.length && !uploadsRemoval) return;

  const identity = subject.identity || subject;
  const privateAddress =
    details.identity?.privateAddresses?.[0]?.toAddressString?.() ||
    identity.privateaddress;
  // Without a private address no self-encrypted bucket can exist.
  if (!privateAddress) return;

  if (uploadsRemoval) throw unverifiableRemoval();
  const removals = [];
  for (const value of removalValues) collectRemovals(value, removals);
  if (removals.some(removal => removal.clearMap)) {
    // The whole map necessarily includes the bucket, whose records may live
    // in earlier revisions that a current-identity read does not show.
    throw new Error(
      `Clearing all identity content would also remove app authorization records. ${AUTHORIZATION_REMOVAL_ERROR}`,
    );
  }
  const opaqueRemovals = new Set(
    removals.map(removal => removal.entryKey).filter(key => isOpaqueKey(key)),
  );
  if (!opaqueKeys.size && !opaqueRemovals.size) return;

  // Loaded lazily to keep the ordinary encryption helper's plaintext policy
  // check free of a module-initialization cycle.
  const {deriveCredentialSelfChannel} = require('../crypto/encryptCredentials');
  const {outerKey} = await deriveCredentialSelfChannel(
    coin.system_id,
    {
      ...identity,
      privateaddress: privateAddress,
    },
    coin,
    context,
  );
  context.assertActive?.();
  if (opaqueRemovals.has(outerKey)) {
    throw new Error(AUTHORIZATION_REMOVAL_ERROR);
  }
  if (opaqueKeys.has(outerKey)) {
    throw new Error(
      'Direct writes to the self-encrypted credential bucket require dedicated app authorization review.',
    );
  }
};
