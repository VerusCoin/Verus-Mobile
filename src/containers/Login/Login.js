/*
  This component's purpose is to present the user with the option
  to log into their accounts, and will only be shown if at least on account
  exists on the mobile device. It uses the user-entered username and password
  to find and decrypt the wallet seed in asyncStorage. When mounted, it clears
  any detecting app update heartbeats located from before, and upon successfull
  login, creates a new update heartbeat interval.
*/

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Alert, View, Dimensions, SafeAreaView} from 'react-native';
import {Text} from 'react-native-paper';
import Styles from '../../styles/index';
import Colors from '../../globals/colors';
import {VerusLogo} from '../../images/customIcons';
import {openAuthenticateUserModal} from '../../actions/actions/sendModal/dispatchers/sendModal';
import {
  SEND_MODAL_FORM_STEP_CONFIRM,
  SEND_MODAL_FORM_STEP_FORM,
  SEND_MODAL_USER_TO_AUTHENTICATE,
} from '../../utils/constants/sendModal';
import {consumeDiscardedPendingRequestsNotice} from '../../utils/keychain/secureStore';
import {useSelector} from 'react-redux';
import TallButton from '../../components/LargerButton';
import SignedOutDropdown from '../SignedOutDropdown/SignedOutDropdown';
import { useObjectSelector } from '../../hooks/useObjectSelector';
import { selectHasAuthenticatedSession } from '../../selectors/authentication';
import {readDeeplinkFromNfc} from '../../actions/actionDispatchers';
import {
  clearPendingDeeplinkRequests,
  getPendingDeeplinkRequestCount,
} from '../../utils/deeplink/pendingDeeplinkStorage';

const {height} = Dimensions.get('window');

const Login = props => {
  const defaultAccount = useSelector(
    state => state.settings.generalWalletSettings.defaultAccount,
  );
  const authModalUsed = useSelector(
    state => state.authentication.authModalUsed,
  );
  const modalVisible = useSelector(
    state => state.sendModal.visible,
  );
  
  const accounts = useObjectSelector(state => state.authentication.accounts);
  const hasAuthenticatedSession = useSelector(selectHasAuthenticatedSession);
  const [pendingRequestCount, setPendingRequestCount] = useState(0);
  const autoOpenTimeoutRef = useRef(null);

  const openAuthModal = ignoreDefault => {
    if (hasAuthenticatedSession) {
      return;
    }

    if (ignoreDefault) {
      openAuthenticateUserModal();
    } else {
      openAuthenticateUserModal(
        {
          [SEND_MODAL_USER_TO_AUTHENTICATE]: defaultAccount,
        },
        defaultAccount != null &&
          !authModalUsed &&
          accounts.find(x => x.accountHash === defaultAccount) != null
          ? SEND_MODAL_FORM_STEP_CONFIRM
          : SEND_MODAL_FORM_STEP_FORM,
      );
    }
  };

  useEffect(() => {
    if (autoOpenTimeoutRef.current != null) {
      clearTimeout(autoOpenTimeoutRef.current);
      autoOpenTimeoutRef.current = null;
    }

    if (
      !hasAuthenticatedSession &&
      !authModalUsed &&
      defaultAccount != null &&
      accounts.find(x => x.accountHash === defaultAccount) != null
    ) {
      autoOpenTimeoutRef.current = setTimeout(() => {
        openAuthModal();
      }, 700);
    }

    return () => {
      if (autoOpenTimeoutRef.current != null) {
        clearTimeout(autoOpenTimeoutRef.current);
        autoOpenTimeoutRef.current = null;
      }
    };
  }, [accounts, authModalUsed, defaultAccount, hasAuthenticatedSession]);

  const handleAddUser = () => {
    props.navigation.navigate('CreateProfile');
  };

  const handleRevokeRecover = () => {
    props.navigation.navigate('RevokeRecover');
  };

  const handleRecoverSeed = () => {
    props.navigation.navigate('RecoverSeeds');
  };

  const handlePendingRequests = () => {
    props.navigation.navigate('ProvisioningDeeplinks');
  };

  const handleClearPendingRequests = () => {
    Alert.alert(
      'Clear pending requests?',
      'This will remove saved pending deeplink requests from this device.',
      [
        {text: 'Cancel', style: 'cancel'},
        {
          text: 'Clear',
          style: 'destructive',
          onPress: async () => {
            try {
              await clearPendingDeeplinkRequests();
              setPendingRequestCount(0);
            } catch (e) {
              console.warn('Unable to clear pending deeplink requests', e);
            }
          },
        },
      ],
      {cancelable: true},
    );
  };

  const loadPendingRequestCount = useCallback(async () => {
    try {
      setPendingRequestCount(await getPendingDeeplinkRequestCount());

      if (consumeDiscardedPendingRequestsNotice()) {
        Alert.alert(
          'Saved requests removed',
          'Saved requests could not be restored on this device and were removed. If one contained a gift, open its original link again.',
        );
      }
    } catch (e) {
      console.warn('Unable to load pending deeplink request count', e);
      setPendingRequestCount(0);
    }
  }, []);

  useEffect(() => {
    loadPendingRequestCount();

    const unsubscribe = props.navigation.addListener(
      'focus',
      loadPendingRequestCount,
    );

    return unsubscribe;
  }, [loadPendingRequestCount, props.navigation]);

  return (
    <SafeAreaView
      style={{
        backgroundColor: Colors.secondaryColor,
        ...Styles.focalCenter,
      }}>
      <View
        pointerEvents="box-none"
        style={{
          position: "absolute",
          width: "100%",
          height: "100%",
          zIndex: 20,
          elevation: 20,
        }}>
        {!modalVisible && <SignedOutDropdown
          handleRecoverSeed={() => handleRecoverSeed()}
          handleRevokeRecover={() => handleRevokeRecover()}
          handlePendingRequests={() => handlePendingRequests()}
          handleClearPendingRequests={() => handleClearPendingRequests()}
          handleReadDeeplinkFromNfc={readDeeplinkFromNfc}
          pendingRequestCount={pendingRequestCount}
          hasAccount={true}
        />}
      </View>
      <VerusLogo
        width={180}
        height={'15%'}
        style={{top: 100, position: 'absolute'}}
      />
      <View
        style={{
          alignItems: 'center',
          position: 'absolute',
          top: height / 2 - 40,
        }}>
        <Text
          style={{
            textAlign: 'center',
            color: Colors.primaryColor,
            fontSize: 28,
            fontWeight: 'bold',
          }}>
          {'Welcome to Verus'}
        </Text>
        <Text
          style={{
            textAlign: 'center',
            color: Colors.primaryColor,
            fontSize: 20,
          }}>
          {'Truth and Privacy for All'}
        </Text>
      </View>
      <TallButton
        onPress={() => openAuthModal()}
        mode="contained"
        labelStyle={{fontWeight: 'bold'}}
        style={{
          position: 'absolute',
          bottom: 86, // Adjusted position
          width: 280,
        }}>
        {'Login'}
      </TallButton>
      <TallButton
        onPress={() => handleAddUser()}
        mode="text"
        labelStyle={{fontWeight: 'bold'}}
        style={{
          position: 'absolute',
          bottom: 30, // Adjusted position
          width: 280,
        }}>
        {'Add a profile'}
      </TallButton>
    </SafeAreaView>
  );
};

export default Login;
