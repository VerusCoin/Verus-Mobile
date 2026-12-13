import React, {useEffect, useMemo, useState} from 'react';
import {TouchableOpacity, View} from 'react-native';
import {Text} from 'react-native-paper';
import {Check, ChevronDown, ChevronRight} from 'lucide-react-native';
import {getButtonHitSlop, useButtonHeight} from '../../../../hooks/useButtonHeight';
import {useOnboardingSmallDeviceLayout} from '../../../../hooks/useOnboardingSmallDeviceLayout';
import {useOnboardingTheme} from '../../../../theme/onboarding';
import {requestCardStyles as createStyles} from '../../../../styles';
import {
  getGenericRequestDeliveryInfo,
  getGenericRequestDeliveryLabel,
} from '../../../../utils/deeplink/genericRequestDelivery';
import {getSystemNameFromSystemId} from '../../../../utils/CoinData/CoinData';
import {unixToDate} from '../../../../utils/math';
import {
  shortenNameParts,
  withNameBreaks,
} from '../../../../utils/fullyqualifiedname';
import DeepLinkRequesterSheet from './DeepLinkRequesterSheet';
import RequestName from './RequestName';
import useRequestRequester from './useRequestRequester';

const ACTION_NAME_INLINE_MAX = 18;

const RequestCard = ({
  action,
  actionName,
  actionSuffix,
  caption,
  compact = false,
  requester = {},
  sections = [],
  responderName,
  responderWord = 'as',
  showResponder = false,
  onPressResponder,
  closeDetails = false,
  requesterPressable = true,
  onDetailsOpenChange,
  style,
}) => {
  const theme = useOnboardingTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const {smallDevice} = useOnboardingSmallDeviceLayout();
  const rowHeight = useButtonHeight('primary', compact ? 48 : 56);
  const [detailsVisible, setDetailsVisible] = useState(false);
  const [responderWraps, setResponderWraps] = useState(false);
  // Optional: the caller closes the details sheet, e.g. when a result sheet opens.
  useEffect(() => {
    if (closeDetails) setDetailsVisible(false);
  }, [closeDetails]);
  const openDetails = () => {
    onDetailsOpenChange?.(true);
    setDetailsVisible(true);
  };
  const source = useRequestRequester(requester);
  const request = requester.request;
  const delivery = getGenericRequestDeliveryInfo(request);
  const commonSections = [
    {
      title: 'Request',
      rows: [
        {
          label: 'Network',
          value: requester.signerSystemName ||
            (source.systemId ? getSystemNameFromSystemId(source.systemId) : null),
        },
        {
          label: 'Signed',
          value: requester.sigtime ? unixToDate(requester.sigtime) : null,
        },
        ...(request?.responseURIs || []).map((uri, index) => ({
          label: request.responseURIs.length > 1
            ? `Response URI ${index + 1}`
            : 'Response URI',
          value: uri.getUriString(),
          copy: true,
          valueStyle: styles.identifier,
        })),
        {label: 'Delivery', value: getGenericRequestDeliveryLabel(delivery)},
        {label: 'Request ID', value: request?.requestID?.toAddress?.()},
      ],
    },
    ...sections,
  ];
  const requesterLabel = source.verified ? source.name : 'Unsigned request';
  const ResponderRow = onPressResponder ? TouchableOpacity : View;
  const canOpenDetails = source.verified && requesterPressable;
  const RequesterRow = canOpenDetails ? TouchableOpacity : View;

  // A name this long cannot share the sentence. It gets its own line and wraps
  // only after a dot. A part over 16 characters gets a middle ellipsis in JS;
  // the native shrink and ellipsis do not work together on Android.
  const longActionName =
    !!actionName && String(actionName).length > ACTION_NAME_INLINE_MAX;
  const displayActionName = longActionName
    ? withNameBreaks(shortenNameParts(String(actionName)))
    : actionName;
  const inlineAction = [action, actionName, actionSuffix]
    .filter(Boolean)
    .join(' ');

  return (
    <View style={[styles.group, style]}>
      <View style={styles.card}>
        <RequesterRow
          accessible
          accessibilityLabel={source.verified
            ? `Request from ${requesterLabel}, verified`
            : 'Unsigned request'}
          accessibilityRole={canOpenDetails ? 'button' : undefined}
          accessibilityHint={canOpenDetails
            ? 'View requester and request details'
            : undefined}
          onPress={canOpenDetails ? openDetails : undefined}
          hitSlop={getButtonHitSlop(rowHeight)}
          style={[
            styles.requester,
            compact && styles.requesterCompact,
            smallDevice && styles.rowCompact,
            {minHeight: rowHeight},
          ]}>
          <Text style={[
            compact ? theme.typography.titleRow : theme.typography.titleSheet,
            styles.requesterText,
          ]}>
            {source.verified ? (
              <>
                <RequestName compact={compact} name={requesterLabel} />
                {'\u00a0'}
                <View accessible={false} style={styles.verified}>
                  <Check size={12} strokeWidth={3} color={theme.colors.onPrimary} />
                </View>
              </>
            ) : <Text style={styles.nameSecondary}>Unsigned request</Text>}
          </Text>
          {canOpenDetails && (
            <ChevronRight size={22} color={theme.colors.textSecondary} />
          )}
        </RequesterRow>
        {compact ? (
          <View style={styles.compactActionRow}>
            {longActionName ? (
              <>
                <Text style={styles.compactAction}>{action}</Text>
                <Text
                  accessibilityLabel={String(actionName)}
                  style={[styles.compactAction, styles.actionNameLine]}>
                  {displayActionName}
                </Text>
                {!!actionSuffix && (
                  <Text style={styles.compactAction}>{actionSuffix}</Text>
                )}
              </>
            ) : (
              <Text style={styles.compactAction}>{inlineAction}</Text>
            )}
            <View style={styles.chip}>
              <RequestName compact name={responderName} />
            </View>
          </View>
        ) : (
          <>
            <View style={styles.action}>
              {longActionName ? (
                <>
                  <Text style={styles.actionText}>{action}</Text>
                  <Text
                    accessibilityLabel={String(actionName)}
                    style={styles.actionText}>
                    {displayActionName}
                  </Text>
                  {!!actionSuffix && (
                    <Text style={styles.actionText}>{actionSuffix}</Text>
                  )}
                </>
              ) : (
                <Text style={styles.actionText}>{inlineAction}</Text>
              )}
            </View>
            {showResponder && (
              <ResponderRow
                accessible
                accessibilityLabel={responderName
                  ? `Respond ${responderWord ? `${responderWord} ` : ''}${responderName}`
                  : 'No VerusID chosen'}
                accessibilityRole={onPressResponder ? 'button' : undefined}
                accessibilityHint={onPressResponder ? 'Open VerusID options' : undefined}
                onPress={onPressResponder}
                hitSlop={getButtonHitSlop(rowHeight)}
                style={[
                  styles.responder,
                  smallDevice && styles.rowCompact,
                  {minHeight: rowHeight},
                ]}>
                <View style={styles.responderText}>
                  {responderName ? (
                    <>
                      {!!responderWord && (
                        <Text style={[
                          styles.joiningWord,
                          responderWraps && styles.joiningWordWrapped,
                        ]}>{responderWord}</Text>
                      )}
                      <RequestName
                        name={responderName}
                        style={styles.name}
                        onTextLayout={event =>
                          setResponderWraps(event.nativeEvent.lines.length > 1)
                        }
                      />
                    </>
                  ) : <Text style={styles.placeholder}>No VerusID chosen</Text>}
                </View>
                {!!onPressResponder && (
                  <ChevronDown size={22} color={theme.colors.successText} />
                )}
              </ResponderRow>
            )}
          </>
        )}
      </View>
      {!!caption && <Text style={styles.caption}>{caption}</Text>}
      <DeepLinkRequesterSheet
        visible={detailsVisible}
        onClose={() => setDetailsVisible(false)}
        onClosed={() => onDetailsOpenChange?.(false)}
        requesterName={requesterLabel}
        requesterAddress={source.address}
        verified={source.verified}
        sections={commonSections}
        loadVerusId={requester.loadVerusId || source.loadVerusId}
        loadFriendlyNames={requester.loadFriendlyNames || source.loadFriendlyNames}
      />
    </View>
  );
};

export default RequestCard;
