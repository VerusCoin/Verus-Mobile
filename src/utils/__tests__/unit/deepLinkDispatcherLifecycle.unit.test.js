let mockState;
const mockValidate = jest.fn();
const mockAlert = jest.fn();
const mockUnlock = jest.fn();
const mockOpenAuth = jest.fn();
const mockDispatch = jest.fn();
const mockRenderGeneric = jest.fn();
const mockFindAuthorization = jest.fn();
const mockCreateAuthorization = jest.fn();
const mockFindPreparedResponse = jest.fn();
const mockExperimentalGate = jest.fn();

jest.mock('react-native', () => require('../../../tests/helpers/mockReactNative')({View: 'View'}));
jest.mock('@react-navigation/native', () => ({
  CommonActions: {reset: value => ({type: 'RESET', ...value})},
  useFocusEffect: effect => require('react').useEffect(effect, [effect]),
}));
jest.mock('react-native-paper', () => ({...jest.requireActual('react-native-paper'), Portal: 'Portal'}));
jest.mock('react-redux', () => require('../../../tests/helpers/mockReactRedux')({useSelector: selector => selector(mockState), useDispatch: () => mockDispatch}));
jest.mock('../../../hooks/useObjectSelector', () => ({useObjectSelector: selector => selector(mockState)}));
jest.mock('../../appAuthorization/jobs', () => ({
  createAuthorizationJob: (...args) => mockCreateAuthorization(...args),
  findAuthorizationJob: (...args) => mockFindAuthorization(...args),
}));
jest.mock('../../appAuthorization/delegatedOperations', () => ({
  findPreparedDelegatedResponse: (...args) => mockFindPreparedResponse(...args),
}));
jest.mock('../../../selectors/authentication', () => ({selectHasAuthenticatedSession: state => state.authentication.signedIn}));
jest.mock('../../../store', () => ({getState: () => mockState}));
jest.mock('../../../components/AnimatedActivityIndicatorBox', () => 'Loading');
jest.mock('../../../containers/DeepLink/LoginRequestInfo/LoginRequestInfo', () => 'LoginRequestInfo');
jest.mock('../../../containers/DeepLink/InvoiceInfo/InvoiceInfo', () => 'InvoiceInfo');
jest.mock('../../../containers/DeepLink/GenericRequestHome/GenericRequestHome', () => props => {
  mockRenderGeneric(props);
  return require('react').createElement('GenericRequestHome', props);
});
jest.mock('verusid-ts-client', () => ({hasAppAuthorizationRequest: request => request.marker === 'authorization', primitives: {
  IDENTITY_VIEW: {vdxfid: 'identity-view'},
  VERUSPAY_INVOICE_VDXF_KEY: {vdxfid: 'invoice'},
  GENERIC_REQUEST_DEEPLINK_VDXF_KEY: {vdxfid: 'generic'},
  LOGIN_CONSENT_REQUEST_VDXF_KEY: {vdxfid: 'login'},
  IDENTITY_UPDATE_REQUEST_VDXF_KEY: {vdxfid: 'identity'},
  GenericRequest: class {
    fromBuffer(bytes) {
      this.marker = bytes.toString();
      this.details = this.marker === 'upload'
        ? [{getIAddressKey: () => 'identity', data: {signDataMap: new Map([['content-key', {}]])}}]
        : this.marker === 'authorization'
          ? [{getIAddressKey: () => require('verus-typescript-primitives').APP_AUTHORIZATION_REQUEST_VDXF_KEY.vdxfid}]
          : [];
    }
    isTestnet() { return false; }
    isSigned() { return ['delegated', 'self-scoped', 'upload', 'authorization'].includes(this.marker); }
    hasAppOrDelegatorID() { return ['delegated', 'self-scoped', 'unsigned-scoped', 'authorization'].includes(this.marker); }
    appOrDelegatorID = {toIAddress: () => this.marker === 'self-scoped' ? 'signing-app' : 'delegated-user'};
    signature = {identityID: {toIAddress: () => 'signing-app'}};
  },
}}));
jest.mock('../../../actions/actions/alert/dispatchers/alert', () => ({createAlert: (...args) => mockAlert(...args)}));
jest.mock('../../../actions/actions/walletUnlock/dispatchers/walletUnlock', () => ({
  requestWalletUnlock: (...args) => mockUnlock(...args), WALLET_UNLOCK_CANCELLED: 'WALLET_UNLOCK_CANCELLED',
}));
jest.mock('../../../actions/actionCreators', () => ({resetDeeplinkData: requestId => ({type: 'RESET_DEEPLINK', ...(requestId == null ? {} : {expectedRequestId: requestId})})}));
jest.mock('../../../actions/actions/sendModal/dispatchers/sendModal', () => ({openAuthenticateUserModal: (...args) => mockOpenAuth(...args)}));
jest.mock('../../vrpc/vrpcInterface', () => ({initEndpoint: jest.fn()}));
jest.mock('../../api/channels/vrpc/callCreators', () => ({getInfo: async () => ({result: {blocks: 100, chainid: 'system-id'}})}));
jest.mock('../../api/channels/verusid/callCreators', () => ({}));
jest.mock('../../CoinData/CoinDirectory', () => ({CoinDirectory: {
  getBasicCoinObj: () => ({id: 'VRSC', system_id: 'system-id', vrpc_endpoints: ['http://unused.invalid']}),
}}));
jest.mock('../../fullyqualifiedname', () => ({convertFqnToDisplayFormat: value => value}));
jest.mock('../../math', () => ({}));
jest.mock('../../deeplink/validator/envelopeValidator', () => ({validateGenericRequest: (...args) => mockValidate(...args)}));
jest.mock('../../deeplink/experimentalDeeplinks', () => ({assertExperimentalGenericRequestAllowed: (...args) => mockExperimentalGate(...args)}));
jest.mock('../../deeplink/verusPayBurnChangePrice', () => ({}));
jest.mock('../../deeplink/requestAccounts', () => ({assertRequestNetworkMatchesAccount: jest.fn()}));

const React = require('react');
const {act, create} = require('react-test-renderer');
const DeepLink = require('../../../containers/DeepLink/DeepLink').default;
const GenericRequestLoading = require('../../../containers/DeepLink/GenericRequestLoading').default;
// Since 39dabf36 a rejected request stays on the opening screen as an error
// state (title, one recovery sentence, Close) instead of an alert.
const requestError = view => view.root.findByType(GenericRequestLoading).props.error;
const hex = value => Buffer.from(value).toString('hex');
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return {promise, resolve, reject};
};
let props, views;
const mount = async () => {
  let view;
  await act(async () => { view = create(<DeepLink {...props} />); });
  views.add(view);
  return view;
};
const unmount = view => { act(() => view.unmount()); views.delete(view); };
const replace = async (view, marker = 'replacement') => {
  mockState = {...mockState, deeplink: {id: 'generic', data: hex(marker), requestId: mockState.deeplink.requestId + 1}};
  await act(async () => { view.update(<DeepLink {...props} />); });
};
const rawText = node => typeof node === 'string' ? node : (node.children || []).map(rawText).join('');
// A request that ends resets only its own id, so the reducer ignores the reset once a replacement is current.
const dispatchedActions = () => mockDispatch.mock.calls.map(([action]) => action).filter(action => action.type !== 'REMOVE_MODAL');
const expectNoOldEffects = (closed = false) => {
  expect(mockAlert).not.toHaveBeenCalled();
  const dispatched = dispatchedActions();
  if (closed) expect(dispatched).toContainEqual({type: 'RESET_DEEPLINK', expectedRequestId: 1});
  else dispatched.forEach(action => expect(action).toEqual({type: 'RESET_DEEPLINK', expectedRequestId: 1}));
  expect(props.navigation.dispatch).not.toHaveBeenCalled();
};

beforeEach(() => {
  jest.clearAllMocks();
  mockValidate.mockReset().mockResolvedValue(true);
  mockUnlock.mockReset().mockResolvedValue(undefined);
  mockFindAuthorization.mockResolvedValue(null);
  mockCreateAuthorization.mockResolvedValue({id: 'authorization-job'});
  mockFindPreparedResponse.mockReset().mockResolvedValue(null);
  mockExperimentalGate.mockReset();
  props = {navigation: {dispatch: jest.fn(), addListener: jest.fn(() => jest.fn()), navigate: jest.fn(), replace: jest.fn()}};
  views = new Set();
  mockState = {deeplink: {id: 'generic', data: hex('original'), requestId: 1},
    authentication: {signedIn: true, accounts: [{testnetOverrides: {}}], activeAccount: {testnetOverrides: {}}},
    alert: {active: false}, sendModal: {visible: false, type: null}, modal: {stack: []}};
});
afterEach(() => {
  views.forEach(view => act(() => view.unmount()));
  jest.useRealTimers();
});

it('routes the handshake to its durable job without selecting an authentication signer first', async () => {
  mockState.deeplink.data = hex('authorization');
  await mount();
  expect(mockValidate).toHaveBeenCalledTimes(1);
  expect(mockCreateAuthorization).toHaveBeenCalledTimes(1);
  expect(props.navigation.replace).toHaveBeenCalledWith('AppAuthorizationRequestInfo', {jobId: 'authorization-job'});
  expect(mockRenderGeneric).not.toHaveBeenCalled();
});

it('resumes an existing submitted job without applying a fresh approval expiry check', async () => {
  mockFindAuthorization.mockResolvedValue({id: 'submitted-job'});
  mockState.deeplink.data = hex('authorization');
  await mount();
  expect(mockValidate).not.toHaveBeenCalled();
  expect(mockCreateAuthorization).not.toHaveBeenCalled();
  expect(props.navigation.replace).toHaveBeenCalledWith('AppAuthorizationRequestInfo', {jobId: 'submitted-job'});
});

it('tells a user without a profile to create one and reopen the link', async () => {
  mockState.authentication = {signedIn: false, accounts: [], activeAccount: null};
  mockState.deeplink.data = hex('authorization');
  const view = await mount();
  expect(mockCreateAuthorization).not.toHaveBeenCalled();
  expect(mockRenderGeneric).not.toHaveBeenCalled();
  expect(mockUnlock).not.toHaveBeenCalled();
  expect(mockAlert).not.toHaveBeenCalled();
  expect(requestError(view)).toEqual({
    canRetry: false,
    title: 'No mainnet wallet',
    message: 'This request needs a mainnet wallet. Add one, then open the request again.',
  });
  // Close ends the request and resets the link.
  act(() => view.root.findByType(GenericRequestLoading).props.onCancel());
  expect(mockDispatch).toHaveBeenCalledWith({type: 'RESET_DEEPLINK', expectedRequestId: 1});
});

it('routes a completed delegated rescan directly to delivery with the exact prepared bytes', async () => {
  mockState.deeplink.data = hex('delegated');
  mockFindPreparedResponse.mockResolvedValue({
    user: {identityID: 'recorded-user', systemID: 'recorded-system'},
    response: {toBuffer: () => Buffer.from('frozen signed response')},
  });
  await mount();
  expect(props.navigation.navigate).toHaveBeenCalledWith('GenericRequestComplete', {
    requestBufferString: hex('delegated'),
    responseBufferString: hex('frozen signed response'),
    appEncryptionSessionKey: expect.any(String),
  });
  expect(mockValidate).not.toHaveBeenCalled();
  expect(mockRenderGeneric).not.toHaveBeenCalled();
  expect(mockCreateAuthorization).not.toHaveBeenCalled();
});

it('keeps fresh delegated requests on the normal validation and review path', async () => {
  mockState.deeplink.data = hex('delegated');
  await mount();
  expect(mockFindPreparedResponse).toHaveBeenCalledTimes(1);
  expect(mockValidate).toHaveBeenCalledTimes(1);
  expect(mockRenderGeneric).toHaveBeenCalled();
  expect(props.navigation.navigate).not.toHaveBeenCalled();
});

it('rejects an unapproved delegated request after profile selection before showing its review', async () => {
  mockState.authentication.signedIn = false;
  mockState.authentication.accounts = [{accountHash: 'mainnet-profile', testnetOverrides: {}}];
  mockState.deeplink.data = hex('delegated');
  const reason = 'No linked identity has a current app approval for this delegate.';
  mockValidate.mockImplementation(async (request, context) => {
    context.assertActive();
    throw new Error(reason);
  });
  // Since c112fe19 a signed-out delegated request asks to unlock a wallet on
  // its network (the wallet unlock sheet) instead of the authenticate modal.
  const unlock = deferred();
  mockUnlock.mockReturnValueOnce(unlock.promise);
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const view = await mount();
    expect(mockUnlock).toHaveBeenCalledTimes(1);
    expect(mockUnlock).toHaveBeenCalledWith(expect.objectContaining({
      reason: 'delegated-signer-verification', accountHashes: ['mainnet-profile'],
    }));
    expect(mockOpenAuth).not.toHaveBeenCalled();
    expect(mockValidate).not.toHaveBeenCalled();

    mockState = {
      ...mockState,
      authentication: {...mockState.authentication, signedIn: true},
    };
    await act(async () => view.update(<DeepLink {...props} />));
    await act(async () => unlock.resolve());

    expect(mockValidate).toHaveBeenCalledWith(
      expect.objectContaining({marker: 'delegated'}),
      {assertActive: expect.any(Function)},
    );
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({message: reason}));
    expect(mockAlert).not.toHaveBeenCalled();
    // The screen shows the generic text with a retry; the specific reason
    // (reason) reaches only the console. The full error is asserted so a
    // missing or different message fails here.
    expect(requestError(view)).toEqual({
      canRetry: true,
      title: 'Cannot open request',
      message: 'Try again. If it still fails, ask the requester for a new request.',
    });
    expect(mockRenderGeneric).not.toHaveBeenCalled();
    expect(mockCreateAuthorization).not.toHaveBeenCalled();
    expect(props.navigation.navigate).not.toHaveBeenCalled();

    // Close leaves the request for the wallet that is now open.
    act(() => view.root.findByType(GenericRequestLoading).props.onCancel());
    expect(props.navigation.dispatch).toHaveBeenCalledWith({
      type: 'RESET', index: 0, routes: [{name: 'SignedInStack'}],
    });
  } finally {
    warn.mockRestore();
  }
});

it.each(['session', 'network', 'replacement'])('discards a prepared response lookup after %s changes', async change => {
  const lookup = deferred();
  mockState.deeplink.data = hex('delegated');
  mockFindPreparedResponse.mockReturnValueOnce(lookup.promise);
  const view = await mount();
  if (change === 'session') mockState.authentication.sessionEpoch = 2;
  if (change === 'network') mockState.authentication.activeAccount.testnetOverrides = {VRSC: 'VRSCTEST'};
  if (change === 'replacement') await replace(view);
  await act(async () => lookup.resolve({response: {toBuffer: () => Buffer.from('old-response')}}));
  expect(props.navigation.navigate).not.toHaveBeenCalled();
  expect(mockAlert).not.toHaveBeenCalled();
});

it('rechecks the experimental gate before reopening a saved response', async () => {
  const lookup = deferred();
  mockState.deeplink.data = hex('delegated');
  mockFindPreparedResponse.mockReturnValueOnce(lookup.promise);
  await mount();
  // The real gate throws this rejection code (experimentalDeeplinks.js).
  const gateError = Object.assign(new Error('Experimental requests disabled.'), {code: 'EXPERIMENTAL_REQUEST_DISABLED'});
  mockExperimentalGate.mockImplementation(() => { throw gateError; });
  const view = [...views][0];
  await act(async () => lookup.resolve({response: {toBuffer: () => Buffer.from('saved-response')}}));
  expect(props.navigation.navigate).not.toHaveBeenCalled();
  expect(mockRenderGeneric).not.toHaveBeenCalled();
  expect(mockAlert).not.toHaveBeenCalled();
  expect(requestError(view)).toMatchObject({canRetry: false, title: 'Experimental request'});
});

it.each(['resolve', 'reject'])('ignores an old generic validation %s after a replacement is displayed', async outcome => {
  const old = deferred();
  mockValidate.mockReturnValueOnce(old.promise);
  const view = await mount();
  const validationContext = mockValidate.mock.calls[0][1];
  expect(() => validationContext.assertActive()).not.toThrow();
  expect(mockRenderGeneric).not.toHaveBeenCalled();
  await replace(view);
  expect(() => validationContext.assertActive()).toThrow('canceled or replaced');
  expect(view.root.findByType('GenericRequestHome').props.deeplinkData).toBe(hex('replacement'));
  await act(async () => old[outcome](outcome === 'reject' ? new Error('Obsolete validation failed') : true));
  expect(mockValidate.mock.calls.map(([request]) => request.marker)).toEqual(['original', 'replacement']);
  expect(mockRenderGeneric.mock.calls.every(([screen]) => screen.deeplinkData === hex('replacement'))).toBe(true);
  expectNoOldEffects();
});

it.each(['resolve', 'reject'])('ignores a pending generic validation %s after unmount', async outcome => {
  const old = deferred();
  mockValidate.mockReturnValueOnce(old.promise);
  const view = await mount();
  unmount(view);
  await act(async () => old[outcome](outcome === 'reject' ? new Error('Unmounted validation failed') : true));
  expect(mockRenderGeneric).not.toHaveBeenCalled();
  expectNoOldEffects(true);
});

it.each(['replace', 'unmount'])('ignores a late delegated sign-in unlock after %s', async change => {
  const unlock = deferred();
  mockUnlock.mockReturnValueOnce(unlock.promise);
  mockState.authentication.signedIn = false;
  mockState.deeplink.data = hex('delegated');
  const view = await mount();
  expect(mockUnlock).toHaveBeenCalledTimes(1);
  expect(mockValidate).not.toHaveBeenCalled();
  if (change === 'replace') await replace(view);
  else unmount(view);
  await act(async () => unlock.resolve());
  expectNoOldEffects(change === 'unmount');
  if (change === 'replace') {
    expect(view.root.findByType('GenericRequestHome').props.deeplinkData).toBe(hex('replacement'));
    expect(mockRenderGeneric.mock.calls.every(([screen]) => screen.deeplinkData === hex('replacement'))).toBe(true);
  } else expect(mockRenderGeneric).not.toHaveBeenCalled();
});

it.each(['delegated', 'self-scoped', 'upload'])('opens the current %s sign-in prompt once and validates after sign-in', async marker => {
  const unlock = deferred();
  mockUnlock.mockReturnValueOnce(unlock.promise);
  mockState.authentication.signedIn = false;
  mockState.deeplink.data = hex(marker);
  const view = await mount();
  expect(mockUnlock).toHaveBeenCalledTimes(1);
  expect(mockUnlock).toHaveBeenCalledWith(expect.objectContaining({reason: 'delegated-signer-verification'}));
  expect(mockValidate).not.toHaveBeenCalled();
  await act(async () => unlock.resolve());
  expect(mockUnlock).toHaveBeenCalledTimes(1);
  expect(mockValidate).toHaveBeenCalledTimes(1);
  expect(view.root.findByType('GenericRequestHome').props.deeplinkData).toBe(hex(marker));
  expectNoOldEffects();
});

it('rejects an unsigned explicit scope without requesting sign-in', async () => {
  mockState.authentication.signedIn = false;
  mockState.deeplink.data = hex('unsigned-scoped');
  mockValidate.mockRejectedValueOnce(new Error('This type of request requires a signature'));
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const view = await mount();
    expect(mockValidate).toHaveBeenCalledTimes(1);
    expect(mockUnlock).not.toHaveBeenCalled();
    expect(rawText(view.root)).toContain('Cannot open request');
    expect(rawText(view.root)).not.toContain('requires a signature');
    expect(view.root.findAllByType('GenericRequestHome')).toHaveLength(0);
  } finally {
    warn.mockRestore();
  }
});

it('does not resume an old delegated request when sign-in and replacement arrive together', async () => {
  mockUnlock.mockReturnValueOnce(deferred().promise);
  mockState.authentication.signedIn = false;
  mockState.deeplink.data = hex('delegated');
  const view = await mount();
  mockState = {...mockState, authentication: {...mockState.authentication, signedIn: true},
    deeplink: {id: 'generic', data: hex('replacement'), requestId: mockState.deeplink.requestId + 1}};
  await act(async () => view.update(<DeepLink {...props} />));
  expect(mockValidate.mock.calls.map(([request]) => request.marker)).toEqual(['replacement']);
  expect(mockUnlock).toHaveBeenCalledTimes(1);
  expect(view.root.findByType('GenericRequestHome').props.deeplinkData).toBe(hex('replacement'));
  expectNoOldEffects();
});

it('rejects an unsupported standalone identity-update protocol without processing it', async () => {
  mockState.deeplink = {id: 'identity', data: {details: {identity: {}}}, requestId: 1};
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const view = await mount();
    expect(rawText(view.root)).toContain('Unsupported request');
    expect(mockValidate).not.toHaveBeenCalled();
    expect(view.root.findAllByType('GenericRequestHome')).toHaveLength(0);
    await act(async () => view.root.findAll(node => node.props.onPress && rawText(node) === 'Close')[0].props.onPress());
    expect(mockDispatch).toHaveBeenCalledWith({type: 'RESET_DEEPLINK', expectedRequestId: 1});
  } finally {
    warn.mockRestore();
  }
});

it('a signed-out upload without a matching profile does not reach the local preview handler', async () => {
  mockState.authentication.signedIn = false;
  mockState.authentication.activeAccount = null;
  mockState.authentication.accounts = [];
  mockState.deeplink.data = hex('upload');
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const view = await mount();
    expect(mockValidate).not.toHaveBeenCalled();
    expect(mockRenderGeneric).not.toHaveBeenCalled();
    expect(rawText(view.root)).toContain('No mainnet wallet');
    expect(rawText(view.root)).toContain('This request needs a mainnet wallet. Add one, then open the request again.');
  } finally {
    warn.mockRestore();
  }
});

it('clears the current request on flow removal while preserving an identical replacement', async () => {
  const view = await mount();
  const oldRequestId = mockState.deeplink.requestId;
  mockState = {...mockState, deeplink: {...mockState.deeplink, requestId: oldRequestId + 1}};
  unmount(view);
  expect(dispatchedActions()).toEqual([{type: 'RESET_DEEPLINK', expectedRequestId: oldRequestId}]);
});

it('leaves a cleared flow quietly after sign-out instead of showing unsupported-request errors', async () => {
  const view = await mount();
  mockState = {...mockState, authentication: {...mockState.authentication, signedIn: false},
    deeplink: {id: null, data: {}, requestId: 2}};
  await act(async () => view.update(<DeepLink {...props} />));
  expect(mockAlert).not.toHaveBeenCalled();
  expect(dispatchedActions()).toEqual([{type: 'RESET_DEEPLINK', expectedRequestId: 1}]);
  expect(props.navigation.dispatch).toHaveBeenCalledWith(expect.objectContaining({routes: [{name: 'SignedOutStack'}]}));
});

// The stack emits beforeRemove for the route a replace removes, and the
// request's reset clears the link, so the route renders its ended state while
// the stack still lists it. The hand-over must not exit to Home over the
// Connect screen (device defect 2026-12-13: "Opening request", then Home).
describe('authorization hand-over by replace', () => {
  const handOverNavigation = () => {
    const listeners = [];
    const navigation = {
      dispatch: jest.fn(),
      navigate: jest.fn(),
      addListener: jest.fn((type, listener) => {
        const entry = {type, listener};
        listeners.push(entry);
        return () => listeners.splice(listeners.indexOf(entry), 1);
      }),
      replace: jest.fn(name => {
        const event = {data: {action: {type: 'REPLACE', payload: {name}}}, preventDefault: jest.fn()};
        listeners.filter(entry => entry.type === 'beforeRemove').forEach(entry => entry.listener(event));
        navigation.route = name;
      }),
    };
    navigation.route = 'VerifyDeepLink';
    return navigation;
  };

  it.each([
    ['a new job', () => mockFindAuthorization.mockResolvedValue(null), 'authorization-job'],
    ['a saved job', () => mockFindAuthorization.mockResolvedValue({id: 'saved-job'}), 'saved-job'],
  ])('stays on the Connect screen for %s', async (label, arrange, jobId) => {
    arrange();
    props.navigation = handOverNavigation();
    // Order seen on iOS: the replace reaches the session's beforeRemove
    // listener first (child effects register first). Its store reset
    // re-renders the route at once, so the ended state renders and its focus
    // effect runs before the dispatch returns and before any later listener.
    let view;
    mockDispatch.mockImplementation(action => {
      if (action.type === 'RESET_DEEPLINK' && action.expectedRequestId === mockState.deeplink.requestId) {
        mockState = {...mockState, deeplink: {id: null, data: {}, requestId: mockState.deeplink.requestId}};
        act(() => view.update(<DeepLink {...props} />));
      }
    });
    mockState.deeplink.data = hex('authorization');
    await act(async () => { view = create(<DeepLink {...props} />); });
    views.add(view);
    expect(props.navigation.replace).toHaveBeenCalledWith('AppAuthorizationRequestInfo', {jobId});
    expect(dispatchedActions()).toEqual([{type: 'RESET_DEEPLINK', expectedRequestId: 1}]);
    expect(props.navigation.dispatch).not.toHaveBeenCalled();
    expect(props.navigation.navigate).not.toHaveBeenCalled();
    expect(props.navigation.route).toBe('AppAuthorizationRequestInfo');
  });

  // A reset that another screen vetoes leaves the route in the stack; when it
  // is focused again (Back from the result screen) it must exit to Home.
  it('exits when the route is focused again after a vetoed reset', async () => {
    const navigation = handOverNavigation();
    props.navigation = navigation;
    mockDispatch.mockImplementation(action => {
      if (action.type === 'RESET_DEEPLINK' && action.expectedRequestId === mockState.deeplink.requestId) {
        mockState = {...mockState, deeplink: {id: null, data: {}, requestId: mockState.deeplink.requestId}};
      }
    });
    const view = await mount();
    // The reset's beforeRemove reaches the route's listeners; another screen vetoes the reset.
    const event = {data: {action: {type: 'RESET'}}, preventDefault: jest.fn()};
    navigation.addListener.mock.calls.filter(([type]) => type === 'beforeRemove').forEach(([, listener]) => listener(event));
    await act(async () => view.update(<DeepLink {...props} />));
    expect(navigation.dispatch).toHaveBeenCalled();
  });
});
