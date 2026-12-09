import {getStoredProvisioningRequestKey} from '../../../../../utils/verusid/provisioningRequestState';
import store from '../../../../../store';
import axios from "axios";
import { requestServiceStoredData } from '../../../../../utils/auth/authBox';
import { VERUSID_SERVICE_ID } from '../../../../../utils/constants/services';
import { modifyServiceStoredDataForUser } from '../services';
import { coinsList } from '../../../../../utils/CoinData/CoinsList';
import { getIdentity } from "../../../../../utils/api/channels/verusid/callCreators";
import { primitives } from 'verusid-ts-client';
import { convertFqnToDisplayFormat } from '../../../../../utils/fullyqualifiedname';
import { NOTIFICATION_TYPE_VERUSID_READY, NOTIFICATION_TYPE_VERUSID_ERROR, NOTIFICATION_TYPE_VERUSID_FAILED } from '../../../../../utils/constants/services';
import { NOTIFICATION_ICON_ERROR, NOTIFICATION_ICON_VERUSID } from '../../../../../utils/constants/notifications';
import { updatePendingVerusIds } from "../../../channels/verusid/dispatchers/VerusidWalletReduxManager"
import { dispatchAddNotification } from '../../../notifications/dispatchers/notifications';
import { VerusIdProvisioningNotification, BasicNotification } from '../../../../../utils/notification';
import { dispatchRemoveNotification } from '../../../../actions/notifications/dispatchers/notifications';
import { verifyIdProvisioningResponse } from "../../../../../utils/api/channels/vrpc/requests/verifyIdProvisioningResponse";
import {
  captureSessionScope,
  sessionScopeIsCurrent,
} from '../../../updates/sessionRequests';

const getOriginatingContext = requestContext => {
  const sessionScope =
    requestContext?.sessionScope ||
    (requestContext?.sessionScoped ? requestContext : null) ||
    captureSessionScope(store.getState());

  return {
    ...(requestContext || {}),
    sessionScope,
  };
};

const assertOriginatingSessionCurrent = requestContext => {
  const context = getOriginatingContext(requestContext);

  if (
    context.signal?.aborted === true ||
    !sessionScopeIsCurrent(store.getState(), context.sessionScope)
  ) {
    const error = new Error(
      'Account changed while VerusID data was being updated.',
    );
    error.code = 'SESSION_CHANGED';
    throw error;
  }

  return context;
};

const getOriginatingAccountHash = requestContext => {
  const context = assertOriginatingSessionCurrent(requestContext);
  const accountHash = context.sessionScope.accountHash;

  if (accountHash == null) {
    throw new Error('You must be signed in for VerusID functions');
  }

  return {accountHash, context};
};

// These transformations also let authorization save confirmed identity links
// with its job in one write. Always apply them to the latest queued document.
export const withLinkedVerusId = (
  current,
  iAddress,
  fqn,
  chain,
  {reclaimStorage = false} = {},
) => {
  const storage = current.storage_ids?.[chain]?.[iAddress];
  if (storage && !reclaimStorage) return current;
  const name = convertFqnToDisplayFormat(fqn);
  if (!storage && current.linked_ids?.[chain]?.[iAddress] === name)
    return current;

  const updated = {
    ...current,
    linked_ids: {
      ...(current.linked_ids || {}),
      [chain]: {...(current.linked_ids?.[chain] || {}), [iAddress]: name},
    },
  };

  // Only confirmed removal of every app signing key may reclaim storage.
  // Ordinary linking must continue to respect its Connected Apps classification.
  if (storage) {
    const remaining = {...current.storage_ids[chain]};
    delete remaining[iAddress];
    updated.storage_ids = {...current.storage_ids, [chain]: remaining};
  }
  return updated;
};

export const withStorageVerusId = (
  current,
  iAddress,
  fqn,
  chain,
  userIdentityID,
  delegator,
) => {
  if (!userIdentityID)
    throw new Error('Storage needs an authorizing user identity.');

  const previous = current.storage_ids?.[chain]?.[iAddress];
  const name = convertFqnToDisplayFormat(fqn || iAddress);
  const knownDelegator = previous?.delegators?.[userIdentityID];
  if (
    delegator &&
    Object.values(previous?.delegators || {}).some(known =>
      known.identityID !== delegator.identityID || known.systemID !== delegator.systemID)
  ) {
    throw new Error('This storage identity is already linked to another app.');
  }
  if (
    (!delegator || knownDelegator) &&
    current.linked_ids?.[chain]?.[iAddress] === undefined &&
    previous?.name === name &&
    previous.userIdentityIDs?.includes(userIdentityID)
  ) {
    return current;
  }

  const linked = {...(current.linked_ids?.[chain] || {})};
  delete linked[iAddress];

  return {
    ...current,
    linked_ids: {...(current.linked_ids || {}), [chain]: linked},
    storage_ids: {
      ...(current.storage_ids || {}),
      [chain]: {
        ...(current.storage_ids?.[chain] || {}),
        [iAddress]: {
          ...previous,
          name,
          ...(delegator ? {delegators: {...previous?.delegators, [userIdentityID]: delegator}} : {}),
          userIdentityIDs: [
            ...new Set([...(previous?.userIdentityIDs || []), userIdentityID]),
          ],
        },
      },
    },
  };
};

// Every writer updates the latest data inside the storage queue. A link must
// never undo a concurrent classification as shared storage.
export const linkVerusId = async (iAddress, fqn, chain, requestContext) => {
  const {accountHash, context} = getOriginatingAccountHash(requestContext);
  let linked = false;

  await modifyServiceStoredDataForUser(
    current => {
      linked = !current.storage_ids?.[chain]?.[iAddress];
      return withLinkedVerusId(current, iAddress, fqn, chain);
    },
    VERUSID_SERVICE_ID,
    accountHash,
    context,
  );
  return linked;
};

/** Classify confirmed app storage and unlink it in the same encrypted write. */
export const markVerusIdAsStorage = async (
  iAddress,
  fqn,
  chain,
  userIdentityID,
  requestContext,
) => {
  const {accountHash, context} = getOriginatingAccountHash(requestContext);

  return modifyServiceStoredDataForUser(
    current => {
      context.assertActive?.();
      return withStorageVerusId(current, iAddress, fqn, chain, userIdentityID);
    },
    VERUSID_SERVICE_ID,
    accountHash,
    context,
  );
};

export const unlinkVerusId = async (iAddress, chain, requestContext) => {
  const {accountHash, context} = getOriginatingAccountHash(requestContext);

  return modifyServiceStoredDataForUser(
    current => {
      const identities = {...(current.linked_ids?.[chain] || {})};
      delete identities[iAddress];
      return {
        ...current,
        linked_ids: {...(current.linked_ids || {}), [chain]: identities},
      };
    },
    VERUSID_SERVICE_ID,
    accountHash,
    context,
  );
};

export const setRequestedVerusId = async (
  iAddress,
  provisioningDetails,
  chain,
  requestContext,
) => {
  const {accountHash, context} = getOriginatingAccountHash(requestContext);
  // Track accepted provisioning, without retaining a replayable login request.
  const details = {
    status: provisioningDetails.status,
    requestKey: getStoredProvisioningRequestKey(provisioningDetails) || context.provisioningRequestKey,
    fqn: provisioningDetails.fqn,
    signingId: provisioningDetails.signingId,
    createdAt: provisioningDetails.createdAt,
    infoUri: provisioningDetails.infoUri,
    provisioningName: provisioningDetails.provisioningName,
    notificationUid: provisioningDetails.notificationUid,
    error_desc: provisioningDetails.error_desc,
  };

  return modifyServiceStoredDataForUser(
    current => ({
      ...current,
      pending_ids: {
        ...(current.pending_ids || {}),
        [chain]: {...(current.pending_ids?.[chain] || {}), [iAddress]: details},
      },
    }),
    VERUSID_SERVICE_ID,
    accountHash,
    context,
  );
};

export const deleteProvisionedIds = async (iAddress, chain, completed = false, requestContext = null) => {
  if (completed != null && typeof completed === 'object') {
    requestContext = completed;
    completed = false;
  }
  const {accountHash, context} = getOriginatingAccountHash(requestContext);

  return modifyServiceStoredDataForUser(
    current => {
      const identities = {...(current.pending_ids?.[chain] || {})};
      const pending = identities[iAddress];
      const requestKey = getStoredProvisioningRequestKey(pending);
      const completedRequests = {...(current.completed_provisioning_requests || {})};
      if (completed && requestKey) {
        completedRequests[requestKey] = {
          chainId: chain, iAddress, requestKey, fqn: pending.fqn,
          completedAt: Math.floor(Date.now() / 1000),
        };
      }
      delete identities[iAddress];
      return {
        ...current,
        completed_provisioning_requests: completedRequests,
        pending_ids: {...(current.pending_ids || {}), [chain]: identities},
      };
    },
    VERUSID_SERVICE_ID,
    accountHash,
    context,
  );
};

export const deleteAllProvisionedIds = async requestContext => {
  const {accountHash, context} = getOriginatingAccountHash(requestContext);

  return modifyServiceStoredDataForUser(
    current => ({...current, pending_ids: {}, completed_provisioning_requests: {}}),
    VERUSID_SERVICE_ID,
    accountHash,
    context,
  );
};

export const checkVerusIdNotificationsForUpdates = async requestContext => {
  const context = assertOriginatingSessionCurrent(requestContext);
  const state = store.getState();
  const accountHash = context.sessionScope.accountHash;
  const assertCurrent = () => assertOriginatingSessionCurrent(context);

  const getPotentialPrimaryAddresses = async (coinObj, channel) => {

    let addresses = [];
    try {addresses = state.authentication.activeAccount.keys[coinObj.id].vrpc.addresses;}
    catch (e) {}

    return addresses;
  };

  if (state.authentication.activeAccount == null || accountHash == null) {
    throw new Error('You must be signed in for ID provisioning functions');
  }
  const isTestnet = Object.keys(state.authentication.activeAccount.testnetOverrides).length > 0;

  const system = isTestnet ? coinsList.VRSCTEST : coinsList.VRSC;
  const ticker = system.id;

  // Itterate through all pending IDs and check for updates
  const pendingIds = Object.entries(
    state.channelStore_verusid.pendingIds || {},
  ).reduce((allPending, [chain, ids]) => {
    allPending[chain] = Object.entries(ids || {}).reduce(
      (pendingForChain, [identityAddress, details]) => {
        pendingForChain[identityAddress] = {...details};
        return pendingForChain;
      },
      {},
    );
    return allPending;
  }, {});

  const serviceData = await requestServiceStoredData(VERUSID_SERVICE_ID);
  assertCurrent();
  const currentLinkedIdentities =  Object.keys(serviceData.linked_ids && serviceData.linked_ids[ticker] || {});

  const notifyIdentityReady = (identityAddress, fqn, notificationUid) => {
    const displayName = fqn ? convertFqnToDisplayFormat(fqn) : identityAddress;
    const notification = new VerusIdProvisioningNotification(
      'Link VerusID',
      [displayName, ' is ready'],
      notificationUid,
      accountHash,
      identityAddress,
      ticker,
    );
    notification.icon = NOTIFICATION_ICON_VERUSID;
    assertCurrent();
    dispatchAddNotification(notification);
  };

  if (pendingIds[ticker]) {
    const details = Object.keys(pendingIds[ticker]);
    for (const iaddress of details) {
      assertCurrent();
      
      // Once a ready ID is linked, its pending tracking record is no longer needed.
      if (pendingIds[ticker][iaddress].status === NOTIFICATION_TYPE_VERUSID_READY) {
        if (currentLinkedIdentities.indexOf(iaddress) > -1) {
          await deleteProvisionedIds(iaddress, ticker, true, context);
          assertCurrent();
          await updatePendingVerusIds(context);
          assertCurrent();
          await dispatchRemoveNotification(pendingIds[ticker][iaddress].notificationUid);
          assertCurrent();
        } else {
          const {notificationUid, fqn} = pendingIds[ticker][iaddress];
          const notification = state.notifications?.directory?.[notificationUid];

          // Rebuild an existing ready action from accepted identity metadata.
          // Dismissed notices stay dismissed; original requests are never replayed.
          if (notification &&
              (notification.identityAddress !== iaddress || notification.chain !== ticker)) {
            notifyIdentityReady(iaddress, fqn, notificationUid);
          }
        }
        continue;
      } 
        
        if (pendingIds[ticker][iaddress].status !== NOTIFICATION_TYPE_VERUSID_READY) {
          // Check the provider's status address on every check, so a failure
          // shows within about a minute. The signature and signer checks below
          // stay, and an unreachable status address still waits 20 minutes.
        let errorFound = false;
        try {
          if (pendingIds[ticker][iaddress].infoUri) {
            
            const response = await axios.get(
              pendingIds[ticker][iaddress].infoUri,
              context.signal ? {signal: context.signal} : undefined,
            );
            assertCurrent();
            const responseData = new primitives.LoginConsentProvisioningResponse(response.data);
            const signingId = pendingIds[ticker][iaddress].signingId;

            const verified = await verifyIdProvisioningResponse(system, response.data);
            assertCurrent();

            if (!signingId || responseData.signing_id !== signingId || !verified) {
              throw new Error('Failed to verify response from service');
            }
            
            if (responseData.decision.result.state === primitives.LOGIN_CONSENT_PROVISIONING_RESULT_STATE_FAILED.vdxfid &&
                pendingIds[ticker][iaddress].status !== NOTIFICATION_TYPE_VERUSID_FAILED) {

              // A provider failure does not prove the identity was never created.
              // Retain the request and continue checking the chain below. Only
              // report a newly observed failure, so dismissed notices stay dismissed.
              pendingIds[ticker][iaddress].status = NOTIFICATION_TYPE_VERUSID_FAILED;
              pendingIds[ticker][iaddress].error_desc = [
                `${pendingIds[ticker][iaddress].provisioningName.split(".")[0]}@`,
                ' failed to create identity.',
              ];

              const newVerusIdProvisioningNotification = new BasicNotification (
                "Request a new provisioning attempt from the service.",
                pendingIds[ticker][iaddress].error_desc,
                pendingIds[ticker][iaddress].notificationUid,
                accountHash,
              ); 
              await setRequestedVerusId(
                iaddress,
                pendingIds[ticker][iaddress],
                ticker,
                context,
              );
              assertCurrent();
              await updatePendingVerusIds(context);
              assertCurrent();
              newVerusIdProvisioningNotification.icon = NOTIFICATION_ICON_ERROR;
              assertCurrent();
              dispatchAddNotification(newVerusIdProvisioningNotification);
            }
          } 
        } catch (e) {
          // A session change is not a provisioning/network failure. Re-assert
          // here so it escapes without mutating the newly active account.
          assertCurrent();

          if ((pendingIds[ticker][iaddress].createdAt + 1200) < Math.floor(Date.now() / 1000) &&
                pendingIds[ticker][iaddress].status !== NOTIFICATION_TYPE_VERUSID_ERROR) {

            assertCurrent();
            pendingIds[ticker][iaddress].status = NOTIFICATION_TYPE_VERUSID_ERROR;
            pendingIds[ticker][iaddress].error_desc = [`${pendingIds[ticker][iaddress].provisioningName}@`, ` connection error. Provisioning status unknown.`]
            pendingIds[ticker][iaddress].createdAt = Math.floor(Date.now() / 1000) + 1200;
            await setRequestedVerusId(
              iaddress,
              pendingIds[ticker][iaddress],
              ticker,
              context,
            );
            assertCurrent();
            await updatePendingVerusIds(context);
            assertCurrent();
            errorFound = true;
          }
        } 

        if (errorFound) {
          const newBasicNotification = new BasicNotification (
            "",
            pendingIds[ticker][iaddress].error_desc,
            null,
            accountHash
          );  
          newBasicNotification.icon = NOTIFICATION_ICON_ERROR;
          newBasicNotification.uid = pendingIds[ticker][iaddress].notificationUid;
          assertCurrent();
          dispatchAddNotification(newBasicNotification);
          continue;
        }
        
      }

      const identity = await getIdentity(system.system_id, iaddress);
      assertCurrent();
      const addrs = await getPotentialPrimaryAddresses(system);
      assertCurrent();
      let isInWallet = false;

      if (identity.result) {
        for (const address of identity.result.identity.primaryaddresses) {
          if (addrs.includes(address)) {
            isInWallet = true;
            break;
          }
        }
      }

      if (isInWallet) {

        assertCurrent();
        pendingIds[ticker][iaddress].status = NOTIFICATION_TYPE_VERUSID_READY;

        await setRequestedVerusId(
          iaddress,
          pendingIds[ticker][iaddress],
          ticker,
          context,
        );
        assertCurrent();
        await updatePendingVerusIds(context);
        assertCurrent();

        notifyIdentityReady(
          iaddress,
          identity.result.fullyqualifiedname,
          pendingIds[ticker][iaddress].notificationUid,
        );
      }
    }
  }
};
