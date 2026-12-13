let mockView;
let mockPartial;
let mockServiceData;
const mockContext = {sessionScope: {accountHash: 'alice'}};
const mockLoadCredentials = jest.fn();
const mockLoadIdentity = jest.fn();
const mockIndependent = jest.fn();
const mockInspectControl = jest.fn();
const mockConfirm = jest.fn();
const mockCancelPartial = jest.fn();
jest.mock('../../appAuthorization/workflow', () => ({cancelAuthorization: (...args) => mockCancelPartial(...args)}));
const mockSubmit = jest.fn();
const mockCurrent = jest.fn();
const mockBuildRemovals = jest.fn();
const mockEncryptCredentials = jest.fn();
const mockWalletKeys = jest.fn();
const mockLink = jest.fn();
const mockWriteService = jest.fn();
const mockRefreshWallet = jest.fn();

jest.mock('../../../store', () => ({
  getState: () => ({authentication: {activeAccount: {}}}),
}));
jest.mock('../../auth/authBox', () => ({
  requestServiceStoredData: jest.fn(async () => mockServiceData),
}));
jest.mock(
  '../../../actions/actions/services/dispatchers/verusid/verusid',
  () => ({
    markVerusIdAsStorage: jest.fn(),
    withLinkedVerusId: (...args) => mockLink(...args),
  }),
);
jest.mock('../../../actions/actions/services/dispatchers/services', () => ({
  modifyServiceStoredDataForUser: (...args) => mockWriteService(...args),
}));
jest.mock('../../identityManagement/unlinkAfterUpdate', () => ({
  refreshLinkedIdentityWallet: (...args) => mockRefreshWallet(...args),
}));

jest.mock('../../appAuthorization/credentials', () => ({
  loadAuthorizationCredentials: (...args) => mockLoadCredentials(...args),
  assertAuthorizationCredentialsCurrent: (...args) => mockCurrent(...args),
  invalidateAuthorizationCredentials: jest.fn(),
  buildAuthorizationRemovals: (...args) => mockBuildRemovals(...args),
  encryptAuthorizationCredentials: (...args) => mockEncryptCredentials(...args),
  assertAuthorizationCredentialsComplete: view => {
    if (view.unreadable?.length) throw new Error('A stored app record could not be read.');
    return view;
  },
}));
jest.mock('verusid-ts-client', () => ({
  ...jest.requireActual('verusid-ts-client'),
  loadIdentityRevision: (...args) => mockLoadIdentity(...args),
}));
jest.mock('../../appAuthorization/controls', () => ({
  assertIndependentIdentityControl: (...args) => mockIndependent(...args),
  inspectIndependentIdentityControl: (...args) => mockInspectControl(...args),
  authorizationSource: systemID => ({
    systemID, rpc: {getInfo: async () => ({result: {chainid: systemID}})},
    coin: {id: 'VRSC', testnet: false},
  }),
  authorizationContext: options => options || mockContext,
  profileAuthorizationKeyIDs: (...args) =>
    new Set(mockWalletKeys(...args).map(key => key.keyID)),
  assertAuthorizationChain: async (source, systemID) => {
    const info = await source.rpc.getInfo();
    if (info.error || info.result.chainid !== systemID)
      throw new Error('Unable to verify the configured storage network.');
    return info.result;
  },
}));
jest.mock('../../appAuthorization/transactions', () => ({
  confirmAuthorizationTransaction: (...args) => mockConfirm(...args),
  // Recorded as (label, options, context) so `mock.calls[n][1]` is the update.
  submitAccessRemoval: (options, context) =>
    mockSubmit('removal', options, context),
}));
jest.mock('../../appAuthorization/jobs', () => ({
  assertAuthorizationContext: jest.fn(),
  captureAuthorizationContext: options => options || mockContext,
  getAuthorizationJob: async () => mockPartial,
  grantReceipt: job =>
    job.receipts.find(receipt => receipt.systemId === job.systemId),
}));

const {
  AuthorizationStorageBindingCredential,
  AuthorizationCredential,
  deriveAppAuthorizationStorageManifest,
  R_ADDR_VERSION,
  toBase58Check,
  I_ADDR_VERSION,
  nameAndParentAddrToIAddr,
} = require('verus-typescript-primitives');
const {
  listAuthorizationStorageAccess: listStorage,
  inspectAuthorizationStorageAccess,
  inspectStorageRelationships,
  addAuthorizationStorageToWallet,
  removeAccess,
  preserveInheritedStorageSystems,
  readStorageRelationships,
  removedCredentialEntries,
  resolveAuthorizationStorageSystem,
} = require('../../appAuthorization/storageManagement');
// The listed rows, with the record problems alongside them.
const listAuthorizationStorageAccess = async (...args) => {
  const {storage, problems} = await listStorage(...args);
  return Object.defineProperty(storage, 'problems', {value: problems});
};
const removeAuthorizationStorageAccess = removeAccess;
const systemID = toBase58Check(Buffer.alloc(20, 4), I_ADDR_VERSION);
const rootSystemID = nameAndParentAddrToIAddr('VRSC');
const user = {
  identityID: toBase58Check(Buffer.alloc(20, 5), I_ADDR_VERSION),
  systemID,
};
const storageID = toBase58Check(Buffer.alloc(20, 6), I_ADDR_VERSION);
const firstGrant = '11'.repeat(32);
const secondGrant = '22'.repeat(32);
const userKeyID = '33'.repeat(20);
const firstAppKey = '44'.repeat(20);
const sharedKey = '55'.repeat(20);
const secondAppKey = '66'.repeat(20);
const addr = keyID => toBase58Check(Buffer.from(keyID, 'hex'), R_ADDR_VERSION);
const entry = record => ({
  record,
  source: {
    ...user,
    outerKey: 'bucket',
    storedValue: Buffer.from(record.toCredential().toBuffer()),
  },
});
const records = grantID => ({
  binding: entry(
    new AuthorizationStorageBindingCredential({
      version: AuthorizationStorageBindingCredential.VERSION_CURRENT,
      grantID,
      relationshipIndex: 0,
      storageSystemID: systemID,
      storageID,
    }),
  ),
});
const grantRecord = (grantID, bindings) =>
  entry(
    new AuthorizationCredential({
      version: AuthorizationCredential.VERSION_CURRENT,
      flags: AuthorizationCredential.FLAG_CONTAINS_STORAGE_BINDINGS,
      grantID,
      delegateSystemID: systemID,
      delegateRevision: {txid: 'aa'.repeat(32), vout: 0},
      delegatorRevision: {txid: 'bb'.repeat(32), vout: 0},
      storageManifestHash: deriveAppAuthorizationStorageManifest(
        bindings,
        systemID,
      ),
    }),
  );

const identity = keyIDs => ({
  status: 'active',
  blockheight: 5,
  txid: 'storage-tx',
  vout: 0,
  identity: {
    identityaddress: storageID,
    name: 'shared-storage',
    minimumsignatures: 1,
    primaryaddresses: keyIDs.map(addr),
    revocationauthority: user.identityID,
    recoveryauthority: user.identityID,
  },
});

beforeEach(() => {
  jest.clearAllMocks();
  mockServiceData = {};
  const first = records(firstGrant);
  const second = records(secondGrant);
  mockView = {
    source: user,
    rootSystemID,
    grants: [],
    storageBindings: [first.binding, second.binding],
  };
  mockLoadCredentials.mockImplementation(async () => mockView);
  mockIndependent.mockResolvedValue(undefined);
  mockInspectControl.mockResolvedValue(true);
  mockWalletKeys.mockReturnValue([{keyID: userKeyID}]);
  mockLoadIdentity.mockResolvedValue(
    identity([userKeyID, firstAppKey, sharedKey, secondAppKey]),
  );
  mockConfirm.mockResolvedValue(false);
  mockSubmit.mockResolvedValue('removal-tx');
  mockBuildRemovals.mockReturnValue([
    {toJson: () => ({remove: 'exact-wrapper'})},
  ]);
  mockEncryptCredentials.mockResolvedValue({bucket: ['replacement-binding']});
  mockLink.mockImplementation(data => data);
  mockWriteService.mockImplementation(async update => update(mockServiceData));
  mockRefreshWallet.mockReset().mockResolvedValue(undefined);
});

test('discovers portable orphan management after grants are deleted', async () => {
  const result = await listAuthorizationStorageAccess(user);
  expect(result).toHaveLength(2);
  expect(result[0]).toMatchObject({
    grantID: firstGrant,
    storageID,
    orphaned: true,
  });
  expect(JSON.stringify(result)).not.toContain('storedValue');
});

test('retained storage bindings remain independently manageable after another relationship is removed', async () => {
  const remaining = records(firstGrant).binding;
  remaining.record.data.relationshipIndex = 1;
  mockView = {source: user, grants: [], storageBindings: [remaining]};

  expect(await listAuthorizationStorageAccess(user)).toEqual([
    expect.objectContaining({storageID, relationshipIndex: 1, orphaned: true}),
  ]);
  await removeAuthorizationStorageAccess(user, {storageIDs: [storageID]});
  expect(mockBuildRemovals).toHaveBeenCalledWith([remaining]);
});

test('materializes an inherited nonroot system before removing its grant, preserving every original ciphertext', () => {
  const binding = mockView.storageBindings[0];
  delete binding.record.data.storageSystemID;
  const duplicate = {
    ...binding,
    source: {...binding.source, storedValue: Buffer.from('second-ciphertext')},
  };
  const grant = grantRecord(firstGrant, [binding.record]);
  mockView.grants = [grant];
  mockView.storageBindings = [binding, duplicate];

  const preserved = preserveInheritedStorageSystems(mockView, [grant]);

  expect(preserved.entries).toEqual([grant, binding, duplicate]);
  expect(preserved.records).toHaveLength(1);
  expect(preserved.records[0].data.storageSystemID).toBe(systemID);
  expect(binding.record.data.storageSystemID).toBeUndefined();
  expect(
    resolveAuthorizationStorageSystem(
      {...mockView, grants: []},
      preserved.records[0],
    ),
  ).toBe(systemID);
});

test('does not rewrite root defaults, explicit systems, or bindings already being removed', () => {
  const binding = mockView.storageBindings[0];
  const grant = grantRecord(firstGrant, [binding.record]);
  mockView.grants = [grant];
  mockView.storageBindings = [binding];
  expect(preserveInheritedStorageSystems(mockView, [grant]).records).toEqual([]);

  delete binding.record.data.storageSystemID;
  delete grant.record.data.delegateSystemID;
  expect(preserveInheritedStorageSystems(mockView, [grant])).toEqual({
    entries: [grant],
    records: [],
  });

  grant.record.data.delegateSystemID = systemID;
  expect(preserveInheritedStorageSystems(mockView, [grant, binding])).toEqual({
    entries: [grant, binding],
    records: [],
  });
});

test('preserves inherited storage while revoking incomplete grants but rejects ambiguous networks', () => {
  const binding = mockView.storageBindings[0];
  const missing = records(firstGrant).binding;
  missing.record.data.relationshipIndex = 1;
  missing.record.data.storageID = toBase58Check(
    Buffer.alloc(20, 9),
    I_ADDR_VERSION,
  );
  delete binding.record.data.storageSystemID;
  const grant = grantRecord(firstGrant, [binding.record, missing.record]);
  mockView.grants = [grant];
  mockView.storageBindings = [binding];
  expect(
    preserveInheritedStorageSystems(mockView, [grant]).records,
  ).toHaveLength(1);

  const conflicting = grantRecord(firstGrant, [binding.record, missing.record]);
  conflicting.record.data.delegateSystemID = rootSystemID;
  mockView.grants.push(conflicting);
  expect(() =>
    preserveInheritedStorageSystems(mockView, [grant, conflicting]),
  ).toThrow('conflicting inherited networks');
});

test('treats explicit and inherited copies of the same storage system as equivalent', async () => {
  const binding = mockView.storageBindings[0];
  const inherited = records(firstGrant).binding;
  delete inherited.record.data.storageSystemID;
  mockView.grants = [grantRecord(firstGrant, [binding.record])];
  mockView.storageBindings = [binding, inherited];

  expect(await listAuthorizationStorageAccess(user)).toEqual([
    expect.objectContaining({storageID, storageSystemID: systemID}),
  ]);
});

test.each([true, false])(
  'reads app associations from resolved revisions while preserving storage access when resolution fails: %s',
  async resolved => {
    const first = mockView.storageBindings[0];
    const grant = grantRecord(firstGrant, [first.record]);
    if (resolved) grant.identities = {appID: 'app', delegateID: 'instance'};
    else grant.identityError = 'Historical transaction unavailable';
    mockView.grants = [grant];

    const listed = await listAuthorizationStorageAccess(user);
    expect(listed[0]).toMatchObject({
      storageID,
      orphaned: false,
      approvalUnknown: !resolved,
      appID: resolved ? 'app' : undefined,
      delegateID: resolved ? 'instance' : undefined,
    });
    await removeAuthorizationStorageAccess(user, {storageIDs: [storageID]});
    expect(mockSubmit).toHaveBeenCalledTimes(1);
  },
);

test('removes all non-wallet keys and affected records in one transaction', async () => {
  const otherWalletKey = '77'.repeat(20);
  const unknownAppKey = '88'.repeat(20);
  mockWalletKeys.mockReturnValue([{keyID: userKeyID}, {keyID: otherWalletKey}]);
  mockLoadIdentity.mockResolvedValue(
    identity([
      userKeyID,
      firstAppKey,
      sharedKey,
      secondAppKey,
      otherWalletKey,
      unknownAppKey,
    ]),
  );
  mockView.grants = [firstGrant, secondGrant].map(grantID =>
    grantRecord(
      grantID,
      mockView.storageBindings
        .map(({record}) => record)
        .filter(record => record.data.grantID === grantID),
    ),
  );
  const result = await removeAuthorizationStorageAccess(user, {
    storageIDs: [storageID],
  });
  expect(result).toMatchObject({txid: 'removal-tx'});
  expect(mockSubmit).toHaveBeenCalledTimes(1);
  expect(mockSubmit).toHaveBeenCalledWith(
    'removal',
    expect.objectContaining({
      identityID: user.identityID,
      updates: [
        expect.objectContaining({
          identityID: storageID,
          changes: {primaryaddresses: [userKeyID, otherWalletKey].map(addr)},
        }),
        expect.objectContaining({
          identityID: user.identityID,
          contentmultimap: expect.any(Object),
        }),
      ],
      signingIdentities: [user],
      signingKeyIDs: [userKeyID, otherWalletKey],
    }),
    mockContext,
  );
  expect(mockBuildRemovals).toHaveBeenCalledWith([
    ...mockView.grants,
    ...mockView.storageBindings,
  ]);
  await mockSubmit.mock.calls[0][1].beforeSend();
  expect(mockIndependent).toHaveBeenCalledWith(user, mockContext);
  // Removing app keys never walks the storage revocation/recovery graph.
  expect(mockIndependent).not.toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({requireAuthorityControl: true}),
  );
});

test('removing one S preserves portable records for another S in the same grant', async () => {
  const otherStorage = toBase58Check(Buffer.alloc(20, 9), I_ADDR_VERSION);
  const other = records(firstGrant);
  other.binding.record.data.storageID = otherStorage;
  other.binding.record.data.relationshipIndex = 1;
  mockView.storageBindings.push(other.binding);
  await removeAuthorizationStorageAccess(user, {storageIDs: [storageID]});
  expect(mockBuildRemovals.mock.calls[0][0]).not.toContain(other.binding);
  expect(
    mockSubmit.mock.calls[0][1].updates.map(update => update.identityID),
  ).toEqual([storageID, user.identityID]);
});

test('storage removal preserves a sibling binding’s inherited network in the same transaction', async () => {
  const binding = mockView.storageBindings[0];
  delete binding.record.data.storageSystemID;
  const sibling = records(firstGrant).binding;
  sibling.record.data.relationshipIndex = 1;
  sibling.record.data.storageID = toBase58Check(
    Buffer.alloc(20, 9),
    I_ADDR_VERSION,
  );
  delete sibling.record.data.storageSystemID;
  const grant = grantRecord(firstGrant, [binding.record, sibling.record]);
  mockView.grants = [grant];
  mockView.storageBindings = [binding, sibling];

  await removeAuthorizationStorageAccess(user, {storageIDs: [storageID]});

  expect(mockSubmit).toHaveBeenCalledTimes(1);
  expect(mockBuildRemovals).toHaveBeenCalledWith([grant, binding, sibling]);
  expect(mockEncryptCredentials).toHaveBeenCalledWith(
    user,
    [
      expect.objectContaining({
        data: expect.objectContaining({
          storageSystemID: systemID,
          storageID: sibling.record.data.storageID,
        }),
      }),
    ],
    mockContext,
  );
  const update = mockSubmit.mock.calls[0][1].updates.find(
    item => item.identityID === user.identityID,
  );
  expect(update.contentmultimap.bucket).toEqual(['replacement-binding']);
});

test('removes one storage identity and every selected user’s affected records in one transaction', async () => {
  const secondUser = {
    ...user,
    identityID: toBase58Check(Buffer.alloc(20, 7), I_ADDR_VERSION),
  };
  const first = records(firstGrant);
  const second = records(secondGrant);
  const firstView = {grants: [], storageBindings: [first.binding]};
  const secondView = {grants: [], storageBindings: [second.binding]};
  mockLoadCredentials.mockImplementation(async selected =>
    selected.identityID === user.identityID ? firstView : secondView,
  );

  await removeAuthorizationStorageAccess(
    user,
    {storageIDs: [storageID]},
    {
      ...mockContext,
      relatedUsers: [secondUser, user, secondUser],
    },
  );

  expect(mockSubmit).toHaveBeenCalledTimes(1);
  expect(
    mockSubmit.mock.calls[0][1].updates.map(update => update.identityID).sort(),
  ).toEqual([storageID, user.identityID, secondUser.identityID].sort());
  expect(mockSubmit.mock.calls[0][1].signingIdentities).toEqual(
    expect.arrayContaining([user, secondUser]),
  );
});

test('removes remote storage keys and local app credentials on their respective systems', async () => {
  const remote = toBase58Check(Buffer.alloc(20, 8), I_ADDR_VERSION);
  for (const {record} of mockView.storageBindings) record.data.storageSystemID = remote;
  await removeAuthorizationStorageAccess(user, {storageIDs: [{storageID, storageSystemID: remote}]});
  expect(mockSubmit.mock.calls.map(([, options]) =>
    [options.systemID, options.updates.map(item => item.identityID)]))
    .toEqual([[remote, [storageID]], [systemID, [user.identityID]]]);
  expect(mockSubmit.mock.calls[0][1].changeAddress).toBe(addr(userKeyID));
});

const foreignAuthorities = [8, 9].map(value =>
  toBase58Check(Buffer.alloc(20, value), I_ADDR_VERSION),
);
const controlError = message =>
  Object.assign(new Error(message), {code: 'IDENTITY_CONTROL_UNAVAILABLE'});
// The wallet controls U and the storage keys, but not the storage authorities.
const refuseAuthorityControl = () =>
  mockIndependent.mockImplementation(async (_user, context) => {
    if (context.requireAuthorityControl)
      throw controlError('Storage recovery is not independently controlled');
  });

test('removes app keys when the storage recovery authority is not controlled by this wallet', async () => {
  const current = identity([userKeyID, firstAppKey]);
  current.identity.revocationauthority = foreignAuthorities[0];
  current.identity.recoveryauthority = foreignAuthorities[1];
  current.identity.timelock = 7;
  current.identity.flags = 0;
  mockLoadIdentity.mockResolvedValue(current);
  mockInspectControl.mockResolvedValue(false);
  refuseAuthorityControl();

  await expect(
    inspectAuthorizationStorageAccess({storageID, storageSystemID: systemID}),
  ).resolves.toMatchObject({status: 'shared', thresholdMet: true});
  // A shared row is removable without walking the authority graph.
  expect(mockInspectControl).not.toHaveBeenCalled();

  const result = await removeAuthorizationStorageAccess(user, {
    storageIDs: [storageID],
  });
  expect(result).toMatchObject({txid: 'removal-tx'});

  // The built update changes the primary addresses and nothing else, and it
  // retains the wallet's own key.
  const update = mockSubmit.mock.calls[0][1].updates[0];
  expect(update.identityID).toBe(storageID);
  expect(update.changes).toEqual({primaryaddresses: [addr(userKeyID)]});
  expect(update.reviewedRevision).toBe(current);
  expect(mockSubmit.mock.calls[0][1].signingKeyIDs).toEqual([userKeyID]);

  await mockSubmit.mock.calls[0][1].beforeSend();
  expect(mockIndependent).not.toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({requireAuthorityControl: true}),
  );
});

test('a profile change while reading a co-owner still stops the removal', async () => {
  mockLoadCredentials.mockRejectedValue(
    Object.assign(new Error('Profile changed'), {code: 'SESSION_CHANGED'}),
  );
  await expect(
    removeAuthorizationStorageAccess(user, {storageIDs: [storageID]}),
  ).rejects.toThrow('Profile changed');
  expect(mockSubmit).not.toHaveBeenCalled();
});

test('duplicate encrypted copies do not inflate the storage relationship count', async () => {
  mockView.storageBindings.push(mockView.storageBindings[0]);
  expect(await listAuthorizationStorageAccess(user)).toHaveLength(2);
});

test('contradictory management copies are flagged while the rest stays listed and removable', async () => {
  const otherStorage = toBase58Check(Buffer.alloc(20, 9), I_ADDR_VERSION);
  const conflict = records(firstGrant);
  conflict.binding.record.data.storageID = otherStorage;
  mockView.storageBindings.push(conflict.binding);

  // The read used when selecting storage rejects the bucket.
  expect(() => readStorageRelationships(mockView)).toThrow('Conflicting');
  expect(inspectStorageRelationships(mockView).problems).toHaveLength(1);

  const listed = await listAuthorizationStorageAccess(user);
  expect(listed.map(item => [item.grantID, item.storageID])).toEqual([
    [firstGrant, storageID],
    [secondGrant, storageID],
    [firstGrant, otherStorage],
  ]);
  expect(listed[0].recordProblem).toContain('Conflicting');
  expect(listed[1].recordProblem).toBeUndefined();
  expect(listed[2].recordProblem).toContain('Conflicting');
  expect(listed.problems).toEqual([
    expect.objectContaining({grantID: firstGrant}),
  ]);

  await removeAuthorizationStorageAccess(user, {storageIDs: [storageID]});
  expect(mockSubmit.mock.calls[0][1].updates[0].changes).toEqual({
    primaryaddresses: [addr(userKeyID)],
  });
  // Only the copies naming the selected storage are deleted. The copy that
  // names another identity stays available for that identity's cleanup.
  expect(mockBuildRemovals).toHaveBeenCalledWith([
    mockView.storageBindings[0],
    mockView.storageBindings[1],
  ]);
});

test('an incomplete storage manifest no longer blocks listing or removing the storage that is recorded', async () => {
  const first = mockView.storageBindings[0].record;
  const other = records(firstGrant).binding.record;
  other.data.relationshipIndex = 1;
  other.data.storageID = toBase58Check(Buffer.alloc(20, 9), I_ADDR_VERSION);
  mockView.grants = [grantRecord(firstGrant, [first, other])];
  mockView.grants[0].identities = {appID: 'app', delegateID: 'instance'};

  expect(() => readStorageRelationships(mockView)).toThrow('incomplete');

  const listed = await listAuthorizationStorageAccess(user);
  expect(listed).toHaveLength(2);
  expect(listed[0]).toMatchObject({grantID: firstGrant, appID: 'app'});
  expect(listed[0].recordProblem).toContain('incomplete');
  expect(listed[1].recordProblem).toBeUndefined();

  await removeAuthorizationStorageAccess(user, {storageIDs: [storageID]});
  expect(mockSubmit).toHaveBeenCalledTimes(1);
  expect(mockBuildRemovals).toHaveBeenCalledWith([
    mockView.grants[0],
    ...mockView.storageBindings,
  ]);
});

test('contradictory copies of one approval are listed without naming an app', async () => {
  const binding = mockView.storageBindings[0];
  const grant = grantRecord(firstGrant, [binding.record]);
  grant.identities = {appID: 'app', delegateID: 'instance'};
  const other = grantRecord(firstGrant, [binding.record]);
  other.record.data.delegateRevision = {txid: 'cc'.repeat(32), vout: 0};
  other.identities = {appID: 'other-app', delegateID: 'instance'};
  mockView.grants = [grant, other];

  const listed = await listAuthorizationStorageAccess(user);
  expect(listed[0]).toMatchObject({
    grantID: firstGrant,
    approvalUnknown: true,
    appID: undefined,
  });
  expect(listed[0].recordProblem).toContain('conflicting');
});

test('a record whose network cannot be resolved is skipped without hiding or deleting the rest', async () => {
  const binding = mockView.storageBindings[0];
  delete binding.record.data.storageSystemID;
  const grant = grantRecord(firstGrant, [binding.record]);
  const conflicting = grantRecord(firstGrant, [binding.record]);
  conflicting.record.data.delegateSystemID = rootSystemID;
  mockView.grants = [grant, conflicting];

  const listed = await listAuthorizationStorageAccess(user);
  expect(listed.map(item => item.grantID)).toEqual([secondGrant]);
  expect(listed.problems[0].message).toContain('conflicting inherited networks');

  expect(
    removedCredentialEntries(mockView, {
      storage: [{storageID, storageSystemID: systemID}],
      grantIDs: [],
    }),
  ).toEqual([mockView.storageBindings[1]]);
  // A new authorization still refuses the bucket.
  expect(() => readStorageRelationships(mockView)).toThrow(
    'conflicting inherited networks',
  );
});

test('a wallet with no key on the storage identity is told to revoke/recover', async () => {
  mockLoadIdentity.mockResolvedValue(
    identity([firstAppKey, sharedKey, secondAppKey]),
  );
  await expect(
    removeAuthorizationStorageAccess(user, {storageIDs: [storageID]}),
  ).rejects.toThrow('revoke/recover');
  expect(mockSubmit).not.toHaveBeenCalled();
});

test('already private storage needs only the U credential-removal update', async () => {
  mockLoadIdentity.mockResolvedValue(identity([userKeyID]));
  await removeAuthorizationStorageAccess(user, {storageIDs: [storageID]});
  expect(
    mockSubmit.mock.calls[0][1].updates.map(update => update.identityID),
  ).toEqual([user.identityID]);
  expect(mockBuildRemovals).toHaveBeenCalled();
});

test('an identity change during fee review preserves the unsent cleanup records', async () => {
  mockSubmit.mockImplementationOnce(async (_jobId, options) => {
    mockLoadIdentity.mockResolvedValue({
      ...identity([userKeyID, firstAppKey]),
      txid: 'changed-storage',
    });
    await options.beforeSend();
    throw new Error('Must not submit');
  });
  await expect(
    removeAuthorizationStorageAccess(user, {storageIDs: [storageID]}),
  ).rejects.toThrow('Storage changed during review');
});

test('removes a foreign identity authority while preserving usable direct wallet keys', async () => {
  const foreignIdentity = toBase58Check(Buffer.alloc(20, 10), I_ADDR_VERSION);
  const current = identity([userKeyID, firstAppKey]);
  current.identity.primaryaddresses.push(foreignIdentity);
  mockLoadIdentity.mockResolvedValue(current);
  await removeAuthorizationStorageAccess(user, {storageIDs: [storageID]});
  expect(mockSubmit.mock.calls[0][1].updates[0].changes).toEqual({
    primaryaddresses: [addr(userKeyID)],
  });
});

test('retains enough independent wallet keys for the existing storage threshold', async () => {
  const secondWalletKey = '77'.repeat(20);
  const current = identity([userKeyID, secondWalletKey, firstAppKey]);
  current.identity.minimumsignatures = 2;
  mockLoadIdentity.mockResolvedValue(current);
  mockWalletKeys.mockReturnValue([
    {keyID: userKeyID},
    {keyID: secondWalletKey},
  ]);
  await removeAuthorizationStorageAccess(user, {storageIDs: [storageID]});
  expect(mockSubmit.mock.calls[0][1].updates[0].changes).toEqual({
    primaryaddresses: [userKeyID, secondWalletKey].map(addr),
  });
  expect(mockSubmit.mock.calls[0][1].signingKeyIDs).toEqual([
    userKeyID,
    secondWalletKey,
  ]);
});

const retainLocalStorage = () => {
  mockServiceData = {
    storage_ids: {
      VRSC: {[storageID]: {userIdentityIDs: [user.identityID]}},
    },
  };
  mockView = {grants: [], storageBindings: []};
};

test.each([
  [[userKeyID, firstAppKey], true, {status: 'shared', adoptable: false}],
  // The authority graph never hides a removable row.
  [[userKeyID, firstAppKey], false, {status: 'shared', adoptable: false}],
  [[userKeyID], true, {status: 'wallet-only', adoptable: true}],
  [[firstAppKey], true, {status: 'needs-recovery', adoptable: false}],
  // Wallet-only keys stay removable, but adoption needs the authorities.
  [
    [userKeyID],
    false,
    {status: 'wallet-only', adoptable: false, authorityControlled: false},
  ],
])(
  'inspects storage keys %p and authority control %p without opening keys',
  async (keys, controlled, expected) => {
    mockLoadIdentity.mockResolvedValue(identity(keys));
    mockInspectControl.mockResolvedValue(controlled);

    await expect(
      inspectAuthorizationStorageAccess({storageID, storageSystemID: systemID}),
    ).resolves.toMatchObject(expected);
    expect(mockIndependent).not.toHaveBeenCalled();
    expect(mockWriteService).not.toHaveBeenCalled();
  },
);

test('an unreadable authority graph leaves wallet-only storage removable but not adoptable', async () => {
  mockLoadIdentity.mockResolvedValue(identity([userKeyID]));
  mockInspectControl.mockRejectedValue(new Error('Network unavailable'));
  await expect(
    inspectAuthorizationStorageAccess({storageID, storageSystemID: systemID}),
  ).resolves.toMatchObject({status: 'wallet-only', adoptable: false});
});

test('propagates failed chain inspection so the UI can offer a retry', async () => {
  mockLoadIdentity.mockRejectedValueOnce(new Error('Network unavailable'));
  await expect(
    inspectAuthorizationStorageAccess({storageID, storageSystemID: systemID}),
  ).rejects.toThrow('Network unavailable');
});

test('retained local storage can remove foreign keys after portable records are gone', async () => {
  retainLocalStorage();

  const result = await removeAuthorizationStorageAccess(user, {
    storageIDs: [storageID],
  });

  expect(result).toMatchObject({txid: 'removal-tx'});
  expect(mockSubmit).toHaveBeenCalledTimes(1);
  expect(mockSubmit.mock.calls[0][1].updates).toEqual([
    expect.objectContaining({
      identityID: storageID,
      changes: {primaryaddresses: [addr(userKeyID)]},
    }),
  ]);
  expect(mockIndependent).not.toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({requireAuthorityControl: true}),
  );
});

test('removal refuses to change an identity that is not associated with the user', async () => {
  mockView = {grants: [], storageBindings: []};

  await expect(
    removeAuthorizationStorageAccess(user, {storageIDs: [storageID]}),
  ).rejects.toThrow('not associated');
  expect(mockSubmit).not.toHaveBeenCalled();
});

test('cleans the records of every owner the caller names when removing retained storage', async () => {
  retainLocalStorage();
  const secondUser = {
    ...user,
    identityID: toBase58Check(Buffer.alloc(20, 7), I_ADDR_VERSION),
  };
  mockServiceData.storage_ids.VRSC[storageID].userIdentityIDs.push(
    secondUser.identityID,
  );
  const second = records(secondGrant);
  mockLoadCredentials.mockImplementation(async selected =>
    selected.identityID === user.identityID
      ? mockView
      : {grants: [], storageBindings: [second.binding]},
  );

  await removeAuthorizationStorageAccess(
    user,
    {storageIDs: [storageID]},
    {...mockContext, relatedUsers: [secondUser]},
  );

  expect(
    mockSubmit.mock.calls[0][1].updates.map(update => update.identityID),
  ).toEqual([storageID, secondUser.identityID]);
});

test('adds retained wallet-only storage with fresh control checks and no transaction', async () => {
  retainLocalStorage();
  mockLoadIdentity.mockResolvedValue(identity([userKeyID]));
  mockIndependent.mockResolvedValue(identity([userKeyID]));

  await expect(
    addAuthorizationStorageToWallet(user, {storageIDs: [storageID]}),
  ).resolves.toEqual({});

  expect(mockIndependent).toHaveBeenCalledWith(
    {identityID: storageID, systemID},
    {...mockContext, requireAuthorityControl: true},
  );
  expect(mockLink).toHaveBeenCalledWith(
    mockServiceData,
    storageID,
    'shared-storage',
    'VRSC',
    {reclaimStorage: true},
  );
  expect(mockRefreshWallet).toHaveBeenCalledWith('VRSC', mockContext);
  expect(mockSubmit).not.toHaveBeenCalled();
});

test('adding storage to the wallet still requires the complete authority closure', async () => {
  retainLocalStorage();
  mockLoadIdentity.mockResolvedValue(identity([userKeyID]));
  refuseAuthorityControl();

  await expect(
    addAuthorizationStorageToWallet(user, {storageIDs: [storageID]}),
  ).rejects.toThrow('Storage recovery is not independently controlled');
  expect(mockIndependent).toHaveBeenCalledWith(
    {identityID: storageID, systemID},
    {...mockContext, requireAuthorityControl: true},
  );
  expect(mockLink).not.toHaveBeenCalled();
  expect(mockWriteService).not.toHaveBeenCalled();
});

test('adding storage keeps the strict read of every owner', async () => {
  retainLocalStorage();
  mockLoadIdentity.mockResolvedValue(identity([userKeyID]));
  mockLoadCredentials.mockRejectedValue(new Error('Authentication failed'));

  await expect(
    addAuthorizationStorageToWallet(user, {storageIDs: [storageID]}),
  ).rejects.toThrow('Authentication failed');
  expect(mockLoadCredentials).toHaveBeenCalledWith(user, mockContext);
  expect(mockLink).not.toHaveBeenCalled();
});

test('adding storage never silently becomes a transaction when app keys remain', async () => {
  retainLocalStorage();

  await expect(
    addAuthorizationStorageToWallet(user, {storageIDs: [storageID]}),
  ).rejects.toThrow('Storage access changed');
  expect(mockSubmit).not.toHaveBeenCalled();
  expect(mockWriteService).not.toHaveBeenCalled();
});

test('adding storage refuses current management records requiring a cleanup transaction', async () => {
  mockServiceData = {
    storage_ids: {
      VRSC: {[storageID]: {userIdentityIDs: [user.identityID]}},
    },
  };
  mockLoadIdentity.mockResolvedValue(identity([userKeyID]));

  await expect(
    addAuthorizationStorageToWallet(user, {storageIDs: [storageID]}),
  ).rejects.toThrow('Remove app access');
  expect(mockSubmit).not.toHaveBeenCalled();
  expect(mockWriteService).not.toHaveBeenCalled();
});

test('adding storage refuses a stale local association after waiting for the write queue', async () => {
  retainLocalStorage();
  mockLoadIdentity.mockResolvedValue(identity([userKeyID]));
  mockIndependent.mockResolvedValue(identity([userKeyID]));
  mockWriteService.mockImplementationOnce(async update => update({}));

  await expect(
    addAuthorizationStorageToWallet(user, {storageIDs: [storageID]}),
  ).rejects.toThrow('changed in this wallet');
  expect(mockLink).not.toHaveBeenCalled();
  expect(mockSubmit).not.toHaveBeenCalled();
});

test('adding storage refuses a new on-chain app key before the local write', async () => {
  retainLocalStorage();
  mockLoadIdentity
    .mockResolvedValueOnce(identity([userKeyID]))
    .mockResolvedValue({
      ...identity([userKeyID, firstAppKey]),
      txid: 'changed-storage',
    });
  mockIndependent.mockResolvedValue(identity([userKeyID]));

  await expect(
    addAuthorizationStorageToWallet(user, {storageIDs: [storageID]}),
  ).rejects.toThrow('Storage access changed');
  expect(mockLink).not.toHaveBeenCalled();
  expect(mockSubmit).not.toHaveBeenCalled();
});

test('adding storage rechecks recovery control after waiting for the local write', async () => {
  retainLocalStorage();
  mockLoadIdentity.mockResolvedValue(identity([userKeyID]));
  mockIndependent.mockResolvedValue(identity([userKeyID]));
  mockWriteService.mockImplementationOnce(async update => {
    mockInspectControl.mockResolvedValue(false);
    return update(mockServiceData);
  });

  await expect(
    addAuthorizationStorageToWallet(user, {storageIDs: [storageID]}),
  ).rejects.toThrow('recovery control changed');
  expect(mockLink).not.toHaveBeenCalled();
  expect(mockSubmit).not.toHaveBeenCalled();
});

test('repeating a confirmed removal is a clean no-op without a transaction', async () => {
  retainLocalStorage();
  mockLoadIdentity.mockResolvedValue(identity([userKeyID]));

  await expect(
    removeAuthorizationStorageAccess(user, {storageIDs: [storageID]}),
  ).resolves.toEqual({alreadyRemoved: true});
  // The same holds for a revoked approval that is no longer recorded.
  await expect(
    removeAccess(user, {grant: {appID: 'app', delegateID: 'instance'}}),
  ).resolves.toEqual({alreadyRemoved: true});
  expect(mockSubmit).not.toHaveBeenCalled();
});

test('repeating a removal that has not confirmed fails with a clear message', async () => {
  mockSubmit.mockRejectedValue(
    new Error('The network rejected the transaction, so nothing was sent: txn-mempool-conflict'),
  );
  await expect(
    removeAuthorizationStorageAccess(user, {storageIDs: [storageID]}),
  ).rejects.toThrow(
    /txn-mempool-conflict.*already submitted this removal, wait for it to confirm/,
  );
});

test('removal is all or nothing: an unreadable owner fails it with an error naming that identity', async () => {
  const secondUser = {
    ...user,
    identityID: toBase58Check(Buffer.alloc(20, 7), I_ADDR_VERSION),
  };
  mockLoadCredentials.mockImplementation(async selected => {
    if (selected.identityID === secondUser.identityID)
      throw new Error('Identity is not active');
    return mockView;
  });

  await expect(
    removeAuthorizationStorageAccess(
      user,
      {storageIDs: [storageID]},
      {...mockContext, relatedUsers: [secondUser]},
    ),
  ).rejects.toThrow(
    `App records for ${secondUser.identityID} could not be read, so nothing was changed. Identity is not active`,
  );
  expect(mockSubmit).not.toHaveBeenCalled();

  // The user then removes access with the readable identity alone.
  await expect(
    removeAuthorizationStorageAccess(user, {storageIDs: [storageID]}),
  ).resolves.toMatchObject({txid: 'removal-tx'});
});

test('a failed record update for one owner fails the whole removal before anything is sent', async () => {
  delete mockView.storageBindings[0].record.data.storageSystemID;
  const sibling = records(firstGrant).binding;
  sibling.record.data.relationshipIndex = 1;
  sibling.record.data.storageID = toBase58Check(Buffer.alloc(20, 9), I_ADDR_VERSION);
  delete sibling.record.data.storageSystemID;
  mockView.grants = [grantRecord(firstGrant, [mockView.storageBindings[0].record, sibling.record])];
  mockView.storageBindings.push(sibling);
  mockEncryptCredentials.mockRejectedValue(new Error('Shielded key unavailable'));

  await expect(
    removeAuthorizationStorageAccess(user, {storageIDs: [storageID]}),
  ).rejects.toThrow('Shielded key unavailable');
  expect(mockSubmit).not.toHaveBeenCalled();
});

test('one transaction per system: a failure names the system that was sent and the one that was not', async () => {
  const remote = toBase58Check(Buffer.alloc(20, 8), I_ADDR_VERSION);
  for (const {record} of mockView.storageBindings) record.data.storageSystemID = remote;
  mockSubmit
    .mockResolvedValueOnce('remote-tx')
    .mockRejectedValueOnce(new Error('Insufficient funds'));

  await expect(
    removeAuthorizationStorageAccess(user, {storageIDs: [{storageID, storageSystemID: remote}]}),
  ).rejects.toMatchObject({
    message: expect.stringContaining(
      `The removal was sent on ${remote} but not on ${systemID}.`,
    ),
    sent: [{systemID: remote, txid: 'remote-tx'}],
  });
  expect(mockSubmit).toHaveBeenCalledTimes(2);
});

test('revokes only the selected app instance across user identities in one transaction', async () => {
  const secondUser = {
    ...user,
    identityID: toBase58Check(Buffer.alloc(20, 7), I_ADDR_VERSION),
  };
  const approval = (grantID, appID, delegateID) => ({
    record: {
      data: {grantID},
      getDelegateSystemID: () => systemID,
      getDelegatorSystemID: () => systemID,
    },
    identities: {appID, delegateID},
  });
  const first = approval(firstGrant, 'app', 'instance');
  const second = approval(secondGrant, 'app', 'instance');
  const sibling = approval('77'.repeat(32), 'app', 'other-instance');
  const otherApp = approval('88'.repeat(32), 'other-app', 'instance');
  const firstView = {rootSystemID, grants: [first, sibling, otherApp], storageBindings: []};
  const secondView = {rootSystemID, grants: [second], storageBindings: []};
  mockLoadCredentials.mockImplementation(async selected =>
    selected.identityID === user.identityID ? firstView : secondView,
  );

  const result = await removeAccess(
    user,
    {grant: {appID: 'app', delegateID: 'instance'}},
    {...mockContext, relatedUsers: [secondUser, user, secondUser]},
  );

  expect(result).toMatchObject({txid: 'removal-tx'});
  expect(mockSubmit).toHaveBeenCalledTimes(1);
  const options = mockSubmit.mock.calls[0][1];
  expect(options.updates.map(update => update.identityID).sort()).toEqual(
    [user.identityID, secondUser.identityID].sort(),
  );
  expect(options.signingIdentities).toHaveLength(2);
  expect(mockBuildRemovals.mock.calls.map(([entries]) => entries)).toEqual(
    expect.arrayContaining([[first], [second]]),
  );
  // Storage keys are untouched by revoking an approval.
  expect(mockLoadIdentity).not.toHaveBeenCalled();
  expect(mockLink).not.toHaveBeenCalled();
});

test('reclaims confirmed remote storage before a donated user is acquired without opening that user’s credentials', async () => {
  const remote = rootSystemID;
  mockServiceData.storage_ids = {VRSC: {[storageID]: {name: 'S', userIdentityIDs: [`${user.systemID}:${user.identityID}`]}}};
  mockPartial = { selectedIdentity: user, systemId: user.systemID,
    storageBindings: [{storageID, storageSystemID: remote}],
    giftDiscovery: {systems: [{systemId: user.systemID, identities: [{identityAddress: user.identityID}]}]},
    receipts: [{txid: 'confirmed-setup', systemId: remote}],
  };
  mockConfirm.mockImplementation(async receipt => receipt.txid === 'confirmed-setup');
  const action = () => removeAuthorizationStorageAccess(user, {storageIDs: [{storageID, storageSystemID: remote}]},
    {...mockContext, partialAuthorizationJobIds: ['partial']});
  expect(await action()).toMatchObject({txid: 'removal-tx'});
  expect(mockLoadCredentials).not.toHaveBeenCalled();
  expect(mockSubmit.mock.calls[0][1]).toMatchObject({
    systemID: remote, updates: [expect.objectContaining({identityID: storageID})], signingIdentities: [],
  });
  mockPartial.receipts.push({txid: 'pending-gift', systemId: user.systemID});
  await mockSubmit.mock.calls[0][1].beforeSend();
  expect(mockCancelPartial).toHaveBeenCalledWith('partial', expect.anything());
  mockConfirm.mockResolvedValue(true);
  await expect(mockSubmit.mock.calls[0][1].beforeSend()).rejects.toThrow('Gift ownership changed');
});


test('a removal never reads or submits in a display-only scope', async () => {
  await removeAccess(user, {storageIDs: [storageID]}, {...mockContext});
  const contexts = [
    ...mockLoadCredentials.mock.calls.map(([, context]) => context),
    mockSubmit.mock.calls[0][2],
  ];
  expect(contexts.length).toBeGreaterThan(1);
  for (const context of contexts) {
    expect(context.displayOnly).toBeUndefined();
    expect(context.authorizationSources).toBeUndefined();
  }
});
