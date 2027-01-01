// Every import of the redesigned Connect screens resolves (the app bundle is
// built elsewhere).
jest.mock(
  'react-native-vector-icons/MaterialCommunityIcons',
  () => 'MaterialCommunityIcons',
);

// The .svg icon modules have no Jest transform, as in the other screen tests.
jest.mock('../../../../images/customIcons/TwentyFourWordIcon', () => 'TwentyFourWordIcon', {virtual: true});
jest.mock('../../../../images/customIcons/EnterKeyIcon', () => 'EnterKeyIcon', {virtual: true});
jest.mock('../../../../images/customIcons/ScanQrIcon', () => 'ScanQrIcon', {virtual: true});

describe('Connect screens', () => {
  it('resolve every import', () => {
    expect(typeof require('../AppConnectRequest').default).toBe('function');
    expect(typeof require('../ConnectParts').ConnectStatusSheet).toBe('function');
    expect(typeof require('../../ConnectedApps/ConnectedApps').default).toBe('function');
    expect(typeof require('../../../Home/HomeWidgets/AppConnectNoticeCard').default).toBe('function');
    expect(typeof require('../../../Home/HomeWidgets/NotificationWidget').default).toBe('function');
    expect(typeof require('../../../Services/SignedInServicesHome').default).toBe('function');
    expect(typeof require('../../../RootStack/DeepLinkStackScreens/DeepLinkStackScreens').default).toBe('function');
  });
});
