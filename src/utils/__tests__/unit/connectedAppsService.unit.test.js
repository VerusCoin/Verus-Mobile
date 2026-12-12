let mockState;
let mockServiceData;
const mockDispatch = jest.fn();
const mockRequestServiceStoredData = jest.fn();

jest.mock('react-redux', () => ({
  useSelector: selector => selector(mockState),
  connect: mapState => Component => props => require('react').createElement(Component, {
    ...mapState(mockState), ...props, dispatch: mockDispatch,
  }),
}));
jest.mock('react-native', () => ({SafeAreaView: 'SafeAreaView', ScrollView: 'ScrollView'}));
jest.mock('react-native-paper', () => ({
  Text: 'Text', Divider: 'Divider', List: {Item: 'List.Item', Icon: 'List.Icon', Subheader: 'List.Subheader'},
}));
jest.mock('../../auth/authBox', () => ({
  requestServiceStoredData: (...args) => mockRequestServiceStoredData(...args),
}));
jest.mock('../../../styles', () => ({defaultRoot: {}, root: {}, fullWidth: {}}));
jest.mock('../../../actions/actionCreators', () => ({clearSecureLoadingData: () => ({type: 'CLEAR_SECURE_LOADING'})}));
jest.mock('../../../containers/DeepLink/LinkedAppInstances/LinkedAppInstances', () => 'ConnectedAppsManagement');
jest.mock('../../../containers/Services/ServiceComponents/VerusIdService/VerusIdService', () => 'VerusIdService');
jest.mock('../../../containers/Services/ServiceComponents/WyreService/WyreService', () => 'WyreService');
jest.mock('../../../containers/Services/ServiceComponents/PbaasPreconvertService/PbaasPreconvertService', () => 'PbaasPreconvertService');
jest.mock('../../../containers/Services/ServiceComponents/GiftCardService/GiftCardService', () => 'GiftCardService');

const React = require('react');
const {act, create} = require('react-test-renderer');
const {default: Service, overviewBeneathServiceAction} = require('../../../containers/Services/Service/Service');
const {default: ServicesOverview, hasLocalConnectedAppsState} = require('../../../containers/Services/ServicesOverview/ServicesOverview');
const {CONNECTED_APPS_SERVICE_ID, GIFT_CARD_SERVICE_ID, VERUSID_SERVICE_ID} = require('../../constants/services');
const {authorizationNotifications} = require('../../appAuthorization/notifications');
const {AUTHORIZATION_STATUS} = require('../../appAuthorization/constants');

beforeEach(() => {
  jest.clearAllMocks();
  mockState = {
    authentication: {activeAccount: {accountHash: 'profile', disabledServices: {}}},
    settings: {generalWalletSettings: {enableExperimentalGenericRequests: false}},
    secureLoading: {successData: null},
    channelStore_verusid: {authorizationJobs: {}},
    services: {stored: {}},
  };
  mockServiceData = {};
  mockRequestServiceStoredData.mockReset().mockImplementation(async () => mockServiceData);
});
const flush = () => act(async () => {await Promise.resolve(); await Promise.resolve();});

it('lists Connected Apps with the other services only when experimental requests are enabled', () => {
  const navigation = {navigate: jest.fn()};
  let view;
  act(() => {view = create(<ServicesOverview navigation={navigation} />);});
  expect(view.root.findAllByProps({title: 'Connected Apps'})).toHaveLength(0);
  expect(view.root.findAllByProps({title: 'VerusID'})).toHaveLength(1);

  mockState.settings.generalWalletSettings.enableExperimentalGenericRequests = true;
  act(() => view.update(<ServicesOverview navigation={navigation} />));
  const row = view.root.findByProps({title: 'Connected Apps'});
  expect(row.props.description).toContain('shared storage identities');
  act(() => row.props.onPress());
  expect(navigation.navigate).toHaveBeenCalledWith('Service', {service: CONNECTED_APPS_SERVICE_ID});

  mockState.authentication.activeAccount.disabledServices[CONNECTED_APPS_SERVICE_ID] = true;
  act(() => view.update(<ServicesOverview navigation={navigation} />));
  expect(view.root.findAllByProps({title: 'Connected Apps'})).toHaveLength(0);
});

it('keeps Connected Apps listed with experimental requests disabled while the profile has a job to manage', async () => {
  const navigation = {navigate: jest.fn()};
  mockState.channelStore_verusid.authorizationJobs = {
    other: {id: 'other', accountHash: 'another-profile', status: AUTHORIZATION_STATUS.COMPLETE},
  };
  let view;
  act(() => {view = create(<ServicesOverview navigation={navigation} />);});
  await flush();
  expect(view.root.findAllByProps({title: 'Connected Apps'})).toHaveLength(0);

  // Any job of this profile counts, including a completed approval that left a grant to revoke.
  mockState.channelStore_verusid.authorizationJobs = {
    done: {id: 'done', accountHash: 'profile', status: AUTHORIZATION_STATUS.COMPLETE},
  };
  act(() => view.update(<ServicesOverview navigation={navigation} />));
  act(() => view.root.findByProps({title: 'Connected Apps'}).props.onPress());
  expect(navigation.navigate).toHaveBeenCalledWith('Service', {service: CONNECTED_APPS_SERVICE_ID});

  mockState.authentication.activeAccount.disabledServices[CONNECTED_APPS_SERVICE_ID] = true;
  act(() => view.update(<ServicesOverview navigation={navigation} />));
  expect(view.root.findAllByProps({title: 'Connected Apps'})).toHaveLength(0);
});

it('keeps Connected Apps listed with experimental requests disabled while local storage records exist', async () => {
  const navigation = {navigate: jest.fn()};
  mockState.services.stored[VERUSID_SERVICE_ID] = 'encrypted-v1';
  mockServiceData = {linked_ids: {VRSC: {user: 'user@'}}, storage_ids: {VRSC: {}}};
  let view;
  act(() => {view = create(<ServicesOverview navigation={navigation} />);});
  await flush();
  expect(mockRequestServiceStoredData).toHaveBeenCalledWith(VERUSID_SERVICE_ID);
  expect(view.root.findAllByProps({title: 'Connected Apps'})).toHaveLength(0);

  // The local record changes; the tile follows without any chain read.
  mockServiceData = {storage_ids: {VRSC: {storage: {name: 'storage@'}}}};
  mockState.services = {stored: {[VERUSID_SERVICE_ID]: 'encrypted-v2'}};
  act(() => view.update(<ServicesOverview navigation={navigation} />));
  await flush();
  expect(view.root.findAllByProps({title: 'Connected Apps'})).toHaveLength(1);

  mockServiceData = {};
  mockState.services = {stored: {[VERUSID_SERVICE_ID]: 'encrypted-v3'}};
  act(() => view.update(<ServicesOverview navigation={navigation} />));
  await flush();
  expect(view.root.findAllByProps({title: 'Connected Apps'})).toHaveLength(0);

  // An unreadable store never blocks the overview.
  mockRequestServiceStoredData.mockRejectedValue(new Error('locked'));
  mockState.services = {stored: {[VERUSID_SERVICE_ID]: 'encrypted-v4'}};
  act(() => view.update(<ServicesOverview navigation={navigation} />));
  await flush();
  expect(view.root.findAllByProps({title: 'VerusID'})).toHaveLength(1);
});

it('recognises local Connected Apps state from service data alone', () => {
  expect(hasLocalConnectedAppsState(undefined, 'profile')).toBe(false);
  expect(hasLocalConnectedAppsState({linked_ids: {VRSC: {user: 'user@'}}}, 'profile')).toBe(false);
  expect(hasLocalConnectedAppsState({storage_ids: {VRSC: {}, VRSCTEST: null}}, 'profile')).toBe(false);
  expect(hasLocalConnectedAppsState({storage_ids: {VRSC: {storage: {}}}}, 'profile')).toBe(true);
  expect(hasLocalConnectedAppsState({authorizationJobs: {accountHash: 'profile', jobs: {}}}, 'profile')).toBe(false);
  expect(hasLocalConnectedAppsState({authorizationJobs: {accountHash: 'profile', jobs: {a: {}}}}, 'profile')).toBe(true);
  expect(hasLocalConnectedAppsState({authorizationJobs: {accountHash: 'other', jobs: {a: {}}}}, 'profile')).toBe(false);
});

it('reuses the management screen with its selected user whatever the experimental setting', () => {
  const navigation = {navigate: jest.fn(), getState: () => undefined, dispatch: jest.fn()};
  const user = {identityID: 'user', systemID: 'system'};
  const route = {key: 'Service-1', params: {service: CONNECTED_APPS_SERVICE_ID, user}};
  let view;
  // Revocation and unfinished removals stay reachable with the setting off.
  act(() => {view = create(<Service navigation={navigation} route={route} />);});
  expect(JSON.stringify(view.toJSON())).not.toContain('Enable experimental deeplinks');
  expect(view.root.findByType('ConnectedAppsManagement').props.route.params.user).toBe(user);
  expect(view.root.findByType('ConnectedAppsManagement').props.navigation).toBe(navigation);

  mockState.settings.generalWalletSettings.enableExperimentalGenericRequests = true;
  act(() => view.update(<Service navigation={navigation} route={route} />));
  expect(view.root.findByType('ConnectedAppsManagement').props.route.params.user).toBe(user);
  expect(navigation.dispatch).not.toHaveBeenCalled();

  // Navigation may reuse the Service route when the user chooses another tile.
  act(() => view.update(<Service navigation={navigation} route={{key: 'Service-1', params: {service: GIFT_CARD_SERVICE_ID}}} />));
  expect(view.root.findAllByType('ConnectedAppsManagement')).toHaveLength(0);
  expect(view.root.findAllByType('GiftCardService')).toHaveLength(1);
});

it('puts the Services overview beneath a service opened first by a notification', () => {
  const {StackRouter, CommonActions} = jest.requireActual('@react-navigation/routers');
  const router = StackRouter({initialRouteName: 'Services'});
  const options = {routeNames: ['Services', 'Service', 'IdentityRegistration'], routeParamList: {}, routeGetIdList: {}};
  const user = {identityID: 'user', systemID: 'system'};
  const params = {service: CONNECTED_APPS_SERVICE_ID, user};
  // A nested navigate without `initial: false` makes Service the stack's only route.
  let state = router.getRehydratedState({routes: [{name: 'Service', params}]}, options);
  expect(state.routes.map(route => route.name)).toEqual(['Service']);
  const route = state.routes[0];
  const stackKey = state.key;
  const navigation = {
    navigate: jest.fn(),
    getState: () => state,
    // The navigator rehydrates the partial state a reset produces.
    dispatch: jest.fn(action => {
      state = router.getRehydratedState(router.getStateForAction(state, action, options), options);
    }),
  };
  let view;
  act(() => {view = create(<Service navigation={navigation} route={route} />);});
  view.root.findByType('ConnectedAppsManagement');

  expect(navigation.dispatch).toHaveBeenCalledTimes(1);
  expect(navigation.dispatch.mock.calls[0][0].target).toBe(stackKey);
  expect(state.routes.map(item => item.name)).toEqual(['Services', 'Service']);
  expect(state.index).toBe(1);
  // The mounted screen is kept, with its parameters.
  expect(state.routes[1].key).toBe(route.key);
  expect(state.routes[1].params).toEqual(params);
  // Back now returns to the overview.
  state = router.getStateForAction(state, CommonActions.goBack(), options);
  expect(state.routes.map(item => item.name)).toEqual(['Services']);

  // An ordinary stack is left alone.
  const ordinary = router.getRehydratedState({routes: [{name: 'Services'}, {name: 'Service', params}]}, options);
  expect(overviewBeneathServiceAction(ordinary, ordinary.routes[1])).toBeNull();
  expect(overviewBeneathServiceAction(undefined, route)).toBeNull();
  expect(overviewBeneathServiceAction({...ordinary, routeNames: ['Linked']}, ordinary.routes[1])).toBeNull();
});

it('does not open the experimental service from a saved passthrough while disabled with nothing to manage', () => {
  mockState.secureLoading.successData = {service: CONNECTED_APPS_SERVICE_ID};
  const navigation = {navigate: jest.fn()};
  act(() => {create(<ServicesOverview navigation={navigation} />);});
  expect(navigation.navigate).not.toHaveBeenCalled();
  expect(mockDispatch).toHaveBeenCalledWith({type: 'CLEAR_SECURE_LOADING'});
});

it('opens a saved authorization approval in its request flow', () => {
  const jobs = {
    approval: {id: 'approval', accountHash: 'profile',
      status: AUTHORIZATION_STATUS.WAITING, createdAt: 2},
  };
  const notices = authorizationNotifications(jobs, 'profile');
  const navigation = {navigate: jest.fn()};
  expect(notices).toHaveLength(1);
  notices[0].onAction({navigation});
  expect(navigation.navigate).toHaveBeenLastCalledWith('DeepLink', {
    screen: 'AppAuthorizationRequestInfo', params: {jobId: 'approval'},
  });
});
