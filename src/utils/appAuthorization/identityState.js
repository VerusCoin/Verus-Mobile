import {normalizeIdentityKeyID} from 'verusid-ts-client';
import {IDENTITY_FLAG_TOKENIZED_CONTROL} from 'verus-typescript-primitives';

// Pure helpers shared by the app authorization modules.

/** The one `system:identity` key for user, app and delegate identities. */
export const identityKey = ({systemID, identityID}) =>
  `${systemID}:${identityID}`;

/**
 * The same identity outpoint. Two revisions read from a chain must also agree
 * on its block height; a saved outpoint that carries no height is matched on
 * the outpoint alone.
 */
export const sameRevision = (left, right) =>
  typeof left?.txid === 'string' &&
  Number.isSafeInteger(left.vout) &&
  left.txid === right?.txid &&
  left.vout === right?.vout &&
  (left.blockheight == null ||
    right.blockheight == null ||
    left.blockheight === right.blockheight);

/**
 * What this wallet holds of an identity's primary signing keys. Pure: it reads
 * public keys only and never proves that a private key can be opened.
 */
export const identityControl = (revision, walletKeyIDs) => {
  const walletKeys = [];
  const foreignKeys = [];
  const held = new Set();
  for (const address of revision.identity.primaryaddresses) {
    let keyID;
    try {
      keyID = normalizeIdentityKeyID(address);
    } catch (_) {
      // Not a key this wallet could hold.
    }
    if (keyID && walletKeyIDs.has(keyID)) {
      walletKeys.push(address);
      held.add(keyID);
    } else {
      foreignKeys.push(address);
    }
  }

  // A repeated address contributes only one key toward the signing threshold.
  const threshold = revision.identity.minimumsignatures;
  return {
    walletKeys,
    foreignKeys,
    signingKeyIDs: [...held],
    thresholdMet:
      Number.isSafeInteger(threshold) && threshold >= 1 && held.size >= threshold,
    active:
      revision.status === 'active' &&
      revision.blockheight > 0 &&
      (revision.identity.flags & IDENTITY_FLAG_TOKENIZED_CONTROL.toNumber()) ===
        0,
  };
};

/** The `result` of a JSON-RPC response, or its error. */
export const rpcResult = (response, message = 'Unable to verify chain state.') => {
  if (response?.error || response?.result == null)
    throw new Error(response?.error?.message || message);

  return response.result;
};
