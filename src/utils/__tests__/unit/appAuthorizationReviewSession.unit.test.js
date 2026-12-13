let mockState;
const mockLoadReview = jest.fn();
const mockRefreshJobs = jest.fn();
const mockApprove = jest.fn();
const mockLoadGift = jest.fn();
const mockLoadStorageSelection = jest.fn();
const mockCheckStorageBalance = jest.fn();
const mockLoadSignInRecovery = jest.fn();
const mockDispatch = jest.fn();
const mockScrollTo = jest.fn();
const mockDeliverResponse = jest.fn();
const mockCancel = jest.fn();
const mockCopy = jest.fn();
const mockLoadConnections = jest.fn();
const mockLoadRelationship = jest.fn();
const mockSignIn = jest.fn();
let mockIdentities;

jest.mock('react-native', () => ({
  SafeAreaView: 'SafeAreaView',
  ScrollView: 'ScrollView',
  KeyboardAvoidingView: 'KeyboardAvoidingView',
  RefreshControl: 'RefreshControl',
  Pressable: 'Pressable',
  Keyboard: {dismiss: jest.fn()},
  Platform: {OS: 'ios'},
  AppState: {
    currentState: 'active',
    addEventListener: jest.fn(() => ({remove: jest.fn()})),
  },
  useWindowDimensions: () => ({width: 390, height: 844, fontScale: 1}),
  View: 'View',
  StyleSheet: {create: value => value, hairlineWidth: 1},
  Alert: {alert: jest.fn()},
}));
jest.mock('react-native-paper', () => ({
  ActivityIndicator: 'ActivityIndicator',
  Text: 'Text',
  TextInput: 'TextInput',
  Portal: 'Portal',
  List: {Item: 'ListItem', Icon: 'ListIcon'},
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({bottom: 20}),
}));
jest.mock('@react-navigation/elements', () => ({useHeaderHeight: () => 96}));
jest.mock('@react-navigation/native', () => ({
  CommonActions: jest.requireActual('@react-navigation/routers').CommonActions,
  useIsFocused: () => true,
}));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-redux', () => ({
  useSelector: selector => selector(mockState),
  useDispatch: () => mockDispatch,
}));
jest.mock('../../../components/Button', () => 'Button');
jest.mock(
  '../../../components/ListSelectionModal/ListSelectionModal',
  () => 'IdentityPicker',
);
jest.mock('../../../hooks/useAuthorizationIdentities', () => ({
  useAuthorizationIdentities: () => mockIdentities,
}));
jest.mock('../../../store', () => ({getState: () => mockState}));
jest.mock('../../clipboard/clipboard', () => ({
  copyToClipboard: (...args) => mockCopy(...args),
}));
jest.mock('../../../actions/actionCreators', () => ({
  setConfigSection: section => ({type: 'SET_CONFIG', section}),
}));
jest.mock('../../CoinData/CoinDirectory', () => ({
  CoinDirectory: {getBasicCoinObj: () => ({id: 'VRSC'})},
}));
jest.mock('../../appAuthorization/jobs', () => ({
  AUTHORIZATION_STATUS: require('../../appAuthorization/constants')
    .AUTHORIZATION_STATUS,
  captureAuthorizationContext: options => ({
    ...options,
    epoch: mockState.authentication.sessionEpoch,
  }),
  assertAuthorizationContext: context => {
    if (context.epoch !== mockState.authentication.sessionEpoch) {
      throw Object.assign(new Error('Session changed'), {
        code: 'SESSION_CHANGED',
      });
    }
    context.assertActive?.();
  },
  refreshAuthorizationJobs: (...args) => mockRefreshJobs(...args),
}));
jest.mock('../../appAuthorization/workflow', () => ({
  loadAuthorizationReview: (...args) => mockLoadReview(...args),
  approveAuthorization: (...args) => mockApprove(...args),
  deliverAuthorizationResponse: (...args) => mockDeliverResponse(...args),
  cancelAuthorization: (...args) => mockCancel(...args),
  loadAuthorizationConnections: (...args) => mockLoadConnections(...args),
  loadAuthorizationRelationship: (...args) => mockLoadRelationship(...args),
  signInAuthorization: (...args) => mockSignIn(...args),
}));
jest.mock('../../appAuthorization/gift', () => ({
  loadAuthorizationGift: (...args) => mockLoadGift(...args),
}));
jest.mock('../../appAuthorization/plan', () => ({
  assertStorageIdentityEmpty: (...args) => mockCheckStorageBalance(...args),
  loadAuthorizationIdentitySelection: (user, app, context, {appSystemID, giftedUser, withStorage}) =>
    withStorage
      ? mockLoadStorageSelection(user, app, context, appSystemID, giftedUser)
      : mockLoadSignInRecovery(user).then(recoveryID => ({bindings: [], recoveryID})),
}));

const React = require('react');
const {act, create} = require('react-test-renderer');
const {Alert, Keyboard} = require('react-native');
const Review =
  require('../../../containers/DeepLink/AppAuthorizationRequestInfo/AppAuthorizationRequestInfo').default;
const {DLIGHT_PRIVATE} = require('../../constants/intervalConstants');
const {AppAuthorizationOfferRole} = require('verus-typescript-primitives');
const deferred = () => {
  let resolve;
  const promise = new Promise(yes => {
    resolve = yes;
  });
  return {promise, resolve};
};
const initialReview = {
  id: 'saved-job',
  status: 'review',
  appId: 'app-id',
  delegateId: 'delegate-id',
  delegateRevision: {txid: 'reviewed-delegate', vout: 0, blockheight: 100},
  systemId: 'system',
  expiryTime: 2000000000,
  selectedIdentity: {identityID: 'user', systemID: 'system'},
  requiresSharedStorage: false,
  appEncryption: {returnESK: false},
  offers: [],
  storageBindings: [],
};
const STORAGE_ROLE_LABELS = [
  'Storage identity',
  'Revocation authority',
  'Recovery authority',
];
const verifiedFeeReview = {
  type: 'authorization',
  identityID: 'user',
  systemID: 'system',
  transactionCount: 1,
  fees: [
    {currency: 'system', atomic: '10000', coins: '0.0001', ticker: 'VRSC'},
  ],
};
let view;
const props = {
  route: {params: {jobId: 'saved-job'}},
  navigation: {navigate: jest.fn(), goBack: jest.fn(), dispatch: jest.fn()},
};
const mount = async () => {
  await act(async () => {
    view = create(<Review {...props} />, {
      createNodeMock: element =>
        element.type === 'ScrollView' ? {scrollTo: mockScrollTo} : null,
    });
  });
};
const button = label =>
  view.root.findAllByType('Button').find(node => node.props.children === label);
const textContent = node =>
  typeof node === 'string'
    ? node
    : (node.children || []).map(textContent).join('');
const openDisclosure = title =>
  act(() =>
    view.root
      .findAllByType('Pressable')
      .find(
        node =>
          node.props.accessibilityLabel === title ||
          node.props.accessibilityLabel?.startsWith(`${title}.`),
      )
      .props.onPress(),
  );
const cancelRequest = async () => {
  act(() => button('Cancel request').props.onPress());
  const actions = Alert.alert.mock.calls[Alert.alert.mock.calls.length - 1][2];
  await act(async () =>
    actions.find(action => action.style === 'destructive').onPress(),
  );
};
const selectIdentity = (title, identityID) => {
  act(() =>
    view.root
      .findAllByType('ListItem')
      .find(item => item.props.title === title)
      .props.onPress(),
  );
  act(() =>
    view.root.findByType('IdentityPicker').props.onSelect({
      identityID,
      systemID: 'system',
    }),
  );
};
const refreshReview = async () => {
  await act(async () =>
    view.root.findByType('ScrollView').props.refreshControl.props.onRefresh(),
  );
};

beforeEach(() => {
  jest.clearAllMocks();
  mockLoadSignInRecovery.mockReset().mockImplementation(async user => user.identityID);
  mockCheckStorageBalance.mockReset().mockResolvedValue(undefined);
  mockIdentities = [
    {
      key: 'system:user',
      identityID: 'user',
      systemID: 'system',
      title: 'My identity',
    },
  ];
  mockState = {
    authentication: {
      signedIn: true,
      accounts: [{accountHash: 'profile'}],
      sessionEpoch: 1,
      activeAccount: {
        accountHash: 'profile',
        keys: {VRSC: {[DLIGHT_PRIVATE]: {}}},
      },
    },
    channelStore_verusid: {authorizationJobs: {}},
    settings: {
      generalWalletSettings: {enableExperimentalGenericRequests: true},
    },
  };
  mockRefreshJobs.mockReset().mockResolvedValue(new Map());
  mockLoadStorageSelection.mockReset().mockImplementation(async user => ({
    bindings: [], unavailable: new Set(), recoveryID: user.identityID,
  }));
  mockLoadReview.mockReset().mockResolvedValue(initialReview);
  // No identity of the profile has approved this app unless a test says so.
  mockLoadConnections.mockReset().mockResolvedValue([]);
  mockLoadRelationship.mockReset().mockResolvedValue({relationship: null});
  mockSignIn.mockReset().mockResolvedValue({});
  mockApprove.mockReset().mockResolvedValue({});
  mockDeliverResponse.mockReset().mockResolvedValue({});
  mockCancel
    .mockReset()
    .mockImplementation(async (_jobId, context) => {
      context.assertActive();
      return {
        ...initialReview,
        selectionsLocked: true,
        status: 'cancelled',
      };
    });
  mockLoadGift.mockReset().mockResolvedValue({
    identities: [],
    currencies: [],
    requiresPassword: false,
  });
});
afterEach(() => {
  if (view) act(() => view.unmount());
  view = null;
});

it('blocks authorization entry when experimental deeplinks are disabled', async () => {
  mockState.settings.generalWalletSettings.enableExperimentalGenericRequests = false;
  await mount();
  expect(mockRefreshJobs).not.toHaveBeenCalled();
  expect(mockLoadReview).not.toHaveBeenCalled();
  expect(mockApprove).not.toHaveBeenCalled();
});

it('does not apply a delayed review from a previous wallet session', async () => {
  const old = deferred();
  mockLoadReview.mockReturnValueOnce(old.promise);
  await mount();
  mockState.authentication.sessionEpoch = 2;
  mockLoadReview.mockResolvedValue({...initialReview, appId: 'current-app'});
  await act(async () => {
    view.update(<Review {...props} />);
  });
  await act(async () => {
    old.resolve({...initialReview, appId: 'old-app'});
  });
  expect(textContent(view.root)).toContain('current-app');
  expect(textContent(view.root)).not.toContain('old-app');
});

it('keeps one saved-job review active when its original deeplink is cleared', async () => {
  const pending = deferred();
  mockState.deeplink = {id: 'request', data: 'original', requestId: 'ingress'};
  mockLoadReview.mockReturnValueOnce(pending.promise);
  await mount();

  mockState.deeplink = {};
  await act(async () => view.update(<Review {...props} />));
  expect(mockLoadReview).toHaveBeenCalledTimes(1);

  await act(async () => pending.resolve(initialReview));
  expect(button('Review fees').props.disabled).toBe(false);
  expect(mockLoadReview).toHaveBeenCalledTimes(1);
});

it('still invalidates a saved-job review when the wallet network changes', async () => {
  const previous = deferred();
  mockLoadReview.mockReturnValueOnce(previous.promise);
  await mount();

  mockState.authentication.activeAccount.testnetOverrides = {VRSC: 'test'};
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    appId: 'current-network',
  });
  await act(async () => view.update(<Review {...props} />));
  await act(async () =>
    previous.resolve({...initialReview, appId: 'old-network'}),
  );

  expect(mockLoadReview).toHaveBeenCalledTimes(2);
  expect(textContent(view.root)).toContain('current-network');
  expect(textContent(view.root)).not.toContain('old-network');
});

it('shows the verified review while gift discovery is pending and keeps approval disabled', async () => {
  const inventory = deferred();
  mockLoadReview.mockResolvedValue({...initialReview, hasGift: true});
  mockLoadGift.mockReturnValue(inventory.promise);
  await mount();

  expect(textContent(view.root)).toContain('app-id');
  expect(button('Review gift').props.disabled).toBe(true);
  expect(button('Review fees')).toBeUndefined();
  expect(mockApprove).not.toHaveBeenCalled();

  await act(async () =>
    inventory.resolve({
      requiresPassword: false,
      identities: [{identityAddress: 'gift-id'}],
      currencies: [],
    }),
  );
  expect(button('Review fees').props.disabled).toBe(false);
});

it('ignores gift inventory that finishes after switching wallet sessions', async () => {
  const old = deferred();
  mockLoadReview.mockResolvedValueOnce({...initialReview, hasGift: true});
  mockLoadGift.mockReturnValueOnce(old.promise);
  await mount();

  mockState.authentication.sessionEpoch = 2;
  mockLoadReview.mockResolvedValue({...initialReview, appId: 'current-app'});
  await act(async () => view.update(<Review {...props} />));
  await act(async () => old.resolve({requiresPassword: true}));

  expect(textContent(view.root)).toContain('current-app');
  expect(button('Unlock gift')).toBeUndefined();
  expect(button('Review fees').props.disabled).toBe(false);
  expect(mockLoadGift).toHaveBeenCalledTimes(1);
});

it('shows who can recover the selected sign-in identity before fee review', async () => {
  const next = deferred();
  mockLoadSignInRecovery.mockResolvedValueOnce('external-recovery').mockReturnValueOnce(next.promise);
  await mount();

  expect(textContent(view.root)).toContain('external-recovery can replace the signing keys');
  expect(button('Review fees').props.disabled).toBe(false);

  selectIdentity('Your identity', 'second-user');
  expect(textContent(view.root)).not.toContain('external-recovery');
  expect(button('Review fees').props.disabled).toBe(true);

  await act(async () => next.resolve('second-user'));
  expect(textContent(view.root)).toContain('This identity controls its own recovery.');
  expect(button('Review fees').props.disabled).toBe(false);
});

it('keeps recovery visible as unavailable until the selected identity can be checked', async () => {
  mockLoadSignInRecovery.mockRejectedValueOnce(new Error('Network unavailable.'));
  await mount();

  expect(textContent(view.root)).toContain('Recovery authority unavailable.');
  expect(button('Review fees').props.disabled).toBe(true);

  await refreshReview();
  expect(button('Review fees').props.disabled).toBe(false);
});

it('shows who can restore a revoked sign-in identity', async () => {
  mockLoadReview.mockResolvedValue({...initialReview, requiresSharedStorage: true});
  mockLoadStorageSelection.mockResolvedValue({bindings: [], recoveryID: 'recovery-id', revoked: true});
  await mount();

  expect(textContent(view.root)).toContain('This identity is revoked. Its recovery authority is recovery-id.');
  expect(button('Review fees').props.disabled).toBe(true);
});

it('passes the displayed delegate revision and explicit selections to approval', async () => {
  await mount();
  await act(async () => {
    await button('Review fees').props.onPress();
  });
  expect(mockApprove).toHaveBeenCalledWith(
    'saved-job',
    {
      selectedIdentity: {identityID: 'user', systemID: 'system'},
      reviewedRecoveryID: 'user',
      delegateRevision: initialReview.delegateRevision,
      storageBindings: [],
    },
    expect.objectContaining({assertActive: expect.any(Function)}),
  );
  expect(props.navigation.navigate).not.toHaveBeenCalled();
});

it('refreshes changed delegate authority before another approval and retains the explanation', async () => {
  const changedReview = deferred();
  const nextRevision = {txid: 'new-delegate', vout: 1, blockheight: 101};
  mockApprove.mockRejectedValueOnce(
    Object.assign(new Error('The delegate changed after review.'), {
      code: 'AUTHORIZATION_DELEGATE_CHANGED',
    }),
  );
  await mount();
  mockLoadReview.mockReturnValueOnce(changedReview.promise);
  // A synchronous act must not return the handler's promise.
  act(() => {
    button('Review fees').props.onPress();
  });
  await act(async () => {});

  expect(button('Review fees').props.disabled).toBe(true);
  expect(mockLoadReview).toHaveBeenCalledTimes(2);
  await act(async () =>
    changedReview.resolve({
      ...initialReview,
      delegateRevision: nextRevision,
      delegateAuthorities: ['new-signing-key'],
      delegateThreshold: 1,
    }),
  );
  // Reloading also refreshes the selected identity's recovery authority.
  await act(async () => {});
  expect(textContent(view.root)).toContain(
    'The delegate changed after review.',
  );
  expect(button('Review fees').props.disabled).toBe(false);
  openDisclosure('Request details');
  expect(textContent(view.root)).toContain('new-signing-key');

  await act(async () => button('Review fees').props.onPress());
  expect(mockApprove.mock.calls[0][1].delegateRevision).toEqual(
    initialReview.delegateRevision,
  );
  expect(mockApprove.mock.calls[1][1].delegateRevision).toEqual(nextRevision);
});

it('keeps a pending authorization immutable and checks its single transaction', async () => {
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    requiresSharedStorage: true,
    status: 'waiting',
    selectionsLocked: true,
    storageBindings: [
      {
        storageIdentity: 'storage',
        revocationIdentity: 'user',
        recoveryIdentity: 'user',
      },
    ],
  });
  await mount();
  expect(button('Choose identity')).toBeUndefined();
  expect(button('Add storage')).toBeUndefined();
  expect(view.root.findAllByType('ListItem')).toHaveLength(0);
  // The check only reads the chain. Nothing is rebuilt or approved anew.
  await act(async () => button('Check progress').props.onPress());
  // The manual check polls at once and resets the poller's backoff.
  expect(mockRefreshJobs).toHaveBeenLastCalledWith(expect.any(Object), {now: true});
  expect(mockApprove).not.toHaveBeenCalled();
  expect(button('Done for now')).toBeDefined();
  // A broadcast approval is no longer cancelled here.
  expect(button('Cancel request')).toBeUndefined();
  expect(textContent(view.root)).toContain(
    'After it confirms, you can revoke it in Connected apps.',
  );
  expect(button('Rebuild and resubmit')).toBeUndefined();
  expect(textContent(view.root)).toContain(
    'If the transaction expires unconfirmed, this request returns to review',
  );
});

it('shows the submitted approval from the returned job without loading the review again', async () => {
  mockLoadReview.mockResolvedValue({...initialReview, appName: 'Friendly app'});
  mockApprove.mockImplementation(async (_jobId, _selection, context) => {
    await context.confirmFees(verifiedFeeReview);
    // The workflow returns the saved job's review fields after its one write.
    return {
      id: 'saved-job',
      status: 'waiting',
      selectionsLocked: true,
      selectedIdentity: {identityID: 'user', systemID: 'system'},
      storageBindings: [],
      grantTxid: 'ab'.repeat(32),
    };
  });
  await mount();
  let operation;
  await act(async () => {
    operation = button('Review fees').props.onPress();
  });
  await act(async () => {
    button('Approve connection').props.onPress();
    await operation;
  });

  expect(mockLoadReview).toHaveBeenCalledTimes(1);
  expect(textContent(view.root)).toContain('Waiting for one block confirmation');
  // Names read for the review stay on screen.
  expect(textContent(view.root)).toContain('Friendly app');
  expect(button('Check progress')).toBeDefined();
  expect(button('Review fees')).toBeUndefined();
});

it('shows no loading spinner while the fee review waits for the user', async () => {
  const refreshing = () => view.root.findByType('ScrollView').props.refreshControl.props.refreshing;
  let finishSubmit;
  mockApprove.mockImplementation(async (_jobId, _selection, context) => {
    await context.confirmFees(verifiedFeeReview);
    await new Promise(resolve => {finishSubmit = resolve;});
    return {id: 'saved-job', status: 'waiting', selectionsLocked: true,
      selectedIdentity: {identityID: 'user', systemID: 'system'}, storageBindings: [], grantTxid: 'ab'.repeat(32)};
  });
  await mount();
  expect(refreshing()).toBe(false);

  let operation;
  await act(async () => {
    operation = button('Review fees').props.onPress();
  });

  // The approval can be pressed, so nothing may look as if it is still loading.
  const approve = button('Approve connection');
  expect(approve.props.disabled).toBeFalsy();
  expect(approve.props.loading).toBeFalsy();
  expect(refreshing()).toBe(false);
  expect(view.root.findAllByType('ActivityIndicator')).toHaveLength(0);

  // Submitting after the approval is loading again, with its action disabled.
  await act(async () => { approve.props.onPress(); });
  expect(refreshing()).toBe(true);
  await act(async () => { finishSubmit(); await operation; });
  expect(refreshing()).toBe(false);
});

it('shows why a waiting request came back to review and reviews fees again', async () => {
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    status: 'waiting',
    selectionsLocked: true,
  });
  await mount();
  expect(button('Review fees')).toBeUndefined();

  // The poller found the transaction expired and published the new state.
  mockLoadReview.mockResolvedValue({...initialReview, selectionsLocked: false});
  mockState.channelStore_verusid.authorizationJobs['saved-job'] = {
    id: 'saved-job',
    accountHash: 'profile',
    status: 'review',
  };
  await act(async () => view.update(<Review {...props} />));

  expect(textContent(view.root)).toContain('expired before it confirmed');
  expect(button('Rebuild and resubmit')).toBeUndefined();
  expect(button('Review fees')).toBeDefined();
  expect(button('Cancel request')).toBeDefined();
});

it('reloads the saved stage when the delivery of a submission is unknown', async () => {
  await mount();
  mockApprove.mockRejectedValueOnce(
    Object.assign(new Error('Delivery of identity update abc is not confirmed.'), {
      code: 'BROADCAST_UNKNOWN',
      submitted: true,
    }),
  );
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    status: 'waiting',
    selectionsLocked: true,
  });
  await act(async () => button('Review fees').props.onPress());
  expect(mockLoadReview).toHaveBeenCalledTimes(2);
  expect(button('Check progress')).toBeDefined();
  expect(button('Review fees')).toBeUndefined();
});

it('stays in review when the node rejects the transaction', async () => {
  await mount();
  mockApprove.mockRejectedValueOnce(
    new Error('The network rejected the transaction, so nothing was sent: bad-txns-inputs-spent'),
  );
  await act(async () => button('Review fees').props.onPress());
  expect(mockLoadReview).toHaveBeenCalledTimes(1);
  expect(textContent(view.root)).toContain('bad-txns-inputs-spent');
  expect(button('Review fees')).toBeDefined();
});

it('rechecks the experimental setting at the asynchronous execution boundary', async () => {
  const submitted = deferred();
  mockApprove.mockReturnValue(submitted.promise);
  await mount();
  let operation;
  act(() => {
    operation = button('Review fees').props.onPress();
  });
  const context = mockApprove.mock.calls[0][2];
  mockState.settings.generalWalletSettings.enableExperimentalGenericRequests = false;
  expect(() => context.assertActive()).toThrow('experimental');
  await act(async () => {
    submitted.resolve({});
    await operation;
  });
});

it('queues a cancellation behind the submission in flight instead of interrupting it', async () => {
  const pending = deferred();
  mockApprove.mockReturnValue(pending.promise);
  await mount();
  let operation;
  act(() => {
    operation = button('Review fees').props.onPress();
  });
  await cancelRequest();
  // The submission keeps its lock. The workflow decides whether the request
  // can still stop once it has finished.
  expect(mockCancel).not.toHaveBeenCalled();
  expect(() => mockApprove.mock.calls[0][2].assertActive()).not.toThrow();
  await act(async () => {
    pending.resolve({});
    await operation;
  });
  expect(mockCancel).toHaveBeenCalledTimes(1);
  expect(button('Done')).toBeDefined();
});

it('shows why a broadcast approval could not be cancelled', async () => {
  mockCancel.mockRejectedValue(
    new Error('This approval was already submitted. After it confirms, you can revoke it in Connected apps.'),
  );
  await mount();
  await cancelRequest();
  expect(textContent(view.root)).toContain('already submitted');
  expect(button('Done')).toBeUndefined();
});

it('reveals registration-style errors at the top after every failed attempt', async () => {
  await mount();
  mockApprove.mockRejectedValue(new Error('Not enough funds to continue.'));

  for (const attempt of [1, 2]) {
    await act(async () => button('Review fees').props.onPress());
    expect(mockScrollTo).toHaveBeenCalledTimes(attempt);
    expect(mockScrollTo).toHaveBeenLastCalledWith({y: 0, animated: true});
    expect(Keyboard.dismiss).toHaveBeenCalledTimes(attempt);
    const scroll = view.root.findByType('ScrollView');
    const alert = scroll.findByProps({accessibilityRole: 'alert'});
    expect(alert.parent).toBe(scroll);
    expect(alert.props.style).toContainEqual({backgroundColor: '#fff0f0'});
    expect(alert.findByType('Text').props.children).toContain(
      'Not enough funds',
    );
  }
});

it('names identities in an error as the wallet knows them, leaving other addresses alone', async () => {
  await mount();
  mockApprove.mockRejectedValue(
    new Error('Not enough VRSC. Send VRSC to user or RUserKeyAddress. A record on superuser is unaffected.'),
  );

  await act(async () => button('Review fees').props.onPress());
  expect(mockScrollTo).toHaveBeenCalledTimes(1);
  expect(
    view.root.findByProps({accessibilityRole: 'alert'}).findByType('Text').props.children,
  ).toBe(
    'Not enough VRSC. Send VRSC to My identity or RUserKeyAddress. A record on superuser is unaffected.',
  );
});

it('allows retrying an initial load failure without leaving the request', async () => {
  mockLoadReview.mockRejectedValueOnce(
    new Error('The network is unavailable.'),
  );
  await mount();
  expect(mockScrollTo).toHaveBeenCalledWith({y: 0, animated: true});
  expect(button('Retry loading')).toBeDefined();
  await act(async () => button('Retry loading').props.onPress());
  expect(button('Review fees')).toBeDefined();
  expect(view.root.findAllByProps({accessibilityRole: 'alert'})).toHaveLength(
    0,
  );
});

it('cancels after an identity error without revalidating or signing a response', async () => {
  await mount();
  mockApprove.mockRejectedValue(
    new Error('The selected identity cannot sign.'),
  );
  await act(async () => button('Review fees').props.onPress());
  mockLoadReview.mockRejectedValue(
    new Error('The request is no longer valid.'),
  );
  const reviewLoads = mockLoadReview.mock.calls.length;

  await cancelRequest();

  expect(mockCancel).toHaveBeenCalledWith('saved-job', expect.any(Object));
  expect(mockLoadReview).toHaveBeenCalledTimes(reviewLoads);
  expect(mockDeliverResponse).not.toHaveBeenCalled();
  expect(button('Done')).toBeDefined();
  expect(button('Review fees')).toBeUndefined();
  expect(textContent(view.root)).toContain('This request is cancelled.');
});

it('offers cancellation when the request review cannot load at all', async () => {
  mockLoadReview.mockRejectedValue(new Error('Invalid request.'));
  await mount();
  await cancelRequest();
  expect(mockCancel).toHaveBeenCalledWith('saved-job', expect.any(Object));
  expect(button('Done')).toBeDefined();
  expect(button('Notify app')).toBeUndefined();
});

it('allows local cancellation and Done after experimental requests are disabled', async () => {
  mockState.settings.generalWalletSettings.enableExperimentalGenericRequests = false;
  await mount();
  await cancelRequest();
  expect(mockCancel).toHaveBeenCalledTimes(1);
  expect(button('Done')).toBeDefined();
  act(() => button('Done').props.onPress());
  expect(props.navigation.dispatch).toHaveBeenCalledWith({
    type: 'RESET',
    payload: {index: 0, routes: [{name: 'SignedInStack'}]},
  });
});

it.each(['review', 'expired'])(
  'cancels a %s request locally and never offers to notify the app',
  async status => {
    mockLoadReview.mockResolvedValue({...initialReview, status});
    await mount();
    await cancelRequest();
    expect(mockCancel).toHaveBeenCalledTimes(1);
    expect(button('Done')).toBeDefined();
    expect(button('Cancel request')).toBeUndefined();
    expect(button('Notify app')).toBeUndefined();
    expect(button('Notify app again')).toBeUndefined();
    expect(button('Copy response')).toBeUndefined();
    expect(textContent(view.root)).toContain('This request is cancelled.');
    expect(mockDeliverResponse).not.toHaveBeenCalled();
  },
);

it('replaces Cancel with how to revoke while a broadcast approval is waiting', async () => {
  mockLoadReview.mockResolvedValue({...initialReview, status: 'waiting', selectionsLocked: true});
  await mount();
  expect(button('Cancel request')).toBeUndefined();
  expect(textContent(view.root)).toContain(
    'Your approval was submitted and can no longer be cancelled here. After it confirms, you can revoke it in Connected apps.',
  );
  expect(mockCancel).not.toHaveBeenCalled();
});

it('lets a confirmed request be closed without notifying the app', async () => {
  mockLoadReview.mockResolvedValue({...initialReview, status: 'confirmed', selectionsLocked: true});
  await mount();
  expect(button('Cancel request')).toBeUndefined();
  expect(button('Close without notifying')).toBeDefined();
  expect(textContent(view.root)).not.toContain('can no longer be cancelled here');
});

it.each(['delivered', 'cancelled'])('offers neither Cancel nor that notice for a %s request', async status => {
  mockLoadReview.mockResolvedValue({...initialReview, status, selectionsLocked: true});
  await mount();
  expect(button('Cancel request')).toBeUndefined();
  expect(textContent(view.root)).not.toContain('can no longer be cancelled here');
  expect(button('Done')).toBeDefined();
});

it('reviews the fee of the grant from the saved selection once storage on another chain confirmed', async () => {
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    selectionsLocked: true,
    storageBindings: [{
      storageIdentity: 'storage',
      storageSystemID: 'storage-chain',
      revocationIdentity: 'user',
      recoveryIdentity: 'user',
    }],
  });
  await mount();
  expect(textContent(view.root)).toContain('Shared storage confirmed');
  // The saved selection is not editable, and nothing is pending.
  expect(view.root.findAllByType('ListItem')).toHaveLength(0);
  expect(button('Cancel request')).toBeDefined();
  expect(button('Done for now')).toBeDefined();
  await act(async () => button('Review fees').props.onPress());
  expect(mockApprove).toHaveBeenCalledTimes(1);
});

it('opens an already cancelled request offline', async () => {
  mockLoadReview.mockResolvedValue({...initialReview, status: 'cancelled'});
  mockRefreshJobs.mockRejectedValue(new Error('Offline.'));
  await mount();
  expect(button('Done')).toBeDefined();
  expect(view.root.findAllByProps({accessibilityRole: 'alert'})).toHaveLength(
    0,
  );
});

it.each([
  [true, ['profile'], 'SignedInStack'],
  [false, ['profile'], 'SignedOutStack'],
  [false, [], 'SignedOutNoKeyStack'],
])(
  'Done returns to the current wallet root without back history (%s, %j)',
  async (signedIn, accounts, destination) => {
    mockLoadReview.mockResolvedValue({...initialReview, status: 'cancelled'});
    await mount();
    mockState.authentication = {
      ...mockState.authentication,
      signedIn,
      accounts,
    };
    mockState.deeplink = {
      requestId: 99,
      url: 'newer-request',
      parsingUrl: true,
    };
    const reduxActions = mockDispatch.mock.calls.length;
    act(() => button('Done').props.onPress());

    const {StackRouter, CommonActions} = jest.requireActual(
      '@react-navigation/routers',
    );
    const router = StackRouter({initialRouteName: 'DeepLink'});
    const options = {
      routeNames: [destination, 'DeepLink'],
      routeParamList: {},
      routeGetIdList: {},
    };
    const coldStartState = router.getInitialState(options);
    expect(
      router.getStateForAction(coldStartState, CommonActions.goBack(), options),
    ).toBeNull();
    const action = props.navigation.dispatch.mock.calls[0][0];
    const finishedState = router.getStateForAction(
      coldStartState,
      action,
      options,
    );
    expect(finishedState.routes.map(route => route.name)).toEqual([
      destination,
    ]);
    expect(props.navigation.goBack).not.toHaveBeenCalled();
    expect(mockDispatch).toHaveBeenCalledTimes(reduxActions);
    expect(mockState.deeplink.url).toBe('newer-request');
  },
);

it('keeps the primary action outside the scroll area and reveals technical details on demand', async () => {
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    appName: 'Example app',
    delegateName: 'Example instance',
    delegateAuthorities: ['signer-address'],
    delegateThreshold: 1,
  });
  await mount();
  const scroll = view.root.findByType('ScrollView');
  expect(
    scroll
      .findAllByType('Button')
      .some(node => node.props.children === 'Review fees'),
  ).toBe(false);
  expect(button('Add storage')).toBeUndefined();
  expect(textContent(view.root)).not.toContain('signer-address');
  openDisclosure('Request details');
  expect(textContent(view.root)).toContain('signer-address');
  expect(textContent(view.root)).not.toContain('Shared storage');
  expect(
    view.root
      .findAllByType('ListItem')
      .filter(node => STORAGE_ROLE_LABELS.includes(node.props.title)),
  ).toHaveLength(0);
  expect(button('Add storage')).toBeUndefined();
});

it.each([
  ['incomplete', [{storageIdentity: 'stale-storage'}]],
  [
    'complete',
    [
      {
        storageIdentity: 'stale-storage',
        revocationIdentity: 'stale-revocation',
        recoveryIdentity: 'stale-recovery',
      },
    ],
  ],
])(
  'ignores %s uncommitted storage selections when the request does not require storage',
  async (_description, storageBindings) => {
    mockLoadReview.mockResolvedValue({...initialReview, storageBindings});
    await mount();

    expect(textContent(view.root)).not.toContain('Shared storage');
    expect(textContent(view.root)).not.toContain('stale-storage');
    expect(
      view.root
        .findAllByType('ListItem')
        .filter(node => STORAGE_ROLE_LABELS.includes(node.props.title)),
    ).toHaveLength(0);
    expect(button('Add storage')).toBeUndefined();
    expect(button('Remove selection')).toBeUndefined();
    expect(button('Review fees').props.disabled).toBe(false);

    await act(async () => button('Review fees').props.onPress());

    expect(mockApprove).toHaveBeenCalledWith(
      'saved-job',
      {
        selectedIdentity: initialReview.selectedIdentity,
        reviewedRecoveryID: 'user',
        delegateRevision: initialReview.delegateRevision,
        storageBindings: [],
      },
      expect.any(Object),
    );
  },
);

it('shows required storage and prevents approval until every role is selected', async () => {
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    requiresSharedStorage: true,
  });
  await mount();
  expect(button('Review fees').props.disabled).toBe(true);
  await act(async () => button('Add storage').props.onPress());
  expect(button('Review fees').props.disabled).toBe(true);
  for (const field of STORAGE_ROLE_LABELS) {
    act(() =>
      view.root
        .findAllByType('ListItem')
        .find(node => node.props.title === field)
        .props.onPress(),
    );
    act(() =>
      view.root
        .findByType('IdentityPicker')
        .props.onSelect({identityID: field, systemID: 'system'}),
    );
  }
  await act(async () => {});
  expect(button('Review fees').props.disabled).toBe(false);
  expect(textContent(view.root)).toContain('spending funds sent to it');
  await act(async () => button('Review fees').props.onPress());
  expect(mockApprove).toHaveBeenCalledWith(
    'saved-job',
    {
      selectedIdentity: initialReview.selectedIdentity,
      reviewedRecoveryID: 'user',
      delegateRevision: initialReview.delegateRevision,
      storageBindings: [
        {
          storageIdentity: 'Storage identity',
          revocationIdentity: 'Revocation authority',
          recoveryIdentity: 'Recovery authority',
        },
      ],
    },
    expect.any(Object),
  );
});

it('keeps offered storage opt-in and permits a connection without reading any saved storage', async () => {
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    offers: [{role: AppAuthorizationOfferRole.STORAGE, identityID: 'offered-storage'}],
  });
  await mount();
  expect(button('Use shared storage')).toBeDefined();
  expect(button('Add storage')).toBeUndefined();
  expect(button('Review fees').props.disabled).toBe(false);
  expect(mockLoadStorageSelection).not.toHaveBeenCalled();
  await act(async () => button('Review fees').props.onPress());
  expect(mockApprove.mock.calls[0][1].storageBindings).toEqual([]);
});

it('submits a complete optional storage selection only after the user opts in', async () => {
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    offers: [{role: AppAuthorizationOfferRole.STORAGE, identityID: 'offered-storage'}],
  });
  await mount();
  await act(async () => button('Use shared storage').props.onPress());
  expect(mockLoadStorageSelection).toHaveBeenCalledTimes(1);
  expect(button('Review fees').props.disabled).toBe(false);
  await act(async () => button('Review fees').props.onPress());
  expect(mockApprove.mock.calls[0][1].storageBindings).toEqual([{
    storageIdentity: 'offered-storage',
    recoveryIdentity: initialReview.selectedIdentity.identityID,
    revocationIdentity: initialReview.selectedIdentity.identityID,
  }]);
});

it('excludes occupied storage from both signed offers and wallet picker choices', async () => {
  mockIdentities.push(
    {key: 'system:occupied', identityID: 'occupied', systemID: 'system', isStorage: true},
    {key: 'system:available', identityID: 'available', systemID: 'system'},
  );
  mockLoadStorageSelection.mockResolvedValue({recoveryID: 'user', bindings: [], unavailable: new Set(['system:occupied'])});
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    requiresSharedStorage: true,
    offers: [{role: AppAuthorizationOfferRole.STORAGE, identityID: 'occupied'}],
  });
  await mount();
  expect(button('Review fees').props.disabled).toBe(true);
  expect(textContent(view.root)).toContain('Reclaim it in Connected apps');
  const storage = view.root.findAllByType('ListItem').find(item => item.props.title === 'Storage identity');
  act(() => storage.props.onPress());
  const choices = view.root.findByType('IdentityPicker').props.data.map(item => item.identityID);
  expect(choices).toContain('available');
  expect(choices).not.toContain('occupied');
});

it('blocks a funded storage offer and enables fee review after choosing an empty wallet ID', async () => {
  mockIdentities.push({key: 'system:empty', identityID: 'empty', systemID: 'system'});
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    requiresSharedStorage: true,
    offers: [{role: AppAuthorizationOfferRole.STORAGE, identityID: 'funded'}],
  });
  mockCheckStorageBalance.mockImplementation(async (_system, id) => {
    if (id === 'funded') throw new Error('Choose an empty storage identity.');
  });
  await mount();
  expect(textContent(view.root)).toContain('Choose an empty storage identity.');
  expect(button('Review fees').props.disabled).toBe(true);
  selectIdentity('Storage identity', 'empty');
  await act(async () => {});
  expect(button('Review fees').props.disabled).toBe(false);
});

it.each([
  ['skips the empty-storage check for funded storage this app already shares', true],
  ['still requires existing storage to be empty when the app holds no key there', false],
])('%s', async (_label, alreadyShared) => {
  mockLoadReview.mockResolvedValue({...initialReview, requiresSharedStorage: true});
  mockLoadStorageSelection.mockResolvedValue({
    recoveryID: 'user',
    unavailable: new Set(),
    bindings: [{
      storageIdentity: 'existing-storage',
      revocationIdentity: 'user',
      recoveryIdentity: 'user',
      ...(alreadyShared ? {alreadyShared: true} : {}),
    }],
  });
  mockCheckStorageBalance.mockRejectedValue(
    new Error('Choose an empty storage identity. existing-storage has funds.'),
  );
  await mount();
  await act(async () => {});

  if (alreadyShared) {
    expect(mockCheckStorageBalance).not.toHaveBeenCalled();
    expect(textContent(view.root)).not.toContain('Choose an empty storage identity.');
    expect(button('Review fees').props.disabled).toBe(false);
    await act(async () => button('Review fees').props.onPress());
    expect(mockApprove.mock.calls[0][1].storageBindings).toEqual([
      expect.objectContaining({storageIdentity: 'existing-storage'}),
    ]);
  } else {
    expect(mockCheckStorageBalance).toHaveBeenCalledWith(
      'system', 'existing-storage', expect.any(Object),
    );
    expect(textContent(view.root)).toContain('Choose an empty storage identity.');
    expect(button('Review fees').props.disabled).toBe(true);
  }
});

it('requires complete roles after opting in and permits opting back out', async () => {
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    offers: ['one', 'two'].map(identityID => ({role: AppAuthorizationOfferRole.STORAGE, identityID})),
  });
  await mount();
  await act(async () => button('Use shared storage').props.onPress());
  expect(button('Review fees').props.disabled).toBe(true);
  await act(async () => button('Continue without storage').props.onPress());
  expect(button('Use shared storage')).toBeDefined();
  expect(button('Review fees').props.disabled).toBe(false);
  await act(async () => button('Review fees').props.onPress());
  expect(mockApprove.mock.calls[0][1].storageBindings).toEqual([]);
});

it('uses the existing app storage instead of a new offer and locks only the storage IDs', async () => {
  const existing = [
    {
      storageIdentity: 'existing-storage',
      revocationIdentity: 'existing-revocation',
      recoveryIdentity: 'existing-recovery',
    },
  ];
  mockLoadStorageSelection.mockResolvedValue({recoveryID: 'user', bindings: existing, unavailable: new Set()});
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    requiresSharedStorage: true,
    offers: [
      {role: AppAuthorizationOfferRole.STORAGE, identityID: 'new-offer'},
    ],
  });
  await mount();
  expect(mockLoadStorageSelection).toHaveBeenCalledWith(
    initialReview.selectedIdentity,
    initialReview.appId,
    expect.any(Object),
    initialReview.systemId,
    false,
  );
  expect(textContent(view.root)).toContain(
    'same shared storage as your existing app connection',
  );
  const storage = view.root
    .findAllByType('ListItem')
    .find(item => item.props.title === 'Storage identity');
  expect(storage.props.description).toBe('existing-storage');
  expect(storage.props.onPress).toBeUndefined();
  expect(storage.props.accessibilityState.disabled).toBe(true);
  expect(button('Add storage')).toBeUndefined();
  expect(button('Remove selection')).toBeUndefined();
  expect(
    view.root
      .findAllByType('ListItem')
      .find(item => item.props.title === 'Recovery authority').props.onPress,
  ).toEqual(expect.any(Function));
  await act(async () => button('Review fees').props.onPress());
  expect(mockApprove.mock.calls[0][1].storageBindings).toEqual(existing);
});

it('waits for saved storage before reviewing fees even when all requested roles are filled', async () => {
  const pending = deferred();
  mockLoadStorageSelection.mockReturnValueOnce(pending.promise);
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    requiresSharedStorage: true,
    storageBindings: [
      {
        storageIdentity: 'offered',
        revocationIdentity: 'user',
        recoveryIdentity: 'user',
      },
    ],
  });
  await mount();
  expect(button('Review fees').props.disabled).toBe(true);
  expect(textContent(view.root)).toContain(
    'Checking this identity’s existing app storage',
  );
  await act(async () => pending.resolve({recoveryID: 'user', bindings: [], unavailable: new Set()}));
  expect(button('Review fees').props.disabled).toBe(false);
  expect(button('Add storage')).toBeDefined();
});

it('ignores a previous account’s pending storage lookup', async () => {
  const pending = deferred();
  mockLoadStorageSelection
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValue({recoveryID: 'second-user', unavailable: new Set(), bindings: [
      {
        storageIdentity: 'second-storage',
        revocationIdentity: 'second-user',
        recoveryIdentity: 'second-user',
      },
    ]});
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    requiresSharedStorage: true,
  });
  await mount();
  selectIdentity('Your identity', 'second-user');
  await act(async () => {});
  await act(async () =>
    pending.resolve({recoveryID: 'user', unavailable: new Set(), bindings: [
      {
        storageIdentity: 'first-storage',
        revocationIdentity: 'user',
        recoveryIdentity: 'user',
      },
    ]}),
  );
  expect(textContent(view.root)).toContain('second-storage');
  expect(textContent(view.root)).not.toContain('first-storage');
  expect(mockLoadStorageSelection).toHaveBeenCalledTimes(2);
});

it('blocks fee review after a storage lookup error and retries on refresh', async () => {
  mockLoadStorageSelection.mockRejectedValueOnce(
    new Error('Storage records unavailable. Refresh to try again.'),
  );
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    requiresSharedStorage: true,
    storageBindings: [
      {
        storageIdentity: 'offered',
        revocationIdentity: 'user',
        recoveryIdentity: 'user',
      },
    ],
  });
  await mount();
  expect(button('Review fees').props.disabled).toBe(true);
  expect(textContent(view.root)).toContain(
    'Storage records unavailable. Refresh to try again.',
  );
  expect(button('Add storage')).toBeUndefined();
  await refreshReview();
  expect(button('Review fees').props.disabled).toBe(false);
  expect(mockLoadStorageSelection).toHaveBeenCalledTimes(2);
});

it('fills the request user and storage without a gift or unrelated linked-user selection', async () => {
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    selectedIdentity: null,
    requiresSharedStorage: true,
    offers: [
      {role: AppAuthorizationOfferRole.AUTHORITY, identityID: 'offered-user'},
      {role: AppAuthorizationOfferRole.STORAGE, identityID: 'offered-storage'},
    ],
  });
  await mount();
  expect(button('Review fees').props.disabled).toBe(false);
  await act(async () => button('Review fees').props.onPress());
  expect(mockApprove.mock.calls[0][1]).toEqual({
    selectedIdentity: {identityID: 'offered-user', systemID: 'system'},
    reviewedRecoveryID: 'offered-user',
    delegateRevision: initialReview.delegateRevision,
    storageBindings: [
      {
        storageIdentity: 'offered-storage',
        revocationIdentity: 'offered-user',
        recoveryIdentity: 'offered-user',
      },
    ],
  });
  expect(mockLoadGift).not.toHaveBeenCalled();
});

it('prefers the required response user and dedicated authority offers', async () => {
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    selectedIdentity: null,
    requestedUserID: 'required-user',
    requiresSharedStorage: true,
    offers: [
      {
        role: AppAuthorizationOfferRole.AUTHORITY,
        identityID: 'other-authority',
      },
      {role: AppAuthorizationOfferRole.STORAGE, identityID: 'storage'},
      {role: AppAuthorizationOfferRole.REVOCATION, identityID: 'revocation'},
      {role: AppAuthorizationOfferRole.RECOVERY, identityID: 'recovery'},
    ],
  });
  await mount();
  await act(async () => button('Review fees').props.onPress());
  expect(mockApprove.mock.calls[0][1]).toEqual({
    selectedIdentity: {identityID: 'required-user', systemID: 'system'},
    reviewedRecoveryID: 'required-user',
    delegateRevision: initialReview.delegateRevision,
    storageBindings: [
      {
        storageIdentity: 'storage',
        revocationIdentity: 'revocation',
        recoveryIdentity: 'recovery',
      },
    ],
  });
});

it('fills missing storage authorities when gift discovery reveals the user later', async () => {
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    selectedIdentity: null,
    hasGift: true,
    requiresSharedStorage: true,
    storageBindings: [{storageIdentity: 'storage'}],
    offers: [{role: AppAuthorizationOfferRole.STORAGE, identityID: 'storage'}],
  });
  mockLoadGift
    .mockResolvedValueOnce({requiresPassword: true})
    .mockResolvedValue({
      requiresPassword: false,
      identities: [
        {identityAddress: 'storage', systemId: 'system'},
        {identityAddress: 'gift-user', systemId: 'system'},
        {identityAddress: 'different-chain', systemId: 'elsewhere'},
        {
          identityAddress: 'unsupported',
          systemId: 'system',
          unsupportedReason: 'Unavailable',
        },
      ],
    });
  await mount();
  expect(textContent(view.root)).not.toContain('My identity');
  act(() => view.root.findByType('TextInput').props.onChangeText('password'));
  await act(async () => button('Unlock gift').props.onPress());
  expect(button('Review fees').props.disabled).toBe(false);
  await act(async () => button('Review fees').props.onPress());
  expect(mockApprove.mock.calls[0][1]).toEqual({
    selectedIdentity: {identityID: 'gift-user', systemID: 'system'},
    reviewedRecoveryID: 'gift-user',
    delegateRevision: initialReview.delegateRevision,
    storageBindings: [
      {
        storageIdentity: 'storage',
        revocationIdentity: 'gift-user',
        recoveryIdentity: 'gift-user',
      },
    ],
  });
});

it('does not turn unlisted gifted identities into shared storage', async () => {
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    selectedIdentity: null,
    hasGift: true,
    requiresSharedStorage: true,
  });
  mockLoadGift.mockResolvedValue({
    requiresPassword: false,
    identities: [{identityAddress: 'gift-user', systemId: 'system'}],
  });
  await mount();
  expect(button('Review fees').props.disabled).toBe(true);
  expect(
    view.root.findAllByType('ListItem').map(item => item.props.title),
  ).toEqual(['Your identity']);
  act(() => view.root.findAllByType('ListItem')[0].props.onPress());
  expect(view.root.findByType('IdentityPicker').props.data).toEqual(
    expect.arrayContaining([
      expect.objectContaining({identityID: 'gift-user'}),
    ]),
  );
  expect(mockApprove).not.toHaveBeenCalled();
});

it('leaves ambiguous users, storage and dedicated authorities for an explicit choice', async () => {
  const offers = [
    {role: AppAuthorizationOfferRole.AUTHORITY, identityID: 'user-one'},
    {role: AppAuthorizationOfferRole.AUTHORITY, identityID: 'user-two'},
    {role: AppAuthorizationOfferRole.STORAGE, identityID: 'storage-one'},
    {role: AppAuthorizationOfferRole.STORAGE, identityID: 'storage-two'},
    {role: AppAuthorizationOfferRole.REVOCATION, identityID: 'revocation-one'},
    {role: AppAuthorizationOfferRole.REVOCATION, identityID: 'revocation-two'},
  ];
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    selectedIdentity: null,
    requiresSharedStorage: true,
    offers,
  });
  await mount();
  expect(button('Choose identity')).toBeDefined();
  selectIdentity('Your identity', 'user-two');
  expect(button('Review fees').props.disabled).toBe(true);
  expect(view.root.findAllByType('ListItem')).toHaveLength(1);
  await act(async () => {});
  act(() => button('Add storage').props.onPress());
  selectIdentity('Storage identity', 'storage-two');
  expect(button('Review fees').props.disabled).toBe(true);
  expect(
    view.root
      .findAllByType('ListItem')
      .find(item => item.props.title === 'Revocation authority').props
      .description,
  ).toBe('Choose identity');
  selectIdentity('Revocation authority', 'revocation-two');
  await act(async () => button('Review fees').props.onPress());
  expect(mockApprove.mock.calls[0][1].storageBindings).toEqual([
    {
      storageIdentity: 'storage-two',
      revocationIdentity: 'revocation-two',
      recoveryIdentity: 'user-two',
    },
  ]);
});

it('follows a changed user only for untouched defaults and keeps edits through refresh', async () => {
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    selectedIdentity: null,
    requiresSharedStorage: true,
    offers: [
      {role: AppAuthorizationOfferRole.AUTHORITY, identityID: 'offered-user'},
      {role: AppAuthorizationOfferRole.STORAGE, identityID: 'offered-storage'},
    ],
  });
  await mount();
  selectIdentity('Revocation authority', 'chosen-revocation');
  selectIdentity('Storage identity', 'chosen-storage');
  selectIdentity('Your identity', 'chosen-user');
  await refreshReview();
  await act(async () => button('Review fees').props.onPress());
  expect(mockApprove.mock.calls[0][1]).toEqual({
    selectedIdentity: {identityID: 'chosen-user', systemID: 'system'},
    reviewedRecoveryID: 'chosen-user',
    delegateRevision: initialReview.delegateRevision,
    storageBindings: [
      {
        storageIdentity: 'chosen-storage',
        revocationIdentity: 'chosen-revocation',
        recoveryIdentity: 'chosen-user',
      },
    ],
  });
  act(() => button('Remove selection').props.onPress());
  await refreshReview();
  expect(button('Review fees').props.disabled).toBe(true);
  expect(button('Remove selection')).toBeUndefined();
});

it('offers retained storage for reuse without presenting it as an independent authority', async () => {
  mockIdentities.push({
    key: 'system:retained-storage',
    identityID: 'retained-storage',
    systemID: 'system',
    title: 'Saved storage',
    isStorage: true,
    userIdentityIDs: ['user'],
  });
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    requiresSharedStorage: true,
  });
  await mount();
  act(() => view.root.findAllByType('ListItem')[0].props.onPress());
  expect(
    view.root
      .findByType('IdentityPicker')
      .props.data.map(item => item.identityID),
  ).toEqual(['user']);
  act(() => view.root.findByType('IdentityPicker').props.cancel());
  act(() => button('Add storage').props.onPress());
  act(() =>
    view.root
      .findAllByType('ListItem')
      .find(item => item.props.title === 'Storage identity')
      .props.onPress(),
  );
  expect(
    view.root
      .findByType('IdentityPicker')
      .props.data.map(item => item.identityID),
  ).toEqual(['retained-storage']);
  act(() => view.root.findByType('IdentityPicker').props.cancel());
  act(() =>
    view.root
      .findAllByType('ListItem')
      .find(item => item.props.title === 'Revocation authority')
      .props.onPress(),
  );
  expect(
    view.root
      .findByType('IdentityPicker')
      .props.data.map(item => item.identityID),
  ).toEqual(['user']);
});

it('rejects a retained storage identity as the requested default user even when discovered later', async () => {
  const selectedStorage = {
    key: 'system:retained-storage',
    identityID: 'retained-storage',
    systemID: 'system',
    title: 'Saved storage',
    isStorage: true,
  };
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    selectedIdentity: null,
    requestedUserID: 'retained-storage',
    offers: [
      {
        role: AppAuthorizationOfferRole.AUTHORITY,
        identityID: 'retained-storage',
      },
    ],
  });
  await mount();
  mockIdentities = [...mockIdentities, selectedStorage];
  await act(async () => view.update(<Review {...props} />));
  expect(button('Choose identity')).toBeDefined();
  act(() => button('Choose identity').props.onPress());
  expect(
    view.root
      .findByType('IdentityPicker')
      .props.data.map(item => item.identityID),
  ).toEqual(['user']);
  expect(mockApprove).not.toHaveBeenCalled();
});

it('asks which unlisted gift identity to use when more than one is eligible', async () => {
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    selectedIdentity: null,
    hasGift: true,
  });
  mockLoadGift.mockResolvedValue({
    requiresPassword: false,
    identities: [
      {identityAddress: 'gift-one', systemId: 'system'},
      {identityAddress: 'gift-two', systemId: 'system'},
    ],
  });
  await mount();
  expect(button('Choose identity')).toBeDefined();
  act(() => button('Choose identity').props.onPress());
  expect(
    view.root
      .findByType('IdentityPicker')
      .props.data.map(item => item.identityID),
  ).toEqual(['user', 'gift-one', 'gift-two']);
  expect(mockApprove).not.toHaveBeenCalled();
});

it('authorizes an existing identity and storage with one fee and encryption included', async () => {
  const sign = jest.fn();
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    appEncryption: {returnESK: true},
    requiresSharedStorage: true,
    storageBindings: [
      {
        storageIdentity: 'storage',
        revocationIdentity: 'user',
        recoveryIdentity: 'user',
      },
    ],
  });
  mockApprove.mockImplementation(async (_jobId, _selection, context) => {
    if (await context.confirmFees(verifiedFeeReview)) sign();
  });
  await mount();
  expect(textContent(view.root)).toContain('Encrypted app channel');
  expect(textContent(view.root)).toContain('can spend funds sent to the channel address');
  expect(textContent(view.root)).toContain('STEP 1 OF 3');
  let operation;
  await act(async () => {
    operation = button('Review fees').props.onPress();
  });
  expect(sign).not.toHaveBeenCalled();
  expect(button('Approve connection').props.disabled).toBe(false);
  expect(textContent(view.root)).toContain('Pay now · Complete setup');
  expect(textContent(view.root)).toContain('0.0001 VRSC');
  expect(textContent(view.root)).toContain('1 transaction');
  expect(textContent(view.root)).toContain(
    'Paid from your available wallet funds',
  );
  expect(textContent(view.root)).not.toContain('Gift funds after fees');
  expect(textContent(view.root)).not.toContain('this step only');
  expect(view.root.findAllByType('ListItem')).toHaveLength(0);
  await act(async () => {
    button('Approve connection').props.onPress();
    await operation;
  });
  expect(sign).toHaveBeenCalledTimes(1);
  expect(mockApprove).toHaveBeenCalledTimes(1);
});

it.each(['Back to review', 'Done for now', 'Cancel request'])(
  '%s declines outstanding fees without signing or trapping the operation',
  async action => {
    const sign = jest.fn();
    mockApprove.mockImplementation(async (_jobId, _selection, context) => {
      if (await context.confirmFees(verifiedFeeReview)) sign();
    });
    await mount();
    let operation;
    await act(async () => {
      operation = button('Review fees').props.onPress();
    });
    expect(button(action).props.disabled).not.toBe(true);
    if (action === 'Cancel request') {
      await cancelRequest();
    } else {
      act(() => button(action).props.onPress());
    }
    await act(async () => {
      await operation;
    });
    expect(sign).not.toHaveBeenCalled();
    if (action !== 'Done for now') {
      expect(button('Approve connection')).toBeUndefined();
    }
    expect(view.root.findAllByProps({accessibilityRole: 'alert'})).toHaveLength(
      0,
    );
    if (action === 'Cancel request') {
      expect(mockCancel).toHaveBeenCalledTimes(1);
      expect(button('Done')).toBeDefined();
    } else if (action === 'Done for now') {
      expect(props.navigation.dispatch).toHaveBeenCalledWith({
        type: 'RESET',
        payload: {index: 0, routes: [{name: 'SignedInStack'}]},
      });
    } else {
      expect(button('Review fees')).toBeDefined();
    }
  },
);

it('declines old fee consent when a different job replaces the screen in the same session', async () => {
  let oldContext;
  const sign = jest.fn();
  mockApprove.mockImplementation(async (_jobId, _selection, context) => {
    oldContext = context;
    if (await context.confirmFees(verifiedFeeReview)) sign();
  });
  await mount();
  let operation;
  await act(async () => {
    operation = button('Review fees').props.onPress();
  });
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    id: 'other-job',
    appId: 'current-app',
  });
  await act(async () => {
    view.update(<Review {...props} route={{params: {jobId: 'other-job'}}} />);
    await operation;
  });
  expect(() => oldContext.assertActive()).toThrow('closed');
  expect(sign).not.toHaveBeenCalled();
  expect(button('Approve connection')).toBeUndefined();
  expect(textContent(view.root)).toContain('current-app');
  expect(textContent(view.root)).not.toContain('app-id');
});

it('loads saved progress once and allows leaving during a slow confirmation check', async () => {
  const confirmation = deferred();
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    status: 'waiting',
  });
  await mount();
  expect(mockLoadReview).toHaveBeenCalledTimes(1);
  mockRefreshJobs.mockReturnValue(confirmation.promise);
  let operation;
  act(() => {
    operation = button('Check progress').props.onPress();
  });
  expect(button('Done for now').props.disabled).toBe(false);
  expect(textContent(view.root)).not.toContain('Preparing your fee review');
  act(() => button('Done for now').props.onPress());
  await act(async () => {
    confirmation.resolve(new Map());
    await operation;
  });
  expect(mockLoadReview).toHaveBeenCalledTimes(1);
  expect(props.navigation.dispatch).toHaveBeenCalledTimes(1);
});

it('shows why a manual check of this job failed', async () => {
  mockLoadReview.mockResolvedValue({...initialReview, status: 'waiting'});
  await mount();
  mockRefreshJobs.mockResolvedValue(
    new Map([
      ['other-job', new Error('Unrelated failure')],
      ['saved-job', new Error('The confirmed authorization differs.')],
    ]),
  );
  await act(async () => button('Check progress').props.onPress());
  expect(textContent(view.root)).toContain('The confirmed authorization differs.');
  expect(textContent(view.root)).not.toContain('Unrelated failure');
});

it('leaves polling to the shared poller and checks once on focus and on returning to the foreground', async () => {
  jest.useFakeTimers();
  try {
    const {AppState} = require('react-native');
    mockLoadReview.mockResolvedValue({...initialReview, status: 'waiting'});
    await mount();
    expect(mockRefreshJobs).toHaveBeenCalledTimes(1);
    expect(mockRefreshJobs).toHaveBeenCalledWith(expect.any(Object), {
      now: true,
      minGapMs: 15000,
    });

    // The screen has no timer of its own.
    await act(async () => jest.advanceTimersByTime(600000));
    expect(mockRefreshJobs).toHaveBeenCalledTimes(1);
    expect(mockLoadReview).toHaveBeenCalledTimes(1);

    const [, listener] = AppState.addEventListener.mock.calls.at(-1);
    const subscription = AppState.addEventListener.mock.results.at(-1).value;
    await act(async () => listener('background'));
    expect(mockRefreshJobs).toHaveBeenCalledTimes(1);
    await act(async () => listener('active'));
    expect(mockRefreshJobs).toHaveBeenCalledTimes(2);

    act(() => view.unmount());
    view = null;
    expect(subscription.remove).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

it('shows background completion and clears the preceding foreground error', async () => {
  mockApprove.mockRejectedValue(new Error('Connection interrupted'));
  await mount();
  await act(async () => button('Review fees').props.onPress());
  expect(textContent(view.root)).toContain('Connection interrupted');

  mockLoadReview.mockResolvedValue({
    ...initialReview,
    status: 'confirmed',
  });
  mockState.channelStore_verusid.authorizationJobs['saved-job'] = {
    id: 'saved-job',
    accountHash: 'profile',
    status: 'confirmed',
  };
  await act(async () => view.update(<Review {...props} />));

  expect(button('Notify app')).toBeDefined();
  expect(textContent(view.root)).not.toContain('Connection interrupted');
  expect(mockLoadReview).toHaveBeenCalledTimes(2);
});

it('does not reload for repeated publications of the same job stage', async () => {
  mockState.channelStore_verusid.authorizationJobs['saved-job'] = {
    id: 'saved-job',
    accountHash: 'profile',
    status: initialReview.status,
  };
  await mount();
  mockState.channelStore_verusid.authorizationJobs['saved-job'] = {
    ...mockState.channelStore_verusid.authorizationJobs['saved-job'],
    updatedAt: Date.now(),
  };
  await act(async () => view.update(<Review {...props} />));

  expect(mockLoadReview).toHaveBeenCalledTimes(1);
});

it('waits for foreground work before applying a published background stage', async () => {
  const approval = deferred();
  mockApprove.mockReturnValue(approval.promise);
  await mount();
  act(() => {
    button('Review fees').props.onPress();
  });
  mockState.channelStore_verusid.authorizationJobs['saved-job'] = {
    id: 'saved-job',
    accountHash: 'profile',
    status: 'confirmed',
  };
  await act(async () => view.update(<Review {...props} />));
  expect(mockLoadReview).toHaveBeenCalledTimes(1);

  mockLoadReview.mockResolvedValue({
    ...initialReview,
    status: 'confirmed',
  });
  await act(async () => approval.resolve({}));
  expect(button('Notify app')).toBeDefined();
  expect(mockLoadReview).toHaveBeenCalledTimes(2);
});

it('ignores a job publication belonging to a different profile', async () => {
  await mount();
  mockState.channelStore_verusid.authorizationJobs['saved-job'] = {
    id: 'saved-job',
    accountHash: 'different-profile',
    status: 'delivered',
  };
  await act(async () => view.update(<Review {...props} />));

  expect(mockLoadReview).toHaveBeenCalledTimes(1);
  expect(button('Review fees')).toBeDefined();
});

it('can notify the app again after delivery without approving anything', async () => {
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    status: 'delivered',
    selectionsLocked: true,
    hasResponseDestination: true,
  });
  await mount();
  expect(button('Done')).toBeDefined();
  await act(async () => button('Notify app again').props.onPress());

  expect(mockDeliverResponse).toHaveBeenCalledTimes(1);
  expect(mockApprove).not.toHaveBeenCalled();
});

it('copies the frozen signed response explicitly when the app provides no response destination', async () => {
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    status: 'confirmed',
    hasResponseDestination: false,
  });
  await mount();
  expect(button('Notify app')).toBeUndefined();
  expect(mockCopy).not.toHaveBeenCalled();
  expect(mockDeliverResponse).not.toHaveBeenCalled();
  mockDeliverResponse.mockImplementationOnce(async (_jobId, _context, exportResponse) => {
    exportResponse({toBuffer: () => Buffer.from('frozen-response')});
  });
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    status: 'delivered',
    grantConfirmed: true,
    hasResponseDestination: false,
  });
  await act(async () => button('Copy response').props.onPress());
  expect(mockCopy).toHaveBeenCalledWith(
    Buffer.from('frozen-response').toString('hex'),
  );
  expect(mockDeliverResponse).toHaveBeenCalledTimes(1);
  expect(textContent(view.root)).toContain('Response copied');
  expect(textContent(view.root)).not.toContain('app has been notified');
  expect(button('Done')).toBeDefined();
});

it('discovers a gift on entry and unlocks it before reviewing the single connection fee', async () => {
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    hasGift: true,
    status: 'review',
  });
  mockLoadGift
    .mockResolvedValueOnce({requiresPassword: true})
    .mockResolvedValue({
      requiresPassword: false,
      identities: [{identityAddress: 'gift-id'}],
      currencies: [
        {
          systemId: 'system',
          currencyId: 'system',
          amount: '2',
          name: 'VRSCTEST',
        },
      ],
    });
  await mount();
  expect(mockLoadGift).toHaveBeenCalledTimes(1);
  expect(button('Review fees')).toBeUndefined();
  expect(button('Unlock gift').props.disabled).toBe(true);
  act(() =>
    view.root.findByType('TextInput').props.onChangeText('gift-password'),
  );
  await act(async () => button('Unlock gift').props.onPress());
  expect(mockLoadGift).toHaveBeenCalledWith(
    'saved-job',
    {password: 'gift-password'},
    expect.any(Object),
  );
  expect(textContent(view.root)).toContain('2 VRSCTEST');
  expect(mockApprove).not.toHaveBeenCalled();
  // Unlocking already returns the inventory; it needs no second review or scan.
  expect(mockLoadReview).toHaveBeenCalledTimes(1);
  expect(mockLoadGift).toHaveBeenCalledTimes(2);
  await act(async () => button('Review fees').props.onPress());
  expect(mockApprove).toHaveBeenCalledTimes(1);
  expect(button('Continue claim')).toBeUndefined();
  expect(button('Pay & prepare')).toBeUndefined();
});

it('checks a pending transaction without starting another approval', async () => {
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    status: 'waiting',
  });
  await mount();
  await act(async () => button('Check progress').props.onPress());
  expect(mockRefreshJobs).toHaveBeenLastCalledWith(expect.any(Object), {now: true});
  expect(mockApprove).not.toHaveBeenCalled();
  expect(mockDeliverResponse).not.toHaveBeenCalled();
});

it('notifies the app of a confirmed approval with one delivery and no other action', async () => {
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    status: 'confirmed',
    selectionsLocked: true,
  });
  await mount();
  expect(button('Review fees')).toBeUndefined();
  expect(button('Done for now')).toBeDefined();
  await act(async () => button('Notify app').props.onPress());
  expect(mockDeliverResponse).toHaveBeenCalledTimes(1);
  expect(mockApprove).not.toHaveBeenCalled();
});

it('offers only dismissal for an expired request, gift or not', async () => {
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    status: 'expired',
    hasGift: true,
  });
  await mount();
  expect(button('Review fees')).toBeUndefined();
  expect(button('Continue claim')).toBeUndefined();
  expect(mockLoadGift).not.toHaveBeenCalled();
  expect(mockApprove).not.toHaveBeenCalled();
  await cancelRequest();
  expect(mockCancel).toHaveBeenCalledTimes(1);
  expect(button('Done')).toBeDefined();
});

it('reviews a combined gift and channel together, then approves exactly one fee', async () => {
  const {AppAuthorizationOfferRole} = require('verus-typescript-primitives');
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    appEncryption: {returnESK: false},
    hasGift: true,
    selectedIdentity: null,
    requiresSharedStorage: true,
    status: 'review',
    offers: [
      {role: AppAuthorizationOfferRole.AUTHORITY, identityID: 'gift-user'},
      {role: AppAuthorizationOfferRole.STORAGE, identityID: 'gift-storage'},
    ],
  });
  mockLoadGift.mockResolvedValue({
    requiresPassword: false,
    identities: [
      {
        identityAddress: 'gift-user',
        systemId: 'system',
        fullyQualifiedName: 'New user.VRSCTEST@',
      },
      {
        identityAddress: 'gift-storage',
        systemId: 'system',
        fullyQualifiedName: 'Shared notes.VRSCTEST@',
      },
    ],
    currencies: [
      {systemId: 'system', currencyId: 'system', amount: '2', name: 'VRSCTEST'},
    ],
  });
  const sign = jest.fn();
  mockApprove.mockImplementation(async (_id, _selection, context) => {
    if (
      await context.confirmFees({
        ...verifiedFeeReview,
        giftAllocation: {
          currency: 'system',
          reserve: {identityID: 'gift-user', atomic: '200000', coins: '0.002'},
          storage: [
            {identityID: 'gift-storage', atomic: '199790000', coins: '1.9979'},
          ],
        },
      })
    )
      sign();
  });
  await mount();
  expect(mockLoadGift).toHaveBeenCalledTimes(1);
  expect(
    view.root
      .findAllByType('ListItem')
      .some(
        item =>
          item.props.title === 'Your identity' &&
          item.props.description === 'New user.VRSCTEST@',
      ),
  ).toBe(true);
  expect(textContent(view.root)).toContain('Shared notes.VRSCTEST@');
  expect(textContent(view.root)).toContain('encrypt and read data for storage or sharing');
  expect(textContent(view.root)).not.toContain('can spend funds sent to the channel address');
  expect(textContent(view.root)).toContain('STEP 1 OF 3');
  let operation;
  await act(async () => {
    operation = button('Review fees').props.onPress();
  });
  expect(mockApprove.mock.calls[0][1]).toEqual({
    selectedIdentity: {identityID: 'gift-user', systemID: 'system'},
    reviewedRecoveryID: 'gift-user',
    delegateRevision: initialReview.delegateRevision,
    storageBindings: [
      {
        storageIdentity: 'gift-storage',
        revocationIdentity: 'gift-user',
        recoveryIdentity: 'gift-user',
      },
    ],
  });
  expect(textContent(view.root)).toContain('Paid from the gift funds');
  expect(textContent(view.root)).toContain('0.0001 VRSC');
  expect(textContent(view.root)).toContain('Gift funds after fees');
  expect(textContent(view.root)).toContain('Your reserve0.002 VRSC');
  expect(textContent(view.root)).toContain(
    'To your identityNew user.VRSCTEST@',
  );
  expect(textContent(view.root)).toContain('App storage1.9979 VRSC');
  expect(textContent(view.root)).toContain(
    'To shared storageShared notes.VRSCTEST@',
  );
  expect(textContent(view.root)).toContain('removing app access');
  expect(textContent(view.root)).toContain(
    'Shared storage funds pay for app writes.',
  );
  expect(textContent(view.root)).not.toContain('this step only');
  expect(sign).not.toHaveBeenCalled();
  await act(async () => {
    button('Approve connection').props.onPress();
    await operation;
  });
  expect(sign).toHaveBeenCalledTimes(1);
});

it('shows the whole net gift at the user identity when no storage is requested', async () => {
  mockLoadReview.mockResolvedValue({...initialReview, hasGift: true});
  mockApprove.mockImplementation(async (_id, _selection, context) =>
    context.confirmFees({
      ...verifiedFeeReview,
      giftAllocation: {
        currency: 'system',
        reserve: {identityID: 'user', atomic: '199990000', coins: '1.9999'},
        storage: [],
      },
    }),
  );
  await mount();
  let operation;
  await act(async () => {
    operation = button('Review fees').props.onPress();
  });

  expect(textContent(view.root)).toContain('Your reserve1.9999 VRSC');
  expect(textContent(view.root)).toContain('To your identityMy identity');
  expect(textContent(view.root)).not.toContain('To shared storage');
  expect(textContent(view.root)).not.toContain('Shared storage funds pay');
  await act(async () => {
    button('Back to review').props.onPress();
    await operation;
  });
});

it('keeps the combined transaction waiting screen dismissible without claiming gifts separately', async () => {
  mockLoadReview.mockResolvedValue({
    ...initialReview,
    hasGift: true,
    selectionsLocked: true,
    status: 'waiting',
  });
  await mount();
  expect(mockLoadGift).not.toHaveBeenCalled();
  expect(textContent(view.root)).toContain(
    'Waiting for one block confirmation',
  );
  expect(button('Done for now').props.disabled).not.toBe(true);
  act(() => button('Done for now').props.onPress());
  expect(props.navigation.dispatch).toHaveBeenCalled();
});

it('displays the foreign storage system and selects authorities on that system for an authorization without a channel', async () => {
  mockIdentities.push({key: 'remote:remote-owner', systemID: 'remote', identityID: 'remote-owner', title: 'Remote owner'});
  mockLoadReview.mockResolvedValue({
    ...initialReview, appEncryption: undefined, appSystemId: 'publisher', requiresSharedStorage: true,
    offers: [{role: AppAuthorizationOfferRole.STORAGE, identityID: 'storage', systemID: 'remote'}],
  });
  await mount();
  expect(textContent(view.root)).not.toContain('Encrypted app channel');
  expect(textContent(view.root)).toContain('Storage systemremote');
  await act(async () => button('Review fees').props.onPress());
  expect(mockApprove.mock.calls[0][1].storageBindings).toEqual([{
    storageIdentity: 'storage', storageSystemID: 'remote', revocationIdentity: 'remote-owner', recoveryIdentity: 'remote-owner',
  }]);
});

describe('a request from an app this wallet already knows', () => {
  const user = {identityID: 'user', systemID: 'system'};
  const connectedTo = (identityID, instance = false) => ({
    identityID,
    systemID: 'system',
    instance,
  });
  const existingStorage = {
    storageIdentity: 'existing-storage',
    revocationIdentity: 'user',
    recoveryIdentity: 'user',
    alreadyShared: true,
  };
  const giftRequest = {
    ...initialReview,
    selectedIdentity: null,
    hasGift: true,
    requiresSharedStorage: true,
    offers: [
      {role: AppAuthorizationOfferRole.AUTHORITY, identityID: 'gift-user'},
      {role: AppAuthorizationOfferRole.STORAGE, identityID: 'gift-storage'},
    ],
  };
  const identityRow = () =>
    view.root
      .findAllByType('ListItem')
      .find(item => item.props.title === 'Your identity');

  describe('from an instance the identity already approved', () => {
    beforeEach(() => {
      mockLoadReview.mockResolvedValue({...initialReview, selectedIdentity: null});
      mockLoadConnections.mockResolvedValue([connectedTo('user', true)]);
      mockLoadRelationship.mockResolvedValue({relationship: 'instance'});
    });

    it('is a sign-in: no storage to choose, no fee to review, nothing to approve', async () => {
      await mount();

      expect(identityRow().props.description).toBe('My identity');
      expect(mockLoadRelationship).toHaveBeenCalledWith('saved-job', user, expect.any(Object));
      expect(textContent(view.root)).toContain('SIGN IN');
      expect(textContent(view.root)).not.toContain('STEP 1 OF 3');
      expect(textContent(view.root)).toContain(
        'My identity already approved this app instance.',
      );
      expect(textContent(view.root)).toContain('No transaction is sent and there is no fee.');
      expect(textContent(view.root)).not.toContain('If you approve, this representative');
      // The requested channel is still shown before any key is sent.
      expect(textContent(view.root)).toContain('Encrypted app channel');
      expect(textContent(view.root)).toContain('Channel keys are sent when you sign in.');
      expect(button('Review fees')).toBeUndefined();
      expect(button('Sign in').props.disabled).toBe(false);

      mockLoadReview.mockResolvedValue({
        ...initialReview,
        status: 'delivered',
        selectionsLocked: true,
        signedIn: true,
        hasResponseDestination: true,
      });
      await act(async () => button('Sign in').props.onPress());

      expect(mockSignIn).toHaveBeenCalledWith(
        'saved-job',
        {selectedIdentity: user},
        expect.objectContaining({assertActive: expect.any(Function)}),
        expect.any(Function),
      );
      expect(mockApprove).not.toHaveBeenCalled();
      expect(mockDeliverResponse).not.toHaveBeenCalled();
      expect(textContent(view.root)).toContain('Request completed');
      expect(textContent(view.root)).toContain('Nothing was sent to the chain.');
      expect(textContent(view.root)).not.toContain('This app instance is linked.');
      expect(button('Done')).toBeDefined();
      // Another delivery answers from the same approval again.
      await act(async () => button('Notify app again').props.onPress());
      expect(mockDeliverResponse).toHaveBeenCalledTimes(1);
    });

    it('offers neither approval nor sign-in while the existing approval is being verified', async () => {
      const verification = deferred();
      mockLoadRelationship.mockReturnValue(verification.promise);
      await mount();

      expect(identityRow().props.description).toBe('My identity');
      expect(button('Checking approval').props.disabled).toBe(true);
      expect(button('Review fees')).toBeUndefined();
      expect(button('Sign in')).toBeUndefined();
      expect(textContent(view.root)).toContain('Checking whether that covers this app instance');
      expect(textContent(view.root)).not.toContain('If you approve, this representative');
      expect(textContent(view.root)).not.toContain('STEP 1 OF 3');

      await act(async () => verification.resolve({relationship: 'instance'}));
      expect(button('Checking approval')).toBeUndefined();
      expect(button('Sign in').props.disabled).toBe(false);
    });

    it('shows a requested spending key before signing in', async () => {
      mockLoadReview.mockResolvedValue({
        ...initialReview,
        selectedIdentity: null,
        appEncryption: {returnESK: true},
      });
      await mount();
      expect(button('Sign in')).toBeDefined();
      expect(textContent(view.root)).toContain('can spend funds sent to the channel address');
    });

    it('hides the storage a request requires, since the approval already names it', async () => {
      mockLoadReview.mockResolvedValue({
        ...initialReview,
        selectedIdentity: null,
        requiresSharedStorage: true,
      });
      mockLoadStorageSelection.mockResolvedValue({
        recoveryID: 'user', unavailable: new Set(), bindings: [existingStorage],
      });
      await mount();

      expect(button('Sign in').props.disabled).toBe(false);
      expect(textContent(view.root)).not.toContain('Shared storage');
      expect(button('Add storage')).toBeUndefined();
      expect(view.root.findAllByType('ListItem').map(item => item.props.title))
        .toEqual(['Your identity']);
    });

    it('copies the signed response when the request has no return address', async () => {
      mockLoadReview.mockResolvedValue({
        ...initialReview,
        selectedIdentity: null,
        hasResponseDestination: false,
      });
      mockSignIn.mockImplementationOnce(async (_jobId, _selection, _context, exportResponse) => {
        exportResponse({toBuffer: () => Buffer.from('signed-in-response')});
      });
      await mount();
      mockLoadReview.mockResolvedValue({
        ...initialReview,
        status: 'delivered',
        selectionsLocked: true,
        signedIn: true,
        hasResponseDestination: false,
      });
      await act(async () => button('Sign in').props.onPress());

      expect(mockCopy).toHaveBeenCalledWith(
        Buffer.from('signed-in-response').toString('hex'),
      );
      expect(textContent(view.root)).toContain('Response copied');
    });

    it('never claims a gift, and offers it only as an alternative', async () => {
      mockLoadReview.mockResolvedValue(giftRequest);
      mockLoadStorageSelection.mockResolvedValue({
        recoveryID: 'user', unavailable: new Set(), bindings: [existingStorage],
      });
      await mount();

      expect(mockLoadGift).not.toHaveBeenCalled();
      expect(button('Sign in').props.disabled).toBe(false);
      expect(textContent(view.root)).toContain('Gift not needed');
      expect(textContent(view.root)).not.toContain('Gift funds');
      expect(button('Use the gift instead')).toBeDefined();
    });

    it('asks for an approval instead when that one is gone by the time of signing in', async () => {
      await mount();
      mockSignIn.mockRejectedValueOnce(
        Object.assign(
          new Error('This identity has no current approval that covers this request.'),
          {code: 'AUTHORIZATION_NOT_APPROVED'},
        ),
      );
      mockLoadConnections.mockResolvedValue([connectedTo('user')]);
      mockLoadRelationship.mockResolvedValue({relationship: 'app'});
      await act(async () => button('Sign in').props.onPress());
      await act(async () => {});

      expect(mockLoadReview).toHaveBeenCalledTimes(2);
      expect(textContent(view.root)).toContain('no current approval that covers this request');
      expect(button('Sign in')).toBeUndefined();
      expect(button('Review fees').props.disabled).toBe(false);
      expect(textContent(view.root)).toContain('New instance of a connected app');
    });

    it('becomes an approval again when the user switches to an identity without one', async () => {
      mockIdentities.push({
        key: 'system:second-user', identityID: 'second-user', systemID: 'system', title: 'Second',
      });
      await mount();
      expect(button('Sign in')).toBeDefined();

      selectIdentity('Your identity', 'second-user');
      await act(async () => {});
      // Nothing is known about this identity and the app: no approval to check.
      expect(mockLoadRelationship).toHaveBeenCalledTimes(1);
      expect(button('Sign in')).toBeUndefined();
      expect(textContent(view.root)).toContain('If you approve, this representative');
      expect(textContent(view.root)).toContain('STEP 1 OF 3');
      await act(async () => button('Review fees').props.onPress());
      expect(mockApprove.mock.calls[0][1].selectedIdentity).toEqual({
        identityID: 'second-user', systemID: 'system',
      });

      // Switching back is a sign-in again.
      selectIdentity('Your identity', 'user');
      await act(async () => {});
      expect(button('Sign in').props.disabled).toBe(false);
    });
  });

  describe('from a new instance of an app the identity already approved', () => {
    beforeEach(() => {
      mockLoadReview.mockResolvedValue({
        ...initialReview,
        selectedIdentity: null,
        appName: 'Notes@',
        requiresSharedStorage: true,
      });
      mockLoadConnections.mockResolvedValue([connectedTo('user')]);
      mockLoadRelationship.mockResolvedValue({relationship: 'app'});
      mockLoadStorageSelection.mockResolvedValue({
        recoveryID: 'user', unavailable: new Set(), bindings: [existingStorage],
      });
    });

    it('says what the new instance gains and still reviews the fee', async () => {
      await mount();

      expect(identityRow().props.description).toBe('My identity');
      expect(textContent(view.root)).toContain('New instance of a connected app');
      expect(textContent(view.root)).toContain(
        'My identity already approved Notes@, but not this instance of it.',
      );
      expect(textContent(view.root)).toContain('including the data already stored there');
      expect(textContent(view.root)).toContain('can decrypt data your other instances stored');
      expect(textContent(view.root)).toContain('Approve only one you started yourself.');
      expect(button('Sign in')).toBeUndefined();
      expect(textContent(view.root)).toContain('STEP 1 OF 3');

      // The storage is settled: it is named, and its roles stay folded away.
      expect(textContent(view.root)).toContain('Shared storageexisting-storage');
      expect(textContent(view.root)).toContain('Kept from your existing connection');
      expect(view.root.findAllByType('ListItem').map(item => item.props.title))
        .toEqual(['Your identity']);
      openDisclosure('Shared storage');
      const roles = view.root.findAllByType('ListItem');
      expect(roles.find(item => item.props.title === 'Storage identity').props.onPress)
        .toBeUndefined();
      expect(roles.find(item => item.props.title === 'Recovery authority').props.onPress)
        .toEqual(expect.any(Function));

      mockApprove.mockImplementation(async (_jobId, _selection, context) => {
        await context.confirmFees(verifiedFeeReview);
      });
      let operation;
      await act(async () => {
        operation = button('Review fees').props.onPress();
      });
      expect(button('Approve connection').props.disabled).toBe(false);
      expect(mockApprove.mock.calls[0][1]).toEqual({
        selectedIdentity: user,
        reviewedRecoveryID: 'user',
        delegateRevision: initialReview.delegateRevision,
        storageBindings: [existingStorage],
      });
      await act(async () => {
        button('Approve connection').props.onPress();
        await operation;
      });
      expect(mockSignIn).not.toHaveBeenCalled();
    });

    it('explains an earlier approval of this instance that could not be checked', async () => {
      mockLoadConnections.mockResolvedValue([connectedTo('user', true)]);
      mockLoadRelationship.mockResolvedValue({
        relationship: 'app',
        problem: 'The shared storage identity no longer has the approved control arrangement.',
      });
      await mount();

      expect(button('Sign in')).toBeUndefined();
      expect(button('Review fees')).toBeDefined();
      expect(textContent(view.root)).toContain(
        'so it needs a new one: The shared storage identity no longer has the approved control arrangement.',
      );
    });

    it('blocks the review until the existing approval can be read', async () => {
      mockLoadRelationship.mockRejectedValueOnce(new Error('Credentials unavailable.'));
      await mount();

      expect(textContent(view.root)).toContain('Credentials unavailable.');
      expect(button('Review fees').props.disabled).toBe(true);
      expect(button('Sign in')).toBeUndefined();

      await refreshReview();
      expect(button('Review fees').props.disabled).toBe(false);
      expect(textContent(view.root)).toContain('New instance of a connected app');
    });

    it('leaves the request’s gift unclaimed and tells the workflow so', async () => {
      mockLoadReview.mockResolvedValue(giftRequest);
      await mount();

      expect(mockLoadGift).not.toHaveBeenCalled();
      expect(button('Review gift')).toBeUndefined();
      expect(identityRow().props.description).toBe('My identity');
      expect(textContent(view.root)).toContain('Gift not needed');
      expect(textContent(view.root)).toContain('the gift stays unclaimed');
      // The gift's storage is not the wallet's to share.
      expect(textContent(view.root)).not.toContain('gift-storage');
      openDisclosure('Shared storage');
      act(() =>
        view.root
          .findAllByType('ListItem')
          .find(item => item.props.title === 'Recovery authority')
          .props.onPress(),
      );
      expect(
        view.root.findByType('IdentityPicker').props.data.map(item => item.identityID),
      ).toEqual(['user']);
      act(() => view.root.findByType('IdentityPicker').props.cancel());

      await act(async () => button('Review fees').props.onPress());
      expect(mockApprove.mock.calls[0][1]).toEqual({
        selectedIdentity: user,
        reviewedRecoveryID: 'user',
        delegateRevision: initialReview.delegateRevision,
        storageBindings: [existingStorage],
        ignoreGift: true,
      });
    });

    it('sets up a new connection from the gift when asked, and can go back', async () => {
      mockLoadReview.mockResolvedValue(giftRequest);
      mockLoadStorageSelection.mockImplementation(async selected => ({
        recoveryID: selected.identityID,
        unavailable: new Set(),
        bindings: selected.identityID === 'user' ? [existingStorage] : [],
      }));
      mockLoadGift.mockResolvedValue({
        requiresPassword: false,
        identities: [
          {identityAddress: 'gift-user', systemId: 'system'},
          {identityAddress: 'gift-storage', systemId: 'system'},
        ],
        currencies: [],
      });
      await mount();

      await act(async () => button('Use the gift instead').props.onPress());
      await act(async () => {});
      expect(mockLoadGift).toHaveBeenCalledTimes(1);
      expect(identityRow().props.description).toBe('gift-user');
      expect(textContent(view.root)).toContain('Gift funds');
      expect(textContent(view.root)).not.toContain('Gift not needed');
      expect(textContent(view.root)).not.toContain('New instance of a connected app');
      // A gifted identity has no approvals to look up.
      expect(mockLoadRelationship).toHaveBeenCalledTimes(1);
      await act(async () => button('Review fees').props.onPress());
      expect(mockApprove.mock.calls[0][1]).toEqual({
        selectedIdentity: {identityID: 'gift-user', systemID: 'system'},
        reviewedRecoveryID: 'gift-user',
        delegateRevision: initialReview.delegateRevision,
        storageBindings: [{
          storageIdentity: 'gift-storage',
          revocationIdentity: 'gift-user',
          recoveryIdentity: 'gift-user',
        }],
      });

      await act(async () => button('Continue without the gift').props.onPress());
      await act(async () => {});
      expect(identityRow().props.description).toBe('My identity');
      expect(textContent(view.root)).toContain('Gift not needed');
      await act(async () => button('Review fees').props.onPress());
      expect(mockApprove.mock.calls[1][1]).toMatchObject({
        selectedIdentity: user,
        storageBindings: [existingStorage],
        ignoreGift: true,
      });
      // The discovered gift is not looked up again.
      expect(mockLoadGift).toHaveBeenCalledTimes(1);
    });

    it('takes the gift up when the user picks the identity it offers', async () => {
      mockLoadReview.mockResolvedValue(giftRequest);
      mockLoadStorageSelection.mockImplementation(async selected => ({
        recoveryID: selected.identityID,
        unavailable: new Set(),
        bindings: selected.identityID === 'user' ? [existingStorage] : [],
      }));
      mockLoadGift.mockResolvedValue({
        requiresPassword: false,
        identities: [{identityAddress: 'gift-user', systemId: 'system'}],
        currencies: [],
      });
      await mount();
      expect(mockLoadGift).not.toHaveBeenCalled();

      act(() => identityRow().props.onPress());
      const choices = view.root.findByType('IdentityPicker').props.data;
      expect(choices.find(item => item.identityID === 'user').description)
        .toBe('Already connected to this app');
      expect(choices.map(item => item.identityID)).toContain('gift-user');
      await act(async () =>
        view.root.findByType('IdentityPicker').props.onSelect({
          identityID: 'gift-user', systemID: 'system',
        }),
      );
      await act(async () => {});

      expect(mockLoadGift).toHaveBeenCalledTimes(1);
      expect(textContent(view.root)).toContain('Gift funds');
      expect(button('Continue without the gift')).toBeUndefined();
    });
  });

  it('prefers the identity that approved this instance over one that only approved the app', async () => {
    mockIdentities.push({
      key: 'system:second-user', identityID: 'second-user', systemID: 'system', title: 'Second',
    });
    mockLoadReview.mockResolvedValue({...initialReview, selectedIdentity: null});
    mockLoadConnections.mockResolvedValue([
      connectedTo('user'),
      connectedTo('second-user', true),
    ]);
    mockLoadRelationship.mockResolvedValue({relationship: 'instance'});
    await mount();

    expect(identityRow().props.description).toBe('Second');
    expect(button('Sign in')).toBeDefined();
  });

  it('asks which identity to continue with when several are connected', async () => {
    mockIdentities.push({
      key: 'system:second-user', identityID: 'second-user', systemID: 'system', title: 'Second',
    });
    mockLoadReview.mockResolvedValue(giftRequest);
    mockLoadConnections.mockResolvedValue([
      connectedTo('user', true),
      connectedTo('second-user', true),
    ]);
    await mount();

    // Neither the gift nor an offer decides between the user's own identities.
    expect(mockLoadGift).not.toHaveBeenCalled();
    expect(mockLoadRelationship).not.toHaveBeenCalled();
    act(() => button('Choose identity').props.onPress());
    const choices = view.root.findByType('IdentityPicker').props.data;
    expect(
      choices
        .filter(item => ['user', 'second-user'].includes(item.identityID))
        .map(item => item.description),
    ).toEqual(['Already approved this app instance', 'Already approved this app instance']);
  });

  it('keeps the identity a signed request requires, and its gift, whatever else is connected', async () => {
    mockLoadReview.mockResolvedValue({...giftRequest, requestedUserID: 'gift-user'});
    mockLoadConnections.mockResolvedValue([]);
    mockLoadGift.mockResolvedValue({
      requiresPassword: false,
      identities: [
        {identityAddress: 'gift-user', systemId: 'system'},
        {identityAddress: 'gift-storage', systemId: 'system'},
      ],
      currencies: [],
    });
    await mount();

    expect(mockLoadGift).toHaveBeenCalledTimes(1);
    expect(identityRow().props.description).toBe('gift-user');
    expect(textContent(view.root)).toContain('Gift funds');
    expect(mockLoadRelationship).not.toHaveBeenCalled();
  });

  it('says nothing about the gift until it is known whether a connection exists', async () => {
    const lookup = deferred();
    mockLoadReview.mockResolvedValue(giftRequest);
    mockLoadConnections.mockReturnValue(lookup.promise);
    await mount();

    expect(textContent(view.root)).toContain('app-id');
    expect(textContent(view.root)).not.toContain('Gift funds');
    expect(textContent(view.root)).not.toContain('Gift not needed');
    expect(identityRow().props.description).toBe('Choose an identity');
    expect(mockLoadGift).not.toHaveBeenCalled();

    await act(async () => lookup.resolve([]));
    expect(mockLoadGift).toHaveBeenCalledTimes(1);
  });

  it('shows the gift a submitted approval left unclaimed, with no way to change it', async () => {
    mockLoadReview.mockResolvedValue({
      ...initialReview,
      hasGift: true,
      giftIgnored: true,
      selectionsLocked: true,
    });
    await mount();

    expect(mockLoadConnections).not.toHaveBeenCalled();
    expect(mockLoadGift).not.toHaveBeenCalled();
    expect(textContent(view.root)).toContain('Gift not needed');
    expect(button('Use the gift instead')).toBeUndefined();
    expect(button('Review fees')).toBeDefined();
  });
});
