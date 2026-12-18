/*
  GenericRequestComplete
  - 2026-02-05: Redesigned UI to match stepper visual language. SafeAreaView layout
  with mainTitle header, centered checkmark, context-aware response notice card,
  single gradient "Complete" button in footer bar. Removed Cancel button (action
  is already done, skipping response delivery is bad UX). Updated notice copy:
  redirect shows "You'll be redirected to {host} to finish", POST shows
  "Your response will be sent to the requester".
  - 2026-03-11: Clarified that the surfaced txid belongs to the identity update transaction .
  - 2026-04-08: Reintroduced a guarded cancel escape hatch after a POST response URI
  fails so users can leave the screen after at least one delivery attempt.
  - 2026-12-08: Cancel is also available after any completion error and while a
  signed response waits for manual copy. Every release of a response signed
  under a delegate's grant rechecks that grant first.
*/
import React, { useMemo, useState, useEffect, useRef } from 'react';
import { Platform, SafeAreaView, View, TouchableOpacity, Clipboard } from 'react-native';
import { Text } from 'react-native-paper';
import Button from '../../../components/Button';
import { CommonActions } from '@react-navigation/native';
import { useDispatch, useSelector } from 'react-redux';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { URL } from 'react-native-url-polyfill';
import AnimatedSuccessCheckmark from '../../../components/AnimatedSuccessCheckmark';
import AnimatedActivityIndicatorBox from '../../../components/AnimatedActivityIndicatorBox';
import GradientButton from '../../../components/GradientButton';
import Colors from '../../../globals/colors';
import { resetDeeplinkData } from '../../../actions/actionCreators';
import store from '../../../store';
import {captureSessionScope, sessionScopeIsCurrent} from '../../../actions/actions/updates/sessionRequests';
import { getAppEncryptionSessionKey } from '../../../utils/deeplink/appEncryptionSession';
import { CoinDirectory } from '../../../utils/CoinData/CoinDirectory';
import { signGenericResponse } from '../../../utils/api/channels/vrpc/callCreators';
import {
  AuthenticationResponseOrdinalVDXFObject,
  GenericRequest,
  GenericResponse,
  IDENTITY_UPDATE_RESPONSE_VDXF_KEY,
  VERUS_MOBILE_GENERIC_REQUEST_HANDLER_ID,
} from 'verus-typescript-primitives';
import {requestsStorageIdentities} from 'verusid-ts-client';
import { verifyGenericResponse } from '../../../utils/api/channels/vrpc/requests/verifyGenericResponse';
import { createAlert, resolveAlert } from '../../../actions/actions/alert/dispatchers/alert';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import { genericRequestCompleteStyles as styles } from '../../../styles';
import { markPendingDeeplinkComplete } from '../../../utils/deeplink/pendingDeeplinkStorage';
import { prepareGenericResponseForSigning } from '../../../utils/deeplink/genericResponse/prepareGenericResponseForSigning';
import { encryptGenericResponseDetails } from '../../../utils/deeplink/genericResponse/encryptGenericResponseDetails';
import {deliverGenericResponse, getGenericResponseUri, isPostResponseUri, isRedirectResponseUri} from '../../../utils/deeplink/genericResponse/deliverGenericResponse';
import {assertAppEncryptionSystem} from '../../../utils/appAuthorization/channelScope';
import {
  assertAppEncryptionAuthorization,
  assertDelegatedResponseRelease,
  getStorageLoginResponse,
} from '../../../utils/deeplink/validator/appEncryptionAuthorization';
import {loadDelegatedResponse} from '../../../utils/appAuthorization/delegatedOperations';
import {getGenericResponseSigner} from '../../../utils/deeplink/genericResponse/ensureGenericResponseSigner';
import {assertExperimentalGenericRequestAllowed} from '../../../utils/deeplink/experimentalDeeplinks';
import {assertNoPlaintextAppEncryptionResponse} from '../../../utils/deeplink/genericResponse/responseDeliverySecurity';
import {
  performAfterAuthenticationExpiryCheck,
  signAfterAuthenticationExpiryCheck,
} from '../../../utils/deeplink/validator/authenticationRequestValidator';

const checkResponseRelease = async (request, user, restored, context, storageDigest) => {
  if (requestsStorageIdentities(request)) {
    // The list may change while encrypting, signing, or waiting for the user to copy the reply.
    const current = await getStorageLoginResponse(request, user, context);
    if (!current.toSha256().equals(storageDigest)) {
      throw new Error('The authorized storage identities changed. Reopen the sign-in request.');
    }
  } else if (request.hasAppOrDelegatorID()) {
    // Signing under a delegate's grant saves the response before returning it,
    // whatever the request's detail types. A saved response therefore marks a
    // delegated operation: recheck its grant and the request's signers before
    // every release, including re-delivery after the request has expired.
    if (restored || await loadDelegatedResponse(request, user, context)) {
      await assertDelegatedResponseRelease(request, user, context);
    } else if (assertAppEncryptionSystem(request, user)) {
      // Wallet-controlled requests also support encryption, but have no saved
      // delegated operation.
      await assertAppEncryptionAuthorization(request, user, context);
    }
  }

  context.assertActive();
  assertExperimentalGenericRequestAllowed(request, store.getState());
};

const GenericRequestComplete = props => {
  const { requestBufferString, responseBufferString, appEncryptionSessionKey } = props.route.params;
  const insets = useSafeAreaInsets();
  const bottomNavigationInset = Math.max(
    insets.bottom,
    Platform.OS === 'android' ? 24 : 0,
  );
  const footerBottomPadding = 16 + bottomNavigationInset;
  const signedIn = useSelector(state => state.authentication.signedIn);
  const passthrough = useSelector(state => state.deeplink.passthrough);
  const dispatch = useDispatch();
  const [loading, setLoading] = useState(false);
  const [postFailed, setPostFailed] = useState(false);
  const [failed, setFailed] = useState(false);
  const [txidCopied, setTxidCopied] = useState(false);
  const [manualResponse, setManualResponse] = useState(null);
  const [responseCopied, setResponseCopied] = useState(false);
  const txidCopyTimeoutRef = useRef(null);
  const mounted = useRef(true);
  const pending = useRef(null);
  // Capture ownership with the route; an old response cannot adopt a new request.
  const source = useMemo(() => ({
    requestId: store.getState().deeplink.requestId,
    sessionScope: captureSessionScope(store.getState()),
    appEncryptionSessionKey,
  }), [requestBufferString, responseBufferString, appEncryptionSessionKey]);
  const currentSource = useRef(source);
  currentSource.current = source;
  const isCurrent = () => mounted.current && currentSource.current === source &&
    store.getState().deeplink.requestId === source.requestId &&
    sessionScopeIsCurrent(store.getState(), source.sessionScope) &&
    (source.appEncryptionSessionKey == null ||
      source.appEncryptionSessionKey === getAppEncryptionSessionKey(store.getState()));

  useEffect(() => {
    mounted.current = true;
    pending.current = null;
    setLoading(false);
    setPostFailed(false);
    setFailed(false);
    setManualResponse(null);
    setResponseCopied(false);
    return () => { mounted.current = false; };
  }, [source]);

  const completeRequest = (leaveStale = false) => {
    if (!isCurrent() && !leaveStale) return;
    const resetAction = CommonActions.reset({
      index: 0,
      routes: [{name: signedIn ? 'SignedInStack' : 'SignedOutStack'}],
    });

    dispatch(resetDeeplinkData(source.requestId));
    props.navigation.dispatch(resetAction);
  };

  const markSavedPendingRequestComplete = async () => {
    const pendingRequestId =
      passthrough?.pendingDeeplinkId;

    if (pendingRequestId) {
      try {
        await markPendingDeeplinkComplete(pendingRequestId);
      } catch (e) {
        console.warn('Unable to mark pending deeplink complete', e);
      }
    }
  };

  const responseNotice = useMemo(() => {
    if (!requestBufferString || !responseBufferString) return null;

    try {
      const request = new GenericRequest();
      request.fromBuffer(Buffer.from(requestBufferString, 'hex'), 0);
      const responseUri = getGenericResponseUri(request.responseURIs || []);
      if (!responseUri) return null;

      if (isPostResponseUri(responseUri)) {
        const url = new URL(responseUri.getUriString());
        const responseLabel = request.hasEncryptResponseToAddress()
          ? "Your encrypted response"
          : "Your response";
        return `${responseLabel} will be sent to ${url.protocol}//${url.host}`;
      }

      if (isRedirectResponseUri(responseUri)) {
        const url = new URL(responseUri.getUriString());
        return `You'll be redirected to ${url.protocol}//${url.host} to finish`;
      }
    } catch (e) {
      return null;
    }

    return null;
  }, [requestBufferString, responseBufferString]);

  const identityUpdateTxid = useMemo(() => {
    if (!responseBufferString) return null;

    try {
      const response = new GenericResponse();
      response.fromBuffer(Buffer.from(responseBufferString, 'hex'), 0);

      if (!response.details || response.details.length === 0) return null;

      for (const detail of response.details) {
        if (!detail || !detail.getIAddressKey || detail.getIAddressKey() !== IDENTITY_UPDATE_RESPONSE_VDXF_KEY.vdxfid) {
          continue;
        }

        if (
          detail.data &&
          typeof detail.data.containsTxid === 'function' &&
          typeof detail.data.getTxidString === 'function' &&
          detail.data.containsTxid()
        ) {
          return detail.data.getTxidString();
        }
      }
    } catch (e) {
      return null;
    }

    return null;
  }, [responseBufferString]);

  const copyTxid = () => {
    if (!identityUpdateTxid) return;

    if (txidCopyTimeoutRef.current) clearTimeout(txidCopyTimeoutRef.current);
    setTxidCopied(true);
    txidCopyTimeoutRef.current = setTimeout(() => {
      setTxidCopied(false);
      txidCopyTimeoutRef.current = null;
    }, 2000);

    Clipboard.setString(identityUpdateTxid);
  };

  const onCancel = async () => {
    const shouldCancel = await createAlert(
      'Cancel response?',
      'If you cancel now, the response will not be sent back to the requester.',
      [
        {
          text: 'Keep trying',
          style: 'cancel',
          onPress: () => resolveAlert(false),
        },
        {
          text: 'Cancel response',
          style: 'destructive',
          onPress: () => resolveAlert(true),
        },
      ],
      { cancelable: true }
    );

    // Leave exactly as a finished request does. A stale screen that is still
    // mounted may also leave; the reset action is bound to this request's ID.
    if (
      shouldCancel &&
      mounted.current &&
      currentSource.current === source &&
      !pending.current
    ) {
      completeRequest(true);
    }
  };

  useEffect(() => {
    return () => {
      if (txidCopyTimeoutRef.current) clearTimeout(txidCopyTimeoutRef.current);
    };
  }, []);

  const truncate = (value, start = 8, end = 6) => {
    if (!value) return '';
    if (value.length <= start + end + 3) return value;
    return `${value.slice(0, start)}...${value.slice(-end)}`;
  };

  // Recheck ownership after each async step before signing, delivery, or cleanup.
  const onComplete = async (copyResponse = false) => {
    if (!isCurrent() || pending.current) return;
    pending.current = source;
    const assertActive = () => {
      if (!isCurrent() || pending.current !== source) {
        throw Object.assign(new Error('This request was closed or replaced.'), {code: 'SESSION_CHANGED'});
      }
    };
    try {
      setLoading(true);

      if (manualResponse) {
        if (copyResponse) {
          const {request, user, restored, hex, storageDigest} = manualResponse;
          await checkResponseRelease(request, user, restored, {
            sessionScope: source.sessionScope,
            assertActive,
          }, storageDigest);
          assertActive();
          Clipboard.setString(hex);
          setResponseCopied(true);
          setLoading(false);
          return;
        }
        await markSavedPendingRequestComplete();
        assertActive();
        completeRequest();
        return;
      }

      if (!requestBufferString || !responseBufferString) {
        await markSavedPendingRequestComplete();
        assertActive();
        setLoading(false);
        completeRequest();
        return;
      }

      const request = new GenericRequest();
      request.fromBuffer(Buffer.from(requestBufferString, 'hex'), 0);

      const response = new GenericResponse({
        details: [],
        requestDelegateSystemID: request.signature?.systemID.toIAddress(),
      });
      response.fromBuffer(Buffer.from(responseBufferString, 'hex'), 0);
      const requestContext = {request, sessionScope: source.sessionScope, assertActive};
      assertExperimentalGenericRequestAllowed(request, store.getState());
      const user = getGenericResponseSigner(response);
      const savedResponse = request.hasAppOrDelegatorID() && user
        ? await loadDelegatedResponse(request, user, requestContext)
        : null;
      assertActive();

      let storageDigest;
      if (!savedResponse) {
        if (requestsStorageIdentities(request)) {
          const detail = response.details[0];
          if (response.details.length !== 1 || !(detail instanceof AuthenticationResponseOrdinalVDXFObject)) {
            throw new Error('Expected a basic sign-in response for storage discovery.');
          }

          // Populate the local response immediately before encryption, keeping the IDs out of navigation state.
          detail.data = await getStorageLoginResponse(request, user, requestContext);
          assertActive();
          storageDigest = detail.data.toSha256();
        }

        await encryptGenericResponseDetails({ request, response });
        assertActive();
        prepareGenericResponseForSigning({
          request,
          response,
          handledBy: VERUS_MOBILE_GENERIC_REQUEST_HANDLER_ID,
        });
      }
      if (response.signature == null) {
        await markSavedPendingRequestComplete();
        assertActive();
        setLoading(false);
        completeRequest();
        return;
      }

      const signerSystemID = response.signature.systemID.toIAddress();
      // Canonical system IDs also resolve registered PBaaS signing chains.
      const coinObj = CoinDirectory.getBasicCoinObj(signerSystemID);

      const signedResponse = savedResponse || await signAfterAuthenticationExpiryCheck(
        request,
        () => {
          assertActive();
          return signGenericResponse(coinObj, response, requestContext);
        },
      );
      assertActive();
      const verification = await verifyGenericResponse(coinObj, signedResponse);
      assertActive();

      if (!verification) {
        throw new Error('Response failed verification, ensure the identity you selected is still under your control.');
      }

      if (!getGenericResponseUri(request.responseURIs)) {
        // Some requests intentionally use manual transfer. Keep the final signed
        // ciphertext available until Done; do not silently discard the result.
        assertExperimentalGenericRequestAllowed(request, store.getState());
        assertNoPlaintextAppEncryptionResponse(signedResponse);
        setManualResponse({
          request,
          user,
          restored: !!savedResponse,
          storageDigest,
          hex: signedResponse.toBuffer().toString('hex'),
        });
        setLoading(false);
        return;
      }

      await checkResponseRelease(request, user, !!savedResponse, requestContext, storageDigest);
      assertActive();
      const deliver = () => deliverGenericResponse(request, signedResponse);
      if (savedResponse) await deliver();
      else await performAfterAuthenticationExpiryCheck(request, deliver);
      assertActive();
      await markSavedPendingRequestComplete();
      assertActive();
    } catch (e) {
      const stillShown = mounted.current && currentSource.current === source;
      // Never strand a mounted screen on its spinner; Cancel stays available.
      if (stillShown) {
        setLoading(false);
        setFailed(true);
      }
      // A closed, replaced or signed-out request reports nothing further.
      if (!isCurrent()) return;
      if (e?.isResponsePostError) {
        setPostFailed(true);
      }

      createAlert('Error', e?.message || 'Failed to complete the request.');
      console.warn(e);
      setLoading(false);
      return;
    } finally {
      if (pending.current === source) pending.current = null;
    }

    completeRequest();
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.centerContent}>
          <AnimatedActivityIndicatorBox />
          <Text style={styles.loadingText}>Completing request...</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      {/* Centered success content */}
      <View style={styles.centerContent}>
        <Text style={styles.mainTitle}>Success</Text>

        <View style={styles.checkmarkContainer}>
          <AnimatedSuccessCheckmark
            style={{ width: 128 }}
          />
        </View>

        {identityUpdateTxid && (
          <View style={styles.txidCard}>
            <TouchableOpacity
              style={styles.txidRow}
              onPress={copyTxid}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel="Copy transaction ID"
            >
              <Text style={styles.txidLabel}>Identity update txid</Text>
              <View style={styles.txidValueRow}>
                <Text style={styles.txidValue} numberOfLines={1}>
                  {truncate(identityUpdateTxid)}
                </Text>
                {txidCopied ? (
                  <Text style={styles.copiedLabel}>Copied</Text>
                ) : (
                  <MaterialCommunityIcons name="content-copy" size={16} color={Colors.primaryColor} style={{ marginLeft: 6 }} />
                )}
              </View>
            </TouchableOpacity>
          </View>
        )}

        {(responseNotice || manualResponse) && (
          <View style={styles.noticeCard}>
            <MaterialCommunityIcons
              name="information-outline"
              size={18}
              color="#666"
              style={{ marginRight: 8, marginTop: 1 }}
            />
            <Text style={styles.noticeText}>
              {manualResponse
                ? 'The app did not provide a response destination. Copy the signed response and return it to the app.'
                : responseNotice}
            </Text>
          </View>
        )}
      </View>

      {/* Footer actions */}
      <View style={[styles.footer, {paddingBottom: footerBottomPadding}]}>
        {manualResponse && (
          <View style={styles.ctaCol}>
            <Button
              mode="outlined"
              accessibilityLabel="Copy signed response"
              onPress={() => onComplete(true)}
            >
              {responseCopied ? 'Copied' : 'Copy response'}
            </Button>
          </View>
        )}
        {(postFailed || failed || manualResponse) && (
          <View style={styles.ctaCol}>
            <Button
              mode="outlined"
              onPress={onCancel}
              style={styles.secondaryCta}
              contentStyle={styles.secondaryCtaContent}
              labelStyle={styles.secondaryCtaLabel}
            >
              Cancel
            </Button>
          </View>
        )}
        <View style={styles.ctaCol}>
          <GradientButton
            onPress={() => onComplete()}
            style={styles.completeButton}
          >
            {manualResponse ? 'Done' : 'Complete'}
          </GradientButton>
        </View>
      </View>
    </SafeAreaView>
  );
};

export default GenericRequestComplete;
