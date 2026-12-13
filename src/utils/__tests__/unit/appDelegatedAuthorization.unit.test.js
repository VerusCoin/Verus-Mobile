import {Buffer} from 'buffer';
import {authorizationIdentityTransaction} from '../../../../debug/fixtures/appAuthorizationIdentity';
import * as delegatedOperations from '../../appAuthorization/delegatedOperations';
import {ECPair, IdentitySignature, networks} from '@bitgo/utxo-lib';
import {
  VerusIdInterface,
  createAppAuthorizationRequest,
  createAppAuthorizationResponse,
} from 'verusid-ts-client';
import {
  AppEncryptionRequestDetails,
  AppAuthorizationOutcome,
  AppEncryptionRequestOrdinalVDXFObject,
  AuthenticationRequestDetails,
  AuthenticationRequestOrdinalVDXFObject,
  AuthenticationResponseOrdinalVDXFObject,
  AuthorizationCredential,
  AuthorizationStorageBindingCredential,
  BigNumber,
  CompactIAddressObject,
  DATA_TYPE_DEFINEDKEY,
  DELEGATOR_PROFILE_VDXF_KEY,
  DefinedKey,
  DataDescriptor,
  DataDescriptorKey,
  EHashTypes,
  GenericRequest,
  GenericResponse,
  IdentityUpdateRequestDetails,
  IdentityUpdateRequestOrdinalVDXFObject,
  RecipientConstraint,
  SaplingPaymentAddress,
  VerifiableSignatureData,
  VerusPayInvoiceDetails,
  VerusPayInvoiceDetailsOrdinalVDXFObject,
  deriveAppAuthorizationStorageManifest,
  getDataKey,
  toIAddress,
} from 'verus-typescript-primitives';
import {
  assertAppEncryptionAuthorization,
  assertDelegatedResponseRelease,
  findCurrentAppApproval,
  getStorageLoginResponse,
  assertPreparedAppEncryptionGrant,
  assertSignedRequestAuthorization,
  withAppEncryptionSigningKeys,
} from '../../deeplink/validator/appEncryptionAuthorization';
import {
  reviewIdentityUpdateNamespaces,
  signedUpdateNeedsDelegatorGrant,
} from '../../deeplink/handlers/identityUpdateNamespaces';
import {encryptGenericResponseDetails} from '../../deeplink/genericResponse/encryptGenericResponseDetails';
import {prepareGenericResponseForSigning} from '../../deeplink/genericResponse/prepareGenericResponseForSigning';
import {ensureGenericResponseSigner} from '../../deeplink/genericResponse/ensureGenericResponseSigner';
import {signGenericResponse} from '../../api/channels/vrpc/requests/signGenericResponse';

let mockState;
let mockClient;
let mockRemoteClient;
let mockOriginal;
let mockCurrent;
let mockApp;
let mockRecords;
let mockServiceData;
let mockCoins;
let mockRawTransactions;
const mockLoadCredentials = jest.fn();
const mockIndependent = jest.fn();
const mockFreshView = jest.fn();
const mockReadServiceData = jest.fn();
const mockEncryptData = jest.fn();
jest.mock('../../api/channels/dlight/requests/encrypt', () => ({
  encryptData: (...args) => mockEncryptData(...args),
}));
jest.mock('../../../store', () => ({getState: () => mockState}));
jest.mock('../../auth/authBox', () => ({
  requestPrivKey: jest.fn(),
  requestServiceStoredData: (...args) => mockReadServiceData(...args),
}));
jest.mock('../../CoinData/CoinDirectory', () => ({
  CoinDirectory: {
    getBasicCoinObj: id =>
      mockCoins[id] ||
      Object.values(mockCoins).find(coin => coin.system_id === id),
    findCoinObj: id =>
      mockCoins[id] ||
      Object.values(mockCoins).find(coin => coin.system_id === id),
  },
}));
jest.mock('../../vrpc/vrpcInterface', () => ({
  initEndpoint: jest.fn(),
  getVerusIdInterface: system => {
    const {VerusIdInterface} = jest.requireActual('verusid-ts-client');
    const rpc = mockRemoteClient?.interface.chain === system
      ? mockRemoteClient.interface
      : mockClient.interface;
    const client = new VerusIdInterface(
      rpc.chain,
      'https://example.invalid',
    );
    client.interface = rpc;
    return client;
  },
}));
jest.mock('../../api/channels/verusid/callCreators', () => ({
  getIdentity: (_, id, height) => mockClient.interface.getIdentity(id, height),
}));
jest.mock('../../api/channels/vrpc/requests/getSignatureInfo', () => ({
  getSignatureInfo: (system, id, signature) =>
    mockClient.getSignatureInfo(id, signature, system),
}));
jest.mock('../../api/channels/vrpc/requests/verifyGenericRequest', () => ({
  verifyGenericRequest: (coin, request, identity) =>
    mockClient.verifyGenericRequest(request, identity, coin.system_id),
}));
jest.mock('../../appAuthorization/credentials', () => ({
  loadAuthorizationCredentials: (...args) => mockLoadCredentials(...args),
  assertAuthorizationCredentialsCurrent: (...args) => mockFreshView(...args),
  assertAuthorizationCredentialsComplete:
    jest.requireActual('../../appAuthorization/credentials')
      .assertAuthorizationCredentialsComplete,
}));
jest.mock('../../appAuthorization/controls', () => ({
  ...jest.requireActual('../../appAuthorization/controls'),
  assertIndependentIdentityControl: (...args) => mockIndependent(...args),
}));

const systemID = toIAddress('VRSC', 'VRSC');
const delegateID = toIAddress('delegate', 'VRSC');
const appID = toIAddress('app', 'VRSC');
const user = {systemID, identityID: toIAddress('user', 'VRSC')};
const userKey = ECPair.fromPrivateKeyBuffer(
  Buffer.alloc(32, 1),
  networks.verus,
);
const originalKey = ECPair.fromPrivateKeyBuffer(
  Buffer.alloc(32, 2),
  networks.verus,
);
const retainedKey = ECPair.fromPrivateKeyBuffer(
  Buffer.alloc(32, 3),
  networks.verus,
);
const addedKey = ECPair.fromPrivateKeyBuffer(
  Buffer.alloc(32, 4),
  networks.verus,
);
const SIGNED_HEIGHT = 100;
const READ_HEIGHT = 200;
const now = () => Math.floor(Date.now() / 1000);
const revision = (id, keys, txid = '11'.repeat(32), blockheight = 90) => ({
  status: 'active',
  fullyqualifiedname: id === user.identityID ? 'user.VRSC@' : undefined,
  blockheight,
  txid,
  vout: 0,
  identity: {
    version: 3,
    flags: 0,
    identityaddress: id,
    systemid: systemID,
    primaryaddresses: keys.map(key => key.getAddress()),
    minimumsignatures: 1,
    recoveryauthority: id,
    revocationauthority: id,
    contentmultimap: {},
    parent: systemID,
  },
});

const credentialView = (
  candidate = user,
  records = mockRecords,
  parentID = systemID,
) => {
  const current = revision(candidate.identityID, [userKey]);
  current.systemID = candidate.systemID;
  current.identity.parent = parentID;
  return {
    identity: current,
    records,
    grants: records.filter(
      entry => entry.record instanceof AuthorizationCredential,
    ),
    storageBindings: [],
  };
};

const recordsFor = (
  candidate,
  changes = {},
  identities = mockRecords[0].identities,
) => [
  {
    record: new AuthorizationCredential({
      ...mockRecords[0].record.data,
      ...changes,
    }),
    identities,
    source: {...mockRecords[0].source, ...candidate},
  },
];

const signedRequest = (
  keys, recipientConstraints = [], delegatorSystemID, detail, signerID = delegateID, fields = {},
) => {
  const request = new GenericRequest({
    createdAt: new BigNumber(now()),
    salt: Buffer.alloc(32, 1),
    appOrDelegatorID: CompactIAddressObject.fromAddress(appID),
    delegatorSystemID,
    signature: new VerifiableSignatureData({
      version: VerifiableSignatureData.DEFAULT_VERSION,
      systemID: CompactIAddressObject.fromAddress(systemID),
      identityID: CompactIAddressObject.fromAddress(signerID),
    }),
    details: [
      recipientConstraints && new AuthenticationRequestOrdinalVDXFObject({
        data: new AuthenticationRequestDetails({
          expiryTime: new BigNumber(now() + 3600),
          ...(recipientConstraints.length ? {recipientConstraints} : {}),
        }),
      }),
      detail || new AppEncryptionRequestOrdinalVDXFObject({
        data: new AppEncryptionRequestDetails(),
      }),
    ].filter(Boolean),
    ...fields,
  });
  request.setSigned();
  const signatures = new IdentitySignature(
    networks.verus,
    2,
    EHashTypes.HASH_SHA256,
    SIGNED_HEIGHT,
    [],
    systemID,
    signerID,
  );
  keys.forEach(key =>
    signatures.signHashOffline(
      request.getDetailsIdentitySignatureHash(SIGNED_HEIGHT),
      key,
    ),
  );
  const bytes = Buffer.alloc(7 + 66 * keys.length);
  signatures.toBuffer(bytes);
  request.signature.signatureAsVch = bytes;
  return request;
};

const invoice = () => {
  const data = new VerusPayInvoiceDetails({requestedcurrencyid: systemID});
  data.setFlags({acceptsAnyAmount: true, acceptsAnyDestination: true});
  return new VerusPayInvoiceDetailsOrdinalVDXFObject({data});
};

beforeEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  mockCoins = {
    VRSC: {
      id: 'VRSC',
      system_id: systemID,
      testnet: false,
      bitgojs_network_key: 'verus',
      vrpc_endpoints: ['https://example.invalid'],
    },
  };
  mockServiceData = {linked_ids: {VRSC: {[user.identityID]: 'user@'}}};
  mockReadServiceData.mockImplementation(async () =>
    JSON.parse(JSON.stringify(mockServiceData)),
  );
  mockState = {
    // Delegated grants are only honoured with Experimental deeplinks on.
    settings: {generalWalletSettings: {enableExperimentalGenericRequests: true}},
    authentication: {
      sessionEpoch: 1,
      signedIn: true,
      activeAccount: {
        accountHash: 'profile',
        keys: {
          VRSC: {
            vrpc: {
              pubKey: userKey.getPublicKeyBuffer().toString('hex'),
              encryptedPrivKey: 'encrypted',
            },
          },
        },
      },
    },
  };
  mockOriginal = revision(delegateID, [originalKey, retainedKey]);
  mockCurrent = revision(
    delegateID,
    [retainedKey, addedKey],
    '22'.repeat(32),
    110,
  );
  const original = authorizationIdentityTransaction(mockOriginal, 'delegate');
  const app = authorizationIdentityTransaction(
    revision(appID, [addedKey]),
    'app',
  );
  mockOriginal = original.revision;
  mockApp = app.revision;
  mockRawTransactions = new Map([
    [mockOriginal.txid, original.transaction],
    [mockApp.txid, app.transaction],
  ]);
  const userRevision = revision(user.identityID, [userKey]);
  mockClient = new VerusIdInterface(systemID, 'https://example.invalid');
  mockRemoteClient = null;
  mockClient.interface.getInfo = jest.fn(async () => ({
    result: {chainid: systemID, blocks: READ_HEIGHT, longestchain: READ_HEIGHT},
  }));
  mockClient.interface.getBlock = jest.fn(async height => ({
    result: {
      height: Number(height),
      confirmations: 1,
      hash: '44'.repeat(32),
      time: now(),
    },
  }));
  mockClient.interface.getIdentity = jest.fn(async (id, height) => ({
    result:
      id === delegateID
        ? height == null
          ? mockCurrent
          : mockOriginal
        : id === appID
        ? mockApp
        : revision(id, [userKey]),
  }));
  mockClient.interface.getRawTransaction = jest.fn(async (txid, verbose) => ({
    result: verbose
      ? mockRawTransactions.get(txid)
      : mockRawTransactions.get(txid)?.hex,
    error: mockRawTransactions.has(txid)
      ? null
      : {message: 'Missing transaction'},
  }));
  mockClient.interface.getIdentityContent = jest.fn(async () => ({
    result: {...mockApp, fromheight: 0, toheight: READ_HEIGHT},
  }));
  const grant = new AuthorizationCredential({
    version: new BigNumber(1),
    flags: new BigNumber(0),
    grantID: '55'.repeat(32),
    delegateSystemID: systemID,
    delegateRevision: {txid: mockOriginal.txid, vout: 0},
    delegatorRevision: {
      txid: mockApp.txid,
      vout: mockApp.vout,
    },
  });
  mockRecords = [
    {
      record: grant,
      identities: {
        appID,
        delegateID,
        delegate: {...mockOriginal, systemID},
        delegator: {...mockApp, systemID},
      },
      source: {
        ...user,
        outerKey: toIAddress('bucket', 'VRSC'),
        storedValue: Buffer.from('0102', 'hex'),
      },
    },
  ];
  mockLoadCredentials.mockImplementation(async candidate =>
    credentialView(candidate),
  );
  mockFreshView.mockResolvedValue(userRevision);
  mockIndependent.mockImplementation(async (_, __, signKey) => {
    if (signKey) signKey(userKey);
    return userRevision;
  });
});

it('rechecks the effective grant for a prepared response after its request expires', async () => {
  const request = signedRequest([retainedKey]);
  const grant = mockRecords[0].record;
  jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * 60 * 60 * 1000);

  await expect(assertPreparedAppEncryptionGrant(request, user, {}))
    .resolves.toEqual(grant);

  mockRecords = [];
  await expect(assertPreparedAppEncryptionGrant(request, user, {}))
    .rejects.toThrow(/no current app approval/i);
});

it.each(['delegate', 'app'])('withholds a prepared key when the %s signing authority changes', async who => {
  const request = signedRequest([retainedKey]);
  if (who === 'delegate') mockCurrent = revision(delegateID, [addedKey], '22'.repeat(32), 110);
  else mockApp = revision(appID, [userKey], '33'.repeat(32), 110);

  await expect(assertPreparedAppEncryptionGrant(request, user, {}))
    .rejects.toThrow(/no current app approval/i);
});

describe('an authorization request from an instance that is already approved', () => {
  // The handshake an app sends whether or not this wallet has seen it before.
  const handshake = (keys = [retainedKey], options = {}) => {
    const request = createAppAuthorizationRequest({
      appID,
      delegate: {systemID, identityID: delegateID},
      requestID: toIAddress('request', 'VRSC'),
      createdAt: new BigNumber(now()),
      expiryTime: new BigNumber(now() + 3600),
      salt: Buffer.alloc(32, 2),
      encryptResponseToAddress: new SaplingPaymentAddress({
        d: Buffer.alloc(11, 3),
        pkD: Buffer.alloc(32, 4),
      }),
      ...options,
    });
    request.setSigned();
    const signatures = new IdentitySignature(
      networks.verus, 2, EHashTypes.HASH_SHA256, SIGNED_HEIGHT, [], systemID, delegateID,
    );
    keys.forEach(key =>
      signatures.signHashOffline(
        request.getDetailsIdentitySignatureHash(SIGNED_HEIGHT),
        key,
      ),
    );
    const bytes = Buffer.alloc(7 + 66 * keys.length);
    signatures.toBuffer(bytes);
    request.signature.signatureAsVch = bytes;
    return request;
  };
  const grantID = '55'.repeat(32);

  it('finds the approval the user already holds, with the storage it shares', async () => {
    const request = handshake();
    await expect(findCurrentAppApproval(request, user, {})).resolves.toEqual({
      grantID,
      storageIdentities: [],
    });

    const {record: grant, source} = mockRecords[0];
    const storageID = toIAddress('storage', 'VRSC');
    const binding = new AuthorizationStorageBindingCredential({
      version: AuthorizationStorageBindingCredential.VERSION_CURRENT,
      grantID, relationshipIndex: 0, storageID, storageSystemID: systemID,
    });
    grant.data.flags = AuthorizationCredential.FLAG_CONTAINS_STORAGE_BINDINGS;
    grant.data.storageManifestHash = deriveAppAuthorizationStorageManifest([binding]);
    mockRecords.push({record: binding, source});
    const storageControl = jest
      .spyOn(require('../../appAuthorization/controls'), 'assertAuthorizationStorageControl')
      .mockResolvedValue(true);

    await expect(findCurrentAppApproval(request, user, {})).resolves.toEqual({
      grantID,
      storageIdentities: [{identityID: storageID, systemID}],
    });

    // Storage the wallet no longer controls cannot be reported as shared.
    storageControl.mockRejectedValue(new Error('Storage control changed.'));
    await expect(findCurrentAppApproval(request, user, {})).resolves.toBeNull();
  });

  it('has no deadline of its own: the caller decides whether an expired request is answered', async () => {
    const request = handshake();
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * 60 * 60 * 1000);
    await expect(findCurrentAppApproval(request, user, {})).resolves.toMatchObject({grantID});
  });

  it.each([
    ['the instance was removed', () => { mockRecords = []; }],
    ['the delegate no longer holds the approved key', () => {
      mockCurrent = revision(delegateID, [addedKey], '22'.repeat(32), 110);
    }],
    ['the app signing authority changed', () => {
      mockApp = revision(appID, [userKey], '33'.repeat(32), 110);
    }],
    ['the approval belongs to another identity', () => {
      mockRecords = recordsFor({...user, identityID: toIAddress('someone', 'VRSC')});
    }],
  ])('finds none when %s', async (_reason, change) => {
    const request = handshake();
    change();
    await expect(findCurrentAppApproval(request, user, {})).resolves.toBeNull();
  });

  it('finds none for a request signed by a key the user never approved', async () => {
    // The added key signs for the delegate today, but was not approved.
    await expect(findCurrentAppApproval(handshake([addedKey]), user, {}))
      .resolves.toBeNull();
    await expect(findCurrentAppApproval(handshake([userKey]), user, {}))
      .resolves.toBeNull();
  });

  it('keeps the request’s signed recipient constraints', async () => {
    const other = toIAddress('someone', 'VRSC');
    const request = handshake([retainedKey], {
      recipientConstraints: [RecipientConstraint.requiredIDFromAddress(other)],
    });
    await expect(findCurrentAppApproval(request, user, {})).resolves.toBeNull();
  });

  it('fails instead of reporting no approval when the credentials cannot all be read', async () => {
    mockLoadCredentials.mockImplementation(async candidate => ({
      ...credentialView(candidate),
      source: candidate,
      unreadable: [{index: 2, stage: 'decryption', reason: 'wrong key'}],
    }));
    await expect(findCurrentAppApproval(handshake(), user, {})).rejects.toThrow('could not be read');
  });

  it('requires a signed delegated request, a user and experimental requests', async () => {
    const request = handshake();
    await expect(findCurrentAppApproval(request, null, {})).rejects.toThrow('Select a signing identity');
    await expect(findCurrentAppApproval(new GenericRequest({details: []}), user, {}))
      .rejects.toThrow('signed delegated request');

    mockState.settings.generalWalletSettings.enableExperimentalGenericRequests = false;
    await expect(findCurrentAppApproval(request, user, {})).rejects.toThrow(/experimental and disabled/);
    expect(mockLoadCredentials).not.toHaveBeenCalled();
  });
});

describe('release of a saved delegated response', () => {
  const NOT_AUTHORIZED = 'This app instance is no longer authorized. The saved response was not sent.';
  // A delegated request with no encryption detail and no storage lookup.
  const paymentRequest = () => signedRequest([retainedKey], [], undefined, invoice());

  it('releases while the grant exists, including after the request expires', async () => {
    const request = paymentRequest();
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * 60 * 60 * 1000);
    await expect(assertDelegatedResponseRelease(request, user, {}))
      .resolves.toEqual(mockRecords[0].record);
  });

  it('blocks once the app instance is revoked', async () => {
    mockRecords = [];
    await expect(assertDelegatedResponseRelease(paymentRequest(), user, {}))
      .rejects.toMatchObject({message: NOT_AUTHORIZED, code: 'APP_INSTANCE_NOT_AUTHORIZED'});
  });

  it.each(['delegate', 'app'])('blocks when the %s signing authority no longer covers the request', async who => {
    if (who === 'delegate') mockCurrent = revision(delegateID, [addedKey], '22'.repeat(32), 110);
    else mockApp = revision(appID, [userKey], '33'.repeat(32), 110);
    await expect(assertDelegatedResponseRelease(paymentRequest(), user, {})).rejects.toThrow(NOT_AUTHORIZED);
  });

  it('blocks a rescanned request whose signature was not produced by the approved delegate keys', async () => {
    // Same bytes, signed by a key outside the delegate's authority.
    await expect(
      assertDelegatedResponseRelease(signedRequest([userKey], [], undefined, invoice()), user, {}),
    ).rejects.toThrow(NOT_AUTHORIZED);
  });

  it('blocks another user and any delegated release while experimental requests are disabled', async () => {
    await expect(assertDelegatedResponseRelease(paymentRequest(), {...user, identityID: appID}, {}))
      .rejects.toThrow();
    await expect(assertDelegatedResponseRelease(paymentRequest(), null, {})).rejects.toThrow(NOT_AUTHORIZED);

    mockState.settings.generalWalletSettings.enableExperimentalGenericRequests = false;
    await expect(assertDelegatedResponseRelease(paymentRequest(), user, {}))
      .rejects.toThrow(/experimental and disabled/);
  });
});

describe('delegated grants with experimental requests disabled', () => {
  beforeEach(() => {
    mockState.settings.generalWalletSettings.enableExperimentalGenericRequests = false;
  });

  it.each([
    ['authentication', () => signedRequest([retainedKey], [], undefined, invoice())],
    ['invoice-only', () => signedRequest([retainedKey], null, undefined, invoice())],
    ['storage login', () => signedStorageLogin()],
  ])('does not honour a delegated %s request through a grant', async (_, build) => {
    const request = build();
    await expect(assertSignedRequestAuthorization(request)).rejects.toThrow(/experimental and disabled/);
    await expect(assertSignedRequestAuthorization(request, {}, user)).rejects.toThrow(/experimental and disabled/);
    await expect(withAppEncryptionSigningKeys(request, user, {executionStep: 'response'}, () => {}))
      .rejects.toThrow(/experimental and disabled/);
    expect(mockLoadCredentials).not.toHaveBeenCalled();
  });

  it('does not answer a storage lookup', async () => {
    await expect(getStorageLoginResponse(signedStorageLogin(), user, {})).rejects.toThrow(/experimental and disabled/);
  });
});

it('admits an external app only after finding a verified grant in a linked identity', async () => {
  const result = await assertSignedRequestAuthorization(
    signedRequest([retainedKey]),
  );
  expect(result).toMatchObject({delegated: true, appScopeID: appID});
  expect(result.requiresDelegatedAuthorization).toBeUndefined();
  expect(result.selectedIdentity).toBeUndefined();
  expect(result.user).toBeUndefined();
  expect(mockLoadCredentials).toHaveBeenCalledWith(user, expect.anything());
  expect(mockIndependent).toHaveBeenCalled();
});

const signedStorageLogin = () => {
  const requestID = CompactIAddressObject.fromAddress(toIAddress('login', 'VRSC'));
  const authentication = new AuthenticationRequestOrdinalVDXFObject({
    data: new AuthenticationRequestDetails({
      flags: AuthenticationRequestDetails.FLAG_RETURN_STORAGE_IDENTITIES,
      requestID,
      expiryTime: new BigNumber(now() + 3600),
    }),
  });
  return signedRequest([retainedKey], null, undefined, authentication, delegateID, {
    requestID,
    encryptResponseToAddress: new SaplingPaymentAddress({d: Buffer.alloc(11, 1), pkD: Buffer.alloc(32, 2)}),
  });
};

it('answers a basic storage lookup from the selected linked user’s current grant', async () => {
  const request = signedStorageLogin();
  // An approved identity without bindings reports an explicit empty list.
  const response = await getStorageLoginResponse(request, user, {});
  expect(response.toJson().storageidentities).toEqual([]);
  expect(response.requestID.toIAddress()).toBe(request.requestID.toIAddress());

  await expect(getStorageLoginResponse(request, {...user, identityID: appID}, {})).rejects.toThrow();
  mockRecords = [];
  await expect(getStorageLoginResponse(request, user, {})).rejects.toThrow(/current app approval/);
});

it('returns a storage location through Mobile signing and SDK login verification', async () => {
  const request = signedStorageLogin();
  const {record: grant, source} = mockRecords[0];
  const storageID = toIAddress('storage', 'VRSC');
  const binding = new AuthorizationStorageBindingCredential({
    version: AuthorizationStorageBindingCredential.VERSION_CURRENT,
    grantID: grant.data.grantID, relationshipIndex: 0, storageID, storageSystemID: systemID,
  });
  grant.data.flags = AuthorizationCredential.FLAG_CONTAINS_STORAGE_BINDINGS;
  grant.data.storageManifestHash = deriveAppAuthorizationStorageManifest([binding]);
  mockRecords.push({record: binding, source});
  jest.spyOn(require('../../appAuthorization/controls'), 'assertAuthorizationStorageControl').mockResolvedValue(true);

  const response = new GenericResponse({details: [
    new AuthenticationResponseOrdinalVDXFObject({data: await getStorageLoginResponse(request, user, {})}),
  ]});
  ensureGenericResponseSigner({response, ...user});
  const decrypt = await encryptTestReply(request, response);
  prepareGenericResponseForSigning({request, response});
  const signed = await signGenericResponse(mockCoins.VRSC, response, {request, assertActive: () => {}});

  const received = new GenericResponse({details: [], requestDelegateSystemID: systemID});
  received.fromBuffer(signed.toBuffer());
  await expect(mockClient.verifyAuthenticationStorageResponse(received, request, decrypt))
    .resolves.toEqual([{identityID: storageID, systemID}]);
});

it('verifies a remote app on its selected chain and requires the grant for that chain', async () => {
  const remoteSystem = toIAddress('remote-chain', 'VRSC');
  mockCoins.REMOTE = {...mockCoins.VRSC, id: 'REMOTE', system_id: remoteSystem};
  mockRemoteClient = new VerusIdInterface(remoteSystem, 'https://remote.invalid');
  const remote = mockRemoteClient.interface;
  remote.getInfo = jest.fn(async () => ({
    result: {chainid: remoteSystem, blocks: READ_HEIGHT, longestchain: READ_HEIGHT},
  }));
  remote.getIdentity = jest.fn(async () => ({result: mockApp}));
  remote.getIdentityContent = jest.fn(async () => ({
    result: {...mockApp, fromheight: 0, toheight: READ_HEIGHT},
  }));
  remote.getRawTransaction = mockClient.interface.getRawTransaction;
  remote.getBlock = mockClient.interface.getBlock;
  const request = signedRequest([retainedKey], [], remoteSystem, invoice());
  await expect(assertAppEncryptionAuthorization(request, user)).rejects.toThrow(/No current app approval/);

  mockRecords = recordsFor(user, {delegatorSystemID: remoteSystem});
  await expect(assertAppEncryptionAuthorization(request, user)).resolves.toMatchObject({delegated: true});
  expect(remote.getIdentityContent).toHaveBeenCalled();
  expect(mockClient.interface.getIdentityContent).not.toHaveBeenCalled();

  const channel = signedRequest([retainedKey], [], remoteSystem);
  await expect(assertSignedRequestAuthorization(channel)).rejects.toThrow('on the same system');
  await expect(assertAppEncryptionAuthorization(channel, user)).rejects.toThrow('on the same system');
});

it.each(['no linked identity', 'no matching grant'])(
  'rejects profile-level admission with %s',
  async missing => {
    if (missing === 'no linked identity') mockServiceData.linked_ids = {};
    else mockRecords = [];

    await expect(
      assertSignedRequestAuthorization(signedRequest([retainedKey])),
    ).rejects.toThrow(/approv|authoriz|linked/i);
  },
);

it('skips an unrelated first identity and verifies the later matching grant', async () => {
  const first = {...user, identityID: toIAddress('first', 'VRSC')};
  mockServiceData.linked_ids.VRSC = {
    [first.identityID]: 'first@',
    [user.identityID]: 'user@',
  };
  mockLoadCredentials.mockImplementation(async candidate =>
    candidate.identityID === first.identityID
      ? credentialView(
          first,
          recordsFor(
            first,
            {},
            {
              ...mockRecords[0].identities,
              appID: toIAddress('other-app', 'VRSC'),
            },
          ),
        )
      : credentialView(user),
  );
  const verify = jest.spyOn(
    VerusIdInterface.prototype,
    'verifyDelegatedGenericRequest',
  );

  await expect(
    assertSignedRequestAuthorization(signedRequest([retainedKey])),
  ).resolves.toMatchObject({delegated: true});
  expect(
    mockLoadCredentials.mock.calls.map(([candidate]) => candidate),
  ).toEqual([first, user]);
  expect(verify).toHaveBeenCalledTimes(1);
  expect(verify.mock.calls[0][1].user).toEqual(user);
});

it('continues past an invalid matching grant without combining candidates', async () => {
  const first = {...user, identityID: toIAddress('first', 'VRSC')};
  const invalid = recordsFor(first, {
    delegateRevision: {txid: '66'.repeat(32), vout: 0},
  });
  mockServiceData.linked_ids.VRSC = {
    [first.identityID]: 'first@',
    [user.identityID]: 'user@',
  };
  mockLoadCredentials.mockImplementation(async candidate =>
    candidate.identityID === first.identityID
      ? credentialView(first, invalid)
      : credentialView(user),
  );
  const verify = jest.spyOn(
    VerusIdInterface.prototype,
    'verifyDelegatedGenericRequest',
  );

  await expect(
    assertSignedRequestAuthorization(signedRequest([retainedKey])),
  ).resolves.toMatchObject({delegated: true});
  expect(verify).toHaveBeenCalledTimes(2);
  expect(verify.mock.calls.map(([, options]) => options.user)).toEqual([
    first,
    user,
  ]);
  for (const [, options] of verify.mock.calls) {
    expect(options.records).toHaveLength(1);
    expect(options.records[0].source.identityID).toBe(options.user.identityID);
  }
});

it('continues past an unavailable linked identity without accepting its unreadable data', async () => {
  const first = {...user, identityID: toIAddress('first', 'VRSC')};
  mockServiceData.linked_ids.VRSC = {
    [first.identityID]: 'first@',
    [user.identityID]: 'user@',
  };
  mockLoadCredentials.mockImplementation(async candidate => {
    if (candidate.identityID === first.identityID)
      throw new Error('Identity unavailable');
    return credentialView(user);
  });

  await expect(
    assertSignedRequestAuthorization(signedRequest([retainedKey])),
  ).resolves.toMatchObject({delegated: true});
  expect(mockLoadCredentials).toHaveBeenCalledTimes(2);
});

it('does not authorize an explicitly selected U through another linked user’s grant', async () => {
  const selected = {...user, identityID: toIAddress('selected', 'VRSC')};
  mockServiceData.linked_ids.VRSC[selected.identityID] = 'selected@';
  mockLoadCredentials.mockImplementation(async candidate =>
    candidate.identityID === selected.identityID
      ? credentialView(selected, [])
      : credentialView(user),
  );

  await expect(
    assertAppEncryptionAuthorization(signedRequest([retainedKey], [], undefined, invoice()), selected),
  ).rejects.toThrow(/approv|authoriz|linked/i);
  expect(
    mockLoadCredentials.mock.calls.map(([candidate]) => candidate),
  ).toEqual([selected]);
});

it('rejects a grant sourced from a different U even when its app and delegate match', async () => {
  const another = {...user, identityID: toIAddress('another', 'VRSC')};
  mockLoadCredentials.mockResolvedValue(
    credentialView(user, recordsFor(another)),
  );

  await expect(
    assertSignedRequestAuthorization(signedRequest([retainedKey])),
  ).rejects.toThrow(/approv|authoriz|linked/i);
});

it('skips testnet identities but permits U on a different supported mainnet system', async () => {
  const other = {
    identityID: toIAddress('other-user', 'VRSC'),
    systemID: toIAddress('other-chain', 'VRSC'),
  };
  mockCoins.TEST = {...mockCoins.VRSC, id: 'TEST', testnet: true};
  mockCoins.OTHER = {...mockCoins.VRSC, id: 'OTHER', system_id: other.systemID};
  mockServiceData.linked_ids = {
    TEST: {[user.identityID]: 'test-user@'},
    OTHER: {[other.identityID]: 'other-user@'},
  };
  mockLoadCredentials.mockResolvedValue(
    credentialView(other, recordsFor(other), other.systemID),
  );

  await expect(
    assertSignedRequestAuthorization(signedRequest([retainedKey])),
  ).resolves.toMatchObject({delegated: true});
  expect(
    mockLoadCredentials.mock.calls.map(([candidate]) => candidate),
  ).toEqual([other]);
});

it('filters explicit recipient ID and system constraints before reading credential buckets', async () => {
  const otherSystem = toIAddress('other-chain', 'VRSC');
  const deniedIdentity = toIAddress('denied', 'VRSC');
  mockCoins.OTHER = {...mockCoins.VRSC, id: 'OTHER', system_id: otherSystem};
  mockServiceData.linked_ids = {
    OTHER: {[user.identityID]: 'other-chain-user@'},
    VRSC: {[deniedIdentity]: 'denied@', [user.identityID]: 'user@'},
  };
  const request = signedRequest(
    [retainedKey],
    [
      RecipientConstraint.requiredIDFromAddress(user.identityID),
      RecipientConstraint.requiredSystemFromAddress(systemID),
    ],
  );

  await expect(
    assertSignedRequestAuthorization(request),
  ).resolves.toMatchObject({
    delegated: true,
  });
  expect(
    mockLoadCredentials.mock.calls.map(([candidate]) => candidate),
  ).toEqual([user]);
});

it('checks parent constraints against each current credential identity before grant verification', async () => {
  const first = {...user, identityID: toIAddress('first', 'VRSC')};
  const requiredParent = toIAddress('required-parent', 'VRSC');
  mockServiceData.linked_ids.VRSC = {
    [first.identityID]: 'first@',
    [user.identityID]: 'user@',
  };
  mockLoadCredentials.mockImplementation(async candidate =>
    candidate.identityID === first.identityID
      ? credentialView(first, recordsFor(first))
      : credentialView(user, mockRecords, requiredParent),
  );
  mockIndependent.mockResolvedValue(
    credentialView(user, mockRecords, requiredParent).identity,
  );
  const verify = jest.spyOn(
    VerusIdInterface.prototype,
    'verifyDelegatedGenericRequest',
  );
  const request = signedRequest(
    [retainedKey],
    [RecipientConstraint.requiredParentFromAddress(requiredParent)],
  );

  await expect(
    assertSignedRequestAuthorization(request),
  ).resolves.toMatchObject({
    delegated: true,
  });
  expect(verify).toHaveBeenCalledTimes(1);
  expect(verify.mock.calls[0][1].user).toEqual(user);
});

it('rejects a parent constraint that stops matching during the final control check', async () => {
  const requiredParent = toIAddress('required-parent', 'VRSC');
  mockLoadCredentials.mockResolvedValue(
    credentialView(user, mockRecords, requiredParent),
  );
  const request = signedRequest(
    [retainedKey],
    [RecipientConstraint.requiredParentFromAddress(requiredParent)],
  );

  await expect(assertSignedRequestAuthorization(request)).rejects.toThrow(
    /No linked identity/,
  );
});

it('deduplicates the same linked U stored under a coin name and system address', async () => {
  mockServiceData.linked_ids[systemID] = {[user.identityID]: 'user@'};
  mockRecords = [];

  await expect(
    assertSignedRequestAuthorization(signedRequest([retainedKey])),
  ).rejects.toThrow(/No linked identity/);
  expect(mockLoadCredentials).toHaveBeenCalledTimes(1);
});

it('does not admit a grant after its candidate U is unlinked during discovery', async () => {
  mockLoadCredentials.mockImplementation(async () => {
    mockServiceData.linked_ids = {};
    return credentialView(user);
  });

  await expect(
    assertSignedRequestAuthorization(signedRequest([retainedKey])),
  ).rejects.toThrow(/approv|authoriz|linked|changed/i);
});

it.each(['profile', 'network', 'request'])(
  'aborts discovery when the %s changes during credential loading',
  async changed => {
    const request = signedRequest([retainedKey]);
    mockLoadCredentials.mockImplementation(async () => {
      if (changed === 'profile') mockState.authentication.sessionEpoch += 1;
      else if (changed === 'network')
        mockState.authentication.activeAccount.testnetOverrides = {
          VRSC: 'VRSCTEST',
        };
      else request.salt = Buffer.alloc(32, 9);
      return credentialView(user);
    });

    await expect(
      assertSignedRequestAuthorization(request),
    ).rejects.toMatchObject({
      code: 'SESSION_CHANGED',
    });
  },
);

it('retains self-controlled scope admission without needing any linked grant', async () => {
  mockOriginal = revision(delegateID, [userKey]);
  mockCurrent = revision(delegateID, [userKey], '22'.repeat(32), 110);
  mockServiceData.linked_ids = {};
  require('../../auth/authBox').requestPrivKey.mockResolvedValue(
    userKey.toWIF(),
  );

  await expect(
    assertSignedRequestAuthorization(signedRequest([userKey])),
  ).resolves.toMatchObject({appScopeID: appID});
  expect(mockLoadCredentials).not.toHaveBeenCalled();
  expect(mockReadServiceData).not.toHaveBeenCalled();
});

it('allows a self-controlled invoice-only payment without a response signer', async () => {
  mockOriginal = revision(delegateID, [userKey]);
  mockCurrent = revision(delegateID, [userKey], '22'.repeat(32), 110);
  require('../../auth/authBox').requestPrivKey.mockResolvedValue(userKey.toWIF());
  const request = signedRequest([userKey], null, undefined, invoice());
  expect(request.details).toHaveLength(1);

  await expect(assertSignedRequestAuthorization(request, {
    executionStep: 'payment:0:transfer',
  })).resolves.toMatchObject({appScopeID: appID});
  expect(mockLoadCredentials).not.toHaveBeenCalled();
});

it('requires a selected user to spend through a grant even after successful admission', async () => {
  const request = signedRequest([retainedKey], [], undefined, invoice());
  const payment = {executionStep: 'payment:1:transfer', executionReceipt: {txid: 'aa'.repeat(32)}};
  const operation = {id: 'reserved-payment'};
  const reserve = jest.spyOn(delegatedOperations, 'reserveDelegatedExecution').mockResolvedValue(operation);
  const record = jest.spyOn(delegatedOperations, 'recordDelegatedTransaction').mockResolvedValue();

  await expect(assertSignedRequestAuthorization(request)).resolves.toMatchObject({delegated: true});
  await expect(assertSignedRequestAuthorization(request, payment)).rejects.toThrow('Select the authorizing user identity');
  expect(reserve).not.toHaveBeenCalled();

  await expect(assertSignedRequestAuthorization(request, payment, user)).resolves.toMatchObject({delegated: true});
  expect(record).toHaveBeenCalledWith(operation, payment.executionStep, payment.executionReceipt);
});

it('accepts a retained original key and signs only after the final complete-grant verifier', async () => {
  const events = [];
  const verify = VerusIdInterface.prototype.verifyDelegatedGenericRequest;
  jest
    .spyOn(VerusIdInterface.prototype, 'verifyDelegatedGenericRequest')
    .mockImplementation(async function (...args) {
      const valid = await verify.apply(this, args);
      events.push('verified');
      return valid;
    });
  await expect(
    withAppEncryptionSigningKeys(signedRequest([retainedKey]), user, {}, () =>
      events.push('signed'),
    ),
  ).resolves.toMatchObject({delegated: true, appScopeID: appID});
  expect(events).toEqual(['verified', 'signed']);
  expect(mockIndependent).toHaveBeenCalledTimes(2);
});

it('reuses credential loading control before the final current-user check when no signature is needed', async () => {
  await expect(
    assertAppEncryptionAuthorization(signedRequest([retainedKey]), user),
  ).resolves.toMatchObject({delegated: true});
  expect(mockLoadCredentials).toHaveBeenCalledTimes(1);
  expect(mockIndependent).toHaveBeenCalledTimes(1);
  expect(mockFreshView).toHaveBeenCalled();
});

it('accepts a response identity with wallet primary control and external recovery and revocation', async () => {
  const recoveryID = toIAddress('external-recovery', 'VRSC');
  const revocationID = toIAddress('external-revocation', 'VRSC');
  const getIdentity = mockClient.interface.getIdentity.getMockImplementation();
  mockClient.interface.getIdentity.mockImplementation(async (id, height) => {
    if (id === recoveryID || id === revocationID) {
      return {result: revision(id, [addedKey])};
    }

    const response = await getIdentity(id, height);
    if (id === user.identityID) {
      return {
        result: {
          ...response.result,
          identity: {
            ...response.result.identity,
            recoveryauthority: recoveryID,
            revocationauthority: revocationID,
          },
        },
      };
    }
    return response;
  });

  // Exercise the real wallet-control check, not the normal fixture stub. U can
  // store approval and sign a response without owning its external R/C keys.
  mockIndependent.mockImplementation(
    jest.requireActual('../../appAuthorization/controls')
      .assertIndependentIdentityControl,
  );
  const {requestPrivKey} = require('../../auth/authBox');
  requestPrivKey.mockResolvedValue(userKey.toWIF());
  const sign = jest.fn();

  await expect(
    withAppEncryptionSigningKeys(signedRequest([retainedKey]), user, {}, sign),
  ).resolves.toMatchObject({delegated: true, appScopeID: appID});
  expect(sign).toHaveBeenCalledTimes(1);
  expect(sign.mock.calls[0][0].getPublicKeyBuffer()).toEqual(
    userKey.getPublicKeyBuffer(),
  );
  expect(
    mockClient.interface.getIdentity.mock.calls.some(
      ([id]) => id === recoveryID || id === revocationID,
    ),
  ).toBe(false);
});

it('rejects the disjoint original/current signer-subset attack without releasing a signature', async () => {
  const callback = jest.fn();
  await expect(
    withAppEncryptionSigningKeys(
      signedRequest([originalKey, addedKey]),
      user,
      {},
      callback,
    ),
  ).rejects.toThrow(/No current app approval/);
  expect(callback).not.toHaveBeenCalled();
});

it('rejects a deleted grant without falling back to self-controlled or unscoped processing', async () => {
  const request = signedRequest([retainedKey]);
  await expect(
    assertAppEncryptionAuthorization(request, user),
  ).resolves.toMatchObject({delegated: true});
  mockRecords = [];
  await expect(assertAppEncryptionAuthorization(request, user)).rejects.toThrow(
    /No current app approval/,
  );
});

it.each(['discovery', 'selected user'])(
  'rejects a future delegator profile during %s despite an existing grant',
  async path => {
    mockApp.identity.contentmultimap[DELEGATOR_PROFILE_VDXF_KEY.vdxfid] = null;
    await expect(
      path === 'discovery'
        ? assertSignedRequestAuthorization(signedRequest([retainedKey]))
        : assertAppEncryptionAuthorization(signedRequest([retainedKey]), user),
    ).rejects.toMatchObject({code: 'UNSUPPORTED_DELEGATOR_PROFILE'});
    expect(mockLoadCredentials).not.toHaveBeenCalled();
  },
);

it.each([false, true])(
  'verifies the authorization handshake without a prior grant, with selected profile: %s',
  async profileSelected => {
    const request = createAppAuthorizationRequest({
      appID,
      delegate: {systemID, identityID: delegateID},
      requestID: toIAddress('request', 'VRSC'),
      createdAt: new BigNumber(now()),
      expiryTime: new BigNumber(now() + 3600),
      salt: Buffer.alloc(32, 2),
      appEncryption: false,
      encryptResponseToAddress: new SaplingPaymentAddress({
        d: Buffer.alloc(11, 3),
        pkD: Buffer.alloc(32, 4),
      }),
    });
    await mockClient.signGenericRequest(
      request,
      retainedKey.toWIF(),
      mockOriginal,
      SIGNED_HEIGHT,
    );
    mockServiceData.linked_ids = {};
    mockRecords = [];
    if (!profileSelected) mockState.authentication.activeAccount = null;
    await expect(
      assertSignedRequestAuthorization(request),
    ).resolves.toMatchObject({handshake: true});
    expect(mockLoadCredentials).not.toHaveBeenCalled();
    expect(mockIndependent).not.toHaveBeenCalled();
    expect(mockReadServiceData).not.toHaveBeenCalled();
  },
);

it('reports a confirmed handshake after its deadline only when the caller allows it', async () => {
  const request = createAppAuthorizationRequest({
    appID,
    delegate: {systemID, identityID: delegateID},
    requestID: toIAddress('request', 'VRSC'),
    createdAt: new BigNumber(now()),
    expiryTime: new BigNumber(now() + 3600),
    salt: Buffer.alloc(32, 2),
    appEncryption: false,
    encryptResponseToAddress: new SaplingPaymentAddress({
      d: Buffer.alloc(11, 3),
      pkD: Buffer.alloc(32, 4),
    }),
  });
  await mockClient.signGenericRequest(
    request,
    retainedKey.toWIF(),
    mockOriginal,
    SIGNED_HEIGHT,
  );
  // The signing block keeps its time while the wallet's clock passes the deadline.
  const signedAt = now();
  const getBlock = mockClient.interface.getBlock.getMockImplementation();
  mockClient.interface.getBlock.mockImplementation(async height => {
    const block = await getBlock(height);
    return {result: {...block.result, time: signedAt}};
  });
  jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * 60 * 60 * 1000);

  await expect(assertSignedRequestAuthorization(request, {}, user)).rejects.toThrow();
  // The response to a grant that confirmed late is still signed.
  await expect(
    assertSignedRequestAuthorization(request, {grantConfirmed: true}, user),
  ).resolves.toMatchObject({handshake: true});

  // Only the deadline is waived: a delegate that no longer signs is refused.
  mockClient.interface.getIdentity.mockImplementation(async () => ({
    result: {
      ...mockOriginal,
      identity: {
        ...mockOriginal.identity,
        primaryaddresses: ['RNqgPaGUzq5FL1SjKGCLuDyevZSUUoXSs5'],
      },
    },
  }));
  await expect(
    assertSignedRequestAuthorization(request, {grantConfirmed: true}, user),
  ).rejects.toThrow('Failed to verify app authorization request.');
});

it('rejects partially readable credentials wherever a grant authorizes signing or release', async () => {
  mockLoadCredentials.mockImplementation(async candidate => ({
    ...credentialView(candidate),
    source: candidate,
    unreadable: [{index: 2, stage: 'decryption', reason: 'wrong key'}],
  }));

  await expect(
    assertAppEncryptionAuthorization(signedRequest([retainedKey]), user),
  ).rejects.toThrow('could not be read');
  await expect(
    assertPreparedAppEncryptionGrant(signedRequest([retainedKey]), user, {}),
  ).rejects.toThrow('could not be read');
});

// Capture the authenticated plaintext at the native encryption boundary, shared by both reply formats.
const encryptTestReply = async (request, response) => {
  let plaintext;
  mockEncryptData.mockImplementation(async (_, hex) => {
    plaintext = Buffer.from(hex, 'hex');
    return {
      encryptedData: Buffer.alloc(plaintext.length + 16, 5).toString('hex'),
      ephemeralPublicKey: '11'.repeat(32),
    };
  });
  await encryptGenericResponseDetails({request, response});
  return () => plaintext;
};

it('produces an SDK-verifiable encrypted reply for a two-detail request with a remote delegator', async () => {
  const request = createAppAuthorizationRequest({
    appID,
    delegatorSystemID: toIAddress('remote-chain', 'VRSC'),
    delegate: {systemID, identityID: delegateID},
    requestID: toIAddress('request', 'VRSC'),
    expiryTime: new BigNumber(now() + 3600),
    appEncryption: false,
    encryptResponseToAddress: new SaplingPaymentAddress({
      d: Buffer.alloc(11, 3), pkD: Buffer.alloc(32, 4),
    }),
  });
  await mockClient.signGenericRequest(request, retainedKey.toWIF(), mockOriginal, SIGNED_HEIGHT);
  const response = createAppAuthorizationResponse(request, {user, outcome: AppAuthorizationOutcome.SUCCESS});
  const decrypt = await encryptTestReply(request, response);
  await mockClient.signGenericResponse(response, userKey.toWIF(), revision(user.identityID, [userKey]), SIGNED_HEIGHT);
  const parsed = new GenericResponse({details: [], requestDelegateSystemID: systemID});
  parsed.fromBuffer(response.toBuffer());
  expect(parsed.detailsAreEncrypted()).toBe(true);
  expect(parsed.hasMultiDetails()).toBe(false);
  expect(parsed.getDelegatorSystemID()).toBe(request.getDelegatorSystemID());
  expect(parsed.requestHash).toEqual(request.getRawDataSha256(true));
  await expect(mockClient.verifyAppAuthorizationResponse(parsed, request, user, undefined, decrypt))
    .resolves.toBe(true);
});

it.each(['request', 'expiry'])(
  'does not sign when %s changes during the final RPC batch',
  async change => {
    const request = signedRequest([retainedKey]);
    const initialTime = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(initialTime);
    const read = mockClient.interface.getInfo.getMockImplementation();
    let reads = 0;
    mockClient.interface.getInfo.mockImplementation(async () => {
      if (++reads === 2) {
        if (change === 'request') request.salt = Buffer.alloc(32, 9);
        else clock.mockReturnValue(initialTime + 24 * 60 * 60 * 1000);
      }
      return read();
    });
    const sign = jest.fn();
    await expect(
      withAppEncryptionSigningKeys(request, user, {}, sign),
    ).rejects.toThrow();
    expect(reads).toBe(2);
    expect(sign).not.toHaveBeenCalled();
  },
);

it('releases the unsigned reservation when the final fresh RPC fails', async () => {
  const request = signedRequest([retainedKey]);
  const reservation = {id: 'reserved-response'};
  jest
    .spyOn(delegatedOperations, 'reserveDelegatedExecution')
    .mockResolvedValue(reservation);
  const release = jest
    .spyOn(delegatedOperations, 'releaseDelegatedSigningReservation')
    .mockResolvedValue();
  const read = mockClient.interface.getInfo.getMockImplementation();
  let reads = 0;
  mockClient.interface.getInfo.mockImplementation(async () => {
    if (++reads === 2) throw new Error('Temporary final RPC failure');
    return read();
  });
  const sign = jest.fn();
  await expect(
    withAppEncryptionSigningKeys(
      request,
      user,
      {executionStep: 'response'},
      sign,
    ),
  ).rejects.toThrow('Temporary final RPC failure');
  expect(sign).not.toHaveBeenCalled();
  expect(release).toHaveBeenCalledWith(reservation, 'response');
  await expect(
    withAppEncryptionSigningKeys(
      request,
      user,
      {executionStep: 'response'},
      sign,
    ),
  ).resolves.toMatchObject({delegated: true});
  expect(sign).toHaveBeenCalledTimes(1);
});

it('keeps replay protection once a signing callback has been entered', async () => {
  jest
    .spyOn(delegatedOperations, 'reserveDelegatedExecution')
    .mockResolvedValue({id: 'reserved-response'});
  const release = jest
    .spyOn(delegatedOperations, 'releaseDelegatedSigningReservation')
    .mockResolvedValue();
  await expect(
    withAppEncryptionSigningKeys(
      signedRequest([retainedKey]),
      user,
      {executionStep: 'response'},
      () => {
        throw new Error('Signing interrupted');
      },
    ),
  ).rejects.toThrow('Signing interrupted');
  expect(release).not.toHaveBeenCalled();
});


describe('delegator namespaces on signed identity updates', () => {
  const appCardKey = 'app.VRSC::dream.participant.card';
  const descriptor = new DataDescriptor({
    label: 'DREAM participant card ' + appID,
    mimeType: 'text/plain',
    objectdata: Buffer.from(JSON.stringify({
      protocol: 'verus-dream-participant', appID, identityID: user.identityID,
    })),
  });

  function cardRequest({key = appCardKey, signingKey = retainedKey, signerID} = {}) {
    const detail = new IdentityUpdateRequestOrdinalVDXFObject({
      data: IdentityUpdateRequestDetails.fromCLIJson({
        name: 'user', parent: systemID,
        contentmultimap: {[key]: [{[DataDescriptorKey.vdxfid]: descriptor.toJson()}]},
      }),
    });
    const envelope = signedRequest([signingKey], [], undefined, detail, signerID);
    return GenericRequest.fromWalletDeeplinkUri(envelope.toWalletDeeplinkUri());
  }

  const review = (request, selected) => reviewIdentityUpdateNamespaces(
    request, request.getDetails(1).data, user, selected,
  );

  it('recognizes an explicit app namespace on the signed wire and verifies the user’s exact stored grant', async () => {
    const request = cardRequest();
    const verifier = jest.spyOn(VerusIdInterface.prototype, 'verifyDelegatedGenericRequest');
    expect(request.getDetails(1).data.getContentMultiMapKeys()).toContain(appCardKey);
    const result = await review(request);
    expect(result.requiresDelegatorGrant).toBe(true);
    expect(result.cmmDataKeys[getDataKey(appCardKey).id]).toMatchObject({nsid: appID, vdxfuri: appCardKey});
    expect(verifier).toHaveBeenCalledWith(request, expect.objectContaining({user, records: mockRecords}));
  });

  it('derives signing privileges from the exact signed detail and rejects a substituted index or update', async () => {
    const request = cardRequest();
    const update = request.getDetails(1).data;
    await expect(signedUpdateNeedsDelegatorGrant(request, 1, update)).resolves.toBe(true);
    await expect(signedUpdateNeedsDelegatorGrant(request, 0, update)).rejects.toThrow(/differs/);
    const changed = cardRequest({key: 'delegate.VRSC::dream.participant.card'}).getDetails(1).data;
    await expect(signedUpdateNeedsDelegatorGrant(request, 1, changed)).rejects.toThrow(/differs/);
  });

  it('does not use a grant on the transaction subject for a different selected user', async () => {
    const selected = {...user, identityID: toIAddress('other-user', 'VRSC')};
    mockServiceData.linked_ids.VRSC[selected.identityID] = 'other-user@';
    mockLoadCredentials.mockImplementation(async candidate =>
      credentialView(candidate, candidate.identityID === user.identityID ? mockRecords : []),
    );
    await expect(review(cardRequest(), selected)).rejects.toThrow();
    expect(mockLoadCredentials.mock.calls.map(([candidate]) => candidate)).toEqual([selected]);
  });

  it('does not substitute ownership of a different signing identity for a grant to that signer', async () => {
    const signerID = toIAddress('independently-controlled-identity', 'VRSC');
    const request = cardRequest({signingKey: userKey, signerID});
    await expect(review(request)).rejects.toThrow();
    expect(require('../../auth/authBox').requestPrivKey).not.toHaveBeenCalled();
  });

  it('rejects a signature by a key that cannot sign for the granted delegate', async () => {
    await expect(review(cardRequest({signingKey: userKey}))).rejects.toThrow();
  });

  it.each(['unlinked', 'removed grant', 'changed grant revision', 'other delegator system'])(
    'rejects a previously usable app namespace with %s', async reason => {
      if (reason === 'unlinked') mockServiceData.linked_ids = {};
      if (reason === 'removed grant') mockRecords = [];
      if (reason === 'changed grant revision') {
        mockRecords = recordsFor(user, {delegateRevision:{txid:'ee'.repeat(32), vout:0}});
      }
      if (reason === 'other delegator system') {
        mockRecords = recordsFor(user, {delegatorSystemID:toIAddress('another-chain', 'VRSC')});
      }
      await expect(review(cardRequest())).rejects.toThrow();
    },
  );

  it('rejects a named key outside both the signer and the app namespaces', async () => {
    await expect(review(cardRequest({key: 'unrelated.VRSC::dream.participant.card'}))).rejects.toThrow(/namespace/);
  });

  function publishDefinitions(publisher, fqns) {
    const encoded = fqns.map(vdxfuri => new DefinedKey({
      version: DefinedKey.DEFINEDKEY_VERSION_CURRENT, vdxfuri,
    }).toBuffer().toString('hex'));
    mockClient.interface.getIdentityContent.mockImplementation(async (id, fromheight, toheight, proofs, proofheight, key) => {
      const current = id === delegateID ? mockCurrent : mockApp;
      const contentmultimap = key === DATA_TYPE_DEFINEDKEY.vdxfid && publisher === id
        ? {[DATA_TYPE_DEFINEDKEY.vdxfid]: encoded} : {};
      return {result: {...current, identity: {...current.identity, contentmultimap}, fromheight, toheight}};
    });
  }

  it.each([
    ['delegate', delegateID, 'delegate.VRSC::dream.participant.card', false],
    ['app', appID, appCardKey, true],
  ])('requires the current definition from the %s for a compact key', async (_, owner, uri, needsGrant) => {
    const {id} = getDataKey(uri);
    publishDefinitions(owner, [uri]);
    const checked = await review(cardRequest({key: id}));
    expect(checked.cmmDataKeys[id]).toMatchObject({vdxfuri: uri, nsid: owner});
    expect(checked.requiresDelegatorGrant).toBe(needsGrant);
  });

  it('rejects an unproven compact app key even when declared on the signing delegate', async () => {
    publishDefinitions(delegateID, [appCardKey]);
    const {id} = getDataKey(appCardKey);
    await expect(review(cardRequest({key: id}))).rejects.toThrow('Cannot update with unknown key ' + id);
  });
});
