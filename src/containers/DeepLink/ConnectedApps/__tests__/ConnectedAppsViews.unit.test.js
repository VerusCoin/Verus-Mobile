// Connected apps shows the list, the empty state and one app from the lead
// developer's inventory. Only his engine and the navigation shell are mocked.
let mockInventory;
let mockScreen;

jest.mock('react-redux', () =>
  require('../../../../tests/helpers/mockReactRedux')({useSelector: selector => selector({})}));
jest.mock('../../../../store', () => ({getState: () => ({}), subscribe: () => () => {}, dispatch: jest.fn()}));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('../../../../components/BottomSheetModal', () => ({visible, children}) => (visible ? children : null));
jest.mock('../../../../components/VerusIdDetailsModal/VerusIdDetailsModal', () => 'VerusIdDetailsModal');
jest.mock('../../../../utils/deeplink/appEncryptionSession', () => ({getAppEncryptionSessionKey: () => 'session'}));
jest.mock('../../../../utils/CoinData/CoinDirectory', () => ({
  CoinDirectory: {getBasicCoinObj: () => ({id: 'VRSCTEST', display_ticker: 'VRSCTEST'})},
}));
// The nested stack renders the screen the test names, with its params.
jest.mock('@react-navigation/stack', () => ({
  createStackNavigator: () => ({
    Navigator: ({children}) => children,
    Screen: ({name, children}) =>
      name === mockScreen.name
        ? children({navigation: {navigate: jest.fn(), goBack: jest.fn()}, route: {params: mockScreen.params}})
        : null,
  }),
}));

// His engine boundary.
jest.mock('../../../../utils/appAuthorization/jobs', () => ({
  captureAuthorizationContext: context => ({...context}),
  assertAuthorizationContext: context => context?.assertActive?.(),
  refreshAuthorizationJobs: jest.fn(async () => new Map()),
}));
jest.mock('../../../../utils/appAuthorization/connectedApps', () => ({
  invalidateConnectedApps: jest.fn(),
  loadConnectedApps: jest.fn(async () => mockInventory),
}));
jest.mock('../../../../utils/appAuthorization/storageManagement', () => ({
  addAuthorizationStorageToWallet: jest.fn(),
  removeAccess: jest.fn(),
}));
jest.mock('../../../../hooks/useAuthorizationIdentities', () => {
  const identities = [{identityID: 'iUser', systemID: 'iSys', title: 'maya@'}];
  return {useAuthorizationIdentities: () => identities};
});

const React = require('react');
const {act, create} = require('react-test-renderer');
const {SafeAreaProvider} = require('react-native-safe-area-context');
const {STORAGE_ACCESS_STATE} = require('../../../../utils/appAuthorization/constants');
const ConnectedApps = require('../ConnectedApps').default;

const user = {identityID: 'iUser', systemID: 'iSys', title: 'maya@'};
const journal = {
  key: 'journal',
  title: 'Journal@',
  appID: 'iApp',
  systemID: 'iSys',
  instances: [{key: 'd42', title: 'device42.Journal@', delegateID: 'iDelegate', systemID: 'iSys', users: [user]}],
  storage: [{
    key: 's1',
    title: '4f9a2c71d8e3b06a.Journal@',
    storageID: 'iStorage',
    storageSystemID: 'iSys',
    status: STORAGE_ACCESS_STATE.SHARED,
    users: [user],
    hasCredentials: true,
  }],
};

const texts = view =>
  view.root.findAll(node => typeof node.props?.children === 'string' || Array.isArray(node.props?.children))
    .flatMap(node => [].concat(node.props.children))
    .filter(child => typeof child === 'string');

const render = async () => {
  let view;
  await act(async () => {
    view = create(
      <SafeAreaProvider
        initialMetrics={{frame: {x: 0, y: 0, width: 390, height: 844}, insets: {top: 47, right: 0, bottom: 34, left: 0}}}>
        <ConnectedApps navigation={{canGoBack: () => true, goBack: jest.fn(), navigate: jest.fn(), getState: () => ({routeNames: []})}} />
      </SafeAreaProvider>,
    );
  });
  for (let i = 0; i < 4; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await act(async () => {
      await Promise.resolve();
    });
  }
  return view;
};

it('lists the apps, then the storage to check', async () => {
  mockScreen = {name: 'ConnectedApps'};
  mockInventory = {
    apps: [journal],
    errors: [],
    unassignedStorage: [{...journal.storage[0], key: 's2', title: '9c1e07b2a44d5f38.Notes@'}],
  };
  const view = await render();
  expect(texts(view)).toEqual(expect.arrayContaining([
    'Connected apps', 'Journal@', '1 install · 1 shared storage', 'Storage to check',
    '9c1e07b2a44d5f38.Notes@', 'The wallet cannot find its app.',
  ]));
});

it('shows the empty state without apps', async () => {
  mockScreen = {name: 'ConnectedApps'};
  mockInventory = {apps: [], errors: [], unassignedStorage: []};
  const view = await render();
  expect(texts(view)).toEqual(expect.arrayContaining(['No connected apps', 'How connecting works']));
});

it('shows one app with Disconnect and Remove access', async () => {
  mockScreen = {name: 'ConnectedApp', params: {appKey: 'journal'}};
  mockInventory = {apps: [journal], errors: [], unassignedStorage: []};
  const view = await render();
  expect(texts(view)).toEqual(expect.arrayContaining([
    'Journal@', 'Installs', 'Disconnect', 'Shared storage', '4f9a2c71d8e3b06a.Journal@', 'Remove access',
  ]));
});
