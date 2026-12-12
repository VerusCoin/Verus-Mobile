/* One service registry reuses the existing feature screens. */

import React, {useEffect, useState} from 'react';
import {CommonActions} from '@react-navigation/native';
import {
  CONNECTED_APPS_SERVICE_ID,
  GIFT_CARD_SERVICE_ID,
  PBAAS_PRECONVERT_SERVICE_ID,
  VERUSID_SERVICE_ID,
  WYRE_SERVICE_ID,
} from '../../../utils/constants/services';
import VerusIdService from '../ServiceComponents/VerusIdService/VerusIdService';
import WyreService from '../ServiceComponents/WyreService/WyreService';
import PbaasPreconvertService from '../ServiceComponents/PbaasPreconvertService/PbaasPreconvertService';
import GiftCardService from '../ServiceComponents/GiftCardService/GiftCardService';
import LinkedAppInstances from '../../DeepLink/LinkedAppInstances/LinkedAppInstances';

const SERVICE_COMPONENTS = {
  [WYRE_SERVICE_ID]: WyreService,
  [VERUSID_SERVICE_ID]: VerusIdService,
  [PBAAS_PRECONVERT_SERVICE_ID]: PbaasPreconvertService,
  [GIFT_CARD_SERVICE_ID]: GiftCardService,
  [CONNECTED_APPS_SERVICE_ID]: LinkedAppInstances,
};
const SERVICES_OVERVIEW_ROUTE = 'Services';

/**
 * A notification can open this screen before the Services stack has ever been
 * mounted, which makes it the stack's only route: there is no way back and the
 * Services overview stays unreachable for the session. Put the overview
 * beneath it. Reusing this route's key keeps the mounted screen and its state.
 */
export const overviewBeneathServiceAction = (state, route) => {
  if (
    !state ||
    !Array.isArray(state.routes) ||
    !state.routeNames?.includes(SERVICES_OVERVIEW_ROUTE) ||
    state.routes[0]?.key !== route?.key ||
    state.routes[0]?.name === SERVICES_OVERVIEW_ROUTE
  ) {
    return null;
  }

  return {
    ...CommonActions.reset({
      index: state.routes.length,
      routes: [
        {name: SERVICES_OVERVIEW_ROUTE},
        ...state.routes.map(({key, name, params}) => ({key, name, params})),
      ],
    }),
    target: state.key,
  };
};

export default function Service({navigation, route}) {
  const service = route.params.service;
  const [, setStackRevision] = useState(0);

  useEffect(() => {
    const action = overviewBeneathServiceAction(navigation.getState?.(), route);
    if (!action) return;

    navigation.dispatch(action);
    // Render again so the service's own header can offer its back button.
    setStackRevision(revision => revision + 1);
  }, [navigation, route.key]);

  // Connected Apps is never blocked by the Experimental deeplinks setting:
  // existing approvals and storage must stay manageable
  // (and revocable) after the setting is turned off. Starting a new
  // authorization and honouring delegated requests are gated at their own
  // entry points.
  const ServiceComponent = SERVICE_COMPONENTS[service];
  return ServiceComponent ? (
    <ServiceComponent navigation={navigation} route={route} />
  ) : null;
}
