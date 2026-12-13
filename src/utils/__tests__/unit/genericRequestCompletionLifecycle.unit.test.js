let mockState;
let mockSignerSystemID;
let mockScopedRequest;
let mockResponseUris;
let mockStorageLogin;
let mockEncryptionChannel;
const mockEncryptionAuthorization = jest.fn();
const mockStorageResponse = jest.fn();
const mockLoadDelegatedResponse = jest.fn();
const mockGrantCheck = jest.fn();
const mockExperimentalGate = jest.fn();
const mockDispatch = jest.fn();
const mockEncrypt = jest.fn();
const mockSign = jest.fn();
const mockVerify = jest.fn();
const mockPost = jest.fn();
const mockAlert = jest.fn();
const mockCoinLookup = jest.fn();
const mockMarkComplete = jest.fn();
const mockHandleAuthentication = jest.fn();
const mockOpenURL = jest.fn();

jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@react-navigation/native', () => ({CommonActions: {reset: payload => ({type: 'RESET', ...payload})}}));
jest.mock('@react-navigation/drawer', () => ({createDrawerNavigator: () => ({Navigator: 'Drawer', Screen: 'Screen'})}));
jest.mock('../../../containers/SideMenu/SideMenu', () => 'SideMenu');
jest.mock('../../../containers/RootStack/MainStackScreens/MainStackScreens', () => 'MainStack');
jest.mock('react-redux', () => ({useSelector: selector => selector(mockState), useDispatch: () => mockDispatch,
  useStore: () => ({getState: () => mockState})}));
jest.mock('../../../store', () => ({getState: () => mockState}));
// GenericRequestHome renders its delivery sheet with these components; the
// sheet's state is read from its props.
jest.mock('react-native', () => require('../../../tests/helpers/mockReactNative')({
  View: 'View', StyleSheet: {create: styles => styles},
  Platform: {OS: 'ios'}, SafeAreaView: 'SafeAreaView', TouchableOpacity: 'TouchableOpacity',
  Clipboard: {setString: jest.fn()}, Linking: {openURL: (...args) => mockOpenURL(...args)},
}));
jest.mock('react-native-paper', () => ({Portal: 'Portal', Text: 'Text'}));
jest.mock('react-native-safe-area-context', () => ({SafeAreaProvider: 'SafeAreaProvider', useSafeAreaInsets: () => ({top: 0, bottom: 0})}));
jest.mock('lottie-react-native', () => 'LottieView');
jest.mock('../../../styles', () => ({genericRequestCompleteStyles: {}}));
jest.mock('../../../globals/colors', () => ({}));
jest.mock('../../../components/AnimatedActivityIndicatorBox', () => 'Loading');
jest.mock('../../../components/Button', () => 'Button');
jest.mock('../../../components/GradientButton', () => 'GradientButton');
jest.mock('../../../components/AnimatedSuccessCheckmark', () => 'SuccessCheckmark');
jest.mock('../../../components/AppButton', () => 'AppButton');
jest.mock('../../../components/BottomSheetModal', () => 'BottomSheetModal');
jest.mock('../../../components/NeutralCheckMark', () => 'NeutralCheckMark');
jest.mock('../../../components/SheetScrollView', () => 'SheetScrollView');
jest.mock('../../../theme/onboarding', () => ({useOnboardingTheme: () => ({typography: {}, colors: {}})}));
jest.mock('../../../components/SelectionSheet', () => ({__esModule: true, default: 'SelectionSheet', SelectionRow: 'SelectionRow'}));
jest.mock('../../../components/useSheetDismissal', () => () => ({close: jest.fn(), dismiss: jest.fn(), onClosed: jest.fn()}));
jest.mock('../../../containers/DeepLink/components/RequestReview/DeepLinkVerusIdDetailsSheet', () => 'VerusIdDetailsSheet');
jest.mock('../../../containers/DeepLink/components/RequestReview/OpenInAnotherWalletAction', () => 'OpenInAnotherWalletAction');
jest.mock('../../../containers/DeepLink/GenericRequestLoading', () => ({
  __esModule: true, default: 'GenericRequestLoading', GENERIC_REQUEST_LOADING_STEPS: {},
}));
jest.mock('../../../containers/DeepLink/InvoiceInfo/InvoiceInfo', () => 'InvoiceInfo');
jest.mock('../../../containers/DeepLink/AuthenticationRequestInfo/AuthenticationRequestInfo', () => 'AuthenticationRequestInfo');
jest.mock('../../../containers/DeepLink/IdentityUpdateRequestInfo/IdentityUpdateRequestInfo', () => 'IdentityUpdateRequestInfo');
jest.mock('../../../containers/DeepLink/AppEncryptionRequestInfo/AppEncryptionRequestInfo', () => 'AppEncryptionRequestInfo');
jest.mock('../../../containers/DeepLink/WalletBackupRequestInfo/WalletBackupRequestInfo', () => 'WalletBackupRequestInfo');
jest.mock('../../../containers/DeepLink/SpendableKeyRequestInfo/SpendableKeyRequestInfo', () => 'SpendableKeyRequestInfo');
jest.mock('../../../containers/DeepLink/UserDataRequestInfo/UserDataRequestInfo', () => 'UserDataRequestInfo');
jest.mock('../../../containers/DeepLink/DataPacketRequestInfo/DataPacketRequestInfo', () => 'DataPacketRequestInfo');
jest.mock('../../deeplink/handlers/authenticationRequestDetailsHandler', () => ({
  handleAuthenticationRequestDetailsVDXFObject: (...args) => mockHandleAuthentication(...args),
}));
jest.mock('../../deeplink/handlers/verusPayInvoiceDetailsHandler', () => ({}));
jest.mock('../../deeplink/handlers/identityUpdateRequestDetailsHandler', () => ({}));
jest.mock('../../deeplink/handlers/provisionIdentityDetailsHandler', () => ({}));
jest.mock('../../deeplink/handlers/appEncryptionRequestHandler', () => ({}));
jest.mock('../../deeplink/handlers/createWalletBackupDetailsHandler', () => ({}));
jest.mock('../../deeplink/handlers/spendableKeyDetailsHandler', () => ({}));
jest.mock('../../deeplink/handlers/userDataRequestHandler', () => ({}));
jest.mock('../../deeplink/handlers/dataPacketRequestHandler', () => ({}));
jest.mock('../../deeplink/isDeeplinkHandlerInstalled', () => ({isDeeplinkHandlerInstalled: async () => false}));
jest.mock('../../deeplink/pendingDeeplinkStorage', () => ({markPendingDeeplinkComplete: (...args) => mockMarkComplete(...args)}));
jest.mock('../../api/channels/verusid/callCreators', () => ({}));
jest.mock('../../../actions/actionCreators', () => jest.requireActual('../../../actions/actions/deeplink/creators/deeplink'));
jest.mock('axios', () => ({post: (...args) => mockPost(...args)}));
jest.mock('react-native-url-polyfill', () => ({URL: require('url').URL}));
jest.mock('../../CoinData/CoinData', () => ({getSystemNameFromSystemId: systemID => {
  if (systemID === 'i5w5MuNik5NtLcYmNzcvaoixooEebB6MGV') return 'VRSC';
  throw new Error('Unknown root system');
}}));
jest.mock('../../CoinData/CoinDirectory', () => ({CoinDirectory: {getBasicCoinObj: (...args) => mockCoinLookup(...args)}}));
jest.mock('../../api/channels/vrpc/callCreators', () => ({signGenericResponse: (...args) => mockSign(...args)}));
jest.mock('../../api/channels/vrpc/requests/verifyGenericResponse', () => ({verifyGenericResponse: (...args) => mockVerify(...args)}));
jest.mock('../../../actions/actions/alert/dispatchers/alert', () => ({createAlert: (...args) => mockAlert(...args), resolveAlert: jest.fn()}));
jest.mock('../../deeplink/genericResponse/encryptGenericResponseDetails', () => ({encryptGenericResponseDetails: (...args) => mockEncrypt(...args)}));
jest.mock('../../deeplink/genericResponse/prepareGenericResponseForSigning', () => ({prepareGenericResponseForSigning: jest.fn()}));
jest.mock('verusid-ts-client', () => ({
  primitives: require('verus-typescript-primitives'),
  hasAppAuthorizationRequest: () => false,
  requestsStorageIdentities: () => mockStorageLogin,
}));
jest.mock('../../appAuthorization/delegatedOperations', () => ({loadDelegatedResponse: (...args) => mockLoadDelegatedResponse(...args)}));
jest.mock('../../appAuthorization/channelScope', () => ({assertAppEncryptionSystem: () => mockEncryptionChannel}));
jest.mock('../../deeplink/validator/appEncryptionAuthorization', () => ({
  assertDelegatedResponseRelease: (...args) => mockGrantCheck(...args),
  assertAppEncryptionAuthorization: (...args) => mockEncryptionAuthorization(...args),
  getStorageLoginResponse: (...args) => mockStorageResponse(...args),
}));
jest.mock('../../deeplink/experimentalDeeplinks', () => ({
  ...jest.requireActual('../../deeplink/experimentalDeeplinks'),
  assertExperimentalGenericRequestAllowed: (...args) => mockExperimentalGate(...args),
}));
jest.mock('../../deeplink/genericResponse/responseDeliverySecurity', () => ({assertNoPlaintextAppEncryptionResponse: jest.fn(), assertSecurePostResponseUri: value => value}));
jest.mock('../../deeplink/validator/authenticationRequestValidator', () => ({
  assertAuthenticationRequestsNotExpired: jest.fn(),
  performAfterAuthenticationExpiryCheck: (_, operation) => operation(),
  signAfterAuthenticationExpiryCheck: (_, operation) => operation(),
}));
jest.mock('verus-typescript-primitives', () => ({
  ...jest.requireActual('verus-typescript-primitives'),
  AuthenticationResponseOrdinalVDXFObject: class {},
  // A request named "sign-in…" holds one sign-in detail, which
  // GenericRequestHome opens; "encryption" holds an app encryption detail.
  GenericRequest: class {
    fromBuffer(bytes) {
      this.marker = bytes.toString();
      const key = this.marker === 'encryption' ? 'app-encryption'
        : this.marker.startsWith('sign-in') ? jest.requireActual('verus-typescript-primitives').AUTHENTICATION_REQUEST_VDXF_KEY.vdxfid
          : null;
      this.details = key ? [{getIAddressKey: () => key}] : [];
    }
    details = [];
    responseURIs = mockResponseUris;
    hasEncryptResponseToAddress() { return false; }
    hasAppOrDelegatorID() { return mockScopedRequest; }
    getDetails(index) { return this.details[index]; }
    isTestnet() { return false; }
    toBuffer() { return Buffer.from(this.marker); }
  },
  GenericResponse: class {
    fromBuffer() {
      if (mockStorageLogin) this.details = [new (require('verus-typescript-primitives').AuthenticationResponseOrdinalVDXFObject)()];
    }
    details = [];
    signature = {systemID: {toIAddress: () => mockSignerSystemID}, identityID: {toIAddress: () => 'user-identity'}};
    toBuffer() { return Buffer.from('synthetic-response'); }
  },
  ResponseURI: {TYPE_POST: {toNumber: () => 1}, TYPE_REDIRECT: {toNumber: () => 2}},
  APP_ENCRYPTION_REQUEST_VDXF_KEY: {vdxfid: 'app-encryption'},
  IDENTITY_UPDATE_RESPONSE_VDXF_KEY: {vdxfid: 'identity-update'},
  GENERIC_RESPONSE_DEEPLINK_VDXF_KEY: {vdxfid: 'response'},
  VERUS_MOBILE_GENERIC_REQUEST_HANDLER_ID: 'mobile',
}));

const React = require('react');
const {act, create} = require('react-test-renderer');
const Complete = require('../../../containers/DeepLink/GenericRequestComplete/GenericRequestComplete').default;
const SignedInStack = require('../../../containers/RootStack/SignedInStackScreens/SignedInStackScreens').default;
const {GenericResponse} = require('verus-typescript-primitives');
const {deeplink} = require('../../../reducers/deeplink');
const {getAppEncryptionSessionKey} = require('../../deeplink/appEncryptionSession');
const {createGenericResponseDelivery} = require('../../deeplink/genericRequestDelivery');
const GenericRequestHome = require('../../../containers/DeepLink/GenericRequestHome/GenericRequestHome').default;
const deferred = () => {
  let resolve;
  const promise = new Promise(yes => {resolve = yes;});
  return {promise, resolve};
};
// A closed request stops its delivery at the next check, as GenericRequestHome does.
const openRequest = () => {
  const request = {closed: false};
  request.assertCurrent = () => {if (request.closed) throw new Error('Request closed');};
  return request;
};
const hex = value => Buffer.from(value).toString('hex');
const start = (request = openRequest(), args = {}, deliver = createGenericResponseDelivery()) => ({
  request,
  pending: deliver({requestBufferString: 'aa', responseBufferString: 'bb', assertCurrent: request.assertCurrent, ...args}),
});
let views;
// GenericRequestComplete renders delegated and storage-ID completions.
const mount = (params = {}) => {
  const navigation = {dispatch: jest.fn()};
  let view;
  act(() => {view = create(<Complete route={{params: {requestBufferString: 'aa', responseBufferString: 'bb', ...params}}} navigation={navigation} />);});
  views.add(view);
  return {view, navigation, complete: view.root.findByType('GradientButton').props.onPress};
};
beforeEach(() => {
  jest.clearAllMocks();
  views = new Set();
  mockSignerSystemID = 'i5w5MuNik5NtLcYmNzcvaoixooEebB6MGV';
  mockScopedRequest = false;
  mockStorageLogin = false;
  mockEncryptionChannel = true;
  mockEncryptionAuthorization.mockReset().mockResolvedValue(undefined);
  mockResponseUris = [{type: 1, getUriString: () => 'https://example.invalid/response'}];
  mockLoadDelegatedResponse.mockReset().mockResolvedValue(null);
  mockExperimentalGate.mockReset();
  mockGrantCheck.mockReset().mockResolvedValue(undefined);
  mockCoinLookup.mockReturnValue({id: 'VRSC', system_id: mockSignerSystemID});
  mockState = {authentication: {signedIn: true, activeAccount: {accountHash: 'account'}, sessionEpoch: 1},
    deeplink: {id: 'generic', data: 'aa', requestId: 1, passthrough: {pendingDeeplinkId: 'saved-gift'}}};
  mockDispatch.mockImplementation(action => {mockState = {...mockState, deeplink: deeplink(mockState.deeplink, action)};});
  mockEncrypt.mockResolvedValue(undefined);
  mockSign.mockResolvedValue(new GenericResponse());
  mockVerify.mockResolvedValue(true);
  mockPost.mockResolvedValue({});
  mockMarkComplete.mockResolvedValue(undefined);
  mockHandleAuthentication.mockImplementation(async (_request, response) => ({
    response, displayProps: {}, handledIndices: [],
  }));
  mockState.authentication.accounts = [{accountHash: 'account'}];
  mockState.settings = {generalWalletSettings: {}};
  mockOpenURL.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  act(() => views.forEach(view => view.unmount()));
  jest.useRealTimers();
});

// The request screen: GenericRequestHome opens the sign-in detail, the
// detail approves with auto delivery, and the delivery sheet sends the
// response. DeepLink passes finishRequest, which clears only this request's
// deeplink (resetDeeplinkData(requestId)) and runs the exit when it is still
// current; the dispatcher suite covers that guard.
const navigationState = {type: 'stack', index: 0, routes: [{key: 'deeplink', name: 'DeepLink'}]};
const renderHome = async (deeplink = 'sign-in') => {
  const props = {
    navigation: {navigate: jest.fn(), dispatch: jest.fn(), getState: () => navigationState, getParent: () => undefined},
    cancel: jest.fn(),
    finishRequest: jest.fn(action => action?.()),
    setLoading: jest.fn(),
  };
  let view;
  await act(async () => {view = create(<GenericRequestHome {...props} deeplinkData={hex(deeplink)} />);});
  views.add(view);
  return {view, props};
};
const respondedSignIn = () => {
  const response = new GenericResponse();
  response.details = [{getIAddressKey: () => 'sign-in-response'}];
  return response;
};
// The detail approves; GenericRequestHome starts the delivery on its own.
const approve = async view => {
  const {next} = view.root.findByType('AuthenticationRequestInfo').props;
  await act(async () => {next(respondedSignIn(), [0], {autoDeliverOnComplete: true});});
};
const deliverySheet = view => view.root.findAll(node => node.props.onRetry && node.props.status != null)[0];
const flushAsync = () => act(async () => {for (let i = 0; i < 5; i += 1) await Promise.resolve();});

it('delivers a current response once and clears only its request after completion', async () => {
  jest.useFakeTimers();
  const {view, props} = await renderHome();
  await approve(view);
  // A second start while the first delivery runs is ignored.
  await act(async () => {deliverySheet(view).props.onRetry();});
  await flushAsync();
  expect(mockSign).toHaveBeenCalledTimes(1);
  expect(mockPost).toHaveBeenCalledTimes(1);
  expect(mockMarkComplete).toHaveBeenCalledTimes(1);
  expect(mockMarkComplete).toHaveBeenCalledWith('saved-gift');
  expect(deliverySheet(view).props.status).toBe('success');
  expect(props.finishRequest).not.toHaveBeenCalled();
  // A posted response leaves the request after a short success pause.
  await act(async () => {jest.advanceTimersByTime(1000);});
  expect(props.finishRequest).toHaveBeenCalledTimes(1);
  expect(props.navigation.dispatch).toHaveBeenCalledTimes(1);
  expect(props.navigation.dispatch.mock.calls[0][0]).toMatchObject({type: 'RESET', index: 0, routes: [{name: 'SignedInStack'}]});
  expect(props.cancel).not.toHaveBeenCalled();
});

it('completes an app-encryption response on the selected PBaaS chain', async () => {
  mockSignerSystemID = jest.requireActual('verus-typescript-primitives').toIAddress('selectedchain', 'VRSC');
  const selectedCoin = {
    id: mockSignerSystemID,
    system_id: mockSignerSystemID,
    vrpc_endpoints: ['https://selected-chain.example.com'],
  };
  mockCoinLookup.mockImplementation(systemID => {
    if (systemID !== mockSignerSystemID) throw new Error('Unexpected signing chain');
    return selectedCoin;
  });
  await start(openRequest(), {requestBufferString: hex('encryption')}).pending;

  expect(mockCoinLookup).toHaveBeenCalledWith(mockSignerSystemID);
  expect(mockSign).toHaveBeenCalledWith(selectedCoin, expect.any(GenericResponse), expect.any(Object));
  expect(mockVerify).toHaveBeenCalledWith(selectedCoin, expect.any(GenericResponse));
  expect(mockPost).toHaveBeenCalledTimes(1);
  expect(mockAlert).not.toHaveBeenCalled();
});

it.each(['encrypt', 'sign', 'verify', 'post'])('stops completion after unmount while %s is pending', async phase => {
  const wait = deferred();
  const methods = {encrypt: mockEncrypt, sign: mockSign, verify: mockVerify, post: mockPost};
  methods[phase].mockReturnValueOnce(wait.promise);
  const {view, props} = await renderHome();
  await approve(view);
  await flushAsync();
  expect(methods[phase]).toHaveBeenCalledTimes(1);
  act(() => view.unmount());
  views.delete(view);
  await act(async () => {wait.resolve(phase === 'sign' ? new GenericResponse() : true);});
  await flushAsync();
  expect(mockPost).toHaveBeenCalledTimes(phase === 'post' ? 1 : 0);
  expect(mockMarkComplete).not.toHaveBeenCalled();
  expect(props.finishRequest).not.toHaveBeenCalled();
  expect(props.navigation.dispatch).not.toHaveBeenCalled();
  expect(mockAlert).not.toHaveBeenCalled();
});

it.each(['replacement', 'session'])('does not deliver or clear an old request after %s changes during signing', async change => {
  const wait = deferred();
  mockSign.mockReturnValueOnce(wait.promise);
  const {view, props} = await renderHome();
  await approve(view);
  await flushAsync();
  expect(mockSign).toHaveBeenCalledTimes(1);
  if (change === 'replacement') {
    // A new deeplink remounts the request session (GenericRequestHome key).
    await act(async () => {view.update(<GenericRequestHome {...props} deeplinkData={hex('sign-in-replacement')} />);});
    expect(mockHandleAuthentication).toHaveBeenCalledTimes(2);
  } else {
    mockState.authentication = {...mockState.authentication, sessionEpoch: 2};
  }
  await act(async () => {wait.resolve(new GenericResponse());});
  await flushAsync();
  expect(mockPost).not.toHaveBeenCalled();
  expect(mockMarkComplete).not.toHaveBeenCalled();
  expect(props.finishRequest).not.toHaveBeenCalled();
  expect(props.navigation.dispatch).not.toHaveBeenCalled();
  expect(mockAlert).not.toHaveBeenCalled();
});

it.each(['profile', 'network'])('discards an encryption response if the %s changes while it is prepared', async change => {
  const wait = deferred();
  mockEncrypt.mockReturnValueOnce(wait.promise);
  const {pending} = start(openRequest(), {requestBufferString: hex('encryption')});
  const settled = pending.catch(() => {});
  await act(async () => {await Promise.resolve();});
  if (change === 'profile') mockState.authentication.activeAccount = {accountHash: 'other'};
  else mockState.authentication.activeAccount.testnetOverrides = {VRSC: 'VRSCTEST'};
  await act(async () => {wait.resolve(); await settled;});
  await expect(pending).rejects.toThrow();
  expect(mockSign).not.toHaveBeenCalled();
  expect(mockPost).not.toHaveBeenCalled();
});

it('discards an encryption response if the network changes during final signing', async () => {
  const wait = deferred();
  mockSign.mockReturnValueOnce(wait.promise);
  const {pending} = start(openRequest(), {requestBufferString: hex('encryption')});
  const settled = pending.catch(() => {});
  await act(async () => { await Promise.resolve(); });
  mockState.authentication.activeAccount.testnetOverrides = {VRSC: 'VRSCTEST'};
  await act(async () => { wait.resolve(new GenericResponse()); await settled; });
  await expect(pending).rejects.toThrow();
  expect(mockPost).not.toHaveBeenCalled();
});

it('resets a mounted replacement response while an old completion is pending', async () => {
  const oldEncryption = deferred();
  const newSignature = deferred();
  mockEncrypt.mockReturnValueOnce(oldEncryption.promise);
  const {view, props} = await renderHome();
  await approve(view);
  await flushAsync();
  expect(mockEncrypt).toHaveBeenCalledTimes(1);
  expect(mockSign).not.toHaveBeenCalled();

  mockState.deeplink = {...mockState.deeplink, data: hex('sign-in-replacement'), requestId: 2};
  await act(async () => {view.update(<GenericRequestHome {...props} deeplinkData={hex('sign-in-replacement')} />);});
  // The replacement starts with no response and no delivery.
  expect(deliverySheet(view).props.status).toBe('idle');
  mockSign.mockReturnValueOnce(newSignature.promise);
  await approve(view);
  await flushAsync();
  await act(async () => {oldEncryption.resolve();});
  await flushAsync();
  // Only the replacement's delivery signs; the old one stops before signing.
  expect(mockSign).toHaveBeenCalledTimes(1);
  expect(mockPost).not.toHaveBeenCalled();
  await act(async () => {newSignature.resolve(new GenericResponse());});
  await flushAsync();
  expect(mockPost).toHaveBeenCalledTimes(1);
  expect(mockMarkComplete).toHaveBeenCalledTimes(1);
});

it('waits for replacement URL parsing, then returns the nested stack to verification', async () => {
  const {StackRouter, CommonActions} = jest.requireActual('@react-navigation/routers');
  const rootRouter = StackRouter({initialRouteName: 'SignedInStack'});
  const rootOptions = {routeNames: ['SignedInStack', 'DeepLink'], routeParamList: {}, routeGetIdList: {}};
  const childRouter = StackRouter({initialRouteName: 'VerifyDeepLink'});
  const childOptions = {routeNames: ['VerifyDeepLink', 'LoginRequestComplete'], routeParamList: {}, routeGetIdList: {}};
  let root = rootRouter.getInitialState(rootOptions);
  root = rootRouter.getStateForAction(root, CommonActions.navigate('DeepLink'), rootOptions);
  let child = childRouter.getInitialState(childOptions);
  child = childRouter.getStateForAction(child, CommonActions.navigate('LoginRequestComplete', {}), childOptions);
  root.routes[root.index].state = child;
  const navigation = {navigate: jest.fn((name, params) => {
    root = rootRouter.getStateForAction(root, CommonActions.navigate(name, params), rootOptions);
    // React Navigation passes a nested screen target to the child router.
    const target = root.routes[root.index].params;
    child = childRouter.getStateForAction(child, CommonActions.navigate(target.screen, target.params), childOptions);
    root.routes[root.index].state = child;
  })};

  mockState.deeplink = {...mockState.deeplink, url: 'verus://replacement', parsingUrl: true};
  let stack;
  act(() => {stack = create(<SignedInStack navigation={navigation} />);});
  views.add(stack);
  expect(navigation.navigate).not.toHaveBeenCalled();
  expect(child.routes[child.index].name).toBe('LoginRequestComplete');

  mockState.deeplink = {...mockState.deeplink, data: 'cc', requestId: 2, parsingUrl: false};
  await act(async () => stack.update(<SignedInStack navigation={navigation} />));
  expect(navigation.navigate).toHaveBeenCalledWith('DeepLink', {screen: 'VerifyDeepLink'});
  expect(child.routes.map(route => route.name)).toEqual(['VerifyDeepLink']);
  expect(mockState.deeplink).toMatchObject({data: 'cc', requestId: 2, url: null});
  // The old request's pending delivery is covered on the request screen:
  // "resets a mounted replacement response while an old completion is pending".
});

// GenericRequestComplete cases from the app authorization change (PR 269).
it('propagates redirect launch failure while retaining the exact signed response', async () => {
  const {
    deliverGenericResponse,
  } = require('../../deeplink/genericResponse/deliverGenericResponse');
  const response = new GenericResponse();
  const request = {
    responseURIs: [
      {type: 2, getUriString: () => 'https://example.invalid/return'},
    ],
  };
  mockOpenURL.mockRejectedValueOnce(new Error('Unable to open URL'));

  await expect(deliverGenericResponse(request, response)).rejects.toThrow(
    'Unable to open URL',
  );
  const destination = new URL(mockOpenURL.mock.calls[0][0]);
  expect(Buffer.from(destination.searchParams.get('response'), 'base64')).toEqual(
    response.toBuffer(),
  );
});

it.each([false, true])('rechecks the storage list immediately before handoff (changed=%s)', async changed => {
  mockScopedRequest = mockStorageLogin = true;
  const original = {toSha256: () => Buffer.from('original')};
  const current = changed ? {toSha256: () => Buffer.from('updated')} : original;
  mockStorageResponse.mockResolvedValueOnce(original).mockResolvedValueOnce(current);

  const {complete} = mount();
  await act(async () => complete());

  expect(mockEncrypt.mock.calls[0][0].response.details[0].data).toBe(original);
  expect(mockStorageResponse).toHaveBeenCalledTimes(2);
  expect(mockPost).toHaveBeenCalledTimes(changed ? 0 : 1);
});

it('delivers a restored delegated response without encrypting or signing it again', async () => {
  mockScopedRequest = true;
  const saved = new GenericResponse();
  saved.toBuffer = () => Buffer.from('frozen-signed-ciphertext');
  mockLoadDelegatedResponse.mockResolvedValue(saved);
  const {complete} = mount({appEncryptionSessionKey: getAppEncryptionSessionKey(mockState)});
  await act(async () => complete());
  expect(mockEncrypt).not.toHaveBeenCalled();
  expect(mockSign).not.toHaveBeenCalled();
  expect(mockVerify).toHaveBeenCalledWith(expect.any(Object), saved);
  expect(mockPost).toHaveBeenCalledWith('https://example.invalid/response', Buffer.from('frozen-signed-ciphertext'), expect.any(Object));
});

it.each([false, true])('retains the final signed response for manual export without a callback (restored=%s)', async restored => {
  mockScopedRequest = true;
  mockResponseUris = [];
  const signed = new GenericResponse();
  const bytes = Buffer.from('frozen-signed-encrypted-response');
  signed.toBuffer = () => bytes;
  if (restored) mockLoadDelegatedResponse.mockResolvedValue(signed);
  else mockSign.mockResolvedValue(signed);
  const {view, complete, navigation} = mount();
  await act(async () => complete());

  expect(mockPost).not.toHaveBeenCalled();
  expect(mockMarkComplete).not.toHaveBeenCalled();
  expect(navigation.dispatch).not.toHaveBeenCalled();
  const copy = () => view.root.findByProps({accessibilityLabel: 'Copy signed response'}).props.onPress();
  await act(async () => copy());
  expect(require('react-native').Clipboard.setString).toHaveBeenCalledWith(bytes.toString('hex'));
  require('react-native').Clipboard.setString.mockClear();
  mockExperimentalGate.mockImplementation(() => {
    throw new Error('Experimental requests disabled.');
  });
  await act(async () => copy());
  expect(require('react-native').Clipboard.setString).not.toHaveBeenCalled();
  expect(mockAlert).toHaveBeenCalledWith('Error', 'Experimental requests disabled.');
  const done = view.root.findByType('GradientButton');
  expect(done.props.children).toBe('Done');
  await act(async () => done.props.onPress());
  expect(mockSign).toHaveBeenCalledTimes(restored ? 0 : 1);
  expect(mockVerify).toHaveBeenCalledTimes(1);
  expect(mockMarkComplete).toHaveBeenCalledWith('saved-gift');
  expect(navigation.dispatch).toHaveBeenCalledTimes(1);
});

it.each([
  ['callback', true], ['clipboard', true], ['callback', false], ['clipboard', false],
])('blocks a revoked grant at %s handoff (restored=%s)', async (handoff, restored) => {
  const clipboard = require('react-native').Clipboard;
  mockScopedRequest = true;
  if (handoff === 'clipboard') mockResponseUris = [];
  // A freshly signed delegated response first becomes durable during signing.
  mockLoadDelegatedResponse.mockResolvedValue(new GenericResponse());
  if (!restored) mockLoadDelegatedResponse.mockResolvedValueOnce(null);
  const {view, complete} = mount();

  if (handoff === 'clipboard') {
    await act(async () => complete());
  }
  mockGrantCheck.mockRejectedValue(new Error('Grant revoked'));
  const submit = handoff === 'clipboard'
    ? view.root.findByProps({accessibilityLabel: 'Copy signed response'}).props.onPress
    : complete;
  await act(async () => submit());

  expect(mockGrantCheck).toHaveBeenCalledTimes(1);
  expect(mockAlert).toHaveBeenCalledWith('Error', 'Grant revoked');
  expect(mockPost).not.toHaveBeenCalled();
  expect(clipboard.setString).not.toHaveBeenCalled();
  expect(mockSign).toHaveBeenCalledTimes(restored ? 0 : 1);
  expect(mockMarkComplete).not.toHaveBeenCalled();
});

const NOT_AUTHORIZED = 'This app instance is no longer authorized. The saved response was not sent.';
const handoffUris = {
  post: [{type: 1, getUriString: () => 'https://example.invalid/response'}],
  redirect: [{type: 2, getUriString: () => 'https://example.invalid/return'}],
  copy: [],
};
const releaseCases = ['post', 'redirect', 'copy'].flatMap(handoff => [[handoff, true], [handoff, false]]);

// These delegated requests carry no encryption detail and ask for no storage
// identities (for example user data, a data packet or an identity update).
it.each(releaseCases)('releases a delegated non-encryption response by %s only after rechecking its grant (restored=%s)', async (handoff, restored) => {
  const clipboard = require('react-native').Clipboard;
  mockScopedRequest = true;
  mockEncryptionChannel = false;
  mockResponseUris = handoffUris[handoff];
  const saved = new GenericResponse();
  mockLoadDelegatedResponse.mockResolvedValue(saved);
  if (!restored) mockLoadDelegatedResponse.mockResolvedValueOnce(null);
  const {view, complete, navigation} = mount();

  await act(async () => complete());
  if (handoff === 'copy') {
    expect(mockGrantCheck).not.toHaveBeenCalled();
    await act(async () => view.root.findByProps({accessibilityLabel: 'Copy signed response'}).props.onPress());
  }

  expect(mockGrantCheck).toHaveBeenCalledTimes(1);
  expect(mockGrantCheck.mock.calls[0][1]).toEqual({systemID: mockSignerSystemID, identityID: 'user-identity'});
  expect(mockEncryptionAuthorization).not.toHaveBeenCalled();
  expect(mockSign).toHaveBeenCalledTimes(restored ? 0 : 1);
  expect(mockPost).toHaveBeenCalledTimes(handoff === 'post' ? 1 : 0);
  expect(mockOpenURL).toHaveBeenCalledTimes(handoff === 'redirect' ? 1 : 0);
  expect(clipboard.setString).toHaveBeenCalledTimes(handoff === 'copy' ? 1 : 0);
  expect(mockAlert).not.toHaveBeenCalled();
  expect(navigation.dispatch).toHaveBeenCalledTimes(handoff === 'copy' ? 0 : 1);
});

it.each(releaseCases)('does not release a delegated non-encryption response by %s after its grant is revoked (restored=%s)', async (handoff, restored) => {
  const clipboard = require('react-native').Clipboard;
  mockScopedRequest = true;
  mockEncryptionChannel = false;
  mockResponseUris = handoffUris[handoff];
  mockLoadDelegatedResponse.mockResolvedValue(new GenericResponse());
  if (!restored) mockLoadDelegatedResponse.mockResolvedValueOnce(null);
  mockGrantCheck.mockRejectedValue(new Error(NOT_AUTHORIZED));
  const {view, complete, navigation} = mount();

  await act(async () => complete());
  if (handoff === 'copy') {
    await act(async () => view.root.findByProps({accessibilityLabel: 'Copy signed response'}).props.onPress());
  }
  // A retry checks again and is blocked again.
  await act(async () => (handoff === 'copy'
    ? view.root.findByProps({accessibilityLabel: 'Copy signed response'}).props.onPress()
    : view.root.findByType('GradientButton').props.onPress()));

  expect(mockGrantCheck).toHaveBeenCalledTimes(2);
  expect(mockAlert).toHaveBeenCalledWith('Error', NOT_AUTHORIZED);
  expect(mockPost).not.toHaveBeenCalled();
  expect(mockOpenURL).not.toHaveBeenCalled();
  expect(clipboard.setString).not.toHaveBeenCalled();
  expect(mockMarkComplete).not.toHaveBeenCalled();
  expect(navigation.dispatch).not.toHaveBeenCalled();
  // The user is never stranded: the screen is idle and offers Cancel.
  expect(view.root.findAllByType('Loading')).toHaveLength(0);
  expect(view.root.findAllByType('Button').some(button => button.props.children === 'Cancel')).toBe(true);
});

it.each(['post', 'redirect', 'copy'])('leaves non-delegated %s delivery unchanged', async handoff => {
  const clipboard = require('react-native').Clipboard;
  mockScopedRequest = false;
  mockEncryptionChannel = false;
  mockResponseUris = handoffUris[handoff];
  mockGrantCheck.mockRejectedValue(new Error(NOT_AUTHORIZED));
  const {view, complete} = mount();

  await act(async () => complete());
  if (handoff === 'copy') {
    await act(async () => view.root.findByProps({accessibilityLabel: 'Copy signed response'}).props.onPress());
  }

  expect(mockLoadDelegatedResponse).not.toHaveBeenCalled();
  expect(mockGrantCheck).not.toHaveBeenCalled();
  expect(mockEncryptionAuthorization).not.toHaveBeenCalled();
  expect(mockSign).toHaveBeenCalledTimes(1);
  expect(mockPost).toHaveBeenCalledTimes(handoff === 'post' ? 1 : 0);
  expect(mockOpenURL).toHaveBeenCalledTimes(handoff === 'redirect' ? 1 : 0);
  expect(clipboard.setString).toHaveBeenCalledTimes(handoff === 'copy' ? 1 : 0);
  expect(mockAlert).not.toHaveBeenCalled();
});

it('leaves a wallet-controlled scoped request without a saved delegated response unchanged', async () => {
  mockScopedRequest = true;
  mockEncryptionChannel = false;
  const {complete} = mount();
  await act(async () => complete());

  expect(mockGrantCheck).not.toHaveBeenCalled();
  expect(mockEncryptionAuthorization).not.toHaveBeenCalled();
  expect(mockPost).toHaveBeenCalledTimes(1);
  expect(mockAlert).not.toHaveBeenCalled();
});

const cancelButton = view => view.root.findAllByType('Button').find(button => button.props.children === 'Cancel');
const confirmCancel = () => mockAlert.mockImplementation(title => (title === 'Cancel response?' ? Promise.resolve(true) : undefined));

it('offers Cancel on the manual-copy state and leaves like a finished request', async () => {
  mockResponseUris = [];
  const {view, complete, navigation} = mount();
  expect(cancelButton(view)).toBeUndefined();
  await act(async () => complete());

  expect(view.root.findByType('GradientButton').props.children).toBe('Done');
  confirmCancel();
  await act(async () => cancelButton(view).props.onPress());

  expect(mockAlert).toHaveBeenCalledWith('Cancel response?', expect.any(String), expect.any(Array), expect.any(Object));
  expect(mockState.deeplink).toMatchObject({id: null, data: {}});
  expect(navigation.dispatch).toHaveBeenCalledTimes(1);
  expect(navigation.dispatch.mock.calls[0][0].routes).toEqual([{name: 'SignedInStack'}]);
  expect(mockMarkComplete).not.toHaveBeenCalled();
});

it('keeps the request open when Cancel is not confirmed', async () => {
  mockResponseUris = [];
  const {view, complete, navigation} = mount();
  await act(async () => complete());
  mockAlert.mockResolvedValue(false);
  await act(async () => cancelButton(view).props.onPress());

  expect(navigation.dispatch).not.toHaveBeenCalled();
  expect(view.root.findByProps({accessibilityLabel: 'Copy signed response'})).toBeTruthy();
});

it('offers Cancel when entering the manual-copy state fails', async () => {
  mockResponseUris = [];
  const security = require('../../deeplink/genericResponse/responseDeliverySecurity');
  security.assertNoPlaintextAppEncryptionResponse.mockImplementationOnce(() => {
    throw new Error('Refusing to deliver an unencrypted app encryption response.');
  });
  const {view, complete, navigation} = mount();
  await act(async () => complete());

  expect(mockAlert).toHaveBeenCalledWith('Error', 'Refusing to deliver an unencrypted app encryption response.');
  expect(view.root.findAllByType('Loading')).toHaveLength(0);
  expect(view.root.findAllByProps({accessibilityLabel: 'Copy signed response'})).toHaveLength(0);
  confirmCancel();
  await act(async () => cancelButton(view).props.onPress());
  expect(navigation.dispatch).toHaveBeenCalledTimes(1);
  expect(mockState.deeplink).toMatchObject({id: null, data: {}});
});

it.each(['sign', 'verify'])('offers Cancel after a %s failure that is not a POST failure', async phase => {
  if (phase === 'sign') mockSign.mockRejectedValueOnce(new Error('Signing failed'));
  else mockVerify.mockResolvedValueOnce(false);
  const {view, complete, navigation} = mount();
  await act(async () => complete());

  expect(mockPost).not.toHaveBeenCalled();
  expect(view.root.findAllByType('Loading')).toHaveLength(0);
  confirmCancel();
  await act(async () => cancelButton(view).props.onPress());
  expect(navigation.dispatch).toHaveBeenCalledTimes(1);
});

it('returns from the spinner and lets the user leave when the session changes mid-completion', async () => {
  const wait = deferred();
  mockSign.mockReturnValueOnce(wait.promise);
  const {view, complete, navigation} = mount();
  let pending;
  await act(async () => {pending = complete(); await Promise.resolve();});
  mockState.authentication = {...mockState.authentication, sessionEpoch: 2};
  await act(async () => {wait.resolve(new GenericResponse()); await pending;});

  expect(mockPost).not.toHaveBeenCalled();
  expect(view.root.findAllByType('Loading')).toHaveLength(0);
  confirmCancel();
  await act(async () => cancelButton(view).props.onPress());
  expect(navigation.dispatch).toHaveBeenCalledTimes(1);
});

it('does not deliver a restored response after experimental requests are disabled during verification', async () => {
  const verification = deferred();
  mockScopedRequest = true;
  mockLoadDelegatedResponse.mockResolvedValue(new GenericResponse());
  mockVerify.mockReturnValueOnce(verification.promise);
  const {complete} = mount();
  let completion;
  await act(async () => { completion = complete(); });
  mockExperimentalGate.mockImplementation(() => { throw new Error('Experimental requests disabled.'); });
  await act(async () => { verification.resolve(true); await completion; });
  expect(mockPost).not.toHaveBeenCalled();
  expect(mockMarkComplete).not.toHaveBeenCalled();
});
