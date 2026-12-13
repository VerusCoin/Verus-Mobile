let mockData;
let mockState;
let mockView;
let mockGrant;
let mockDelegate;
let mockDelegator;
let mockResponseSigner;
let mockReviewedRevisions;
const mockVerify = jest.fn();
const mockProfile = jest.fn();
let mockStatuses;
const mockSign = jest.fn();
const mockTransactionStatus = jest.fn();
const mockDeliver = jest.fn();
const mockEncrypt = jest.fn();
const mockSubmit = jest.fn();
const mockIndependent = jest.fn();
const mockFreshView = jest.fn();
const mockSigningKeys = jest.fn();
const mockLoadIdentity = jest.fn();
const mockLoadRevision = jest.fn();
const mockLoadCredentials = jest.fn();
const mockDeriveChannel = jest.fn();
const mockEncryptReply = jest.fn();
const mockNativeEncrypt = jest.fn();
jest.mock('../../api/channels/dlight/requests/encrypt', () => ({
  encryptData: (...args) => mockNativeEncrypt(...args),
}));
const mockPreparePlan = jest.fn();
const mockCollectKeys = jest.fn();
let mockSession = 0;
const mockRecoverGift = jest.fn();
const mockProjectedEncrypt = jest.fn();
const mockRecordStorage = jest.fn(async job => job);
const mockLink = jest.fn();
const mockReadScope = jest.fn();
const mockStorageWrite = jest.fn();
const mockStorageRead = jest.fn();
const mockApproval = jest.fn();
jest.mock(
  '../../../actions/actions/services/dispatchers/verusid/verusid',
  () => ({
    linkVerusId: (...args) => mockLink(...args),
  }),
);
// The complete grant check behind an existing approval is tested with the
// other delegated-request checks.
jest.mock('../../deeplink/validator/appEncryptionAuthorization', () => ({
  findCurrentAppApproval: (...args) => mockApproval(...args),
}));

jest.mock('../../appAuthorization/plan', () => ({
  prepareAuthorizationPlan: (...args) => mockPreparePlan(...args),
  reconcileAuthorizationGift: (...args) => mockRecoverGift(...args),
  recordAuthorizationStorageIdentities: (...args) => mockRecordStorage(...args),
}));
// The shared signer and the session check it sits beside are tested on their own.
jest.mock('../../api/channels/vrpc/requests/signGenericResponse', () => ({
  signGenericResponse: (...args) => mockSign(...args),
}));
jest.mock('../../vrpc/vrpcInterface', () => ({}));
jest.mock('../../api/channels/verusid/requests/updateIdentity', () => ({}));
jest.mock('../../identityManagement/unlinkAfterUpdate', () => ({
  refreshLinkedIdentityWallet: jest.fn(),
}));

jest.mock('../../deeplink/handlers/appEncryptionRequestHandler', () => ({
  deriveEncryptedAppEncryptionResponse: (...args) => mockDeriveChannel(...args),
  buildEncryptedAppEncryptionResponseDetail: (request, descriptor) => {
    const {
      DataResponseOrdinalVDXFObject,
      DataResponseDetails,
    } = require('verus-typescript-primitives');
    return new DataResponseOrdinalVDXFObject({
      data: new DataResponseDetails({
        requestID: request.requestID,
        data: descriptor,
      }),
    });
  },
}));

jest.mock('../../../store', () => ({
  getState: () => mockState,
  dispatch: jest.fn(),
}));
jest.mock('../../auth/authBox', () => ({
  requestServiceStoredData: async () => {
    mockStorageRead();
    return JSON.parse(JSON.stringify(mockData));
  },
}));
jest.mock('../../../actions/actions/services/dispatchers/services', () => ({
  modifyServiceStoredDataForUser: async update => {
    const next = update(mockData);
    if (next !== mockData) mockStorageWrite(next);
    mockData = JSON.parse(JSON.stringify(next));
    return mockData;
  },
}));
jest.mock('verusid-ts-client', () => ({
  ...jest.requireActual('verusid-ts-client'),
  loadIdentityRevision: (...args) => mockLoadIdentity(...args),
  loadIdentityRevisionAtOutpoint: (...args) => mockLoadRevision(...args),
  assertAppDelegatorProfileSupportedV1: (...args) => mockProfile(...args),
}));
jest.mock('../../appAuthorization/controls', () => ({
  withAuthorizationReadScope: (...args) => mockReadScope(...args),
  authorizationRelatedSource: (systemID, source) => ({...source, systemID}),
  authorizationSource: systemID => ({
    systemID,
    rootSystemID: require('verus-typescript-primitives').DEFAULT_VERUS_CHAINID,
    coin: {id: 'VRSC'},
    client: {
      verifyGenericRequest: (...args) => mockVerify(...args),
      getCurrentHeight: async () => 100,
      getSignatureInfo: async () => ({height: 50}),
    },
  }),
  assertAuthorizationStorageControl: jest.fn(),
  assertIndependentIdentityControl: async (_user, _context, sign) => {
    if (!sign) return mockIndependent(_user, _context);
    mockSigningKeys(_user, _context);
    sign(
      require('@bitgo/utxo-lib').ECPair.fromPrivateKeyBuffer(
        Buffer.alloc(32, 1),
        require('@bitgo/utxo-lib').networks.verus,
      ),
    );
    return mockResponseSigner;
  },
}));
jest.mock('../../appAuthorization/credentials', () => ({
  loadAuthorizationCredentials: (...args) => mockLoadCredentials(...args),
  encryptAuthorizationCredentials: (...args) => mockEncrypt(...args),
  encryptProjectedAuthorizationCredentials: (...args) =>
    mockProjectedEncrypt(...args),
  invalidateAuthorizationCredentials: jest.fn(),
  assertAuthorizationCredentialsCurrent: (...args) => mockFreshView(...args),
  assertAuthorizationCredentialsComplete:
    jest.requireActual('../../appAuthorization/credentials')
      .assertAuthorizationCredentialsComplete,
  buildAuthorizationRemovals: jest.fn(() => []),
}));
jest.mock('../../appAuthorization/transactions', () => ({
  getAuthorizationTransactionStatus: (...args) => mockTransactionStatus(...args),
  collectAuthorizationSigningKeys: (...args) => mockCollectKeys(...args),
  submitAuthorizationUpdate: (...args) => mockSubmit(...args),
}));
jest.mock(
  '../../deeplink/genericResponse/encryptGenericResponseDetails',
  () => ({
    encryptGenericResponseDetails: (...args) => mockEncryptReply(...args),
  }),
);
jest.mock('../../deeplink/genericResponse/deliverGenericResponse', () => ({
  deliverGenericResponse: (...args) => mockDeliver(...args),
  getGenericResponseUri: uris => uris?.[0] || null,
  isRedirectResponseUri: uri =>
    uri?.type?.eq?.(
      require('verus-typescript-primitives').ResponseURI.TYPE_REDIRECT,
    ) === true,
}));

const {
  createAppAuthorizationRequest,
  validateAppAuthorizationResponse,
} = require('verusid-ts-client');
const {
  I_ADDR_VERSION,
  toBase58Check,
  toIAddress,
  AuthorizationCredential,
  AuthorizationStorageBindingCredential,
  DEFAULT_VERUS_CHAINID,
  deriveAppAuthorizationGrantID,
  deriveAppAuthorizationStorageManifest,
  GenericResponse,
  ResponseURI,
  AppAuthorizationOutcome,
  SaplingPaymentAddress,
} = require('verus-typescript-primitives');
const {DLIGHT_PRIVATE} = require('../../constants/intervalConstants');
const {
  createAuthorizationJob,
  getAuthorizationJob,
  updateAuthorizationJob,
  captureAuthorizationContext,
  requestFromAuthorizationJob,
} = require('../../appAuthorization/jobs');
const {
  loadAuthorizationReview,
  loadAuthorizationConnections,
  loadAuthorizationRelationship,
  approveAuthorization: approveReviewedAuthorization,
  signInAuthorization,
  reconcileAuthorizationJob,
  deliverAuthorizationResponse,
  cancelAuthorization,
} = require('../../appAuthorization/workflow');
const {AUTHORIZATION_STATUS: STATUS} = require('../../appAuthorization/constants');
// Simulate the screen passing the revision captured by its last displayed
// review, rather than silently adopting whichever delegate is current later.
const approveAuthorization = (id, selection, options) =>
  approveReviewedAuthorization(
    id,
    {delegateRevision: mockReviewedRevisions.get(id), ...selection},
    options,
  );
const address = marker =>
  toBase58Check(Buffer.alloc(20, marker), I_ADDR_VERSION);
const user = {identityID: toIAddress('user', 'VRSC'), systemID: address(3)};
const recordEntry = record => ({
  record,
  ...(record instanceof AuthorizationCredential
    ? {
        identities: {
          appID: address(1),
          delegateID: address(2),
          delegate: mockDelegate,
          delegator: mockDelegator,
        },
      }
    : {}),
});
const GRANT_TX = 'ab'.repeat(32);
const STORAGE_TX = 'cd'.repeat(32);
const savedJob = id => mockData.authorizationJobs.jobs[id];
const published = id =>
  require('../../../store').dispatch.mock.calls.at(-1)[0].payload
    .authorizationJobs[id];
const makeRequest = (options = {}) => {
  const request = createAppAuthorizationRequest({
    appID: address(1),
    delegate: {identityID: address(2), systemID: address(3)},
    requestID: address(4),
    encryptResponseToAddress: new SaplingPaymentAddress({
      d: Buffer.alloc(11, 1),
      pkD: Buffer.alloc(32, 2),
    }),
    expiryTime: new (require('bn.js'))(Math.floor(Date.now() / 1000) + 3600),
    ...options,
  });
  request.signature.signatureAsVch = Buffer.from('structural test fixture');
  return request;
};
const begin = async options => {
  const job = await createAuthorizationJob(makeRequest(options));
  const review = await loadAuthorizationReview(job.id);
  mockReviewedRevisions.set(job.id, review.delegateRevision);
  return job;
};

beforeEach(() => {
  jest.clearAllMocks();
  mockStatuses = {};
  mockFreshView.mockReset().mockResolvedValue(undefined);
  // No identity holds an approval of the requesting instance by default.
  mockApproval.mockReset().mockResolvedValue(null);
  mockSign.mockReset().mockImplementation(async (_coin, response) => response);
  mockReviewedRevisions = new Map();
  mockReadScope
    .mockReset()
    .mockImplementation((context, operation) => operation(context));
  mockData = {};
  mockState = {
    authentication: {
      signedIn: true,
      activeAccount: {accountHash: 'alice', keys: {VRSC: {[DLIGHT_PRIVATE]: {}}}},
      // Admissions are reused within one wallet session, never across tests.
      sessionEpoch: ++mockSession,
    },
    settings: {
      generalWalletSettings: {enableExperimentalGenericRequests: true},
    },
  };
  mockDelegate = {
    txid: '11'.repeat(32),
    vout: 0,
    blockheight: 50,
    status: 'active',
    systemID: address(3),
    fullyqualifiedname: 'instance@',
    identity: {
      identityaddress: address(2),
      parent: address(3),
      minimumsignatures: 1,
      primaryaddresses: [
        require('@bitgo/utxo-lib')
          .ECPair.fromPrivateKeyBuffer(
            Buffer.alloc(32, 2),
            require('@bitgo/utxo-lib').networks.verus,
          )
          .getAddress(),
      ],
    },
  };
  mockDelegator = {
    ...mockDelegate,
    txid: '22'.repeat(32),
    fullyqualifiedname: 'app@',
    identity: {
      identityaddress: address(1),
      parent: address(3),
      version: 3,
      flags: 0,
      minimumsignatures: 1,
      primaryaddresses: [
        require('@bitgo/utxo-lib')
          .ECPair.fromPrivateKeyBuffer(
            Buffer.alloc(32, 2),
            require('@bitgo/utxo-lib').networks.verus,
          )
          .getAddress(),
      ],
    },
  };
  mockEncryptReply
    .mockReset()
    .mockImplementation(async ({response}) => response);
  mockVerify.mockResolvedValue(true);
  const originalDelegator = mockDelegator;
  mockLoadRevision.mockReset().mockResolvedValue(originalDelegator);
  mockLoadIdentity.mockReset().mockImplementation(async (_source, binding) =>
    binding.identityID === user.identityID ? mockResponseSigner :
    binding.identityID === mockDelegate.identity.identityaddress
      ? mockDelegate
      : {
          ...mockDelegate,
          identity: {
            ...mockDelegate.identity,
            identityaddress: binding.identityID,
          },
        },
  );
  mockProfile.mockReset().mockImplementation(async () => mockDelegator);
  mockTransactionStatus
    .mockReset()
    .mockImplementation(async receipt => mockStatuses[receipt.txid] || 'pending');
  mockResponseSigner = {
    fullyqualifiedname: 'user@',
    txid: '44'.repeat(32),
    vout: 0,
    identity: {parent: address(3), systemid: user.systemID},
  };
  mockIndependent.mockResolvedValue(mockResponseSigner);
  mockDeliver.mockReset().mockResolvedValue(undefined);
  mockSigningKeys.mockReset();
  mockRecordStorage.mockReset().mockResolvedValue(undefined);
  mockView = {records: [], grants: [], storageBindings: [], unreadable: []};
  mockLoadCredentials.mockImplementation(async () => mockView);
  mockEncrypt.mockImplementation(async (_user, records) => {
    mockGrant = records[0];
    mockView = {
      records: records.map(recordEntry),
      grants: [recordEntry(records[0])],
      storageBindings: records.slice(1).map(recordEntry),
      unreadable: [],
    };
    return {[address(9)]: ['aa']};
  });
  mockProjectedEncrypt.mockReset().mockImplementation(mockEncrypt);
  mockPreparePlan.mockReset().mockImplementation(async (_job, selection) => {
    await mockIndependent(selection.selectedIdentity);
    return {
      updates: [
        {
          identityID: selection.selectedIdentity.identityID,
          reviewedRevision: mockResponseSigner,
        },
      ],
      projectedUser: {
        identityaddress: selection.selectedIdentity.identityID,
        parent: address(3),
      },
      storageBindings: [],
      signingIdentities: [selection.selectedIdentity],
      signingKeyIDs: [],
      foreignStorageUpdates: [],
      reviewedIdentities: [{...mockResponseSigner, systemID: address(3)}],
      giftIdentityIDs: [],
    };
  });
  mockCollectKeys.mockReset().mockImplementation(async () => ['signing-key']);
  mockRecoverGift.mockReset().mockResolvedValue({confirmed: [], linked: []});
  mockDeriveChannel.mockReset().mockResolvedValue({
    encryptedDescriptorJson: {
      version: 1,
      flags: 5,
      epk: '22'.repeat(32),
      objectdata: '33'.repeat(64),
    },
  });
  // Like the real writer: nothing is saved until the transaction is handed
  // off, then one write records it.
  mockSubmit.mockReset().mockImplementation(async (job, options, context) => {
    await options.beforeSend?.();
    const txid = options.systemID === job.systemId ? GRANT_TX : STORAGE_TX;
    const saved = await updateAuthorizationJob(
      job.id,
      current => ({
        ...current,
        receipts: [
          ...(current.receipts || []).filter(
            item => item.systemId !== options.systemID,
          ),
          {txid, systemId: options.systemID, expiryHeight: 100},
        ],
      }),
      context,
    );
    return {txid, job: saved};
  });
});

const approved = async options => {
  const job = await begin(options);
  await approveAuthorization(job.id, {selectedIdentity: user});
  return job;
};
const confirmed = async options => {
  const job = await approved(options);
  mockStatuses[GRANT_TX] = 'confirmed';
  await reconcileAuthorizationJob(job.id);
  return job;
};

describe('open, review, approve, wait, confirm and notify', () => {
  it('saves only the selection and the receipt, and derives every state from the chain', async () => {
    const job = await begin();
    expect(await loadAuthorizationReview(job.id)).toMatchObject({
      status: STATUS.REVIEW,
      selectionsLocked: false,
      delegateName: 'instance@',
      appName: 'app@',
      delegateRevision: {txid: mockDelegate.txid, vout: 0, blockheight: 50},
    });

    const submitted = await approveAuthorization(job.id, {selectedIdentity: user});
    expect(submitted).toMatchObject({
      id: job.id,
      status: STATUS.WAITING,
      selectedIdentity: user,
      selectionsLocked: true,
    });
    // Nothing of the plan, the grant or a status is saved.
    expect(Object.keys(savedJob(job.id)).sort()).toEqual([
      'accountHash', 'appId', 'appSystemId', 'createdAt', 'delegateId',
      'expiryTime', 'grantID', 'hasGift', 'id', 'network', 'receipts',
      'requestHex', 'revision', 'selectedIdentity', 'storageBindings',
      'systemId',
    ]);
    expect(savedJob(job.id).receipts).toEqual([
      {txid: GRANT_TX, systemId: user.systemID, expiryHeight: 100},
    ]);
    expect(savedJob(job.id).grantID).toBe(mockGrant.data.grantID);
    expect(mockSubmit.mock.calls[0][1]).toMatchObject({
      ...user,
      sweepFunding: false,
      donorKeys: [],
    });
    expect(mockCollectKeys).toHaveBeenCalledTimes(1);

    // Pending: nothing changes and nothing is written.
    const revision = savedJob(job.id).revision;
    expect(await reconcileAuthorizationJob(job.id)).toMatchObject({status: STATUS.WAITING});
    expect(mockLoadCredentials).not.toHaveBeenCalled();

    // Confirmed: the grant is found on chain by its ID and U is linked.
    mockStatuses[GRANT_TX] = 'confirmed';
    expect(await reconcileAuthorizationJob(job.id)).toMatchObject({status: STATUS.CONFIRMED});
    expect(mockRecordStorage).toHaveBeenCalledWith(
      expect.objectContaining({id: job.id}),
      expect.anything(),
      {
        confirmedIdentities: [],
        linkedIdentities: [
          expect.objectContaining({
            identity: expect.objectContaining({identityaddress: user.identityID}),
          }),
        ],
      },
    );
    expect(
      require('../../identityManagement/unlinkAfterUpdate').refreshLinkedIdentityWallet,
    ).toHaveBeenCalledTimes(1);
    expect(savedJob(job.id).revision).toBe(revision);
    expect(published(job.id).status).toBe(STATUS.CONFIRMED);

    expect(await deliverAuthorizationResponse(job.id)).toMatchObject({status: STATUS.DELIVERED});
    expect(mockDeliver).toHaveBeenCalledTimes(1);
    expect(savedJob(job.id)).toMatchObject({delivered: true});
    expect(JSON.stringify(savedJob(job.id))).not.toContain('response');
    expect((await loadAuthorizationReview(job.id)).status).toBe(STATUS.DELIVERED);
  });

  it('verifies a confirmed grant once per session, not again when notifying the app', async () => {
    const job = await confirmed();
    expect(mockLoadCredentials).toHaveBeenCalledTimes(1);
    expect(mockTransactionStatus).toHaveBeenCalledTimes(1);

    await reconcileAuthorizationJob(job.id);
    await deliverAuthorizationResponse(job.id);

    expect(mockLoadCredentials).toHaveBeenCalledTimes(1);
    expect(mockTransactionStatus).toHaveBeenCalledTimes(1);
    expect(mockRecordStorage).toHaveBeenCalledTimes(1);
  });

  it('signs with the shared response signer and signs again on every delivery retry', async () => {
    const job = await confirmed();
    mockDeliver.mockRejectedValueOnce(new Error('Failed to send the response'));

    await expect(deliverAuthorizationResponse(job.id)).rejects.toThrow('Failed to send');
    expect(savedJob(job.id).delivered).toBeUndefined();
    expect((await loadAuthorizationReview(job.id)).status).toBe(STATUS.CONFIRMED);

    await deliverAuthorizationResponse(job.id);
    // "Notify app again" after delivery signs once more.
    await deliverAuthorizationResponse(job.id);

    expect(mockSign).toHaveBeenCalledTimes(3);
    const [coin, response, context] = mockSign.mock.calls[0];
    expect(coin).toEqual({id: 'VRSC'});
    expect(response.signature.identityID.toIAddress()).toBe(user.identityID);
    expect(response.details[0].data.outcome).toBe(AppAuthorizationOutcome.SUCCESS);
    // A grant submitted on time is reported even after the request's deadline.
    expect(context).toMatchObject({grantConfirmed: true, requireAuthorityControl: false});
    expect(context.request.toBuffer()).toEqual(requestFromAuthorizationJob(job).toBuffer());
    expect(mockDeliver).toHaveBeenCalledTimes(3);
    expect(mockDeliver.mock.calls[2][1]).toBe(mockSign.mock.calls[2][1]);
  });

  it('hands a response with no return address to the manual export and marks it delivered', async () => {
    const job = await confirmed();
    const exported = jest.fn();
    await deliverAuthorizationResponse(job.id, undefined, exported);
    expect(exported).toHaveBeenCalledWith(mockSign.mock.calls[0][1]);
    expect(mockDeliver).not.toHaveBeenCalled();
    expect(savedJob(job.id).delivered).toBe(true);
  });

  it('bundles the encrypted channel, derived again for each delivery', async () => {
    const job = await confirmed();

    await deliverAuthorizationResponse(job.id);
    await deliverAuthorizationResponse(job.id);

    expect(mockDeriveChannel).toHaveBeenCalledTimes(2);
    expect(mockDeriveChannel.mock.calls[0][0]).toMatchObject({
      responseSignerID: user.identityID,
      appScopeID: address(1),
    });
    expect(mockSign.mock.calls[0][1].details).toHaveLength(2);
    expect(JSON.stringify(savedJob(job.id))).not.toContain('33'.repeat(64));

    const plain = await confirmed({appEncryption: false, requestID: address(44)});
    await deliverAuthorizationResponse(plain.id);
    expect(mockDeriveChannel).toHaveBeenCalledTimes(2);
    expect(mockSign.mock.calls[2][1].details).toHaveLength(1);
  });

  it('withholds the response until the grant confirms', async () => {
    const job = await approved();
    await expect(deliverAuthorizationResponse(job.id)).rejects.toThrow(
      'Wait for the authorization transaction to confirm.',
    );
    const unapproved = await begin({requestID: address(40)});
    await expect(deliverAuthorizationResponse(unapproved.id)).rejects.toThrow(
      'Wait for the authorization transaction to confirm.',
    );
    expect(mockSign).not.toHaveBeenCalled();
  });

  it('checks progress instead of building another transaction while one is outstanding', async () => {
    const job = await approved();
    expect(await approveAuthorization(job.id, {selectedIdentity: user})).toMatchObject({
      status: STATUS.WAITING,
    });
    expect(mockSubmit).toHaveBeenCalledTimes(1);
    expect(mockPreparePlan).toHaveBeenCalledTimes(1);
  });
});

describe('verifying the confirmed grant', () => {
  const failing = async (message, prepare) => {
    const job = await approved();
    mockStatuses[GRANT_TX] = 'confirmed';
    await prepare(job);
    await expect(reconcileAuthorizationJob(job.id)).rejects.toThrow(message);
    expect((await loadAuthorizationReview(job.id)).status).toBe(STATUS.WAITING);
    expect(mockRecordStorage).not.toHaveBeenCalled();
    await expect(deliverAuthorizationResponse(job.id)).rejects.toThrow();
    expect(mockSign).not.toHaveBeenCalled();
  };

  it('rejects partially readable credentials', () =>
    failing('could not be read', () => {
      mockView.source = user;
      mockView.unreadable = [{index: 3, stage: 'decryption', reason: 'wrong key'}];
    }));

  it('requires the grant in the effective credential view', () =>
    failing('absent from the effective credential view', () => {
      mockView = {records: [], grants: [], storageBindings: [], unreadable: []};
    }));

  it.each(['appID', 'delegateID'])('requires the grant to name the request’s %s', field =>
    failing('could not be verified', () => {
      mockView.grants[0].identities = {...mockView.grants[0].identities, [field]: address(30)};
    }));

  it('rejects conflicting copies of the grant', () =>
    failing('differ from the approved arrangement', () => {
      const copy = new AuthorizationCredential({
        ...mockGrant.data,
        delegateRevision: {txid: '77'.repeat(32), vout: 0},
      });
      mockView.grants.push(recordEntry(copy));
    }));

  it('rejects storage records the user did not select', () =>
    failing('differ from the approved arrangement', () => {
      mockView.storageBindings = [
        recordEntry(
          new AuthorizationStorageBindingCredential({
            version: AuthorizationStorageBindingCredential.VERSION_CURRENT,
            grantID: mockGrant.data.grantID,
            relationshipIndex: 0,
            storageID: address(31),
          }),
        ),
      ];
    }));

  it('withholds the response when the app signing authority changed since the grant', () =>
    failing('app signing authority changed', () => {
      mockProfile.mockResolvedValue({
        ...mockDelegator,
        txid: '99'.repeat(32),
        identity: {...mockDelegator.identity, primaryaddresses: [], minimumsignatures: 2},
      });
    }));

  it('does not confirm when the final freshness check of the credentials fails', () =>
    failing('changed during', () => {
      mockFreshView.mockRejectedValue(new Error('The identity changed during authorization.'));
    }));

  it('reads the approved revisions from the grant, so unrelated app updates do not matter', async () => {
    const job = await approved();
    mockStatuses[GRANT_TX] = 'confirmed';
    // The app identity advanced with the same signing authority.
    mockProfile.mockResolvedValue({...mockDelegator, txid: '88'.repeat(32), blockheight: 60});
    expect(await reconcileAuthorizationJob(job.id)).toMatchObject({status: STATUS.CONFIRMED});
  });
});

describe('a transaction that expires unconfirmed', () => {
  it('returns the job to review with its selection editable, for a freshly built transaction', async () => {
    const job = await approved();
    mockStatuses[GRANT_TX] = 'missing';
    expect(await reconcileAuthorizationJob(job.id)).toMatchObject({status: STATUS.WAITING});
    expect(mockTransactionStatus.mock.calls.at(-1)[2]).toEqual({checkExpiry: true});

    mockStatuses[GRANT_TX] = 'expired';
    expect(await reconcileAuthorizationJob(job.id)).toMatchObject({status: STATUS.REVIEW});
    expect(savedJob(job.id).receipts).toEqual([]);
    expect(await loadAuthorizationReview(job.id)).toMatchObject({
      status: STATUS.REVIEW,
      selectionsLocked: false,
      selectedIdentity: user,
    });
    expect(published(job.id).status).toBe(STATUS.REVIEW);

    delete mockStatuses[GRANT_TX];
    await approveAuthorization(job.id, {selectedIdentity: user});
    expect(mockPreparePlan).toHaveBeenCalledTimes(2);
    expect(mockSubmit).toHaveBeenCalledTimes(2);
    expect(savedJob(job.id).receipts).toHaveLength(1);
  });

  it('expires the request instead when its signed deadline has also passed', async () => {
    const job = await approved();
    mockStatuses[GRANT_TX] = 'expired';
    const now = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * 3600 * 1000);
    try {
      expect(await reconcileAuthorizationJob(job.id)).toMatchObject({status: STATUS.EXPIRED});
      await expect(approveAuthorization(job.id, {selectedIdentity: user})).rejects.toThrow();
      expect(mockSubmit).toHaveBeenCalledTimes(1);
      // An abandoned request can be dismissed.
      expect(await cancelAuthorization(job.id)).toMatchObject({status: STATUS.CANCELLED});
    } finally {
      now.mockRestore();
    }
  });

  it('expires an unapproved request at its deadline without any write', async () => {
    const job = await begin();
    const now = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * 3600 * 1000);
    try {
      expect((await loadAuthorizationReview(job.id)).status).toBe(STATUS.EXPIRED);
      expect(mockVerify).toHaveBeenCalledTimes(1);
      expect(savedJob(job.id).revision).toBe(1);
    } finally {
      now.mockRestore();
    }
  });
});

describe('cancelling only before a broadcast', () => {
  it('stops a request under review with one local write and sends nothing afterwards', async () => {
    const job = await begin();
    mockStorageWrite.mockClear();
    expect(await cancelAuthorization(job.id)).toMatchObject({
      status: STATUS.CANCELLED,
      selectionsLocked: true,
    });
    expect(mockStorageWrite).toHaveBeenCalledTimes(1);
    expect(mockTransactionStatus).not.toHaveBeenCalled();
    expect(savedJob(job.id).cancelled).toBe(true);

    await expect(approveAuthorization(job.id, {selectedIdentity: user})).rejects.toThrow('cancelled');
    await expect(deliverAuthorizationResponse(job.id)).rejects.toThrow('cancelled');
    expect(mockSubmit).not.toHaveBeenCalled();
    expect(mockSign).not.toHaveBeenCalled();
    // The cancelled review needs no network.
    mockVerify.mockRejectedValue(new Error('offline'));
    expect((await loadAuthorizationReview(job.id)).status).toBe(STATUS.CANCELLED);
  });

  it('refuses once a transaction is broadcast, and allows it again if that expires', async () => {
    const job = await approved();
    await expect(cancelAuthorization(job.id)).rejects.toThrow(
      'already submitted. After it confirms, you can revoke it in Connected apps',
    );
    expect(savedJob(job.id).cancelled).toBeUndefined();

    mockStatuses[GRANT_TX] = 'expired';
    await reconcileAuthorizationJob(job.id);
    expect(await cancelAuthorization(job.id)).toMatchObject({status: STATUS.CANCELLED});
  });

  it('closes a confirmed request without a reply, leaving the approval on chain', async () => {
    const closed = await confirmed({requestID: address(43)});
    expect(await cancelAuthorization(closed.id)).toMatchObject({status: STATUS.CANCELLED});

    const job = await confirmed();
    await deliverAuthorizationResponse(job.id);
    expect(await cancelAuthorization(job.id)).toMatchObject({status: STATUS.DELIVERED});
    expect(savedJob(job.id).cancelled).toBeUndefined();
  });

  it('does not reactivate a cancelled or delivered request when it is replayed', async () => {
    const cancelled = await begin();
    await cancelAuthorization(cancelled.id);
    const replayed = await createAuthorizationJob(requestFromAuthorizationJob(cancelled));
    expect(replayed).toMatchObject({id: cancelled.id, cancelled: true});

    const delivered = await confirmed({requestID: address(41)});
    await deliverAuthorizationResponse(delivered.id);
    expect(
      await createAuthorizationJob(requestFromAuthorizationJob(delivered)),
    ).toMatchObject({id: delivered.id, delivered: true});
  });

  it('keeps the session guard for local cancellation', async () => {
    const job = await begin();
    const context = captureAuthorizationContext();
    mockState.authentication.sessionEpoch++;
    await expect(cancelAuthorization(job.id, context)).rejects.toMatchObject({
      code: 'SESSION_CHANGED',
    });
  });
});

describe('review and approval checks', () => {
  it('requires a fresh user review if the delegate changes after the review screen', async () => {
    const job = await begin();
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 61000);
    mockDelegate = {...mockDelegate, txid: '55'.repeat(32)};
    await expect(
      approveAuthorization(job.id, {selectedIdentity: user}),
    ).rejects.toMatchObject({code: 'AUTHORIZATION_DELEGATE_CHANGED'});
    Date.now.mockRestore();
    expect(mockSubmit).not.toHaveBeenCalled();
    expect(savedJob(job.id).selectedIdentity).toBeUndefined();
  });

  it('runs admission once for a review and the approval that follows within a minute', async () => {
    const job = await begin();
    await approveAuthorization(job.id, {selectedIdentity: user});
    expect(mockVerify).toHaveBeenCalledTimes(1);
  });

  it('shares one read scope between admission, planning, encryption and key collection', async () => {
    const job = await begin();
    mockReadScope.mockClear();
    await approveAuthorization(job.id, {selectedIdentity: user});
    expect(mockReadScope).toHaveBeenCalledTimes(1);
    const scoped = mockPreparePlan.mock.calls[0][3];
    expect(mockEncrypt.mock.calls[0][2]).toBe(scoped);
    expect(mockCollectKeys.mock.calls[0][1]).toBe(scoped);
  });

  it('blocks approval when the experimental gate is disabled', async () => {
    const job = await begin();
    mockState.settings.generalWalletSettings.enableExperimentalGenericRequests = false;
    await expect(approveAuthorization(job.id, {selectedIdentity: user})).rejects.toThrow(
      'experimental',
    );
  });

  it('requires the current profile’s Z seed before any fee is paid', async () => {
    const job = await begin();
    mockState.authentication.activeAccount.keys = {VRSC: {}};
    await expect(approveAuthorization(job.id, {selectedIdentity: user})).rejects.toThrow();
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it('requires shared storage when the app does', async () => {
    const job = await begin({requiresSharedStorage: true});
    await expect(approveAuthorization(job.id, {selectedIdentity: user})).rejects.toThrow(
      'requires at least one shared storage identity',
    );
  });

  it('keeps a declined fee review as an editable selection with nothing broadcast', async () => {
    const job = await begin();
    mockSubmit.mockRejectedValueOnce(
      Object.assign(new Error('declined'), {code: 'AUTHORIZATION_FEES_DECLINED'}),
    );
    await expect(
      approveAuthorization(job.id, {selectedIdentity: user}),
    ).rejects.toMatchObject({code: 'AUTHORIZATION_FEES_DECLINED'});
    expect(savedJob(job.id).receipts).toBeUndefined();
    expect(await loadAuthorizationReview(job.id)).toMatchObject({
      status: STATUS.REVIEW,
      selectionsLocked: false,
      selectedIdentity: user,
    });
    // Signing keys opened for the review never outlive it.
    expect(mockSubmit.mock.calls[0][1].signingKeys).toEqual([]);
  });

  it('exposes only an unambiguous requested user identity for selection defaults', async () => {
    const {RecipientConstraint, CompactIAddressObject} = require('verus-typescript-primitives');
    const constraint = identityID =>
      new RecipientConstraint({
        type: RecipientConstraint.REQUIRED_ID,
        identity: CompactIAddressObject.fromAddress(identityID),
      });
    const one = await begin({recipientConstraints: [constraint(user.identityID)]});
    expect((await loadAuthorizationReview(one.id)).requestedUserID).toBe(user.identityID);
    const two = await begin({
      requestID: address(42),
      recipientConstraints: [constraint(user.identityID), constraint(address(43))],
    });
    expect((await loadAuthorizationReview(two.id)).requestedUserID).toBeNull();
  });
});

describe('shared storage', () => {
  const storageID = address(20);
  const authorityID = address(21);
  const remote = address(7);
  const binding = (storageSystemID = remote) => ({
    storageIdentity: storageID,
    storageSystemID,
    revocationIdentity: authorityID,
    recoveryIdentity: authorityID,
  });
  const selection = system => ({selectedIdentity: user, storageBindings: [binding(system)]});

  it('reserves the selected storage before broadcasting, against other apps’ open requests', async () => {
    const first = await begin();
    const second = await begin({appID: address(50), requestID: address(51)});
    const sameApp = await begin({requestID: address(52)});
    mockDelegator = {...mockDelegator};

    await approveAuthorization(first.id, selection(user.systemID));
    await expect(
      approveAuthorization(second.id, selection(user.systemID)),
    ).rejects.toThrow('reserved for another');
    // The check ran before any fee review or broadcast for the loser.
    expect(mockSubmit).toHaveBeenCalledTimes(1);
    expect(savedJob(second.id).receipts).toBeUndefined();
    expect(savedJob(second.id).storageBindings).toBeUndefined();

    // Another instance of the same app shares it, and the same address on a
    // second chain is independent.
    await approveAuthorization(sameApp.id, selection(user.systemID));
    await approveAuthorization(second.id, selection(remote));
    expect(mockSubmit).toHaveBeenCalledTimes(3);
  });

  it('updates storage on another chain first, then plans the grant again from the saved selection', async () => {
    const batch = {
      systemID: remote,
      updates: [{identityID: storageID, changes: {}}],
      signingKeyIDs: ['storage-key'],
      signingIdentities: [],
      changeAddress: 'R-change',
    };
    const plan = mockPreparePlan.getMockImplementation();
    mockPreparePlan.mockImplementationOnce(async (...args) => ({
      ...(await plan(...args)),
      foreignStorageUpdates: [batch],
    }));
    const job = await begin();

    // First approval: one transaction on the storage chain, with its own fee.
    expect(await approveAuthorization(job.id, selection())).toMatchObject({
      status: STATUS.WAITING,
      selectionsLocked: true,
    });
    expect(mockSubmit.mock.calls[0][1]).toMatchObject({
      systemID: remote,
      identityID: storageID,
      updates: batch.updates,
    });
    expect(mockEncrypt).not.toHaveBeenCalled();
    expect(savedJob(job.id).receipts).toEqual([
      {txid: STORAGE_TX, systemId: remote, expiryHeight: 100},
    ]);

    // Nothing more is built while it is pending.
    await approveAuthorization(job.id, selection());
    expect(mockSubmit).toHaveBeenCalledTimes(1);

    // Confirmed: S is manageable at once, and the request is back in review
    // with its selection locked.
    mockStatuses[STORAGE_TX] = 'confirmed';
    expect(await reconcileAuthorizationJob(job.id)).toMatchObject({status: STATUS.REVIEW});
    expect(mockRecordStorage).toHaveBeenCalledWith(
      expect.objectContaining({id: job.id}),
      expect.anything(),
      {systemID: remote, appKeyIDs: expect.any(Array)},
    );
    expect(await loadAuthorizationReview(job.id)).toMatchObject({
      status: STATUS.REVIEW,
      selectionsLocked: true,
      storageBindings: [binding()],
    });

    // Second approval: the saved selection is planned again, whatever the
    // screen sends, and the grant follows on the signing chain.
    const review = await loadAuthorizationReview(job.id);
    mockReviewedRevisions.set(job.id, review.delegateRevision);
    await approveAuthorization(job.id, {selectedIdentity: {identityID: address(60), systemID: address(3)}});
    expect(mockPreparePlan.mock.calls.at(-1)[1]).toMatchObject({
      selectedIdentity: user,
      storageBindings: [
        {storageID, storageSystemID: remote, revocationID: authorityID, recoveryID: authorityID},
      ],
    });
    expect(mockSubmit.mock.calls[1][1]).toMatchObject({systemID: user.systemID});
    expect(savedJob(job.id).receipts.map(item => item.txid)).toEqual([STORAGE_TX, GRANT_TX]);
    expect(mockGrant.data.storageManifestHash).toBeDefined();

    mockStatuses[GRANT_TX] = 'confirmed';
    expect(await reconcileAuthorizationJob(job.id)).toMatchObject({status: STATUS.CONFIRMED});
    // The confirmed storage transaction is not read again.
    expect(
      mockTransactionStatus.mock.calls.filter(([item]) => item.txid === STORAGE_TX),
    ).toHaveLength(2);

    await deliverAuthorizationResponse(job.id);
    const [reported] = mockSign.mock.calls[0][1].details[0].data.storageIDs;
    expect(reported.storageID.toIAddress()).toBe(storageID);
    expect(reported.systemID.toIAddress()).toBe(remote);
  });

  it('can stop after the storage update confirmed, before any grant is broadcast', async () => {
    const plan = mockPreparePlan.getMockImplementation();
    mockPreparePlan.mockImplementationOnce(async (...args) => ({
      ...(await plan(...args)),
      foreignStorageUpdates: [{systemID: remote, updates: [{identityID: storageID}]}],
    }));
    const job = await begin();
    await approveAuthorization(job.id, selection());
    await expect(cancelAuthorization(job.id)).rejects.toThrow('already submitted');

    mockStatuses[STORAGE_TX] = 'confirmed';
    await reconcileAuthorizationJob(job.id);
    expect(await cancelAuthorization(job.id)).toMatchObject({status: STATUS.CANCELLED});
  });
});

describe('gift', () => {
  const {SpendableKeyDetails} = require('verus-typescript-primitives');
  const gift = () =>
    new SpendableKeyDetails({
      data: Buffer.alloc(32, 19),
      seedFormat: SpendableKeyDetails.SEED_FORMAT_BIP39,
      encryptionFormat: SpendableKeyDetails.ENCRYPTION_FORMAT_NONE,
    });
  const other = address(25);
  const revision = identityID => ({
    ...mockResponseSigner,
    identity: {...mockResponseSigner.identity, identityaddress: identityID},
  });

  it('claims the gift in the grant transaction, verifies final ownership and drops the donor key on delivery', async () => {
    const job = await begin({gift: gift()});
    await updateAuthorizationJob(job.id, {
      giftDiscovery: {
        scanUniverseComplete: true,
        systems: [{
          systemId: user.systemID,
          claimWif: 'DONOR-WIF',
          identities: [{identityAddress: user.identityID}, {identityAddress: other}],
        }],
      },
    });
    const plan = mockPreparePlan.getMockImplementation();
    mockPreparePlan.mockImplementation(async (...args) => ({
      ...(await plan(...args)),
      giftIdentityIDs: [user.identityID, other],
      fundingUtxos: [{txid: 'funding', outputIndex: 0, satoshis: 5}],
      giftFunding: {userIdentityID: user.identityID},
    }));

    await approveAuthorization(job.id, {selectedIdentity: user});
    // A gifted user receives credentials under its new wallet authority.
    expect(mockProjectedEncrypt).toHaveBeenCalledTimes(1);
    expect(mockSubmit.mock.calls[0][1]).toMatchObject({
      sweepFunding: true,
      donorKeys: ['DONOR-WIF'],
      fundingUtxos: [{txid: 'funding', outputIndex: 0, satoshis: 5}],
    });

    mockStatuses[GRANT_TX] = 'confirmed';
    mockRecoverGift.mockResolvedValue({
      confirmed: [revision(user.identityID), revision(other)],
      linked: [revision(user.identityID), revision(other)],
    });
    expect(await reconcileAuthorizationJob(job.id)).toMatchObject({status: STATUS.CONFIRMED});
    expect(mockRecoverGift).toHaveBeenCalledWith(
      expect.objectContaining({id: job.id}),
      expect.anything(),
      expect.any(Array),
    );
    const {linkedIdentities} = mockRecordStorage.mock.calls[0][2];
    expect(linkedIdentities.map(item => item.identity.identityaddress)).toEqual([
      other,
      user.identityID,
    ]);

    await deliverAuthorizationResponse(job.id);
    // The gifted response identity is checked with its full authority graph.
    expect(mockSign.mock.calls[0][2].requireAuthorityControl).toBe(true);
    expect(JSON.stringify(savedJob(job.id))).not.toContain('DONOR-WIF');
  });

  it('does not confirm while the gift’s final ownership cannot be verified', async () => {
    const job = await approved({gift: gift()});
    mockStatuses[GRANT_TX] = 'confirmed';
    mockRecoverGift.mockRejectedValue(
      new Error('The confirmed gift differs from the reviewed final ownership.'),
    );
    await expect(reconcileAuthorizationJob(job.id)).rejects.toThrow('final ownership');
    expect(mockRecordStorage).not.toHaveBeenCalled();
    expect((await loadAuthorizationReview(job.id)).status).toBe(STATUS.WAITING);
  });

  const discovered = job =>
    updateAuthorizationJob(job.id, {
      giftDiscovery: {
        scanUniverseComplete: true,
        systems: [{
          systemId: user.systemID,
          claimWif: 'DONOR-WIF',
          identities: [{identityAddress: user.identityID}],
        }],
      },
    });

  it('leaves the gift unclaimed when the approval says so, through to the response', async () => {
    const job = await begin({gift: gift()});
    await discovered(job);

    await approveAuthorization(job.id, {selectedIdentity: user, ignoreGift: true});
    // The planner sees the choice, and the wallet pays like any other approval.
    expect(mockPreparePlan.mock.calls[0][0]).toMatchObject({id: job.id, ignoreGift: true});
    expect(mockEncrypt).toHaveBeenCalledTimes(1);
    expect(mockProjectedEncrypt).not.toHaveBeenCalled();
    expect(mockSubmit.mock.calls[0][1]).toMatchObject({sweepFunding: false, donorKeys: []});
    expect(savedJob(job.id).ignoreGift).toBe(true);
    expect(await loadAuthorizationReview(job.id)).toMatchObject({giftIgnored: true});

    mockStatuses[GRANT_TX] = 'confirmed';
    await reconcileAuthorizationJob(job.id);
    expect(mockRecoverGift.mock.calls[0][0]).toMatchObject({ignoreGift: true});

    await deliverAuthorizationResponse(job.id);
    // Nothing of the gift was taken, so its identity needs no takeover check.
    expect(mockSign.mock.calls[0][2].requireAuthorityControl).toBe(false);
  });

  it('keeps the choice only for the approval that made it', async () => {
    const job = await begin({gift: gift()});
    await discovered(job);
    mockSubmit.mockRejectedValueOnce(
      Object.assign(new Error('declined'), {code: 'AUTHORIZATION_FEES_DECLINED'}),
    );
    await expect(
      approveAuthorization(job.id, {selectedIdentity: user, ignoreGift: true}),
    ).rejects.toMatchObject({code: 'AUTHORIZATION_FEES_DECLINED'});
    expect(savedJob(job.id).ignoreGift).toBe(true);

    // The user takes the gift after all.
    const plan = mockPreparePlan.getMockImplementation();
    mockPreparePlan.mockImplementation(async (...args) => ({
      ...(await plan(...args)),
      fundingUtxos: [{txid: 'funding', outputIndex: 0, satoshis: 5}],
    }));
    await approveAuthorization(job.id, {selectedIdentity: user});
    expect(mockPreparePlan.mock.calls[1][0].ignoreGift).toBe(false);
    expect(mockSubmit.mock.calls[1][1]).toMatchObject({donorKeys: ['DONOR-WIF']});
    expect('ignoreGift' in savedJob(job.id)).toBe(false);
  });

  it('has no gift to leave on a request without one', async () => {
    const job = await begin();
    await approveAuthorization(job.id, {selectedIdentity: user, ignoreGift: true});
    expect(mockPreparePlan.mock.calls[0][0].ignoreGift).toBeUndefined();
    expect('ignoreGift' in savedJob(job.id)).toBe(false);
  });
});

describe('continuing a connection the profile already has', () => {
  const second = {identityID: address(26), systemID: address(3)};
  const storageID = address(20);
  const remote = address(7);
  let privateIDs;

  // The approval `candidate` wrote for an instance of an app, as its
  // credential bucket presents it once the approved revisions are resolved.
  const approvalOf = (delegateID = address(2), appID = address(1)) => {
    const record = new AuthorizationCredential({
      version: AuthorizationCredential.VERSION_CURRENT,
      flags: AuthorizationCredential.FLAGS_NONE,
      grantID: '66'.repeat(32),
      delegateSystemID: address(3),
      delegateRevision: {txid: mockDelegate.txid, vout: 0},
      delegatorRevision: {txid: mockDelegator.txid, vout: 0},
    });
    const entry = {
      record,
      identities: {appID, delegateID, delegate: mockDelegate, delegator: mockDelegator},
    };
    return {
      rootSystemID: DEFAULT_VERUS_CHAINID,
      records: [entry],
      grants: [entry],
      storageBindings: [],
      unreadable: [],
    };
  };
  const link = (...users) => {
    mockData.linked_ids = {
      VRSC: Object.fromEntries(users.map(item => [item.identityID, 'name@'])),
    };
  };

  beforeEach(() => {
    privateIDs = new Set([user.identityID, second.identityID]);
    const load = mockLoadIdentity.getMockImplementation();
    mockLoadIdentity.mockImplementation(async (source, binding) => {
      const revision = await load(source, binding);
      return privateIDs.has(binding.identityID)
        ? {...revision, identity: {...revision.identity, privateaddress: 'zs-wallet'}}
        : revision;
    });
  });

  describe('finding it', () => {
    it('reports the linked identities that approved this app, and which approved this instance', async () => {
      const job = await begin();
      link(user, second);
      mockLoadCredentials.mockImplementation(async candidate =>
        candidate.identityID === user.identityID
          ? approvalOf()
          : approvalOf(address(27)),
      );

      expect(await loadAuthorizationConnections(job.id)).toEqual([
        {...user, instance: true},
        {...second, instance: false},
      ]);
      // A lookup for display: nothing is verified, signed or written.
      expect(mockApproval).not.toHaveBeenCalled();
      expect(mockSign).not.toHaveBeenCalled();
      expect(savedJob(job.id).selectedIdentity).toBeUndefined();
    });

    it('finds the same identity once when it is linked under its coin and its system', async () => {
      const job = await begin();
      mockData.linked_ids = {
        VRSC: {[user.identityID]: 'user@'},
        [address(3)]: {[user.identityID]: 'user@'},
      };
      mockLoadCredentials.mockResolvedValue(approvalOf());

      expect(await loadAuthorizationConnections(job.id)).toEqual([{...user, instance: true}]);
    });

    it('proposes nothing for storage, another app, or an identity that cannot be read', async () => {
      const job = await begin();
      const storage = {identityID: address(28), systemID: address(3)};
      const plain = {identityID: address(29), systemID: address(3)};
      link(user, second, storage, plain);
      mockData.storage_ids = {VRSC: {[storage.identityID]: {name: 'storage@'}}};
      mockLoadCredentials.mockImplementation(async candidate => {
        if (candidate.identityID === second.identityID) throw new Error('RPC unavailable');
        return approvalOf(address(2), address(30));
      });

      expect(await loadAuthorizationConnections(job.id)).toEqual([]);
      // Shared storage is never a user, and no approval can be encrypted to
      // an identity without a private address.
      expect(mockLoadCredentials.mock.calls.map(([candidate]) => candidate.identityID).sort())
        .toEqual([user.identityID, second.identityID].sort());
    });

    it('leaves out an identity the signed request does not allow, before reading its credentials', async () => {
      const {RecipientConstraint, CompactIAddressObject} = require('verus-typescript-primitives');
      const job = await begin({
        recipientConstraints: [
          new RecipientConstraint({
            type: RecipientConstraint.REQUIRED_ID,
            identity: CompactIAddressObject.fromAddress(user.identityID),
          }),
        ],
      });
      link(user, second);
      mockLoadCredentials.mockResolvedValue(approvalOf());

      expect(await loadAuthorizationConnections(job.id)).toEqual([{...user, instance: true}]);
      expect(mockLoadCredentials).toHaveBeenCalledTimes(1);
    });

    it('has nothing to propose once the request has a transaction or an outcome', async () => {
      const job = await approved();
      link(user);
      mockLoadCredentials.mockClear().mockResolvedValue(approvalOf());

      expect(await loadAuthorizationConnections(job.id)).toEqual([]);
      expect(mockLoadCredentials).not.toHaveBeenCalled();
    });

    it('stops when the wallet changes instead of reporting no connection', async () => {
      const job = await begin();
      link(user);
      mockLoadCredentials.mockRejectedValue(
        Object.assign(new Error('Session changed'), {code: 'SESSION_CHANGED'}),
      );
      await expect(loadAuthorizationConnections(job.id)).rejects.toMatchObject({
        code: 'SESSION_CHANGED',
      });
    });
  });

  describe('deciding what the selected identity still needs', () => {
    const approval = (storage = []) => ({grantID: '66'.repeat(32), storageIdentities: storage});

    it('is a sign-in when the approval of this instance verifies', async () => {
      const job = await begin();
      mockLoadCredentials.mockResolvedValue(approvalOf());
      mockApproval.mockResolvedValue(approval());

      expect(await loadAuthorizationRelationship(job.id, user)).toEqual({relationship: 'instance'});
      const [request, candidate] = mockApproval.mock.calls[0];
      expect(request.toBuffer()).toEqual(requestFromAuthorizationJob(job).toBuffer());
      expect(candidate).toEqual(user);
    });

    it('needs a new approval when the existing one no longer verifies or lacks required storage', async () => {
      mockLoadCredentials.mockResolvedValue(approvalOf());
      const plain = await begin();
      expect(await loadAuthorizationRelationship(plain.id, user)).toEqual({relationship: 'app'});

      // An approval made without storage cannot answer a request that needs it.
      const stored = await begin({requiresSharedStorage: true, requestID: address(45)});
      mockApproval.mockResolvedValue(approval());
      expect(await loadAuthorizationRelationship(stored.id, user)).toEqual({relationship: 'app'});
      mockApproval.mockResolvedValue(approval([{identityID: storageID, systemID: address(3)}]));
      expect(await loadAuthorizationRelationship(stored.id, user)).toEqual({relationship: 'instance'});
    });

    it('explains an approval that could not be checked without treating it as valid', async () => {
      const job = await begin();
      mockLoadCredentials.mockResolvedValue(approvalOf());
      mockApproval.mockRejectedValue(new Error('2 stored app records could not be read.'));

      expect(await loadAuthorizationRelationship(job.id, user)).toEqual({
        relationship: 'app',
        problem: '2 stored app records could not be read.',
      });
    });

    it('does not verify anything for another instance of the app, or for no connection at all', async () => {
      const job = await begin();
      mockLoadCredentials.mockResolvedValue(approvalOf(address(27)));
      expect(await loadAuthorizationRelationship(job.id, user)).toEqual({relationship: 'app'});
      mockLoadCredentials.mockResolvedValue(approvalOf(address(2), address(30)));
      expect(await loadAuthorizationRelationship(job.id, user)).toEqual({relationship: null});
      expect(mockApproval).not.toHaveBeenCalled();
    });

    it('fails rather than guessing when the identity’s credentials cannot be read', async () => {
      const job = await begin();
      mockLoadCredentials.mockRejectedValue(new Error('RPC unavailable'));
      await expect(loadAuthorizationRelationship(job.id, user)).rejects.toThrow('RPC unavailable');
    });
  });

  describe('signing in with the approval an instance already has', () => {
    const approval = (storage = []) => ({grantID: '66'.repeat(32), storageIdentities: storage});

    it('answers without a transaction, reporting the storage of the existing approval', async () => {
      const job = await begin();
      mockApproval.mockResolvedValue(
        approval([
          {identityID: storageID, systemID: address(3)},
          {identityID: address(22), systemID: remote},
        ]),
      );

      expect(await signInAuthorization(job.id, {selectedIdentity: user})).toMatchObject({
        id: job.id,
        status: STATUS.DELIVERED,
      });
      // No plan, no credential, no fee, no broadcast.
      expect(mockPreparePlan).not.toHaveBeenCalled();
      expect(mockEncrypt).not.toHaveBeenCalled();
      expect(mockSubmit).not.toHaveBeenCalled();
      expect(mockTransactionStatus).not.toHaveBeenCalled();

      // The reply has the shape of any successful authorization.
      const [coin, response, context] = mockSign.mock.calls[0];
      expect(coin).toEqual({id: 'VRSC'});
      expect(response.signature.identityID.toIAddress()).toBe(user.identityID);
      expect(response.details).toHaveLength(2);
      expect(response.details[0].data.outcome).toBe(AppAuthorizationOutcome.SUCCESS);
      expect(
        response.details[0].data.storageIDs.map(item => [
          item.storageID.toIAddress(),
          item.systemID?.toIAddress(),
        ]),
      ).toEqual([[storageID, undefined], [address(22), remote]]);
      expect(response.requestHash).toEqual(
        requestFromAuthorizationJob(job).getRawDataSha256(true),
      );
      expect(mockDeriveChannel.mock.calls[0][0]).toMatchObject({
        responseSignerID: user.identityID,
        appScopeID: address(1),
      });
      // No transaction was submitted on time, so the deadline is not waived.
      expect(context.grantConfirmed).toBeUndefined();
      expect(context.requireAuthorityControl).toBe(false);
      expect(mockDeliver).toHaveBeenCalledTimes(1);

      expect(savedJob(job.id)).toMatchObject({
        selectedIdentity: user,
        signedIn: true,
        delivered: true,
      });
      expect(savedJob(job.id).receipts).toBeUndefined();
      expect(savedJob(job.id).grantID).toBeUndefined();
      expect(await loadAuthorizationReview(job.id)).toMatchObject({
        status: STATUS.DELIVERED,
        signedIn: true,
        selectionsLocked: true,
      });
    });

    it('verifies the approval for the request’s own signature and the selected identity', async () => {
      const job = await begin();
      mockApproval.mockResolvedValue(approval());
      await signInAuthorization(job.id, {selectedIdentity: user});

      const [request, candidate] = mockApproval.mock.calls[0];
      expect(request.toBuffer()).toEqual(requestFromAuthorizationJob(job).toBuffer());
      expect(candidate).toEqual(user);
      // Admission verified the signed request once, for the review.
      expect(mockVerify).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['no approval verifies', null],
      ['the approval lacks the storage this request requires', approval()],
    ])('signs nothing when %s', async (_reason, found) => {
      const job = await begin({requiresSharedStorage: true});
      mockApproval.mockResolvedValue(found);

      await expect(
        signInAuthorization(job.id, {selectedIdentity: user}),
      ).rejects.toMatchObject({code: 'AUTHORIZATION_NOT_APPROVED'});
      expect(mockDeriveChannel).not.toHaveBeenCalled();
      expect(mockSign).not.toHaveBeenCalled();
      expect(savedJob(job.id).selectedIdentity).toBeUndefined();
      expect((await loadAuthorizationReview(job.id)).status).toBe(STATUS.REVIEW);
    });

    it('answers only a request that has not expired', async () => {
      const job = await begin();
      mockApproval.mockResolvedValue(approval());
      jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * 60 * 60 * 1000);

      await expect(signInAuthorization(job.id, {selectedIdentity: user})).rejects.toThrow(
        'expired',
      );
      Date.now.mockRestore();
      expect(mockApproval).not.toHaveBeenCalled();
      expect(mockSign).not.toHaveBeenCalled();
    });

    it('needs an identity, and refuses a request that has its own approval or was cancelled', async () => {
      const open = await begin();
      await expect(signInAuthorization(open.id, {})).rejects.toThrow('Select the identity');

      const submitted = await approved({requestID: address(46)});
      mockApproval.mockResolvedValue(approval());
      await expect(
        signInAuthorization(submitted.id, {selectedIdentity: user}),
      ).rejects.toThrow('approval of its own');

      await cancelAuthorization(open.id);
      await expect(
        signInAuthorization(open.id, {selectedIdentity: user}),
      ).rejects.toThrow('cancelled');
      expect(mockSign).not.toHaveBeenCalled();
    });

    it('hands a response with no return address to the manual export', async () => {
      const job = await begin();
      mockApproval.mockResolvedValue(approval());
      const exported = jest.fn();

      await signInAuthorization(job.id, {selectedIdentity: user}, undefined, exported);
      expect(exported).toHaveBeenCalledWith(mockSign.mock.calls[0][1]);
      expect(mockDeliver).not.toHaveBeenCalled();
      expect(savedJob(job.id)).toMatchObject({signedIn: true, delivered: true});
    });

    it('stays unanswered when delivery fails, and can be tried again', async () => {
      const job = await begin();
      mockApproval.mockResolvedValue(approval());
      mockDeliver.mockRejectedValueOnce(new Error('Failed to send the response'));

      await expect(
        signInAuthorization(job.id, {selectedIdentity: user}),
      ).rejects.toThrow('Failed to send');
      expect(savedJob(job.id).delivered).toBeUndefined();
      expect((await loadAuthorizationReview(job.id)).status).toBe(STATUS.REVIEW);

      await signInAuthorization(job.id, {selectedIdentity: user});
      expect(savedJob(job.id).delivered).toBe(true);
      expect(mockSign).toHaveBeenCalledTimes(2);
    });

    it('checks the approval again for every later delivery, with the identity that signed in', async () => {
      const job = await begin();
      mockApproval.mockResolvedValue(approval());
      await signInAuthorization(job.id, {selectedIdentity: user});

      // "Notify app again" answers from the approval as it stands now.
      await deliverAuthorizationResponse(job.id);
      await signInAuthorization(job.id, {selectedIdentity: second});
      expect(mockApproval).toHaveBeenCalledTimes(3);
      expect(mockApproval.mock.calls.map(call => call[1])).toEqual([user, user, user]);
      expect(mockSign).toHaveBeenCalledTimes(3);

      // The instance was removed in Connected apps since.
      mockApproval.mockResolvedValue(null);
      await expect(deliverAuthorizationResponse(job.id)).rejects.toMatchObject({
        code: 'AUTHORIZATION_NOT_APPROVED',
      });
      expect(mockSign).toHaveBeenCalledTimes(3);
      expect((await loadAuthorizationReview(job.id)).status).toBe(STATUS.DELIVERED);
    });

    it('leaves a gift unclaimed and drops what an abandoned approval had saved', async () => {
      const {SpendableKeyDetails} = require('verus-typescript-primitives');
      const job = await begin({
        gift: new SpendableKeyDetails({
          data: Buffer.alloc(32, 19),
          seedFormat: SpendableKeyDetails.SEED_FORMAT_BIP39,
          encryptionFormat: SpendableKeyDetails.ENCRYPTION_FORMAT_NONE,
        }),
      });
      await updateAuthorizationJob(job.id, {
        giftDiscovery: {
          scanUniverseComplete: true,
          systems: [{systemId: user.systemID, claimWif: 'DONOR-WIF', identities: []}],
        },
      });
      // An approval was reviewed but never sent.
      mockSubmit.mockRejectedValueOnce(
        Object.assign(new Error('declined'), {code: 'AUTHORIZATION_FEES_DECLINED'}),
      );
      await expect(
        approveAuthorization(job.id, {
          selectedIdentity: user,
          ignoreGift: true,
          storageBindings: [{
            storageIdentity: storageID,
            revocationIdentity: second.identityID,
            recoveryIdentity: second.identityID,
          }],
        }),
      ).rejects.toMatchObject({code: 'AUTHORIZATION_FEES_DECLINED'});
      expect(savedJob(job.id)).toMatchObject({
        ignoreGift: true,
        grantID: expect.any(String),
        storageBindings: [expect.objectContaining({storageID})],
      });

      mockApproval.mockResolvedValue(approval());
      await signInAuthorization(job.id, {selectedIdentity: user});

      expect(mockRecoverGift).not.toHaveBeenCalled();
      expect(mockRecordStorage).not.toHaveBeenCalled();
      expect(Object.keys(savedJob(job.id)).sort()).toEqual([
        'accountHash', 'appId', 'appSystemId', 'createdAt', 'delegateId',
        'delivered', 'expiryTime', 'hasGift', 'id', 'network', 'requestHex',
        'revision', 'selectedIdentity', 'signedIn', 'systemId',
      ]);
      expect(savedJob(job.id).selectedIdentity).toEqual(user);
      expect(JSON.stringify(savedJob(job.id))).not.toContain('DONOR-WIF');
    });
  });
});

it('retries a failed wallet-card refresh before reporting the confirmation', async () => {
  const job = await approved();
  mockStatuses[GRANT_TX] = 'confirmed';
  const {refreshLinkedIdentityWallet} = require('../../identityManagement/unlinkAfterUpdate');
  refreshLinkedIdentityWallet.mockRejectedValueOnce(new Error('Card refresh failed'));
  await expect(reconcileAuthorizationJob(job.id)).rejects.toThrow('Card refresh failed');
  expect((await loadAuthorizationReview(job.id)).status).toBe(STATUS.WAITING);
  expect(await reconcileAuthorizationJob(job.id)).toMatchObject({status: STATUS.CONFIRMED});
  expect(refreshLinkedIdentityWallet).toHaveBeenCalledTimes(2);
});

it('stops every operation after a wallet switch', async () => {
  const job = await confirmed();
  const context = captureAuthorizationContext();
  mockState.authentication.sessionEpoch++;
  for (const operation of [
    () => approveAuthorization(job.id, {selectedIdentity: user}, context),
    () => reconcileAuthorizationJob(job.id, context),
    () => deliverAuthorizationResponse(job.id, context),
  ]) {
    await expect(operation()).rejects.toMatchObject({code: 'SESSION_CHANGED'});
  }
  expect(mockSign).not.toHaveBeenCalled();
});
