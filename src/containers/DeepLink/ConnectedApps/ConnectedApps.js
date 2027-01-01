/*
  ConnectedApps ("Connected apps")
  - 2026-12-09: Redesigned the lead developer's LinkedAppInstances from the
    approved boards (app-auth handoff, r6-17 and r8). The inventory, guards and
    actions below are his, copied unchanged except where marked "Redesign:".
    His screen stays in the repo as the legacy reference.
*/
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Platform, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View} from 'react-native';
import {createStackNavigator} from '@react-navigation/stack';
import {SafeAreaView} from 'react-native-safe-area-context';
import {useSelector} from 'react-redux';
import {AppWindow, ChevronRight} from 'lucide-react-native';
import AcknowledgeSheet from '../../../components/AcknowledgeSheet';
import EmptyState from '../../../components/EmptyState';
import InfoSheet from '../../../components/InfoSheet';
import {InfoSheetRow} from '../../../components/InfoSheetSection';
import ServiceManagerHeader from '../../../components/ServiceManagerHeader';
import SkeletonLoader, {SkeletonSection} from '../../../components/SkeletonLoader';
import StatusBadge from '../../../components/StatusBadge';
import CopyAction from '../../../components/CopyAction';
import TextAction from '../../../components/TextAction';
import VerusIdDetailsModal from '../../../components/VerusIdDetailsModal/VerusIdDetailsModal';
import {OnboardingThemeProvider, useOnboardingTheme} from '../../../theme/onboarding';
import {useAuthorizationIdentities} from '../../../hooks/useAuthorizationIdentities';
import {useGuardedAction} from '../../../hooks/useGuardedAction';
import {fontStyle} from '../../../globals/fonts';
import {CoinDirectory} from '../../../utils/CoinData/CoinDirectory';
import {getAppEncryptionSessionKey} from '../../../utils/deeplink/appEncryptionSession';
import {
  captureAuthorizationContext,
  assertAuthorizationContext,
  refreshAuthorizationJobs,
} from '../../../utils/appAuthorization/jobs';
import {
  invalidateConnectedApps,
  loadConnectedApps,
} from '../../../utils/appAuthorization/connectedApps';
import {
  addAuthorizationStorageToWallet,
  removeAccess,
} from '../../../utils/appAuthorization/storageManagement';
import {STORAGE_ACCESS_STATE} from '../../../utils/appAuthorization/constants';
import {getFriendlyNameMap} from '../../../utils/api/channels/verusid/requests/getFriendlyNameMap';
import {getIdentity} from '../../../utils/api/channels/verusid/requests/getIdentity';
import RequestName from '../components/RequestReview/RequestName';
import {ConnectNotice, HowConnectingSheet} from '../AppConnectRequest/ConnectParts';

const Stack = createStackNavigator();
const networkLabel = systemID => {
  try {
    const coin = CoinDirectory.getBasicCoinObj(systemID);
    return coin.display_ticker || coin.id;
  } catch (_) {
    return systemID;
  }
};
const storageSelection = ({storageID, storageSystemID}) => ({
  storageIDs: [{storageID, storageSystemID}],
});
// Redesign: approved words.
const partialStorageNotice =
  'This stops the request that waits for this storage. A connection that was already sent can still confirm.';
const ROUTES = {APPS: 'ConnectedApps', APP: 'ConnectedApp'};
const MONO = {fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace'};

const instanceRowKey = (app, instance) => `${app.key}:${instance.key}`;
const storageRowKey = storage => `storage:${storage.key}`;
// A submitted row stays marked until the inventory shows a different row.
const rowState = row =>
  JSON.stringify([
    row.users.map(user => user.identityID),
    row.status,
    row.hasCredentials,
  ]);
const storageActions = storage => {
  const walletOnly = storage.status === STORAGE_ACCESS_STATE.WALLET_ONLY;
  const hasOwner = storage.users.length > 0;
  const canAdd =
    hasOwner &&
    walletOnly &&
    storage.hasCredentials === false &&
    storage.adoptable !== false;
  const canRemove =
    hasOwner &&
    (storage.status === STORAGE_ACCESS_STATE.SHARED ||
      (walletOnly && storage.hasCredentials));
  return {walletOnly, hasOwner, canAdd, canRemove};
};

// Redesign: his five storage cases, in the approved words.
const storageLine = storage => {
  const {walletOnly, hasOwner, canAdd} = storageActions(storage);
  if (storage.status === STORAGE_ACCESS_STATE.UNAVAILABLE)
    return 'The wallet could not check its access. Refresh, or view the VerusID.';
  if (storage.status === STORAGE_ACCESS_STATE.NEEDS_RECOVERY)
    return 'This wallet cannot take full control now. View the VerusID to see who can.';
  if (!hasOwner)
    return 'The wallet cannot find the VerusID that manages it. View the VerusID to see who can.';
  if (canAdd) return 'Only this wallet can sign for it.';
  if (walletOnly)
    return 'Only this wallet can sign for it. Remove the app records to add it.';
  return 'The app can still sign for it.';
};

const pluralize = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** One inventory stays mounted as people move from the list to an app. */
function ConnectedAppsContent({navigation}) {
  const sessionKey = useSelector(state =>
    getAppEncryptionSessionKey(state, null),
  );
  const mounted = useRef(true);
  const viewSession = useRef(sessionKey);
  viewSession.current = sessionKey;
  const [apps, setApps] = useState([]);
  const [unassignedStorage, setUnassignedStorage] = useState([]);
  const [notices, setNotices] = useState(null);
  const [storageDetails, setStorageDetails] = useState(null);
  const [label, setLabel] = useState('Loading connected apps');
  const [message, setMessage] = useState(null);
  const [submitted, setSubmitted] = useState({});
  // Disconnects sent: the notice and transaction ID stay while the install
  // is still listed as it was, and leave with it.
  const [sent, setSent] = useState({});
  // Redesign: one confirmation sheet replaces the native alerts.
  const [confirm, setConfirm] = useState(null);
  const context = useMemo(
    () =>
      captureAuthorizationContext({
        assertActive: () => {
          if (!mounted.current || viewSession.current !== sessionKey) {
            throw Object.assign(
              new Error('The profile or management screen changed.'),
              {code: 'SESSION_CHANGED'},
            );
          }
        },
      }),
    [sessionKey],
  );
  const inventory = useAuthorizationIdentities(context, 0, true);
  const currentInventory = useRef(inventory);
  currentInventory.current = inventory;
  // Service job writes replace the encrypted document too. Only inventory
  // changes should reload this list; navigating within an app never does.
  const inventoryKey = JSON.stringify(inventory);
  const currentInventoryKey = useRef(inventoryKey);
  currentInventoryKey.current = inventoryKey;

  const {busy, error, run, running} = useGuardedAction(context, {
    isCurrent: () => viewSession.current === sessionKey,
    // Errors name identities by address. Show the names this wallet knows.
    describeError: failure => ({
      message: (currentInventory.current || []).reduce(
        (text, identity) =>
          identity.title && identity.title !== identity.identityID
            ? text.split(identity.identityID).join(identity.title)
            : text,
        failure.message ||
          // Redesign: approved words.
          'The wallet could not change app access. Refresh and try again.',
      ),
    }),
  });
  const activity = busy ? label : null;

  // A read requested while another operation runs follows it.
  const wanted = useRef(null);
  const load = useCallback(
    async function loadInventory(fresh = false) {
      if (running.current) {
        wanted.current = {fresh: fresh || wanted.current?.fresh === true};
        return;
      }
      const loadedKey = currentInventoryKey.current;
      const identities = currentInventory.current;
      setLabel('Loading connected apps');
      await run(
        async () => {
          if (fresh) await refreshAuthorizationJobs(context, {now: true});
          return loadConnectedApps(identities, context, {fresh});
        },
        result => {
          // Results for an earlier inventory stay off screen.
          if (loadedKey !== currentInventoryKey.current) return;
          const storage = [
            ...result.apps.flatMap(app => app.storage),
            ...(result.unassignedStorage || []),
          ];
          const rows = new Map([
            ...result.apps.flatMap(app =>
              app.instances.map(instance => [
                instanceRowKey(app, instance),
                rowState(instance),
              ]),
            ),
            ...storage.map(item => [storageRowKey(item), rowState(item)]),
          ]);
          setApps(result.apps);
          setUnassignedStorage(result.unassignedStorage || []);
          setNotices(
            result.errors.length
              ? {message: result.errors.map(item => item.message).join('\n\n')}
              : null,
          );
          setSubmitted(previous =>
            Object.fromEntries(
              Object.entries(previous).filter(
                ([key, state]) => rows.get(key) === state,
              ),
            ),
          );
          setSent(previous =>
            Object.fromEntries(
              Object.entries(previous).filter(
                ([key, item]) => rows.get(key) === item.state,
              ),
            ),
          );
        },
      );
      if (wanted.current || loadedKey !== currentInventoryKey.current) {
        followUp();
      }
    },
    [context, run, running],
  );
  // The session may have changed while an operation ran: use the current read.
  const latestLoad = useRef(load);
  latestLoad.current = load;
  const followUp = () => {
    const next = wanted.current;
    wanted.current = null;
    void latestLoad.current(next?.fresh);
  };

  useEffect(() => {
    mounted.current = true;
    setApps([]);
    setUnassignedStorage([]);
    setNotices(null);
    setStorageDetails(null);
    setMessage(null);
    setSubmitted({});
    setSent({});
    setConfirm(null);
    return () => {
      mounted.current = false;
    };
  }, [context]);

  useEffect(() => {
    load();
  }, [load, inventoryKey]);

  // One reviewed transaction per action. Nothing is tracked afterwards: the
  // row is marked as submitted here and the chain shows the result.
  const act = async (key, row, activityLabel, action, completed) => {
    if (running.current || submitted[key]) return;
    setLabel(activityLabel);
    setMessage(null);
    await run(
      async () => {
        assertAuthorizationContext(context);
        try {
          return await action();
        } catch (failure) {
          // Declining the fee is the user's own decision, not a failure.
          if (failure.code === 'AUTHORIZATION_FEES_DECLINED')
            return {declined: true};
          throw failure;
        }
      },
      result => {
        if (result?.declined) {
          setMessage('Cancelled. Nothing was sent.');
          return;
        }
        invalidateConnectedApps();
        if (result?.alreadyRemoved) {
          setMessage('This access was already removed.');
          wanted.current = {fresh: true};
          return;
        }
        if (result?.txid)
          setSubmitted(previous => ({...previous, [key]: rowState(row)}));
        setMessage(completed(result));
      },
    );
    if (wanted.current) followUp();
  };

  const removeInstance = (app, instance, users = instance.users) => {
    const key = instanceRowKey(app, instance);
    if (running.current || submitted[key]) return;
    // Redesign: approved words; the confirmed action is his, unchanged.
    setConfirm({
      title: `Disconnect ${instance.title}?`,
      message: `It can no longer send requests as ${app.title}${users.length < instance.users.length ? ` for ${users.map(user => user.title).join(', ')}` : ''}.${app.storage.length ? ' It can still save to the shared storage until you remove that access.' : ''} Other installs stay connected.`,
      users,
      perUser: users.length > 1 ? user => removeInstance(app, instance, [user]) : null,
      perUserVerb: 'Disconnect',
      confirmLabel: 'Disconnect',
      onConfirm: () =>
            act(
              key,
              instance,
              'Disconnecting',
              () =>
                removeAccess(
                  users[0],
                  {
                    grant: {
                      appID: app.appID,
                      appSystemID: app.systemID,
                      delegateID: instance.delegateID,
                      delegateSystemID: instance.systemID,
                    },
                  },
                  {...context, relatedUsers: users},
                ),
              result => {
                setSent(previous => ({
                  ...previous,
                  [key]: {state: rowState(instance), txid: result.txid},
                }));
                return null;
              },
            ),
    });
  };

  const storageOptions = (storage, users) => ({
    ...context,
    relatedUsers: users,
    partialAuthorizationJobIds: storage.partialAuthorizationJobIds,
  });

  const removeStorage = (storage, users = storage.users) => {
    // Taking back S removes every app's access, including rows under other apps.
    const key = storageRowKey(storage);
    if (running.current || submitted[key] || !users.length) return;
    setConfirm({
      title: `Remove access to ${storage.title}?`,
      message: `Your wallet gets full control of it. Every app that uses it loses access, and connections that need it end. After the removal confirms, add it to your wallet here. Data the app already has stays with the app.${storage.partialAuthorizationJobIds?.length ? ' ' + partialStorageNotice : ''}`,
      confirmLabel: 'Remove access',
      destructive: true,
      users,
      perUser: users.length > 1 ? user => removeStorage(storage, [user]) : null,
      perUserVerb: 'Remove',
      onConfirm: () =>
            act(
              key,
              storage,
              'Removing access',
              () =>
                removeAccess(
                  users[0],
                  storageSelection(storage),
                  storageOptions(storage, users),
                ),
              result =>
                `Removal sent. After it confirms, refresh and choose Add to wallet. Transaction ${result.sent
                  .map(item => item.txid)
                  .join(', ')}`,
            ),
    });
  };

  const addStorageToWallet = storage => {
    if (!storage.users.length) return;
    // This action only links an identity after a fresh ownership check. It
    // never falls back to submitting a removal transaction if access changed.
    const add = () =>
      act(
        storageRowKey(storage),
        storage,
        'Adding to wallet',
        () =>
          addAuthorizationStorageToWallet(
            storage.users[0],
            storageSelection(storage),
            storageOptions(storage, storage.users),
          ),
        () =>
          'Added to your wallet. No transaction was needed.',
      );
    if (!storage.partialAuthorizationJobIds?.length) return add();
    setConfirm({
      title: 'Add to wallet and stop the request?',
      message: partialStorageNotice,
      confirmLabel: 'Add to wallet',
      onConfirm: add,
    });
  };

  // Open the identity where this wallet can update it, and read-only otherwise.
  const openStorage = storage => {
    const {canAdd, canRemove} = storageActions(storage);
    if (canAdd || canRemove) {
      const params = {
        screen: 'IdentityModify',
        params: {
          chain: CoinDirectory.getBasicCoinObj(storage.storageSystemID).id,
          identityAddress: storage.storageID,
          displayName: storage.title,
        },
      };
      if (navigation.getState()?.routeNames.includes('IdentityManagement')) {
        navigation.navigate('IdentityManagement', params);
      } else {
        // Redesign route: Home tabs > Identity tab > IdentityManagement.
        navigation.navigate('SignedInStack', {
          screen: 'Home',
          params: {
            screen: 'IdentityTab',
            params: {screen: 'IdentityManagement', params},
          },
        });
      }
      return;
    }

    let identity;
    setStorageDetails({
      visible: true,
      animationType: 'slide',
      cancel: () => setStorageDetails(null),
      loadVerusId: async () => {
        assertAuthorizationContext(context);
        const response = await getIdentity(
          storage.storageSystemID,
          storage.storageID,
        );
        assertAuthorizationContext(context);
        if (response.error) throw new Error(response.error.message);
        identity = response.result;
        return identity;
      },
      // The existing modal loads names after the definition. Reuse that read;
      // viewing ownership must work even when this wallet cannot update it.
      loadFriendlyNames: async () => {
        assertAuthorizationContext(context);
        const names = await getFriendlyNameMap(
          storage.storageSystemID,
          identity,
        );
        assertAuthorizationContext(context);
        return names;
      },
    });
  };

  const management = {
    apps,
    unassignedStorage,
    activity,
    error: error || notices,
    message,
    submitted,
    sent,
    refresh: () => load(true),
    removeInstance,
    removeStorage,
    addStorageToWallet,
    openStorage,
  };

  return (
    <>
      <Stack.Navigator
        key={sessionKey}
        screenOptions={{headerShown: false}}>
        <Stack.Screen name={ROUTES.APPS}>
          {props => (
            <ConnectedAppsList
              {...props}
              management={management}
              onBack={navigation.canGoBack?.() ? () => navigation.goBack() : undefined}
            />
          )}
        </Stack.Screen>
        <Stack.Screen name={ROUTES.APP}>
          {props => <ConnectedApp {...props} management={management} />}
        </Stack.Screen>
      </Stack.Navigator>
      {storageDetails && <VerusIdDetailsModal {...storageDetails} />}
      <ConfirmSheet
        confirm={confirm}
        busy={busy}
        onClose={() => setConfirm(null)}
      />
    </>
  );
}

// Redesign: one sheet for Disconnect, Remove access and Add to wallet. With
// several approving VerusIDs, each one can also be handled alone.
function ConfirmSheet({confirm, busy, onClose}) {
  const theme = useOnboardingTheme();
  const [shown, setShown] = useState(null);
  useEffect(() => {
    if (confirm) setShown(confirm);
  }, [confirm]);
  const content = confirm || shown;
  return (
    <AcknowledgeSheet
      visible={!!confirm}
      title={content?.title || ''}
      message={content?.message || ''}
      confirmLabel={content?.confirmLabel}
      destructive={content?.destructive}
      dismissLabel="Not now"
      onClose={onClose}
      onAcknowledged={() => content?.onConfirm?.()}>
      {content?.perUser ? (
        <View style={styles.perUser}>
          {content.users.map(user => (
            <TextAction
              key={`${user.systemID}:${user.identityID}`}
              accessibilityLabel={`${content.perUserVerb} for ${user.title || user.identityID} only`}
              disabled={busy}
              onPress={() => content.perUser(user)}
              style={styles.perUserAction}>
              {`${content.perUserVerb} for ${user.title || user.identityID} only`}
            </TextAction>
          ))}
          <Text style={[theme.typography.bodySm, {color: theme.colors.textSecondary}]}>
            The first button handles every VerusID above.
          </Text>
        </View>
      ) : null}
    </AcknowledgeSheet>
  );
}

/** Errors, messages, pull to refresh and the activity line of every page. */
function ManagementPage({management, title, onBack, sentPrefix, children}) {
  const theme = useOnboardingTheme();
  const {activity, error, message, refresh, sent} = management;
  // The pull spinner shows only for a pull; a first load has its skeleton.
  const [pulled, setPulled] = useState(false);
  useEffect(() => {
    if (!activity) setPulled(false);
  }, [activity]);
  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={[styles.screen, {backgroundColor: theme.colors.background}]}>
      <ServiceManagerHeader title={title} onBack={onBack} />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            accessibilityLabel="Refresh app access"
            refreshing={pulled && !!activity}
            onRefresh={() => {
              setPulled(true);
              refresh();
            }}
            tintColor={theme.colors.textSecondary}
          />
        }>
        {!!activity && (
          <Text
            accessibilityLiveRegion="polite"
            style={[theme.typography.bodySm, styles.notice, {color: theme.colors.textSecondary}]}>
            {activity}
          </Text>
        )}
        {!!message && (
          <Text
            selectable
            accessibilityLiveRegion="polite"
            style={[theme.typography.bodyMd, styles.notice, {color: theme.colors.textPrimary}]}>
            {message}
          </Text>
        )}
        {sentPrefix &&
          Object.entries(sent || {})
            .filter(([key]) => key.startsWith(sentPrefix))
            .map(([key, {txid}]) => (
            <View key={key} style={styles.notice}>
              <ConnectNotice tone="neutral">
                Disconnect sent. The install stays listed until it confirms.
              </ConnectNotice>
              <View style={styles.sentTx}>
                <Text style={[theme.typography.labelMd, {color: theme.colors.textSecondary}]}>
                  Transaction
                </Text>
                <View style={styles.sentTxRow}>
                  <Text
                    ellipsizeMode="middle"
                    numberOfLines={1}
                    style={[theme.typography.bodyMd, styles.sentTxid, {color: theme.colors.textPrimary}]}>
                    {txid}
                  </Text>
                  <CopyAction
                    accessibilityLabel="Copy transaction ID"
                    copiedAccessibilityLabel="Transaction ID copied"
                    value={txid}
                  />
                </View>
              </View>
            </View>
          ))}
        {!!error?.message && (
          <Text
            selectable
            accessibilityRole="alert"
            style={[theme.typography.bodySm, styles.notice, {color: theme.colors.dangerText}]}>
            {error.message}
          </Text>
        )}
        {children}
        {(error || message) && (
          <TextAction disabled={!!activity} onPress={refresh} style={styles.refresh}>
            Refresh
          </TextAction>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function appLine(app) {
  // Redesign: approved words for his approval label.
  if (!app.instances.length) {
    return app.approvalUnknown
      ? 'The wallet could not check its installs'
      : 'No connected install';
  }
  return [
    pluralize(app.instances.length, 'install'),
    app.storage.length ? `${app.storage.length} shared storage` : null,
  ].filter(Boolean).join(' · ');
}

const ListRow = ({title, line, mono, onPress, disabled, accessibilityLabel, accessibilityHint, first}) => {
  const theme = useOnboardingTheme();
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={{disabled: !!disabled}}
      activeOpacity={0.72}
      disabled={disabled}
      onPress={onPress}
      style={[styles.listRow, !first && {borderTopColor: theme.colors.border, borderTopWidth: StyleSheet.hairlineWidth}]}>
      <View style={styles.rowText}>
        <Text style={[mono ? [styles.mono, MONO] : theme.typography.titleRow, {color: theme.colors.textPrimary}]}>
          {title}
        </Text>
        {!!line && (
          <Text style={[theme.typography.bodySm, styles.rowLine, {color: theme.colors.textSecondary}]}>
            {line}
          </Text>
        )}
      </View>
      <ChevronRight size={22} color={theme.colors.textSecondary} />
    </TouchableOpacity>
  );
};

function ConnectedAppsList({navigation, management, onBack}) {
  const theme = useOnboardingTheme();
  const {apps, unassignedStorage, activity, error} = management;
  const [howVisible, setHowVisible] = useState(false);
  const empty = !apps.length && !unassignedStorage.length;
  return (
    <ManagementPage management={management} title="Connected apps" onBack={onBack}>
      {empty && activity ? (
        <SkeletonLoader accessibilityLabel="Loading connected apps">
          <SkeletonSection rows={2} />
        </SkeletonLoader>
      ) : null}
      {apps.map((app, index) => (
        <ListRow
          key={app.key}
          first={index === 0}
          title={app.title}
          line={appLine(app)}
          disabled={!!activity}
          accessibilityLabel={`Manage ${app.title}`}
          accessibilityHint="Shows this app’s installs and shared storage."
          onPress={() => navigation.navigate(ROUTES.APP, {appKey: app.key})}
        />
      ))}
      {empty && !activity && !error ? (
        <>
          <EmptyState
            icon={AppWindow}
            title="No connected apps"
            message="Connect an app once and the wallet remembers it. You still approve each request."
          />
          <Text style={[theme.typography.bodySm, styles.emptyHint, {color: theme.colors.textSecondary}]}>
            To connect, start in the app. Then open its link or scan its code.
          </Text>
          <TextAction onPress={() => setHowVisible(true)} style={styles.emptyAction}>
            How connecting works
          </TextAction>
        </>
      ) : null}
      {empty && !activity && !!error && (
        <EmptyState
          title="Unable to load connected apps"
          actionLabel="Try again"
          onAction={management.refresh}
        />
      )}
      {unassignedStorage.length > 0 && (
        <>
          <Text
            accessibilityRole="header"
            style={[theme.typography.titleRow, styles.section, {color: theme.colors.textPrimary}]}>
            Storage to check
          </Text>
          {unassignedStorage.map((storage, index) => (
            <ListRow
              key={storage.key}
              first={index === 0}
              mono
              title={storage.title}
              line="The wallet cannot find its app."
              disabled={!!activity}
              accessibilityLabel={`${storage.title}. The wallet cannot find its app.`}
              onPress={() => navigation.navigate(ROUTES.APP, {storageKey: storage.key})}
            />
          ))}
        </>
      )}
      <HowConnectingSheet
        visible={howVisible}
        onClose={() => setHowVisible(false)}
        install="An app install"
        app="its app"
        user={null}
        withStorage={false}
      />
    </ManagementPage>
  );
}

/** One app: its installs, then the storage it uses. */
function ConnectedApp({route, navigation, management}) {
  const theme = useOnboardingTheme();
  const {apps, unassignedStorage} = management;
  const {appKey, storageKey} = route.params;
  // A refresh may resolve an unknown app association. Keep the open review
  // attached to the same storage identity when it moves into an app's group.
  const app = apps.find(item =>
    storageKey
      ? item.storage.some(storage => storage.key === storageKey)
      : item.key === appKey,
  );
  const storageIdentities = storageKey
    ? [...(app?.storage || []), ...unassignedStorage].filter(
        item => item.key === storageKey,
      )
    : app?.storage || [];
  const onBack = () => navigation.goBack();

  if (!app && !storageIdentities.length) {
    return (
      <ManagementPage management={management} title="Connected apps" onBack={onBack}>
        <EmptyState icon={AppWindow} title="This app is no longer connected" />
      </ManagementPage>
    );
  }

  return (
    <ManagementPage
      management={management}
      title={app ? app.title : 'Storage to check'}
      sentPrefix={app && !storageKey ? `${app.key}:` : null}
      onBack={onBack}>
      {app && !storageKey && (
        <>
          <Text accessibilityRole="header" style={[theme.typography.titleRow, styles.sectionFirst, {color: theme.colors.textPrimary}]}>
            Installs
          </Text>
          {!app.instances.length && (
            <Text style={[theme.typography.bodySm, styles.rowLine, {color: theme.colors.textSecondary}]}>
              {app.approvalUnknown
                ? 'The wallet could not check its installs. Refresh to try again.'
                : 'No install is connected. Shared storage is managed apart and may remain.'}
            </Text>
          )}
          {app.instances.map((instance, index) => (
            <InstanceRow
              key={instance.key}
              first={index === 0}
              app={app}
              instance={instance}
              management={management}
            />
          ))}
        </>
      )}
      {storageIdentities.length > 0 && (
        <>
          <Text accessibilityRole="header" style={[theme.typography.titleRow, app && !storageKey ? styles.section : styles.sectionFirst, {color: theme.colors.textPrimary}]}>
            Shared storage
          </Text>
          {storageIdentities.map((storage, index) => (
            <StorageRow
              key={storage.key}
              first={index === 0}
              storage={storage}
              management={management}
            />
          ))}
        </>
      )}
      {app && !storageKey && (
        <View style={styles.details}>
          <Text style={[theme.typography.bodySm, {color: theme.colors.textSecondary}]}>
            App VerusID
          </Text>
          <Text selectable style={[styles.mono, MONO, styles.monoRegular, {color: theme.colors.textPrimary}]}>
            {app.appID}
          </Text>
          <Text style={[theme.typography.bodySm, styles.rowLine, {color: theme.colors.textSecondary}]}>
            Network: {networkLabel(app.systemID)}
          </Text>
        </View>
      )}
    </ManagementPage>
  );
}

function InstanceRow({app, instance, management, first}) {
  const theme = useOnboardingTheme();
  const [detailsVisible, setDetailsVisible] = useState(false);
  const {activity, submitted, removeInstance} = management;
  const waiting = !!submitted[instanceRowKey(app, instance)];
  const disabled = !!activity || waiting;
  const users = instance.users.map(user => user.title || user.identityID).join(', ');
  return (
    <View
      style={[styles.actionRow, !first && {borderTopColor: theme.colors.border, borderTopWidth: StyleSheet.hairlineWidth}]}>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityHint="Shows the install's full VerusID"
        activeOpacity={0.72}
        onPress={() => setDetailsVisible(true)}
        style={styles.rowText}>
        <RequestName compact name={instance.title} />
        {waiting ? (
          <StatusBadge label="Waiting for confirmation" tone="warning" style={styles.badge} />
        ) : (
          <Text selectable style={[theme.typography.bodySm, styles.rowLine, {color: theme.colors.textSecondary}]}>
            {`Connected to ${users}${instance.systemID !== app.systemID ? ` on ${networkLabel(instance.systemID)}` : ''}`}
          </Text>
        )}
      </TouchableOpacity>
      <InfoSheet visible={detailsVisible} onClose={() => setDetailsVisible(false)} title={instance.title}>
        <InfoSheetRow label="Install VerusID" value={instance.delegateID} copy valueStyle={MONO} />
        <InfoSheetRow label="Network" value={networkLabel(instance.systemID)} />
        <InfoSheetRow
          label="Connected to"
          value={instance.users.map(user => user.title && user.title !== user.identityID
            ? `${user.title} (${user.identityID})`
            : user.identityID).join('\n')}
        />
      </InfoSheet>
      {!waiting && (
        <TextAction
          accessibilityLabel={`Disconnect ${instance.title}`}
          disabled={disabled}
          onPress={() => removeInstance(app, instance)}>
          Disconnect
        </TextAction>
      )}
    </View>
  );
}

function StorageRow({storage, management, first}) {
  const theme = useOnboardingTheme();
  const {activity, submitted, removeStorage, addStorageToWallet, openStorage} =
    management;
  const {canAdd, canRemove} = storageActions(storage);
  const unavailable = storage.status === STORAGE_ACCESS_STATE.UNAVAILABLE;
  const waiting = !!submitted[storageRowKey(storage)];
  const disabled = !!activity || waiting;
  const managedBy = storage.users.map(user => user.title || user.identityID).join(', ');
  const [detailsVisible, setDetailsVisible] = useState(false);
  return (
    <View
      style={[styles.storageRow, !first && {borderTopColor: theme.colors.border, borderTopWidth: StyleSheet.hairlineWidth}]}>
      <View style={styles.actionRowInner}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityHint="Shows the full storage VerusID"
          activeOpacity={0.72}
          onPress={() => setDetailsVisible(true)}
          style={styles.rowText}>
          <Text style={[theme.typography.titleRow, styles.storageName, {color: theme.colors.textPrimary}]}>
            {storage.title}
          </Text>
          {waiting ? (
            <StatusBadge label="Waiting for confirmation" tone="warning" style={styles.badge} />
          ) : (
            <Text style={[theme.typography.bodySm, styles.rowLine, {color: theme.colors.textSecondary}]}>
              {storageLine(storage)}
            </Text>
          )}
        </TouchableOpacity>
        {canRemove && !waiting && (
          <TextAction
            accessibilityLabel={`Remove access to ${storage.title}`}
            disabled={disabled}
            onPress={() => removeStorage(storage)}>
            Remove access
          </TextAction>
        )}
        {canAdd && !waiting && (
          <TextAction disabled={disabled} onPress={() => addStorageToWallet(storage)}>
            Add to wallet
          </TextAction>
        )}
      </View>
      {!!storage.recordProblem && (
        <Text style={[theme.typography.bodySm, styles.rowLine, {color: theme.colors.textSecondary}]}>
          {storage.recordProblem}
        </Text>
      )}
      {!!storage.partialAuthorizationJobIds?.length && (canAdd || canRemove) && (
        <Text style={[theme.typography.bodySm, styles.rowLine, {color: theme.colors.textSecondary}]}>
          {partialStorageNotice}
        </Text>
      )}
      {!!managedBy && (
        <Text selectable style={[theme.typography.bodySm, styles.rowLine, {color: theme.colors.textSecondary}]}>
          {`Managed by ${managedBy} on ${networkLabel(storage.storageSystemID)}`}
        </Text>
      )}
      <InfoSheet visible={detailsVisible} onClose={() => setDetailsVisible(false)} title="Shared storage">
        <InfoSheetRow label="Storage VerusID" value={storage.storageID} copy valueStyle={MONO} />
        <InfoSheetRow label="Network" value={networkLabel(storage.storageSystemID)} />
        {storage.users.length > 0 && (
          <InfoSheetRow
            label="Managed by"
            value={storage.users.map(user => user.title && user.title !== user.identityID
              ? `${user.title} (${user.identityID})`
              : user.identityID).join('\n')}
          />
        )}
      </InfoSheet>
      <View style={styles.rowActions}>
        <TextAction size="small" disabled={!!activity} onPress={() => openStorage(storage)}>
          {canAdd || canRemove ? 'Manage VerusID' : 'View VerusID'}
        </TextAction>
        {unavailable && (
          <TextAction size="small" disabled={!!activity} onPress={management.refresh}>
            Refresh
          </TextAction>
        )}
      </View>
    </View>
  );
}

export default function ConnectedApps(props) {
  return (
    <OnboardingThemeProvider>
      <ConnectedAppsContent {...props} />
    </OnboardingThemeProvider>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1},
  content: {paddingHorizontal: 20, paddingBottom: 40},
  notice: {marginBottom: 12},
  sentTx: {marginTop: 12},
  sentTxRow: {minHeight: 40, flexDirection: 'row', alignItems: 'center'},
  sentTxid: {minWidth: 0, flex: 1, marginRight: 8},
  refresh: {alignSelf: 'flex-start', marginTop: 12},
  section: {marginTop: 32, marginBottom: 4},
  sectionFirst: {marginTop: 8, marginBottom: 4},
  listRow: {flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 68, paddingVertical: 12},
  actionRow: {flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 68, paddingVertical: 12},
  storageRow: {paddingVertical: 12},
  actionRowInner: {flexDirection: 'row', alignItems: 'center', gap: 12},
  rowText: {flex: 1, minWidth: 0},
  rowLine: {marginTop: 2},
  rowActions: {flexDirection: 'row', gap: 16},
  badge: {alignSelf: 'flex-start', marginTop: 6},
  mono: {fontSize: 15, lineHeight: 22, fontWeight: '700'},
  monoRegular: {fontWeight: '400'},
  // Regular weight on both platforms: Android picks the weight from fontFamily.
  storageName: fontStyle('regular'),
  emptyHint: {textAlign: 'center', marginTop: 12, paddingHorizontal: 12},
  emptyAction: {alignSelf: 'center', marginTop: 8},
  details: {marginTop: 32},
  perUser: {marginTop: 12},
  perUserAction: {alignSelf: 'flex-start'},
});
