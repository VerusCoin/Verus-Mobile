import {Buffer} from 'buffer';
import {crypto as bcrypto} from '@bitgo/utxo-lib';

export const UNVERIFIED_PARENT = 'Unable to verify funding transaction.';
export const MISMATCHED_PARENT = 'Funding transaction does not match its output.';

const fail = () => {
  throw new Error(UNVERIFIED_PARENT);
};

/**
 * Read the transparent inputs and outputs of a transaction that carries
 * shielded components. The caller has already matched the bytes to their id,
 * so nothing after the outputs needs interpreting.
 */
const parseTransparentParts = bytes => {
  let offset = 0;

  const take = length => {
    if (length > bytes.length - offset) fail();
    offset += length;

    return bytes.subarray(offset - length, offset);
  };
  const uint32 = () => take(4).readUInt32LE(0);
  const varint = () => {
    const first = take(1)[0];
    if (first < 0xfd) return first;
    if (first === 0xfd) return take(2).readUInt16LE(0);
    if (first === 0xfe) return uint32();

    // Nothing that fits in a transaction needs a 64-bit count.
    return fail();
  };

  const header = uint32();
  // Overwintered transactions carry a version group before their inputs.
  if (header >>> 31 === 1) uint32();

  const ins = [];
  for (let i = varint(); i > 0; i--) {
    ins.push({
      hash: Buffer.from(take(32)),
      index: uint32(),
      script: Buffer.from(take(varint())),
      sequence: uint32(),
    });
  }

  const outs = [];
  for (let i = varint(); i > 0; i--) {
    const amount = take(8);
    const value = amount.readUInt32LE(4) * 0x100000000 + amount.readUInt32LE(0);
    // The transaction library represents amounts as exact numbers, as do its callers.
    if (value > Number.MAX_SAFE_INTEGER) fail();

    outs.push({value, script: Buffer.from(take(varint()))});
  }

  return {version: header & 0x7fffffff, ins, outs};
};

/** Transaction ids are the reversed double SHA-256 of the exact serialized bytes. */
export const hashTransactionId = bytes => Buffer.from(bcrypto.hash256(bytes)).reverse().toString('hex');

/**
 * Authenticate a parent transaction the transaction library cannot decode
 * because it has shielded spends, outputs or JoinSplits. The requested id
 * commits to every byte, so the transparent outputs read here are the real ones.
 */
export const readShieldedParentTransaction = (txid, hex) => {
  if (typeof hex !== 'string' || !/^(?:[0-9a-f]{2})+$/i.test(hex)) fail();

  const bytes = Buffer.from(hex, 'hex');
  if (hashTransactionId(bytes) !== txid) throw new Error(MISMATCHED_PARENT);

  const parsed = parseTransparentParts(bytes);
  const canonical = hex.toLowerCase();

  return {
    ...parsed,
    getId: () => txid,
    toHex: () => canonical,
  };
};

// Bytes that hash to their id never change, so one session-wide store serves
// every channel. Oldest entries leave first.
const MAX_VERIFIED_PARENTS = 500;
const verifiedParents = new Map();

/**
 * Return the authenticated parent of each id, keyed by id. `fetchVerified`
 * receives only the ids not yet seen this session and must resolve to their
 * hash-verified transactions in the same order.
 */
export const getVerifiedParents = async (systemId, txids, fetchVerified) => {
  const parents = new Map();
  const missing = [];

  for (const txid of new Set(txids)) {
    const cached = verifiedParents.get(`${systemId}:${txid}`);
    if (cached) parents.set(txid, cached);
    else missing.push(txid);
  }

  const fetched = missing.length ? await fetchVerified(missing) : [];
  missing.forEach((txid, index) => {
    if (verifiedParents.size >= MAX_VERIFIED_PARENTS) {
      verifiedParents.delete(verifiedParents.keys().next().value);
    }
    verifiedParents.set(`${systemId}:${txid}`, fetched[index]);
    parents.set(txid, fetched[index]);
  });

  return parents;
};

export const clearVerifiedParents = () => verifiedParents.clear();
