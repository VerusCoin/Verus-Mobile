import {Buffer} from 'buffer';
import {
  AuthorizationCredential,
  BigNumber,
  ContentMultiMapRemove,
  ContentMultiMapRemoveKey,
  CredentialKey,
  DataDescriptor,
  DataDescriptorKey,
  IdentityUpdateRequestDetails,
  IDENTITY_CREDENTIAL,
  DATA_TYPE_DEFINEDKEY,
  getDataKey,
  KvMap,
  VdxfUniValue,
  toIAddress,
} from 'verus-typescript-primitives';
import {
  assertAuthorizationCredentialsComplete,
  loadAuthorizationCredentials,
  invalidateAuthorizationCredentials,
  buildAuthorizationRemovals,
  encryptProjectedAuthorizationCredentials,
} from '../../appAuthorization/credentials';
import {
  assertNoAppAuthorizationCredentials,
  assertNoDirectAuthorizationBucketUpdates,
} from '../../appAuthorization/requestPolicy';

let mockState;
let mockRevision;
let mockSnapshot;
let mockCredentials;
let mockListener;
const mockLoadContent = jest.fn();
const mockDecrypt = jest.fn();
const mockControl = jest.fn();
const mockBlock = jest.fn();
const mockDerive = jest.fn();
const mockWalletKeys = jest.fn();
const mockResolveIdentities = jest.fn();

jest.mock('../../../store', () => ({
  getState: () => mockState,
  subscribe: callback => {
    mockListener = callback;
    return () => {};
  },
}));
jest.mock('verusid-ts-client', () => ({
  ...jest.requireActual('verusid-ts-client'),
  loadCurrentIdentityContent: (...args) => mockLoadContent(...args),
  loadIdentityRevision: async () => mockRevision,
  resolveAppAuthorizationIdentities: (...args) =>
    mockResolveIdentities(...args),
}));
jest.mock('../../appAuthorization/controls', () => ({
  authorizationContext: (context = {}) => ({
    ...context,
    assertActive: context.assertActive || (() => {}),
  }),
  authorizationRelatedSource: (systemID, source) => ({...source, systemID}),
  authorizationSource: systemID => ({
    systemID,
    rootSystemID: require('verus-typescript-primitives').DEFAULT_VERUS_CHAINID,
    coin: {system_id: systemID, id: 'VRSC'},
    rpc: {
      instance: {defaults: {baseURL: 'https://example.invalid'}},
      getBlock: (...args) => mockBlock(...args),
    },
  }),
  assertIndependentIdentityControl: (...args) => mockControl(...args),
  profileAuthorizationKeyIDs: (...args) =>
    new Set(mockWalletKeys(...args).map(key => key.keyID)),
}));
jest.mock('../../crypto/encryptCredentials', () => ({
  deriveCredentialSelfChannel: (...args) => mockDerive(...args),
}));
jest.mock('../../crypto/encryptDataDescriptor', () => ({
  encryptCredentialToDescriptor: jest.fn(),
}));
jest.mock('../../deeplink/credentials/scopedCredentials', () => ({
  decryptAuthorizationCredentialValue: (...args) => mockDecrypt(...args),
}));

const systemID = toIAddress('VRSC', 'VRSC');
const identityID = toIAddress('user', 'VRSC');
const outerKey = toIAddress('self-bucket', 'VRSC');
const user = {identityID, systemID};
const grant = new AuthorizationCredential({
  version: new BigNumber(1),
  flags: new BigNumber(0),
  grantID: '11'.repeat(32),
  delegateSystemID: systemID,
  delegateRevision: {txid: '33'.repeat(32), vout: 0},
  delegatorRevision: {txid: '44'.repeat(32), vout: 0},
});

beforeEach(() => {
  jest.clearAllMocks();
  invalidateAuthorizationCredentials();
  mockState = {
    authentication: {
      sessionEpoch: 1,
      signedIn: true,
      activeAccount: {accountHash: 'profile'},
    },
  };
  mockRevision = {
    systemID,
    txid: '22'.repeat(32),
    vout: 0,
    blockheight: 10,
    identity: {
      identityaddress: identityID,
      privateaddress: 'shielded-address',
      contentmultimap: {[outerKey]: ['0102']},
    },
  };
  mockSnapshot = {
    revision: mockRevision,
    readHeight: 15,
    blockHash: '44'.repeat(32),
  };
  mockCredentials = [grant.toCredential()];
  mockResolveIdentities.mockReset().mockResolvedValue({
    appID: toIAddress('app', 'VRSC'),
    delegateID: toIAddress('delegate', 'VRSC'),
    delegate: {txid: grant.data.delegateRevision.txid},
    delegator: {txid: grant.data.delegatorRevision.txid},
  });
  mockLoadContent.mockImplementation(async () => mockSnapshot);
  mockControl.mockImplementation(async () => mockRevision);
  mockBlock.mockImplementation(async () => ({
    result: {height: 15, hash: '44'.repeat(32), confirmations: 1},
  }));
  mockDerive.mockResolvedValue({
    address: 'shielded-address',
    ivk: '55'.repeat(32),
    outerKey,
  });
  mockDecrypt.mockImplementation(async () => mockCredentials);
});

it('filters by the derived outer key, excludes sibling CMM and retains exact source bytes', async () => {
  mockSnapshot.revision.identity.contentmultimap[
    toIAddress('unrelated', 'VRSC')
  ] = ['ffff'];
  const view = await loadAuthorizationCredentials(user);
  expect(mockLoadContent).toHaveBeenCalledWith(
    expect.objectContaining({systemID}),
    user,
    outerKey,
  );
  expect(mockDecrypt).toHaveBeenCalledTimes(1);
  expect(view.grants[0].source).toEqual({
    ...user,
    outerKey,
    storedValue: Buffer.from('0102', 'hex'),
  });
  expect(view.grants[0].record.toPayload()).toEqual(grant.toPayload());
  expect(view.grants[0].identities).toMatchObject({
    appID: toIAddress('app', 'VRSC'),
    delegateID: toIAddress('delegate', 'VRSC'),
  });
  expect(view.grants[0].record.toPayload()).not.toHaveProperty('a');
  expect(view.grants[0].record.toPayload()).not.toHaveProperty('d');
  expect(buildAuthorizationRemovals(view.grants)[0].toJson()).toEqual(
    ContentMultiMapRemove.removeStoredValue(
      outerKey,
      Buffer.from('0102', 'hex'),
    ).toJson(),
  );
});

it('resolves an omitted grant system on the network root instead of its containing PBaaS chain', async () => {
  const hostUser = {...user, systemID: toIAddress('host-chain', 'VRSC')};
  mockRevision.systemID = hostUser.systemID;
  const compactGrant = new AuthorizationCredential({
    ...grant.data,
    delegateSystemID: undefined,
  });
  mockCredentials = [compactGrant.toCredential()];

  const view = await loadAuthorizationCredentials(hostUser);

  expect(view.rootSystemID).toBe(systemID);
  expect(view.grants[0].source.systemID).toBe(hostUser.systemID);
  expect(mockResolveIdentities).toHaveBeenCalledWith(
    expect.objectContaining({systemID, rootSystemID: systemID}),
    expect.any(AuthorizationCredential),
    expect.objectContaining({systemID}),
  );
  expect(view.grants[0].record.toPayload()).not.toHaveProperty('s');
});

it('resolves the delegate and app outpoints on their independently recorded systems', async () => {
  const appSystem = toIAddress('app-chain', 'VRSC');
  mockCredentials = [
    new AuthorizationCredential({
      ...grant.data,
      delegatorSystemID: appSystem,
    }).toCredential(),
  ];
  const view = await loadAuthorizationCredentials(user);
  expect(mockResolveIdentities).toHaveBeenCalledWith(
    expect.objectContaining({systemID: user.systemID}),
    view.grants[0].record,
    expect.objectContaining({systemID: appSystem}),
  );
});

it('retains unresolved grants for removal and retries identity resolution without decrypting again', async () => {
  mockResolveIdentities.mockRejectedValueOnce(new Error('History unavailable'));
  const unresolved = await loadAuthorizationCredentials(user);
  expect(unresolved.grants[0].identities).toBeUndefined();
  expect(unresolved.grants[0].identityError).toBe('History unavailable');
  expect(buildAuthorizationRemovals(unresolved.grants)).toHaveLength(1);

  const resolved = await loadAuthorizationCredentials(user);
  expect(resolved.grants[0].identities.appID).toBe(toIAddress('app', 'VRSC'));
  expect(resolved.grants[0].identityError).toBeUndefined();
  expect(mockResolveIdentities).toHaveBeenCalledTimes(2);
  expect(mockDecrypt).toHaveBeenCalledTimes(1);
});

it('reuses decoding at an unchanged revision while checking current control on every load', async () => {
  await loadAuthorizationCredentials(user);
  await loadAuthorizationCredentials(user);
  expect(mockLoadContent).toHaveBeenCalledTimes(1);
  expect(mockDecrypt).toHaveBeenCalledTimes(1);
  expect(mockControl).toHaveBeenCalledTimes(2);
  expect(mockDerive).toHaveBeenCalledTimes(1);
  expect(mockBlock).toHaveBeenCalledTimes(2);
});

it('reuses unchanged ciphertext across revisions and forgets deleted ciphertext', async () => {
  await loadAuthorizationCredentials(user);
  mockRevision = {
    ...mockRevision,
    txid: '66'.repeat(32),
    identity: {
      ...mockRevision.identity,
      contentmultimap: {[outerKey]: ['0102', '0304']},
    },
  };
  mockSnapshot = {...mockSnapshot, revision: mockRevision};
  await loadAuthorizationCredentials(user);
  expect(
    mockDecrypt.mock.calls.map(([bytes]) => bytes.toString('hex')),
  ).toEqual(['0102', '0304']);

  mockRevision = {
    ...mockRevision,
    txid: '77'.repeat(32),
    identity: {
      ...mockRevision.identity,
      contentmultimap: {[outerKey]: ['0304']},
    },
  };
  mockSnapshot = {...mockSnapshot, revision: mockRevision};
  const removed = await loadAuthorizationCredentials(user);
  expect(
    removed.entries.map(entry => entry.source.storedValue.toString('hex')),
  ).toEqual(['0304']);
  expect(mockDecrypt).toHaveBeenCalledTimes(2);

  mockRevision = {
    ...mockRevision,
    txid: '88'.repeat(32),
    identity: {
      ...mockRevision.identity,
      contentmultimap: {[outerKey]: ['0102', '0304']},
    },
  };
  mockSnapshot = {...mockSnapshot, revision: mockRevision};
  await loadAuthorizationCredentials(user);
  expect(
    mockDecrypt.mock.calls.map(([bytes]) => bytes.toString('hex')),
  ).toEqual(['0102', '0304', '0102']);
});

it.each(['profile', 'key record', 'network'])(
  'does not reuse decoded credentials after a %s change even before a store notification',
  async change => {
    await loadAuthorizationCredentials(user);
    if (change === 'profile')
      mockState.authentication.activeAccount.accountHash = 'other-profile';
    if (change === 'key record')
      mockState.authentication.activeAccount.keys = {
        VRSC: {vrpc: {encryptedPrivKey: 'changed'}},
      };
    if (change === 'network')
      mockState.authentication.activeAccount.testnetOverrides = {VRSC: true};
    await loadAuthorizationCredentials(user);
    expect(mockDerive).toHaveBeenCalledTimes(2);
    expect(mockDecrypt).toHaveBeenCalledTimes(2);
  },
);

it('retains exact native removal bytes when Core renders typed descriptor JSON', async () => {
  const descriptor = new DataDescriptor({
    flags: DataDescriptor.FLAG_ENCRYPTED_DATA,
    epk: Buffer.alloc(32, 3),
    objectdata: Buffer.alloc(48, 4),
  });
  const expected = new VdxfUniValue({
    values: [{[DataDescriptorKey.vdxfid]: descriptor}],
  }).toBuffer();
  mockRevision.identity.contentmultimap[outerKey] = [
    {[DataDescriptorKey.vdxfid]: descriptor.toJson()},
  ];
  const view = await loadAuthorizationCredentials(user);
  expect(mockDecrypt.mock.calls[0][0]).toEqual(expected);
  expect(view.grants[0].source.storedValue).toEqual(expected);
  expect(buildAuthorizationRemovals(view.grants)[0].toJson()).toEqual(
    ContentMultiMapRemove.removeStoredValue(outerKey, expected).toJson(),
  );
});

it('replaces effective membership after deletion instead of merging old grants', async () => {
  await loadAuthorizationCredentials(user);
  mockRevision = {
    ...mockRevision,
    txid: '66'.repeat(32),
    identity: {...mockRevision.identity, contentmultimap: {}},
  };
  mockSnapshot = {...mockSnapshot, revision: mockRevision};
  const view = await loadAuthorizationCredentials(user);
  expect(view.grants).toEqual([]);
  expect(mockLoadContent).toHaveBeenCalledTimes(2);
});

const loadComplete = async (...args) =>
  assertAuthorizationCredentialsComplete(
    await loadAuthorizationCredentials(...args),
  );

it('refuses an incomplete decrypt or malformed supported record rather than authorizing a partial view', async () => {
  mockSnapshot.revision.identity.contentmultimap[outerKey].push('0304');
  mockDecrypt.mockImplementation(async bytes => {
    if (bytes.toString('hex') === '0304')
      throw new Error('Authentication failed');
    return mockCredentials;
  });
  await expect(loadComplete(user)).rejects.toThrow(
    'Authentication failed',
  );
  mockDecrypt.mockImplementation(async () => [
    {
      ...grant.toCredential(),
      credential: {...grant.toPayload(), permissions: {}},
    },
  ]);
  await expect(loadComplete(user)).rejects.toThrow();
});

it('rejects a U update after bucket loading and a reorganization during cached lookup', async () => {
  mockLoadContent.mockImplementation(async () => {
    const snapshot = mockSnapshot;
    mockRevision = {...mockRevision, txid: '66'.repeat(32)};
    return snapshot;
  });
  await expect(loadAuthorizationCredentials(user)).rejects.toThrow(
    /content changed/,
  );
  mockRevision = mockSnapshot.revision;
  mockLoadContent.mockImplementation(async () => mockSnapshot);
  await loadAuthorizationCredentials(user);
  mockBlock.mockResolvedValue({
    result: {height: 15, hash: '77'.repeat(32), confirmations: 1},
  });
  await expect(loadAuthorizationCredentials(user)).rejects.toThrow(
    /content changed/,
  );

  // Failed final evidence must evict decoded data before any subsequent retry.
  const decodesBeforeRetry = mockDecrypt.mock.calls.length;
  mockBlock.mockResolvedValue({
    result: {height: 15, hash: '44'.repeat(32), confirmations: 1},
  });
  await loadAuthorizationCredentials(user);
  expect(mockDecrypt).toHaveBeenCalledTimes(decodesBeforeRetry + 1);
});

it('clears decoded material on session change', async () => {
  await loadAuthorizationCredentials(user);
  mockState.authentication.sessionEpoch++;
  mockListener();
  await loadAuthorizationCredentials(user);
  expect(mockDecrypt).toHaveBeenCalledTimes(2);
});

it('rejects authorization credentials hidden in serialized plaintext import data', () => {
  const bytes = new VdxfUniValue({
    values: [{[CredentialKey.vdxfid]: grant.toCredential()}],
  }).toBuffer();
  expect(() => assertNoAppAuthorizationCredentials({data: bytes})).toThrow(
    /dedicated app authorization/,
  );
});

it('rejects reinsertion of opaque historical ciphertext into the self bucket but permits the plaintext credential route', async () => {
  const details = IdentityUpdateRequestDetails.fromCLIJson({
    name: 'user',
    parent: systemID,
    contentmultimap: {[outerKey]: ['0102']},
  });
  await expect(
    assertNoDirectAuthorizationBucketUpdates(details, mockRevision, {
      system_id: systemID,
      id: 'VRSC',
    }),
  ).rejects.toThrow(/Direct writes/);
  const ordinary = IdentityUpdateRequestDetails.fromCLIJson({
    name: 'user',
    parent: systemID,
    contentmultimap: {[IDENTITY_CREDENTIAL.vdxfid]: ['0102']},
  });
  await expect(
    assertNoDirectAuthorizationBucketUpdates(ordinary, mockRevision, {
      system_id: systemID,
      id: 'VRSC',
    }),
  ).resolves.toBeUndefined();
});

it('allows named public writes and uploads without opening the subject’s shielded key', async () => {
  const uri = 'app::profile.photo';
  const customID = getDataKey(uri).id;
  const coin = {system_id: systemID, id: 'VRSC'};
  const details = IdentityUpdateRequestDetails.fromCLIJson({
    name: 'user',
    parent: systemID,
    contentmultimap: {[uri]: ['0102'], [DATA_TYPE_DEFINEDKEY.vdxfid]: ['0102']},
  });
  details.signDataMap = new KvMap();
  details.signDataMap.setByAddress(customID, {});
  const labels = {cmmDataKeys: {[customID]: {vdxfuri: uri}}};
  mockDerive.mockRejectedValue(new Error('No matching shielded key'));
  await expect(assertNoDirectAuthorizationBucketUpdates(details, mockRevision, coin, labels))
    .resolves.toBeUndefined();
  expect(mockDerive).not.toHaveBeenCalled();

  // A label for another destination cannot exempt an opaque write.
  details.signDataMap.setByAddress(outerKey, {});
  labels.cmmDataKeys[outerKey] = {vdxfuri: uri};
  await expect(assertNoDirectAuthorizationBucketUpdates(details, mockRevision, coin, labels))
    .rejects.toThrow('No matching shielded key');
});

describe('generic identity updates cannot remove authorization records', () => {
  const coin = {system_id: systemID, id: 'VRSC'};
  const removeKey = ContentMultiMapRemoveKey.vdxfid;
  const REMOVAL_ERROR = /^Removing app authorization records requires Connected apps\.$/;
  const removal = (action, entrykey, valuehash) => ({
    [removeKey]: {version: 1, action, entrykey, valuehash},
  });
  const update = (...removals) =>
    IdentityUpdateRequestDetails.fromCLIJson({
      name: 'user',
      parent: systemID,
      contentmultimap: {[removeKey]: removals},
    });
  const check = (details, context) =>
    assertNoDirectAuthorizationBucketUpdates(details, mockRevision, coin, context);
  const unrelated = toIAddress('unrelated-bucket', 'VRSC');

  it('rejects removal of every value under the bucket key', async () => {
    await expect(check(update(removal(3, outerKey)))).rejects.toThrow(REMOVAL_ERROR);
    expect(mockDerive).toHaveBeenCalledTimes(1);
  });

  it.each([1, 2])('rejects removal of one value hash under the bucket key (action %s)', async action => {
    const {valuehash} = ContentMultiMapRemove.removeStoredValue(
      outerKey,
      Buffer.from('0102', 'hex'),
    ).toJson();
    await expect(check(update(removal(action, outerKey, valuehash)))).rejects.toThrow(
      REMOVAL_ERROR,
    );
  });

  it('checks every removal, including the dedicated writer’s own instruction format', async () => {
    const [own] = buildAuthorizationRemovals([
      {source: {...user, outerKey, storedValue: Buffer.from('0102', 'hex')}},
    ]);
    const details = update(removal(3, unrelated), removal(3, IDENTITY_CREDENTIAL.vdxfid));
    details.identity.contentMultiMap.kvContent
      .getByAddress(removeKey)
      .push(new VdxfUniValue({values: [{[removeKey]: own}]}));
    await expect(check(details)).rejects.toThrow(REMOVAL_ERROR);
  });

  it('finds a bucket removal after a binary round trip and inside serialized or wrapped values', async () => {
    const typed = update(removal(3, outerKey));
    const decoded = new IdentityUpdateRequestDetails();
    decoded.fromBuffer(typed.toBuffer());
    await expect(check(decoded)).rejects.toThrow(REMOVAL_ERROR);

    const plain = new VdxfUniValue({
      values: [{[removeKey]: ContentMultiMapRemove.fromJson(removal(3, outerKey)[removeKey])}],
    });
    for (const value of [
      plain.toBuffer(),
      typed.identity.contentMultiMap.kvContent.getByAddress(removeKey)[0].toBuffer(),
      new VdxfUniValue({
        values: [{
          [DataDescriptorKey.vdxfid]: new DataDescriptor({
            version: new BigNumber(1),
            flags: new BigNumber(0),
            objectdata: plain.toBuffer(),
          }),
        }],
      }),
    ]) {
      const details = update(removal(3, unrelated));
      details.identity.contentMultiMap.kvContent.setByAddress(removeKey, [value]);
      await expect(check(details)).rejects.toThrow(REMOVAL_ERROR);
    }
  });

  it('rejects clearing the whole map when a bucket can exist, without opening the shielded key', async () => {
    await expect(check(update(removal(4)))).rejects.toThrow(
      /^Clearing all identity content would also remove app authorization records\. Removing app authorization records requires Connected apps\.$/,
    );
    expect(mockDerive).not.toHaveBeenCalled();
  });

  it('allows clearing the map and unreadable removals when no bucket can exist', async () => {
    delete mockRevision.identity.privateaddress;
    await expect(check(update(removal(4)))).resolves.toBeUndefined();
    await expect(check(update('0102'))).resolves.toBeUndefined();
    expect(mockDerive).not.toHaveBeenCalled();
  });

  it('still allows removal of unrelated keys', async () => {
    const {valuehash} = ContentMultiMapRemove.removeStoredValue(
      unrelated,
      Buffer.from('0102', 'hex'),
    ).toJson();
    await expect(
      check(update(removal(3, unrelated), removal(2, unrelated, valuehash))),
    ).resolves.toBeUndefined();
    expect(mockDerive).toHaveBeenCalledTimes(1);

    // Known and verified named keys can never be the derived bucket.
    mockDerive.mockClear();
    const uri = 'app::profile.photo';
    const named = getDataKey(uri).id;
    await expect(
      check(update(removal(3, IDENTITY_CREDENTIAL.vdxfid), removal(3, named)), {
        cmmDataKeys: {[named]: {vdxfuri: uri}},
      }),
    ).resolves.toBeUndefined();
    expect(mockDerive).not.toHaveBeenCalled();
  });

  it('cannot exempt the bucket with a label for another destination', async () => {
    await expect(
      check(update(removal(3, outerKey)), {
        cmmDataKeys: {[outerKey]: {vdxfuri: 'app::profile.photo'}},
      }),
    ).rejects.toThrow(REMOVAL_ERROR);
  });

  it('fails closed when the bucket key cannot be derived for an opaque removal', async () => {
    mockDerive.mockRejectedValue(new Error('No matching shielded key'));
    await expect(check(update(removal(3, unrelated)))).rejects.toThrow(
      'No matching shielded key',
    );
  });

  it('rejects removal values that cannot be decoded', async () => {
    const encrypted = new DataDescriptor({
      version: new BigNumber(1),
      flags: DataDescriptor.FLAG_ENCRYPTED_DATA,
      objectdata: Buffer.from('0102', 'hex'),
    });
    const invalidVersion = ContentMultiMapRemove.fromJson({version: 1, action: 3, entrykey: unrelated});
    invalidVersion.version = new BigNumber(2);
    const invalidAction = ContentMultiMapRemove.fromJson({version: 1, action: 3, entrykey: unrelated});
    invalidAction.action = new BigNumber(9);
    for (const value of [
      Buffer.from('0102', 'hex'),
      new VdxfUniValue({values: [{[DataDescriptorKey.vdxfid]: encrypted}]}),
      new VdxfUniValue({values: [{'': Buffer.from('0102', 'hex')}]}),
      new VdxfUniValue({values: [{[removeKey]: invalidVersion}]}),
      new VdxfUniValue({values: [{[removeKey]: invalidAction}]}),
    ]) {
      const details = update(removal(3, unrelated));
      details.identity.contentMultiMap.kvContent.setByAddress(removeKey, [value]);
      await expect(check(details)).rejects.toThrow(/cannot be verified/);
    }
    // One readable removal does not excuse an unreadable sibling.
    await expect(check(update(removal(3, IDENTITY_CREDENTIAL.vdxfid), '0102'))).rejects.toThrow(
      /cannot be verified/,
    );
    expect(mockDerive).not.toHaveBeenCalled();

    const upload = update();
    upload.signDataMap = new KvMap();
    upload.signDataMap.setByAddress(removeKey, {});
    await expect(check(upload)).rejects.toThrow(/cannot be verified/);
  });
});

it('encrypts atomic gift credentials only to the projected wallet-owned U and native descriptor wrapper', async () => {
  const {
    DataDescriptor,
    DataDescriptorKey,
    R_ADDR_VERSION,
    toBase58Check,
  } = require('verus-typescript-primitives');
  const keyID = '66'.repeat(20);
  const projected = {
    identityaddress: identityID,
    privateaddress: 'future-wallet-z',
    primaryaddresses: [
      toBase58Check(Buffer.from(keyID, 'hex'), R_ADDR_VERSION),
    ],
    minimumsignatures: 1,
  };
  mockWalletKeys.mockReturnValue([{keyID}]);
  const descriptor = new DataDescriptor({
    flags: DataDescriptor.FLAG_ENCRYPTED_DATA,
    epk: Buffer.alloc(32, 7),
    objectdata: Buffer.alloc(32, 8),
  });
  const {
    encryptCredentialToDescriptor,
  } = require('../../crypto/encryptDataDescriptor');
  encryptCredentialToDescriptor.mockResolvedValue({
    encryptedDescriptor: descriptor,
  });
  const result = await encryptProjectedAuthorizationCredentials(
    user,
    [grant],
    projected,
  );
  expect(mockControl).not.toHaveBeenCalled();
  expect(mockDerive).toHaveBeenCalledWith(
    systemID,
    projected,
    expect.objectContaining({system_id: systemID}),
    expect.any(Object),
  );
  const parsed = new VdxfUniValue();
  const bytes = Buffer.from(result[outerKey][0], 'hex');
  expect(parsed.fromBuffer(bytes)).toBe(bytes.length);
  expect(parsed.values[0][DataDescriptorKey.vdxfid].toBuffer()).toEqual(
    descriptor.toBuffer(),
  );
  expect(encryptCredentialToDescriptor).toHaveBeenCalledWith(
    'shielded-address',
    grant.toCredential(),
  );
});

it('rejects projected credentials for an app key, a different U, or a private address outside this wallet', async () => {
  const {
    R_ADDR_VERSION,
    toBase58Check,
  } = require('verus-typescript-primitives');
  const keyID = '66'.repeat(20);
  const projected = {
    identityaddress: identityID,
    privateaddress: 'future-wallet-z',
    primaryaddresses: [
      toBase58Check(Buffer.from(keyID, 'hex'), R_ADDR_VERSION),
    ],
    minimumsignatures: 1,
  };
  mockWalletKeys.mockReturnValue([]);
  await expect(
    encryptProjectedAuthorizationCredentials(user, [grant], projected),
  ).rejects.toThrow(/exclusively/);
  mockWalletKeys.mockReturnValue([{keyID}]);
  await expect(
    encryptProjectedAuthorizationCredentials(user, [grant], {
      ...projected,
      identityaddress: toIAddress('other', 'VRSC'),
    }),
  ).rejects.toThrow(/exclusively/);
  mockDerive.mockRejectedValueOnce(
    new Error('The private address does not match this wallet seed.'),
  );
  await expect(
    encryptProjectedAuthorizationCredentials(user, [grant], projected),
  ).rejects.toThrow(/wallet seed/);
});

describe('the one read mode reports what it could not read', () => {
  const failDecryptOf = hex =>
    mockDecrypt.mockImplementation(async bytes => {
      if (bytes.toString('hex') === hex)
        throw new Error('Authentication failed');
      return mockCredentials;
    });

  it('skips and flags an undecryptable entry so the rest can be listed and removed exactly', async () => {
    mockSnapshot.revision.identity.contentmultimap[outerKey].push('0304');
    failDecryptOf('0304');

    const view = await loadAuthorizationCredentials(user);

    expect(view.grants).toHaveLength(1);
    expect(view.unreadable).toEqual([
      {
        stage: 'decryption',
        storedValue: '0304',
        reason: 'Authentication failed',
      },
    ]);
    // Removal names only the stored value that was decoded.
    expect(
      buildAuthorizationRemovals(view.grants).map(removal => removal.toJson()),
    ).toEqual([
      ContentMultiMapRemove.removeStoredValue(
        outerKey,
        Buffer.from('0102', 'hex'),
      ).toJson(),
    ]);
  });

  it('a partial view never passes the completeness assertion, and a failed value is retried', async () => {
    mockSnapshot.revision.identity.contentmultimap[outerKey].push('0304');
    failDecryptOf('0304');

    const partial = await loadAuthorizationCredentials(user);
    expect(partial.unreadable).toHaveLength(1);
    expect(() => assertAuthorizationCredentialsComplete(partial)).toThrow(
      'Authentication failed',
    );
    // An option from an earlier build changes nothing.
    await expect(
      loadComplete(user, {}, {tolerateUnreadable: true}),
    ).rejects.toThrow(`could not be read`);

    // A failed value is retried, never remembered as empty.
    mockDecrypt.mockImplementation(async () => mockCredentials);
    const complete = await loadComplete(user);
    expect(complete.unreadable).toEqual([]);
    expect(complete.grants).toHaveLength(2);
  });

  it('reuses decrypted values across reads and retries only the failed one', async () => {
    mockSnapshot.revision.identity.contentmultimap[outerKey].push('0304');
    failDecryptOf('0304');

    await loadAuthorizationCredentials(user);
    const again = await loadAuthorizationCredentials(user);

    expect(again.grants).toHaveLength(1);
    expect(again.unreadable).toHaveLength(1);
    expect(mockLoadContent).toHaveBeenCalledTimes(1);
    expect(
      mockDecrypt.mock.calls.map(([bytes]) => bytes.toString('hex')),
    ).toEqual(['0102', '0304', '0304']);
  });

  it('omits a malformed supported record whole instead of exposing it as a grant', async () => {
    mockSnapshot.revision.identity.contentmultimap[outerKey].push('0304');
    // A real credential envelope whose authorization payload is unsupported.
    const malformed = grant.toCredential();
    malformed.credential = {...grant.toPayload(), permissions: {}};
    mockDecrypt.mockImplementation(async bytes =>
      bytes.toString('hex') === '0304' ? [malformed] : mockCredentials,
    );

    const view = await loadAuthorizationCredentials(user);
    expect(view.grants).toHaveLength(1);
    expect(view.grants[0].source.storedValue.toString('hex')).toBe('0102');
    expect(view.entries).toHaveLength(1);
    expect(view.unreadable).toEqual([
      expect.objectContaining({stage: 'record', storedValue: '0304'}),
    ]);

    expect(() => assertAuthorizationCredentialsComplete(view)).toThrow();
  });

  it('flags a stored value with invalid encoding and keeps one cache entry', async () => {
    mockSnapshot.revision.identity.contentmultimap[outerKey].push('not-hex');

    const view = await loadAuthorizationCredentials(user);
    expect(view.grants).toHaveLength(1);
    expect(view.unreadable).toEqual([
      expect.objectContaining({stage: 'encoding', index: 1}),
    ]);
    expect(() => assertAuthorizationCredentialsComplete(view)).toThrow(
      'invalid encoding',
    );

    // Cached membership omits that value and still reports it.
    const cached = await loadAuthorizationCredentials(user);
    expect(cached.unreadable).toHaveLength(1);
    expect(mockLoadContent).toHaveBeenCalledTimes(1);
  });

  it('keeps the bucket admission bounds and session checks ', async () => {
    mockDecrypt.mockRejectedValue(
      Object.assign(new Error('Profile changed'), {code: 'SESSION_CHANGED'}),
    );
    await expect(
      loadAuthorizationCredentials(user),
    ).rejects.toThrow('Profile changed');

    mockSnapshot.revision.identity.contentmultimap[outerKey] = Array(2049).fill(
      '0102',
    );
    await expect(
      loadAuthorizationCredentials(user),
    ).rejects.toThrow('supported entry count');
  });
});

it('always returns `unreadable`, empty for a bucket that was read whole', async () => {
  const view = await loadAuthorizationCredentials(user);
  expect(view.unreadable).toEqual([]);
  expect(assertAuthorizationCredentialsComplete(view)).toBe(view);
});
