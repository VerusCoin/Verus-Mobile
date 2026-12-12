import React, {useState, useCallback} from 'react';
import {useDispatch} from 'react-redux';
import {Alert} from 'react-native';
import {setUserCoins} from '../../../../actions/actionCreators';
import {updateVerusIdWallet} from '../../../../actions/actions/channels/verusid/dispatchers/VerusidWalletReduxManager';
import {
  clearChainLifecycle,
  refreshActiveChainLifecycles,
} from '../../../../actions/actions/intervals/dispatchers/lifecycleManager';
import {linkVerusId} from '../../../../actions/actions/services/dispatchers/verusid/verusid';
import {
  SEND_MODAL_FORM_STEP_FORM,
  SEND_MODAL_FORM_STEP_RESULT,
} from '../../../../utils/constants/sendModal';
import {STORAGE_IDENTITY_NOT_LINKABLE} from '../../../../utils/constants/services';
import {LinkIdentityConfirmRender} from './LinkIdentityConfirm.render';
import { useObjectSelector } from '../../../../hooks/useObjectSelector';
import Store from '../../../../store';
import {
  captureSessionScope,
  sessionScopeIsCurrent,
} from '../../../../actions/actions/updates/sessionRequests';

const assertSessionCurrent = requestContext => {
  if (!sessionScopeIsCurrent(Store.getState(), requestContext.sessionScope)) {
    const error = new Error('Account changed while the VerusID was being linked.');
    error.code = 'SESSION_CHANGED';
    throw error;
  }
};

export const LinkIdentityConfirm = props => {
  const [verusId, setVerusId] = useState(props.route.params.verusId);
  const [friendlyNames, setFriendlyNames] = useState(
    props.route.params.friendlyNames,
  );

  const dispatch = useDispatch();
  const sendModal = useObjectSelector(state => state.sendModal);
  const activeAccount = useObjectSelector(
    state => state.authentication.activeAccount,
  );
  const activeCoinList = useObjectSelector(state => state.coins.activeCoinList);

  const goBack = useCallback(() => {
    props.setModalHeight();
    props.navigation.navigate(SEND_MODAL_FORM_STEP_FORM);
  }, [props]);

  const submitData = useCallback(async () => {
    const requestContext = {
      sessionScope: captureSessionScope(Store.getState()),
    };

    try {
      await props.setLoading(true);
      assertSessionCurrent(requestContext);
      await props.setPreventExit(true);
      assertSessionCurrent(requestContext);

      const {identityaddress} = verusId.identity;
      const {coinObj} = sendModal;

      const linked = await linkVerusId(
        identityaddress,
        verusId.fullyqualifiedname,
        coinObj.id,
        requestContext,
      );

      assertSessionCurrent(requestContext);

      // Shared app storage is left as it is. Say why instead of reporting a link.
      if (linked === false) throw new Error(STORAGE_IDENTITY_NOT_LINKABLE);

      await updateVerusIdWallet(requestContext);
      assertSessionCurrent(requestContext);
      clearChainLifecycle(coinObj.id);
      const setUserCoinsAction = setUserCoins(activeCoinList, activeAccount.id);
      dispatch(setUserCoinsAction);

      refreshActiveChainLifecycles(
        setUserCoinsAction.payload.activeCoinsForUser,
      );

      props.navigation.navigate(SEND_MODAL_FORM_STEP_RESULT, {
        verusId,
        friendlyNames,
      });
    } catch (e) {
      Alert.alert('Error', e.message);
    }

    props.setPreventExit(false);
    props.setLoading(false);
  }, [
    verusId,
    friendlyNames,
    sendModal,
    activeAccount,
    activeCoinList,
    dispatch,
    props,
  ]);

  return LinkIdentityConfirmRender({
    verusId,
    friendlyNames,
    goBack,
    submitData,
    ownedByUser: !!props.route.params.ownedByUser,
    ownedAddress: props.route.params.ownedAddress || '',
  });
};

export default LinkIdentityConfirm;
