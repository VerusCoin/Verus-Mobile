// The Connect request shows the view of each stage of the lead developer's
// workflow: review, fees, waiting, confirmed and delivered. Only his engine
// (workflow, jobs, gift, plan, selections and the identity inventory) and the
// native shells are mocked.
let mockState;
let mockReview;
const mockApprove = jest.fn();
const mockDeliver = jest.fn();
const mockCancel = jest.fn();
const mockSignIn = jest.fn();
const mockConnections = jest.fn(async () => []);
const mockRelationship = jest.fn(async () => ({relationship: null}));
// His selection defaults; the stage tests replace them with no proposal.
let mockRealDefaults = false;

jest.mock('react-redux', () =>
  require('../../../../tests/helpers/mockReactRedux')({useSelector: selector => selector(mockState)}));
jest.mock('../../../../store', () => ({getState: () => mockState, subscribe: () => () => {}, dispatch: jest.fn()}));
jest.mock('@react-navigation/native', () => ({
  CommonActions: {reset: value => ({type: 'RESET', value})},
  useIsFocused: () => true,
  useNavigation: () => ({isFocused: () => true, addListener: () => jest.fn(), getParent: () => undefined}),
}));
jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('lottie-react-native', () => 'LottieView');
// A sheet closing is reported through its onClosed, as the real sheet does.
const mockClosed = [];
jest.mock('../../../../components/BottomSheetModal', () => ({visible, children, onClosed}) => {
  if (visible) mockClosed.push(onClosed);
  return visible ? children : null;
});
jest.mock('../../../../components/AnimatedSuccessCheckmark', () => 'AnimatedSuccessCheckmark');
jest.mock('../../../../utils/deeplink/appEncryptionSession', () => ({getAppEncryptionSessionKey: () => 'session'}));
jest.mock('../../../../utils/deeplink/experimentalDeeplinks', () => ({
  isExperimentalGenericRequestsEnabled: () => true,
  EXPERIMENTAL_DEEPLINK_DISABLED_MESSAGE: 'Experimental requests are off.',
}));
jest.mock('../../../../utils/CoinData/CoinDirectory', () => ({
  CoinDirectory: {getBasicCoinObj: () => ({id: 'VRSCTEST', display_ticker: 'VRSCTEST'}), findCoinObj: () => undefined},
}));

// His engine boundary.
jest.mock('../../../../utils/appAuthorization/jobs', () => ({
  AUTHORIZATION_STATUS: jest.requireActual('../../../../utils/appAuthorization/constants').AUTHORIZATION_STATUS,
  captureAuthorizationContext: context => ({...context}),
  assertAuthorizationContext: context => context?.assertActive?.(),
  refreshAuthorizationJobs: jest.fn(async () => new Map()),
}));
jest.mock('../../../../utils/appAuthorization/workflow', () => ({
  loadAuthorizationReview: jest.fn(async () => mockReview),
  approveAuthorization: (...args) => mockApprove(...args),
  deliverAuthorizationResponse: (...args) => mockDeliver(...args),
  cancelAuthorization: (...args) => mockCancel(...args),
  loadAuthorizationConnections: (...args) => mockConnections(...args),
  loadAuthorizationRelationship: (...args) => mockRelationship(...args),
  signInAuthorization: (...args) => mockSignIn(...args),
}));
jest.mock('../../../../utils/appAuthorization/gift', () => ({loadAuthorizationGift: jest.fn(async () => ({identities: [], currencies: []}))}));
jest.mock('../../../../utils/appAuthorization/reviewSelections', () => ({
  ...jest.requireActual('../../../../utils/appAuthorization/reviewSelections'),
  getAuthorizationSelectionDefaults: (...args) => (mockRealDefaults
    ? jest.requireActual('../../../../utils/appAuthorization/reviewSelections').getAuthorizationSelectionDefaults(...args)
    : {user: null, revocationIDs: [], recoveryIDs: []}),
}));
jest.mock('../../../../utils/appAuthorization/plan', () => ({
  assertStorageIdentityEmpty: jest.fn(async () => {}),
  loadAuthorizationIdentitySelection: jest.fn(async () => ({
    bindings: [], unavailable: new Set(), recoveryID: 'iUser', revoked: false,
  })),
}));
jest.mock('../../../../hooks/useAuthorizationIdentities', () => {
  const identities = [{identityID: 'iUser', systemID: 'iSys', title: 'maya@'}];
  return {useAuthorizationIdentities: () => identities};
});

const React = require('react');
const {act, create} = require('react-test-renderer');
const {SafeAreaProvider} = require('react-native-safe-area-context');
const {AUTHORIZATION_STATUS} = require('../../../../utils/appAuthorization/constants');
const SlideToConfirm = require('../../../../components/SlideToConfirm').default;
const AppConnectRequest = require('../AppConnectRequest').default;

const baseReview = status => ({
  status,
  systemId: 'iSys',
  appId: 'iApp',
  appName: 'Journal@',
  delegateId: 'iDelegate',
  delegateName: 'device42.Journal@',
  expiryTime: 2000000000,
  offers: [],
  selectedIdentity: {identityID: 'iUser', systemID: 'iSys'},
  selectionsLocked: status !== AUTHORIZATION_STATUS.REVIEW,
  storageBindings: [],
  hasResponseDestination: true,
});

const texts = view =>
  view.root.findAll(node => typeof node.props?.children === 'string' || Array.isArray(node.props?.children))
    .flatMap(node => [].concat(node.props.children))
    .filter(child => typeof child === 'string');

const flush = async () => {
  for (let i = 0; i < 6; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await act(async () => {
      await Promise.resolve();
    });
  }
};

const render = async () => {
  let view;
  await act(async () => {
    view = create(
      <SafeAreaProvider
        initialMetrics={{frame: {x: 0, y: 0, width: 390, height: 844}, insets: {top: 47, right: 0, bottom: 34, left: 0}}}>
        <AppConnectRequest
          route={{params: {jobId: 'job'}}}
          navigation={{canGoBack: () => false, dispatch: jest.fn(), navigate: jest.fn(), goBack: jest.fn()}}
        />
      </SafeAreaProvider>,
    );
  });
  await flush();
  return view;
};

beforeEach(() => {
  jest.clearAllMocks();
  mockRealDefaults = false;
  mockConnections.mockImplementation(async () => []);
  mockRelationship.mockImplementation(async () => ({relationship: null}));
  mockState = {
    authentication: {activeAccount: {accountHash: 'profile', keys: {VRSCTEST: {dlight_private: {}}}}, signedIn: true},
    channelStore_verusid: {authorizationJobs: {}},
  };
});

it('shows the review with Continue, then the fee review with the slide', async () => {
  mockReview = baseReview(AUTHORIZATION_STATUS.REVIEW);
  let feeAnswer;
  mockApprove.mockImplementation(async (jobId, selection, context) => {
    feeAnswer = context.confirmFees({
      systemID: 'iSys',
      identityID: 'iUser',
      transactionCount: 1,
      fees: [{currency: 'iSys', atomic: '10000', coins: '0.0001', ticker: 'VRSCTEST'}],
    });
    await feeAnswer;
    return {status: AUTHORIZATION_STATUS.WAITING};
  });
  const view = await render();
  expect(texts(view)).toEqual(expect.arrayContaining(['Continue', 'Cancel', 'How connecting works']));
  expect(view.root.findAllByType(SlideToConfirm)).toHaveLength(0);

  const continueButton = view.root.findAll(node => node.props?.children === 'Continue' && typeof node.props.onPress === 'function')[0];
  // The approval waits for the fee answer; do not await it here.
  await act(async () => {
    continueButton.props.onPress();
  });
  await flush();
  const slide = view.root.findByType(SlideToConfirm);
  expect(slide.props.label).toBe('Slide to connect');
  expect(texts(view)).toEqual(expect.arrayContaining(['Network fee', '0.0001 VRSCTEST', 'Wallet funds']));
  expect(mockApprove).toHaveBeenCalledTimes(1);
});

it('names the shared storage VerusID in the fee review', async () => {
  mockReview = {...baseReview(AUTHORIZATION_STATUS.REVIEW), requiresSharedStorage: true, storageBindings: [{storageIdentity: 'iStore'}]};
  mockApprove.mockImplementation(async (jobId, selection, context) => {
    await context.confirmFees({
      systemID: 'iSys',
      identityID: 'iUser',
      transactionCount: 1,
      fees: [{currency: 'iSys', atomic: '10000', coins: '0.0001', ticker: 'VRSCTEST'}],
    });
    return {status: AUTHORIZATION_STATUS.WAITING};
  });
  const view = await render();
  await act(async () => {
    pressable(view, 'Continue').props.onPress();
  });
  await flush();
  expect(texts(view)).toEqual(expect.arrayContaining(['Shared storage', 'iStore']));
});

it.each([
  [AUTHORIZATION_STATUS.WAITING, 'Connection sent', 'Go to Home'],
  [AUTHORIZATION_STATUS.CONFIRMED, 'Connected', 'Notify app'],
  [AUTHORIZATION_STATUS.DELIVERED, 'The app has the answer', 'Notify app again'],
])('shows the %s result sheet', async (status, title, action) => {
  mockReview = baseReview(status);
  const view = await render();
  expect(texts(view)).toEqual(expect.arrayContaining([title, action]));
  expect(view.root.findAllByType(SlideToConfirm)).toHaveLength(0);
});

const pressable = (view, label) =>
  view.root.findAll(node => node.props?.children === label && typeof node.props.onPress === 'function')[0];

it('checks an existing connection, then signs in with no fee review', async () => {
  mockReview = baseReview(AUTHORIZATION_STATUS.REVIEW);
  mockConnections.mockImplementation(async () => [{identityID: 'iUser', systemID: 'iSys', instance: true}]);
  let approveInstance;
  mockRelationship.mockImplementation(() => new Promise(resolve => {
    approveInstance = () => resolve({relationship: 'instance'});
  }));
  mockSignIn.mockImplementation(async () => ({...baseReview(AUTHORIZATION_STATUS.DELIVERED), signedIn: true}));
  const view = await render();

  expect(texts(view)).toEqual(expect.arrayContaining([' is connected to this app. Checking whether it approved this install…']));
  const checking = view.root.findAll(node => node.props?.children === 'Continue' && 'disabled' in node.props)[0];
  expect(checking.props.disabled).toBe(true);
  expect(mockRelationship).toHaveBeenCalledWith('job', {identityID: 'iUser', systemID: 'iSys'}, expect.anything());

  await act(async () => approveInstance());
  await flush();
  expect(texts(view)).toEqual(expect.arrayContaining([' already approved this install. Signing in sends no transaction and has no fee.']));
  expect(texts(view)).not.toContain('Continue');

  mockReview = {...baseReview(AUTHORIZATION_STATUS.DELIVERED), signedIn: true};
  await act(async () => {
    await pressable(view, 'Sign in').props.onPress();
  });
  await flush();
  expect(mockSignIn).toHaveBeenCalledWith('job', {selectedIdentity: {identityID: 'iUser', systemID: 'iSys'}}, expect.anything(), expect.any(Function));
  expect(mockApprove).not.toHaveBeenCalled();
  expect(view.root.findAllByType(SlideToConfirm)).toHaveLength(0);
  expect(texts(view)).toEqual(expect.arrayContaining(['Signed in']));
});

it('leaves the gift unclaimed when a connection is continued', async () => {
  const {loadAuthorizationGift} = require('../../../../utils/appAuthorization/gift');
  mockReview = {...baseReview(AUTHORIZATION_STATUS.REVIEW), hasGift: true};
  mockConnections.mockImplementation(async () => [{identityID: 'iUser', systemID: 'iSys', instance: false}]);
  mockRelationship.mockImplementation(async () => ({relationship: 'app'}));
  mockApprove.mockImplementation(() => new Promise(() => {}));
  const view = await render();

  expect(loadAuthorizationGift).not.toHaveBeenCalled();
  expect(texts(view)).toEqual(expect.arrayContaining([
    'You already have a connection to this app, so the gift stays unclaimed.',
    'Use the gift instead',
    'New install of a connected app',
  ]));
  await act(async () => {
    pressable(view, 'Continue').props.onPress();
  });
  expect(mockApprove).toHaveBeenCalledWith('job', expect.objectContaining({ignoreGift: true}), expect.anything());
});

const plain = view => texts(view).join('').replace(/\u200b/g, '');

it('keeps identity names on the request card after the request is cancelled', async () => {
  const offer = {identityID: 'iOther', systemID: 'iSys', name: 'alice.VRSCTEST@', role: require('verus-typescript-primitives').AppAuthorizationOfferRole.AUTHORITY};
  const review = {
    ...baseReview(AUTHORIZATION_STATUS.REVIEW),
    offers: [offer],
    selectedIdentity: {identityID: 'iOther', systemID: 'iSys'},
  };
  mockReview = review;
  // The saved local review of his engine carries no offers.
  const local = {
    ...review, status: AUTHORIZATION_STATUS.CANCELLED, selectionsLocked: true, offers: [],
    appName: review.appId, delegateName: review.delegateId,
  };
  mockCancel.mockImplementation(async () => local);
  const view = await render();
  expect(plain(view)).toContain('alice.VRSCTEST@');
  expect(plain(view)).toContain('Journal@');
  expect(plain(view)).toContain('device42.Journal@');
  mockReview = local;
  await act(async () => pressable(view, 'Cancel').props.onPress());
  await flush();
  await act(async () => pressable(view, 'Cancel request').props.onPress());
  await act(async () => mockClosed[mockClosed.length - 1]());
  await flush();
  expect(mockCancel).toHaveBeenCalled();
  expect(texts(view)).toContain('Request cancelled');
  expect(plain(view)).toContain('alice.VRSCTEST@');
  expect(plain(view)).not.toContain('iOther');
  expect(plain(view)).toContain('Journal@');
  expect(plain(view)).toContain('device42.Journal@');
  expect(plain(view)).not.toContain('iApp');
  expect(plain(view)).not.toContain('iDelegate');
});

const signInWithGift = async () => {
  mockRealDefaults = true;
  mockReview = {...baseReview(AUTHORIZATION_STATUS.REVIEW), hasGift: true};
  mockConnections.mockImplementation(async () => [{identityID: 'iUser', systemID: 'iSys', instance: true}]);
  mockRelationship.mockImplementation(async () => ({relationship: 'instance'}));
  const view = await render();
  expect(texts(view)).toEqual(expect.arrayContaining([
    'You already have a connection to this app, so the gift stays unclaimed.',
    'Use the gift instead',
    'Sign in',
  ]));
  return view;
};

it('shows a failed gift check after the gift is chosen from Sign in, and clears it when the gift is left', async () => {
  const {loadAuthorizationGift} = require('../../../../utils/appAuthorization/gift');
  const failure = 'The complete gift could not be checked. Retry when all supported identity networks are available.';
  loadAuthorizationGift.mockImplementationOnce(async () => {
    throw new Error(failure);
  });
  const view = await signInWithGift();

  await act(async () => pressable(view, 'Use the gift instead').props.onPress());
  await flush();
  expect(loadAuthorizationGift).toHaveBeenCalledTimes(1);
  expect(texts(view)).toEqual(expect.arrayContaining([failure, 'Continue without the gift']));
  expect(view.root.findAll(node => node.type === 'Text' && node.props.children === 'Try again')).toHaveLength(1);
  expect(view.root.findAll(node => node.props?.accessibilityLabel === 'Loading the gift')).toHaveLength(0);

  await act(async () => pressable(view, 'Continue without the gift').props.onPress());
  await flush();
  expect(texts(view)).not.toContain(failure);
  expect(texts(view)).toEqual(expect.arrayContaining(['Use the gift instead', 'Sign in']));
});
