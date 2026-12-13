import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Alert, View} from 'react-native';
import {ActivityIndicator, List, Text} from 'react-native-paper';
import {createStackNavigator} from '@react-navigation/stack';
import {HeaderBackButton} from '@react-navigation/elements';
import {useSelector} from 'react-redux';
import VerusIdDetailsModal from '../../../components/VerusIdDetailsModal/VerusIdDetailsModal';
import Colors from '../../../globals/colors';
import {
  ActionButton,
  DetailRow,
  Disclosure,
  RegistrationPage as AuthorizationPage,
  registrationStyles,
} from '../../Services/ServiceComponents/VerusIdService/IdentityRegistration/RegistrationComponents';
import {useAuthorizationIdentities} from '../../../hooks/useAuthorizationIdentities';
import {useGuardedAction} from '../../../hooks/useGuardedAction';
import {CoinDirectory} from '../../../utils/CoinData/CoinDirectory';
import {getAppEncryptionSessionKey} from '../../../utils/deeplink/appEncryptionSession';
import {defaultHeaderOptions} from '../../../utils/navigation/header';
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
const partialStorageNotice =
  'Taking back this storage stops its pending app authorization. An approval transaction already submitted can still confirm.';
const STORAGE_STATUS_LABELS = {
  [STORAGE_ACCESS_STATE.SHARED]: 'Storage access remains',
  [STORAGE_ACCESS_STATE.WALLET_ONLY]: 'App access removed',
  [STORAGE_ACCESS_STATE.NEEDS_RECOVERY]: 'Wallet cannot manage this identity',
  [STORAGE_ACCESS_STATE.UNAVAILABLE]: 'Unable to check storage access',
};
const ROUTES = {APPS: 'ConnectedApps', APP: 'ConnectedApp'};
const listStyle = [registrationStyles.card, {padding: 0, gap: 0, overflow: 'hidden'}];
const removalLabel = {color: '#B00020'};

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

/** One inventory stays mounted as people move from the list to an app. */
export default function LinkedAppInstances({navigation}) {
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
  const [label, setLabel] = useState('Loading connected apps…');
  const [message, setMessage] = useState(null);
  const [submitted, setSubmitted] = useState({});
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
          'Unable to update app access. Please refresh and try again.',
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
      setLabel('Loading connected apps…');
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
          setMessage('Removal cancelled. Nothing was sent.');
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
    Alert.alert(
      'Revoke this app instance?',
      `${instance.title} on ${networkLabel(instance.systemID)} will no longer be approved to represent ${app.title} on ${networkLabel(app.systemID)} in wallet requests${users.length < instance.users.length ? ` for ${users.map(user => user.title).join(', ')}` : ''}. Other instances stay approved. Shared storage access is managed separately.`,
      [
        {text: 'Cancel', style: 'cancel'},
        {
          text: 'Revoke instance',
          style: 'destructive',
          onPress: () =>
            act(
              key,
              instance,
              'Revoking app instance…',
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
              result =>
                `Revocation submitted (${result.txid}). The instance stays listed until it confirms; refresh to check.`,
            ),
        },
      ],
    );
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
    Alert.alert(
      'Remove app access?',
      `${storage.title} on ${networkLabel(storage.storageSystemID)} will become fully controlled by your wallet. All apps using this storage will lose signing access, and approvals that depend on it will be removed. After the removal confirms, add the identity to your wallet here. Previously shared data cannot be taken back.${storage.partialAuthorizationJobIds?.length ? ' ' + partialStorageNotice : ''}`,
      [
        {text: 'Cancel', style: 'cancel'},
        {
          text: 'Remove app access',
          style: 'destructive',
          onPress: () =>
            act(
              key,
              storage,
              'Removing storage access…',
              () =>
                removeAccess(
                  users[0],
                  storageSelection(storage),
                  storageOptions(storage, users),
                ),
              result =>
                `Removal submitted (${result.sent
                  .map(item => item.txid)
                  .join(', ')}). After it confirms, refresh and choose Add to wallet.`,
            ),
        },
      ],
    );
  };

  const addStorageToWallet = storage => {
    if (!storage.users.length) return;
    // This action only links an identity after a fresh ownership check. It
    // never falls back to submitting a removal transaction if access changed.
    const add = () =>
      act(
        storageRowKey(storage),
        storage,
        'Adding identity to wallet…',
        () =>
          addAuthorizationStorageToWallet(
            storage.users[0],
            storageSelection(storage),
            storageOptions(storage, storage.users),
          ),
        () =>
          'The identity is now linked to your wallet. No transaction was needed.',
      );
    if (!storage.partialAuthorizationJobIds?.length) return add();
    Alert.alert('Add storage and stop authorization?', partialStorageNotice, [
      {text: 'Cancel', style: 'cancel'},
      {text: 'Add to wallet', onPress: add},
    ]);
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
        navigation.navigate('SignedInStack', {
          screen: 'MainStack',
          params: {
            screen: 'Home',
            params: {
              screen: 'ServicesHome',
              params: {screen: 'IdentityManagement', params},
            },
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
        screenOptions={props => ({
          ...defaultHeaderOptions(props),
          headerBackTitleVisible: false,
          headerRight: () => null,
        })}>
        <Stack.Screen
          name={ROUTES.APPS}
          options={{
            title: 'Connected Apps',
            headerLeft: navigation.canGoBack?.()
              ? props => (
                  <HeaderBackButton
                    {...props}
                    onPress={() => navigation.goBack()}
                  />
                )
              : undefined,
          }}>
          {props => <ConnectedAppsList {...props} management={management} />}
        </Stack.Screen>
        <Stack.Screen name={ROUTES.APP} options={{title: 'App access'}}>
          {props => <ConnectedApp {...props} management={management} />}
        </Stack.Screen>
      </Stack.Navigator>
      {storageDetails && <VerusIdDetailsModal {...storageDetails} />}
    </>
  );
}

/** Reuse registration's errors, scroll-to-error behavior and pull-to-refresh. */
function ManagementPage({management, children}) {
  const {activity, error, message, refresh} = management;
  return (
    <AuthorizationPage
      error={error}
      refreshing={!!activity}
      onRefresh={refresh}
      refreshLabel="Refresh app access">
      {activity && (
        <View style={registrationStyles.row} accessibilityState={{busy: true}}>
          <ActivityIndicator color={Colors.primaryColor} accessible={false} />
          <Text
            accessibilityLiveRegion="polite"
            style={registrationStyles.muted}>
            {activity}
          </Text>
        </View>
      )}
      {message && (
        <View style={registrationStyles.notice}>
          <Text
            selectable
            accessibilityLiveRegion="polite"
            style={registrationStyles.body}>
            {message}
          </Text>
        </View>
      )}
      {children}
      {(error || message) && (
        <ActionButton secondary disabled={!!activity} onPress={refresh}>
          Refresh
        </ActionButton>
      )}
    </AuthorizationPage>
  );
}

function appApprovalLabel(app) {
  if (!app.instances.length) {
    return app.approvalUnknown
      ? 'Approval status unavailable'
      : 'No active approval';
  }
  return `${app.instances.length} app ${
    app.instances.length === 1 ? 'instance' : 'instances'
  }`;
}

function ConnectedAppsList({navigation, management}) {
  const {apps, unassignedStorage, activity, error} = management;
  return (
    <ManagementPage management={management}>
      <Text accessibilityRole="header" style={registrationStyles.title}>
        Connected Apps
      </Text>
      <Text style={registrationStyles.body}>
        Manage the apps you have connected to this wallet.
      </Text>
      {apps.length > 0 ? (
        <View style={listStyle}>
          {apps.map(app => (
            <List.Item
              key={app.key}
              title={app.title}
              titleStyle={registrationStyles.subtitle}
              titleNumberOfLines={2}
              description={`${networkLabel(app.systemID)} · ${appApprovalLabel(app)}${
                app.storage.length
                  ? ` · ${app.storage.length} storage ${
                      app.storage.length === 1 ? 'identity' : 'identities'
                    }`
                  : ''
              }`}
              descriptionStyle={registrationStyles.muted}
              descriptionNumberOfLines={2}
              accessibilityRole="button"
              accessibilityLabel={`Manage ${app.title}`}
              accessibilityHint="Shows this app’s authorized instances and storage identities."
              disabled={!!activity}
              right={props => <List.Icon {...props} icon="chevron-right" />}
              onPress={() => navigation.navigate(ROUTES.APP, {appKey: app.key})}
            />
          ))}
        </View>
      ) : !activity && !error && !unassignedStorage.length ? (
        <Text style={registrationStyles.muted}>
          No connected apps. Apps appear here after you approve an authorization
          request.
        </Text>
      ) : null}
      {unassignedStorage.length > 0 && (
        <>
          <Text accessibilityRole="header" style={registrationStyles.subtitle}>
            Storage to review
          </Text>
          <Text style={registrationStyles.body}>
            These storage identities are saved in this wallet, but their app
            information is unavailable. Open one to review its access.
          </Text>
          <View style={listStyle}>
            {unassignedStorage.map(storage => (
              <List.Item
                key={storage.key}
                title={storage.title}
                titleStyle={registrationStyles.subtitle}
                titleNumberOfLines={2}
                description={`${networkLabel(storage.storageSystemID)} · ${STORAGE_STATUS_LABELS[storage.status]}`}
                descriptionStyle={registrationStyles.muted}
                descriptionNumberOfLines={2}
                accessibilityRole="button"
                disabled={!!activity}
                right={props => <List.Icon {...props} icon="chevron-right" />}
                onPress={() =>
                  navigation.navigate(ROUTES.APP, {storageKey: storage.key})
                }
              />
            ))}
          </View>
        </>
      )}
    </ManagementPage>
  );
}

// With several approving identities an action covers them all or none. Each
// identity can also be handled alone when another one cannot be read.
function PerIdentityActions({users, verb, disabled, onPress}) {
  if (users.length < 2) return null;
  return users.map(user => (
    <ActionButton
      key={`${user.systemID}:${user.identityID}`}
      secondary
      disabled={disabled}
      accessibilityLabel={`${verb} for ${user.title || user.identityID} only`}
      onPress={() => onPress([user])}>
      <Text style={[registrationStyles.buttonLabel, removalLabel]}>
        {verb} for {user.title || user.identityID} only
      </Text>
    </ActionButton>
  ));
}

const SubmittedNote = () => (
  <Text accessibilityLiveRegion="polite" style={registrationStyles.muted}>
    Submitted. Refresh after it confirms.
  </Text>
);

/** One app: its authorized instances, then the storage it uses. */
function ConnectedApp({route, management}) {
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

  if (!app && !storageIdentities.length) {
    return (
      <ManagementPage management={management}>
        <Text style={registrationStyles.body}>
          This app no longer has connected access.
        </Text>
      </ManagementPage>
    );
  }

  return (
    <ManagementPage management={management}>
      <Text accessibilityRole="header" style={registrationStyles.title}>
        {app ? app.title : 'Storage to review'}
      </Text>
      {app && !storageKey && (
        <>
          <Text accessibilityRole="header" style={registrationStyles.subtitle}>
            App instances
          </Text>
          {app.instances.length ? (
            <Text style={registrationStyles.body}>
              These instances represent {app.title} when they send requests to
              your wallet.
            </Text>
          ) : (
            <Text style={registrationStyles.body}>
              {app.approvalUnknown
                ? 'Unable to check app approvals. Refresh to try again.'
                : 'No app instances are approved to represent this app. Storage access is managed separately and may still remain.'}
            </Text>
          )}
          {app.instances.map(instance => (
            <InstanceCard
              key={instance.key}
              app={app}
              instance={instance}
              management={management}
            />
          ))}
          <Disclosure title="App details">
            <DetailRow label="App identity">{app.appID}</DetailRow>
            <DetailRow label="Network">{networkLabel(app.systemID)}</DetailRow>
          </Disclosure>
        </>
      )}
      {storageIdentities.length > 0 && (
        <>
          <Text accessibilityRole="header" style={registrationStyles.subtitle}>
            Storage identities
          </Text>
          <Text style={registrationStyles.body}>
            {app
              ? `Storage used with ${app.title}. App approvals and storage access are managed separately.`
              : 'Review this identity’s access before adding it to your wallet.'}
          </Text>
          {storageIdentities.map(storage => (
            <StorageCard
              key={storage.key}
              storage={storage}
              management={management}
            />
          ))}
        </>
      )}
    </ManagementPage>
  );
}

function InstanceCard({app, instance, management}) {
  const {activity, submitted, removeInstance} = management;
  const waiting = !!submitted[instanceRowKey(app, instance)];
  const disabled = !!activity || waiting;
  return (
    <View style={registrationStyles.card}>
      <Text selectable style={registrationStyles.subtitle}>
        {instance.title}
      </Text>
      <Text style={registrationStyles.muted}>
        {networkLabel(instance.systemID)}
      </Text>
      <Disclosure title="Instance details">
        <DetailRow label="Delegate identity">{instance.delegateID}</DetailRow>
        <DetailRow label="Approved by">
          {instance.users.map(user => user.title || user.identityID).join('\n')}
        </DetailRow>
      </Disclosure>
      {waiting && <SubmittedNote />}
      <ActionButton
        secondary
        accessibilityLabel={`Revoke ${instance.title}`}
        disabled={disabled}
        onPress={() => removeInstance(app, instance)}>
        <Text style={[registrationStyles.buttonLabel, removalLabel]}>
          Revoke instance
        </Text>
      </ActionButton>
      <PerIdentityActions
        users={instance.users}
        verb="Revoke"
        disabled={disabled}
        onPress={users => removeInstance(app, instance, users)}
      />
    </View>
  );
}

function StorageCard({storage, management}) {
  const {activity, submitted, removeStorage, addStorageToWallet, openStorage} =
    management;
  const {walletOnly, hasOwner, canAdd, canRemove} = storageActions(storage);
  const unavailable = storage.status === STORAGE_ACCESS_STATE.UNAVAILABLE;
  const waiting = !!submitted[storageRowKey(storage)];
  const disabled = !!activity || waiting;
  return (
    <View style={registrationStyles.card}>
      <Text selectable style={registrationStyles.subtitle}>
        {storage.title}
      </Text>
      <Text style={registrationStyles.subtitle}>
        {networkLabel(storage.storageSystemID)} ·{' '}
        {STORAGE_STATUS_LABELS[storage.status]}
      </Text>
      <Text style={registrationStyles.body}>
        {unavailable
          ? 'Refresh to check storage access, or view the identity to inspect its current ownership.'
          : storage.status === STORAGE_ACCESS_STATE.NEEDS_RECOVERY
          ? 'This wallet cannot currently take full control of this identity. View its signing keys and recovery identity to find which wallet can manage it.'
          : !hasOwner
          ? 'The managing user identity could not be found in this wallet. View the identity’s signing keys to find the wallet that manages it.'
          : canAdd
          ? 'Only your wallet can sign for this identity. Add it to your wallet without a transaction or fee.'
          : walletOnly
          ? 'Only your wallet can sign for this identity. Remove the remaining app records to add it to your wallet.'
          : 'Other keys can still sign for this identity, even if its app approval was revoked. Remove app access to take full ownership, then add it to your wallet.'}
      </Text>
      {!!storage.recordProblem && (
        <Text style={registrationStyles.body}>{storage.recordProblem}</Text>
      )}
      {!!storage.partialAuthorizationJobIds?.length && (canAdd || canRemove) && (
        <Text style={registrationStyles.body}>{partialStorageNotice}</Text>
      )}
      <Disclosure title="Storage details">
        <DetailRow label="Storage identity">{storage.storageID}</DetailRow>
        {hasOwner && (
          <DetailRow label="Managed by">
            {storage.users.map(user => user.title || user.identityID).join('\n')}
          </DetailRow>
        )}
      </Disclosure>
      {waiting && <SubmittedNote />}
      {canRemove && (
        <>
          <ActionButton
            secondary
            accessibilityLabel={`Remove app access to ${storage.title}`}
            disabled={disabled}
            onPress={() => removeStorage(storage)}>
            <Text style={[registrationStyles.buttonLabel, removalLabel]}>
              Remove app access
            </Text>
          </ActionButton>
          <PerIdentityActions
            users={storage.users}
            verb="Remove"
            disabled={disabled}
            onPress={users => removeStorage(storage, users)}
          />
        </>
      )}
      {canAdd && (
        <ActionButton
          disabled={disabled}
          onPress={() => addStorageToWallet(storage)}>
          Add to wallet
        </ActionButton>
      )}
      {unavailable && (
        <ActionButton secondary disabled={!!activity} onPress={management.refresh}>
          Refresh
        </ActionButton>
      )}
      <ActionButton
        secondary
        disabled={!!activity}
        onPress={() => openStorage(storage)}>
        {canAdd || canRemove ? 'Manage identity' : 'View identity'}
      </ActionButton>
    </View>
  );
}
