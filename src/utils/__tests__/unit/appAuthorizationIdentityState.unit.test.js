import {R_ADDR_VERSION, toBase58Check} from 'verus-typescript-primitives';
import {
  identityControl,
  identityKey,
  sameRevision,
} from '../../appAuthorization/identityState';

const walletKey = '11'.repeat(20);
const appKey = '22'.repeat(20);
const addr = keyID => toBase58Check(Buffer.from(keyID, 'hex'), R_ADDR_VERSION);
const revision = (keys, changes = {}) => ({
  status: 'active',
  blockheight: 5,
  identity: {primaryaddresses: keys.map(addr), minimumsignatures: 1, flags: 0},
  ...changes,
});

test('one key format names an identity on its system', () => {
  expect(identityKey({systemID: 'chain', identityID: 'user', title: 'x'})).toBe(
    'chain:user',
  );
});

test('revisions match on their outpoint, and on the block height when both carry one', () => {
  const read = {txid: 'aa', vout: 0, blockheight: 7};
  expect(sameRevision(read, {...read})).toBe(true);
  expect(sameRevision(read, {...read, blockheight: 8})).toBe(false);
  expect(sameRevision(read, {...read, vout: 1})).toBe(false);
  // A saved outpoint has no height.
  expect(sameRevision({txid: 'aa', vout: 0}, read)).toBe(true);
  expect(sameRevision(undefined, read)).toBe(false);
  expect(sameRevision(read, undefined)).toBe(false);
});

test('separates the wallet’s signing keys from every other authority', () => {
  const held = new Set([walletKey]);
  const identityAuthority = 'i4GC1YGEVD21afWudGoFJVdnfjJ5XWnCQv';
  const shared = revision([walletKey, appKey, walletKey]);
  shared.identity.primaryaddresses.push(identityAuthority);

  expect(identityControl(shared, held)).toEqual({
    walletKeys: [addr(walletKey), addr(walletKey)],
    foreignKeys: [addr(appKey), identityAuthority],
    signingKeyIDs: [walletKey],
    thresholdMet: true,
    active: true,
  });
  // A repeated address counts once toward the threshold.
  shared.identity.minimumsignatures = 2;
  expect(identityControl(shared, held).thresholdMet).toBe(false);
  expect(identityControl(revision([appKey]), held)).toMatchObject({
    walletKeys: [],
    thresholdMet: false,
  });
  expect(identityControl(revision([walletKey], {status: 'revoked'}), held).active).toBe(false);
  expect(identityControl(revision([walletKey], {blockheight: 0}), held).active).toBe(false);
});
