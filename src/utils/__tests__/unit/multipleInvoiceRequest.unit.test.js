const mockHandleAuthentication = jest.fn();
const mockHandleInvoice = jest.fn();
let mockState;

jest.mock('react-native', () => ({View: 'View', TouchableOpacity: 'TouchableOpacity'}));
jest.mock('react-native-paper', () => ({Portal: 'Portal', Text: 'Text'}));
jest.mock('react-redux', () => ({
  useSelector: selector => selector(mockState),
}));
jest.mock('../../../store', () => ({getState: () => mockState}));
jest.mock('react-native-safe-area-context', () => ({useSafeAreaInsets: () => ({top: 0})}));
jest.mock('verusid-ts-client', () => ({primitives: require('verus-typescript-primitives')}));
jest.mock('../../../styles', () => ({}));
jest.mock('../../../globals/colors', () => ({}));
jest.mock('../../../components/AnimatedActivityIndicatorBox', () => 'ActivityIndicator');
jest.mock('../../../components/ListSelectionModal/ListSelectionModal', () => 'SelectionModal');
jest.mock('../../../components/VerusIdDetailsModal/VerusIdDetailsModal', () => 'IdentityModal');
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
jest.mock('../../deeplink/handlers/verusPayInvoiceDetailsHandler', () => ({
  handleVerusPayInvoiceDetailsVDXFObject: mockHandleInvoice,
}));
jest.mock('../../deeplink/handlers/identityUpdateRequestDetailsHandler', () => ({}));
jest.mock('../../deeplink/handlers/provisionIdentityDetailsHandler', () => ({}));
jest.mock('../../deeplink/handlers/appEncryptionRequestHandler', () => ({}));
jest.mock('../../deeplink/handlers/createWalletBackupDetailsHandler', () => ({}));
jest.mock('../../deeplink/handlers/spendableKeyDetailsHandler', () => ({}));
jest.mock('../../deeplink/handlers/userDataRequestHandler', () => ({}));
jest.mock('../../deeplink/handlers/dataPacketRequestHandler', () => ({}));
jest.mock('../../deeplink/isDeeplinkHandlerInstalled', () => ({
  isDeeplinkHandlerInstalled: async () => false,
}));
jest.mock('../../api/channels/verusid/callCreators', () => ({}));
jest.mock('../../../actions/actions/alert/dispatchers/alert', () => ({createAlert: jest.fn()}));

const React = require('react');
const {act, create} = require('react-test-renderer');
const {
  AuthenticationRequestDetails,
  AuthenticationRequestOrdinalVDXFObject,
  AuthenticationResponseDetails,
  AuthenticationResponseOrdinalVDXFObject,
  GenericRequest,
  GenericResponse,
  toIAddress,
  VerusPayInvoiceDetails,
  VerusPayInvoiceDetailsOrdinalVDXFObject,
} = require('verus-typescript-primitives');
const GenericRequestHome = require('../../../containers/DeepLink/GenericRequestHome/GenericRequestHome').default;

const authentication = () => new AuthenticationRequestOrdinalVDXFObject({data: new AuthenticationRequestDetails()});
const invoice = () => {
  const details = new VerusPayInvoiceDetails({requestedcurrencyid: toIAddress('VRSC', 'VRSC')});
  details.setFlags({acceptsAnyAmount: true, acceptsAnyDestination: true});
  return new VerusPayInvoiceDetailsOrdinalVDXFObject({data: details});
};

describe('requests with several VerusPay invoices', () => {
  let renderer;
  let props;
  const mount = async details => {
    props = {
      deeplinkData: new GenericRequest({details}).toBuffer().toString('hex'),
      navigation: {
        navigate: jest.fn(),
        getState: () => ({type: 'stack', index: 1}),
        popToTop: jest.fn(),
      },
      cancel: jest.fn(),
    };
    await act(async () => { renderer = create(<GenericRequestHome {...props} />); });
  };
  const screen = () => renderer.root.findByType('InvoiceInfo').props;
  const pay = () => act(async () => screen().next(screen().response, [screen().detailIndex]));
  const skip = () => act(async () => screen().skip());

  beforeEach(() => {
    jest.clearAllMocks();
    mockState = {
      deeplink: {passthrough: {}, requestId: 1},
      authentication: {signedIn: true, activeAccount: {accountHash: 'profile'}, sessionEpoch: 1},
      settings: {generalWalletSettings: {enableExperimentalGenericRequests: true}},
    };
    const handler = async (_request, response) => ({response, displayProps: {}, handledIndices: []});
    mockHandleAuthentication.mockImplementation(handler);
    mockHandleInvoice.mockImplementation(handler);
  });

  afterEach(() => {
    if (renderer) act(() => renderer.unmount());
  });

  it('presents every invoice in order and completes once after the last one', async () => {
    await mount([invoice(), invoice(), invoice()]);

    for (const index of [0, 1, 2]) {
      expect(screen().detailIndex).toBe(index);
      expect(props.navigation.navigate).not.toHaveBeenCalled();
      expect(props.navigation.popToTop).toHaveBeenCalledTimes(index);
      await pay();
    }

    // The last invoice continues to the completion screen instead.
    expect(props.navigation.popToTop).toHaveBeenCalledTimes(2);
    expect(props.navigation.navigate).toHaveBeenCalledTimes(1);
    expect(props.navigation.navigate).toHaveBeenCalledWith('GenericRequestComplete', expect.any(Object));
    expect(props.cancel).not.toHaveBeenCalled();
  });

  it('continues with the remaining invoices after one is skipped', async () => {
    await mount([invoice(), invoice(), invoice()]);
    await pay();
    await skip();
    expect(screen().detailIndex).toBe(2);
    await skip();

    expect(props.navigation.navigate).toHaveBeenCalledTimes(1);
    expect(props.cancel).not.toHaveBeenCalled();
  });

  it('cancels instead of reporting success when every invoice is skipped', async () => {
    await mount([invoice(), invoice()]);
    await skip();
    await skip();

    expect(props.cancel).toHaveBeenCalledTimes(1);
    expect(props.navigation.navigate).not.toHaveBeenCalled();
  });

  it('still returns the sign-in response when every invoice after it is skipped', async () => {
    await mount([authentication(), invoice(), invoice()]);
    const response = new GenericResponse({details: [new AuthenticationResponseOrdinalVDXFObject({
      data: new AuthenticationResponseDetails(),
    })]});
    await act(async () => renderer.root.findByType('AuthenticationRequestInfo').props.next(response, [0]));
    expect(screen().detailIndex).toBe(1);
    await skip();
    await skip();

    expect(props.cancel).not.toHaveBeenCalled();
    expect(props.navigation.navigate).toHaveBeenCalledWith('GenericRequestComplete', expect.objectContaining({
      responseBufferString: response.toBuffer().toString('hex'),
    }));
  });

  it('counts a repeated skip of the same invoice once', async () => {
    await mount([invoice(), invoice()]);
    const {skip: firstSkip} = screen();
    await act(async () => { firstSkip(); firstSkip(); });

    expect(screen().detailIndex).toBe(1);
    expect(props.cancel).not.toHaveBeenCalled();
  });

  it('ignores a skip from a screen whose invoice was already handled', async () => {
    await mount([invoice(), invoice()]);
    await pay();
    await skip();
    // The last invoice stays mounted below the completion screen.
    await skip();

    expect(props.navigation.navigate).toHaveBeenCalledTimes(1);
    expect(props.cancel).not.toHaveBeenCalled();
  });
});
