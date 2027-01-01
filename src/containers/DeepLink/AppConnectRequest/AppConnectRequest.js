/*
  AppConnectRequest ("Connect app")
  - 2026-12-09: Redesigned the lead developer's AppAuthorizationRequestInfo
    from the approved Connect boards (app-auth handoff, r4 to r7). The request
    logic below is his screen's logic, copied unchanged except where marked
    "Redesign:". Only the presentation changed: the request card, the fee
    review with SlideToConfirm, and the result sheets. His screen stays in the
    repo as the legacy reference.
*/
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {CommonActions, useIsFocused} from '@react-navigation/native';
import {AppState, BackHandler, StyleSheet, Text, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {useDispatch, useSelector} from 'react-redux';
import {AppAuthorizationOfferRole} from 'verus-typescript-primitives';
import AcknowledgeSheet from '../../../components/AcknowledgeSheet';
import AppButton from '../../../components/AppButton';
import AppSearchField, {APP_SEARCH_MIN_ITEMS} from '../../../components/AppSearchField';
import AppTextInput from '../../../components/AppTextInput';
import InfoSheet from '../../../components/InfoSheet';
import {InfoSheetTopic} from '../../../components/InfoSheetSection';
import KeyboardAvoidingForm from '../../../components/KeyboardAvoidingForm';
import OnboardingBackButton from '../../../components/OnboardingBackButton';
import SafeBottomActionStack from '../../../components/SafeBottomActionStack';
import SelectionSheet, {SelectionRow} from '../../../components/SelectionSheet';
import SkeletonLoader, {SkeletonBlock} from '../../../components/SkeletonLoader';
import SlideToConfirm from '../../../components/SlideToConfirm';
import TextAction from '../../../components/TextAction';
import store from '../../../store';
import {OnboardingThemeProvider, useOnboardingTheme} from '../../../theme/onboarding';
import {useAuthorizationIdentities} from '../../../hooks/useAuthorizationIdentities';
import {useGuardedAction} from '../../../hooks/useGuardedAction';
import {convertFqnToDisplayFormat} from '../../../utils/fullyqualifiedname';
import {getAppEncryptionSessionKey} from '../../../utils/deeplink/appEncryptionSession';
import {setConfigSection} from '../../../actions/actionCreators';
import {CoinDirectory} from '../../../utils/CoinData/CoinDirectory';
import {DLIGHT_PRIVATE} from '../../../utils/constants/intervalConstants';
import {copyToClipboard} from '../../../utils/clipboard/clipboard';
import {
  isExperimentalGenericRequestsEnabled,
  EXPERIMENTAL_DEEPLINK_DISABLED_MESSAGE,
} from '../../../utils/deeplink/experimentalDeeplinks';
import {
  AUTHORIZATION_STATUS,
  assertAuthorizationContext,
  captureAuthorizationContext,
  refreshAuthorizationJobs,
} from '../../../utils/appAuthorization/jobs';
import {
  approveAuthorization,
  cancelAuthorization,
  deliverAuthorizationResponse,
  loadAuthorizationConnections,
  loadAuthorizationRelationship,
  loadAuthorizationReview,
  signInAuthorization,
} from '../../../utils/appAuthorization/workflow';
import {loadAuthorizationGift} from '../../../utils/appAuthorization/gift';
import {
  getAuthorizationSelectionDefaults,
  getUsableAuthorizationOffers,
  usesAuthorizationGift,
} from '../../../utils/appAuthorization/reviewSelections';
import {assertStorageIdentityEmpty, loadAuthorizationIdentitySelection} from '../../../utils/appAuthorization/plan';
import {
  DeepLinkReviewScrollView,
  RequestCard,
  RequestCardCompact,
} from '../components/RequestReview';
import {
  ConnectFormSheet,
  ConnectNotice,
  ConnectRow,
  ConnectStatusSheet,
  FactRow,
  HowConnectingSheet,
  RoleRow,
  StatusSheetButton,
  StatusSheetLink,
} from './ConnectParts';

// Redesign: the approved words (spec.md) for his role names.
const ROLE_NAMES = {
  [AppAuthorizationOfferRole.STORAGE]: 'Shared storage',
  [AppAuthorizationOfferRole.AUTHORITY]: 'Independent authority',
  [AppAuthorizationOfferRole.REVOCATION]: 'Revoke with',
  [AppAuthorizationOfferRole.RECOVERY]: 'Recover with',
};

const FOREGROUND_REFRESH_GAP_MS = 15000;
const STORAGE_IDENTITY_FIELDS = [
  ['storageIdentity', 'Storage VerusID'],
  ['revocationIdentity', 'Revoke with'],
  ['recoveryIdentity', 'Recover with'],
];

const {REVIEW, WAITING, CONFIRMED, DELIVERED, CANCELLED, EXPIRED} =
  AUTHORIZATION_STATUS;

// A request under review passes through these stages before its fee review.
// An identity that already approved this app instance signs in instead: that
// reply needs no transaction, so it has no fee review to reach.
const OPEN_STAGES = new Set([
  'keys',
  'resume',
  'gift',
  'identity',
  'choose',
  'checking',
  'signin',
]);
const RESULT_STAGES = new Set([WAITING, CONFIRMED, DELIVERED, CANCELLED, EXPIRED]);

const SUBMISSION_EXPIRED =
  'The connection expired before it confirmed. Check the fee again to send it.';

const sameIdentity = (left, right) =>
  left?.identityID === right?.identityID && left?.systemID === right?.systemID;

const networkName = systemID => {
  try {
    const coin = CoinDirectory.getBasicCoinObj(systemID);
    return coin.display_name || coin.display_ticker || coin.id;
  } catch (_) {
    return systemID;
  }
};
const networkTicker = systemID => {
  try {
    const coin = CoinDirectory.getBasicCoinObj(systemID);
    return coin.display_ticker || coin.id;
  } catch (_) {
    return systemID;
  }
};

function AppConnectRequestContent({route, navigation}) {
  const {jobId} = route.params;
  const sessionKey = useSelector(state =>
    getAppEncryptionSessionKey(state, null),
  );
  const publishedStatus = useSelector(state => {
    const job = state.channelStore_verusid?.authorizationJobs?.[jobId];
    return job?.accountHash === state.authentication.activeAccount?.accountHash
      ? job?.status
      : undefined;
  });
  const focused = useIsFocused();
  const enabled = useSelector(isExperimentalGenericRequestsEnabled);
  const account = useSelector(state => state.authentication.activeAccount);
  const dispatch = useDispatch();
  const mounted = useRef(true);
  const viewContext = useRef(null);
  const feeConsent = useRef(null);
  // Redesign: a cancel confirmed while the fee is prepared declines that fee.
  const cancelPending = useRef(null);
  const selectionContext = useRef(null);
  const userEdited = useRef(false);
  const storageEdits = useRef({structure: false, fields: []});
  const observedStatus = useRef(null);
  const queued = useRef(null);
  const [feeReview, setFeeReview] = useState(null);
  const [activity, setActivity] = useState(null);
  const [responseCopied, setResponseCopied] = useState(false);
  // Local cancellation still belongs to the same profile/session, but must not
  // depend on request policy or the experimental setting remaining enabled.
  const localContext = useMemo(
    () =>
      captureAuthorizationContext({
        assertActive: () => {
          if (!mounted.current || viewContext.current !== localContext)
            throw Object.assign(new Error('Authorization screen closed.'), {
              code: 'SESSION_CHANGED',
            });
        },
      }),
    [jobId, sessionKey],
  );
  viewContext.current = localContext;
  const context = useMemo(
    () => ({
      ...localContext,
      assertActive: () => {
        localContext.assertActive();
        if (!isExperimentalGenericRequestsEnabled(store.getState())) {
          throw new Error(EXPERIMENTAL_DEEPLINK_DISABLED_MESSAGE);
        }
      },
      // The workflow supplies only verified public fee amounts. It keeps the
      // prepared transaction and keys local until this explicit review finishes.
      confirmFees: details => {
        assertAuthorizationContext(context);
        if (cancelPending.current === localContext) return Promise.resolve(false);
        return new Promise(resolve => {
          feeConsent.current = {context, details, resolve};
          setFeeReview(details);
        });
      },
    }),
    [localContext],
  );
  const {busy: loading, error, run, running, setError} = useGuardedAction(
    context,
    {isCurrent: () => viewContext.current === localContext},
  );
  const [review, setReview] = useState(null);
  const [selectedIdentity, setSelectedIdentity] = useState(null);
  const [storageBindings, setStorageBindings] = useState([]);
  const [existingStorage, setExistingStorage] = useState(null);
  const [storageBalanceCheck, setStorageBalanceCheck] = useState(null);
  const [picker, setPicker] = useState(null);
  const [gift, setGift] = useState(null);
  const [password, setPassword] = useState('');
  const [refresh, setRefresh] = useState(0);
  // The profile's identities that already approved this app, once looked up.
  const [connections, setConnections] = useState(null);
  // The user asked for the request's gift although a connection exists.
  const [giftChosen, setGiftChosen] = useState(false);
  const identities = useAuthorizationIdentities(context, refresh, true, loading);

  // A load in progress decides from the latest choices, before they render.
  const chosen = useRef(null);
  const giftOptIn = useRef(false);
  const chooseIdentity = identity => {
    chosen.current = identity;
    setSelectedIdentity(identity);
  };
  const chooseGift = optedIn => {
    giftOptIn.current = optedIn;
    setGiftChosen(optedIn);
  };

  const reload = async (operationContext = context) => {
    const next = await loadAuthorizationReview(jobId, operationContext);
    assertAuthorizationContext(operationContext);
    const locked = next.status !== REVIEW || next.selectionsLocked;
    setExistingStorage(null);
    if (locked || (!chosen.current && next.selectedIdentity)) {
      userEdited.current = true;
      chooseIdentity(next.selectedIdentity);
    }
    setStorageBindings(previous => {
      if (!next.requiresSharedStorage && !locked) {
        return next.offers?.some(offer => offer.role === AppAuthorizationOfferRole.STORAGE)
          ? previous
          : [];
      }
      if (locked || (!previous.length && !storageEdits.current.structure)) {
        const saved = next.storageBindings || [];
        // Saved choices are already deliberate; defaults only fill any
        // missing roles before submission and never replace a saved role.
        storageEdits.current.fields = saved.map(
          binding =>
            new Set(
              STORAGE_IDENTITY_FIELDS.filter(([field]) => binding[field]).map(
                ([field]) => field,
              ),
            ),
        );
        return saved;
      }
      return previous;
    });
    selectionContext.current = context;
    setReview(next);
    // The inventory is already being read when the first review arrives.
    if (review) setRefresh(value => value + 1);
    // A transaction that expired unconfirmed left nothing on chain.
    if (review?.status === WAITING && next.status === REVIEW && !locked) {
      setError({message: SUBMISSION_EXPIRED});
    }
    // Publish the verified review before the slower lookups below. The
    // operation remains busy, so nothing is approved from a partial picture.
    // A connection this profile already has with the app is continued before
    // a new one is proposed. A request that can no longer change has no choice.
    const found = locked
      ? []
      : await loadAuthorizationConnections(jobId, operationContext);
    assertAuthorizationContext(operationContext);
    setConnections(found);
    if (
      next.hasGift &&
      !locked &&
      usesAuthorizationGift(true, giftOptIn.current, found, chosen.current)
    ) {
      // A gift is only discovered when it takes part. Approval then waits for
      // its complete inventory.
      const inventory = await loadAuthorizationGift(
        jobId,
        {},
        operationContext,
      );
      assertAuthorizationContext(operationContext);
      setGift(inventory);
    }
    return next;
  };

  // One operation at a time. `after` receives the result; by default the
  // review is read again. A request made meanwhile can queue behind it.
  const perform = async (
    operation,
    {
      activity: nextActivity = 'refresh',
      after = reload,
      context: operationContext = context,
    } = {},
  ) => {
    if (running.current) return;
    setActivity(nextActivity);
    await run(async () => {
      try {
        assertAuthorizationContext(operationContext);
        const result = await operation(operationContext);
        assertAuthorizationContext(operationContext);
        if (after === reload) await reload(operationContext);
        else after?.(result);
      } catch (failure) {
        if (failure.code === 'AUTHORIZATION_FEES_DECLINED') return;
        if (
          failure.code === 'AUTHORIZATION_DELEGATE_CHANGED' ||
          failure.code === 'AUTHORIZATION_NOT_APPROVED' ||
          (failure.submitted && failure.code !== 'SESSION_CHANGED')
        ) {
          // Show the delegate's new authority before another approval, the
          // approval this instance now needs, or the stage of a transaction
          // whose delivery is unknown.
          try {
            await reload(operationContext);
          } catch (refreshFailure) {
            if (!failure.submitted) throw refreshFailure;
          }
        }
        throw failure;
      }
    });
    if (mounted.current) setActivity(null);
    const next = queued.current;
    queued.current = null;
    next?.();
  };

  const respondToFees = approved => {
    const pending = feeConsent.current;
    if (!pending) return;
    feeConsent.current = null;
    if (mounted.current) {
      setFeeReview(null);
      if (approved) setActivity('submitting');
    }
    pending.resolve(approved);
  };

  useEffect(() => {
    mounted.current = true;
    selectionContext.current = null;
    userEdited.current = false;
    storageEdits.current = {structure: false, fields: []};
    observedStatus.current = null;
    setReview(null);
    chooseIdentity(null);
    setStorageBindings([]);
    setExistingStorage(null);
    setStorageBalanceCheck(null);
    setConnections(null);
    chooseGift(false);
    setGift(null);
    setPassword('');
    setFeeReview(null);
    setResponseCopied(false);
    // Show the saved stage after one review read. An operation of the
    // previous session stops at its next check; this read follows it.
    const load = () => perform(reload, {after: null, activity: 'loading'});
    if (running.current) queued.current = load;
    else load();
    return () => {
      mounted.current = false;
      if (feeConsent.current?.context === context) respondToFees(false);
    };
  }, [context]);

  // The poller publishes each job's state. Read the review again when this
  // one changes, after any fee review or foreground work finishes.
  useEffect(() => {
    if (
      !focused ||
      !enabled ||
      loading ||
      !review ||
      !mounted.current ||
      selectionContext.current !== context
    )
      return;

    if (!publishedStatus || publishedStatus === review.status) {
      observedStatus.current = publishedStatus;
      return;
    }
    if (observedStatus.current === publishedStatus) return;
    observedStatus.current = publishedStatus;
    perform(reload, {after: null});
  }, [context, focused, enabled, loading, publishedStatus, review?.status]);

  // One check when the screen or the app comes forward. The poller does the rest.
  useEffect(() => {
    if (!focused || !enabled) return;
    const check = () =>
      refreshAuthorizationJobs(context, {
        now: true,
        minGapMs: FOREGROUND_REFRESH_GAP_MS,
      }).catch(() => {});
    check();
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') check();
    });
    return () => listener.remove();
  }, [context, focused, enabled]);

  const status = review?.status;
  const selectionsLocked = !!review && (status !== REVIEW || review.selectionsLocked);
  const needsShieldedSetup = useMemo(() => {
    if (!review) return false;
    try {
      const coin = CoinDirectory.getBasicCoinObj(review.systemId);
      return !account?.keys?.[coin.id]?.[DLIGHT_PRIVATE];
    } catch (_) {
      return false;
    }
  }, [account, review]);
  const requiresSharedStorage = review?.requiresSharedStorage === true;
  const optionalStorageOffered = !requiresSharedStorage &&
    review?.offers?.some(offer => offer.role === AppAuthorizationOfferRole.STORAGE);
  const usingSharedStorage = requiresSharedStorage || (optionalStorageOffered && storageBindings.length > 0);
  // The selected identity already approved this app, as far as the lookup of
  // this profile's identities found. Its exact relationship is verified below.
  const connectionOf = identity =>
    (connections || []).find(item => sameIdentity(item, identity));
  const connected = !!selectedIdentity && !!connectionOf(selectedIdentity);
  // A gift sets up a new connection. It is left unclaimed while an existing
  // one is continued, and undecided until that lookup has finished. A request
  // that can no longer change keeps the choice saved with it.
  const lookingForConnections = !selectionsLocked && connections == null && loading;
  const giftRequested = selectionsLocked
    ? !!review?.hasGift && !review.giftIgnored
    : !lookingForConnections &&
      usesAuthorizationGift(review?.hasGift, giftChosen, connections, selectedIdentity);
  const giftIdentities = useMemo(() => new Map(
    (giftRequested ? gift?.identities || [] : []).map(item => [`${item.systemId}:${item.identityAddress}`, item]),
  ), [gift, giftRequested]);
  const giftedUser =
    giftIdentities.has(`${selectedIdentity?.systemID}:${selectedIdentity?.identityID}`);
  const selectionLookupRequired = !!selectedIdentity && !selectionsLocked && !needsShieldedSetup;
  const storageLookupRequired = selectionLookupRequired && !!usingSharedStorage;
  const existingStorageCurrent =
    existingStorage?.context === context &&
    existingStorage?.withStorage === storageLookupRequired &&
    existingStorage?.giftedUser === giftedUser &&
    existingStorage?.connected === connected &&
    existingStorage?.identityID === selectedIdentity?.identityID &&
    existingStorage?.systemID === selectedIdentity?.systemID;
  // 'instance': this identity already approved this very app instance, so the
  // request is a sign-in. 'app': it approved the app, and approving adds this
  // instance to that connection. Otherwise the request sets up a new one.
  const relationship = existingStorageCurrent ? existingStorage.relationship : undefined;
  const signingIn = relationship === 'instance';
  const addingInstance = relationship === 'app';
  const selectionLookupPending = selectionLookupRequired && !existingStorageCurrent;
  const storageLookupPending = storageLookupRequired && !existingStorageCurrent;
  const storageLookupFailed =
    storageLookupRequired && existingStorageCurrent && existingStorage.error;
  const storageIDsLocked =
    storageLookupRequired &&
    existingStorageCurrent &&
    existingStorage.bindings.length > 0;
  const unavailableStorage = existingStorageCurrent ? existingStorage.unavailable : null;
  const storageSelectionLocked =
    selectionsLocked || storageLookupPending || storageLookupFailed;

  // A stable key, so an unrelated lookup refresh does not restart the check.
  const alreadySharedStorage = (existingStorageCurrent ? existingStorage.bindings : [])
    .filter(binding => binding.alreadyShared)
    .map(binding => `${binding.storageSystemID || review.systemId}:${binding.storageIdentity}`)
    .join(',');

  // Validate only the selected storage, including prefilled offers. An edited
  // selection or a refresh must complete its own check before fee review.
  const walletStorage = useMemo(() => {
    if (!storageLookupRequired) return [];
    // Storage this app already shares with the selected identity normally
    // holds funds for app writes. Only newly selected storage must be empty.
    const alreadyShared = new Set(alreadySharedStorage ? alreadySharedStorage.split(',') : []);
    return storageBindings.filter(({storageIdentity, storageSystemID = review.systemId}) => {
      const donated = giftIdentities.has(`${storageSystemID}:${storageIdentity}`);
      return storageIdentity && !donated && !alreadyShared.has(`${storageSystemID}:${storageIdentity}`);
    });
  }, [storageLookupRequired, storageBindings, review?.systemId, giftIdentities, alreadySharedStorage]);
  const balanceCheck = storageBalanceCheck?.storage === walletStorage &&
    storageBalanceCheck.context === context && storageBalanceCheck.refresh === refresh
    ? storageBalanceCheck : null;
  const balancePending = walletStorage.length > 0 && !balanceCheck;

  useEffect(() => {
    if (!walletStorage.length) return;
    let active = true;
    const finish = error => {
      if (active) setStorageBalanceCheck({storage: walletStorage, context, refresh, error});
    };
    Promise.all(walletStorage.map(({storageSystemID = review.systemId, storageIdentity}) =>
      assertStorageIdentityEmpty(storageSystemID, storageIdentity, context),
    )).then(
      () => finish(null),
      error => finish(error?.message || 'Unable to verify the storage balance.'),
    );
    return () => {
      active = false;
    };
  }, [walletStorage, context, refresh, review?.systemId]);

  useEffect(() => {
    if (
      !selectionLookupPending ||
      loading ||
      selectionContext.current !== context
    )
      return;
    let active = true;
    // A different account can have a different connection to the same app.
    // Do not carry its locked storage into the next account's initial defaults.
    if (existingStorage?.bindings.length) {
      setStorageBindings([]);
      storageEdits.current = {structure: false, fields: []};
    }

    const selection = {context, ...selectedIdentity, withStorage: storageLookupRequired, giftedUser, connected};

    loadAuthorizationIdentitySelection(selectedIdentity, review.appId, context, {
      appSystemID: review.appSystemId || review.systemId,
      withStorage: storageLookupRequired,
      giftedUser,
    })
      .then(async found => ({
        ...found,
        // Only an identity that already approved this app can hold an
        // approval to continue. Whether it covers this instance is verified.
        ...(connected && !giftedUser && !found.revoked
          ? await loadAuthorizationRelationship(jobId, selectedIdentity, context)
          : {}),
      }))
      .then(({bindings, unavailable, recoveryID, revoked, relationship: approved, problem}) => {
        assertAuthorizationContext(context);
        if (!active) return;
        setExistingStorage({...selection, bindings, unavailable, recoveryID, revoked, relationship: approved, problem});
        if (bindings.length) {
          storageEdits.current = {
            structure: true,
            fields: bindings.map(
              () => new Set(STORAGE_IDENTITY_FIELDS.map(([field]) => field)),
            ),
          };
          setStorageBindings(bindings);
          setPicker(null);
        }
      })
      .catch(failure => {
        if (!active || failure.code === 'SESSION_CHANGED') return;
        setExistingStorage({
          ...selection,
          bindings: [],
          error: true,
        });
        setError({
          message:
            failure.message ||
            // Redesign: approved words.
            'The wallet could not check this VerusID. Try again.',
        });
      });
    return () => {
      active = false;
    };
  }, [context, jobId, selectedIdentity, review?.appId, review?.appSystemId, selectionLookupPending, storageLookupRequired, giftedUser, connected, loading]);
  // Asking for the gift proposes the connection it sets up, as if none existed.
  const defaults = useMemo(
    () =>
      review &&
      getAuthorizationSelectionDefaults(
        review,
        gift,
        identities,
        giftChosen ? [] : connections || [],
        giftRequested,
      ),
    [review, gift, identities, connections, giftChosen, giftRequested],
  );

  useEffect(() => {
    // Wait for the connection lookup: an identity that already approved this
    // app is proposed before anything the request offers.
    if (!defaults || selectionsLocked || selectionContext.current !== context || connections == null)
      return;

    const selectedIsStorage = identities.some(
      identity =>
        identity.isStorage &&
        identity.identityID === selectedIdentity?.identityID &&
        identity.systemID === selectedIdentity?.systemID,
    );
    const user = userEdited.current
      ? selectedIdentity
      : defaults.user || (selectedIsStorage ? null : selectedIdentity);
    chooseIdentity(user);
    setStorageBindings(previous => {
      if (!requiresSharedStorage && (!optionalStorageOffered || !previous.length)) return previous;

      const defaultStorageID = unavailableStorage?.has(`${defaults.storageSystemID}:${defaults.storageID}`) ? null : defaults.storageID;
      const bindings =
        !previous.length &&
        defaultStorageID &&
        !storageEdits.current.structure
          ? [{storageIdentity: defaultStorageID, ...(defaults.storageSystemID !== review.systemId ? {storageSystemID: defaults.storageSystemID} : {})}]
          : previous;
      let changed = bindings !== previous;
      const next = bindings.map((binding, index) => {
        const updated = {...binding};
        const edited = storageEdits.current.fields[index];

        if (
          bindings.length === 1 &&
          !binding.storageIdentity &&
          !storageEdits.current.structure &&
          defaultStorageID
        ) {
          updated.storageIdentity = defaultStorageID;
          if (defaults.storageSystemID !== review.systemId) updated.storageSystemID = defaults.storageSystemID;
          changed = true;
        }

        if (binding.storageIdentity && !storageIDsLocked && unavailableStorage?.has(`${binding.storageSystemID || review.systemId}:${binding.storageIdentity}`)) {
          delete updated.storageIdentity;
          changed = true;
        }

        for (const [field, candidates] of [
          ['revocationIdentity', defaults.revocationIDs],
          ['recoveryIdentity', defaults.recoveryIDs],
        ]) {
          if (edited?.has(field)) continue;
          // Multiple explicit offers remain a choice. With no dedicated
          // offer, the known independent user controls both storage roles.
          const foreignAuthorities = identities.filter(item =>
            item.systemID === updated.storageSystemID && !item.isStorage && item.identityID !== updated.storageIdentity);
          const foreign = updated.storageSystemID && updated.storageSystemID !== review.systemId;
          const identityID = foreign
            ? (foreignAuthorities.length === 1 ? foreignAuthorities[0].identityID : undefined)
            : candidates.length === 1
              ? candidates[0]
              : candidates.length === 0
              ? user?.identityID
              : undefined;
          const value =
            identityID && identityID !== updated.storageIdentity
              ? identityID
              : undefined;
          if (binding[field] !== value) {
            updated[field] = value;
            changed = true;
          }
        }
        return updated;
      });
      return changed ? next : previous;
    });
  }, [
    context,
    defaults,
    unavailableStorage,
    storageIDsLocked,
    identities,
    connections,
    requiresSharedStorage,
    optionalStorageOffered,
    selectedIdentity,
    selectionsLocked,
    storageBindings,
  ]);
  const delegatorName =
    review?.appName && review.appName !== review.appId
      ? convertFqnToDisplayFormat(review.appName)
      : review?.appId;
  const delegateeName =
    review?.delegateName && review.delegateName !== review.delegateId
      ? convertFqnToDisplayFormat(review.delegateName)
      : review?.delegateId;
  const offers = review?.offers || [];
  const identityName = (identityID, systemID = review?.systemId) => {
    const linked = identities.find(
      item => item.identityID === identityID && item.systemID === systemID,
    );
    const gifted = giftIdentities.get(`${systemID}:${identityID}`);
    return (
      linked?.title ||
      offers.find(item => item.identityID === identityID && (item.systemID || review.systemId) === systemID)?.name ||
      (gifted?.fullyQualifiedName
        ? convertFqnToDisplayFormat(gifted.fullyQualifiedName)
        : identityID)
    );
  };
  // Errors name identities by address. Show the names this screen knows them by.
  const nameIdentities = text => {
    if (typeof text !== 'string') return text;
    const known = [
      ...identities,
      ...offers.map(offer => ({...offer, systemID: offer.systemID || review.systemId})),
      ...[...giftIdentities.keys()].map(key => {
        const [systemID, identityID] = key.split(':');
        return {identityID, systemID};
      }),
    ];
    return known.reduce((named, {identityID, systemID}) => {
      const name = identityID && identityName(identityID, systemID);
      if (!name || name === identityID) return named;
      // Match the whole address, never part of a longer word or address.
      const address = new RegExp(
        `(^|[^A-Za-z0-9])${identityID.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9])`,
        'g',
      );
      return named.replace(address, (match, before) => before + name);
    }, text);
  };
  const chosenName =
    selectedIdentity &&
    identityName(selectedIdentity.identityID, selectedIdentity.systemID);
  const recoveryID = existingStorageCurrent && existingStorage.recoveryID;

  const describeRecovery = () => {
    // Redesign: approved words; the same cases and facts.
    if (selectionLookupPending) return 'Checking who can recover this VerusID…';
    if (!recoveryID) return 'The wallet could not check who can recover this VerusID. Try again.';
    if (giftedUser) return 'After the gift is claimed, this VerusID recovers itself.';
    // Include the address even when a linked identity or signed offer supplies a name.
    const name = identityName(recoveryID, selectedIdentity.systemID);
    const authority = name === recoveryID ? recoveryID : `${name} (${recoveryID})`;
    if (existingStorage.revoked) return `This VerusID is revoked. ${authority} can recover it.`;
    if (recoveryID === selectedIdentity.identityID) return 'This VerusID recovers itself.';

    return `${authority} can replace the keys of this VerusID and spend its funds.`;
  };

  const pickerChoices = useMemo(() => {
    if (!picker) return [];
    const choosingStorage = picker.field === 'storageIdentity';
    const key = (systemID, identityID) => `${systemID}:${identityID}`;
    const roleSystemID = picker.field === 'user'
      ? review.systemId
      : storageBindings[picker.index]?.storageSystemID || review.systemId;
    const storageIDs = new Set([
      ...identities.filter(item => item.isStorage).map(item => key(item.systemID, item.identityID)),
      ...offers.filter(item => item.role === AppAuthorizationOfferRole.STORAGE)
        .map(item => key(item.systemID || review.systemId, item.identityID)),
      ...storageBindings.map(item => key(item.storageSystemID || review.systemId, item.storageIdentity)),
    ]);
    const userCanSelect = identityID => picker.field !== 'user' ||
      !storageBindings.some(binding => binding.storageIdentity === identityID);
    const choices = identities.filter(item =>
      choosingStorage
        ? item.identityID !== selectedIdentity?.identityID && !unavailableStorage?.has(key(item.systemID, item.identityID))
        : item.systemID === roleSystemID && userCanSelect(item.identityID) && !storageIDs.has(key(item.systemID, item.identityID)),
    ).map(item => {
      // Show which identities would continue a connection they already have.
      const connection = picker.field === 'user' && connectionOf(item);
      return connection
        ? {...item, description: connection.instance ? 'Already approved this install' : 'Already connected to this app'}
        : item;
    });
    // Choosing an offered user takes the gift up. Any other role can only be
    // filled from a gift that is being claimed, or from this wallet.
    const selectableOffers = picker.field === 'user'
      ? offers
      : getUsableAuthorizationOffers(review, identities, giftRequested);
    const roles =
      picker.field === 'user'
        ? [AppAuthorizationOfferRole.AUTHORITY]
        : picker.field === 'storageIdentity'
        ? [AppAuthorizationOfferRole.STORAGE]
        : picker.field === 'revocationIdentity'
        ? [
            AppAuthorizationOfferRole.AUTHORITY,
            AppAuthorizationOfferRole.REVOCATION,
          ]
        : [
            AppAuthorizationOfferRole.AUTHORITY,
            AppAuthorizationOfferRole.RECOVERY,
          ];

    for (const offer of selectableOffers) {
      const systemID = offer.systemID || review.systemId;
      const id = key(systemID, offer.identityID);
      if (
        !roles.includes(offer.role) || !userCanSelect(offer.identityID) ||
        (!choosingStorage && (roleSystemID !== systemID || storageIDs.has(id))) ||
        (choosingStorage && (offer.identityID === selectedIdentity?.identityID || unavailableStorage?.has(id))) ||
        choices.some(item => key(item.systemID, item.identityID) === id)
      )
        continue;
      choices.push({
        key: id,
        identityID: offer.identityID,
        systemID,
        title: offer.name || offer.identityID,
        description: systemID === review.systemId ? ROLE_NAMES[offer.role] : systemID,
      });
    }

    if (!choosingStorage) {
      for (const identity of (giftRequested || picker.field === 'user' ? gift?.identities : null) || []) {
        if (
          identity.systemId !== roleSystemID ||
          identity.unsupportedReason || !userCanSelect(identity.identityAddress) ||
          storageIDs.has(key(identity.systemId, identity.identityAddress)) ||
          choices.some(item => item.identityID === identity.identityAddress)
        )
          continue;
        choices.push({
          key: `${identity.systemId}:${identity.identityAddress}`,
          identityID: identity.identityAddress,
          systemID: identity.systemId,
          title: identity.fullyQualifiedName
            ? convertFqnToDisplayFormat(identity.fullyQualifiedName)
            : identity.identityAddress,
          description: 'Gifted VerusID',
        });
      }

      if (
        selectedIdentity &&
        selectedIdentity.systemID === roleSystemID &&
        !storageIDs.has(key(selectedIdentity.systemID, selectedIdentity.identityID)) &&
        !choices.some(item => item.identityID === selectedIdentity.identityID)
      )
        choices.push({
          ...selectedIdentity,
          key: `${selectedIdentity.systemID}:${selectedIdentity.identityID}`,
          title: identityName(selectedIdentity.identityID),
        });
    }

    return choices;
  }, [picker, identities, review, gift, giftRequested, connections, selectedIdentity, storageBindings, unavailableStorage]);
  const selectedPickerKey = pickerChoices.find(
    item =>
      item.identityID ===
        (picker?.field === 'user'
          ? selectedIdentity?.identityID
          : storageBindings[picker?.index]?.[picker?.field]) &&
      item.systemID === (picker?.field === 'user' ? selectedIdentity?.systemID : storageBindings[picker?.index]?.storageSystemID || review?.systemId),
  )?.key;

  // The one stage the screen is in: an operation in flight, the derived job
  // state, or the next step of a request still under review.
  const stage = !review
    ? 'loading'
    : feeReview
    ? 'fees'
    : loading && (activity === 'authorization' || activity === 'submitting')
    ? activity === 'submitting' ? 'submitting' : 'preparing'
    : status !== REVIEW
    ? status
    : needsShieldedSetup
    ? 'keys'
    : review.selectionsLocked
    ? 'resume'
    : giftRequested && (!gift || gift.requiresPassword)
    ? 'gift'
    : !selectedIdentity
    ? 'identity'
    : signingIn
    ? 'signin'
    // Whether an identity that already approved this app signs in or approves
    // a new instance is not known until its approval has been verified.
    : connected && selectionLookupPending
    ? 'checking'
    : 'choose';
  const open = OPEN_STAGES.has(stage);
  const choosingIdentity =
    stage === 'identity' || stage === 'choose' || stage === 'checking' || stage === 'signin';
  // Signing in sends no transaction, so it never claims a gift. Nothing is
  // said about the gift until it is known whether a connection exists.
  const giftUsed = giftRequested && stage !== 'signin';
  const giftIgnored = !!review?.hasGift && !lookingForConnections && !giftUsed;
  const manualResponse = review?.hasResponseDestination === false;
  const storageIncomplete =
    usingSharedStorage &&
    (storageLookupPending ||
      storageLookupFailed ||
      balancePending || !!balanceCheck?.error ||
      !storageBindings.length ||
      storageBindings.some(binding =>
        unavailableStorage?.has(`${binding.storageSystemID || review.systemId}:${binding.storageIdentity}`) ||
        STORAGE_IDENTITY_FIELDS.some(([field]) => !binding[field]),
      ));
  // The manual refresh polls at once and resets the poller's backoff.
  const refreshProgress = () =>
    perform(async context => {
      const failure = (
        await refreshAuthorizationJobs(context, {now: true})
      ).get(jobId);
      if (failure) throw failure;
    });

  const approve = () =>
    perform(
      context =>
        approveAuthorization(
          jobId,
          {
            selectedIdentity,
            ...(recoveryID ? {reviewedRecoveryID: recoveryID} : {}),
            delegateRevision: review?.delegateRevision,
            storageBindings: usingSharedStorage ? storageBindings : [],
            ...(giftIgnored ? {ignoreGift: true} : {}),
          },
          context,
        ),
      {
        activity: 'authorization',
        // The submitted job's new state is returned. Nothing else changed.
        after: result => setReview(previous => ({...previous, ...result})),
      },
    );
  // The selected identity already approved this app instance. Its reply needs
  // no transaction: the workflow verifies that approval again, then signs.
  const signIn = () =>
    perform(
      context =>
        signInAuthorization(jobId, {selectedIdentity}, context, response => {
          copyToClipboard(response.toBuffer().toString('hex'));
          setResponseCopied(true);
        }),
      {
        activity: 'signin',
        // Redesign: show the delivered sign-in at once. A failed read after
        // delivery must not offer Sign in again with another identity.
        after: result => {
          setReview(previous => ({...previous, ...result, signedIn: true, selectionsLocked: true}));
          chooseIdentity(selectedIdentity);
        },
      },
    );
  // Nothing of a response is saved. Each delivery, including a retry, signs
  // it again.
  const notifyApp = () =>
    perform(context =>
      deliverAuthorizationResponse(jobId, context, response => {
        copyToClipboard(response.toBuffer().toString('hex'));
        setResponseCopied(true);
      }),
    );
  const finish = () => {
    // Leaving never approves an outstanding quote. Subsequent service checks
    // also stop new signing, while already saved transactions remain resumable.
    mounted.current = false;
    respondToFees(false);
    const {authentication} = store.getState();
    const destination = authentication.signedIn
      ? 'SignedInStack'
      : authentication.accounts?.length
      ? 'SignedOutStack'
      : 'SignedOutNoKeyStack';

    // Cold-start sign-in can remove the previous root route, and verification
    // is replaced by this screen. Completion cannot depend on back history.
    // The verifier already cleared its ingress; leave any newer deeplink alone.
    navigation.dispatch(
      CommonActions.reset({index: 0, routes: [{name: destination}]}),
    );
  };

  const unlockGift = () =>
    perform(
      async context => {
        const inventory = await loadAuthorizationGift(jobId, {password}, context);
        assertAuthorizationContext(context);
        setGift(inventory);
        setPassword('');
      },
      {after: null},
    );
  // Either way the review starts again from its defaults: the gift proposes
  // the connection it sets up, and leaving it returns to the existing one.
  const restartSelection = optedIn => {
    chooseGift(optedIn);
    // A failed gift check belongs to the choice that is being left.
    setError(null);
    userEdited.current = false;
    storageEdits.current = {structure: false, fields: []};
    chooseIdentity(null);
    setStorageBindings([]);
    setExistingStorage(null);
    setPicker(null);
  };
  const includeGift = () => {
    restartSelection(true);
    if (!gift) unlockGift();
  };
  const leaveGift = () => restartSelection(false);
  const setUpKeys = () => {
    dispatch(setConfigSection('settings-profile'));
    // Redesign route to Profile settings: Home tabs > Settings > Profile.
    navigation.navigate('SignedInStack', {
      screen: 'Home',
      params: {
        screen: 'SettingsHome',
        params: {
          screen: 'ProfileSettings',
          params: {authorizationJobId: jobId},
        },
      },
    });
  };
  // Redesign: approved words.
  const notifyLabel = manualResponse ? 'Copy answer' : 'Notify app';

  const primaryActions = {
    loading: {label: 'Retry loading', onPress: refreshProgress},
    fees: {
      label: 'Approve connection',
      disabled: !enabled,
      onPress: () => respondToFees(true),
    },
    preparing: {label: 'Review fees', disabled: true},
    submitting: {label: 'Approve connection', disabled: true},
    [WAITING]: {label: 'Done for now', onPress: finish, exit: true},
    [CONFIRMED]: {label: notifyLabel, onPress: notifyApp},
    [DELIVERED]: {label: 'Done', onPress: finish},
    [CANCELLED]: {label: 'Done', onPress: finish},
    [EXPIRED]: {label: 'Done', onPress: finish},
    keys: {label: 'Set up keys', onPress: setUpKeys},
    // The saved selection only needs its next transaction built and reviewed.
    resume: {label: 'Review fees', onPress: approve},
    gift: {
      label: gift?.requiresPassword ? 'Unlock gift' : 'Review gift',
      disabled: gift?.requiresPassword && !password,
      onPress: unlockGift,
    },
    identity: {
      label: 'Choose identity',
      onPress: () => setPicker({field: 'user'}),
    },
    checking: {label: 'Checking approval', disabled: true},
    // Like approving a fee, this is where the user's consent takes effect.
    signin: {label: 'Sign in', disabled: !enabled, onPress: signIn},
    choose: {
      label: 'Review fees',
      disabled:
        storageIncomplete ||
        (selectionLookupRequired &&
          (!recoveryID || existingStorage.revoked === true)),
      onPress: approve,
    },
  };
  const primaryAction = primaryActions[stage];

  // A request stops only while no transaction is outstanding. A confirmed
  // approval stays on the identity; closing its request only drops the reply.
  const confirmed = status === CONFIRMED;
  const canCancel =
    !review || status === REVIEW || status === EXPIRED || confirmed;
  // Redesign: the native alert became a confirmation sheet with a visible
  // way out. Confirming runs his handler unchanged.
  // The sheet remembers the request and session it was opened for; a
  // confirmation that arrives after either changed does nothing.
  const [cancelSheet, setCancelSheet] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const cancelTarget = useRef(null);
  const cancel = () => {
    cancelTarget.current = {jobId, context: localContext};
    setCancelSheet(true);
  };
  const confirmCancel = () => {
    const target = cancelTarget.current;
    cancelTarget.current = null;
    if (!target || target.jobId !== jobId || target.context !== viewContext.current) return;
    cancelPending.current = localContext;
    respondToFees(false);
    if (!mounted.current) return;
    const stop = () =>
      perform(async () => {
        try {
          return await cancelAuthorization(jobId, localContext);
        } catch (failure) {
          // A cancel that failed leaves later fee reviews to the user.
          cancelPending.current = null;
          throw failure;
        }
      }, {
        activity: 'cancelling',
        context: localContext,
        // Cancellation returns the saved local review. A network
        // refresh or invalid request must not hide that it succeeded.
        after: result => {
          cancelPending.current = null;
          // The saved local review is built offline: no offers, the app name
          // is its raw i-address, and the install name or keys may be missing.
          // Keep the display data the card already had.
          setReview(previous => {
            const named = (name, id, earlier) =>
              name && name !== id ? name : earlier && earlier !== id ? earlier : name;
            return {
              ...result,
              offers: result.offers?.length ? result.offers : previous?.offers || [],
              appName: named(result.appName, result.appId, previous?.appName),
              delegateName: named(result.delegateName, result.delegateId, previous?.delegateName),
              ...(result.delegateAuthorities?.length || !previous?.delegateAuthorities?.length
                ? {}
                : {
                  delegateAuthorities: previous.delegateAuthorities,
                  delegateThreshold: previous.delegateThreshold,
                  delegateRevision: previous.delegateRevision,
                }),
              requestedUserID: result.requestedUserID ?? previous?.requestedUserID,
              appEncryption: result.appEncryption ?? previous?.appEncryption,
            };
          });
          chooseIdentity(result.selectedIdentity || selectedIdentity);
          setStorageBindings(result.storageBindings || []);
          setPassword('');
          setPicker(null);
        },
      });
    // A declined fee review ends its operation first.
    if (running.current) queued.current = stop;
    else stop();
  };
  const feeAmounts = Object.fromEntries(
    (feeReview?.fees || []).map(fee => [fee.currency, fee.atomic]),
  );
  const feeCurrencyNames = Object.fromEntries(
    (feeReview?.fees || []).map(fee => [fee.currency, fee.ticker]),
  );
  const giftAllocation = feeReview?.giftAllocation;
  const foreignStorageFee = feeReview && feeReview.systemID !== review?.systemId;
  const canLeave =
    status === CONFIRMED ||
    ((!review || status === REVIEW) &&
      (loading || stage === 'fees' || stage === 'resume'));
  // Redesign: everything below presents the state above.
  const theme = useOnboardingTheme();
  const [sheet, setSheet] = useState(null);
  const nextPicker = useRef(null);
  const backToStorage = useRef(false);
  const shownChoices = useRef([]);
  if (picker) shownChoices.current = pickerChoices;
  // His picker searched names and addresses; the search shows from 7 choices.
  const [pickerQuery, setPickerQuery] = useState('');
  const searchable = shownChoices.current.length >= APP_SEARCH_MIN_ITEMS;
  const query = searchable ? pickerQuery.trim().toLowerCase() : '';
  const visibleChoices = query
    ? shownChoices.current.filter(item =>
        [item.title, item.identityID, item.description]
          .some(value => String(value || '').toLowerCase().includes(query)))
    : shownChoices.current;
  const install = delegateeName || 'This install';
  const app = delegatorName || review?.appId || 'the app';
  const user = chosenName || selectedIdentity?.identityID || null;
  const busy = loading && !feeReview;
  const resultStage = RESULT_STAGES.has(stage);
  const errorText = nameIdentities(error?.message) || null;
  const balanceError = nameIdentities(balanceCheck?.error);
  // A sign-in is one step. An approval reviews, pays and confirms.
  const signedIn = stage === DELIVERED && review?.signedIn === true;
  const approvalProblem = addingInstance ? existingStorage.problem : null;
  // A new instance joins the storage its app already uses. With every role
  // settled there is nothing left to choose.
  const keepingStorage = addingInstance && storageIDsLocked && !storageIncomplete;

  // A sheet closes before the next one opens.
  const openStoragePicker = (field, index) => {
    nextPicker.current = {field, index};
    setSheet(null);
  };
  const closePicker = () => {
    backToStorage.current = picker?.field !== 'user';
    setPicker(null);
  };

  // Android Back: a fee review goes back to the review, as the arrow does.
  useEffect(() => {
    if (!focused) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (stage === 'fees') {
        respondToFees(false);
        return true;
      }
      return false;
    });
    return () => subscription.remove();
  }, [focused, stage]);

  const requestSections = review ? [
    {
      title: 'Connection',
      rows: [
        {label: 'App', value: review.appId, copy: true},
        review.appSystemId && review.appSystemId !== review.systemId
          ? {label: 'App network', value: networkName(review.appSystemId)}
          : null,
        {label: 'Install', value: review.delegateId, copy: true},
        {label: 'Network', value: networkName(review.systemId)},
        selectedIdentity ? {label: 'Your VerusID', value: selectedIdentity.identityID, copy: true} : null,
        selectedIdentity && !selectionLookupPending && (recoveryID || existingStorageCurrent)
          ? {label: 'Recovery', value: describeRecovery()}
          : null,
        {label: 'Answer by', value: new Date(review.expiryTime * 1000).toLocaleString()},
      ].filter(Boolean),
    },
    ...(review.delegateAuthorities?.length > 0 ? [{
      title: 'Signatures',
      rows: [
        {label: 'Needed', value: `${review.delegateThreshold} of ${review.delegateAuthorities.length}. The connection includes every key below.`},
        ...review.delegateAuthorities.map((authority, index) => ({
          label: `Key ${index + 1}`,
          value: authority,
          copy: true,
        })),
      ],
    }] : []),
    ...storageBindings.map((binding, index) => ({
      title: storageBindings.length > 1 ? `Shared storage ${index + 1}` : 'Shared storage',
      rows: [
        {label: 'Network', value: networkName(binding.storageSystemID || review.systemId)},
        ...STORAGE_IDENTITY_FIELDS.map(([field, label]) =>
          binding[field] ? {label, value: binding[field], copy: true} : null,
        ).filter(Boolean),
      ],
    })),
    ...(offers.length > 0 ? [{
      title: 'Offered by the app',
      rows: offers.map(offer => ({
        label: ROLE_NAMES[offer.role],
        value: `${offer.name || offer.identityID}${offer.systemID && offer.systemID !== review.systemId ? ` on ${networkTicker(offer.systemID)}` : ''}`,
      })),
    }] : []),
  ] : [];

  const requester = review ? {
    signatureVerified: true,
    signerFqn: delegateeName,
    signerIdentityID: review.delegateId,
    signerSystemID: review.systemId,
    signerSystemName: networkName(review.systemId),
  } : null;

  const responderPress = choosingIdentity && !loading && !selectionsLocked
    ? () => setPicker({field: 'user'})
    : undefined;

  // --- Footer actions per stage ---
  const continueDisabled = busy || !!primaryAction?.disabled;
  const renderReviewFooter = () => {
    const notices = [];
    if (!enabled) {
      notices.push(<ConnectNotice key="off" tone="neutral">{EXPERIMENTAL_DEEPLINK_DISABLED_MESSAGE}</ConnectNotice>);
    }
    if (errorText) {
      notices.push(<ConnectNotice key="error" tone="danger" accessibilityLiveRegion="polite">{errorText}</ConnectNotice>);
      if (stage !== 'loading' && !(stage === 'gift' && !gift)) {
        notices.push(
          <TextAction key="retry" disabled={loading} onPress={refreshProgress} style={styles.inlineAction}>
            Try again
          </TextAction>,
        );
      }
    } else if (balanceError && stage === 'choose') {
      notices.push(<ConnectNotice key="balance" tone="danger">{balanceError}</ConnectNotice>);
      notices.push(
        <TextAction key="retry" disabled={loading} onPress={refreshProgress} style={styles.inlineAction}>
          Try again
        </TextAction>,
      );
    } else if (stage === 'keys') {
      notices.push(<ConnectNotice key="keys" tone="neutral">This wallet has no Z recovery secret. Connecting needs one to encrypt the connection.</ConnectNotice>);
    } else if (stage === 'resume') {
      notices.push(<ConnectNotice key="resume" tone="neutral">The shared storage is ready. Check the fee for the connection.</ConnectNotice>);
    } else if (selectedIdentity && selectionLookupRequired && !selectionLookupPending &&
      (!recoveryID || existingStorage?.revoked === true)) {
      notices.push(<ConnectNotice key="recovery">{describeRecovery()}</ConnectNotice>);
    } else if (stage === 'checking') {
      notices.push(
        <ConnectNotice key="checking" tone="neutral" accessibilityLiveRegion="polite">
          <Text style={styles.bold}>{user}</Text> is connected to this app.
          Checking whether it approved this install…
        </ConnectNotice>,
      );
    } else if (stage === 'signin') {
      notices.push(
        <ConnectNotice key="signin" tone="neutral">
          <Text style={styles.bold}>{user}</Text> already approved this install.
          Signing in sends no transaction and has no fee.
        </ConnectNotice>,
      );
    } else if (stage === 'choose' || stage === 'identity') {
      notices.push(
        <ConnectNotice key="started">
          Only connect if you started this. Your app must show the name{' '}
          <Text style={styles.bold}>{install}</Text>.
        </ConnectNotice>,
      );
    }

    const labels = {
      loading: 'Try again',
      preparing: 'Continue',
      keys: 'Set up Z recovery secret',
      resume: 'Continue',
      gift: errorText && !gift ? 'Try again' : gift?.requiresPassword ? 'Unlock gift' : 'Review gift',
      identity: 'Choose a VerusID',
      checking: 'Continue',
      signin: 'Sign in',
      choose: 'Continue',
    };
    const showPrimary = stage !== 'loading' || !!errorText;
    return (
      <>
        {notices}
        {showPrimary && (
          <AppButton
            accessibilityLabel={busy && stage === 'preparing'
              ? 'Preparing connection transaction'
              : busy && activity === 'signin' ? 'Signing in' : undefined}
            disabled={continueDisabled}
            height={56}
            onPress={primaryAction.onPress}
            style={notices.length ? styles.afterNotice : undefined}
            themeMode={theme.mode}
            variant="primary">
            {labels[stage]}
          </AppButton>
        )}
        {canCancel && (
          <AppButton
            // Redesign: a cancel would queue behind a sign-in that sends the
            // answer, so it waits until the sign-in has finished.
            accessibilityLabel={activity === 'cancelling' ? 'Cancelling request' : 'Cancel'}
            disabled={activity === 'cancelling' || (busy && activity === 'signin')}
            height={56}
            loading={activity === 'cancelling'}
            onPress={cancel}
            style={showPrimary ? styles.secondaryAction : undefined}
            themeMode={theme.mode}
            variant="secondary">
            {activity === 'cancelling' ? 'Cancelling' : 'Cancel'}
          </AppButton>
        )}
        {canLeave && stage !== 'fees' && (
          <AppButton height={44} onPress={finish} themeMode={theme.mode} variant="text">
            Done for now
          </AppButton>
        )}
      </>
    );
  };

  // --- The fee review: one or two payments, wallet funds or the gift ---
  const renderFees = () => {
    const fees = feeReview?.fees || [];
    const paidFromGift = feeReview?.paidFromGift || !!giftAllocation;
    const giftTotal = giftAllocation && gift?.currencies?.find(
      currency => currency.currencyId === giftAllocation.currency,
    );
    const ticker = giftAllocation
      ? feeCurrencyNames[giftAllocation.currency] || networkTicker(giftAllocation.currency)
      : null;
    const reserveName = giftAllocation
      ? identityName(giftAllocation.reserve.identityID, feeReview.systemID)
      : null;
    const updatedName = feeReview?.identityID
      ? identityName(feeReview.identityID, feeReview.systemID)
      : null;
    const rows = [];
    // The plan has one foreign storage payment per other network, then the
    // connection. Count them only when that total is known.
    const foreignSystems = new Set(storageBindings
      .map(binding => binding.storageSystemID)
      .filter(systemID => systemID && systemID !== review.systemId));
    if (foreignStorageFee) {
      if (foreignSystems.size === 1) rows.push(<FactRow key="payment" label="Payment" value="1 of 2" />);
      rows.push(<FactRow key="for" label="For" value={`Shared storage on ${networkTicker(feeReview.systemID)}`} />);
    }
    if (giftTotal) {
      rows.push(<FactRow key="gift" label="Gift from the app" value={`${giftTotal.amount} ${giftTotal.name}`} />);
    }
    // Name the storage VerusIDs this payment binds, on the network it pays on.
    // A gift "Shared storage" row below already names its own storage.
    const giftStorageIDs = new Set((giftAllocation?.storage || []).map(allocation => allocation.identityID));
    const boundStorage = [...new Set(storageBindings
      .filter(binding => binding.storageIdentity &&
        (binding.storageSystemID || review.systemId) === feeReview.systemID &&
        !giftStorageIDs.has(binding.storageIdentity))
      .map(binding => identityName(binding.storageIdentity, binding.storageSystemID || review.systemId)))];
    if (boundStorage.length) {
      rows.push(<FactRow key="storage" label="Shared storage" value={boundStorage.join(', ')} />);
    }
    if (fees.length) {
      fees.forEach(fee => rows.push(
        <FactRow key={`fee:${fee.currency}`} label="Network fee" value={`${fee.coins} ${fee.ticker}`} />,
      ));
    } else {
      rows.push(<FactRow key="fee" label="Network fee" value="None" />);
    }
    if (giftAllocation) {
      // Amount by role, then the VerusID it goes to as the value, as the legacy
      // review did. A long name in the label ("To x.AUD.VRSCTEST@") wrapped to
      // three lines next to the amount.
      giftAllocation.storage.forEach(allocation => rows.push(
        <FactRow
          key={`storage:${allocation.identityID}`}
          label="App storage"
          value={`${allocation.coins} ${ticker}`}
        />,
        <FactRow
          key={`storage-to:${allocation.identityID}`}
          label="Shared storage"
          value={identityName(allocation.identityID, feeReview.systemID)}
        />,
      ));
      rows.push(
        <FactRow key="reserve" label="Your reserve" value={`${giftAllocation.reserve.coins} ${ticker}`} />,
        <FactRow key="reserve-to" label="Your identity" value={reserveName} />,
      );
    } else {
      rows.push(<FactRow key="paid" label="Paid from" value={paidFromGift ? 'The gift' : 'Wallet funds'} />);
    }
    if (updatedName && (foreignStorageFee || feeReview.identityID !== selectedIdentity?.identityID)) {
      rows.push(<FactRow key="updates" label="Updates" value={updatedName} />);
    }
    return (
      <View style={styles.factList}>
        {rows.map((row, index) => index === 0 ? React.cloneElement(row, {first: true}) : row)}
        {foreignStorageFee ? (
          <Text style={[theme.typography.bodyMd, styles.caption, {color: theme.colors.textSecondary}]}>
            {foreignSystems.size === 1
              ? `After one block, you approve the connection on ${networkName(review.systemId)}. That is payment 2.`
              : 'After one block, the wallet shows the next payment.'}
          </Text>
        ) : giftAllocation ? (
          <Text style={[theme.typography.bodyMd, styles.caption, {color: theme.colors.textSecondary}]}>
            The gift pays the network fee. Only you control the part for {reserveName}. It pays the fee when you disconnect.
            {giftAllocation.storage.length > 0 ? ' The shared storage part pays for app writes.' : ''}
          </Text>
        ) : null}
      </View>
    );
  };

  const feeSkeleton = (
    <SkeletonLoader accessibilityLabel="Preparing connection transaction" style={styles.factList}>
      <SkeletonBlock height={46} style={styles.skeletonRow} />
      <SkeletonBlock height={46} style={styles.skeletonRow} />
    </SkeletonLoader>
  );

  // --- Review content (stages identity, choose, gift, keys, resume, preparing) ---
  const storageLine = storageBindings
    .map(binding => binding.storageIdentity
      ? identityName(binding.storageIdentity, binding.storageSystemID)
      : null)
    .filter(Boolean)
    .join('\n');
  const renderReviewRows = () => (
    <>
      {addingInstance && stage === 'choose' && (
        <ConnectRow
          title="New install of a connected app"
          line={`${user} is connected to ${app}, but not to this install.${
            storageIDsLocked
              ? ' Connecting lets this install sign with the shared storage of that connection, including the data already in it.'
              : ' Connecting adds this install to that connection.'}${
            review.appEncryption
              ? ' It also gets this app’s encryption keys for your VerusID, which can read data your other installs saved.'
              : ''}${
            approvalProblem
              ? ` An earlier approval of this install could not be checked, so it needs a new one: ${nameIdentities(approvalProblem)}`
              : ''}`}
        />
      )}
      {stage === 'choose' && optionalStorageOffered && !usingSharedStorage && (
        <ConnectRow
          title="Add shared storage"
          line="Optional. The app keeps your data in a VerusID that you control."
          disabled={loading}
          onPress={() => {
            storageEdits.current = {structure: false, fields: []};
            setStorageBindings([{}]);
            setSheet('storage');
          }}
        />
      )}
      {(stage === 'choose' || stage === 'resume' || stage === 'preparing') && selectedIdentity && usingSharedStorage && (
        <ConnectRow
          title="Shared storage"
          line={storageLookupPending
            ? 'Checking this VerusID’s app storage…'
            : keepingStorage
            ? 'Kept from your existing connection.'
            : 'The app can save data here and spend funds sent to it.'}
          identifier={storageLine || null}
          onPress={stage === 'choose' ? () => setSheet('storage') : undefined}
        />
      )}
      {review.appEncryption && (open || stage === 'preparing') && (
        <ConnectRow
          title="Encrypted channel"
          line={`The app gets an address and viewing keys. It can encrypt and read its data.${
            review.appEncryption.returnESK
              ? ' It also gets the spending key. It can spend funds sent to the channel address.'
              : ''}`}
          onPress={() => setSheet('channel')}
        />
      )}
      {selectedIdentity && recoveryID && !giftedUser && recoveryID !== selectedIdentity.identityID &&
        existingStorage?.revoked !== true && (choosingIdentity || stage === 'preparing') && (
        <ConnectRow title="Recovery" line={describeRecovery()} />
      )}
      {giftIgnored && open && stage !== 'keys' && (
        <View style={[styles.block, {borderTopColor: theme.colors.border}]}>
          <Text style={[theme.typography.titleRow, {color: theme.colors.textPrimary}]}>
            Gift from the app
          </Text>
          <Text style={[theme.typography.bodyMd, styles.blockLine, {color: theme.colors.textSecondary}]}>
            You already have a connection to this app, so the gift stays unclaimed.
          </Text>
          {!selectionsLocked && !giftChosen && (
            <TextAction disabled={loading} onPress={includeGift} style={styles.inlineAction}>
              Use the gift instead
            </TextAction>
          )}
        </View>
      )}
      {giftUsed && open && stage !== 'keys' && (
        <View style={[styles.block, {borderTopColor: theme.colors.border}]}>
          <Text style={[theme.typography.titleRow, {color: theme.colors.textPrimary}]}>
            Gift from the app
          </Text>
          <Text style={[theme.typography.bodyMd, styles.blockLine, {color: theme.colors.textSecondary}]}>
            The gift can pay for this connection.
          </Text>
          {/* Redesign: also after an identity choice took the gift up, so a
              password prompt never hides the way back to the connection. */}
          {!selectionsLocked && connections?.length > 0 && (
            <TextAction disabled={loading} onPress={leaveGift} style={styles.inlineAction}>
              Continue without the gift
            </TextAction>
          )}
          {!gift && !errorText && (
            <SkeletonLoader accessibilityLabel="Loading the gift" style={styles.blockLine}>
              <SkeletonBlock height={20} width="60%" />
            </SkeletonLoader>
          )}
          {gift?.requiresPassword && (
            <AppTextInput
              containerStyle={styles.blockLine}
              editable={!loading}
              label="Gift password"
              onChangeText={setPassword}
              onSubmitEditing={() => password && !loading && unlockGift()}
              returnKeyType="done"
              secureTextEntry
              textContentType="password"
              value={password}
            />
          )}
          {gift && !gift.requiresPassword && (
            <>
              {gift.currencies?.map(currency => (
                <Text
                  key={`${currency.systemId}:${currency.currencyId}`}
                  style={[theme.typography.bodyMd, styles.blockLine, {color: theme.colors.textPrimary}]}>
                  {currency.amount} {currency.name}
                </Text>
              ))}
              {gift.identities?.map(identity => (
                <Text
                  key={`${identity.systemId}:${identity.identityAddress}`}
                  style={[theme.typography.bodyMd, styles.blockLine, {color: theme.colors.textPrimary}]}>
                  {identity.fullyQualifiedName
                    ? convertFqnToDisplayFormat(identity.fullyQualifiedName)
                    : identity.identityAddress}
                </Text>
              ))}
              {!gift.identities?.length && !gift.currencies?.length && (
                <Text style={[theme.typography.bodyMd, styles.blockLine, {color: theme.colors.textSecondary}]}>
                  No assets remain to claim. Continue to check the gift.
                </Text>
              )}
              {gift.identities?.length > 0 && (
                <Text style={[theme.typography.bodySm, styles.blockLine, {color: theme.colors.textSecondary}]}>
                  A gifted VerusID is yours after its keys move to you and confirm.
                </Text>
              )}
            </>
          )}
        </View>
      )}
      {selectionsLocked && selectedIdentity && !resultStage && (
        <TextAction
          disabled={loading}
          onPress={() => navigation.navigate('LinkedAppInstances')}
          style={styles.inlineAction}>
          Connected apps
        </TextAction>
      )}
    </>
  );

  // --- Result sheets ---
  const twoPayments = storageBindings.some(binding =>
    binding.storageSystemID && binding.storageSystemID !== review?.systemId);
  const resultSheet = (() => {
    if (!resultStage) return null;
    // A cancel can take many seconds: show the wait, with no action to press.
    if (activity === 'cancelling' && loading) {
      return {
        mark: 'busy',
        busyLabel: 'Cancelling request',
        title: 'Cancelling request',
        actions: (
          <StatusSheetButton
            // Own key: Android keeps this label on a reused button (Done).
            key="cancelling"
            accessibilityLabel="Cancelling request"
            disabled
            loading>
            Cancelling
          </StatusSheetButton>
        ),
      };
    }
    const delivered = stage === DELIVERED;
    if (stage === WAITING) {
      return {
        mark: 'busy',
        busyLabel: 'Checking confirmation',
        // With storage on another network the payment sent can be the
        // storage payment; the connection then needs its own approval.
        ...(twoPayments
          ? {
              title: 'Payment sent',
              message: 'It confirms after one block, in about 1 minute. Home tells you when the next step is ready.',
            }
          : {
              title: 'Connection sent',
              message: 'It starts after one block, in about 1 minute. Home tells you when it is ready.',
            }),
        actions: (
          <>
            <StatusSheetButton onPress={finish}>Go to Home</StatusSheetButton>
            <StatusSheetLink disabled={loading} onPress={refreshProgress}>
              Check progress
            </StatusSheetLink>
          </>
        ),
      };
    }
    if (stage === CONFIRMED) {
      return {
        mark: 'success',
        title: 'Connected',
        message: manualResponse
          ? 'This request has no answer address. Copy the answer and give it to the app.'
          : 'Send the answer to the app.',
        actions: (
          <>
            <StatusSheetButton
              accessibilityLabel={loading ? 'Checking confirmation' : notifyLabel}
              disabled={loading}
              onPress={notifyApp}>
              {notifyLabel}
            </StatusSheetButton>
            <StatusSheetButton secondary onPress={finish}>Later</StatusSheetButton>
            <StatusSheetLink disabled={activity === 'cancelling'} onPress={cancel}>
              Close request
            </StatusSheetLink>
          </>
        ),
      };
    }
    if (delivered) {
      return {
        mark: 'success',
        title: manualResponse ? 'Answer copied' : signedIn ? 'Signed in' : 'The app has the answer',
        message: manualResponse
          ? (responseCopied
            ? 'Give the answer to the app to finish.'
            : 'The answer was copied. Give it to the app to finish, or copy it again.')
          : signedIn
          ? 'The app has the answer. No transaction was sent.'
          : `You can disconnect ${install} in Services, under Connected apps.`,
        actions: (
          <>
            <StatusSheetButton disabled={busy} onPress={finish}>Done</StatusSheetButton>
            <StatusSheetLink disabled={loading || !enabled} onPress={notifyApp}>
              {manualResponse ? 'Copy answer again' : 'Notify app again'}
            </StatusSheetLink>
          </>
        ),
      };
    }
    if (stage === CANCELLED) {
      return {
        mark: 'neutral',
        title: 'Request cancelled',
        message: 'No answer was sent to the app.',
        actions: <StatusSheetButton disabled={busy} onPress={finish}>Done</StatusSheetButton>,
      };
    }
    return {
      mark: 'neutral',
      title: 'Request expired',
      message: 'Ask the app for a new request.',
      actions: (
        <>
          <StatusSheetButton disabled={busy} onPress={finish}>Done</StatusSheetButton>
          <StatusSheetButton secondary disabled={activity === 'cancelling'} onPress={cancel}>
            Cancel request
          </StatusSheetButton>
        </>
      ),
    };
  })();

  // The close confirmation replaces the result sheet's content, so only one
  // sheet is ever open.
  const confirmingInSheet = cancelSheet && resultStage;
  const cancelCopy = confirmed
    ? {
        title: 'Close this request?',
        message: `The app does not get the answer. ${install} stays connected until you disconnect it.`,
        confirm: 'Close request',
      }
    : {
        title: 'Cancel this request?',
        message: 'The wallet stops this request now. Nothing is sent to the app.',
        confirm: 'Cancel request',
      };

  const storageSheetVisible = sheet === 'storage' && stage === 'choose' && usingSharedStorage;
  // Only a sheet that is really shown holds back the result sheet.
  const anySheetOpen = storageSheetVisible || picker != null ||
    (sheet === 'how' && !!review) || (sheet === 'channel' && !!review?.appEncryption);
  const feeStage = stage === 'fees' || stage === 'submitting' ||
    (stage === 'preparing' && !feeReview);
  const compactCard = feeStage || resultStage;
  // A result sheet can arrive without a user action while preparing, sending
  // or waiting, so the requester details stay closed then; a details sheet
  // that is still closing holds the result sheet back until it is gone.
  const detailsLocked = stage === 'preparing' || stage === 'submitting' || stage === WAITING ||
    (loading && activity === 'signin');

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={[styles.screen, {backgroundColor: theme.colors.background}]}>
      <KeyboardAvoidingForm style={styles.screen}>
        {compactCard ? (
          <View style={styles.backBand}>
            {stage === 'fees' && (
              <OnboardingBackButton onPress={() => respondToFees(false)} />
            )}
          </View>
        ) : (
          // Opened from Home or Connected apps, the arrow goes back without
          // answering. A request opened by its link has no screen below it.
          <View style={styles.backBand}>
            {navigation.canGoBack?.() && !busy && (
              <OnboardingBackButton onPress={() => navigation.goBack()} />
            )}
          </View>
        )}
        <DeepLinkScroll>
          {!review ? (
            <SkeletonLoader accessibilityLabel="Loading request">
              <SkeletonBlock height={240} radius={18} />
            </SkeletonLoader>
          ) : compactCard ? (
            <RequestCardCompact
              action="wants to connect as"
              actionName={String(app || '')}
              actionSuffix="to"
              requester={requester}
              responderName={user || 'No VerusID chosen'}
              sections={requestSections}
              closeDetails={resultStage}
              requesterPressable={!detailsLocked}
              onDetailsOpenChange={setDetailsOpen}
              style={styles.cardGroup}
            />
          ) : (
            <>
              <RequestCard
                action="wants to connect as"
                actionName={String(app || '')}
                requester={requester}
                sections={requestSections}
                closeDetails={resultStage}
                requesterPressable={!detailsLocked}
                onDetailsOpenChange={setDetailsOpen}
                showResponder
                responderWord="to"
                responderName={user}
                onPressResponder={responderPress}
                caption="Stays connected until you disconnect it."
                style={styles.cardGroupTight}
              />
              <TextAction onPress={() => setSheet('how')} style={styles.howAction}>
                How connecting works
              </TextAction>
              {renderReviewRows()}
            </>
          )}
          {stage === 'fees' && renderFees()}
          {(stage === 'submitting' || (stage === 'preparing' && !feeReview)) && feeSkeleton}
        </DeepLinkScroll>
        <SafeBottomActionStack gap={0} horizontalSpacing={24} style={styles.footer}>
          {feeStage ? (
            <>
              {!enabled && (
                <View style={styles.noticeGap}>
                  <ConnectNotice tone="neutral">{EXPERIMENTAL_DEEPLINK_DISABLED_MESSAGE}</ConnectNotice>
                </View>
              )}
              {!!errorText && stage !== 'fees' && (
                <View style={styles.noticeGap}>
                  <ConnectNotice tone="danger">{errorText}</ConnectNotice>
                </View>
              )}
              <SlideToConfirm
                disabled={stage !== 'fees' || !enabled}
                label={foreignStorageFee ? 'Slide to pay' : 'Slide to connect'}
                loading={stage !== 'fees'}
                loadingText={stage === 'submitting' ? 'Sending' : 'Preparing fee'}
                onPress={() => respondToFees(true)}
              />
              {stage !== 'fees' && canCancel && (
                <AppButton
                  accessibilityLabel={activity === 'cancelling' ? 'Cancelling request' : 'Cancel'}
                  disabled={activity === 'cancelling'}
                  height={56}
                  loading={activity === 'cancelling'}
                  onPress={cancel}
                  style={styles.secondaryAction}
                  themeMode={theme.mode}
                  variant="secondary">
                  {activity === 'cancelling' ? 'Cancelling' : 'Cancel'}
                </AppButton>
              )}
              {stage !== 'fees' && canLeave && (
                <AppButton height={44} onPress={finish} themeMode={theme.mode} variant="text">
                  Done for now
                </AppButton>
              )}
            </>
          ) : resultStage ? null : (
            renderReviewFooter()
          )}
        </SafeBottomActionStack>
      </KeyboardAvoidingForm>

      {review && (
        <HowConnectingSheet
          visible={sheet === 'how'}
          onClose={() => setSheet(null)}
          install={install}
          app={app}
          user={user}
          withStorage={usingSharedStorage}
          signIn={stage === 'signin'}
        />
      )}

      <InfoSheet
        visible={sheet === 'channel' && !!review?.appEncryption}
        onClose={() => setSheet(null)}
        title="Encrypted channel">
        <InfoSheetTopic title="What the app gets">
          {`The channel address and viewing keys. The app can encrypt and read data for storage or sharing.${
            review?.appEncryption?.returnESK
              ? ' It also gets the spending key. It can spend funds sent to the channel address.'
              : ''}`}
        </InfoSheetTopic>
        <InfoSheetTopic title="What stays in the wallet">
          {stage === 'signin'
            ? 'Your wallet seed. The wallet sends the channel keys when you sign in.'
            : 'Your wallet seed. The wallet sends the channel keys only after the connection confirms.'}
        </InfoSheetTopic>
      </InfoSheet>

      <ConnectFormSheet
        visible={storageSheetVisible}
        onClose={() => setSheet(null)}
        onClosed={() => {
          const next = nextPicker.current;
          nextPicker.current = null;
          if (next) setPicker(next);
        }}
        title="Shared storage"
        message="The app can sign with this VerusID. It can spend funds that are sent to it."
        footer={optionalStorageOffered ? (
          <View style={styles.sheetLink}>
            <TextAction
              disabled={loading}
              onPress={() => {
                storageEdits.current = {structure: true, fields: []};
                setStorageBindings([]);
                setExistingStorage(null);
                setPicker(null);
                if (storageLookupFailed) setError(null);
                setSheet(null);
              }}>
              Connect without storage
            </TextAction>
          </View>
        ) : null}>
        {storageBindings.some(binding => binding.storageSystemID && binding.storageSystemID !== review?.systemId) && (
          <Text style={[theme.typography.bodySm, styles.sheetNote, {color: theme.colors.textSecondary}]}>
            Storage on another network needs its own payment. It can start there before the connection.
          </Text>
        )}
        {storageLookupPending && (
          <Text style={[theme.typography.bodySm, styles.sheetNote, {color: theme.colors.textSecondary}]}>
            Checking this VerusID’s app storage…
          </Text>
        )}
        {unavailableStorage?.size > 0 && (
          <Text style={[theme.typography.bodySm, styles.sheetNote, {color: theme.colors.textSecondary}]}>
            Storage used by another or unknown app is not available. Take it back in Connected apps to use it here.
          </Text>
        )}
        {storageIDsLocked && (
          <Text style={[theme.typography.bodySm, styles.sheetNote, {color: theme.colors.textSecondary}]}>
            This install uses the same shared storage as your other connection.
          </Text>
        )}
        {storageBindings.map((binding, index) => (
          <View key={index} style={styles.storageGroup}>
            {storageBindings.length > 1 && (
              <Text accessibilityRole="header" style={[theme.typography.labelMd, styles.storageTitle, {color: theme.colors.textPrimary}]}>
                Storage {index + 1}
              </Text>
            )}
            {binding.storageSystemID && binding.storageSystemID !== review?.systemId && (
              <RoleRow label="Network" value={networkName(binding.storageSystemID)} />
            )}
            {STORAGE_IDENTITY_FIELDS.map(([field, label]) => {
              const disabled =
                loading ||
                storageSelectionLocked ||
                (storageIDsLocked && field === 'storageIdentity');
              const value = identityName(binding[field], binding.storageSystemID);
              return (
                <RoleRow
                  key={field}
                  label={label}
                  value={value || 'Choose a VerusID'}
                  disabled={disabled}
                  onPress={() => openStoragePicker(field, index)}
                />
              );
            })}
            {!storageSelectionLocked && !storageIDsLocked && storageBindings.length > 1 && (
              <TextAction
                accessibilityLabel={`Remove storage ${index + 1}`}
                disabled={loading}
                onPress={() => {
                  storageEdits.current.structure = true;
                  storageEdits.current.fields.splice(index, 1);
                  setStorageBindings(current =>
                    current.filter((_, itemIndex) => itemIndex !== index),
                  );
                }}>
                Remove
              </TextAction>
            )}
          </View>
        ))}
        {!storageSelectionLocked && !storageIDsLocked && (
          <TextAction
            disabled={loading}
            onPress={() => {
              storageEdits.current.structure = true;
              storageEdits.current.fields[storageBindings.length] = new Set();
              setStorageBindings(current => [...current, {}]);
            }}
            style={styles.inlineAction}>
            Add storage
          </TextAction>
        )}
        <Text style={[theme.typography.bodySm, styles.sheetNote, {color: theme.colors.textSecondary}]}>
          {storageIncomplete && !storageLookupPending && !storageLookupFailed
            ? balanceError || (balancePending
              ? 'Checking the storage balance…'
              : 'Choose a VerusID for each storage role to continue.')
            : 'A storage VerusID from your wallet must be empty.'}
        </Text>
      </ConnectFormSheet>

      <SelectionSheet
        avoidKeyboard={searchable}
        visible={picker != null}
        onClose={closePicker}
        header={searchable ? (
          <AppSearchField
            accessibilityLabel="Search VerusIDs"
            onChangeText={setPickerQuery}
            placeholder="Search VerusIDs"
            resultCount={visibleChoices.length}
            value={pickerQuery}
          />
        ) : null}
        onClosed={() => {
          setPickerQuery('');
          if (backToStorage.current) {
            backToStorage.current = false;
            setSheet('storage');
          }
        }}
        title={picker?.field === 'user' || !picker ? 'Choose a VerusID' : STORAGE_IDENTITY_FIELDS.find(([field]) => field === picker.field)?.[1]}>
        {visibleChoices.length === 0 ? (
          <Text style={[theme.typography.bodyMd, styles.sheetNote, {color: theme.colors.textSecondary}]}>
            {query ? 'No matching VerusIDs' : 'No VerusID in this wallet can take this role.'}
          </Text>
        ) : visibleChoices.map(item => (
          <SelectionRow
            key={item.key}
            title={item.title}
            subtitle={item.description}
            selected={item.key === selectedPickerKey}
            onPress={() => {
              if (!picker) return;
              if (picker.field === 'user') {
                userEdited.current = true;
                const identity = {
                  identityID: item.identityID,
                  systemID: item.systemID,
                };
                chooseIdentity(identity);
                // An identity with no connection to continue takes the gift up.
                if (
                  !gift &&
                  usesAuthorizationGift(review.hasGift, giftChosen, connections, identity)
                ) {
                  unlockGift();
                }
              } else {
                if (
                  storageLookupPending ||
                  storageLookupFailed ||
                  (storageIDsLocked && picker.field === 'storageIdentity')
                )
                  return;
                if (!storageEdits.current.fields[picker.index]) {
                  storageEdits.current.fields[picker.index] = new Set();
                }
                storageEdits.current.fields[picker.index].add(picker.field);
                setStorageBindings(current =>
                  current.map((binding, index) => {
                    if (index !== picker.index) return binding;
                    if (picker.field === 'storageIdentity' && item.systemID !== (binding.storageSystemID || review.systemId)) {
                      storageEdits.current.fields[index] = new Set(['storageIdentity']);
                      return {
                        storageIdentity: item.identityID,
                        ...(item.systemID !== review.systemId ? {storageSystemID: item.systemID} : {}),
                      };
                    }
                    return {...binding, [picker.field]: item.identityID};
                  }),
                );
              }
              closePicker();
            }}
          />
        ))}
      </SelectionSheet>

      <ConnectStatusSheet
        visible={!!resultSheet && focused && !anySheetOpen && !detailsOpen}
        mark={confirmingInSheet ? null : resultSheet?.mark}
        busyLabel={resultSheet?.busyLabel}
        title={confirmingInSheet ? cancelCopy.title : resultSheet?.title}
        message={confirmingInSheet ? cancelCopy.message : resultSheet?.message}
        error={confirmingInSheet ? null : errorText}
        onRequestBack={confirmingInSheet ? () => setCancelSheet(false) : undefined}>
        {confirmingInSheet ? (
          <>
            <StatusSheetButton
              onPress={() => {
                setCancelSheet(false);
                confirmCancel();
              }}>
              {cancelCopy.confirm}
            </StatusSheetButton>
            <StatusSheetButton secondary onPress={() => setCancelSheet(false)}>
              Not now
            </StatusSheetButton>
          </>
        ) : resultSheet?.actions}
      </ConnectStatusSheet>

      <AcknowledgeSheet
        visible={cancelSheet && !resultStage}
        title={cancelCopy.title}
        message={cancelCopy.message}
        confirmLabel={cancelCopy.confirm}
        dismissLabel="Not now"
        onClose={() => setCancelSheet(false)}
        onAcknowledged={confirmCancel}
      />
    </SafeAreaView>
  );
}

// The review scrolls under the fixed footer, as the other request reviews do.
const DeepLinkScroll = ({children}) => (
  <DeepLinkReviewScrollView showScrollCue keyboardShouldPersistTaps="handled">
    {children}
  </DeepLinkReviewScrollView>
);

export default function AppConnectRequest(props) {
  return (
    <OnboardingThemeProvider>
      <AppConnectRequestContent {...props} />
    </OnboardingThemeProvider>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1},
  backBand: {height: 48, justifyContent: 'center', paddingHorizontal: 16},
  cardGroup: {marginBottom: 0},
  cardGroupTight: {marginBottom: 4},
  howAction: {alignSelf: 'flex-start', marginBottom: 12},
  inlineAction: {alignSelf: 'flex-start', marginTop: 8},
  bold: {fontWeight: '600'},
  block: {paddingVertical: 16, borderTopWidth: StyleSheet.hairlineWidth},
  blockLine: {marginTop: 8},
  factList: {marginBottom: 8},
  caption: {marginTop: 16},
  skeletonRow: {marginTop: 12},
  footer: {paddingTop: 8},
  afterNotice: {marginTop: 12},
  secondaryAction: {marginTop: 10},
  noticeGap: {marginBottom: 12},
  sheetLink: {alignItems: 'center', marginTop: 6},
  sheetNote: {marginTop: 12},
  storageGroup: {marginTop: 16},
  storageTitle: {marginBottom: 4},
});
