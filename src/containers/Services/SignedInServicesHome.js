import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ScrollView, StyleSheet, Text, TouchableOpacity, View} from 'react-native';
import {useFocusEffect} from '@react-navigation/native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {AppWindow, BookUser, Gift} from 'lucide-react-native';
import {useSelector} from 'react-redux';
import signedInCopy from '../../copy/signedIn';
import {useOnboardingTheme} from '../../theme/onboarding';
import {loadAddressBook} from '../../utils/addressBook/addressBook';
import {requestServiceStoredData} from '../../utils/auth/authBox';
import {
  CONNECTED_APPS_SERVICE_ID,
  GIFT_CARD_SERVICE_ID,
  VERUSID_SERVICE_ID,
} from '../../utils/constants/services';
import {isExperimentalGenericRequestsEnabled} from '../../utils/deeplink/experimentalDeeplinks';
import {hasLocalConnectedAppsState} from './ServicesOverview/ServicesOverview';
import {normalizeGiftCardServiceData} from '../../utils/giftCard/giftCard';
import {useAuthorizationIdentities} from '../../hooks/useAuthorizationIdentities';
import {getAppEncryptionSessionKey} from '../../utils/deeplink/appEncryptionSession';
import {captureAuthorizationContext} from '../../utils/appAuthorization/jobs';
import {invalidateConnectedApps, loadConnectedApps} from '../../utils/appAuthorization/connectedApps';

const GRID_COLUMNS = 2;
const TILE_ICON_SIZE = 24;

// Same source as GiftCardService: the stored service data, normalized.
const loadGiftCardCount = async () => {
  const serviceData = normalizeGiftCardServiceData(
    await requestServiceStoredData(GIFT_CARD_SERVICE_ID),
  );
  return Object.keys(serviceData.cards).length;
};

const loadAddressCount = async () => (await loadAddressBook()).length;

// Lead developer's availability rule (ServicesOverview): Connected Apps shows
// with Experimental deeplinks on, or while the profile still has approvals,
// storage or unfinished jobs to manage. It reads local state only.
const useConnectedAppsAvailable = () => {
  const accountHash = useSelector(
    state => state.authentication.activeAccount?.accountHash,
  );
  const experimentalRequestsEnabled = useSelector(
    isExperimentalGenericRequestsEnabled,
  );
  const hasAuthorizationJobs = useSelector(state =>
    Object.values(state.channelStore_verusid?.authorizationJobs || {}).some(
      job => job?.accountHash === accountHash,
    ),
  );
  const verusIdServiceData = useSelector(
    state => state.services?.stored?.[VERUSID_SERVICE_ID],
  );
  const loadLocalState = useCallback(async () => {
    try {
      return hasLocalConnectedAppsState(
        await requestServiceStoredData(VERUSID_SERVICE_ID),
        accountHash,
      );
    } catch (_) {
      return false;
    }
    // The stored service data is a dependency so a change reloads the state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountHash, verusIdServiceData]);
  const hasLocalConnectedApps = useFocusedCount(loadLocalState);

  return {
    available:
      experimentalRequestsEnabled ||
      hasAuthorizationJobs ||
      hasLocalConnectedApps === true,
    // Redesign 2026-12-09: only local state can hold a connected app.
    hasLocalConnectedApps,
  };
};

// Redesign 2026-12-09 (board r8-01/r8-02): the Connected apps tile always
// shows. Its line counts the apps with the lead developer's inventory read
// (cached for a minute and shared with Connected apps), the same read the
// manager makes. A linked VerusID can hold approvals without local records.
const useConnectedAppsCount = hasLocalConnectedApps => {
  const sessionKey = useSelector(state => getAppEncryptionSessionKey(state, null));
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const context = useMemo(
    () =>
      captureAuthorizationContext({
        assertActive: () => {
          if (!mounted.current) {
            throw Object.assign(new Error('Services closed.'), {code: 'SESSION_CHANGED'});
          }
        },
      }),
    [sessionKey],
  );
  const identities = useAuthorizationIdentities(context, 0, true);
  const [count, setCount] = useState(null);
  // The engine keeps the inventory for a minute. Coming back to Services drops
  // that copy so a connect or disconnect confirmed elsewhere shows at once; the
  // old count stays on screen until the new one arrives.
  const [focusReads, setFocusReads] = useState(0);
  useFocusEffect(
    useCallback(() => {
      invalidateConnectedApps();
      setFocusReads(reads => reads + 1);
    }, []),
  );
  useEffect(() => {
    // A new session or inventory starts unknown, never with an old count.
    setCount(null);
  }, [context, hasLocalConnectedApps, identities]);
  useEffect(() => {
    if (hasLocalConnectedApps == null) return undefined;
    // Without linked VerusIDs or local records there is nothing to count.
    // With local records the inventory is still being read.
    if (!identities.length) {
      if (hasLocalConnectedApps === false) setCount(0);
      return undefined;
    }
    let active = true;
    loadConnectedApps(identities, context)
      .then(result => {
        // A partial read leaves the count unknown, as the manager shows.
        if (active) setCount(result.errors?.length ? null : result.apps.length);
      })
      .catch(() => {
        if (active) setCount(null);
      });
    return () => {
      active = false;
    };
  }, [context, focusReads, hasLocalConnectedApps, identities]);
  return count;
};

const getConnectedAppsLine = count => {
  if (count == null) return null;
  if (count === 0) return 'Connect your apps';
  return count === 1 ? '1 app' : `${count} apps`;
};

// The count stays null until the first load ends, so a tile does not show its
// purpose line and then change to a count.
const useFocusedCount = loadCount => {
  const [count, setCount] = useState(null);

  const refreshCount = useCallback(() => {
    let active = true;
    loadCount()
      .then(nextCount => {
        if (active) setCount(nextCount);
      })
      .catch(() => {
        if (active) setCount(0);
      });
    return () => {
      active = false;
    };
  }, [loadCount]);

  useEffect(refreshCount, [refreshCount]);
  useFocusEffect(refreshCount);

  return count;
};

const getGiftCardLine = count => {
  if (count == null) return null;
  if (count === 0) return signedInCopy.services.giftCardsPurpose;
  return count === 1 ? '1 card' : `${count} cards`;
};

const getAddressBookLine = count => {
  if (count == null) return null;
  return count > 0
    ? `${count} saved`
    : signedInCopy.services.addressBookPurpose;
};

const ServiceTile = ({Icon, line, onPress, theme, title}) => (
  <TouchableOpacity
    accessibilityLabel={line ? `${title}. ${line}` : title}
    accessibilityRole="button"
    activeOpacity={0.8}
    onPress={onPress}
    style={[styles.tile, {backgroundColor: theme.colors.surfaceMuted}]}>
    <Icon
      color={theme.isDark ? theme.colors.textPrimary : theme.colors.primary}
      size={TILE_ICON_SIZE}
    />
    <View style={styles.tileText}>
      <Text
        style={[theme.typography.titleRow, {color: theme.colors.textPrimary}]}>
        {title}
      </Text>
      <Text
        style={[
          theme.typography.caption,
          {
            minHeight: theme.typography.caption.lineHeight,
            color: theme.colors.textSecondary,
          },
        ]}>
        {line}
      </Text>
    </View>
  </TouchableOpacity>
);

const SignedInServicesHome = ({navigation}) => {
  const theme = useOnboardingTheme();
  const insets = useSafeAreaInsets();
  const giftCardCount = useFocusedCount(loadGiftCardCount);
  const addressCount = useFocusedCount(loadAddressCount);
  const {hasLocalConnectedApps} = useConnectedAppsAvailable();
  const connectedAppsCount = useConnectedAppsCount(hasLocalConnectedApps);

  const services = [
    {
      key: 'gift-cards',
      title: signedInCopy.services.giftCards,
      Icon: Gift,
      line: getGiftCardLine(giftCardCount),
      onPress: () =>
        navigation.navigate('Service', {service: GIFT_CARD_SERVICE_ID}),
    },
    {
      key: 'address-book',
      title: signedInCopy.services.addressBook,
      Icon: BookUser,
      line: getAddressBookLine(addressCount),
      onPress: () => navigation.navigate('AddressBook'),
    },
    {
      key: 'connected-apps',
      title: 'Connected apps',
      Icon: AppWindow,
      line: getConnectedAppsLine(connectedAppsCount),
      onPress: () =>
        navigation.navigate('Service', {
          service: CONNECTED_APPS_SERVICE_ID,
        }),
    },
  ];
  const rows = [];
  for (let index = 0; index < services.length; index += GRID_COLUMNS) {
    rows.push(services.slice(index, index + GRID_COLUMNS));
  }

  // The tab mounts hidden after sign-in, where a native SafeAreaView measures
  // no top inset until its first visit; context insets are known up front.
  return (
    <View
      style={[
        styles.screen,
        {
          backgroundColor: theme.colors.background,
          paddingTop: insets.top,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        },
      ]}>
      <View style={[styles.header, {backgroundColor: theme.colors.background}]}>
        <Text
          style={[
            theme.typography.headlineMd,
            {color: theme.colors.textPrimary},
          ]}>
          {signedInCopy.services.title}
        </Text>
      </View>
      <ScrollView contentContainerStyle={styles.grid}>
        {rows.map(row => (
          <View key={row[0].key} style={styles.gridRow}>
            {row.map(service => (
              <ServiceTile
                key={service.key}
                Icon={service.Icon}
                line={service.line}
                onPress={service.onPress}
                theme={theme}
                title={service.title}
              />
            ))}
            {row.length < GRID_COLUMNS ? (
              <View style={styles.gridFiller} />
            ) : null}
          </View>
        ))}
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  screen: {flex: 1},
  header: {paddingHorizontal: 20, paddingTop: 12, paddingBottom: 16},
  grid: {
    paddingHorizontal: 20,
    paddingTop: 6,
    paddingBottom: 32,
    gap: 12,
  },
  gridRow: {
    flexDirection: 'row',
    gap: 12,
  },
  // The filler takes the tile's padding too: flex-basis 0 still counts padding,
  // so a bare filler made the lone tile wider than the tiles of a full row.
  gridFiller: {flex: 1, padding: 16},
  tile: {
    flex: 1,
    minHeight: 140,
    padding: 16,
    borderRadius: 18,
    justifyContent: 'space-between',
  },
  tileText: {paddingTop: 18},
});

export default SignedInServicesHome;
