let mockState;
let mockInventory;
let mockInnerNavigation;
const mockLoadConnectedApps = jest.fn();
const mockRemoveAccess = jest.fn();
const mockInvalidate = jest.fn();
const mockAddToWallet = jest.fn();
const mockGetIdentity = jest.fn();
const mockFriendlyNames = jest.fn();
const mockScrollTo = jest.fn();
const mockRefreshJobs = jest.fn();
const mockParentBack = jest.fn();
const mockParentNavigate = jest.fn();

jest.mock('react-native', () => ({
  SafeAreaView: 'SafeAreaView',
  View: 'View',
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  KeyboardAvoidingView: 'KeyboardAvoidingView',
  RefreshControl: 'RefreshControl',
  Keyboard: {dismiss: jest.fn()},
  Platform: {OS: 'ios'},
  StyleSheet: {create: value => value, hairlineWidth: 1},
  Alert: {alert: jest.fn()},
}));
jest.mock('react-native-paper', () => ({
  ActivityIndicator: 'ActivityIndicator',
  Text: 'Text',
  List: {
    Item: props => require('react').createElement('ListItem', props,
      require('react').createElement('Text', null, props.title),
      require('react').createElement('Text', null, props.description)),
    Icon: 'ListIcon',
  },
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({bottom: 20}),
}));
jest.mock('@react-navigation/elements', () => ({
  useHeaderHeight: () => 96,
  HeaderBackButton: 'HeaderBackButton',
}));
jest.mock('@react-navigation/stack', () => ({
  createStackNavigator: () => {
    const React = require('react');
    const Navigator = ({children, initialRouteName, screenOptions}) => {
      const screens = React.Children.toArray(children);
      const [routes, setRoutes] = React.useState([
        {name: initialRouteName || screens[0].props.name, params: {}},
      ]);
      const route = routes[routes.length - 1];
      const navigation = {
        navigate: (name, params) => setRoutes(current => [...current, {name, params}]),
        push: (name, params) => setRoutes(current => [...current, {name, params}]),
        goBack: () => setRoutes(current => current.slice(0, -1)),
        canGoBack: () => routes.length > 1,
        getState: () => ({routes, index: routes.length - 1}),
        setOptions: jest.fn(),
      };
      mockInnerNavigation = navigation;
      const selected = screens.find(screen => screen.props.name === route.name);
      const options = {
        ...(typeof screenOptions === 'function'
          ? screenOptions({route, navigation}) : screenOptions),
        ...(typeof selected.props.options === 'function'
          ? selected.props.options({route, navigation}) : selected.props.options),
      };
      const body = selected.props.component
        ? React.createElement(selected.props.component, {route, navigation})
        : selected.props.children({route, navigation});
      return React.createElement('Navigator', {route, options},
        options.headerLeft?.({canGoBack: navigation.canGoBack()}), body);
    };
    return {Navigator, Screen: () => null};
  },
}));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-redux', () => ({
  useSelector: selector => selector(mockState),
}));
jest.mock('../../../components/VerusIdDetailsModal/VerusIdDetailsModal', () => 'VerusIdDetailsModal');
jest.mock('../../../hooks/useAuthorizationIdentities', () => ({
  useAuthorizationIdentities: () => mockInventory,
}));
jest.mock('../../navigation/header', () => ({defaultHeaderOptions: () => ({})}));
jest.mock('../../CoinData/CoinDirectory', () => ({
  CoinDirectory: {getBasicCoinObj: () => ({id: 'VRSCTEST'})},
}));
jest.mock('../../deeplink/appEncryptionSession', () => ({
  getAppEncryptionSessionKey: state => state.authentication.sessionEpoch,
}));
jest.mock('../../appAuthorization/jobs', () => ({
  AUTHORIZATION_STATUS: require('../../appAuthorization/constants').AUTHORIZATION_STATUS,
  refreshAuthorizationJobs: (...args) => mockRefreshJobs(...args),
  captureAuthorizationContext: options => ({
    ...options,
    epoch: mockState.authentication.sessionEpoch,
  }),
  assertAuthorizationContext: context => {
    if (context.epoch !== mockState.authentication.sessionEpoch) {
      throw Object.assign(new Error('Session changed'), {code: 'SESSION_CHANGED'});
    }
    context.assertActive?.();
  },
}));
jest.mock('../../appAuthorization/connectedApps', () => ({
  loadConnectedApps: (...args) => mockLoadConnectedApps(...args),
  invalidateConnectedApps: (...args) => mockInvalidate(...args),
}));
jest.mock('../../appAuthorization/storageManagement', () => ({
  addAuthorizationStorageToWallet: (...args) => mockAddToWallet(...args),
  removeAccess: (...args) => mockRemoveAccess(...args),
}));
jest.mock('../../api/channels/verusid/requests/getIdentity', () => ({
  getIdentity: (...args) => mockGetIdentity(...args),
}));
jest.mock('../../api/channels/verusid/requests/getFriendlyNameMap', () => ({
  getFriendlyNameMap: (...args) => mockFriendlyNames(...args),
}));

const React = require('react');
const {act, create} = require('react-test-renderer');
const {Alert, Keyboard} = require('react-native');
const {STORAGE_ACCESS_STATE} = require('../../appAuthorization/constants');
const LinkedAppInstances =
  require('../../../containers/DeepLink/LinkedAppInstances/LinkedAppInstances').default;
const {
  registrationStyles,
} = require('../../../containers/Services/ServiceComponents/VerusIdService/IdentityRegistration/RegistrationComponents');

const users = [
  {identityID: 'user-one', systemID: 'system', title: 'My first ID@'},
  {identityID: 'user-two', systemID: 'system', title: 'My other ID@'},
];
const appID = 'notes-app';
const delegateIDs = ['notes-desktop', 'notes-laptop'];
const storageIDs = ['storage-one', 'storage-two'];
const storageDefinition = {
  fullyqualifiedname: 'Notes storage 1.VRSCTEST@',
  status: 'revoked',
  cansignfor: false,
  canspendfor: false,
  identity: {
    identityaddress: storageIDs[0],
    primaryaddresses: ['external-signing-key'],
    recoveryauthority: 'external-recovery-id',
    revocationauthority: 'external-revocation-id',
  },
};
const app = {
  key: `app-chain:${appID}`,
  appID,
  systemID: 'app-chain',
  title: 'Shared Notes@',
  approvalUnknown: false,
  instances: delegateIDs.map((delegateID, index) => ({
    key: `system:${delegateID}`,
    delegateID,
    systemID: 'system',
    title: `Notes instance ${index + 1}@`,
    users: index === 0 ? users : [users[1]],
  })),
  storage: storageIDs.map((storageID, index) => ({
    key: `system:${storageID}`,
    storageID,
    storageSystemID: 'system',
    status: STORAGE_ACCESS_STATE.SHARED,
    hasCredentials: true,
    title: `Notes storage ${index + 1}@`,
    users: index === 0 ? users : [users[1]],
  })),
};
let view;
const textContent = node => typeof node === 'string'
  ? node : (node.children || []).map(textContent).join('');
const button = label => view.root.findAllByType('Pressable')
  .find(node => textContent(node) === label);
const row = title => view.root.findAllByType('ListItem')
  .find(node => node.props.title === title);
const screen = () => (
  <LinkedAppInstances
    route={{params: {user: users[0]}}}
    navigation={{
      goBack: mockParentBack,
      navigate: mockParentNavigate,
      canGoBack: () => true,
      getState: () => ({routeNames: ['IdentityManagement']}),
    }}
  />
);
const mount = async () => {
  await act(async () => {
    view = create(screen(), {
      createNodeMock: element => element.type === 'ScrollView'
        ? {scrollTo: mockScrollTo} : null,
    });
  });
};
const open = async title => {
  expect(row(title)).toBeDefined();
  await act(async () => row(title).props.onPress());
};
const confirm = async label => {
  act(() => button(label).props.onPress());
  const options = Alert.alert.mock.calls.at(-1)[2];
  await act(async () => options.find(option => option.style === 'destructive').onPress());
};
const refresh = async () => {
  await act(async () => view.root.findByType('ScrollView')
    .props.refreshControl.props.onRefresh());
};
const showStorage = async changes => {
  mockLoadConnectedApps.mockResolvedValue({
    apps: [{...app, instances: [], storage: [{...app.storage[0], ...changes}]}],
    errors: [],
    unassignedStorage: [],
  });
  await mount();
  await open(app.title);
};

beforeEach(() => {
  jest.clearAllMocks();
  mockState = {
    authentication: {sessionEpoch: 1},
    channelStore_verusid: {authorizationJobs: {}},
  };
  mockInventory = users.map(user => ({
    ...user, key: `${user.systemID}:${user.identityID}`, isStorage: false,
  }));
  mockLoadConnectedApps.mockReset().mockResolvedValue({apps: [app], errors: [], unassignedStorage: []});
  mockRefreshJobs.mockReset().mockResolvedValue({});
  mockRemoveAccess.mockReset().mockResolvedValue({
    txid: 'removal-txid',
    sent: [{systemID: 'system', txid: 'removal-txid'}],
  });
  mockAddToWallet.mockReset().mockResolvedValue(undefined);
  mockGetIdentity.mockReset().mockResolvedValue({result: storageDefinition, error: null});
  mockFriendlyNames.mockReset().mockResolvedValue({[storageIDs[0]]: 'Notes storage 1@'});
});
afterEach(() => {
  if (view) act(() => view.unmount());
  view = null;
  jest.restoreAllMocks();
});

test('lists apps, then shows one app with its instances and its storage on a single screen', async () => {
  await mount();
  expect(view.root.findAllByType('ListItem')).toHaveLength(1);
  expect(textContent(view.root)).not.toContain('My first ID@');
  expect(button('Revoke instance')).toBeUndefined();
  expect(view.root.findByType('ScrollView').props.accessibilityActions)
    .toContainEqual({name: 'refresh', label: 'Refresh app access'});

  await open(app.title);
  const text = textContent(view.root);
  for (const title of ['App instances', 'Notes instance 1@', 'Notes instance 2@',
    'Storage identities', 'Notes storage 1@', 'Notes storage 2@']) {
    expect(text).toContain(title);
  }
  expect(view.root.findAllByType('ListItem')).toHaveLength(0);
  act(() => mockInnerNavigation.goBack());
  expect(row(app.title)).toBeDefined();
  // Moving between the two screens never reads the inventory again.
  expect(mockLoadConnectedApps).toHaveBeenCalledTimes(1);
  expect(mockLoadConnectedApps).toHaveBeenCalledWith(mockInventory, expect.any(Object), {fresh: false});
});

test('storage without app information opens the same screen with only its storage section', async () => {
  const storage = {...app.storage[0], status: STORAGE_ACCESS_STATE.WALLET_ONLY, hasCredentials: false};
  mockLoadConnectedApps.mockResolvedValue({apps: [], errors: [], unassignedStorage: [storage]});
  await mount();
  await open(storage.title);
  expect(textContent(view.root)).toContain('Storage to review');
  expect(textContent(view.root)).not.toContain('App instances');
  expect(button('Add to wallet')).toBeDefined();
});

test('a load failure uses the registration error, and a refresh bypasses the cached inventory', async () => {
  mockLoadConnectedApps.mockRejectedValue(new Error('Unable to read encrypted app approvals.'));
  await mount();
  const alert = view.root.findByProps({accessibilityRole: 'alert'});
  expect(alert.props.style).toEqual([registrationStyles.notice, registrationStyles.error]);
  expect(textContent(alert)).toBe('Unable to read encrypted app approvals.');
  expect(mockScrollTo).toHaveBeenCalledWith({y: 0, animated: true});

  mockLoadConnectedApps.mockResolvedValue({apps: [app], errors: [], unassignedStorage: []});
  await refresh();
  expect(row(app.title)).toBeDefined();
  expect(view.root.findAllByProps({accessibilityRole: 'alert'})).toHaveLength(0);
  expect(mockRefreshJobs).toHaveBeenCalledTimes(1);
  expect(mockLoadConnectedApps).toHaveBeenLastCalledWith(mockInventory, expect.any(Object), {fresh: true});
});

test('partial discovery failures stay visible and never disable actions', async () => {
  mockLoadConnectedApps.mockResolvedValue({
    apps: [app], errors: [{message: 'Could not read another linked identity.'}], unassignedStorage: [],
  });
  await mount();
  await open(app.title);
  expect(textContent(view.root.findByProps({accessibilityRole: 'alert'})))
    .toContain('Could not read another linked identity.');
  expect(view.root.findAllByProps({accessibilityLabel: 'Revoke Notes instance 1@'})[0].props.disabled).toBe(false);
});

const revokeButton = () =>
  view.root.findAllByType('Pressable').find(
    node => node.props.accessibilityLabel === 'Revoke Notes instance 1@',
  );
const confirmRevoke = async () => {
  act(() => revokeButton().props.onPress());
  const options = Alert.alert.mock.calls.at(-1)[2];
  await act(async () => options.find(option => option.style === 'destructive').onPress());
};

test('revoking an instance submits one removal, marks the row and does not reload the inventory', async () => {
  await mount();
  await open(app.title);
  await confirmRevoke();

  expect(mockRemoveAccess).toHaveBeenCalledTimes(1);
  expect(mockRemoveAccess).toHaveBeenCalledWith(
    users[0],
    {grant: {appID, appSystemID: 'app-chain', delegateID: delegateIDs[0], delegateSystemID: 'system'}},
    expect.objectContaining({relatedUsers: users}),
  );
  expect(textContent(view.root)).toContain('Revocation submitted (removal-txid)');
  expect(textContent(view.root)).toContain('Submitted. Refresh after it confirms.');
  expect(mockInvalidate).toHaveBeenCalledTimes(1);
  expect(mockLoadConnectedApps).toHaveBeenCalledTimes(1);

  // A second tap on the submitted row does nothing.
  expect(revokeButton().props.disabled).toBe(true);
  Alert.alert.mockClear();
  act(() => revokeButton().props.onPress());
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(mockRemoveAccess).toHaveBeenCalledTimes(1);
});

test('a submitted row stays marked until the inventory shows a change', async () => {
  await mount();
  await open(app.title);
  await confirmRevoke();

  // Still unconfirmed: the same row comes back and stays marked.
  await refresh();
  expect(revokeButton().props.disabled).toBe(true);

  // One approving identity is gone: the row is free again.
  mockLoadConnectedApps.mockResolvedValue({
    apps: [{...app, instances: [{...app.instances[0], users: [users[1]]}, app.instances[1]]}],
    errors: [], unassignedStorage: [],
  });
  await refresh();
  expect(revokeButton().props.disabled).toBeFalsy();
  expect(textContent(view.root)).not.toContain('Submitted. Refresh after it confirms.');
});

test('an instance approved by several identities can be revoked for one of them alone', async () => {
  await mount();
  await open(app.title);
  const only = view.root.findAllByType('Pressable').find(
    node => node.props.accessibilityLabel === 'Revoke for My other ID@ only',
  );
  act(() => only.props.onPress());
  const options = Alert.alert.mock.calls.at(-1)[2];
  await act(async () => options.find(option => option.style === 'destructive').onPress());

  expect(mockRemoveAccess).toHaveBeenCalledWith(
    users[1],
    expect.objectContaining({grant: expect.any(Object)}),
    expect.objectContaining({relatedUsers: [users[1]]}),
  );
  // The second instance has one approving identity and no per-identity action.
  expect(view.root.findAllByType('Pressable').filter(
    node => /only$/.test(node.props.accessibilityLabel || ''),
  )).toHaveLength(4);
});

test('repeating a removal that already confirmed says so and reads the inventory once more', async () => {
  mockRemoveAccess.mockResolvedValue({alreadyRemoved: true});
  await mount();
  await open(app.title);
  await confirmRevoke();

  expect(textContent(view.root)).toContain('This access was already removed.');
  expect(mockLoadConnectedApps).toHaveBeenCalledTimes(2);
  expect(mockLoadConnectedApps).toHaveBeenLastCalledWith(mockInventory, expect.any(Object), {fresh: true});
  expect(revokeButton().props.disabled).toBeFalsy();
});

test('declining the fee is not an error and leaves the row available', async () => {
  mockRemoveAccess.mockRejectedValue(
    Object.assign(new Error('Declined'), {code: 'AUTHORIZATION_FEES_DECLINED'}),
  );
  await mount();
  await open(app.title);
  await confirmRevoke();

  expect(textContent(view.root)).toContain('Removal cancelled. Nothing was sent.');
  expect(view.root.findAllByProps({accessibilityRole: 'alert'})).toHaveLength(0);
  expect(revokeButton().props.disabled).toBeFalsy();
  expect(mockInvalidate).not.toHaveBeenCalled();
});

test('a failed removal shows its error with the identity named as the wallet knows it', async () => {
  mockRemoveAccess.mockRejectedValue(
    new Error('App records for user-two could not be read, so nothing was changed. Identity is not active'),
  );
  await mount();
  await open(app.title);
  await confirmRevoke();

  expect(textContent(view.root.findByProps({accessibilityRole: 'alert'}))).toBe(
    'App records for My other ID@ could not be read, so nothing was changed. Identity is not active',
  );
  expect(revokeButton().props.disabled).toBeFalsy();
  expect(mockLoadConnectedApps).toHaveBeenCalledTimes(1);
});

test('removing storage access submits the same removal for that identity and explains the next step', async () => {
  await mount();
  await open(app.title);
  const remove = view.root.findAllByType('Pressable').find(
    node => node.props.accessibilityLabel === 'Remove app access to Notes storage 1@',
  );
  act(() => remove.props.onPress());
  expect(Alert.alert.mock.calls.at(-1)[1]).toContain('add the identity to your wallet');
  const options = Alert.alert.mock.calls.at(-1)[2];
  await act(async () => options.find(option => option.style === 'destructive').onPress());

  expect(mockRemoveAccess).toHaveBeenCalledWith(
    users[0],
    {storageIDs: [{storageID: storageIDs[0], storageSystemID: 'system'}]},
    expect.objectContaining({relatedUsers: users}),
  );
  expect(textContent(view.root)).toContain('Removal submitted (removal-txid). After it confirms, refresh and choose Add to wallet.');
  expect(mockLoadConnectedApps).toHaveBeenCalledTimes(1);
});

test('wallet-only storage without records is added to the wallet with no transaction prompt', async () => {
  await showStorage({status: STORAGE_ACCESS_STATE.WALLET_ONLY, hasCredentials: false});
  expect(button('Remove app access')).toBeUndefined();
  await act(async () => button('Add to wallet').props.onPress());

  expect(Alert.alert).not.toHaveBeenCalled();
  expect(mockAddToWallet).toHaveBeenCalledWith(
    users[0],
    {storageIDs: [{storageID: storageIDs[0], storageSystemID: 'system'}]},
    expect.objectContaining({relatedUsers: users}),
  );
  expect(mockRemoveAccess).not.toHaveBeenCalled();
  expect(textContent(view.root)).toContain('now linked to your wallet');
  expect(mockInvalidate).toHaveBeenCalledTimes(1);
});

test('adding storage with a pending authorization asks before stopping it', async () => {
  await showStorage({
    status: STORAGE_ACCESS_STATE.WALLET_ONLY, hasCredentials: false,
    partialAuthorizationJobIds: ['partial'],
  });
  act(() => button('Add to wallet').props.onPress());
  expect(mockAddToWallet).not.toHaveBeenCalled();
  await act(async () => Alert.alert.mock.calls.at(-1)[2][1].onPress());
  expect(mockAddToWallet).toHaveBeenCalledWith(
    users[0], expect.any(Object),
    expect.objectContaining({partialAuthorizationJobIds: ['partial']}),
  );
});

test('one action opens a storage identity: management where the wallet can act, read-only otherwise', async () => {
  await showStorage({});
  act(() => button('Manage identity').props.onPress());
  expect(mockParentNavigate).toHaveBeenCalledWith('IdentityManagement', {
    screen: 'IdentityModify',
    params: {chain: 'VRSCTEST', identityAddress: storageIDs[0], displayName: 'Notes storage 1@'},
  });
  expect(view.root.findAllByType('VerusIdDetailsModal')).toHaveLength(0);
  act(() => view.unmount());

  await showStorage({status: STORAGE_ACCESS_STATE.NEEDS_RECOVERY});
  expect(button('Manage identity')).toBeUndefined();
  expect(button('Remove app access')).toBeUndefined();
  act(() => button('View identity').props.onPress());
  const modal = view.root.findByType('VerusIdDetailsModal');
  await expect(modal.props.loadVerusId()).resolves.toBe(storageDefinition);
  expect(mockGetIdentity).toHaveBeenCalledWith('system', storageIDs[0]);
});

test('a confirmation from a previous profile cannot revoke the new profile’s connection', async () => {
  await mount();
  await open(app.title);
  act(() => revokeButton().props.onPress());
  const options = Alert.alert.mock.calls.at(-1)[2];
  mockState = {...mockState, authentication: {sessionEpoch: 2}};
  await act(async () => view.update(screen()));
  await act(async () => options.find(option => option.style === 'destructive').onPress());
  expect(mockRemoveAccess).not.toHaveBeenCalled();
});

test('an inventory change during loading is followed by a read of the latest identities', async () => {
  let finish;
  mockLoadConnectedApps.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await mount();
  const first = mockInventory;
  mockInventory = [mockInventory[0]];
  await act(async () => view.update(screen()));
  expect(mockLoadConnectedApps).toHaveBeenCalledTimes(1);
  await act(async () => finish({apps: [app], errors: [], unassignedStorage: []}));

  expect(mockLoadConnectedApps).toHaveBeenCalledTimes(2);
  expect(mockLoadConnectedApps.mock.calls[0][0]).toBe(first);
  expect(mockLoadConnectedApps.mock.calls[1][0]).toBe(mockInventory);
});
