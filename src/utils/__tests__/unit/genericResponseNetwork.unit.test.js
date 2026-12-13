const mockHandleAuthentication = jest.fn();
const mockDeliverResponse = jest.fn();
const mockHandleEncryption = jest.fn();
let mockState;

jest.mock('react-native', () => require('../../../tests/helpers/mockReactNative')({
  StyleSheet: {create: styles => styles},
  View: 'View',
  TouchableOpacity: 'TouchableOpacity',
}));
jest.mock('react-native-paper', () => ({Portal: 'Portal', Text: 'Text'}));
jest.mock('react-redux', () => {
  const dispatch = jest.fn();
  return {useDispatch: () => dispatch, useSelector: selector => selector(mockState)};
});
jest.mock('../../../store', () => ({getState: () => mockState}));
jest.mock('react-native-safe-area-context', () => ({SafeAreaProvider: 'SafeAreaProvider', useSafeAreaInsets: () => ({top: 0})}));
jest.mock('verusid-ts-client', () => ({
  primitives: require('verus-typescript-primitives'),
  // GenericRequestHome routes storage-ID sign-ins to the delegated completion screen.
  requestsStorageIdentities: (...args) =>
    jest.requireActual('verusid-ts-client/lib/requests/validation').requestsStorageIdentities(...args),
}));
jest.mock('../../../styles', () => ({}));
jest.mock('../../../globals/colors', () => ({}));
jest.mock('../../../components/AnimatedActivityIndicatorBox', () => 'ActivityIndicator');
jest.mock('../../../components/AnimatedSuccessCheckmark', () => 'SuccessCheckmark');
jest.mock('../../../components/AppButton', () => 'AppButton');
jest.mock('../../../components/BottomSheetModal', () => 'BottomSheetModal');
jest.mock('../../../components/NeutralCheckMark', () => 'NeutralCheckMark');
jest.mock('../../../components/SheetScrollView', () => 'SheetScrollView');
jest.mock('../../../theme/onboarding', () => ({useOnboardingTheme: () => ({typography: {}, colors: {}})}));
jest.mock('../../../components/SelectionSheet', () => ({__esModule: true, default: 'SelectionSheet', SelectionRow: 'SelectionRow'}));
jest.mock('../../../components/useSheetDismissal', () => () => ({close: jest.fn(), dismiss: jest.fn(), onClosed: jest.fn()}));
jest.mock('../../../containers/DeepLink/components/RequestReview/DeepLinkVerusIdDetailsSheet', () => 'VerusIdDetailsSheet');
jest.mock('../../../containers/DeepLink/GenericRequestLoading', () => ({
  __esModule: true,
  default: 'GenericRequestLoading',
  GENERIC_REQUEST_LOADING_STEPS: {},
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
  handleAuthenticationRequestDetailsVDXFObject: mockHandleAuthentication,
}));
jest.mock('../../deeplink/handlers/verusPayInvoiceDetailsHandler', () => ({}));
jest.mock('../../deeplink/handlers/identityUpdateRequestDetailsHandler', () => ({}));
jest.mock('../../deeplink/handlers/provisionIdentityDetailsHandler', () => ({}));
jest.mock('../../deeplink/handlers/appEncryptionRequestHandler', () => ({handleAppEncryptionRequestVDXFObject: mockHandleEncryption}));
jest.mock('../../deeplink/handlers/createWalletBackupDetailsHandler', () => ({}));
jest.mock('../../deeplink/handlers/spendableKeyDetailsHandler', () => ({}));
jest.mock('../../deeplink/handlers/userDataRequestHandler', () => ({}));
jest.mock('../../deeplink/handlers/dataPacketRequestHandler', () => ({}));
jest.mock('../../deeplink/genericRequestDelivery', () => ({
  GENERIC_REQUEST_DELIVERY_TYPES: {NONE: 'none', POST: 'post', REDIRECT: 'redirect'},
  createGenericResponseDelivery: () => mockDeliverResponse,
  getGenericRequestDeliveryInfo: () => ({type: 'none'}),
}));
jest.mock('../../deeplink/pendingDeeplinkStorage', () => ({markPendingDeeplinkComplete: jest.fn()}));
jest.mock('../../deeplink/isDeeplinkHandlerInstalled', () => ({
  isDeeplinkHandlerInstalled: async () => false,
}));
jest.mock('../../api/channels/verusid/callCreators', () => ({}));
jest.mock('../../../actions/actions/alert/dispatchers/alert', () => ({createAlert: jest.fn()}));
jest.mock('../../../actions/actionCreators', () => ({resetDeeplinkData: jest.fn()}));

const React = require('react');
const {act, create} = require('react-test-renderer');
const {
  AuthenticationRequestDetails,
  AuthenticationRequestOrdinalVDXFObject,
  AuthenticationResponseDetails,
  AuthenticationResponseOrdinalVDXFObject,
  CompactIAddressObject,
  GenericRequest,
  GenericResponse,
  AppEncryptionRequestDetails,
  AppEncryptionRequestOrdinalVDXFObject,
} = require('verus-typescript-primitives');
const GenericRequestHome = require('../../../containers/DeepLink/GenericRequestHome/GenericRequestHome').default;
const {createAlert} = require('../../../actions/actions/alert/dispatchers/alert');
const {getAppEncryptionSessionKey} = require('../../deeplink/appEncryptionSession');
const requestHex = (name = 'original', count = 1) => new GenericRequest({
  details: Array.from({length: count}, () => new AuthenticationRequestOrdinalVDXFObject({
    data: new AuthenticationRequestDetails({requestID: CompactIAddressObject.fromFQN(`${name}@`, 'VRSC')}),
  })),
}).toBuffer().toString('hex');

describe('generic response network context during request handling', () => {
  let renderer;

  beforeEach(() => {
    jest.clearAllMocks();
    mockState = {
      deeplink: {passthrough: {}, requestId: 1},
      authentication: {signedIn: true, activeAccount: {accountHash: 'profile'}, accounts: [{accountHash: 'profile'}], sessionEpoch: 1},
      settings: {generalWalletSettings: {enableExperimentalGenericRequests: true}},
    };

    mockHandleAuthentication.mockImplementation(async (_request, response) => ({
      response,
      displayProps: {},
      handledIndices: [],
    }));
    mockDeliverResponse.mockResolvedValue({type: 'none'});
    mockHandleEncryption.mockImplementation(async (_request, response) => ({response, displayProps: {}, handledIndices: []}));
  });

  afterEach(() => {
    if (renderer) act(() => renderer.unmount());
  });

  it('stops processing later request details after a failed handler ends the flow on the error screen', async () => {
    mockHandleAuthentication.mockRejectedValueOnce(new Error('Invalid first detail'));
    const cancel = jest.fn();
    const warning = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await act(async () => {
      renderer = create(<GenericRequestHome deeplinkData={requestHex('original', 2)} navigation={{navigate: jest.fn()}} cancel={cancel} />);
    });
    expect(mockHandleAuthentication).toHaveBeenCalledTimes(1);
    expect(createAlert).not.toHaveBeenCalled();
    const loading = renderer.root.findByType('GenericRequestLoading');
    expect(loading.props.error).toMatchObject({title: 'Cannot open request', canRetry: true});
    expect(cancel).not.toHaveBeenCalled();
    act(() => loading.props.onCancel());
    expect(cancel).toHaveBeenCalledTimes(1);
    warning.mockRestore();
  });

  it('ignores old handler completion when a new deeplink replaces a pending request', async () => {
    let release;
    mockHandleAuthentication.mockImplementationOnce((_request, response) => new Promise(resolve => {
      release = () => resolve({response, displayProps: {marker: 'old-result'}, handledIndices: []});
    })).mockImplementationOnce(async (_request, response) => ({response, displayProps: {marker: 'new-result'}, handledIndices: []}));
    const props = {navigation: {navigate: jest.fn()}, cancel: jest.fn()};
    await act(async () => { renderer = create(<GenericRequestHome {...props} deeplinkData={requestHex()} />); });
    await act(async () => { renderer.update(<GenericRequestHome {...props} deeplinkData={requestHex('replacement')} />); });
    expect(mockHandleAuthentication).toHaveBeenCalledTimes(2);
    expect(renderer.root.findByType('AuthenticationRequestInfo').props.marker).toBe('new-result');
    await act(async () => { release(); });
    expect(renderer.root.findByType('AuthenticationRequestInfo').props.marker).toBe('new-result');
    expect(props.cancel).not.toHaveBeenCalled();
  });

  it('does not advance a canceled request when its former child later completes', async () => {
    const props = {navigation: {navigate: jest.fn()}, cancel: jest.fn()};
    await act(async () => { renderer = create(<GenericRequestHome {...props} deeplinkData={requestHex()} />); });
    const screen = renderer.root.findByType('AuthenticationRequestInfo');
    act(() => screen.props.cancel());
    act(() => screen.props.cancel());
    await act(async () => screen.props.next(new GenericResponse(), [0]));
    expect(props.cancel).toHaveBeenCalledTimes(1);
    expect(props.navigation.navigate).not.toHaveBeenCalled();
  });

  it('ignores a former child cancel after replacing its request', async () => {
    const props = {navigation: {navigate: jest.fn()}, cancel: jest.fn()};
    await act(async () => { renderer = create(<GenericRequestHome {...props} deeplinkData={requestHex()} />); });
    const oldCancel = renderer.root.findByType('AuthenticationRequestInfo').props.cancel;
    await act(async () => { renderer.update(<GenericRequestHome {...props} deeplinkData={requestHex('replacement')} />); });
    act(() => oldCancel());
    expect(props.cancel).not.toHaveBeenCalled();
    expect(renderer.root.findAllByType('AuthenticationRequestInfo')).toHaveLength(1);
  });

  it.each(['profile', 'epoch', 'network'])('discards an approved encryption response between request details when the %s changes', async change => {
    const request = new GenericRequest({details: [
      new AppEncryptionRequestOrdinalVDXFObject({data: new AppEncryptionRequestDetails()}),
      new AuthenticationRequestOrdinalVDXFObject({data: new AuthenticationRequestDetails()}),
    ]});
    const props = {deeplinkData: request.toBuffer().toString('hex'), navigation: {navigate: jest.fn()}, cancel: jest.fn()};
    await act(async () => { renderer = create(<GenericRequestHome {...props} />); });
    const encryptionScreen = renderer.root.findByType('AppEncryptionRequestInfo');
    const response = new GenericResponse({details: [new AuthenticationResponseOrdinalVDXFObject({
      data: new AuthenticationResponseDetails(),
    })]});
    await act(async () => encryptionScreen.props.next(response, [0]));
    const nextDetail = renderer.root.findByType('AuthenticationRequestInfo');
    expect(nextDetail.props.response.details).toHaveLength(1);

    if (change === 'profile') mockState.authentication.activeAccount = {accountHash: 'other'};
    if (change === 'epoch') mockState.authentication.sessionEpoch++;
    if (change === 'network') mockState.authentication.activeAccount.testnetOverrides = {VRSC: 'VRSCTEST'};
    await act(async () => nextDetail.props.next(response, [1]));
    expect(props.navigation.navigate).not.toHaveBeenCalled();
    await act(async () => renderer.update(<GenericRequestHome {...props} />));
    expect(renderer.root.findByType('AppEncryptionRequestInfo').props.response.details).toEqual([]);
    expect(mockHandleEncryption).toHaveBeenCalledTimes(2);
  });

  it('delivers the approved encryption response once its request is complete', async () => {
    const request = new GenericRequest({details: [
      new AppEncryptionRequestOrdinalVDXFObject({data: new AppEncryptionRequestDetails()}),
    ]});
    const props = {deeplinkData: request.toBuffer().toString('hex'), navigation: {navigate: jest.fn()}, cancel: jest.fn()};
    await act(async () => { renderer = create(<GenericRequestHome {...props} />); });
    const screen = renderer.root.findByType('AppEncryptionRequestInfo');
    const response = new GenericResponse({details: [new AuthenticationResponseOrdinalVDXFObject({
      data: new AuthenticationResponseDetails(),
    })]});
    await act(async () => screen.props.next(response, [0]));
    expect(mockDeliverResponse).toHaveBeenCalledTimes(1);
    const [{requestBufferString, responseBufferString}] = mockDeliverResponse.mock.calls[0];
    expect(requestBufferString).toBe(props.deeplinkData);
    const received = new GenericResponse();
    received.fromBuffer(Buffer.from(responseBufferString, 'hex'));
    expect(received.details).toHaveLength(1);
    expect(props.navigation.navigate).not.toHaveBeenCalled();
  });

  it.each([
    ['VRSCTEST', false],
    ['VRSCTEST', true],
    ['VRSC', false],
    ['VRSC', true],
  ])('preserves %s compact IDs when a child returns a fresh response: %s', async (rootSystemName, freshResponse) => {
    const isTestnet = rootSystemName === 'VRSCTEST';
    // A mistaken mainnet parse would strip .vrsc from this testnet name
    // on the next serialization, even if the envelope flag is corrected later.
    const requestID = CompactIAddressObject.fromFQN('alice.vrsc@', rootSystemName);
    const request = new GenericRequest({
      details: [new AuthenticationRequestOrdinalVDXFObject({
        data: new AuthenticationRequestDetails({requestID}),
      })],
    });
    if (isTestnet) request.setIsTestnet();

    await act(async () => {
      renderer = create(<GenericRequestHome
        deeplinkData={request.toBuffer().toString('hex')}
        navigation={{}}
        cancel={jest.fn()}
      />);
    });

    expect(mockHandleAuthentication).toHaveBeenCalledTimes(1);
    expect(mockHandleAuthentication.mock.calls[0][1].isTestnet()).toBe(isTestnet);
    const screen = renderer.root.findByType('AuthenticationRequestInfo');
    let response = freshResponse ? new GenericResponse() : screen.props.response;
    response.details = [new AuthenticationResponseOrdinalVDXFObject({
      data: new AuthenticationResponseDetails({
        requestID: screen.props.request.details[0].data.requestID,
      }),
    })];
    response.setFlags();

    if (!freshResponse) {
      // Authentication and identity flows clone an existing response this way.
      const cloned = new GenericResponse();
      cloned.fromBuffer(response.toBuffer());
      response = cloned;
    }

    await act(async () => {
      await screen.props.next(response, [0]);
    });

    expect(mockDeliverResponse).toHaveBeenCalledTimes(1);
    const [{responseBufferString}] = mockDeliverResponse.mock.calls[0];
    const received = new GenericResponse();
    received.fromBuffer(Buffer.from(responseBufferString, 'hex'));
    expect(received.isTestnet()).toBe(isTestnet);
    expect(received.details[0].data.requestID.rootSystemName).toBe(rootSystemName);
    expect(received.details[0].data.requestID.toIAddress()).toBe(requestID.toIAddress());
  });
});
