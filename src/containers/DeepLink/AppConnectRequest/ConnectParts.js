/*
  Connect app (app authorization) parts, redesigned 2026-12-09 from the
  approved boards in the app-auth handoff. They compose the shared sheet,
  button and row primitives; the request logic stays in AppConnectRequest.
*/
import React, {useMemo} from 'react';
import {ActivityIndicator, Platform, StyleSheet, Text, TouchableOpacity, View} from 'react-native';
import {ChevronDown, ChevronRight, CircleAlert} from 'lucide-react-native';
import AppButton from '../../../components/AppButton';
import BottomSheetModal from '../../../components/BottomSheetModal';
import InfoSheet from '../../../components/InfoSheet';
import NeutralCheckMark from '../../../components/NeutralCheckMark';
import AnimatedSuccessCheckmark from '../../../components/AnimatedSuccessCheckmark';
import SheetScrollView from '../../../components/SheetScrollView';
import TextAction from '../../../components/TextAction';
import {createAcknowledgeSheetStyles} from '../../../components/AcknowledgeSheet';
import {createSignedOutSheetStyles} from '../../../styles';
import {useOnboardingTheme} from '../../../theme/onboarding';
import {withNameBreaks} from '../../../utils/fullyqualifiedname';

// The footer notice of the request review: one muted box, one icon, one line.
export const ConnectNotice = ({children, tone = 'warning', accessibilityLiveRegion}) => {
  const theme = useOnboardingTheme();
  const color = tone === 'danger'
    ? theme.colors.dangerText
    : tone === 'neutral'
    ? theme.colors.textSecondary
    : theme.colors.warningText;
  return (
    <View
      accessible
      accessibilityRole={tone === 'danger' ? 'alert' : undefined}
      accessibilityLiveRegion={accessibilityLiveRegion}
      style={[styles.notice, {backgroundColor: theme.colors.surfaceMuted}]}>
      <CircleAlert size={19} strokeWidth={2} color={color} />
      <Text style={[styles.noticeText, {color: theme.colors.textPrimary}]}>
        {children}
      </Text>
    </View>
  );
};

// A review row: a title, one line, an optional identifier, and a chevron
// when it opens a sheet.
export const ConnectRow = ({
  title,
  line,
  identifier,
  onPress,
  disabled,
  accessibilityLabel,
  accessibilityHint,
}) => {
  const theme = useOnboardingTheme();
  const Row = onPress ? TouchableOpacity : View;
  return (
    <Row
      accessible
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={accessibilityLabel ||
        [title, line, identifier].filter(Boolean).join('. ')}
      accessibilityHint={accessibilityHint}
      accessibilityState={onPress ? {disabled: !!disabled} : undefined}
      activeOpacity={0.72}
      disabled={disabled}
      onPress={onPress}
      style={[styles.row, {borderTopColor: theme.colors.border}]}>
      <View style={styles.rowText}>
        <Text style={[theme.typography.titleRow, {color: theme.colors.textPrimary}]}>
          {title}
        </Text>
        {!!line && (
          <Text style={[theme.typography.bodyMd, styles.rowLine, {color: theme.colors.textSecondary}]}>
            {line}
          </Text>
        )}
        {!!identifier && (
          <Text style={[styles.identifier, {color: theme.colors.textSecondary}]}>
            {identifier}
          </Text>
        )}
      </View>
      {!!onPress && (
        <ChevronRight
          size={22}
          color={disabled ? theme.colors.disabledText : theme.colors.textSecondary}
        />
      )}
    </Row>
  );
};

// Network fee, Paid from and other facts of the fee review.
export const FactRow = ({label, value, first}) => {
  const theme = useOnboardingTheme();
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${value}`}
      style={[styles.fact, {borderTopColor: theme.colors.border}, first && styles.factFirst]}>
      <Text style={[theme.typography.bodyMd, styles.factLabel, {color: theme.colors.textSecondary}]}>
        {label}
      </Text>
      <Text style={[theme.typography.bodyMd, styles.factValue, {color: theme.colors.textPrimary}]}>
        {/* A VerusID name wraps after a dot, never inside a name part. */}
        {typeof value === 'string' && value.includes('@') ? withNameBreaks(value) : value}
      </Text>
    </View>
  );
};

// A role choice inside the storage sheet: label, value and chevron-down.
export const RoleRow = ({label, value, monospace, disabled, onPress}) => {
  const theme = useOnboardingTheme();
  return (
    <TouchableOpacity
      accessible
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value}`}
      accessibilityState={{disabled: !onPress || !!disabled}}
      activeOpacity={0.72}
      disabled={!onPress || disabled}
      onPress={onPress}
      style={[styles.roleRow, {borderTopColor: theme.colors.border}]}>
      <View style={styles.rowText}>
        <Text style={[theme.typography.labelMd, {color: theme.colors.textSecondary}]}>
          {label}
        </Text>
        <Text style={[
          monospace ? styles.roleValueMono : theme.typography.bodyMd,
          {color: value ? theme.colors.textPrimary : theme.colors.textSecondary},
        ]}>
          {value}
        </Text>
      </View>
      {!!onPress && !disabled && (
        <ChevronDown size={22} color={theme.colors.textSecondary} />
      )}
    </TouchableOpacity>
  );
};

// The result sheets of the request: a status disc, a title, one line and the
// footer actions. The sheet stays until the user acts on it.
export const ConnectStatusSheet = ({
  visible,
  mark,
  busyLabel,
  title,
  message,
  error,
  children,
  onRequestBack,
}) => {
  const theme = useOnboardingTheme();
  const sheetStyles = useMemo(() => createSignedOutSheetStyles(theme), [theme]);
  const ackStyles = useMemo(() => createAcknowledgeSheetStyles(theme), [theme]);
  return (
    <BottomSheetModal
      visible={visible}
      onClose={() => {}}
      onRequestBack={onRequestBack}
      maxHeight="80%">
      <View style={[ackStyles.sheet, mark && styles.statusSheet]}>
        {!!mark && <View style={styles.statusMark}>
          {mark === 'busy' ? (
            <View
              accessible
              accessibilityRole="progressbar"
              accessibilityLabel={busyLabel}
              style={[styles.disc, {backgroundColor: theme.colors.surfaceMuted}]}>
              <ActivityIndicator color={theme.colors.primary} size="large" />
            </View>
          ) : mark === 'success' ? (
            <AnimatedSuccessCheckmark style={styles.check} />
          ) : (
            <NeutralCheckMark size={64} />
          )}
        </View>}
        <Text
          accessibilityRole="header"
          accessibilityLiveRegion="polite"
          style={mark
            ? [theme.typography.titleSheet, styles.statusTitle, {color: theme.colors.textPrimary}]
            : ackStyles.title}>
          {title}
        </Text>
        <SheetScrollView>
          {!!message && (
            <Text style={[sheetStyles.bodyText, mark ? styles.statusMessage : ackStyles.message]}>
              {message}
            </Text>
          )}
          {!!error && (
            <Text
              accessibilityRole="alert"
              style={[theme.typography.bodySm, styles.statusMessage, {color: theme.colors.dangerText}]}>
              {error}
            </Text>
          )}
        </SheetScrollView>
        <View style={mark ? styles.statusActions : ackStyles.button}>{children}</View>
      </View>
    </BottomSheetModal>
  );
};

// Own key per labelled/plain: Android keeps an old accessibilityLabel on a
// reused native button when the next button passes none.
export const StatusSheetButton = ({secondary, ...props}) => (
  <AppButton
    key={props.accessibilityLabel ? 'labelled' : 'plain'}
    height={56}
    variant={secondary ? 'secondary' : 'primary'}
    style={secondary ? styles.secondaryButton : undefined}
    {...props}
  />
);

export const StatusSheetLink = props => (
  <View style={styles.statusLink}>
    <TextAction {...props} style={[styles.statusLinkAction, props.style]} />
  </View>
);

// "How connecting works": what the wallet does, in order.
// A sign-in answers from an approval the VerusID already holds: no fee.
export const HowConnectingSheet = ({visible, onClose, install, app, user, withStorage, signIn}) => {
  const theme = useOnboardingTheme();
  const steps = [
    `${install} asks to send you requests as ${app}.`,
    signIn
      ? `${user} already approved this install. The wallet answers from it with no transaction and no fee.`
      : user
      ? `The wallet saves the connection on ${user}. This costs the network fee.`
      : 'The wallet saves the connection on your VerusID. This costs the network fee.',
    ...(withStorage && !signIn ? ['The wallet sets up the shared storage.'] : []),
    'You approve each later request. To stop, disconnect it in Services, under Connected apps.',
  ];
  return (
    <InfoSheet visible={visible} onClose={onClose} title="How connecting works">
      {steps.map((step, index) => (
        <View key={step} accessible style={styles.step}>
          <Text style={[theme.typography.bodyMd, styles.stepNumber, {color: theme.colors.textSecondary}]}>
            {index + 1}
          </Text>
          <Text style={[theme.typography.bodyMd, styles.stepText, {color: theme.colors.textPrimary}]}>
            {step}
          </Text>
        </View>
      ))}
    </InfoSheet>
  );
};

// A sheet with a title, one line and its own content above Done.
export const ConnectFormSheet = ({
  visible,
  onClose,
  onClosed,
  title,
  message,
  children,
  doneLabel = 'Done',
  footer,
}) => {
  const theme = useOnboardingTheme();
  const sheetStyles = useMemo(() => createSignedOutSheetStyles(theme), [theme]);
  const ackStyles = useMemo(() => createAcknowledgeSheetStyles(theme), [theme]);
  return (
    <BottomSheetModal visible={visible} onClose={onClose} onClosed={onClosed} maxHeight="86%">
      <View style={[ackStyles.sheet, ackStyles.scrollableSheet]} onAccessibilityEscape={onClose}>
        <Text accessibilityRole="header" style={ackStyles.title}>{title}</Text>
        <SheetScrollView>
          {!!message && <Text style={[sheetStyles.bodyText, ackStyles.message]}>{message}</Text>}
          {children}
        </SheetScrollView>
        <AppButton height={56} onPress={onClose} style={ackStyles.button} variant="secondary">
          {doneLabel}
        </AppButton>
        {footer}
      </View>
    </BottomSheetModal>
  );
};

// Monospace only for raw identifiers, as in the request card.
const MONO = Platform.OS === 'ios' ? 'Menlo' : 'monospace';

const styles = StyleSheet.create({
  notice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    borderRadius: 12,
    padding: 12,
  },
  noticeText: {flex: 1, minWidth: 0, fontSize: 13, lineHeight: 19},
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    paddingVertical: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  rowText: {flex: 1, minWidth: 0},
  rowLine: {marginTop: 4},
  identifier: {marginTop: 4, fontFamily: MONO, fontSize: 14, lineHeight: 22},
  fact: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    minHeight: 46,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  factFirst: {marginTop: 24},
  factLabel: {flexShrink: 0},
  factValue: {flexShrink: 1, textAlign: 'right', fontWeight: '600'},
  roleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 62,
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  roleValueMono: {fontFamily: MONO, fontSize: 16, lineHeight: 22, fontWeight: '700'},
  statusSheet: {paddingTop: 28, alignItems: 'stretch'},
  statusMark: {alignSelf: 'center', width: 64, height: 64, alignItems: 'center', justifyContent: 'center'},
  disc: {width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center'},
  check: {width: 64, height: 64},
  statusTitle: {marginTop: 14, textAlign: 'center'},
  statusMessage: {marginTop: 8, textAlign: 'center'},
  statusActions: {marginTop: 20},
  secondaryButton: {marginTop: 10},
  statusLink: {alignItems: 'center', marginTop: 6},
  // TextAction is alignSelf flex-start; centre it under the button.
  statusLinkAction: {alignSelf: 'center'},
  step: {flexDirection: 'row', gap: 16, marginBottom: 20},
  stepNumber: {width: 16},
  stepText: {flex: 1, minWidth: 0},
});
