import {GetIdentityRequest} from 'verus-typescript-primitives';
import {loadIdentityRevision} from 'verusid-ts-client';
import VrpcProvider from '../vrpc/vrpcInterface';
import {convertFqnToDisplayFormat} from '../fullyqualifiedname';
import {identityLabel} from '../../containers/Services/ServiceComponents/VerusIdService/IdentityRegistration/presentation';
import {loadAuthorizationCredentials} from './credentials';
import {
  authorizationSource,
  withAuthorizationReadScope,
} from './controls';
import {identityKey} from './identityState';
import {
  assertAuthorizationContext,
  authorizationChainState,
  loadAuthorizationJobs,
} from './jobs';
import {STORAGE_ACCESS_STATE} from './constants';
import {authorizationStorageOwnerKey} from './reviewSelections';
import {
  inspectAuthorizationStorageAccess,
  listAuthorizationStorageAccess,
} from './storageManagement';

// Re-entering the screen reuses the last inventory for a short time. It lives
// in memory only; a refresh or a completed action reads again.
const INVENTORY_MAX_AGE_MS = 60000;
let lastInventory = null;

export const invalidateConnectedApps = () => {
  lastInventory = null;
};

/**
 * Collect display rows across the profile's linked identities. Current encrypted
 * credentials supply approvals; the local journal only identifies the app for
 * storage records retained after an instance's approval was removed.
 */
export const loadConnectedApps = async (
  identities,
  requestContext,
  {fresh = false} = {},
) => {
  assertAuthorizationContext(requestContext);
  if (!identities.length) return {apps: [], errors: [], unassignedStorage: []};
  // One load derives the profile's keys and reads each storage identity once.
  const context = {
    ...requestContext,
    walletKeys: new Map(),
    storageControls: new Map(),
  };
  const apps = new Map();
  const errors = [];
  const storageRows = new Map();
  const assignedStorage = new Set();
  const unreadUsers = new Set();
  const namesBySystem = new Map();
  const users = new Map();
  let jobs = [];
  let journal = null;

  for (const identity of identities) {
    const names = namesBySystem.get(identity.systemID) || {};
    if (identity.title && identity.title !== identity.identityID)
      names[identity.identityID] = identity.title;
    namesBySystem.set(identity.systemID, names);
    if (!identity.isStorage) {
      users.set(identityKey(identity), {
        identityID: identity.identityID,
        systemID: identity.systemID,
        title: identity.title || identityLabel(identity.identityID),
      });
    }
  }

  try {
    // Retain only display associations, not requests, gift keys or responses.
    const saved = Object.values(await loadAuthorizationJobs(context));
    // A saved request that progressed may have changed what is approved.
    journal = saved.map(job => [job.id, job.revision]);
    jobs = saved
      .filter(job => job.network === context.network)
      .map(job => {
        const delegateSystemID = job.systemId;
        // Storage on another chain is updated before the grant. Until the
        // request is delivered it may be shared without a linked owner.
        const partialStorage =
          job.delivered || authorizationChainState(job.id, context).grant
          ? []
          : (job.storageBindings || [])
              .filter(
                binding =>
                  binding.storageSystemID &&
                  binding.storageSystemID !== delegateSystemID &&
                  job.receipts?.some(
                    receipt => receipt.systemId === binding.storageSystemID,
                  ),
              )
              .map(binding => `${binding.storageSystemID}:${binding.storageID}`);
        return {
          id: job.id,
          partialStorage,
          users: [job.selectedIdentity]
            .filter(Boolean)
            .map(({identityID, systemID}) => ({identityID, systemID})),
          appID: job.appId,
          appSystemID: job.appSystemId,
          delegateSystemID,
          grantIDs: job.grantID ? [job.grantID] : [],
          storage: (job.storageBindings || []).map(binding => ({
            storageID: binding.storageID,
            storageSystemID: binding.storageSystemID ?? delegateSystemID,
          })),
        };
      });
  } catch (error) {
    assertAuthorizationContext(context);
    if (error.code === 'SESSION_CHANGED') throw error;
    errors.push({
      message: `Saved app information could not be read. ${error.message}`,
    });
  }

  const cacheKey =
    journal &&
    JSON.stringify([
      context.sessionScope,
      context.network,
      identities,
      journal,
    ]);
  if (
    !fresh &&
    cacheKey &&
    lastInventory?.key === cacheKey &&
    Date.now() - lastInventory.at < INVENTORY_MAX_AGE_MS
  ) {
    return lastInventory.result;
  }

  const appGroup = (appID, systemID) => {
    const key = `${systemID}:${appID}`;
    if (!apps.has(key))
      apps.set(key, {
        key,
        appID,
        systemID,
        approvalUnknown: false,
        instances: new Map(),
        storage: new Map(),
      });
    return apps.get(key);
  };

  // Keep one row per S so all apps share its current state and affected users.
  const storageRow = (storageID, storageSystemID) => {
    const key = `${storageSystemID}:${storageID}`;
    if (!storageRows.has(key))
      storageRows.set(key, {
        key,
        storageID,
        storageSystemID,
        hasCredentials: false,
        users: new Map(),
      });
    return storageRows.get(key);
  };

  const assignStorage = (row, appID, systemID) => {
    const app = appGroup(appID, systemID);
    app.storage.set(row.key, row);
    assignedStorage.add(row.key);
    return app;
  };

  // The inventory is only displayed, so its read phases skip the closing
  // re-read. Listing storage can adjust wallet links: it runs after its
  // identity's display-only phase, one identity at a time, on fresh reads.
  let linking = Promise.resolve();
  const oneAtATime = task => {
    const result = linking.then(task);
    linking = result.catch(() => {});
    return result;
  };

  // Each user has its own bounded read phase, so an unavailable identity does
  // not hide another identity's valid connections.
  const loaded = await Promise.all(
    [...users.values()].map(async user => {
      try {
        const binding = {identityID: user.identityID, systemID: user.systemID};
        const view = await withAuthorizationReadScope(
          {...context, displayOnly: true},
          async scoped => {
            const current = await loadIdentityRevision(
              authorizationSource(binding.systemID, scoped),
              binding,
            );
            // Ordinary linked IDs need not have a credential channel. Skip
            // them without opening keys; a grant requires this address.
            return current.identity.privateaddress
              ? loadAuthorizationCredentials(binding, scoped)
              : null;
          },
        );
        if (!view) return {user};
        return {
          user,
          view,
          ...(await oneAtATime(() =>
            listAuthorizationStorageAccess(binding, context, view),
          )),
        };
      } catch (error) {
        return {user, error};
      }
    }),
  );
  assertAuthorizationContext(context);

  for (const {user, view, storage, problems, error} of loaded) {
    if (error) {
      if (error.code === 'SESSION_CHANGED') throw error;
      unreadUsers.add(identityKey(user));
      errors.push({
        user,
        message: `${user.title}: ${
          error.message || 'Unable to read app access.'
        } Its approvals and storage are not shown.`,
      });
      continue;
    }
    if (!view) continue;

    const recordProblems = [
      ...(view.unreadable.length
        ? [
            `${view.unreadable.length} stored app record${
              view.unreadable.length === 1 ? '' : 's'
            } could not be read and ${
              view.unreadable.length === 1 ? 'is' : 'are'
            } not shown.`,
          ]
        : []),
      ...new Set(problems.map(problem => problem.message)),
    ];
    if (recordProblems.length) {
      errors.push({
        user,
        message: `${user.title}: ${recordProblems.join(
          ' ',
        )} The approvals and storage listed here can still be removed.`,
      });
    }

    for (const {record, identities} of view.grants) {
      if (!identities) {
        errors.push({
          user,
          message: `${user.title}: An app approval’s identity history could not be loaded. Refresh to identify its app and instance. Storage access can still be managed below.`,
        });
        continue;
      }
      const systemID = record.getDelegateSystemID(view.rootSystemID);
      const app = appGroup(
        identities.appID,
        record.getDelegatorSystemID(view.rootSystemID),
      );
      const key = `${systemID}:${identities.delegateID}`;
      if (!app.instances.has(key))
        app.instances.set(key, {
          key,
          delegateID: identities.delegateID,
          systemID,
          users: new Map(),
        });
      app.instances.get(key).users.set(identityKey(user), user);
    }

    for (const binding of storage) {
      // Removing storage access affects every app using S. Share its owners
      // across app groups so one removal can clear all affected user records.
      const row = storageRow(binding.storageID, binding.storageSystemID);
      row.hasCredentials = true;
      row.users.set(identityKey(user), user);
      let appID = binding.appID;
      let systemID = binding.appSystemID;
      if (!appID) {
        const matches = jobs.filter(
          job =>
            job.users.some(
              owner =>
                owner.identityID === user.identityID &&
                owner.systemID === user.systemID,
            ) &&
            job.delegateSystemID === user.systemID &&
            (!binding.appSystemID || job.appSystemID === binding.appSystemID) &&
            job.grantIDs.includes(binding.grantID) &&
            job.appSystemID &&
            job.appID,
        );
        const associations = new Map(
          matches.map(job => {
            const app = {appID: job.appID, systemID: job.appSystemID};
            return [`${app.systemID}:${app.appID}`, app];
          }),
        );
        if (associations.size === 1)
          ({appID, systemID} = associations.values().next().value);
      }

      if (binding.recordProblem) row.recordProblem = binding.recordProblem;

      if (appID) {
        const app = assignStorage(row, appID, systemID);
        if (binding.approvalUnknown) app.approvalUnknown = true;
      }
    }
  }

  // Revocation may remove every portable relationship before S is added back
  // to the wallet. Use an explicit historical S/system/U relationship only to
  // identify its app; history never creates an active approval or instance.
  for (const identity of identities.filter(item => item.isStorage)) {
    const row = storageRow(identity.identityID, identity.systemID);
    const hasLocalOwner = user =>
      identity.userIdentityIDs?.includes(
        authorizationStorageOwnerKey(user, identity.systemID),
      );
    const localOwners = [...users.values()].filter(hasLocalOwner);
    for (const owner of localOwners) row.users.set(identityKey(owner), owner);

    for (const job of jobs) {
      if (
        !job.appID ||
        !job.appSystemID ||
        !job.storage.some(
          binding =>
            binding.storageID === identity.identityID &&
            binding.storageSystemID === identity.systemID,
        )
      )
        continue;

      // The remote signing-key change can confirm before the local grant
      // transfers or links U. Match both the confirmed change and the local
      // registry owner so the wallet can take back S in that interval.
      if (job.partialStorage.includes(row.key)) {
        const missingOwner = job.users.find(
          owner =>
            owner.systemID === job.delegateSystemID &&
            !users.has(identityKey(owner)) &&
            hasLocalOwner(owner),
        );
        if (missingOwner) {
          row.users.set(identityKey(missingOwner), {
            ...missingOwner,
            title: identityLabel(missingOwner.identityID),
          });
          row.partialAuthorizationJobIds = [
            ...(row.partialAuthorizationJobIds || []),
            job.id,
          ];
          assignStorage(row, job.appID, job.appSystemID);
          continue;
        }
      }

      const owners = job.users.filter(
        owner =>
          owner.systemID === job.delegateSystemID &&
          users.has(identityKey(owner)) &&
          (!identity.userIdentityIDs?.length || hasLocalOwner(owner)),
      );
      if (!owners.length) continue;
      // History can label S without establishing a current managing user.
      // Only local ownership associations or portable records enable actions.
      const app = assignStorage(row, job.appID, job.appSystemID);
      if (owners.some(owner => unreadUsers.has(identityKey(owner))))
        app.approvalUnknown = true;
    }
  }

  // Storage control is independent of an app approval. Fetch each S once and
  // leave failed reads on the row so another app's controls remain available.
  if (storageRows.size)
    await withAuthorizationReadScope({...context, displayOnly: true}, scoped =>
      Promise.all(
        [...storageRows.values()].map(async row => {
          try {
            const {status, adoptable, authorityControlled} =
              await inspectAuthorizationStorageAccess(row, scoped);
            // Wallet-only storage with nothing left to remove is only useful
            // if it can be added to the wallet. When it cannot, the wallet
            // has no action to offer for it.
            row.status =
              status === STORAGE_ACCESS_STATE.WALLET_ONLY &&
              adoptable === false &&
              !row.hasCredentials
                ? STORAGE_ACCESS_STATE.NEEDS_RECOVERY
                : status;
            if (adoptable !== undefined) row.adoptable = adoptable;
            if (authorityControlled !== undefined)
              row.authorityControlled = authorityControlled;
          } catch (error) {
            assertAuthorizationContext(context);
            if (error.code === 'SESSION_CHANGED') throw error;
            row.status = STORAGE_ACCESS_STATE.UNAVAILABLE;
          }
        }),
      ),
    );

  // Resolve display names with one batched read per system. Failures keep
  // recognizable address labels and never change access.
  const addressesBySystem = new Map();
  const includeAddress = (systemID, address) => {
    if (namesBySystem.get(systemID)?.[address]) return;
    if (!addressesBySystem.has(systemID))
      addressesBySystem.set(systemID, new Set());
    addressesBySystem.get(systemID).add(address);
  };
  for (const app of apps.values()) {
    includeAddress(app.systemID, app.appID);
    for (const instance of app.instances.values())
      includeAddress(instance.systemID, instance.delegateID);
  }
  for (const storage of storageRows.values())
    includeAddress(storage.storageSystemID, storage.storageID);
  await Promise.all(
    [...addressesBySystem].map(async ([systemID, included]) => {
      const addresses = [...included];
      const names = namesBySystem.get(systemID) || {};
      namesBySystem.set(systemID, names);
      try {
        const responses = await VrpcProvider.getEndpoint(systemID).requestMany(
          addresses.map(address => new GetIdentityRequest(systemID, address)),
        );
        responses.forEach((response, index) => {
          const found = response?.result;
          if (
            !response?.error &&
            found?.fullyqualifiedname &&
            found.identity?.identityaddress === addresses[index]
          ) {
            names[addresses[index]] = convertFqnToDisplayFormat(
              found.fullyqualifiedname,
            );
          }
        });
      } catch (error) {
        errors.push({
          message:
            'Some identity names could not be loaded. Their addresses are shown instead.',
        });
      }
    }),
  );
  assertAuthorizationContext(context);

  const sortByTitle = (left, right) => left.title.localeCompare(right.title);
  const displayStorage = storage => ({
    ...storage,
    title: identityLabel(
      storage.storageID,
      namesBySystem.get(storage.storageSystemID),
      'Storage',
    ),
    users: [...storage.users.values()].sort(sortByTitle),
  });
  const result = {
    apps: [...apps.values()]
      .map(app => {
        const names = namesBySystem.get(app.systemID) || {};
        return {
          ...app,
          title: identityLabel(app.appID, names, 'App'),
          approvalUnknown:
            app.approvalUnknown ||
            [...app.storage.values()].some(storage =>
              [...storage.users.keys()].some(key => unreadUsers.has(key)),
            ),
          instances: [...app.instances.values()]
            .map(instance => ({
              ...instance,
              title: identityLabel(
                instance.delegateID,
                namesBySystem.get(instance.systemID),
                'App instance',
              ),
              users: [...instance.users.values()].sort(sortByTitle),
            }))
            .sort(sortByTitle),
          storage: [...app.storage.values()]
            .map(displayStorage)
            .sort(sortByTitle),
        };
      })
      .sort(sortByTitle),
    errors,
    unassignedStorage: [...storageRows.values()]
      .filter(storage => !assignedStorage.has(storage.key))
      .map(displayStorage)
      .sort(sortByTitle),
  };
  // A result with a failed read is shown but never reused.
  lastInventory =
    cacheKey && !errors.length ? {key: cacheKey, at: Date.now(), result} : null;
  return result;
};
