import {loadIdentityRevision} from 'verusid-ts-client';

import store from '../../store';
import {DLIGHT_PRIVATE} from '../constants/intervalConstants';
import {CoinDirectory} from '../CoinData/CoinDirectory';
import {requestServiceStoredData} from '../auth/authBox';
import {VERUSID_SERVICE_ID} from '../constants/services';
import {authorizationSource} from './controls';
import {identityKey as keyOf} from './identityState';
import {
  assertAuthorizationCredentialsComplete,
  loadAuthorizationCredentials,
} from './credentials';
import {
  assertAuthorizationContext,
  authorizationChainState,
  readAuthorizationJobs,
} from './jobs';
import {authorizationStorageOwnerKey} from './reviewSelections';
import {readStorageRelationships} from './storageManagement';
import {
  isSameStorageApp,
  pendingStorageForOtherApps,
  storageBindingKey,
} from './storageExclusivity';

export const loadStorageOwnerView = async (
  user,
  context,
  otherLinkedUser = false,
) => {
  const source = authorizationSource(user.systemID, context);
  const current = await loadIdentityRevision(source, user);
  assertAuthorizationContext(context);

  const address = current.identity.privateaddress;
  if (!address) return null;

  if (otherLinkedUser) {
    // A linked identity may use another wallet's shielded address. Its
    // encrypted approvals cannot establish storage ownership for this profile.
    const shieldedKey =
      store.getState().authentication.activeAccount.keys?.[source.coin.id]?.[
        DLIGHT_PRIVATE
      ];

    if (
      !shieldedKey ||
      (shieldedKey.addresses?.length &&
        !shieldedKey.addresses.includes(address))
    ) {
      return null;
    }
  }

  // Only a complete view can vouch for which app uses a storage identity.
  return assertAuthorizationCredentialsComplete(
    await loadAuthorizationCredentials(user, context),
  );
};

/**
 * Grants live on user identities. Scan linked users as well as local storage
 * records so a restored wallet can recognize an existing app's storage.
 *
 * One linked identity that cannot be read (revoked, shared with a foreign key,
 * a corrupt record, an unreachable chain) no longer fails the review. It also
 * never frees storage: everything this wallet knows that owner to use is
 * returned as unavailable.
 */
export const loadUnavailableAppStorage = async (
  app,
  user,
  selectedView,
  context,
  data,
  grantsByStorage,
) => {
  const service = data || (await requestServiceStoredData(VERUSID_SERVICE_ID));
  assertAuthorizationContext(context);

  const source = authorizationSource(user.systemID, context);
  const jobs = service.authorizationJobs
    ? readAuthorizationJobs(service, context)
    : {};
  const unavailable = pendingStorageForOtherApps(
    jobs,
    app,
    context.network,
    job => authorizationChainState(job.id, context).grant,
  );
  const sameJobApp = job =>
    isSameStorageApp(app, job.appId, job.appSystemId || job.systemId);

  const users = new Map();
  const registry = new Map();
  const registrySystems = new Map();
  const ownersByStorage = new Map();
  const unreadableOwners = [];
  const ownJobs = Object.values(jobs).filter(
    job => job.grantID && job.network === context.network,
  );

  const addOwner = (storage, ownerID) => {
    if (!ownersByStorage.has(storage)) {
      ownersByStorage.set(storage, new Set());
    }

    ownersByStorage.get(storage).add(ownerID);
  };

  // The registry can still contain storage on a chain with no linked users.
  for (const chain of new Set([
    ...Object.keys(service.linked_ids || {}),
    ...Object.keys(service.storage_ids || {}),
  ])) {
    let coin = source.coin;
    if (chain !== source.coin.id) {
      // Saved keys can name a chain this build no longer knows. Nothing on it
      // can be selected here, so it is skipped rather than failing the review.
      try {
        coin = CoinDirectory.getBasicCoinObj(chain);
      } catch (_) {
        continue;
      }
      if (!coin?.system_id) continue;
    }
    if (!!coin.testnet !== !!source.coin.testnet) continue;

    const systemID = chain === source.coin.id ? user.systemID : coin.system_id;
    const storage = service.storage_ids?.[chain] || {};

    for (const identityID of Object.keys(service.linked_ids?.[chain] || {})) {
      if (!storage[identityID]) {
        const owner = {systemID, identityID};
        users.set(keyOf(owner), owner);
      }
    }

    for (const [storageID, entry] of Object.entries(storage)) {
      const storage = storageBindingKey({storageID}, systemID);
      registry.set(storage, entry);
      registrySystems.set(storage, systemID);

      for (const [ownerID, delegator] of Object.entries(
        entry.delegators || {},
      )) {
        addOwner(storage, ownerID);
        if (!isSameStorageApp(app, delegator.identityID, delegator.systemID)) {
          unavailable.add(storage);
        }
      }
    }
  }

  const inspectView = (owner, view) => {
    if (!view?.storageBindings.length) return;

    for (const binding of readStorageRelationships(view)) {
      const storage = storageBindingKey(binding, owner.systemID);
      const ownerID = authorizationStorageOwnerKey(
        owner,
        binding.storageSystemID,
      );
      addOwner(storage, ownerID);

      if (binding.appID) {
        if (!isSameStorageApp(app, binding.appID, binding.appSystemID)) {
          unavailable.add(storage);
        } else if (grantsByStorage) {
          // Only a manifest-backed credential can vouch for another instance's
          // keys. The local storage registry and saved jobs identify owners only.
          const grant = view.grants.find(
            entry => entry.record.data.grantID === binding.grantID,
          );
          if (grant?.identities?.delegate && grant.identities.delegator) {
            if (!grantsByStorage.has(storage)) {
              grantsByStorage.set(storage, new Set());
            }
            grantsByStorage.get(storage).add(grant.identities);
          }
        }
      } else {
        // A storage binding can outlive its grant. Use the saved authorization
        // jobs only when every match for this grant and user names the same app.
        const matches = ownJobs.filter(
          job =>
            job.grantID === binding.grantID &&
            job.selectedIdentity &&
            keyOf(job.selectedIdentity) === keyOf(owner) &&
            (!binding.appSystemID ||
              binding.appSystemID === (job.appSystemId || job.systemId)),
        );

        if (!matches.length || matches.some(job => !sameJobApp(job))) {
          unavailable.add(storage);
        }
      }
    }
  };

  inspectView(user, selectedView);
  users.delete(keyOf(user));

  // The selected user's view was supplied by the caller. Read each remaining
  // owner's credentials within the same revision-checked scope.
  for (const owner of users.values()) {
    try {
      // The strict read and strict record check stay in force: a view that
      // loads is complete, and only a complete view can vouch for anything.
      inspectView(owner, await loadStorageOwnerView(owner, context, true));
    } catch (error) {
      assertAuthorizationContext(context);
      if (error.code === 'SESSION_CHANGED') throw error;
      unreadableOwners.push(owner);
    }
  }

  // An unreadable owner contributes no knowledge, so nothing it may be using
  // can be offered. Its approvals might name another app for any storage the
  // wallet's records or saved requests connect it to.
  for (const owner of unreadableOwners) {
    for (const [storage, entry] of registry) {
      const ownerID = authorizationStorageOwnerKey(
        owner,
        registrySystems.get(storage),
      );
      if (
        entry.userIdentityIDs?.includes(ownerID) ||
        Object.prototype.hasOwnProperty.call(entry.delegators || {}, ownerID)
      ) {
        unavailable.add(storage);
      }
    }

    for (const job of Object.values(jobs)) {
      if (
        job.network !== context.network ||
        !job.selectedIdentity ||
        keyOf(job.selectedIdentity) !== keyOf(owner)
      ) {
        continue;
      }

      for (const binding of job.storageBindings || []) {
        unavailable.add(storageBindingKey(binding, job.systemId));
      }
    }
  }

  // A foreign storage handoff can confirm before the main grant. Match its
  // receipt to the current local owner when the registry lacks an app identity.
  for (const job of ownJobs) {
    if (job.delivered || !job.selectedIdentity) continue;

    for (const binding of job.storageBindings || []) {
      const systemID = binding.storageSystemID || job.systemId;
      if (
        systemID === job.systemId ||
        !job.receipts?.some(receipt => receipt.systemId === systemID)
      ) {
        continue;
      }

      const ownerID = authorizationStorageOwnerKey(
        job.selectedIdentity,
        systemID,
      );
      const storage = `${systemID}:${binding.storageID}`;
      const entry = registry.get(storage);

      if (
        !entry?.userIdentityIDs?.includes(ownerID) ||
        entry.delegators?.[ownerID]
      ) {
        continue;
      }

      addOwner(storage, ownerID);
      if (!sameJobApp(job)) unavailable.add(storage);
    }
  }

  // Every recorded owner must be accounted for before storage can be reused.
  for (const [storage, entry] of registry) {
    const ownerIDs = entry.userIdentityIDs || [];
    const knownOwners = ownersByStorage.get(storage);
    if (!ownerIDs.length || ownerIDs.some(id => !knownOwners?.has(id))) {
      unavailable.add(storage);
    }
  }

  assertAuthorizationContext(context);
  return unavailable;
};
