jest.mock('../../vrpc/vrpcInterface', () => ({
  __esModule: true,
  default: {initEndpoint: jest.fn()},
}));
jest.mock('../../api/channels/vrpc/requests/getBlock', () => ({getBlock: jest.fn()}));
jest.mock('../../api/channels/vrpc/requests/getSignatureInfo', () => ({getSignatureInfo: jest.fn()}));
jest.mock('../../api/channels/verusid/callCreators', () => ({
  getIdentity: jest.fn(),
  getFriendlyNameMap: jest.fn(async () => ({})),
}));
jest.mock('../../api/channels/verusid/requests/getIdentityContent', () => ({
  getIdentityContent: jest.fn(),
}));
jest.mock('../../api/channels/verusid/requests/updateIdentity', () => ({
  createUpdateIdentityTx: jest.fn(),
  getUpdatableIdentity: jest.fn(),
}));
jest.mock('../../api/channels/vrpc/callCreators', () => ({
  getInfo: jest.fn(async () => ({result: {blocks: 100, longestchain: 1000, chainid: 'i5w5MuNik5NtLcYmNzcvaoixooEebB6MGV'}})),
}));
jest.mock('../../identityUpdate/localUploadCrypto', () => ({
  createLocalIdentityUploadCrypto: jest.fn(async () => ({decryptData: jest.fn(), dispose: jest.fn()})),
}));
jest.mock('../../CoinData/CoinDirectory', () => ({
  CoinDirectory: {getBasicCoinObj: () => ({
    system_id: 'i5w5MuNik5NtLcYmNzcvaoixooEebB6MGV',
    vrpc_endpoints: ['https://example.invalid'],
  })},
}));
jest.mock('../../CoinData/CoinData', () => ({getSystemNameFromSystemId: () => null}));

const {
  CompactIAddressObject,
  ContentMultiMapRemoveKey,
  DataStringKey,
  GenericResponse,
  Identity,
  IdentityUpdateRequestDetails,
  IdentityUpdateRequestOrdinalVDXFObject,
  toIAddress,
} = require('verus-typescript-primitives');
const {createLocalIdentityUploadCrypto} = require('../../identityUpdate/localUploadCrypto');
const {getIdentity} = require('../../api/channels/verusid/callCreators');
const {getIdentityContent} = require('../../api/channels/verusid/requests/getIdentityContent');
const {createUpdateIdentityTx, getUpdatableIdentity} = require('../../api/channels/verusid/requests/updateIdentity');
const {handleIdentityUpdateRequestDetailsVDXFObject} = require('../../deeplink/handlers/identityUpdateRequestDetailsHandler');

const SYSTEM_ID = 'i5w5MuNik5NtLcYmNzcvaoixooEebB6MGV';
const SUBJECT_ID = toIAddress('cmm-subject', 'VRSC');
const SIGNER_ID = toIAddress('cmm-requester', 'VRSC');
const KEY = DataStringKey.vdxfid;
const oldContent = {[KEY]: [{[KEY]: 'previously published'}]};
const newContent = {[KEY]: [{[KEY]: 'new value'}]};
let subjectIdentity;
let historyResponse;

const makeRequest = (contentmultimap, updates = {}) => {
  const details = IdentityUpdateRequestDetails.fromCLIJson({
    name: 'cmm-subject',
    parent: SYSTEM_ID,
    ...(contentmultimap === undefined ? {} : {contentmultimap}),
    ...updates,
  });
  return {
    isTestnet: () => false,
    getDetails: () => new IdentityUpdateRequestOrdinalVDXFObject({data: details}),
    signature: {
      identityID: CompactIAddressObject.fromAddress(SIGNER_ID),
      systemID: CompactIAddressObject.fromAddress(SYSTEM_ID),
    },
  };
};

const prepareDelta = contentmultimap => {
  createUpdateIdentityTx.mockResolvedValue({
    identity: Identity.fromJson({...subjectIdentity.identity, contentmultimap}),
    hex: 'prepared-update-hex',
  });
};

const handleRequest = request => handleIdentityUpdateRequestDetailsVDXFObject(
  request,
  new GenericResponse(),
  0,
);

beforeEach(() => {
  jest.clearAllMocks();
  const identity = Identity.fromJson({
    version: 3,
    flags: 0,
    timelock: 0,
    name: 'cmm-subject',
    parent: SYSTEM_ID,
    systemid: SYSTEM_ID,
    minimumsignatures: 1,
    primaryaddresses: ['RTqQe58LSj2yr5CrwYFwcsAQ1edQwmrkUU'],
    recoveryauthority: SUBJECT_ID,
    revocationauthority: SUBJECT_ID,
    contentmap: {},
    contentmultimap: oldContent,
  });
  subjectIdentity = {
    identity: identity.toJson(),
    fullyqualifiedname: 'cmm-subject.VRSC@',
    blockheight: 42,
    txid: 'canonical-identity-txid',
    vout: 0,
  };
  historyResponse = {result: {
    blockheight: 99,
    txid: 'untrusted-history-metadata',
    identity: {...subjectIdentity.identity, flags: 32768, contentmultimap: oldContent},
  }};
  getIdentity.mockResolvedValue({result: subjectIdentity});
  getUpdatableIdentity.mockResolvedValue({identity, tx: 'canonical-identity-hex'});
  getIdentityContent.mockImplementation(async (_, address) => address === SUBJECT_ID
    ? historyResponse
    : {result: {identity: {identityaddress: SIGNER_ID, contentmultimap: {}}}});
  prepareDelta({});
});

describe('identity update content history for review', () => {
  it('preserves the app and actual delegate separately in the review metadata', async () => {
    const appID = toIAddress('app', 'VRSC');
    const request = makeRequest();
    request.hasAppOrDelegatorID = () => true;
    request.getDelegatorSystemID = () => SYSTEM_ID;
    request.appOrDelegatorID = CompactIAddressObject.fromAddress(appID);
    getIdentity.mockImplementation(async (_, id) => ({result: id === SUBJECT_ID
      ? subjectIdentity
      : {fullyqualifiedname: id === SIGNER_ID ? 'delegate.VRSC@' : 'app.VRSC@'},
    }));

    const {displayProps} = await handleRequest(request);
    expect(displayProps).toMatchObject({
      signerIdentityID: SIGNER_ID, signerFqn: 'delegate@',
      appOrDelegatorID: appID, appOrDelegatorFqn: 'app@',
    });
  });

  it.each([
    ['without content changes', undefined],
    ['with accumulated content', newContent],
  ])('reviews transaction-decoded controls despite a forged RPC threshold %s', async (_, content) => {
    const decodedIdentity = Identity.fromJson({
      ...subjectIdentity.identity,
      primaryaddresses: [
        ...subjectIdentity.identity.primaryaddresses,
        'RWCqoWfSKaDoGeiwD6ZxX2dwkMx2oHJM56',
      ],
      contentmultimap: {},
    });
    const decodedJson = decodedIdentity.toJson();
    subjectIdentity.identity = {...decodedJson, minimumsignatures: 2};
    getUpdatableIdentity.mockResolvedValue({identity: decodedIdentity, tx: 'canonical-identity-hex'});
    historyResponse.result.identity = {
      ...decodedJson,
      minimumsignatures: 99,
      flags: 32768,
      contentmultimap: oldContent,
    };
    createUpdateIdentityTx.mockResolvedValue({
      identity: Identity.fromJson({...decodedJson, minimumsignatures: 2, contentmultimap: content || {}}),
      hex: 'prepared-update-hex',
    });

    const {displayProps} = await handleRequest(makeRequest(content, {minimumsignatures: 2}));

    expect(displayProps.subjectIdentity).toEqual({
      ...subjectIdentity,
      identity: {...decodedJson, contentmultimap: content ? oldContent : {}},
    });
    expect(displayProps.subjectIdentity.identity.minimumsignatures).toBe(1);
    expect(displayProps.identityUpdates.minimumsignatures).toBe(2);
    expect(displayProps.identityUpdates.contentmultimap).toEqual(content || {});
    expect(getUpdatableIdentity).toHaveBeenCalledWith(SYSTEM_ID, subjectIdentity);
    expect(subjectIdentity.identity.minimumsignatures).toBe(2);
    if (content) {
      expect(getIdentityContent).toHaveBeenCalledWith(SYSTEM_ID, SUBJECT_ID, 0, 42);
    } else {
      expect(getIdentityContent.mock.calls).toEqual([[SYSTEM_ID, SIGNER_ID]]);
    }
  });

  it.each([
    ['omitted content', undefined],
    ['empty content map', {}],
    ['empty value list', {[KEY]: []}],
  ])('does not fetch subject history or copy old content for %s', async (_, content) => {
    const {displayProps} = await handleRequest(makeRequest(content));

    expect(getIdentityContent.mock.calls).toEqual([[SYSTEM_ID, SIGNER_ID]]);
    expect(displayProps.identityUpdates.contentmultimap).toEqual({});
    expect(displayProps.subjectIdentity).toEqual(subjectIdentity);
  });

  it('uses aggregate content for display without changing canonical identity or the appended delta', async () => {
    subjectIdentity.identity.contentmultimap = {};
    getUpdatableIdentity.mockResolvedValue({
      identity: Identity.fromJson(subjectIdentity.identity), tx: 'canonical-identity-hex',
    });
    prepareDelta(newContent);
    const request = makeRequest(newContent);
    const {displayProps} = await handleRequest(request);

    expect(getIdentityContent).toHaveBeenCalledWith(SYSTEM_ID, SUBJECT_ID, 0, 42);
    expect(getIdentityContent).toHaveBeenCalledWith(SYSTEM_ID, SIGNER_ID);
    expect(displayProps.subjectIdentity).toEqual({
      ...subjectIdentity,
      identity: {...subjectIdentity.identity, contentmultimap: oldContent},
    });
    expect(displayProps.identityUpdates.contentmultimap).toEqual(newContent);
    expect(subjectIdentity.identity.contentmultimap).toEqual({});
    expect(getUpdatableIdentity).toHaveBeenCalledWith(SYSTEM_ID, subjectIdentity);
    expect(createUpdateIdentityTx).toHaveBeenCalledWith(
      SYSTEM_ID, expect.any(IdentityUpdateRequestDetails), SUBJECT_ID, 'canonical-identity-hex',
      42, false, false, undefined, 100,
    );
    expect(createUpdateIdentityTx.mock.calls[0][1].toBuffer()).toEqual(request.getDetails().data.toBuffer());
    expect(displayProps.subjectIdTxHex).toBe('canonical-identity-hex');
  });

  it('preserves the explicit remove-key operation separately from current content', async () => {
    const removal = {[ContentMultiMapRemoveKey.vdxfid]: [{
      [ContentMultiMapRemoveKey.vdxfid]: {version: 1, action: 3, entrykey: KEY},
    }]};
    prepareDelta(removal);
    const {displayProps} = await handleRequest(makeRequest(removal));

    expect(getIdentityContent).toHaveBeenCalledWith(SYSTEM_ID, SUBJECT_ID, 0, 42);
    expect(displayProps.subjectIdentity.identity.contentmultimap).toEqual(oldContent);
    expect(displayProps.identityUpdates.contentmultimap).toEqual(removal);
  });

  // The SDK refuses uploads without createmmr=true, and so does the request guard.
  it('fetches current content for sign-data additions even without ordinary CMM values', async () => {
    prepareDelta(newContent);
    const request = makeRequest({[KEY]: {data: {message: 'new signed value', createmmr: true}}});
    expect(request.getDetails().data.containsSignData()).toBe(true);
    const {displayProps} = await handleRequest(request);

    expect(getIdentityContent).toHaveBeenCalledWith(SYSTEM_ID, SUBJECT_ID, 0, 42);
    expect(displayProps.subjectIdentity.identity.contentmultimap).toEqual(oldContent);
    expect(displayProps.identityUpdates.contentmultimap).toEqual(newContent);
  });

  it('propagates a subject history error instead of displaying an empty before-state', async () => {
    historyResponse = {error: {message: 'Identity history unavailable'}};

    await expect(handleRequest(makeRequest(newContent))).rejects.toThrow('Identity history unavailable');
  });

  it('rejects history belonging to another identity', async () => {
    historyResponse.result.identity.identityaddress = SIGNER_ID;

    await expect(handleRequest(makeRequest(newContent))).rejects.toThrow(
      'Identity content does not match the identity being updated',
    );
  });
});

it('authenticates a local upload preview and disposes its keys without exporting a reusable template', async () => {
  const crypto = {decryptData: jest.fn(), dispose: jest.fn()};
  createLocalIdentityUploadCrypto.mockResolvedValueOnce(crypto);
  const {displayProps} = await handleRequest(makeRequest({[KEY]: {data: {message: 'private payload', createmmr: true}}}));
  expect(createUpdateIdentityTx.mock.calls[0].slice(7)).toEqual([crypto, 100]);
  expect(crypto.dispose).toHaveBeenCalledTimes(1);
  expect(displayProps.identityPreviewPrepared).toBe(true);
  expect(displayProps).not.toHaveProperty('updateIdTxHex');
});

it('disposes preview keys after failure and never falls back when local crypto is unavailable', async () => {
  const crypto = {decryptData: jest.fn(), dispose: jest.fn()};
  createLocalIdentityUploadCrypto.mockResolvedValueOnce(crypto);
  createUpdateIdentityTx.mockRejectedValueOnce(new Error('Upload authentication failed'));
  await expect(handleRequest(makeRequest({[KEY]: {data: {message: 'payload', createmmr: true}}}))).rejects.toThrow('authentication');
  expect(crypto.dispose).toHaveBeenCalledTimes(1);
  createUpdateIdentityTx.mockClear();
  createLocalIdentityUploadCrypto.mockRejectedValueOnce(new Error('Local crypto unavailable'));
  await expect(handleRequest(makeRequest({[KEY]: {data: {message: 'payload', createmmr: true}}}))).rejects.toThrow('crypto unavailable');
  expect(createUpdateIdentityTx).not.toHaveBeenCalled();
});
