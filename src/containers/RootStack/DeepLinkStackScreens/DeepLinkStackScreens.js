import React from 'react';
import { createStackNavigator } from "@react-navigation/stack";
import { defaultHeaderOptions } from '../../../utils/navigation/header';
import DeepLink from '../../DeepLink/DeepLink';
import LoginRequestIdentity from '../../DeepLink/LoginRequestIdentity/LoginRequestIdentity';
import LoginRequestComplete from '../../DeepLink/LoginRequestComplete/LoginRequestComplete';
// Kept for delegated (app-scoped) responses and their resume path. Other
// requests finish on the redesigned delivery sheet in GenericRequestHome.
import GenericRequestComplete from '../../DeepLink/GenericRequestComplete/GenericRequestComplete';
// Redesign 2026-12-09: the Connect screens replace the lead developer's
// AppAuthorizationRequestInfo and LinkedAppInstances (kept as legacy files).
// The route names stay, so his navigation targets keep working.
import AppConnectRequest from '../../DeepLink/AppConnectRequest/AppConnectRequest';
import ConnectedApps from '../../DeepLink/ConnectedApps/ConnectedApps';

const DeepLinkStack = createStackNavigator();

const DeepLinkStackScreens = props => {
  return (
    <DeepLinkStack.Navigator
      initialRouteName="VerifyDeepLink"
      screenOptions={defaultHeaderOptions}
    >
      <DeepLinkStack.Screen
        name="AppAuthorizationRequestInfo"
        component={AppConnectRequest}
        options={{headerShown: false}}
      />
      <DeepLinkStack.Screen
        name="LinkedAppInstances"
        component={ConnectedApps}
        options={{headerShown: false}}
      />
      <DeepLinkStack.Screen
        name="VerifyDeepLink"
        component={DeepLink}
        options={{
          headerShown: false
        }}
      />
      <DeepLinkStack.Screen
        name="GenericRequestComplete"
        component={GenericRequestComplete}
        options={{
          headerShown: false
        }}
      />
      <DeepLinkStack.Screen
        name="LoginRequestIdentity"
        component={LoginRequestIdentity}
        options={{
          headerRight: () => null,
          title: "Select Identity"
        }}
      />
      <DeepLinkStack.Screen
        name="LoginRequestComplete"
        component={LoginRequestComplete}
        options={{
          headerShown: false
        }}
      />
    </DeepLinkStack.Navigator>
  );
};

export default DeepLinkStackScreens
