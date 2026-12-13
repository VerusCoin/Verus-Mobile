let mockService;
let mockJobs;
let mockShieldedKey;
const mockLoadIdentity = jest.fn();
const mockLoadCredentials = jest.fn();
const mockCoin = jest.fn();

jest.mock('verusid-ts-client', () => ({
  loadIdentityRevision: (...args) => mockLoadIdentity(...args),
}));
jest.mock('../../../store', () => ({
  getState: () => ({
    authentication: {activeAccount: {keys: {VRSC: {dlight_private: mockShieldedKey}}}},
  }),
}));
jest.mock('../../CoinData/CoinDirectory', () => ({
  CoinDirectory: {getBasicCoinObj: (...args) => mockCoin(...args)},
}));
jest.mock('../../auth/authBox', () => ({
  requestServiceStoredData: jest.fn(async () => mockService),
}));
jest.mock('../../appAuthorization/controls', () => ({
  authorizationSource: systemID => ({systemID, coin: {id: 'VRSC', testnet: false}}),
}));
jest.mock('../../appAuthorization/credentials', () => ({
  loadAuthorizationCredentials: (...args) => mockLoadCredentials(...args),
  assertAuthorizationCredentialsComplete: view => {
    if (view.unreadable?.length) throw new Error('A stored app record could not be read.');
    return view;
  },
}));
jest.mock('../../appAuthorization/jobs', () => ({
  assertAuthorizationContext: context => context.assertActive?.(),
  readAuthorizationJobs: () => mockJobs,
  authorizationChainState: () => ({receipts: {}, grant: false}),
}));
// Views in this file carry their already resolved relationships.
jest.mock('../../appAuthorization/storageManagement', () => ({
  readStorageRelationships: view => {
    if (view.conflicting) throw new Error('Conflicting storage-management records');
    return view.storageBindings;
  },
}));

const {
  loadStorageOwnerView,
  loadUnavailableAppStorage,
} = require('../../appAuthorization/storageAvailability');
const {
  assertAvailableAppStorage,
} = require('../../appAuthorization/storageExclusivity');

const systemID = 'chain';
const context = {network: 'mainnet', assertActive: jest.fn()};
const app = {appId: 'notes', appSystemId: systemID};
const alice = {identityID: 'alice', systemID};
const bob = {identityID: 'bob', systemID};
const binding = (storageID, appID = 'notes', grantID = `grant-${storageID}`) => ({
  storageID,
  storageSystemID: systemID,
  grantID,
  appID,
  appSystemID: systemID,
});
const view = (...storageBindings) => ({grants: [], storageBindings});
const controlError = message =>
  Object.assign(new Error(message), {code: 'IDENTITY_CONTROL_UNAVAILABLE'});
const unavailableFor = selectedView =>
  loadUnavailableAppStorage(app, alice, selectedView, context);

beforeEach(() => {
  jest.clearAllMocks();
  context.assertActive.mockReset();
  mockShieldedKey = {addresses: ['wallet-z']};
  mockJobs = {};
  mockService = {
    linked_ids: {VRSC: {alice: 'Alice@', bob: 'Bob@'}},
    storage_ids: {},
  };
  mockLoadIdentity.mockResolvedValue({identity: {privateaddress: 'wallet-z'}});
  mockLoadCredentials.mockImplementation(async () => view());
  mockCoin.mockImplementation(chain => {
    if (chain === 'VRSC') return {id: 'VRSC', system_id: systemID, testnet: false};
    throw new Error(`Unknown coin ${chain}`);
  });
});

test('reads every other linked owner with the strict credential read', async () => {
  mockLoadCredentials.mockImplementation(async owner =>
    owner.identityID === 'bob' ? view(binding('bob-storage', 'other-app')) : view(),
  );

  const unavailable = await unavailableFor(view());

  expect([...unavailable]).toEqual([`${systemID}:bob-storage`]);
  expect(mockLoadCredentials).toHaveBeenCalledWith(bob, context);
});

test.each([
  ['a revoked or foreign-key identity', controlError('Identity is not active')],
  ['an undecodable bucket entry', new Error('Authentication failed')],
])(
  'an unreadable linked identity (%s) no longer fails the review but its storage is not offered',
  async (_label, failure) => {
    // The wallet's own registry names the same app for both identities, so
    // both would be offered if every owner could be read.
    mockService.storage_ids = {
      VRSC: {
        'bob-storage': {
          userIdentityIDs: ['bob'],
          delegators: {bob: {identityID: 'notes', systemID}},
        },
        'alice-storage': {
          userIdentityIDs: ['alice'],
          delegators: {alice: {identityID: 'notes', systemID}},
        },
      },
    };
    const readable = await unavailableFor(view(binding('alice-storage')));
    expect([...readable]).toEqual([]);

    mockLoadCredentials.mockImplementation(async owner => {
      if (owner.identityID === 'bob') throw failure;
      return view();
    });
    const unavailable = await unavailableFor(view(binding('alice-storage')));

    expect(unavailable.has(`${systemID}:bob-storage`)).toBe(true);
    expect(unavailable.has(`${systemID}:alice-storage`)).toBe(false);
    // The set still only contains storage keys.
    expect(unavailable.size).toBe(1);

    // Selecting the unknown storage stays refused; the known one is allowed.
    expect(() =>
      assertAvailableAppStorage(
        [{storageID: 'bob-storage'}],
        systemID,
        unavailable,
      ),
    ).toThrow('reserved for another or unidentified app');
    expect(() =>
      assertAvailableAppStorage(
        [{storageID: 'alice-storage'}],
        systemID,
        unavailable,
      ),
    ).not.toThrow();
  },
);

test('storage shared with an unreadable co-owner is not offered even when the readable owner uses this app', async () => {
  mockService.storage_ids = {
    VRSC: {shared: {userIdentityIDs: ['alice', 'bob']}},
  };
  mockLoadCredentials.mockRejectedValue(controlError('Identity is not active'));

  const unavailable = await unavailableFor(view(binding('shared')));

  expect(unavailable.has(`${systemID}:shared`)).toBe(true);
});

test('storage an unreadable owner used in a saved request is not offered', async () => {
  mockJobs = {
    saved: {
      network: 'mainnet',
      delivered: true,
      appId: 'notes',
      appSystemId: systemID,
      systemId: systemID,
      selectedIdentity: bob,
      storageBindings: [
        {storageID: 'requested'},
        {storageID: 'remote', storageSystemID: 'other-chain'},
      ],
    },
    otherNetwork: {
      network: 'testnet',
      systemId: systemID,
      selectedIdentity: bob,
      storageBindings: [{storageID: 'elsewhere'}],
    },
  };
  mockService.authorizationJobs = {};
  mockLoadCredentials.mockRejectedValue(new Error('RPC unavailable'));

  const unavailable = await unavailableFor(view());

  expect([...unavailable].sort()).toEqual([
    `${systemID}:requested`,
    'other-chain:remote',
  ]);
});

test('a strict record conflict in another owner is skipped fail-closed, in the selected user it is still an error', async () => {
  mockService.storage_ids = {VRSC: {'bob-storage': {userIdentityIDs: ['bob']}}};
  mockLoadCredentials.mockResolvedValue({
    ...view(binding('bob-storage')),
    conflicting: true,
  });

  const unavailable = await unavailableFor(view());
  expect(unavailable.has(`${systemID}:bob-storage`)).toBe(true);

  await expect(
    unavailableFor({...view(binding('alice-storage')), conflicting: true}),
  ).rejects.toThrow('Conflicting');
});

test('the selected user identity failing to load is still an error for that user', async () => {
  mockLoadCredentials.mockRejectedValue(controlError('Identity is not active'));
  await expect(loadStorageOwnerView(alice, context)).rejects.toThrow(
    'Identity is not active',
  );
});

test('a profile change while reading another owner is never suppressed', async () => {
  mockLoadCredentials.mockRejectedValue(
    Object.assign(new Error('Profile changed'), {code: 'SESSION_CHANGED'}),
  );
  await expect(unavailableFor(view())).rejects.toThrow('Profile changed');
});

test('a saved chain key this build does not know is skipped instead of failing the review', async () => {
  mockService.linked_ids.RETIRED = {carol: 'Carol@'};
  mockService.storage_ids = {RETIRED: {old: {userIdentityIDs: ['carol']}}};

  const unavailable = await unavailableFor(view());

  expect([...unavailable]).toEqual([]);
  expect(mockLoadCredentials).toHaveBeenCalledTimes(1);
});

test('an owner whose records are only partly readable vouches for nothing', async () => {
  mockService.storage_ids = {
    VRSC: {
      'bob-storage': {
        userIdentityIDs: ['bob'],
        delegators: {bob: {identityID: 'notes', systemID}},
      },
    },
  };
  mockLoadCredentials.mockResolvedValue({
    ...view(binding('bob-storage')),
    unreadable: [{stage: 'decryption', reason: 'Authentication failed'}],
  });

  expect((await unavailableFor(view())).has(`${systemID}:bob-storage`)).toBe(true);
  await expect(loadStorageOwnerView(bob, context)).rejects.toThrow('could not be read');
});
