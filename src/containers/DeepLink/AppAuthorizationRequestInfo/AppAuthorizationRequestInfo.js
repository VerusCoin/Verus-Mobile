import React, {useEffect, useMemo, useRef, useState} from 'react';
import {CommonActions, useIsFocused} from '@react-navigation/native';
import {Alert, AppState, StyleSheet, View} from 'react-native';
import {
  ActivityIndicator,
  List,
  Portal,
  Text,
  TextInput,
} from 'react-native-paper';
import {useDispatch, useSelector} from 'react-redux';
import {AppAuthorizationOfferRole} from 'verus-typescript-primitives';
import Button from '../../../components/Button';
import RequestSigner from '../../../components/RequestSigner';
import ListSelectionModal from '../../../components/ListSelectionModal/ListSelectionModal';
import Colors from '../../../globals/colors';
import {
  RegistrationPage as AuthorizationPage,
  Disclosure,
  DetailRow,
  AmountRows,
  registrationStyles,
} from '../../Services/ServiceComponents/VerusIdService/IdentityRegistration/RegistrationComponents';
import store from '../../../store';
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
  loadAuthorizationReview,
} from '../../../utils/appAuthorization/workflow';
import {loadAuthorizationGift} from '../../../utils/appAuthorization/gift';
import {getAuthorizationSelectionDefaults} from '../../../utils/appAuthorization/reviewSelections';
import {assertStorageIdentityEmpty, loadAuthorizationIdentitySelection} from '../../../utils/appAuthorization/plan';

const ROLE_NAMES = {
  [AppAuthorizationOfferRole.STORAGE]: 'Shared storage',
  [AppAuthorizationOfferRole.AUTHORITY]: 'Independent authority',
  [AppAuthorizationOfferRole.REVOCATION]: 'Revocation authority',
  [AppAuthorizationOfferRole.RECOVERY]: 'Recovery authority',
};

const MINIMUM_TOUCH_TARGET_SIZE = 44;
const AUTHORIZATION_STEP_COUNT = 3;
const FOREGROUND_REFRESH_GAP_MS = 15000;
const STORAGE_IDENTITY_FIELDS = [
  ['storageIdentity', 'Storage identity'],
  ['revocationIdentity', 'Revocation authority'],
  ['recoveryIdentity', 'Recovery authority'],
];

const {REVIEW, WAITING, CONFIRMED, DELIVERED, CANCELLED, EXPIRED} =
  AUTHORIZATION_STATUS;

// A request under review passes through these stages before its fee review.
const OPEN_STAGES = new Set(['keys', 'resume', 'gift', 'identity', 'choose']);

const STATUS_LABELS = {
  preparing: 'Preparing your fee review',
  submitting: 'Submitting your reviewed transaction',
  resume: 'Shared storage confirmed',
  [WAITING]: 'Waiting for confirmation',
  [CONFIRMED]: 'Ready to notify the app',
  [DELIVERED]: 'Request completed',
  [CANCELLED]: 'Authorization cancelled',
  [EXPIRED]: 'Authorization expired',
};

const STATUS_TEXT = {
  preparing:
    'Checking the selected identities and preparing the exact transaction fees. No payment is made until you approve the fee review.',
  submitting:
    'Your fee approval applies only to the transaction you reviewed. You can leave while its saved progress is checked.',
  resume:
    'The storage update on its own network confirmed. Review the fee for the app approval to continue.',
  [WAITING]:
    'Waiting for one block confirmation. Storage on another network confirms before the app approval, each with its own fee review. If the transaction expires unconfirmed, this request returns to review so you can approve a new one.',
  [CONFIRMED]: 'Send the result back to the app to finish this request.',
  [DELIVERED]:
    'This app instance is linked. You can remove its approval in Linked apps.',
  [CANCELLED]: 'This request is cancelled. No response was sent to the app.',
  [EXPIRED]: 'Ask the app for a new request to continue.',
};

// A request with no return address is completed by copying the response.
const MANUAL_STATUS_TEXT = {
  [CONFIRMED]:
    'This request has no return address. Copy the signed response and return it to the app.',
  [DELIVERED]:
    'The signed response was copied. Return it to the app to finish, or copy it again.',
};

const SUBMISSION_EXPIRED =
  'The authorization transaction expired before it confirmed. Review the fee to submit it again.';

export default function AppAuthorizationRequestInfo({route, navigation}) {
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
  const identities = useAuthorizationIdentities(context, refresh, true, loading);

  const reload = async (operationContext = context) => {
    const next = await loadAuthorizationReview(jobId, operationContext);
    assertAuthorizationContext(operationContext);
    const locked = next.status !== REVIEW || next.selectionsLocked;
    setExistingStorage(null);
    setSelectedIdentity(previous => {
      if (locked || (!previous && next.selectedIdentity)) {
        userEdited.current = true;
        return next.selectedIdentity;
      }
      return previous;
    });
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
    if (next.hasGift && !locked) {
      // Publish the verified review before the slower inventory scan. The
      // operation remains busy, so approval waits for complete gift discovery.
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
          (failure.submitted && failure.code !== 'SESSION_CHANGED')
        ) {
          // Show the delegate's new authority before another approval, or
          // the stage of a transaction whose delivery is unknown.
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
    setSelectedIdentity(null);
    setStorageBindings([]);
    setExistingStorage(null);
    setStorageBalanceCheck(null);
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
  const giftIdentities = useMemo(() => new Map(
    (gift?.identities || []).map(item => [`${item.systemId}:${item.identityAddress}`, item]),
  ), [gift]);
  const giftedUser =
    giftIdentities.has(`${selectedIdentity?.systemID}:${selectedIdentity?.identityID}`);
  const selectionLookupRequired = !!selectedIdentity && !selectionsLocked && !needsShieldedSetup;
  const storageLookupRequired = selectionLookupRequired && !!usingSharedStorage;
  const existingStorageCurrent =
    existingStorage?.context === context &&
    existingStorage?.withStorage === storageLookupRequired &&
    existingStorage?.giftedUser === giftedUser &&
    existingStorage?.identityID === selectedIdentity?.identityID &&
    existingStorage?.systemID === selectedIdentity?.systemID;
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

    const selection = {context, ...selectedIdentity, withStorage: storageLookupRequired, giftedUser};

    loadAuthorizationIdentitySelection(selectedIdentity, review.appId, context, {
      appSystemID: review.appSystemId || review.systemId,
      withStorage: storageLookupRequired,
      giftedUser,
    })
      .then(({bindings, unavailable, recoveryID, revoked}) => {
        assertAuthorizationContext(context);
        if (!active) return;
        setExistingStorage({...selection, bindings, unavailable, recoveryID, revoked});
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
            'Unable to check the selected identity. Refresh to try again.',
        });
      });
    return () => {
      active = false;
    };
  }, [context, selectedIdentity, review?.appId, review?.appSystemId, selectionLookupPending, storageLookupRequired, giftedUser, loading]);
  const defaults = useMemo(
    () => review && getAuthorizationSelectionDefaults(review, gift, identities),
    [review, gift, identities],
  );

  useEffect(() => {
    if (!defaults || selectionsLocked || selectionContext.current !== context)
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
    setSelectedIdentity(user);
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
  const chosenName =
    selectedIdentity &&
    identityName(selectedIdentity.identityID, selectedIdentity.systemID);
  const recoveryID = existingStorageCurrent && existingStorage.recoveryID;

  const describeRecovery = () => {
    if (selectionLookupPending) return 'Checking recovery authority…';
    if (!recoveryID) return 'Recovery authority unavailable. Refresh to check again.';
    if (giftedUser) return 'After the gift is claimed, this identity will control its own recovery.';
    // Include the address even when a linked identity or signed offer supplies a name.
    const name = identityName(recoveryID, selectedIdentity.systemID);
    const authority = name === recoveryID ? recoveryID : `${name} (${recoveryID})`;
    if (existingStorage.revoked) return `This identity is revoked. Its recovery authority is ${authority}.`;
    if (recoveryID === selectedIdentity.identityID) return 'This identity controls its own recovery.';

    return `${authority} can replace the signing keys and spend funds held by this identity.`;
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
    );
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

    for (const offer of offers) {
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
      for (const identity of gift?.identities || []) {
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
          description: 'Gifted identity',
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
  }, [picker, identities, review, gift, selectedIdentity, storageBindings, unavailableStorage]);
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
    : review.hasGift && (!gift || gift.requiresPassword)
    ? 'gift'
    : selectedIdentity
    ? 'choose'
    : 'identity';
  const open = OPEN_STAGES.has(stage);
  const choosingIdentity = stage === 'identity' || stage === 'choose';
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
          },
          context,
        ),
      {
        activity: 'authorization',
        // The submitted job's new state is returned. Nothing else changed.
        after: result => setReview(previous => ({...previous, ...result})),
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
  const notifyLabel = manualResponse ? 'Copy response' : 'Notify app';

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
  const cancel = () =>
    Alert.alert(
      confirmed ? 'Close without notifying the app?' : 'Cancel authorization?',
      confirmed
        ? 'Your approval is already confirmed and stays active. No response is sent to the app. You can revoke the approval in Connected apps.'
        : 'The wallet stops this request now. Nothing is sent to the app.',
      [
        {text: 'Keep working', style: 'cancel'},
        {
          text: confirmed ? 'Close request' : 'Cancel authorization',
          style: 'destructive',
          onPress: () => {
            respondToFees(false);
            if (!mounted.current) return;
            const stop = () =>
              perform(() => cancelAuthorization(jobId, localContext), {
                activity: 'cancelling',
                context: localContext,
                // Cancellation returns the saved local review. A network
                // refresh or invalid request must not hide that it succeeded.
                after: result => {
                  setReview(result);
                  setSelectedIdentity(result.selectedIdentity || selectedIdentity);
                  setStorageBindings(result.storageBindings || []);
                  setPassword('');
                  setPicker(null);
                },
              });
            // A declined fee review ends its operation first.
            if (running.current) queued.current = stop;
            else stop();
          },
        },
      ],
    );
  const stepNumber =
    !review || open ? 1 : status !== REVIEW ? AUTHORIZATION_STEP_COUNT : 2;
  const stepTitle =
    stage === 'fees'
      ? 'Approve connection'
      : status !== REVIEW
      ? 'Confirm and finish'
      : 'Review connection';
  const statusText =
    stage === DELIVERED && manualResponse && responseCopied
      ? 'Response copied. Return it to the app to finish.'
      : (manualResponse && MANUAL_STATUS_TEXT[stage]) || STATUS_TEXT[stage];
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
  return (
    <>
      <AuthorizationPage
        error={error}
        refreshing={loading}
        onRefresh={refreshProgress}
        refreshLabel="Refresh authorization"
        footer={
          <>
            <Button
              mode="contained"
              contentStyle={styles.buttonContent}
              loading={loading && !feeReview && !primaryAction.exit}
              disabled={
                !primaryAction.exit &&
                ((loading && !feeReview) || primaryAction.disabled)
              }
              onPress={primaryAction.onPress}>
              {primaryAction.label}
            </Button>
            {canCancel ? (
              <Button
                contentStyle={styles.buttonContent}
                disabled={activity === 'cancelling'}
                onPress={cancel}>
                {confirmed ? 'Close without notifying' : 'Cancel request'}
              </Button>
            ) : (
              status === WAITING && (
                <Text style={registrationStyles.muted}>
                  Your approval was submitted and can no longer be cancelled
                  here. After it confirms, you can revoke it in Connected apps.
                </Text>
              )
            )}
            {canLeave && (
              <Button contentStyle={styles.buttonContent} onPress={finish}>
                Done for now
              </Button>
            )}
          </>
        }>
        {!review ? (
          <View style={registrationStyles.section}>
            <Text accessibilityRole="header" style={registrationStyles.title}>
              App authorization
            </Text>
            {!error && <Text style={registrationStyles.body}>Loading request…</Text>}
          </View>
        ) : (
          <>
            <View style={registrationStyles.section}>
              <Text style={registrationStyles.eyebrow}>
                STEP {stepNumber} OF {AUTHORIZATION_STEP_COUNT} · {stepTitle}
              </Text>
              <Text style={registrationStyles.eyebrow}>REQUEST FROM</Text>
              <RequestSigner
                signerFqn={delegateeName}
                signerIdentityID={review.delegateId}
                appOrDelegatorID={review.appId}
                appOrDelegatorFqn={delegatorName}
                selectable
                accessibilityRole="header"
                style={registrationStyles.title}
              />
              {status === REVIEW && (
                <>
                  <Text selectable style={registrationStyles.body}>
                    If you approve, this representative can act on behalf of{' '}
                    <Text style={styles.emphasis}>{delegatorName}</Text> in
                    future wallet requests.
                  </Text>
                  <Text style={registrationStyles.muted}>
                    Each operation still requires its usual review.
                  </Text>
                </>
              )}
            </View>

            {review.appEncryption && open && (
              <View style={registrationStyles.card}>
                <Text accessibilityRole="header" style={registrationStyles.subtitle}>
                  Encrypted app channel
                </Text>
                <Text style={registrationStyles.body}>
                  The app receives the channel address and viewing keys so it can
                  encrypt and read data for storage or sharing.
                  {review.appEncryption.returnESK &&
                    ' It also receives the spending key and can spend funds sent to the channel address.'}
                </Text>
                <Text style={registrationStyles.muted}>
                  Your wallet seed stays in your wallet. Channel keys are sent
                  only after your approval confirms.
                </Text>
              </View>
            )}

            {stage === 'fees' && (
              <>
                <View style={registrationStyles.card}>
                  <Text accessibilityRole="header" style={registrationStyles.subtitle}>
                    {foreignStorageFee ? 'Pay now · Set up shared storage' : 'Pay now · Complete setup'}
                  </Text>
                  {feeReview.fees.length ? (
                    <AmountRows
                      label="Network fee"
                      amounts={feeAmounts}
                      currencyNames={feeCurrencyNames}
                      total
                    />
                  ) : (
                    <Text style={registrationStyles.body}>
                      No network fee for this transaction.
                    </Text>
                  )}
                  <Text style={registrationStyles.muted}>
                    {feeReview.transactionCount}{' '}
                    {feeReview.transactionCount === 1
                      ? 'transaction'
                      : 'transactions'}
                    {foreignStorageFee
                      ? ` on ${feeReview.systemID}. This updates storage access. App approval follows on ${review.systemId}.`
                      : '. This fee covers the identity changes and app approval together.'}
                  </Text>
                  <Text style={registrationStyles.body}>
                    {feeReview.paidFromGift || giftAllocation
                      ? 'Paid from the gift funds. You do not need an existing balance.'
                      : 'Paid from your available wallet funds.'}
                  </Text>
                  {giftAllocation && (
                    <View style={registrationStyles.section}>
                      <Text accessibilityRole="header" style={registrationStyles.subtitle}>
                        Gift funds after fees
                      </Text>
                      <AmountRows
                        label="Your reserve"
                        amounts={{
                          [giftAllocation.currency]:
                            giftAllocation.reserve.atomic,
                        }}
                        currencyNames={feeCurrencyNames}
                      />
                      <DetailRow label="To your identity">
                        {identityName(
                          giftAllocation.reserve.identityID,
                          feeReview.systemID,
                        )}
                      </DetailRow>
                      <Text style={registrationStyles.muted}>
                        Only you control this reserve. Use it to pay fees when
                        removing app access.
                      </Text>
                      {giftAllocation.storage.map(allocation => (
                        <View
                          key={allocation.identityID}
                          style={registrationStyles.section}>
                          <AmountRows
                            label="App storage"
                            amounts={{
                              [giftAllocation.currency]: allocation.atomic,
                            }}
                            currencyNames={feeCurrencyNames}
                          />
                          <DetailRow label="To shared storage">
                            {identityName(
                              allocation.identityID,
                              feeReview.systemID,
                            )}
                          </DetailRow>
                        </View>
                      ))}
                      {giftAllocation.storage.length > 0 && (
                        <Text style={registrationStyles.muted}>
                          Shared storage funds pay for app writes.
                        </Text>
                      )}
                    </View>
                  )}
                  {feeReview.identityID && (
                    <DetailRow label="Identity being updated">
                      {identityName(feeReview.identityID, feeReview.systemID)}
                    </DetailRow>
                  )}
                </View>
                <Button
                  contentStyle={styles.buttonContent}
                  onPress={() => respondToFees(false)}>
                  Back to review
                </Button>
              </>
            )}

            {STATUS_LABELS[stage] && (
              <View style={registrationStyles.card}>
                <Text
                  accessibilityRole="header"
                  accessibilityLiveRegion="polite"
                  style={registrationStyles.subtitle}>
                  {STATUS_LABELS[stage]}
                </Text>
                {loading && (
                  <ActivityIndicator
                    color={Colors.primaryColor}
                    accessibilityLabel={
                      status === REVIEW
                        ? 'Preparing authorization transaction'
                        : 'Checking confirmation'
                    }
                  />
                )}
                <Text style={registrationStyles.body}>{statusText}</Text>
                {selectedIdentity && (
                  <Text selectable style={registrationStyles.muted}>
                    Your identity: {chosenName || selectedIdentity.identityID}
                  </Text>
                )}
                {stage === WAITING && (
                  <>
                    <Button
                      mode="outlined"
                      contentStyle={styles.buttonContent}
                      disabled={loading}
                      onPress={refreshProgress}>
                      Check progress
                    </Button>
                    <Text style={registrationStyles.muted}>
                      Choose Done for now to return to your wallet. Continue
                      from the saved authorization notification. Pending
                      confirmations are checked automatically.
                    </Text>
                  </>
                )}
                {stage === DELIVERED && (
                  <Button
                    mode="outlined"
                    contentStyle={styles.buttonContent}
                    disabled={loading || !enabled}
                    onPress={notifyApp}>
                    {manualResponse ? 'Copy response' : 'Notify app again'}
                  </Button>
                )}
              </View>
            )}

            {stage === 'keys' && (
                <View style={registrationStyles.card}>
                  <Text accessibilityRole="header" style={registrationStyles.subtitle}>
                    Set up your private wallet
                  </Text>
                  <Text style={registrationStyles.body}>
                    Your wallet needs a Z seed to encrypt this approval. Set it
                    up in your profile, then return to this saved request.
                  </Text>
                </View>
              )}

            {review.hasGift && open && stage !== 'keys' && (
                <View style={registrationStyles.card}>
                  <Text accessibilityRole="header" style={registrationStyles.subtitle}>
                    Gift funds
                  </Text>
                  <Text style={registrationStyles.body}>
                    These identities and funds will set up your connection in
                    the approval transaction.
                  </Text>
                  {gift?.requiresPassword && (
                    <TextInput
                      mode="outlined"
                      label="Gift password"
                      secureTextEntry
                      value={password}
                      onChangeText={setPassword}
                      disabled={loading}
                      autoCapitalize="none"
                      autoCorrect={false}
                      returnKeyType="done"
                      style={styles.password}
                    />
                  )}
                  {gift && !gift.requiresPassword && (
                    <>
                      {gift.currencies?.map(currency => (
                        <Text
                          key={`${currency.systemId}:${currency.currencyId}`}
                          style={registrationStyles.body}>
                          {currency.amount} {currency.name}
                        </Text>
                      ))}
                      {!gift.identities?.length && !gift.currencies?.length && (
                        <Text style={registrationStyles.muted}>
                          No assets remain to claim. Continue to confirm the
                          gift review.
                        </Text>
                      )}
                      <Text style={registrationStyles.muted}>
                        Gifted identities become available after signing,
                        recovery, and revocation control have transferred to you
                        and confirmed.
                      </Text>
                    </>
                  )}
                </View>
              )}

            {choosingIdentity && (
              <View style={registrationStyles.card}>
                <List.Item
                  title="Your identity"
                  description={
                    chosenName ||
                    selectedIdentity?.identityID ||
                    'Choose an identity'
                  }
                  titleStyle={registrationStyles.eyebrow}
                  descriptionStyle={registrationStyles.body}
                  titleNumberOfLines={0}
                  descriptionNumberOfLines={0}
                  style={styles.selection}
                  accessibilityRole="button"
                  accessibilityLabel={`Your identity: ${
                    chosenName ||
                    selectedIdentity?.identityID ||
                    'Choose an identity'
                  }`}
                  accessibilityHint="Choose the identity that stores your approval and signs the response"
                  accessibilityState={{disabled: loading || selectionsLocked}}
                  right={props =>
                    !selectionsLocked && (
                      <List.Icon {...props} icon="chevron-right" />
                    )
                  }
                  onPress={
                    loading || selectionsLocked
                      ? undefined
                      : () => setPicker({field: 'user'})
                  }
                />
                <Text style={registrationStyles.muted}>
                  This identity stores your encrypted approval and signs the
                  response.
                </Text>
                {selectedIdentity && (
                  <DetailRow label="Recovery authority">
                    {describeRecovery()}
                  </DetailRow>
                )}
              </View>
            )}

            {choosingIdentity && selectedIdentity && optionalStorageOffered && !usingSharedStorage && (
              <View style={registrationStyles.card}>
                <Text style={registrationStyles.subtitle}>Optional shared storage</Text>
                <Text style={registrationStyles.body}>
                  This app offers shared storage. You can approve the connection without sharing a storage identity.
                </Text>
                <Button mode="outlined" disabled={loading} onPress={() => {
                  storageEdits.current = {structure: false, fields: []};
                  setStorageBindings([{}]);
                }}>
                  Use shared storage
                </Button>
              </View>
            )}
            {choosingIdentity && selectedIdentity && usingSharedStorage && (
              <View style={registrationStyles.card}>
                <Text style={registrationStyles.body}>
                  The app can sign transactions with the storage identity,
                  including spending funds sent to it. A storage identity you
                  select from your wallet must be empty. You keep independent
                  signing, recovery, and revocation control.
                </Text>
                {storageBindings.some(binding => binding.storageSystemID && binding.storageSystemID !== review.systemId) && (
                  <Text style={registrationStyles.muted}>
                    Changes on another storage system require a separate transaction and fee. Storage access can take effect there before your app approval.
                  </Text>
                )}
                {storageLookupPending && (
                  <Text style={registrationStyles.muted}>
                    Checking this identity’s existing app storage…
                  </Text>
                )}
                {unavailableStorage?.size > 0 && (
                  <Text style={registrationStyles.muted}>
                    Storage reserved for another or unidentified app is unavailable. Reclaim it in Connected apps to use it here.
                  </Text>
                )}
                {storageIDsLocked && (
                  <Text style={registrationStyles.muted}>
                    This instance will use the same shared storage as your
                    existing app connection.
                  </Text>
                )}
                {optionalStorageOffered && (
                  <Button mode="outlined" disabled={loading} onPress={() => {
                    storageEdits.current = {structure: true, fields: []};
                    setStorageBindings([]);
                    setExistingStorage(null);
                    setPicker(null);
                    if (storageLookupFailed) setError(null);
                  }}>
                    Continue without storage
                  </Button>
                )}
                {storageBindings.map((binding, index) => (
                  <DetailRow
                    key={`${binding.storageSystemID || review.systemId}:${binding.storageIdentity || index}`}
                    label="Shared storage">
                    {identityName(binding.storageIdentity, binding.storageSystemID) ||
                      'Choose storage below'}
                  </DetailRow>
                ))}
                <Disclosure
                  key={`${jobId}:${
                    context.sessionScope?.accountHash || sessionKey
                  }:storage`}
                  title="Shared storage"
                  summary={
                    storageBindings.length
                      ? `${storageBindings.length} selected`
                      : requiresSharedStorage ? 'Required by this app' : 'Optional'
                  }
                  initiallyOpen>
                  {storageBindings.map((binding, index) => (
                    <View key={index} style={styles.storageSelection}>
                      <Text accessibilityRole="header" style={registrationStyles.subtitle}>
                        Storage {index + 1}
                      </Text>
                      {binding.storageSystemID && binding.storageSystemID !== review.systemId && (
                        <DetailRow label="Storage system">{binding.storageSystemID}</DetailRow>
                      )}
                      {STORAGE_IDENTITY_FIELDS.map(([field, label]) => {
                        const disabled =
                          loading ||
                          storageSelectionLocked ||
                          (storageIDsLocked && field === 'storageIdentity');
                        return (
                          <List.Item
                            key={field}
                            title={label}
                            description={
                              identityName(binding[field], binding.storageSystemID) || 'Choose identity'
                            }
                            titleStyle={registrationStyles.eyebrow}
                            descriptionStyle={registrationStyles.body}
                            titleNumberOfLines={0}
                            descriptionNumberOfLines={0}
                            style={styles.selection}
                            accessibilityRole="button"
                            accessibilityLabel={`${label}: ${
                              identityName(binding[field], binding.storageSystemID) || 'Choose identity'
                            }`}
                            accessibilityState={{disabled}}
                            right={props =>
                              !disabled && (
                                <List.Icon {...props} icon="chevron-right" />
                              )
                            }
                            onPress={
                              disabled
                                ? undefined
                                : () => setPicker({field, index})
                            }
                          />
                        );
                      })}
                      {!storageSelectionLocked && !storageIDsLocked && (
                        <Button
                          contentStyle={styles.buttonContent}
                          accessibilityLabel={`Remove storage selection ${
                            index + 1
                          }`}
                          disabled={loading}
                          onPress={() => {
                            storageEdits.current.structure = true;
                            storageEdits.current.fields.splice(index, 1);
                            setStorageBindings(current =>
                              current.filter(
                                (_, itemIndex) => itemIndex !== index,
                              ),
                            );
                          }}>
                          Remove selection
                        </Button>
                      )}
                    </View>
                  ))}
                  {!storageSelectionLocked && !storageIDsLocked && (
                    <Button
                      mode="outlined"
                      contentStyle={styles.buttonContent}
                      disabled={loading}
                      onPress={() => {
                        storageEdits.current.structure = true;
                        storageEdits.current.fields[storageBindings.length] =
                          new Set();
                        setStorageBindings(current => [...current, {}]);
                      }}>
                      Add storage
                    </Button>
                  )}
                  {storageIncomplete &&
                    !storageLookupPending &&
                    !storageLookupFailed && (
                      <Text style={registrationStyles.muted}>
                        {balanceCheck?.error || (balancePending
                          ? 'Checking the storage identity balance…'
                          : 'Choose an identity for each storage role to continue.')}
                      </Text>
                    )}
                </Disclosure>
              </View>
            )}

            <View style={registrationStyles.card}>
              <Disclosure
                key={`${jobId}:${sessionKey}:details`}
                title="Request details"
                summary="Addresses, signing keys and deadline">
                <DetailRow label="Delegator identity (app)">
                  {review.appId}
                </DetailRow>
                {review.appSystemId && review.appSystemId !== review.systemId && (
                  <DetailRow label="App system">{review.appSystemId}</DetailRow>
                )}
                <DetailRow label="Delegate system">{review.systemId}</DetailRow>
                <DetailRow label="Delegatee identity (representative)">
                  {review.delegateId}
                </DetailRow>
                {selectedIdentity && (
                  <DetailRow label="Your identity">
                    {selectedIdentity.identityID}
                  </DetailRow>
                )}
                {review.delegateAuthorities?.length > 0 && (
                  <View style={registrationStyles.section}>
                    <Text style={registrationStyles.eyebrow}>Signing requirements</Text>
                    <Text style={registrationStyles.body}>
                      {review.delegateThreshold} of{' '}
                      {review.delegateAuthorities.length} signatures required.
                      Approval includes all eligible keys below.
                    </Text>
                    {review.delegateAuthorities.map(authority => (
                      <Text selectable key={authority} style={registrationStyles.muted}>
                        {authority}
                      </Text>
                    ))}
                  </View>
                )}
                <DetailRow label="Approval deadline">
                  {new Date(review.expiryTime * 1000).toLocaleString()}
                </DetailRow>
                {storageBindings.map((binding, index) => (
                  <View key={index} style={registrationStyles.section}>
                    <Text style={registrationStyles.subtitle}>Storage {index + 1}</Text>
                    <DetailRow label="Storage system">{binding.storageSystemID || review.systemId}</DetailRow>
                    {STORAGE_IDENTITY_FIELDS.map(
                      ([field, label]) =>
                        binding[field] && (
                          <DetailRow key={field} label={label}>
                            {binding[field]}
                          </DetailRow>
                        ),
                    )}
                  </View>
                ))}
                {offers.length > 0 && (
                  <View style={registrationStyles.section}>
                    <Text style={registrationStyles.subtitle}>Offered identities</Text>
                    <Text style={registrationStyles.muted}>
                      Suggestions from the app. You choose which identities to
                      use.
                    </Text>
                    {offers.map(offer => (
                      <DetailRow
                        key={`${offer.role}:${offer.systemID || review.systemId}:${offer.identityID}`}
                        label={ROLE_NAMES[offer.role]}>
                        {offer.name || offer.identityID}{offer.systemID && offer.systemID !== review.systemId ? ` on ${offer.systemID}` : ''}
                      </DetailRow>
                    ))}
                  </View>
                )}
              </Disclosure>
            </View>
            {selectionsLocked && selectedIdentity && (
              <Button
                contentStyle={styles.buttonContent}
                disabled={loading}
                onPress={() => navigation.navigate('LinkedAppInstances')}>
                Linked apps
              </Button>
            )}
          </>
        )}
      </AuthorizationPage>
      <Portal>
        <ListSelectionModal
          visible={picker != null}
          cancel={() => setPicker(null)}
          title={picker?.field === 'user' ? 'Your identity' : 'Select identity'}
          data={pickerChoices}
          selectedKey={selectedPickerKey}
          showSearch
          onSelect={item => {
            if (picker.field === 'user') {
              userEdited.current = true;
              setSelectedIdentity({
                identityID: item.identityID,
                systemID: item.systemID,
              });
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
            setPicker(null);
          }}
        />
      </Portal>
    </>
  );
}

const styles = StyleSheet.create({
  // Emphasize the delegator without changing the surrounding text's size.
  emphasis: {fontWeight: '600'},
  password: {backgroundColor: Colors.secondaryColor},
  selection: {paddingHorizontal: 0, minHeight: MINIMUM_TOUCH_TARGET_SIZE},
  storageSelection: {
    gap: 8,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#E8E8E8',
  },
  // Keep the shared app button appearance, with room for larger system text.
  buttonContent: {minHeight: MINIMUM_TOUCH_TARGET_SIZE, paddingVertical: 4},
});
