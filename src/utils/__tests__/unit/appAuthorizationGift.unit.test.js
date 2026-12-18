const mockState = {
  authentication: {
    activeAccount: {accountHash: 'alice', keys: {}},
    sessionEpoch: 1,
  },
  coins: {activeCoinsForUser: []},
};
let mockJob;
let mockExpired;
const mockContext = {sessionScope: {accountHash: 'alice', sessionEpoch: 1}};
const mockVerifyRequest = jest.fn();
const mockDiscover = jest.fn();
const mockDecode = jest.fn();
const mockPasswordRequired = jest.fn();
const mockIndependent = jest.fn();
const mockLoadIdentity = jest.fn();
const mockStorageUtxos = jest.fn();
const mockStorageMempool = jest.fn();
const mockStorageRawTx = jest.fn();
const mockLink = jest.fn();
const mockMarkStorage = jest.fn();
const mockServiceData = jest.fn();
const mockWalletKeys = jest.fn();
const mockUsableKeys = jest.fn();
const mockUpdatable = jest.fn();
const mockLoadCredentials = jest.fn();
const mockReadScope = jest.fn((context, operation) => operation(context));
let mockStoredServices;
const mockServiceWrite = jest.fn(async update => {
  mockStoredServices = update(mockStoredServices);
  return mockStoredServices;
});
const mockUpdateJob = jest.fn(async (_id, update) => {
  mockJob =
    typeof update === 'function' ? update(mockJob) : {...mockJob, ...update};
  return mockJob;
});

jest.mock('../../../store', () => ({getState: () => mockState}));
jest.mock('../../vrpc/vrpcInterface', () => ({
  initEndpoint: jest.fn(),
}));
jest.mock('../../auth/authBox', () => ({
  requestServiceStoredData: (...args) => mockServiceData(...args),
}));
jest.mock('../../../actions/actions/services/dispatchers/services', () => ({
  modifyServiceStoredDataForUser: (...args) => mockServiceWrite(...args),
}));
jest.mock('../../appAuthorization/jobs', () => ({
  AUTHORIZATION_STATUS: {
    GIFT_REVIEW: 'gift_review',
    READY: 'ready_for_authorization',
    COMPLETE: 'complete',
    EXPIRED: 'expired',
  },
  readAuthorizationJobs: (...args) =>
    jest.requireActual('../../appAuthorization/jobs').readAuthorizationJobs(...args),
  captureAuthorizationContext: options => options || mockContext,
  assertAuthorizationContext: jest.fn(),
  getAuthorizationJob: jest.fn(async () => mockJob),
  requestFromAuthorizationJob: () => ({isTestnet: () => false}),
  updateAuthorizationJob: (...args) => mockUpdateJob(...args),
  withAuthorizationJob: (_id, _context, operation) => operation(),
}));
jest.mock('verusid-ts-client', () => ({
  ...jest.requireActual('verusid-ts-client'),
  validateAppAuthorizationRequest: () => {
    if (mockExpired) throw new Error('Authorization expired');
    return {
      authorization: {
        gift: {},
        flags: new (require('bn.js'))(0),
      },
    };
  },
  loadIdentityRevision: (...args) => mockLoadIdentity(...args),
}));
jest.mock('../../spendableKey/spendableKey', () => ({
  discoverSpendableKeyClaims: (...args) => mockDiscover(...args),
  spendableKeyDetailsOrdinalToMnemonic: (...args) => mockDecode(...args),
  spendableKeyDetailsRequiresPassword: (...args) =>
    mockPasswordRequired(...args),
}));
jest.mock('../../spendableKey/durableBroadcast', () => ({
  BROADCAST_STATUS_SUBMITTED: 'submitted',
}));
jest.mock('../../deeplink/validator/appEncryptionAuthorization', () => ({
  assertSignedRequestAuthorization: (...args) => mockVerifyRequest(...args),
}));
jest.mock('../../appAuthorization/controls', () => ({
  assertIndependentIdentityControl: (...args) => mockIndependent(...args),
  assertUsableKeys: (...args) => mockUsableKeys(...args),
  authorizationSource: systemID => ({
    systemID,
    coin: {id: 'VRSC', testnet: false},
    rpc: {
      getAddressUtxos: params => mockStorageUtxos(systemID, params),
      getAddressMempool: params => mockStorageMempool(systemID, params),
      getRawTransaction: (...args) => mockStorageRawTx(...args),
    },
  }),
  authorizationRelatedSource: systemID => ({
    systemID, rpc: {getInfo: async () => ({result: {chainid: systemID}})},
  }),
  walletAuthorizationKeys: (...args) => mockWalletKeys(...args),
  withAuthorizationReadScope: (...args) => mockReadScope(...args),
}));
jest.mock('../../crypto/encryptCredentials', () => ({}));
jest.mock('../../crypto/encryptDataDescriptor', () => ({}));
jest.mock('../../deeplink/credentials/scopedCredentials', () => ({}));
jest.mock('../../appAuthorization/credentials', () => ({
  ...jest.requireActual('../../appAuthorization/credentials'),
  loadAuthorizationCredentials: (...args) => mockLoadCredentials(...args),
}));
jest.mock('../../appAuthorization/transactions', () => ({}));
jest.mock('../../api/channels/verusid/requests/updateIdentity', () => ({
  getUpdatableIdentity: (...args) => mockUpdatable(...args),
}));
jest.mock(
  '../../../actions/actions/services/dispatchers/verusid/verusid',
  () => ({
    linkVerusId: (...args) => mockLink(...args),
    markVerusIdAsStorage: (...args) => mockMarkStorage(...args),
    withLinkedVerusId: (current, ...args) => {
      mockLink(...args);
      return jest
        .requireActual(
          '../../../actions/actions/services/dispatchers/verusid/verusid',
        )
        .withLinkedVerusId(current, ...args);
    },
    withStorageVerusId: (current, ...args) => {
      mockMarkStorage(...args);
      return jest
        .requireActual(
          '../../../actions/actions/services/dispatchers/verusid/verusid',
        )
        .withStorageVerusId(current, ...args);
    },
  }),
);
jest.mock('../../identityManagement/unlinkAfterUpdate', () => ({
  refreshLinkedIdentityWallet: jest.fn(),
}));

const {
  ContentMultiMapRemove,
  R_ADDR_VERSION,
  toBase58Check,
} = require('verus-typescript-primitives');
const {loadAuthorizationGift} = require('../../appAuthorization/gift');
const {
  prepareAuthorizationPlan,
  reconcileAuthorizationGift,
  recordAuthorizationStorageIdentities,
  loadAuthorizationIdentitySelection,
} = require('../../appAuthorization/plan');
const userKeyID = '11'.repeat(20);
const appKeyID = '22'.repeat(20);
const otherKeyID = '33'.repeat(20);
const address = keyID =>
  toBase58Check(Buffer.from(keyID, 'hex'), R_ADDR_VERSION);
const userAddress = address(userKeyID);
const revision = (identityID, primaries = [userAddress], extra = {}) => ({
  systemID: 'system',
  txid: `tx-${identityID}`,
  vout: 0,
  blockheight: 10,
  status: 'active',
  fullyqualifiedname: `${identityID}@`,
  identity: {
    identityaddress: identityID,
    primaryaddresses: primaries,
    minimumsignatures: 1,
    revocationauthority: identityID,
    recoveryauthority: identityID,
    privateaddress: 'zs-wallet',
    ...extra,
  },
});
const giftPlan = () => ({
  hasClaims: true,
  scanUniverseComplete: true,
  systems: [
    {
      systemId: 'system',
      coinObj: {id: 'VRSC'},
      claimWif: 'SECRET-WIF',
      utxos: [{}],
      identities: [
        {
          identityAddress: 'gift',
          fullyQualifiedName: 'Gift@',
          result: revision('gift'),
        },
      ],
      currencies: [
        {currencyId: 'system', amount: '1', display: {name: 'VRSC'}},
      ],
    },
  ],
});

beforeEach(() => {
  jest.clearAllMocks();
  mockStorageUtxos.mockReset().mockResolvedValue({result: []});
  mockStorageMempool.mockReset().mockResolvedValue({result: []});
  mockStorageRawTx.mockReset();
  mockStoredServices = {};
  mockExpired = false;
  mockJob = {
    id: 'job',
    appId: 'example-app',
    systemId: 'system',
    delegateId: 'delegate',
    hasGift: true,
  };
  mockState.authentication.activeAccount.keys = {
    VRSC: {
      vrpc: {addresses: [userAddress]},
      dlight_private: {addresses: ['zs-wallet']},
    },
  };
  mockVerifyRequest.mockResolvedValue(undefined);
  mockDecode.mockReturnValue('SECRET-MNEMONIC');
  mockPasswordRequired.mockReturnValue(false);
  mockDiscover.mockResolvedValue(giftPlan());
  mockIndependent.mockImplementation(async user => revision(user.identityID));
  mockLoadIdentity.mockImplementation(async (_source, user) =>
    user.identityID === 'delegate'
      ? revision('delegate', [address(appKeyID)])
      : revision(user.identityID),
  );
  mockWalletKeys.mockReturnValue([{keyID: userKeyID, address: userAddress}]);
  mockServiceData.mockReset().mockResolvedValue({});
  mockLoadCredentials.mockReset().mockImplementation(async user => ({
    identity: revision(user.identityID),
    grants: [],
    storageBindings: [],
  }));
});

test('verifies the signed envelope before opening gift material', async () => {
  mockVerifyRequest.mockRejectedValueOnce(new Error('Invalid signature'));
  await expect(loadAuthorizationGift('job')).rejects.toThrow(
    'Invalid signature',
  );
  expect(mockDecode).not.toHaveBeenCalled();
  expect(mockDiscover).not.toHaveBeenCalled();
});

test('requests an encrypted gift password without persisting password or decoding', async () => {
  mockPasswordRequired.mockReturnValue(true);
  expect(await loadAuthorizationGift('job')).toMatchObject({
    requiresPassword: true,
  });
  expect(mockDecode).not.toHaveBeenCalled();
  expect(mockUpdateJob).not.toHaveBeenCalled();
});

test('keeps donor material in encrypted jobs and only returns an allowlisted review', async () => {
  const review = await loadAuthorizationGift('job');
  expect(JSON.stringify(review)).not.toContain('SECRET');
  expect(mockJob.giftDiscovery.systems[0].claimWif).toBe('SECRET-WIF');
  expect(review.identities[0]).toMatchObject({
    identityAddress: 'gift',
    systemId: 'system',
  });
  expect(mockDiscover).toHaveBeenCalledWith(
    expect.objectContaining({includeKnownSystems: true}),
  );
});

test('rejects an unlisted gift identity on another signing system', async () => {
  const plan = giftPlan();
  plan.systems.push({...plan.systems[0], systemId: 'another-system'});
  mockDiscover.mockResolvedValue(plan);
  await expect(loadAuthorizationGift('job')).rejects.toThrow(
    'Every gifted identity',
  );
  expect(mockUpdateJob).not.toHaveBeenCalled();
});

test('preserves cancellation while gift discovery is running', async () => {
  mockDiscover.mockImplementationOnce(async () => {
    mockJob = {...mockJob, cancelled: true};
    return giftPlan();
  });
  await expect(loadAuthorizationGift('job')).rejects.toThrow('reached its outcome');
  expect(mockJob.cancelled).toBe(true);
  expect(mockJob.giftDiscovery).toBeUndefined();
});

test('does not claim when discovery is incomplete', async () => {
  mockDiscover.mockResolvedValue({...giftPlan(), scanUniverseComplete: false});
  await expect(loadAuthorizationGift('job')).rejects.toThrow('complete gift');
});

const authorizationFixture = () => {
  const {
    Identity,
    nameAndParentAddrToIAddr,
  } = require('verus-typescript-primitives');
  const systemID = nameAndParentAddrToIAddr('VRSC');
  const ids = ['atomic-user', 'atomic-storage', 'atomic-authority'].map(name =>
    nameAndParentAddrToIAddr(name, systemID),
  );
  const privateaddress =
    'zs1wczplx4kegw32h8g0f7xwl57p5tvnprwdmnzmdnsw50chcl26f7tws92wk2ap03ykaq6jyyztfa';
  const original = new Map(
    ids.map((identityID, index) => [
      identityID,
      {
        ...revision(identityID, [address(otherKeyID)]),
        systemID,
        identity: Identity.fromJson({
          version: 3,
          flags: 0,
          name: ['atomic-user', 'atomic-storage', 'atomic-authority'][index],
          parent: systemID,
          systemid: systemID,
          minimumsignatures: 1,
          primaryaddresses: [address(otherKeyID)],
          recoveryauthority: ids[2],
          revocationauthority: ids[2],
          privateaddress,
          contentmap: {},
          contentmultimap: {},
          timelock: 0,
        }).toJson(),
      },
    ]),
  );
  mockJob.systemId = systemID;
  mockJob.giftDiscovery = {
    hasClaims: true,
    scanUniverseComplete: true,
    systems: [
      {
        systemId: systemID,
        coinObj: {id: 'VRSC'},
        claimAddress: address(otherKeyID),
        claimWif: 'SECRET-WIF',
        utxos: [{txid: 'funding', outputIndex: 0, satoshis: 200000000}],
        currencies: [{currencyId: systemID, amount: '2'}],
        identities: ids.map(identityAddress => ({
          identityAddress,
          result: original.get(identityAddress),
          utxos: [],
        })),
      },
    ],
  };
  mockState.authentication.activeAccount.keys.VRSC.dlight_private.addresses = [
    privateaddress,
  ];
  mockLoadIdentity.mockImplementation(async (_source, user) =>
    original.get(user.identityID),
  );
  mockIndependent.mockImplementation(async user =>
    original.get(user.identityID),
  );
  mockUpdatable.mockImplementation(async (_system, current) => ({
    identity: Identity.fromJson(current.identity),
  }));
  const selectedIdentity = {identityID: ids[0], systemID};
  mockJob.selectedIdentity = selectedIdentity;
  const selection = {
    selectedIdentity,
    storageBindings: [
      {storageID: ids[1], revocationID: ids[0], recoveryID: ids[0]},
    ],
  };
  const delegate = revision('delegate', [address(appKeyID)]);
  mockJob.approvedDelegate = delegate;
  return {ids, original, selection, delegate, privateaddress};
};

test('a known storage identity cannot become U', async () => {
  const f = authorizationFixture();
  const registry = {
    storage_ids: {VRSC: {[f.ids[0]]: {name: 'storage@', userIdentityIDs: []}}},
  };
  mockServiceData.mockResolvedValue(registry);
  await expect(
    prepareAuthorizationPlan(mockJob, f.selection, f.delegate, mockContext),
  ).rejects.toThrow('managed as app storage');
  expect(mockIndependent).not.toHaveBeenCalled();
  expect(mockUpdatable).not.toHaveBeenCalled();

  // A document the caller has just decrypted is used without another read.
  mockServiceData.mockClear();
  await expect(
    prepareAuthorizationPlan(
      mockJob,
      {...f.selection, serviceData: registry},
      f.delegate,
      mockContext,
    ),
  ).rejects.toThrow('managed as app storage');
  expect(mockServiceData).not.toHaveBeenCalled();
});

test('reads only the public recovery authority when the user selects sign-in without storage', async () => {
  const f = authorizationFixture();
  const {selectedIdentity} = f.selection;

  await expect(loadAuthorizationIdentitySelection(selectedIdentity, mockJob.appId, mockContext, {
    withStorage: false,
  })).resolves.toEqual({bindings: [], recoveryID: f.ids[2]});
  expect(mockLoadCredentials).not.toHaveBeenCalled();
  expect(mockServiceData).not.toHaveBeenCalled();
});

test('requires the sign-in recovery authority that was shown during selection', async () => {
  const f = authorizationFixture();
  const selection = {...f.selection, reviewedRecoveryID: f.ids[2]};

  // The chosen gifted identity will instead recover itself after the claim.
  await expect(prepareAuthorizationPlan(mockJob, selection, f.delegate, mockContext))
    .rejects.toThrow('recovery authority changed');
});

test('gift preparation requires independent local private addresses and every external recovery authority', async () => {
  const f = authorizationFixture();
  delete mockState.authentication.activeAccount.keys.VRSC.dlight_private;
  await expect(
    prepareAuthorizationPlan(mockJob, f.selection, f.delegate, mockContext),
  ).rejects.toThrow('private wallet');
  mockState.authentication.activeAccount.keys.VRSC.dlight_private = {
    addresses: [f.privateaddress],
  };
  const current = f.original.get(f.ids[0]);
  current.identity.recoveryauthority = 'external-donor-authority';
  mockIndependent.mockRejectedValue(
    new Error('External recovery is not controlled'),
  );
  await expect(
    prepareAuthorizationPlan(mockJob, f.selection, f.delegate, mockContext),
  ).rejects.toThrow('External recovery is not controlled');
  expect(mockLink).not.toHaveBeenCalled();
});

test('storage cannot serve as another shared identity’s independent recovery authority', async () => {
  const f = authorizationFixture();
  const storageBindings = [
    {storageID: f.ids[1], revocationID: f.ids[2], recoveryID: f.ids[0]},
    {storageID: f.ids[2], revocationID: f.ids[0], recoveryID: f.ids[0]},
  ];
  await expect(
    prepareAuthorizationPlan(
      mockJob,
      {...f.selection, storageBindings},
      f.delegate,
      mockContext,
    ),
  ).rejects.toThrow('cannot be an independent authority');
});

test('authorization plan transfers every gift and writes final U/S authority definitions without intermediate claims', async () => {
  const f = authorizationFixture();
  const plan = await prepareAuthorizationPlan(
    mockJob,
    f.selection,
    f.delegate,
    mockContext,
  );
  expect(plan.updates).toHaveLength(3);
  expect(plan.giftIdentityIDs).toEqual(f.ids);
  expect(plan.fundingUtxos).toHaveLength(1);
  expect(JSON.stringify(plan)).not.toContain('SECRET-WIF');
  const {
    buildModifiedIdentity,
  } = require('../../identityManagement/identityDefinition');
  const {Identity} = require('verus-typescript-primitives');
  // Exercise actual identity serialization, not just the plan's display fields.
  const decoded = plan.updates.map(update => {
    const identity = buildModifiedIdentity(
      Identity.fromJson(f.original.get(update.identityID).identity),
      update.changes,
    );
    const copy = new Identity();
    expect(copy.fromBuffer(identity.toBuffer())).toBe(
      identity.toBuffer().length,
    );
    return copy.toJson();
  });
  expect(
    decoded.find(identity => identity.identityaddress === f.ids[0]),
  ).toMatchObject({
    primaryaddresses: [userAddress],
    minimumsignatures: 1,
    revocationauthority: f.ids[0],
    recoveryauthority: f.ids[0],
    privateaddress: f.privateaddress,
  });
  expect(
    decoded.find(identity => identity.identityaddress === f.ids[1]),
  ).toMatchObject({
    primaryaddresses: [userAddress, address(appKeyID)],
    minimumsignatures: 1,
    revocationauthority: f.ids[0],
    recoveryauthority: f.ids[0],
  });
  expect(plan.storageBindings[0]).toMatchObject({
    appKeyIDs: [appKeyID],
    reused: false,
  });
});

test('authorization native funding can sweep several donor outputs without preparing fee splits', async () => {
  const f = authorizationFixture();
  mockJob.giftDiscovery.systems[0].utxos.push({
    txid: 'other-funding',
    outputIndex: 1,
    satoshis: 100000,
  });
  const plan = await prepareAuthorizationPlan(
    mockJob,
    f.selection,
    f.delegate,
    mockContext,
  );
  expect(plan.fundingUtxos).toHaveLength(2);
  expect(plan.giftFunding.existingRemovals).toEqual([]);
  expect(mockLoadCredentials).not.toHaveBeenCalled();
});

test('rejects a donor address belonging to another key in the active profile', async () => {
  const f = authorizationFixture();
  mockWalletKeys.mockReturnValue([
    {keyID: userKeyID, address: userAddress},
    {keyID: otherKeyID, address: address(otherKeyID)},
  ]);

  await expect(prepareAuthorizationPlan(mockJob, f.selection, f.delegate, mockContext))
    .rejects.toThrow('unknown to the donor');
});

test.each([false, true])(
  'reserves for existing storage and instance approvals at the reviewed U revision (changed: %s)',
  async changed => {
    const {
      AuthorizationCredential,
      AuthorizationStorageBindingCredential,
      deriveAppAuthorizationStorageManifest,
    } = require('verus-typescript-primitives');
    const f = authorizationFixture();
    mockJob.appId = 'current-app';
    mockJob.giftDiscovery.systems[0].identities = [];
    for (const [identityID, current] of f.original) {
      f.original.set(identityID, {
        ...current,
        identity: {
          ...current.identity,
          primaryaddresses: [userAddress],
          revocationauthority: f.ids[0],
          recoveryauthority: f.ids[0],
        },
      });
    }
    const current = f.original.get(f.ids[0]);
    const entry = (name, record, appID, delegateID) => ({
      record,
      identities: appID ? {appID, delegateID} : undefined,
      source: {outerKey: f.ids[2], storedValue: Buffer.from(name)},
    });
    const binding = entry('binding', new AuthorizationStorageBindingCredential({
      version: AuthorizationStorageBindingCredential.VERSION_CURRENT,
      grantID: '11'.repeat(32),
      relationshipIndex: 0,
      storageID: f.ids[1],
    }));
    const otherBinding = entry('other-binding', new AuthorizationStorageBindingCredential({
      version: AuthorizationStorageBindingCredential.VERSION_CURRENT,
      grantID: '33'.repeat(32),
      relationshipIndex: 0,
      storageID: f.ids[2],
    }));
    const grant = (grantID, bindings = []) => new AuthorizationCredential({
      version: AuthorizationCredential.VERSION_CURRENT,
      flags: bindings.length
        ? AuthorizationCredential.FLAG_CONTAINS_STORAGE_BINDINGS
        : AuthorizationCredential.FLAGS_NONE,
      grantID,
      delegateRevision: {txid: '44'.repeat(32), vout: 0},
      delegatorRevision: {txid: '55'.repeat(32), vout: 0},
      ...(bindings.length ? {
        storageManifestHash: deriveAppAuthorizationStorageManifest(bindings, mockJob.systemId),
      } : {}),
    });
    const oldGrant = entry('old-grant', grant(binding.record.data.grantID, [binding.record]),
      mockJob.appId, 'another-instance');
    const sameInstance = entry('same-instance', grant('22'.repeat(32)),
      mockJob.appId, mockJob.delegateId);
    const unrelated = entry('unrelated', grant(otherBinding.record.data.grantID, [otherBinding.record]),
      'unrelated-app', 'other-instance');
    mockLoadCredentials.mockResolvedValue({
      identity: changed ? {...current, txid: 'changed'} : current,
      rootSystemID: mockJob.systemId,
      // Duplicate effective copies must be charged only once.
      grants: [oldGrant, oldGrant, sameInstance, unrelated],
      storageBindings: [binding, otherBinding],
    });

    const preparation = prepareAuthorizationPlan(
      mockJob,
      f.selection,
      f.delegate,
      mockContext,
    );
    if (changed) {
      await expect(preparation).rejects.toThrow('user identity changed');
      return;
    }
    const plan = await preparation;
    expect(mockLoadCredentials).toHaveBeenCalledWith(
      f.selection.selectedIdentity,
      mockContext,
    );
    expect(plan.giftFunding.existingRemovals).toEqual(
      [oldGrant, sameInstance, binding].map(({source}) =>
        ContentMultiMapRemove.removeStoredValue(
          source.outerKey,
          source.storedValue,
        ).toJson(),
      ),
    );
  },
);

test('an existing shared S with the correct app keys needs only the U grant update', async () => {
  const f = authorizationFixture();
  mockJob.hasGift = false;
  for (const [identityID, current] of f.original) {
    f.original.set(identityID, {
      ...current,
      identity: {
        ...current.identity,
        primaryaddresses:
          identityID === f.ids[1]
            ? [userAddress, address(appKeyID)]
            : [userAddress],
        revocationauthority: f.ids[0],
        recoveryauthority: f.ids[0],
      },
    });
  }
  const plan = await prepareAuthorizationPlan(
    mockJob,
    f.selection,
    f.delegate,
    mockContext,
  );
  expect(plan.updates.map(update => update.identityID)).toEqual([f.ids[0]]);
  expect(plan.storageBindings[0]).toMatchObject({
    storageID: f.ids[1],
    reused: true,
  });
  expect(plan.fundingUtxos).toBeUndefined();
  expect(plan.giftIdentityIDs).toEqual([]);
});

test('a gift left unclaimed is planned like a request without one, discovered or not', async () => {
  const f = authorizationFixture();
  // The wallet already owns everything this selection names.
  for (const [identityID, current] of f.original) {
    f.original.set(identityID, {
      ...current,
      identity: {
        ...current.identity,
        primaryaddresses:
          identityID === f.ids[1]
            ? [userAddress, address(appKeyID)]
            : [userAddress],
        revocationauthority: f.ids[0],
        recoveryauthority: f.ids[0],
      },
    });
  }
  const plan = () =>
    prepareAuthorizationPlan(mockJob, f.selection, f.delegate, mockContext);

  mockJob.ignoreGift = true;
  const ignored = await plan();
  // No takeover of the discovered identities, and no donor funding.
  expect(ignored.updates.map(update => update.identityID)).toEqual([f.ids[0]]);
  expect(ignored.giftIdentityIDs).toEqual([]);
  expect(ignored.fundingUtxos).toBeUndefined();
  expect(ignored.giftFunding).toBeUndefined();
  expect(JSON.stringify(ignored)).not.toContain('SECRET-WIF');

  // The gift never needs unlocking to be left alone.
  delete mockJob.giftDiscovery;
  await expect(plan()).resolves.toMatchObject({giftIdentityIDs: []});
  delete mockJob.ignoreGift;
  await expect(plan()).rejects.toThrow('Discover the complete gift');
});

test('gift reconciliation has nothing to verify for a gift left unclaimed', async () => {
  authorizationFixture();
  mockJob.ignoreGift = true;
  mockLoadIdentity.mockClear();
  mockIndependent.mockClear();

  await expect(
    reconcileAuthorizationGift(mockJob, mockContext, [appKeyID]),
  ).resolves.toEqual({confirmed: [], linked: []});
  expect(mockLoadIdentity).not.toHaveBeenCalled();
  expect(mockIndependent).not.toHaveBeenCalled();
});

test('enforces a saved app storage selection in the transaction planner and uses current authority defaults', async () => {
  const f = authorizationFixture();
  const {
    AuthorizationCredential,
    AuthorizationStorageBindingCredential,
    deriveAppAuthorizationStorageManifest,
  } = require('verus-typescript-primitives');
  mockJob.hasGift = false;
  mockJob.appId = f.ids[2];
  for (const [identityID, current] of f.original) {
    f.original.set(identityID, {
      ...current,
      identity: {
        ...current.identity,
        primaryaddresses: [userAddress],
        revocationauthority: f.ids[0],
        recoveryauthority: f.ids[0],
      },
    });
  }
  const grantID = '12'.repeat(32);
  const binding = new AuthorizationStorageBindingCredential({
    version: AuthorizationStorageBindingCredential.VERSION_CURRENT,
    grantID,
    relationshipIndex: 0,
    storageSystemID: mockJob.systemId,
    storageID: f.ids[1],
  });
  const delegateRevision = {txid: '34'.repeat(32), vout: 0};
  const delegatorRevision = {txid: '56'.repeat(32), vout: 1};
  const grant = new AuthorizationCredential({
    version: AuthorizationCredential.VERSION_CURRENT,
    flags: AuthorizationCredential.FLAG_CONTAINS_STORAGE_BINDINGS,
    grantID,
    delegateSystemID: mockJob.systemId,
    delegateRevision,
    delegatorRevision,
    storageManifestHash: deriveAppAuthorizationStorageManifest([binding]),
  });
  const {nameAndParentAddrToIAddr} = require('verus-typescript-primitives');
  const delegateID = nameAndParentAddrToIAddr('prior-instance', mockJob.systemId);
  const prior = {
    ...f.original.get(f.ids[2]),
    ...delegateRevision,
    identity: {
      ...f.original.get(f.ids[2]).identity,
      identityaddress: delegateID,
      primaryaddresses: [address(otherKeyID)],
    },
  };
  const delegator = {...f.original.get(f.ids[2]), ...delegatorRevision};
  f.original.set(delegateID, prior);
  f.original.set(f.ids[2], delegator);
  f.original.get(f.ids[1]).identity.primaryaddresses.push(address(otherKeyID));
  mockLoadCredentials.mockResolvedValue({
    identity: f.original.get(f.ids[0]),
    grants: [
      {record: grant, identities: {appID: mockJob.appId, delegateID, delegate: prior, delegator}},
    ],
    storageBindings: [{record: binding}],
  });

  await expect(
    loadAuthorizationIdentitySelection(
      f.selection.selectedIdentity,
      mockJob.appId,
      mockContext,
    ),
  ).resolves.toEqual({recoveryID: f.ids[0], unavailable: new Set(), bindings: [
    {
      storageIdentity: f.ids[1],
      revocationIdentity: f.ids[0],
      recoveryIdentity: f.ids[0],
      // A prior instance of this app already holds a signing key here.
      alreadyShared: true,
    },
  ]});
  const changed = {
    ...f.selection,
    storageBindings: [{...f.selection.storageBindings[0], storageID: f.ids[2]}],
  };
  await expect(
    prepareAuthorizationPlan(mockJob, changed, f.delegate, mockContext),
  ).rejects.toThrow('Keep the existing storage selection');

  mockLoadCredentials.mockClear();
  const plan = await prepareAuthorizationPlan(
    mockJob,
    f.selection,
    f.delegate,
    mockContext,
  );
  expect(plan.storageBindings.map(item => item.storageID)).toEqual([f.ids[1]]);
  expect(mockLoadCredentials).toHaveBeenCalledTimes(1);

  // A same-app grant covers this key only while its instance still holds it.
  f.original.set(delegateID, {
    ...prior, identity: {...prior.identity, primaryaddresses: [address(appKeyID)]},
  });
  await expect(
    prepareAuthorizationPlan(mockJob, f.selection, f.delegate, mockContext),
  ).rejects.toThrow('unrecognized signing key');
});

// U already has a grant for `appID` whose manifest names S, and the prior
// instance's signing key (otherKeyID) is one of S's primary keys.
const existingAppStorageFixture = (otherAppID, {appKeyOnStorage = true} = {}) => {
  const f = authorizationFixture();
  // By default the existing grant belongs to the requesting app itself.
  const appID = otherAppID || f.ids[2];
  const {
    AuthorizationCredential,
    AuthorizationStorageBindingCredential,
    deriveAppAuthorizationStorageManifest,
    nameAndParentAddrToIAddr,
  } = require('verus-typescript-primitives');
  mockJob.hasGift = false;
  mockJob.appId = f.ids[2];
  for (const [identityID, current] of f.original) {
    f.original.set(identityID, {
      ...current,
      identity: {
        ...current.identity,
        primaryaddresses: [userAddress],
        revocationauthority: f.ids[0],
        recoveryauthority: f.ids[0],
      },
    });
  }
  const grantID = '12'.repeat(32);
  const binding = new AuthorizationStorageBindingCredential({
    version: AuthorizationStorageBindingCredential.VERSION_CURRENT,
    grantID,
    relationshipIndex: 0,
    storageSystemID: mockJob.systemId,
    storageID: f.ids[1],
  });
  const delegateRevision = {txid: '34'.repeat(32), vout: 0};
  const delegatorRevision = {txid: '56'.repeat(32), vout: 1};
  const grant = new AuthorizationCredential({
    version: AuthorizationCredential.VERSION_CURRENT,
    flags: AuthorizationCredential.FLAG_CONTAINS_STORAGE_BINDINGS,
    grantID,
    delegateSystemID: mockJob.systemId,
    delegateRevision,
    delegatorRevision,
    storageManifestHash: deriveAppAuthorizationStorageManifest([binding]),
  });
  const delegateID = nameAndParentAddrToIAddr('prior-instance', mockJob.systemId);
  const prior = {
    ...f.original.get(f.ids[2]),
    ...delegateRevision,
    identity: {
      ...f.original.get(f.ids[2]).identity,
      identityaddress: delegateID,
      primaryaddresses: [address(otherKeyID)],
    },
  };
  const delegator = {...f.original.get(f.ids[2]), ...delegatorRevision};
  f.original.set(delegateID, prior);
  f.original.set(f.ids[2], delegator);
  if (appKeyOnStorage) {
    f.original.get(f.ids[1]).identity.primaryaddresses.push(address(otherKeyID));
  }
  mockLoadCredentials.mockResolvedValue({
    identity: f.original.get(f.ids[0]),
    grants: [
      {record: grant, identities: {appID, delegateID, delegate: prior, delegator}},
    ],
    storageBindings: [{record: binding}],
  });
  return f;
};

// Give the storage identity a balance the address index and raw output agree on.
const fundStorage = f => {
  const {Transaction, networks} = require('@bitgo/utxo-lib');
  const {VerusIdInterface} = require('verusid-ts-client');
  const {
    DEST_ID, TransferDestination, fromBase58Check,
  } = require('verus-typescript-primitives');
  const raw = VerusIdInterface.createUnfundedCurrencyTransferTransaction(mockJob.systemId, [{
    address: new TransferDestination({type: DEST_ID, destinationBytes: fromBase58Check(f.ids[1]).hash}),
    currencies: {[f.ids[0]]: '1'},
  }], 120);
  const tx = Transaction.fromHex(raw, networks.verus);
  mockStorageUtxos.mockResolvedValue({
    result: [{txid: tx.getId(), outputIndex: 0, height: 10, satoshis: 0, currencyvalues: {}}],
  });
  mockStorageRawTx.mockResolvedValue({result: raw});
};

test('a second instance of the same app reuses its funded storage', async () => {
  const f = existingAppStorageFixture(undefined);
  fundStorage(f);

  const selection = await loadAuthorizationIdentitySelection(
    f.selection.selectedIdentity, mockJob.appId, mockContext,
  );
  expect(selection.bindings).toEqual([
    expect.objectContaining({storageIdentity: f.ids[1], alreadyShared: true}),
  ]);

  const plan = await prepareAuthorizationPlan(mockJob, f.selection, f.delegate, mockContext);
  expect(plan.storageBindings.map(item => item.storageID)).toEqual([f.ids[1]]);
  // The new instance's key is still added to the existing storage.
  expect(plan.updates.find(update => update.identityID === f.ids[1]).changes.primaryaddresses)
    .toEqual(expect.arrayContaining([address(appKeyID), address(otherKeyID), userAddress]));
  // Its balance was never a condition, so it was not even read.
  expect(mockStorageUtxos).not.toHaveBeenCalled();
});

test('newly selected storage with funds is rejected at plan time', async () => {
  const f = authorizationFixture();
  mockJob.hasGift = false;
  for (const current of f.original.values()) {
    current.identity.primaryaddresses = [userAddress];
    current.identity.revocationauthority = f.ids[0];
    current.identity.recoveryauthority = f.ids[0];
  }
  const prepare = () => prepareAuthorizationPlan(mockJob, f.selection, f.delegate, mockContext);

  // Empty at review: the plan is accepted.
  await expect(prepare()).resolves.toBeDefined();

  fundStorage(f);
  await expect(prepare()).rejects.toThrow('empty storage');
});

test('funded storage of a different app, or without the app’s key, gets no balance exemption', async () => {
  // The user's grant and storage record belong to another app.
  let f = existingAppStorageFixture('some-other-app');
  fundStorage(f);
  const selection = await loadAuthorizationIdentitySelection(
    f.selection.selectedIdentity, mockJob.appId, mockContext,
  );
  expect(selection.bindings).toEqual([]);
  expect(selection.unavailable.has(`${mockJob.systemId}:${f.ids[1]}`)).toBe(true);
  await expect(
    prepareAuthorizationPlan(mockJob, f.selection, f.delegate, mockContext),
  ).rejects.toThrow(/reserved for another|empty storage/);

  // Same app and user, but the app no longer holds a signing key on S: its
  // funds would be newly exposed, so the ordinary rule applies.
  f = existingAppStorageFixture(undefined, {appKeyOnStorage: false});
  fundStorage(f);
  const reclaimed = await loadAuthorizationIdentitySelection(
    f.selection.selectedIdentity, mockJob.appId, mockContext,
  );
  expect(reclaimed.bindings[0].alreadyShared).toBeUndefined();
  await expect(
    prepareAuthorizationPlan(mockJob, f.selection, f.delegate, mockContext),
  ).rejects.toThrow('empty storage');
});

test('a different delegator cannot claim a second linked user’s portable storage, including during gift signup', async () => {
  const {
    AuthorizationCredential,
    AuthorizationStorageBindingCredential,
    deriveAppAuthorizationStorageManifest,
  } = require('verus-typescript-primitives');
  const f = authorizationFixture();
  const [user, storageID, otherUser] = f.ids;
  const systemID = mockJob.systemId;
  const grantID = 'ad'.repeat(32);
  const binding = new AuthorizationStorageBindingCredential({
    version: AuthorizationStorageBindingCredential.VERSION_CURRENT,
    grantID, relationshipIndex: 0, storageID,
  });
  const reference = {txid: '48'.repeat(32), vout: 0};
  const grant = new AuthorizationCredential({
    version: AuthorizationCredential.VERSION_CURRENT,
    flags: AuthorizationCredential.FLAG_CONTAINS_STORAGE_BINDINGS,
    grantID, delegateRevision: reference, delegatorRevision: reference,
    storageManifestHash: deriveAppAuthorizationStorageManifest([binding], systemID),
  });
  let appID = 'original-app';
  let retained = true;
  const ownerView = identityID => ({
    identity: f.original.get(identityID), rootSystemID: systemID,
    grants: identityID === otherUser && retained
      ? [{record: grant, identities: {appID, delegateID: 'first-instance'}}] : [],
    storageBindings: identityID === otherUser ? [{record: binding}] : [],
  });
  mockLoadCredentials.mockImplementation(async ({identityID}) => ownerView(identityID));
  mockServiceData.mockResolvedValue({linked_ids: {VRSC: {[user]: 'user', [otherUser]: 'other'}}});
  mockJob.appId = 'new-app';

  const selection = () => loadAuthorizationIdentitySelection(f.selection.selectedIdentity, mockJob.appId, mockContext, {appSystemID: systemID, giftedUser: true});
  await expect(selection()).resolves.toEqual({
    recoveryID: user, bindings: [], unavailable: new Set([`${systemID}:${storageID}`]),
  });
  expect(mockLoadCredentials).not.toHaveBeenCalledWith(f.selection.selectedIdentity, expect.anything());
  await expect(prepareAuthorizationPlan(mockJob, f.selection, f.delegate, mockContext))
    .rejects.toThrow('reserved for another or unidentified app');

  appID = mockJob.appId;
  const prepare = () => prepareAuthorizationPlan(mockJob, f.selection, f.delegate, mockContext);
  await expect(prepare()).resolves.toBeDefined();
  // The same i-address on a different delegator system represents a different app.
  mockJob.appSystemId = otherUser;
  await expect(prepare()).rejects.toThrow('reserved for another');
  mockJob.appSystemId = systemID;
  await expect(prepare()).resolves.toBeDefined();

  // Removing the grant can leave S writable. Retained orphan records whose
  // delegator cannot be established are still unavailable.
  retained = false;
  await expect(prepare()).rejects.toThrow('reserved for another');
});

test('a confirmed partial storage handoff remains exclusive until the wallet reclaims it', async () => {
  const f = authorizationFixture();
  const storageSystemID = mockJob.systemId;
  const [userID, storageID, userSystemID] = f.ids;
  const id = '51'.repeat(32);
  const partial = {
    id, accountHash: 'alice', requestHex: '00', expiryTime: 1, grantID: '52'.repeat(32),
    appId: 'original-app', appSystemId: storageSystemID,
    systemId: userSystemID, selectedIdentity: {identityID: userID, systemID: userSystemID},
    cancelled: true, storageBindings: [{storageID, storageSystemID}],
    receipts: [{txid: 'storage-update', systemId: storageSystemID, expiryHeight: 9}],
  };
  const registry = {VRSC: {[storageID]: {name: 'shared-storage', userIdentityIDs: [`${userSystemID}:${userID}`]}}};
  const journal = {version: 1, accountHash: 'alice', jobs: {[id]: partial}};
  const unavailableFor = async appID => (await loadAuthorizationIdentitySelection(
    f.selection.selectedIdentity, appID, mockContext, {appSystemID: storageSystemID, giftedUser: true},
  )).unavailable;
  mockServiceData.mockResolvedValue({storage_ids: registry, authorizationJobs: journal});
  await expect(unavailableFor('original-app')).resolves.toEqual(new Set());
  await expect(unavailableFor('other-app')).resolves.toEqual(new Set([`${storageSystemID}:${storageID}`]));
  mockServiceData.mockResolvedValue({storage_ids: registry});
  await expect(unavailableFor('original-app')).resolves.toEqual(new Set([`${storageSystemID}:${storageID}`]));
  mockServiceData.mockResolvedValue({authorizationJobs: journal});
  await expect(unavailableFor('other-app')).resolves.toEqual(new Set());
  // The same owner can later acquire S for a different app. The latest
  // classification prevents a reclaimed partial job from reserving S again.
  registry.VRSC[storageID].delegators = {
    [`${userSystemID}:${userID}`]: {identityID: 'other-app', systemID: storageSystemID},
  };
  mockServiceData.mockResolvedValue({storage_ids: registry, authorizationJobs: journal});
  await expect(unavailableFor('other-app')).resolves.toEqual(new Set());
  await expect(unavailableFor('original-app')).resolves.toEqual(new Set([`${storageSystemID}:${storageID}`]));
});

test('adding an app preserves wallet keys and rejects an unrecognized storage signer', async () => {
  const f = authorizationFixture();
  mockJob.hasGift = false;
  for (const [identityID, current] of f.original) {
    f.original.set(identityID, {
      ...current,
      identity: {
        ...current.identity,
        primaryaddresses:
          identityID === f.ids[1]
            ? [userAddress, address(otherKeyID)]
            : [userAddress],
        revocationauthority: f.ids[0],
        recoveryauthority: f.ids[0],
      },
    });
  }
  await expect(
    prepareAuthorizationPlan(mockJob, f.selection, f.delegate, mockContext),
  ).rejects.toThrow('unrecognized signing key');

  // The second wallet record must have a matching usable private key.
  mockIndependent.mockClear();
  mockWalletKeys.mockReturnValue([
    {keyID: userKeyID, address: userAddress},
    {keyID: otherKeyID, address: address(otherKeyID)},
  ]);
  mockUsableKeys.mockRejectedValueOnce(new Error('Wallet key unavailable'));
  await expect(
    prepareAuthorizationPlan(mockJob, f.selection, f.delegate, mockContext),
  ).rejects.toThrow('Wallet key unavailable');
  mockIndependent.mockClear();
  const plan = await prepareAuthorizationPlan(
    mockJob,
    f.selection,
    f.delegate,
    mockContext,
  );
  expect(
    plan.updates.find(update => update.identityID === f.ids[1]).changes
      .primaryaddresses,
  ).toEqual([userAddress, address(otherKeyID), address(appKeyID)]);
  expect(
    mockIndependent.mock.calls
      .filter(([user]) => user.identityID === f.ids[0])
      .map(([, context]) => context.requireAuthorityControl),
  ).toEqual([false, true]);

  mockWalletKeys.mockReturnValue([{keyID: userKeyID, address: userAddress}]);
  await expect(
    prepareAuthorizationPlan(mockJob, f.selection, f.delegate, mockContext),
  ).rejects.toThrow('unrecognized signing key');

  mockWalletKeys.mockReturnValue([
    {keyID: userKeyID, address: userAddress},
    {keyID: otherKeyID, address: address(otherKeyID)},
  ]);
  mockIndependent.mockImplementation(async (user, context) => {
    if (user.identityID === f.ids[0] && context.requireAuthorityControl) {
      throw new Error('U recovery depends on an external authority');
    }
    return f.original.get(user.identityID);
  });
  await expect(
    prepareAuthorizationPlan(mockJob, f.selection, f.delegate, mockContext),
  ).rejects.toThrow('U recovery depends on an external authority');
});

test('a gift containing only U still sweeps donor funding in its single update', async () => {
  const f = authorizationFixture();
  const current = f.original.get(f.ids[0]);
  f.original.set(f.ids[0], {
    ...current,
    identity: {
      ...current.identity,
      revocationauthority: f.ids[0],
      recoveryauthority: f.ids[0],
    },
  });
  const system = mockJob.giftDiscovery.systems[0];
  system.identities = [
    {identityAddress: f.ids[0], result: f.original.get(f.ids[0]), utxos: []},
  ];
  system.observedUtxos = [
    ...system.utxos,
    {txid: current.txid, outputIndex: current.vout, satoshis: 0},
  ];
  const plan = await prepareAuthorizationPlan(
    mockJob,
    {...f.selection, storageBindings: []},
    f.delegate,
    mockContext,
  );
  expect(plan.updates.map(update => update.identityID)).toEqual([f.ids[0]]);
  expect(plan.fundingUtxos).toEqual(system.utxos);
  expect(plan.signingKeyIDs).toContain(userKeyID);
});

test.each([
  'reserve',
  'other-network',
  'identity-balance',
  'unavailable-funding',
])(
  'authorization planning refuses unsupported %s assets before any handoff',
  async kind => {
    const f = authorizationFixture();
    const system = mockJob.giftDiscovery.systems[0];
    if (kind === 'reserve') system.utxos[0].currencyvalues = {reserve: '1'};
    if (kind === 'other-network')
      mockJob.giftDiscovery.systems.push({
        systemId: 'other',
        identities: [],
        utxos: [{}],
        currencies: [],
      });
    if (kind === 'identity-balance')
      system.identities[0].utxos = [{satoshis: 1}];
    if (kind === 'unavailable-funding')
      system.observedUtxos = [
        ...system.utxos,
        {
          txid: 'timelocked-funds',
          outputIndex: 1,
          satoshis: 100000,
          isspendable: false,
        },
      ];
    await expect(
      prepareAuthorizationPlan(mockJob, f.selection, f.delegate, mockContext),
    ).rejects.toThrow(/App authorization/);
  },
);

test('gift reconciliation keeps storage out of linked IDs and links other gifts after final ownership is checked', async () => {
  const f = authorizationFixture();
  const plan = await prepareAuthorizationPlan(
    mockJob,
    f.selection,
    f.delegate,
    mockContext,
  );
  mockJob.storageBindings = f.selection.storageBindings;
  for (const update of plan.updates) {
    const current = f.original.get(update.identityID);
    f.original.set(update.identityID, {
      ...current,
      identity: {...current.identity, ...update.changes},
    });
  }
  // Final ownership is derived from the discovered gift, the wallet's keys
  // and the saved selection. No plan is saved.
  const appKeyIDs = plan.storageBindings[0].appKeyIDs;
  const gift = await reconcileAuthorizationGift(mockJob, mockContext, appKeyIDs);
  expect(gift.confirmed.map(item => item.identity.identityaddress)).toEqual(f.ids);
  expect(mockLink).not.toHaveBeenCalled();
  await recordAuthorizationStorageIdentities(mockJob, mockContext, {
    confirmedIdentities: gift.confirmed,
    linkedIdentities: gift.linked,
  });
  expect(mockLink).toHaveBeenCalledTimes(2);
  expect(mockLink.mock.calls.map(call => call[0])).toEqual([
    f.ids[0],
    f.ids[2],
  ]);
  expect(mockMarkStorage).toHaveBeenCalledWith(
    f.ids[1],
    expect.anything(),
    'VRSC',
    f.ids[0],
    {identityID: mockJob.appId, systemID: mockJob.systemId},
  );
  expect(mockServiceWrite).toHaveBeenCalledTimes(1);
  expect(Object.keys(mockStoredServices.linked_ids.VRSC)).toEqual([
    f.ids[0],
    f.ids[2],
  ]);
  expect(mockStoredServices.storage_ids.VRSC[f.ids[1]].userIdentityIDs).toEqual(
    [f.ids[0]],
  );
});

test('gift reconciliation refuses a hidden donor private address before linking any gift', async () => {
  const f = authorizationFixture();
  const plan = await prepareAuthorizationPlan(
    mockJob,
    f.selection,
    f.delegate,
    mockContext,
  );
  mockJob.storageBindings = f.selection.storageBindings;
  for (const update of plan.updates) {
    const current = f.original.get(update.identityID);
    f.original.set(update.identityID, {
      ...current,
      identity: {...current.identity, ...update.changes},
    });
  }
  const {Identity} = require('verus-typescript-primitives');
  mockUpdatable.mockImplementation(async (_system, current) => {
    const identity = Identity.fromJson(current.identity);
    if (current.identity.identityaddress === f.ids[1])
      identity.privateAddresses.push(identity.privateAddresses[0]);
    return {identity};
  });
  await expect(
    reconcileAuthorizationGift(
      mockJob,
      mockContext,
      plan.storageBindings[0].appKeyIDs,
    ),
  ).rejects.toThrow(/final ownership/);
  expect(mockLink).not.toHaveBeenCalled();
  expect(mockMarkStorage).not.toHaveBeenCalled();
});

test('gift reconciliation does not publish ownership when the final fresh check fails', async () => {
  const f = authorizationFixture();
  const plan = await prepareAuthorizationPlan(
    mockJob,
    f.selection,
    f.delegate,
    mockContext,
  );
  mockJob.storageBindings = f.selection.storageBindings;
  for (const update of plan.updates) {
    const current = f.original.get(update.identityID);
    f.original.set(update.identityID, {
      ...current,
      identity: {...current.identity, ...update.changes},
    });
  }
  mockReadScope.mockImplementationOnce(async (context, operation) => {
    await operation(context);
    throw new Error('Authorization state changed during this operation.');
  });

  await expect(
    reconcileAuthorizationGift(
      mockJob,
      mockContext,
      plan.storageBindings[0].appKeyIDs,
    ),
  ).rejects.toThrow('Authorization state changed');
  expect(mockUpdateJob).not.toHaveBeenCalled();
  expect(mockLink).not.toHaveBeenCalled();
  expect(mockMarkStorage).not.toHaveBeenCalled();
});

test('gift reconciliation refuses storage whose signing keys differ from the wallet key and the app keys', async () => {
  const f = authorizationFixture();
  const plan = await prepareAuthorizationPlan(
    mockJob,
    f.selection,
    f.delegate,
    mockContext,
  );
  mockJob.storageBindings = f.selection.storageBindings;
  for (const update of plan.updates) {
    const current = f.original.get(update.identityID);
    f.original.set(update.identityID, {
      ...current,
      identity: {...current.identity, ...update.changes},
    });
  }
  // Without the app keys the storage identity has an unexpected signer.
  await expect(
    reconcileAuthorizationGift(mockJob, mockContext, []),
  ).rejects.toThrow(/final ownership/);
  expect(mockLink).not.toHaveBeenCalled();
});

test('plans independent updates for the same storage address on two systems', async () => {
  const f = authorizationFixture();
  const remote = f.ids[2];
  const storageID = f.ids[1];
  mockJob.hasGift = false;
  const localSystemID = mockJob.systemId;
  const localIdentity = f.original.get(storageID);
  const remoteIdentity = {...localIdentity, txid: 'remote-before', identity: {...localIdentity.identity}};
  for (const current of [...f.original.values(), remoteIdentity]) {
    current.identity.primaryaddresses = [userAddress];
    current.identity.revocationauthority = f.ids[0];
    current.identity.recoveryauthority = f.ids[0];
  }
  mockLoadIdentity.mockImplementation(async (source, user) => {
    expect(source.systemID).toBe(user.systemID);
    return user.systemID === remote && user.identityID === storageID ? remoteIdentity : f.original.get(user.identityID);
  });
  const local = {...f.selection.storageBindings[0], storageSystemID: localSystemID};
  const foreign = {...local, storageSystemID: remote};
  const plan = await prepareAuthorizationPlan(mockJob, {...f.selection, storageBindings: [local, foreign]}, f.delegate, mockContext);
  expect(plan.updates.filter(update => update.identityID === storageID)).toHaveLength(1);
  expect(plan.foreignStorageUpdates).toEqual([expect.objectContaining({
    systemID: remote, signingKeyIDs: [userKeyID], changeAddress: userAddress,
    updates: [expect.objectContaining({identityID: storageID, reviewedRevision: expect.objectContaining({txid: 'remote-before'})})],
  })]);
});

test('only a storage ID verified as part of this gift skips the wallet balance check', async () => {
  const f = authorizationFixture();
  const prepare = () => prepareAuthorizationPlan(mockJob, f.selection, f.delegate, mockContext);
  const {Transaction, networks} = require('@bitgo/utxo-lib');
  const {VerusIdInterface} = require('verusid-ts-client');
  const {
    DEST_ID, Identity, IdentityScript, TransferDestination, fromBase58Check,
  } = require('verus-typescript-primitives');
  const raw = VerusIdInterface.createUnfundedCurrencyTransferTransaction(mockJob.systemId, [{
    address: new TransferDestination({type: DEST_ID, destinationBytes: fromBase58Check(f.ids[1]).hash}),
    currencies: {[f.ids[0]]: '1'},
  }], 120);
  const tx = Transaction.fromHex(raw, networks.verus);

  // The address index hides the reserve asset. The raw output still holds it.
  const entry = {txid: tx.getId(), outputIndex: 0, height: 10, satoshis: 0, currencyvalues: {}};
  mockStorageUtxos.mockResolvedValue({result: [entry]});
  mockStorageRawTx.mockResolvedValue({result: raw});
  await expect(prepare()).resolves.toBeDefined();
  expect(mockStorageUtxos).not.toHaveBeenCalled();

  // The same address on a second system was never donated.
  const foreign = {...f.selection.storageBindings[0], storageSystemID: f.ids[2]};
  await expect(prepareAuthorizationPlan(mockJob, {
    ...f.selection, storageBindings: [foreign],
  }, f.delegate, mockContext)).rejects.toThrow('empty storage');

  mockJob.hasGift = false;
  for (const current of f.original.values()) current.identity.primaryaddresses = [userAddress];
  await expect(prepare()).rejects.toThrow('empty storage');
  expect(mockStorageUtxos).toHaveBeenCalledWith(
    mockJob.systemId, expect.objectContaining({addresses: [f.ids[1]]}),
  );
  expect(mockStorageRawTx).toHaveBeenCalledWith(tx.getId(), 0);
  mockStorageUtxos.mockResolvedValue({result: [{...entry, txid: 'ff'.repeat(32)}]});
  await expect(prepare()).rejects.toThrow('does not match');
  mockStorageUtxos.mockResolvedValue({result: []});
  mockStorageMempool.mockResolvedValue({error: {message: 'unavailable'}});
  await expect(prepare()).rejects.toThrow('unavailable');

  // An empty definition is harmless even when the index marks it spendable.
  const definition = Identity.fromJson(f.original.get(f.ids[1]).identity);
  tx.outs[0] = {value: 0, script: IdentityScript.fromIdentity(definition).toBuffer()};
  mockStorageUtxos.mockResolvedValue({result: [{...entry, txid: tx.getId(), isspendable: true}]});
  mockStorageRawTx.mockResolvedValue({result: tx.toHex()});
  mockStorageMempool.mockResolvedValue({result: []});
  await expect(prepare()).resolves.toBeDefined();
});
