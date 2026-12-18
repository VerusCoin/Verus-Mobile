let mockState;

jest.mock('react-native', () => ({
  Dimensions: {get: () => ({width: 0, height: 0})},
  Platform: {OS: 'ios'},
  SafeAreaView: 'SafeAreaView',
  ScrollView: 'ScrollView',
  TouchableOpacity: 'TouchableOpacity',
  View: 'View',
}));
jest.mock('react-native-paper', () => ({Portal: 'Portal', Text: 'Text'}));
jest.mock('react-native-safe-area-context', () => ({useSafeAreaInsets: () => ({bottom: 0})}));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-redux', () => ({useSelector: selector => selector(mockState)}));
jest.mock('../../../hooks/useObjectSelector', () => ({useObjectSelector: selector => selector(mockState)}));
jest.mock('verusid-ts-client', () => ({primitives: require('verus-typescript-primitives')}));
jest.mock('../../../styles', () => ({invoiceInfoStyles: {}}));
jest.mock('../../../globals/colors', () => ({}));
jest.mock('../../../components/Button', () => 'Button');
jest.mock('../../../components/GradientButton', () => 'GradientButton');
jest.mock('../../../components/RequestSigner', () => ({
  __esModule: true, default: 'RequestSigner', getRequestSignerLabel: () => '',
}));
jest.mock('../../../components/AnimatedActivityIndicatorBox', () => 'Loading');
jest.mock('../../../components/VerusIdDetailsModal/VerusIdDetailsModal', () => 'IdentityModal');
jest.mock('../../../components/ListSelectionModal/ListSelectionModal', () => 'SelectionModal');
jest.mock('../../api/channels/verusid/callCreators', () => ({}));
jest.mock('../../CoinData/CoinData', () => ({getSystemNameFromSystemId: () => 'VRSC'}));
jest.mock('../../CoinData/CoinDirectory', () => ({CoinDirectory: {}}));
jest.mock('../../clipboard/clipboard', () => ({copyToClipboard: jest.fn()}));
jest.mock('../../../actions/actions/sendModal/dispatchers/sendModal', () => ({openAuthenticateUserModal: jest.fn()}));
jest.mock('../../../actions/actions/alert/dispatchers/alert', () => ({createAlert: jest.fn(), resolveAlert: jest.fn()}));

const React = require('react');
const {act, create} = require('react-test-renderer');
const {toIAddress, VerusPayInvoiceDetails} = require('verus-typescript-primitives');
const InvoiceInfo = require('../../../containers/DeepLink/InvoiceInfo/InvoiceInfo').default;

describe('invoice request actions', () => {
  let renderer;
  const mount = params => {
    const details = new VerusPayInvoiceDetails({requestedcurrencyid: toIAddress('VRSC', 'VRSC')});
    details.setFlags({acceptsAnyAmount: true, acceptsAnyDestination: true});
    const props = {
      detailsBufferString: details.toBuffer().toString('hex'),
      invoiceVersion: details.verusPayVersion.toString(),
      currencyDefinition: {fullyqualifiedname: 'VRSC'},
      coinObj: {id: 'VRSC'},
      navigation: {navigate: jest.fn()},
      cancel: jest.fn(),
      skip: jest.fn(),
      ...params,
    };
    act(() => { renderer = create(<InvoiceInfo {...props} />); });
    return props;
  };
  const secondary = () => renderer.root.findByType('Button').props;
  const primary = () => renderer.root.findByType('GradientButton').props;
  const texts = () => renderer.root.findAllByType('Text').map(text => text.props.children);

  beforeEach(() => {
    mockState = {
      authentication: {signedIn: true, accounts: [], activeAccount: {testnetOverrides: {}}},
      sendModal: {type: null},
    };
  });

  afterEach(() => act(() => renderer.unmount()));

  it.each([undefined, 1])('cancels the whole request when it has a single invoice (count=%s)', invoiceCount => {
    const props = mount({invoiceNumber: invoiceCount, invoiceCount});
    expect(secondary().children).toBe('Cancel');
    expect(primary().children).toBe('Continue');
    expect(texts()).not.toContain('Payment 1 of 1');
    act(() => secondary().onPress());

    expect(props.cancel).toHaveBeenCalledTimes(1);
    expect(props.skip).not.toHaveBeenCalled();
  });

  it('skips only the current invoice when the request has several', () => {
    const props = mount({invoiceNumber: 2, invoiceCount: 3});
    expect(secondary().children).toBe('Skip');
    expect(primary().children).toBe('Approve');
    expect(texts()).toContain('Payment 2 of 3');
    act(() => secondary().onPress());

    expect(props.skip).toHaveBeenCalledTimes(1);
    expect(props.cancel).not.toHaveBeenCalled();
    act(() => primary().onPress());
    expect(props.navigation.navigate).toHaveBeenCalledWith('InvoicePaymentConfiguration', expect.any(Object));
  });
});
