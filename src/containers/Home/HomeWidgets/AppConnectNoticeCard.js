/*
  AppConnectNoticeCard
  - 2026-12-09: The Home card of a saved Connect request (app authorization),
    redesigned from the approved boards r7-03, r7-04 and r7-06. It draws the
    lead developer's authorization notices (utils/appAuthorization/
    notifications.js) in the shared Home notification card form. His notice
    action opens the request; the close icon of a confirmed request runs his
    cancel ("close without notifying the app") after a confirmation sheet.
*/
import React, {useEffect, useRef, useState} from 'react';
import {Text, TouchableOpacity, View} from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import AcknowledgeSheet from '../../../components/AcknowledgeSheet';
import AppButton from '../../../components/AppButton';
import {createAlert} from '../../../actions/actions/alert/dispatchers/alert';
import {AUTHORIZATION_STATUS} from '../../../utils/appAuthorization/constants';
import {captureAuthorizationContext} from '../../../utils/appAuthorization/jobs';
import {cancelAuthorization} from '../../../utils/appAuthorization/workflow';
import {getIdentity} from '../../../utils/api/channels/verusid/requests/getIdentity';
import {convertFqnToDisplayFormat} from '../../../utils/fullyqualifiedname';

const {REVIEW, WAITING, CONFIRMED, EXPIRED} = AUTHORIZATION_STATUS;

// The job summary names the install by its address only. Read its name once
// per install; the card says "This install" until the name is known.
const installNames = new Map();
const useInstallName = (systemId, delegateId) => {
  const key = `${systemId}:${delegateId}`;
  const [name, setName] = useState(installNames.get(key) || null);
  useEffect(() => {
    let active = true;
    if (!systemId || !delegateId || installNames.has(key)) return undefined;
    getIdentity(systemId, delegateId)
      .then(response => {
        const fqn = response?.result?.fullyqualifiedname;
        if (!fqn) return;
        const display = convertFqnToDisplayFormat(fqn);
        installNames.set(key, display);
        if (active) setName(display);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [key, systemId, delegateId]);
  return name;
};

const COPY = {
  [REVIEW]: {rest: 'is ready to continue.', action: 'Continue'},
  [WAITING]: {rest: 'connects after one block.', action: null},
  [CONFIRMED]: {rest: 'is connected. Send the answer to the app.', action: 'Notify app'},
  [EXPIRED]: {rest: 'needs attention. The request expired.', action: 'Review request'},
};

const AppConnectNoticeCard = ({notice, job, theme, styles, navigation, dispatch, spaced}) => {
  const name = useInstallName(job?.systemId, job?.delegateId);
  const [closeSheet, setCloseSheet] = useState(false);
  const [closing, setClosing] = useState(false);
  const mounted = useRef(true);
  // The wallet session is read when the sheet opens, so a confirmation that
  // lands after a wallet change stops at the engine's session check.
  const closeContext = useRef(null);
  useEffect(() => () => {
    mounted.current = false;
  }, []);
  const status = job?.status;
  const copy = COPY[status] || COPY[REVIEW];
  const install = name || 'This install';
  const canClose = status === CONFIRMED;

  const openClose = () => {
    closeContext.current = {
      jobId: notice.jobId,
      context: captureAuthorizationContext({
        assertActive: () => {
          if (!mounted.current) {
            throw Object.assign(new Error('Home closed.'), {code: 'SESSION_CHANGED'});
          }
        },
      }),
    };
    setCloseSheet(true);
  };

  const closeRequest = () => {
    const target = closeContext.current;
    closeContext.current = null;
    if (closing || !target || target.jobId !== notice.jobId) return;
    setClosing(true);
    // His cancel at CONFIRMED keeps the confirmed connection and drops only
    // the answer. A changed wallet stops it at its next check.
    cancelAuthorization(target.jobId, target.context)
      .catch(failure => {
        if (failure?.code === 'SESSION_CHANGED') return;
        createAlert('Request not closed', 'The wallet could not close this request. Try again.');
      })
      .finally(() => {
        if (mounted.current) setClosing(false);
      });
  };

  return (
    <View
      style={[
        styles.card,
        !canClose && styles.cardWithoutDismiss,
        spaced && styles.cardSpacing,
        {backgroundColor: theme.colors.surfaceMuted},
      ]}>
      <View style={styles.topRow}>
        <Text
          accessibilityHint={copy.action ? notice.accessibilityHint : undefined}
          style={[theme.typography.bodySm, styles.title, {color: theme.colors.textPrimary}]}>
          <Text style={styles.highlight}>{install}</Text>
          {` ${copy.rest}`}
        </Text>
        {canClose && (
          <TouchableOpacity
            accessibilityLabel="Close request"
            accessibilityRole="button"
            disabled={closing}
            onPress={openClose}
            style={styles.dismissButton}>
            <MaterialCommunityIcons color={theme.colors.textSubtle} name="close" size={18} />
          </TouchableOpacity>
        )}
      </View>
      {!!copy.action && (
        <AppButton
          buttonColor={theme.colors.surface}
          compact
          disabled={closing}
          height={32}
          preserveHeightOnSmallWindow
          labelStyle={[theme.typography.labelSm, styles.actionLabel]}
          onPress={() => notice.onAction({navigation, dispatch})}
          style={styles.action}
          themeMode={theme.mode}
          variant="secondary">
          {copy.action}
        </AppButton>
      )}
      <AcknowledgeSheet
        visible={closeSheet}
        title="Close this request?"
        message={`The app does not get the answer. ${install} stays connected until you disconnect it.`}
        confirmLabel="Close request"
        dismissLabel="Not now"
        onClose={() => setCloseSheet(false)}
        onAcknowledged={closeRequest}
      />
    </View>
  );
};

export default AppConnectNoticeCard;
