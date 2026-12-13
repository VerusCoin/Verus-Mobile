const mockLoadCredentials = jest.fn();
const mockListStorage = jest.fn();
const mockInspectStorage = jest.fn();
const mockLoadJobs = jest.fn();
const mockNames = jest.fn();
const mockIdentityRevision = jest.fn();

jest.mock('verusid-ts-client', () => ({
  loadIdentityRevision: (...args) => mockIdentityRevision(...args),
}));

jest.mock('../../appAuthorization/credentials', () => ({
  loadAuthorizationCredentials: (...args) => mockLoadCredentials(...args),
}));
jest.mock('../../appAuthorization/storageManagement', () => ({
  // Tests return the rows; record problems ride along as `rows.problems`.
  listAuthorizationStorageAccess: async (...args) => {
    const rows = await mockListStorage(...args);
    return {storage: rows, problems: rows.problems || []};
  },
  inspectAuthorizationStorageAccess: (...args) => mockInspectStorage(...args),
}));
let mockChain = {receipts: {}, grant: false};
jest.mock('../../appAuthorization/jobs', () => ({
  assertAuthorizationContext: context => context.assertActive?.(),
  loadAuthorizationJobs: (...args) => mockLoadJobs(...args),
  authorizationChainState: () => mockChain,
}));
const mockReadScope = jest.fn((context, action) => action(context));
jest.mock('../../appAuthorization/controls', () => ({
  authorizationSource: systemID => ({systemID}),
  withAuthorizationReadScope: (...args) => mockReadScope(...args),
}));
// One batched name read per system, recorded as (systemID, addresses).
jest.mock('../../vrpc/vrpcInterface', () => ({
  __esModule: true,
  default: {
    getEndpoint: systemID => ({
      requestMany: requests =>
        mockNames(systemID, requests.map(request => request.nameOrAddress)),
    }),
  },
}));

const {
  invalidateConnectedApps,
  loadConnectedApps,
} = require('../../appAuthorization/connectedApps');
const named = address => ({
  result: {
    fullyqualifiedname: `${address}@`,
    identity: {identityaddress: address},
  },
});
const {STORAGE_ACCESS_STATE} = require('../../appAuthorization/constants');
const context = {network: 'testnet', assertActive: jest.fn()};
const alice = {identityID: 'alice', systemID: 'chain', title: 'Alice@'};
const bob = {identityID: 'bob', systemID: 'chain', title: 'Bob@'};
const localStorage = {
  identityID: 'storage',
  systemID: 'chain',
  title: 'My storage@',
  isStorage: true,
  userIdentityIDs: [alice.identityID],
};
const grant = (
  appID = 'notes',
  delegateID = 'desktop',
  grantID = 'grant',
  delegateSystemID = 'chain',
  delegatorSystemID,
) => ({
  record: {
    data: {grantID, delegateSystemID, delegatorSystemID},
    getDelegateSystemID(rootSystemID) {
      return this.data.delegateSystemID ?? rootSystemID;
    },
    getDelegatorSystemID(rootSystemID) {
      return this.data.delegatorSystemID ?? this.getDelegateSystemID(rootSystemID);
    },
  },
  identities: {appID, delegateID},
});
const storage = (
  appID = 'notes',
  storageID = 'storage',
  grantID = 'grant',
) => ({
  appID,
  appSystemID: 'chain',
  storageID,
  grantID,
  storageSystemID: 'chain',
});
const view = (grants = [], relationships = []) => ({
  rootSystemID: 'chain',
  grants,
  relationships,
  unreadable: [],
});

beforeEach(() => {
  jest.clearAllMocks();
  context.assertActive.mockReset();
  mockIdentityRevision
    .mockReset()
    .mockResolvedValue({identity: {privateaddress: 'user-z-address'}});
  mockLoadCredentials.mockReset().mockResolvedValue(view());
  mockListStorage
    .mockReset()
    .mockImplementation(
      async (_user, _context, loaded) => loaded.relationships,
    );
  mockInspectStorage
    .mockReset()
    .mockResolvedValue({status: STORAGE_ACCESS_STATE.SHARED});
  mockLoadJobs.mockReset().mockResolvedValue({});
  mockNames
    .mockReset()
    .mockImplementation(async (_system, addresses) => addresses.map(named));
  invalidateConnectedApps();
});

test('groups apps across user identities and deduplicates delegates and shared storage', async () => {
  mockLoadCredentials.mockImplementation(async user =>
    user.identityID === alice.identityID
      ? view(
          [
            grant(),
            grant('notes', 'desktop', 'second'),
            grant('notes', 'phone'),
          ],
          [storage(), storage()],
        )
      : view([grant(), grant('calendar', 'desktop')], [storage()]),
  );

  const result = await loadConnectedApps([alice, bob, alice], context);

  expect(result.errors).toEqual([]);
  expect(result.apps.map(app => app.title)).toEqual(['calendar@', 'notes@']);
  const notes = result.apps[1];
  expect(notes.key).toBe('chain:notes');
  expect(notes.instances.map(instance => instance.delegateID)).toEqual([
    'desktop',
    'phone',
  ]);
  expect(notes.instances[0].users).toEqual([alice, bob]);
  expect(notes.instances[1].users).toEqual([alice]);
  expect(notes.storage).toEqual([
    {
      key: 'chain:storage',
      storageID: 'storage',
      storageSystemID: 'chain',
      title: 'storage@',
      users: [alice, bob],
      status: STORAGE_ACCESS_STATE.SHARED,
      hasCredentials: true,
    },
  ]);
  expect(mockLoadCredentials).toHaveBeenCalledTimes(2);
  expect(mockListStorage).toHaveBeenCalledWith(
    {identityID: alice.identityID, systemID: alice.systemID},
    expect.objectContaining({network: context.network}),
    expect.objectContaining({grants: expect.any(Array)}),
  );
  expect(mockNames).toHaveBeenCalledTimes(1);
  expect(mockInspectStorage).toHaveBeenCalledTimes(1);
});

test('keeps the same app address on different systems in separate groups', async () => {
  mockLoadCredentials.mockResolvedValue(
    view([
      grant('notes', 'desktop', 'one', 'chain'),
      grant('notes', 'desktop', 'two', 'other-chain'),
    ]),
  );

  const result = await loadConnectedApps([alice], context);

  expect(result.apps.map(app => app.key)).toEqual([
    'chain:notes',
    'other-chain:notes',
  ]);
  expect(mockNames).toHaveBeenCalledTimes(2);
});

test('groups an omitted grant system under the trusted network root', async () => {
  const connection = grant();
  delete connection.record.data.delegateSystemID;
  mockLoadCredentials.mockResolvedValue({
    ...view([connection]),
    rootSystemID: 'test-root',
  });

  const result = await loadConnectedApps([alice], context);

  expect(result.apps).toEqual([
    expect.objectContaining({
      key: 'test-root:notes',
      systemID: 'test-root',
      instances: [expect.objectContaining({key: 'test-root:desktop'})],
    }),
  ]);
});

test('one app groups same-address delegates from different systems and resolves each name on its own system', async () => {
  const remoteUser = {...bob, systemID: 'other-chain'};
  mockLoadCredentials.mockImplementation(async user =>
    view([grant('notes', 'desktop', user.identityID, user.systemID, 'app-chain')]),
  );
  mockNames.mockImplementation(async (systemID, addresses) =>
    addresses.map(address => named(`${address}.${systemID}`)).map((item, index) => ({
      result: {...item.result, identity: {identityaddress: addresses[index]}},
    })),
  );

  const {apps, errors} = await loadConnectedApps([alice, remoteUser], context);

  expect(errors).toEqual([]);
  expect(apps).toHaveLength(1);
  expect(apps[0]).toMatchObject({
    key: 'app-chain:notes',
    title: 'notes.app-chain@',
    instances: [
      {key: 'chain:desktop', title: 'desktop.chain@', users: [alice]},
      {key: 'other-chain:desktop', title: 'desktop.other-chain@', users: [remoteUser]},
    ],
  });
  expect(mockNames.mock.calls.map(([systemID, addresses]) => [systemID, addresses])).toEqual([
    ['app-chain', ['notes']],
    ['chain', ['desktop']],
    ['other-chain', ['desktop']],
  ]);
});

test('keeps foreign-system storage under the app’s signing system', async () => {
  mockLoadCredentials.mockResolvedValue(
    view([grant()], [{...storage(), storageSystemID: 'storage-chain'}]),
  );

  const result = await loadConnectedApps([alice], context);

  expect(result.apps).toEqual([
    expect.objectContaining({
      key: 'chain:notes',
      systemID: 'chain',
      storage: [expect.objectContaining({storageSystemID: 'storage-chain'})],
    }),
  ]);
});

test('storage removal carries every owner across apps while delegates keep their own app scope', async () => {
  mockLoadCredentials.mockImplementation(async user =>
    user.identityID === alice.identityID
      ? view([grant('notes')], [storage('notes')])
      : view([grant('calendar')], [storage('calendar')]),
  );

  const result = await loadConnectedApps([alice, bob], context);

  expect(result.apps).toHaveLength(2);
  for (const app of result.apps)
    expect(app.storage[0].users).toEqual([alice, bob]);
  expect(
    result.apps.find(app => app.appID === 'notes').instances[0].users,
  ).toEqual([alice]);
  expect(
    result.apps.find(app => app.appID === 'calendar').instances[0].users,
  ).toEqual([bob]);
});

test.each([
  {appId: 'notes', appSystemId: 'chain', systemId: 'chain', grantID: 'old-grant'},
])(
  'keeps storage under its app after revocation using display-only journal context',
  async saved => {
    mockListStorage.mockResolvedValue([
      {...storage('notes', 'storage', 'old-grant'), appID: undefined},
    ]);
    mockLoadJobs.mockResolvedValue({
      saved: {network: context.network, selectedIdentity: alice, systemId: 'chain', ...saved},
    });

    const result = await loadConnectedApps([alice], context);

    expect(result.errors).toEqual([]);
    expect(result.apps).toHaveLength(1);
    expect(result.apps[0].appID).toBe('notes');
    expect(result.apps[0].instances).toEqual([]);
    expect(result.apps[0].storage[0].storageID).toBe('storage');
  },
);

test('retains an orphaned foreign-system storage association using its user and grant journal', async () => {
  mockListStorage.mockResolvedValue([
    {
      ...storage(),
      appID: undefined,
      appSystemID: undefined,
      storageSystemID: 'storage-chain',
    },
  ]);
  mockLoadJobs.mockResolvedValue({
    saved: {
      network: context.network,
      selectedIdentity: alice,
      appId: 'notes', appSystemId: 'chain',
      systemId: 'chain',
      grantID: 'grant',
    },
  });

  const result = await loadConnectedApps([alice], context);

  expect(result.apps).toEqual([
    expect.objectContaining({
      key: 'chain:notes',
      instances: [],
      storage: [expect.objectContaining({storageSystemID: 'storage-chain'})],
    }),
  ]);
});

test('historical grants alone never recreate an app or a delegate', async () => {
  mockLoadJobs.mockResolvedValue({
    saved: {
      network: context.network,
      selectedIdentity: alice,
      appId: 'notes', appSystemId: 'chain',
      delegateId: 'desktop',
      grantID: 'old-grant',
      storageBindings: [{storageID: 'storage'}],
    },
  });

  expect(await loadConnectedApps([alice], context)).toEqual({
    apps: [],
    errors: [],
    unassignedStorage: [],
  });
});

test('partially completed remote storage stays manageable by the chain-qualified local owner', async () => {
  const storageSystemID = 'storage-chain';
  const remoteStorage = {
    ...localStorage,
    systemID: storageSystemID,
    userIdentityIDs: ['chain:alice'],
  };
  const unrelated = {...alice, systemID: storageSystemID};
  mockLoadJobs.mockResolvedValue({
    partial: {
      network: context.network,
      selectedIdentity: alice,
      appId: 'notes',
      appSystemId: 'app-chain',
      systemId: 'chain',
      storageBindings: [{storageID: 'storage', storageSystemID}],
    },
  });
  const {apps, errors} = await loadConnectedApps([alice, unrelated, remoteStorage], context);

  expect(errors).toEqual([]);
  expect(apps).toHaveLength(1);
  expect(apps[0]).toMatchObject({
    key: 'app-chain:notes',
    instances: [],
    storage: [{
      key: 'storage-chain:storage',
      hasCredentials: false,
      users: [alice],
      status: STORAGE_ACCESS_STATE.SHARED,
    }],
  });
});

test.each([
  ['storage update broadcast', true, true, undefined, 'chain:alice', true],
  ['no storage update', true, false, undefined, 'chain:alice', false],
  ['different storage update', false, true, undefined, 'chain:alice', false],
  ['grant broadcast and unconfirmed', true, true, 'pending', 'chain:alice', true],
  ['grant already confirmed', true, true, 'confirmed', 'chain:alice', false],
  ['different registry owner', true, true, undefined, 'elsewhere:alice', false],
])('an unlinked user can manage a partial setup only for its storage update on another chain (%s)', async (
  _label, matchingUpdate, broadcast, grantStatus, owner, actionable,
) => {
  mockChain = {receipts: {}, grant: grantStatus === 'confirmed'};
  const storageSystemID = 'storage-chain';
  mockLoadJobs.mockResolvedValue({
    partial: {
      id: 'partial',
      network: context.network,
      selectedIdentity: alice,
      appId: 'notes',
      appSystemId: 'app-chain',
      systemId: 'chain',
      storageBindings: [{
        storageID: 'storage',
        storageSystemID: matchingUpdate ? storageSystemID : 'chain',
      }],
      receipts: [
        ...(broadcast ? [{txid: 'storage-tx', systemId: storageSystemID}] : []),
        ...(grantStatus ? [{txid: 'grant-tx', systemId: 'chain'}] : []),
      ],
    },
  });
  const result = await loadConnectedApps([{
    ...localStorage, systemID: storageSystemID, userIdentityIDs: [owner],
  }], context);

  if (actionable) {
    expect(result.apps[0]).toMatchObject({
      key: 'app-chain:notes',
      instances: [],
      storage: [{
        key: 'storage-chain:storage',
        users: [{identityID: alice.identityID, systemID: alice.systemID}],
        partialAuthorizationJobIds: ['partial'],
      }],
    });
  } else {
    expect(result.apps).toEqual([]);
    expect(result.unassignedStorage[0].users).toEqual([]);
  }
  expect(mockLoadCredentials).not.toHaveBeenCalled();
});

test.each([
  {storageBindings: [{storageID: 'storage'}]},
])(
  'retains an app for local storage after all portable records were removed',
  async saved => {
    mockLoadJobs.mockResolvedValue({
      saved: {
        network: context.network,
        selectedIdentity: alice,
        appId: 'notes', appSystemId: 'chain',
        systemId: 'chain',
        delegateId: 'desktop',
        grantID: 'old-grant',
        ...saved,
      },
    });
    mockInspectStorage.mockResolvedValue({
      status: STORAGE_ACCESS_STATE.WALLET_ONLY,
    });

    const result = await loadConnectedApps([alice, localStorage], context);

    expect(result.errors).toEqual([]);
    expect(result.unassignedStorage).toEqual([]);
    expect(result.apps).toEqual([
      expect.objectContaining({
        appID: 'notes',
        instances: [],
        approvalUnknown: false,
        storage: [
          expect.objectContaining({
            storageID: 'storage',
            users: [alice],
            status: STORAGE_ACCESS_STATE.WALLET_ONLY,
            hasCredentials: false,
          }),
        ],
      }),
    ]);
    expect(mockInspectStorage).toHaveBeenCalledTimes(1);
  },
);

test.each([
  {network: 'mainnet'},
  {selectedIdentity: bob},
  {selectedIdentity: {...alice, systemID: 'other-chain'}},
  {systemId: 'other-chain'},
  {storageBindings: [{storageID: 'another-storage'}]},
  {storageBindings: [{storageID: 'storage', storageSystemID: 'other-chain'}]},
  {storageBindings: []},
])(
  'never assigns retained local storage using history from another relationship',
  async changed => {
    mockLoadJobs.mockResolvedValue({
      saved: {
        network: context.network,
        selectedIdentity: alice,
        appId: 'notes', appSystemId: 'chain',
        systemId: 'chain',
        grantID: 'old-grant',
        storageBindings: [{storageID: 'storage'}],
        ...changed,
      },
    });

    const result = await loadConnectedApps([alice, bob, localStorage], context);

    expect(result.apps).toEqual([]);
    expect(result.errors).toEqual([]);
    expect(result.unassignedStorage).toEqual([
      expect.objectContaining({storageID: 'storage'}),
    ]);
  },
);

test('retained shared storage preserves each known app and all affected users', async () => {
  mockLoadJobs.mockResolvedValue({
    one: {
      network: context.network,
      selectedIdentity: alice,
      appId: 'notes', appSystemId: 'chain',
      systemId: 'chain',
      storageBindings: [{storageID: 'storage'}],
    },
    two: {
      network: context.network,
      selectedIdentity: bob,
      appId: 'calendar', appSystemId: 'chain',
      systemId: 'chain',
      storageBindings: [{storageID: 'storage'}],
    },
  });

  const result = await loadConnectedApps(
    [
      alice,
      bob,
      {...localStorage, userIdentityIDs: [alice.identityID, bob.identityID]},
    ],
    context,
  );

  expect(result.apps.map(app => app.appID)).toEqual(['calendar', 'notes']);
  for (const app of result.apps) {
    expect(app.instances).toEqual([]);
    expect(app.storage[0].users).toEqual([alice, bob]);
    expect(app.storage[0].hasCredentials).toBe(false);
  }
  expect(mockInspectStorage).toHaveBeenCalledTimes(1);
});

test('does not describe retained app approvals as absent when the user records could not be read', async () => {
  mockLoadJobs.mockResolvedValue({
    saved: {
      network: context.network,
      selectedIdentity: alice,
      appId: 'notes', appSystemId: 'chain',
      systemId: 'chain',
      storageBindings: [{storageID: 'storage'}],
    },
  });
  mockLoadCredentials.mockRejectedValue(new Error('RPC unavailable'));

  const result = await loadConnectedApps([alice, localStorage], context);

  expect(result.apps[0].approvalUnknown).toBe(true);
  expect(result.apps[0].storage).toHaveLength(1);
  expect(result.errors[0].message).toContain('Alice@: RPC unavailable');
  expect(result.apps[0].storage[0].users).toEqual([alice]);
});

test('lists every owner of shared storage, including one whose records cannot be read', async () => {
  const aaron = {identityID: 'aaron', systemID: 'chain', title: 'Aaron@'};
  mockLoadCredentials.mockImplementation(async user => {
    if (user.identityID === aaron.identityID) throw new Error('Identity revoked');
    return view([grant()], [storage()]);
  });

  const result = await loadConnectedApps(
    [
      aaron,
      bob,
      {...localStorage, userIdentityIDs: [aaron.identityID, bob.identityID]},
    ],
    context,
  );

  expect(result.errors).toEqual([
    expect.objectContaining({user: aaron, message: expect.stringContaining('Identity revoked')}),
  ]);
  expect(result.apps[0].storage[0].users).toEqual([aaron, bob]);
  expect(result.apps[0].instances[0].users).toEqual([bob]);
});

test('reports undecodable entries and bad records while listing what was read', async () => {
  const loaded = view([grant()], [{...storage(), recordProblem: 'Conflicting records.'}]);
  loaded.unreadable = [{stage: 'decryption', reason: 'Authentication failed'}];
  loaded.relationships.problems = [{message: 'Conflicting records.'}];
  mockLoadCredentials.mockResolvedValue(loaded);

  const result = await loadConnectedApps([alice], context);

  expect(mockLoadCredentials).toHaveBeenCalledWith(
    {identityID: alice.identityID, systemID: alice.systemID},
    expect.objectContaining({displayOnly: true}),
  );
  expect(result.apps[0].instances).toHaveLength(1);
  expect(result.apps[0].storage[0].recordProblem).toBe('Conflicting records.');
  expect(result.errors).toEqual([
    expect.objectContaining({
      user: alice,
      message: expect.stringMatching(
        /1 stored app record could not be read.*Conflicting records\..*can still be removed/,
      ),
    }),
  ]);
});

test.each([
  [true, true, STORAGE_ACCESS_STATE.WALLET_ONLY],
  // Remaining records can still be removed from wallet-only storage.
  [false, true, STORAGE_ACCESS_STATE.WALLET_ONLY],
  [true, false, STORAGE_ACCESS_STATE.WALLET_ONLY],
  // Nothing to remove and no way to adopt it: the wallet has no action.
  [false, false, STORAGE_ACCESS_STATE.NEEDS_RECOVERY],
])(
  'wallet-only storage (adoptable %s, records present %s) is shown as %s',
  async (adoptable, hasRecords, status) => {
    mockLoadCredentials.mockResolvedValue(
      view([], hasRecords ? [storage()] : []),
    );
    mockInspectStorage.mockResolvedValue({
      status: STORAGE_ACCESS_STATE.WALLET_ONLY,
      adoptable,
      authorityControlled: adoptable,
    });

    const result = await loadConnectedApps([alice, localStorage], context);
    const [row] = [
      ...result.apps.flatMap(app => app.storage),
      ...result.unassignedStorage,
    ];

    expect(row).toMatchObject({status, adoptable, hasCredentials: hasRecords});
  },
);

test.each([false, true])(
  'history labels storage without supplying an actionable owner (unread user: %s)',
  async unread => {
    mockLoadJobs.mockResolvedValue({
      saved: {
        network: context.network,
        selectedIdentity: alice,
        appId: 'notes', appSystemId: 'chain',
        systemId: 'chain',
        storageBindings: [{storageID: 'storage'}],
      },
    });
    mockInspectStorage.mockResolvedValue({
      status: STORAGE_ACCESS_STATE.WALLET_ONLY,
    });
    if (unread)
      mockLoadCredentials.mockRejectedValue(new Error('RPC unavailable'));

    const result = await loadConnectedApps(
      [alice, {...localStorage, userIdentityIDs: undefined}],
      context,
    );

    expect(result.apps).toHaveLength(1);
    expect(result.apps[0].appID).toBe('notes');
    expect(result.apps[0].instances).toEqual([]);
    expect(result.apps[0].approvalUnknown).toBe(unread);
    expect(result.apps[0].storage).toEqual([
      expect.objectContaining({
        storageID: 'storage',
        users: [],
        hasCredentials: false,
        status: STORAGE_ACCESS_STATE.WALLET_ONLY,
      }),
    ]);
    expect(result.unassignedStorage).toEqual([]);
  },
);

test('keeps storage read failures on their row without blocking other storage identities', async () => {
  mockLoadCredentials.mockResolvedValue(
    view([grant()], [storage(), storage('notes', 'second-storage')]),
  );
  mockInspectStorage.mockImplementation(async binding => {
    if (binding.storageID === 'storage') throw new Error('RPC unavailable');
    return {status: STORAGE_ACCESS_STATE.SHARED};
  });

  const result = await loadConnectedApps([alice], context);

  expect(result.errors).toEqual([]);
  expect(result.apps[0].storage).toEqual([
    expect.objectContaining({
      storageID: 'second-storage',
      status: STORAGE_ACCESS_STATE.SHARED,
    }),
    expect.objectContaining({
      storageID: 'storage',
      status: STORAGE_ACCESS_STATE.UNAVAILABLE,
    }),
  ]);
});

test('propagates profile changes while inspecting retained storage', async () => {
  const changed = Object.assign(new Error('Profile changed'), {
    code: 'SESSION_CHANGED',
  });
  mockInspectStorage.mockRejectedValue(changed);

  await expect(loadConnectedApps([alice, localStorage], context)).rejects.toBe(
    changed,
  );
});

test.each([
  {network: 'mainnet'},
  {selectedIdentity: bob},
  {selectedIdentity: {...alice, systemID: 'other-chain'}},
  {systemId: 'other-chain'},
  {grantID: 'different-grant'},
])(
  'never assigns orphan storage using a journal from another binding',
  async changed => {
    mockListStorage.mockResolvedValue([{...storage(), appID: undefined}]);
    mockLoadJobs.mockResolvedValue({
      saved: {
        network: context.network,
        selectedIdentity: alice,
        appId: 'notes', appSystemId: 'chain',
        systemId: 'chain',
        grantID: 'grant',
        ...changed,
      },
    });

    const result = await loadConnectedApps([alice], context);

    expect(result.apps).toEqual([]);
    expect(result.errors).toEqual([]);
    expect(result.unassignedStorage).toEqual([
      expect.objectContaining({storageID: 'storage'}),
    ]);
  },
);

test('keeps contradictory orphan storage associations available for review without choosing an app', async () => {
  mockListStorage.mockResolvedValue([{...storage(), appID: undefined}]);
  const saved = {
    network: context.network,
    selectedIdentity: alice,
    systemId: 'chain',
    grantID: 'grant',
  };
  mockLoadJobs.mockResolvedValue({
    one: {...saved, appId: 'notes', appSystemId: 'chain'},
    two: {...saved, appId: 'calendar', appSystemId: 'chain'},
  });

  const result = await loadConnectedApps([alice], context);

  expect(result.apps).toEqual([]);
  expect(result.errors).toEqual([]);
  expect(result.unassignedStorage).toEqual([
    expect.objectContaining({storageID: 'storage'}),
  ]);
});

test('keeps unrelated app rows when one linked identity cannot be read', async () => {
  mockLoadCredentials.mockImplementation(async user => {
    if (user.identityID === alice.identityID)
      throw new Error('RPC unavailable');
    return view([grant()]);
  });

  const result = await loadConnectedApps([alice, bob], context);

  expect(result.apps[0].instances[0].users).toEqual([bob]);
  expect(result.errors).toEqual([
    {
      user: alice,
      message:
        'Alice@: RPC unavailable Its approvals and storage are not shown.',
    },
  ]);
});

test('keeps unassociated local storage available for review without treating it as an app', async () => {
  const result = await loadConnectedApps([alice, localStorage], context);

  expect(result.apps).toEqual([]);
  expect(result.errors).toEqual([]);
  expect(result.unassignedStorage).toEqual([
    expect.objectContaining({
      storageID: 'storage',
      users: [alice],
      status: STORAGE_ACCESS_STATE.SHARED,
    }),
  ]);
  expect(mockLoadCredentials).toHaveBeenCalledTimes(1);
});

test('does not duplicate local storage with an unassociated current binding', async () => {
  mockListStorage.mockResolvedValue([{...storage(), appID: undefined}]);
  const result = await loadConnectedApps(
    [alice, {identityID: 'storage', systemID: 'chain', isStorage: true}],
    context,
  );

  expect(result.errors).toEqual([]);
  expect(result.unassignedStorage).toHaveLength(1);
  expect(mockInspectStorage).toHaveBeenCalledTimes(1);
});

test('continues using live approvals if saved display history cannot be read', async () => {
  mockLoadJobs.mockRejectedValue(new Error('Journal unavailable'));
  mockLoadCredentials.mockResolvedValue(view([grant()]));

  const result = await loadConnectedApps([alice], context);

  expect(result.apps[0].appID).toBe('notes');
  expect(result.errors[0].message).toContain('Journal unavailable');
});

test('never suppresses a session change while reading another user', async () => {
  const changed = Object.assign(new Error('Profile changed'), {
    code: 'SESSION_CHANGED',
  });
  mockLoadCredentials.mockRejectedValue(changed);

  await expect(loadConnectedApps([alice, bob], context)).rejects.toBe(changed);
});

test('rechecks the active profile after asynchronous name resolution', async () => {
  mockLoadCredentials.mockResolvedValue(view([grant()]));
  mockNames.mockImplementation(async () => {
    context.assertActive.mockImplementation(() => {
      throw Object.assign(new Error('Profile changed'), {
        code: 'SESSION_CHANGED',
      });
    });
  });

  await expect(loadConnectedApps([alice], context)).rejects.toMatchObject({
    code: 'SESSION_CHANGED',
  });
});

test('keeps discovered access available when display name lookup fails', async () => {
  mockLoadCredentials.mockResolvedValue(view([grant()]));
  mockNames.mockRejectedValue(new Error('Names unavailable'));

  const result = await loadConnectedApps([alice], context);

  expect(result.apps[0].appID).toBe('notes');
  expect(result.apps[0].instances[0].delegateID).toBe('desktop');
  expect(result.errors[0].message).toContain(
    'identity names could not be loaded',
  );
});

test('ordinary linked identities without a credential channel do not block app management', async () => {
  mockIdentityRevision.mockImplementation(async (_source, user) => ({
    identity: {
      privateaddress:
        user.identityID === alice.identityID ? '' : 'user-z-address',
    },
  }));
  mockLoadCredentials.mockResolvedValue(view([grant()]));

  const result = await loadConnectedApps([alice, bob], context);

  expect(result.errors).toEqual([]);
  expect(result.apps[0].instances[0].users).toEqual([bob]);
  expect(mockLoadCredentials).toHaveBeenCalledTimes(1);
});

test('does not open encrypted service data for an empty inventory', async () => {
  expect(await loadConnectedApps([], context)).toEqual({
    apps: [],
    errors: [],
    unassignedStorage: [],
  });
  expect(mockLoadJobs).not.toHaveBeenCalled();
});

test('keeps storage manageable when a grant’s identity history cannot be resolved', async () => {
  const unresolved = grant();
  delete unresolved.identities;
  unresolved.identityError = 'Historical transaction unavailable';
  mockLoadCredentials.mockResolvedValue(
    view(
      [unresolved],
      [{...storage(), appID: undefined, approvalUnknown: true}],
    ),
  );
  mockLoadJobs.mockResolvedValue({
    saved: {
      network: context.network,
      selectedIdentity: alice,
      appId: 'notes', appSystemId: 'chain',
      systemId: 'chain',
      grantID: 'grant',
    },
  });

  const result = await loadConnectedApps([alice], context);

  expect(result.apps[0]).toMatchObject({
    appID: 'notes',
    instances: [],
    approvalUnknown: true,
    storage: [expect.objectContaining({storageID: 'storage', users: [alice]})],
  });
  expect(result.errors[0]).toMatchObject({
    message: expect.stringContaining('Refresh to identify'),
  });
});

test('resolves every name with one batched, deduplicated read per system', async () => {
  mockLoadCredentials.mockImplementation(async () =>
    view(
      [grant('notes', 'desktop'), grant('notes', 'phone'), grant('calendar', 'desktop')],
      [storage('notes', 'storage'), storage('calendar', 'storage')],
    ),
  );

  const result = await loadConnectedApps([alice, bob], context);

  expect(result.errors).toEqual([]);
  expect(mockNames).toHaveBeenCalledTimes(1);
  expect(mockNames.mock.calls[0][0]).toBe('chain');
  expect([...mockNames.mock.calls[0][1]].sort()).toEqual(
    ['calendar', 'desktop', 'notes', 'phone', 'storage'],
  );
});

test('reuses the inventory for the same account and identities until it is refreshed or invalidated', async () => {
  mockLoadCredentials.mockResolvedValue(view([grant()], [storage()]));
  const scoped = {...context, sessionScope: {accountHash: 'alice', sessionEpoch: 1}};

  const first = await loadConnectedApps([alice], scoped);
  expect(await loadConnectedApps([alice], scoped)).toBe(first);
  expect(mockLoadCredentials).toHaveBeenCalledTimes(1);
  expect(mockNames).toHaveBeenCalledTimes(1);

  // Another identity list, another account, a refresh and a completed action
  // each read again.
  await loadConnectedApps([alice, bob], scoped);
  expect(mockLoadCredentials).toHaveBeenCalledTimes(3);
  await loadConnectedApps([alice, bob], {...scoped, sessionScope: {accountHash: 'bob', sessionEpoch: 1}});
  expect(mockLoadCredentials).toHaveBeenCalledTimes(5);
  await loadConnectedApps([alice], scoped);
  await loadConnectedApps([alice], scoped, {fresh: true});
  expect(mockLoadCredentials).toHaveBeenCalledTimes(7);
  await loadConnectedApps([alice], scoped);
  expect(mockLoadCredentials).toHaveBeenCalledTimes(7);
  invalidateConnectedApps();
  await loadConnectedApps([alice], scoped);
  expect(mockLoadCredentials).toHaveBeenCalledTimes(8);

  // After a minute, and after a saved request progressed, it is read again.
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 61000);
  try {
    await loadConnectedApps([alice], scoped);
  } finally {
    clock.mockRestore();
  }
  expect(mockLoadCredentials).toHaveBeenCalledTimes(9);
  mockLoadJobs.mockResolvedValue({saved: {id: 'saved', revision: 2, network: 'other'}});
  await loadConnectedApps([alice], scoped);
  expect(mockLoadCredentials).toHaveBeenCalledTimes(10);
});

test('a result with a failed read is never reused', async () => {
  mockLoadCredentials.mockRejectedValueOnce(new Error('RPC unavailable'));
  expect((await loadConnectedApps([alice], context)).errors).toHaveLength(1);
  mockLoadCredentials.mockResolvedValue(view([grant()]));
  expect((await loadConnectedApps([alice], context)).apps).toHaveLength(1);
});

test('reads the inventory in display-only scopes and adjusts wallet links outside them', async () => {
  mockLoadCredentials.mockResolvedValue(view([grant()], [storage()]));

  await loadConnectedApps([alice], context);

  // One phase for the identity's records, one for the storage rows.
  expect(mockReadScope).toHaveBeenCalledTimes(2);
  for (const [scope] of mockReadScope.mock.calls)
    expect(scope.displayOnly).toBe(true);
  expect(mockInspectStorage.mock.calls[0][1].displayOnly).toBe(true);
  // Listing storage can mark an identity as storage in this wallet, so it
  // never runs on display-only reads.
  expect(mockListStorage.mock.calls[0][1].displayOnly).toBeUndefined();
});
