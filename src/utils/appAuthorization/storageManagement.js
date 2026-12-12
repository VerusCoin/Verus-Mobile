import {
  AuthorizationCredential,
  AuthorizationStorageBindingCredential,
  ContentMultiMapRemoveKey,
  verifyAppAuthorizationStorageManifest,
} from 'verus-typescript-primitives';
import {loadIdentityRevision} from 'verusid-ts-client';
import {
  assertAuthorizationCredentialsComplete,
  assertAuthorizationCredentialsCurrent,
  buildAuthorizationRemovals,
  encryptAuthorizationCredentials,
  invalidateAuthorizationCredentials,
  loadAuthorizationCredentials,
} from './credentials';
import {
  assertAuthorizationChain,
  assertIndependentIdentityControl,
  authorizationContext,
  authorizationSource,
  inspectIndependentIdentityControl,
  profileAuthorizationKeyIDs,
} from './controls';
import {identityControl, identityKey, sameRevision} from './identityState';
import store from '../../store';
import {requestServiceStoredData} from '../auth/authBox';
import {VERUSID_SERVICE_ID} from '../constants/services';
import {VRPC} from '../constants/intervalConstants';
import {
  markVerusIdAsStorage,
  withLinkedVerusId,
} from '../../actions/actions/services/dispatchers/verusid/verusid';
import {modifyServiceStoredDataForUser} from '../../actions/actions/services/dispatchers/services';
import {refreshLinkedIdentityWallet} from '../identityManagement/unlinkAfterUpdate';
import {
  assertAuthorizationContext,
  captureAuthorizationContext,
  getAuthorizationJob,
  grantReceipt,
} from './jobs';
import {
  confirmAuthorizationTransaction,
  submitAccessRemoval,
} from './transactions';
import {authorizationStorageOwnerKey} from './reviewSelections';
import {storageBindingKey} from './storageExclusivity';
import {STORAGE_ACCESS_STATE} from './constants';

const isSessionChange = error => error?.code === 'SESSION_CHANGED';

// A retained binding loses its grant's default after that approval is deleted.
// Resolve inheritance separately from manifest completeness so cleanup remains
// possible even when an approval's complete storage set is unavailable.
export const resolveAuthorizationStorageSystem = (view, record) => {
  if (record.data.storageSystemID !== undefined) return record.getSystemID();

  const systems = new Set(
    view.grants
      .filter(entry => entry.record.data.grantID === record.data.grantID)
      .map(entry => entry.record.getDelegateSystemID(view.rootSystemID)),
  );
  if (systems.size > 1) {
    throw new Error(
      'The storage record has conflicting inherited networks. Review the app’s approvals before removing access.',
    );
  }

  return record.getSystemID(
    systems.size ? systems.values().next().value : view.rootSystemID,
  );
};

/**
 * Collapse identical ciphertext copies of the user's portable storage maps.
 *
 * A bad record never hides the others: it is reported in `problems` and the
 * rows it affects carry `recordProblem`. Anything that selects storage for an
 * authorization or adopts an identity uses `readStorageRelationships`, which
 * rejects a view with any problem.
 */
export const inspectStorageRelationships = view => {
  const bindings = new Map();
  const checkedGrants = new Set();
  const badGrants = new Map();
  const problems = [];

  for (const {record} of view.storageBindings) {
    if (!(record instanceof AuthorizationStorageBindingCredential)) {
      problems.push({message: 'Invalid storage-management binding.'});
      continue;
    }

    let payload;
    try {
      payload = JSON.stringify(
        new AuthorizationStorageBindingCredential({
          ...record.data,
          storageSystemID: resolveAuthorizationStorageSystem(view, record),
        }).toPayload(),
      );
    } catch (error) {
      // Its network cannot be established, so it cannot be matched to a
      // storage identity. It is neither listed nor removed.
      problems.push({message: error.message, grantID: record.data.grantID});
      continue;
    }

    const id = `${record.data.grantID}:${record.recordID}`;
    const previous = bindings.get(id);
    if (previous && previous.payload !== payload) {
      const message =
        'Conflicting storage-management records require review before removing any signing key.';
      problems.push({message, grantID: record.data.grantID});
      // Keep both copies. Each names a storage identity the user may need to
      // take back, and removal only ever deletes the copy for that identity.
      previous.problem = message;
      bindings.set(`${id}:${payload}`, {record, payload, problem: message});
      continue;
    }

    bindings.set(id, {record, payload, problem: previous?.problem});
  }

  // Each binding is independently sufficient for cleanup. The grant's manifest
  // governs authorization, but removing one storage relationship can leave
  // other bindings behind after that grant has been deleted.
  const relationships = [...bindings.values()].map(({record, problem}) => {
    const binding = record.data;
    const grants = view.grants.filter(
      entry => entry.record.data.grantID === binding.grantID,
    );
    const grant = grants[0];
    const delegateSystemID = grant?.record.getDelegateSystemID(
      view.rootSystemID,
    );
    const storageSystemID = resolveAuthorizationStorageSystem(view, record);

    if (grant && !checkedGrants.has(binding.grantID)) {
      const grantPayload = entry =>
        JSON.stringify(
          new AuthorizationCredential({
            ...entry.record.data,
            delegateSystemID: entry.record.getDelegateSystemID(
              view.rootSystemID,
            ),
          }).toPayload(),
        );
      const payload = grantPayload(grant);
      const siblings = [...bindings.values()]
        .map(item => item.record)
        .filter(item => item.data.grantID === binding.grantID);
      const conflicting = grants.some(entry => grantPayload(entry) !== payload);
      let complete = false;
      try {
        complete =
          !conflicting &&
          verifyAppAuthorizationStorageManifest(
            grant.record,
            siblings,
            view.rootSystemID,
          );
      } catch (_) {
        // An unverifiable manifest is an incomplete one.
      }

      if (!complete) {
        const message =
          'Storage-management records are incomplete or conflicting. Restore the complete storage bindings before removing access.';
        problems.push({message, grantID: binding.grantID});
        badGrants.set(binding.grantID, {message, conflicting});
      }
      checkedGrants.add(binding.grantID);
    }

    const badGrant = badGrants.get(binding.grantID);
    const recordProblem = problem || badGrant?.message;
    // Contradictory copies of one approval cannot name its app reliably.
    const identities = badGrant?.conflicting ? undefined : grant?.identities;

    return {
      ...binding,
      storageSystemID,
      orphaned: !grant,
      approvalUnknown: !!grant && !identities,
      appID: identities?.appID,
      appSystemID: grant?.record.getDelegatorSystemID(view.rootSystemID),
      delegateSystemID,
      delegateID: identities?.delegateID,
      ...(recordProblem ? {recordProblem} : {}),
    };
  });

  return {relationships, problems};
};

/** The relationships of a view in which every record is sound. */
export const readStorageRelationships = view => {
  const {relationships, problems} = inspectStorageRelationships(view);
  if (problems.length) throw new Error(problems[0].message);
  return relationships;
};

/**
 * Current chain state of one storage identity with what this wallet holds of
 * its signing keys. One inventory load shares each read through
 * `context.storageControls`; every other caller reads fresh.
 */
const loadStorageControl = (binding, context) => {
  const key = storageBindingKey(binding);
  const shared = context.storageControls;
  if (shared?.has(key)) return shared.get(key);

  const pending = (async () => {
    const source = authorizationSource(binding.storageSystemID, context);
    const [current] = await Promise.all([
      loadIdentityRevision(source, {
        identityID: binding.storageID,
        systemID: binding.storageSystemID,
      }),
      assertAuthorizationChain(source, binding.storageSystemID),
    ]);
    assertAuthorizationContext(context);
    return {
      current,
      ...identityControl(
        current,
        profileAuthorizationKeyIDs(source.coin.testnet, context),
      ),
    };
  })();
  shared?.set(key, pending);
  return pending;
};

/**
 * Portable maps remain discoverable even after their app grants were deleted.
 * Returns the listed `storage` rows and the `problems` found in the records.
 */
export const listAuthorizationStorageAccess = async (
  user,
  options,
  suppliedView,
) => {
  const context = authorizationContext(
    captureAuthorizationContext(options),
    user,
  );
  const view =
    suppliedView || (await loadAuthorizationCredentials(user, context));
  assertAuthorizationContext(context);
  const read = inspectStorageRelationships(view);
  const problems = [...read.problems];
  let {relationships} = read;

  // After a restore, the user's portable records may be the only evidence of
  // storage ownership. Verify their source before adjusting local wallet links.
  if (
    view.source?.identityID !== user.identityID ||
    view.source?.systemID !== user.systemID ||
    view.storageBindings.some(
      entry =>
        entry.source?.identityID !== user.identityID ||
        entry.source?.systemID !== user.systemID,
    )
  ) {
    throw new Error(
      'Storage-management records must belong to the selected identity and network.',
    );
  }

  // A user identity is never its own storage. Such a record is not listed and
  // never changes a wallet link, but the user's other storage stays manageable.
  const selfBound = binding =>
    binding.storageSystemID === user.systemID &&
    binding.storageID === user.identityID;
  if (relationships.some(selfBound)) {
    problems.push({
      message:
        'Storage-management records must belong to the selected identity and network.',
    });
    relationships = relationships.filter(binding => !selfBound(binding));
  }

  const ownerSource = authorizationSource(user.systemID, context);

  for (const systemID of new Set(
    relationships.map(binding => binding.storageSystemID),
  )) {
    let source;

    try {
      source = authorizationSource(systemID, context);
      if (!!source.coin.testnet !== !!ownerSource.coin.testnet) continue;
      if (systemID !== user.systemID) {
        await assertAuthorizationChain(source, systemID);
        assertAuthorizationContext(context);
      }
    } catch (error) {
      assertAuthorizationContext(context);
      // The portable record remains visible when this wallet has no matching
      // endpoint; inspection reports the unavailable chain on its own row.
      if (systemID !== user.systemID && error.code !== 'SESSION_CHANGED') {
        continue;
      }
      throw error;
    }

    const ownerKey = authorizationStorageOwnerKey(user, systemID);
    const localRelationships = relationships.filter(
      binding => binding.storageSystemID === systemID,
    );
    const {coin} = source;
    const data = await requestServiceStoredData(VERUSID_SERVICE_ID);
    assertAuthorizationContext(context);

    const storageIDs = new Set(
      localRelationships.map(binding => binding.storageID),
    );
    // A flagged record is listed so its storage can be taken back, but it
    // never changes how this wallet classifies or links an identity.
    const trustedIDs = new Set(
      localRelationships
        .filter(binding => !binding.recordProblem)
        .map(binding => binding.storageID),
    );
    const linked = data.linked_ids?.[coin.id] || {};
    const knownStorage = data.storage_ids?.[coin.id] || {};

    // A reclaimed identity stays in the wallet while all its primary keys
    // belong to this profile, even if another user still has an old binding.
    for (const identityID of storageIDs) {
      if (!Object.prototype.hasOwnProperty.call(linked, identityID)) continue;
      const {current, walletKeys, foreignKeys} = await loadStorageControl(
        {storageID: identityID, storageSystemID: systemID},
        context,
      );
      assertAuthorizationContext(context);

      if (
        current.status === 'active' &&
        current.blockheight > 0 &&
        walletKeys.length &&
        !foreignKeys.length
      ) {
        storageIDs.delete(identityID);
      }
    }

    relationships = relationships.filter(
      binding =>
        binding.storageSystemID !== systemID ||
        storageIDs.has(binding.storageID),
    );
    const unclassified = [...storageIDs].filter(
      identityID =>
        trustedIDs.has(identityID) &&
        (Object.prototype.hasOwnProperty.call(linked, identityID) ||
          !knownStorage[identityID]?.userIdentityIDs?.includes(ownerKey)),
    );

    // Classification can commit before the wallet refresh finishes. On retry,
    // look for a stale wallet row even when the storage record already exists.
    const state = store.getState();
    const watched =
      state.channelStore_verusid?.watchedVerusIds?.[coin.id] || {};
    const needsRefresh =
      [...trustedIDs].some(
        identityID =>
          storageIDs.has(identityID) &&
          (Object.prototype.hasOwnProperty.call(linked, identityID) ||
            Object.prototype.hasOwnProperty.call(watched, identityID)),
      ) ||
      (state.coins?.activeCoinsForUser || []).some(
        activeCoin =>
          !!activeCoin.testnet === !!coin.testnet &&
          (state.coinMenus?.allSubWallets?.[activeCoin.id] || []).some(
            wallet => {
              const [channel, identityID, walletSystemID] = (
                wallet.channel || ''
              ).split('.');
              return (
                channel === VRPC &&
                (!walletSystemID || walletSystemID === systemID) &&
                storageIDs.has(identityID) &&
                trustedIDs.has(identityID)
              );
            },
          ),
      );

    if (unclassified.length || needsRefresh) {
      await assertAuthorizationCredentialsCurrent(view, context);
      assertAuthorizationContext(context);

      for (const identityID of unclassified) {
        await markVerusIdAsStorage(
          identityID,
          knownStorage[identityID]?.name || linked[identityID] || identityID,
          coin.id,
          ownerKey,
          context,
        );
        assertAuthorizationContext(context);
      }

      if (needsRefresh) {
        await refreshLinkedIdentityWallet(coin.id, context);
        assertAuthorizationContext(context);
      }
    }
  }

  const listed = relationships.map(binding => ({
    grantID: binding.grantID,
    relationshipIndex: binding.relationshipIndex,
    storageID: binding.storageID,
    storageSystemID: binding.storageSystemID,
    approvalUnknown: binding.approvalUnknown,
    orphaned: binding.orphaned,
    appID: binding.appID,
    appSystemID: binding.appSystemID,
    delegateID: binding.delegateID,
    delegateSystemID: binding.delegateSystemID,
    ...(binding.recordProblem ? {recordProblem: binding.recordProblem} : {}),
  }));
  return {storage: listed, problems};
};

/**
 * Inspect current chain state without opening keys or changing wallet links.
 *
 * `status` describes signing keys only. Removing app keys needs the wallet's
 * own keys on the identity; the revocation and recovery identities play no
 * part in it. `adoptable` is the stricter answer needed before the identity is
 * linked to the wallet as the user's own: the wallet meets the signing
 * threshold and controls the whole revocation/recovery graph.
 */
export const inspectAuthorizationStorageAccess = async (binding, options) => {
  const context = captureAuthorizationContext(authorizationContext(options));
  const control = await loadStorageControl(binding, context);
  const thresholdMet = control.active && control.thresholdMet;

  // With no key on the identity this wallet cannot sign any update for it.
  if (!control.walletKeys.length) {
    return {
      status: STORAGE_ACCESS_STATE.NEEDS_RECOVERY,
      thresholdMet: false,
      adoptable: false,
    };
  }
  if (control.foreignKeys.length) {
    return {
      status: STORAGE_ACCESS_STATE.SHARED,
      thresholdMet,
      adoptable: false,
    };
  }

  // Only adoption depends on the authorities, so only a wallet-only identity
  // needs the graph walked. A failed read leaves it not adoptable.
  let authorityControlled = thresholdMet;
  if (authorityControlled) {
    try {
      for (const identityID of new Set([
        control.current.identity.revocationauthority,
        control.current.identity.recoveryauthority,
      ])) {
        authorityControlled = await inspectIndependentIdentityControl(
          {identityID, systemID: binding.storageSystemID},
          {...context, requireAuthorityControl: true},
        );
        if (!authorityControlled) break;
      }
    } catch (error) {
      assertAuthorizationContext(context);
      if (isSessionChange(error)) throw error;
      authorityControlled = false;
    }
  }

  return {
    status: STORAGE_ACCESS_STATE.WALLET_ONLY,
    thresholdMet,
    authorityControlled,
    adoptable: authorityControlled,
  };
};

/**
 * The stored values a removal deletes: the named grants and every binding that
 * names a selected storage identity. A contradictory copy naming another
 * identity survives, and so does a binding whose network cannot be resolved.
 */
export const removedCredentialEntries = (view, {grantIDs, storage}) => {
  const selected = new Set(storage.map(binding => storageBindingKey(binding)));
  return [
    ...view.grants.filter(({record}) => grantIDs.includes(record.data.grantID)),
    ...view.storageBindings.filter(({record}) => {
      try {
        return selected.has(
          storageBindingKey(
            record.data,
            resolveAuthorizationStorageSystem(view, record),
          ),
        );
      } catch (_) {
        return false;
      }
    }),
  ];
};

/** Preserve a surviving binding's network in the same update that deletes its grant. */
export const preserveInheritedStorageSystems = (view, removedEntries) => {
  const entries = new Set(removedEntries);
  const grantIDs = new Set(
    removedEntries
      .filter(({record}) => record instanceof AuthorizationCredential)
      .map(({record}) => record.data.grantID),
  );
  const records = new Map();

  for (const entry of view.storageBindings) {
    const {record} = entry;
    if (
      entries.has(entry) ||
      record.data.storageSystemID !== undefined ||
      !grantIDs.has(record.data.grantID)
    ) {
      continue;
    }

    const storageSystemID = resolveAuthorizationStorageSystem(view, record);
    if (storageSystemID === view.rootSystemID) continue;

    const replacement = new AuthorizationStorageBindingCredential({
      ...record.data,
      storageSystemID,
    });
    // Remove every ciphertext copy. One replacement with the explicit system
    // keeps this relationship discoverable after its grant disappears.
    entries.add(entry);
    records.set(JSON.stringify(replacement.toPayload()), replacement);
  }

  return {entries: [...entries], records: [...records.values()]};
};

/** Apply verified ownership locally through the existing encrypted write queue. */
const linkReclaimedStorage = async (reclaimed, context, beforeLink) => {
  const chains = new Set();

  await modifyServiceStoredDataForUser(
    async data => {
      assertAuthorizationContext(context);
      await beforeLink(data);

      let updated = data;
      for (const {binding, current} of reclaimed) {
        const {coin} = authorizationSource(binding.storageSystemID, context);
        chains.add(coin.id);
        updated = withLinkedVerusId(
          updated,
          binding.storageID,
          current.fullyqualifiedname ||
            current.identity.name ||
            binding.storageID,
          coin.id,
          {reclaimStorage: true},
        );
      }
      return updated;
    },
    VERUSID_SERVICE_ID,
    context.sessionScope.accountHash,
    context,
  );
  assertAuthorizationContext(context);

  for (const chain of chains) {
    await refreshLinkedIdentityWallet(chain, context);
    assertAuthorizationContext(context);
  }
};

// Current portable maps and this profile's storage classification establish the
// selection. A journal can explain an old relationship, but never authorize it.
const selectedStorageIdentities = (user, storageIDs) => {
  if (!Array.isArray(storageIDs) || !storageIDs.length) {
    throw new Error('Select the storage identities to remove app access from.');
  }

  const storageByKey = new Map();
  for (const item of storageIDs) {
    const binding =
      typeof item === 'string'
        ? {storageID: item, storageSystemID: user.systemID}
        : {storageID: item.storageID, storageSystemID: item.storageSystemID};
    if (!binding.storageID || !binding.storageSystemID) {
      throw new Error('Select a storage identity and its system.');
    }
    storageByKey.set(storageBindingKey(binding), binding);
  }

  return [...storageByKey.keys()].sort().map(key => storageByKey.get(key));
};

// The owner identities an action covers, each with its readable app records.
// Nothing is best effort: an owner that cannot be read fails the action with
// an error naming it, and the user then acts for the other identities alone.
const loadStorageOwners = async (
  user,
  storage,
  options,
  context,
  includeRegisteredOwners,
) => {
  const source = authorizationSource(user.systemID, context);
  const localCoin = systemID => {
    const {coin} = authorizationSource(systemID, context);
    if (!!coin.testnet !== !!source.coin.testnet) {
      throw new Error('Storage access must remain on the same network.');
    }
    return coin.id;
  };

  const data = await requestServiceStoredData(VERUSID_SERVICE_ID);
  assertAuthorizationContext(context);

  const owners = binding =>
    data.storage_ids?.[localCoin(binding.storageSystemID)]?.[binding.storageID]
      ?.userIdentityIDs || [];
  const usersByKey = new Map();
  const addUser = item => {
    localCoin(item.systemID);
    usersByKey.set(identityKey(item), {
      identityID: item.identityID,
      systemID: item.systemID,
    });
  };

  [user, ...(options?.relatedUsers || [])].forEach(addUser);

  if (includeRegisteredOwners) {
    for (const binding of storage) {
      for (const owner of owners(binding)) {
        // The saved registry names an owner on the storage's own system by
        // its identity alone. See `authorizationStorageOwnerKey`.
        const [first, second] = owner.split(':');
        addUser(
          second
            ? {systemID: first, identityID: second}
            : {systemID: binding.storageSystemID, identityID: first},
        );
      }
    }
  }

  const users = [...usersByKey.keys()]
    .sort()
    .map(key => usersByKey.get(key));

  // Storage on another chain can transfer before the donated owner identity.
  // Open the owner's credentials only after its transfer confirms.
  const unacquiredOwners = new Set();
  const partialJobs = options?.partialAuthorizationJobIds || [];
  const validatePartialOwners = async (stop = false) => {
    for (const id of partialJobs) {
      let job = await getAuthorizationJob(id, context);
      const owner = job.selectedIdentity;

      if (!owner || !usersByKey.has(identityKey(owner))) {
        throw new Error(
          'The saved storage owner differs from the selected wallet identity.',
        );
      }

      const relevant = storage.filter(binding =>
        owners(binding).includes(
          authorizationStorageOwnerKey(owner, binding.storageSystemID),
        ),
      );
      if (!relevant.length) continue;

      for (const binding of relevant) {
        // The update of storage on another chain has its own receipt.
        const receipt =
          binding.storageSystemID !== job.systemId &&
          job.receipts?.find(
            item => item.systemId === binding.storageSystemID,
          );

        if (
          !job.storageBindings?.some(
            item =>
              item.storageID === binding.storageID &&
              (item.storageSystemID || job.systemId) ===
                binding.storageSystemID,
          ) ||
          !receipt ||
          !(await confirmAuthorizationTransaction(receipt, context))
        ) {
          throw new Error(
            'Wait for the shared storage setup to confirm before reclaiming it.',
          );
        }
      }

      if (stop && !job.cancelled) {
        // This runs only after fee consent or an explicit wallet reclaim. A
        // request stops only while its grant has not been broadcast.
        const {cancelAuthorization} = require('./workflow');
        await cancelAuthorization(id, context);
        job = await getAuthorizationJob(id, context);
      }

      const ownerID = identityKey(owner);
      const grant = grantReceipt(job);
      const acquired =
        !!grant && (await confirmAuthorizationTransaction(grant, context));

      if (acquired && unacquiredOwners.has(ownerID)) {
        throw new Error(
          'Gift ownership changed. Refresh Connected Apps before removing access.',
        );
      }

      if (
        !acquired &&
        job.giftDiscovery?.systems.some(
          system =>
            system.systemId === owner.systemID &&
            system.identities.some(
              identity => identity.identityAddress === owner.identityID,
            ),
        )
      ) {
        unacquiredOwners.add(ownerID);
      }
    }
  };

  await validatePartialOwners();

  const views = [];
  for (const owner of users) {
    if (unacquiredOwners.has(identityKey(owner))) continue;

    try {
      const view = await loadAuthorizationCredentials(owner, context);
      views.push({
        user: owner,
        view,
        relationships: inspectStorageRelationships(view).relationships,
      });
    } catch (error) {
      assertAuthorizationContext(context);
      if (isSessionChange(error)) throw error;
      throw Object.assign(
        new Error(
          `App records for ${owner.identityID} could not be read, so nothing was changed. ${
            error.message || 'Unable to read app access.'
          }`,
        ),
        {code: error.code, cause: error},
      );
    }
  }

  // Whether portable records or this wallet's registry tie S to the user.
  const association = binding => ({
    owner: usersByKey.has(storageBindingKey(binding)),
    recorded: views.some(({relationships}) =>
      relationships.some(
        record => storageBindingKey(record) === storageBindingKey(binding),
      ),
    ),
    local: owners(binding).includes(
      authorizationStorageOwnerKey(user, binding.storageSystemID),
    ),
  });

  return {views, association, validatePartialOwners};
};

const NOT_ASSOCIATED =
  'This storage identity is not associated with the selected identity in this wallet. Refresh Connected apps before trying again.';
const STORAGE_CHANGED =
  'Storage access changed. Refresh Connected apps and review its current access before adding it to your wallet.';

/** Add already reclaimed storage without creating or broadcasting a transaction. */
export const addAuthorizationStorageToWallet = async (
  user,
  {storageIDs},
  options,
) => {
  const context = captureAuthorizationContext(
    authorizationContext(options, user),
  );
  const storage = selectedStorageIdentities(user, storageIDs);
  const {views, association, validatePartialOwners} = await loadStorageOwners(
    user,
    storage,
    options,
    context,
    true,
  );

  for (const binding of storage) {
    const {owner, local} = association(binding);
    if (owner || !local) throw new Error(NOT_ASSOCIATED);
  }

  // Adoption needs every owner's complete, sound records.
  for (const {view} of views) {
    assertAuthorizationCredentialsComplete(view);
    readStorageRelationships(view);
    if (removedCredentialEntries(view, {grantIDs: [], storage}).length) {
      throw new Error(
        'Storage-management records are still present. Remove app access to finish cleanup before adding this identity to your wallet.',
      );
    }
    await assertAuthorizationCredentialsCurrent(view, context);
  }

  const reclaimed = [];
  for (const binding of storage) {
    const control = await loadStorageControl(binding, context);
    if (
      !control.active ||
      !control.thresholdMet ||
      control.foreignKeys.length
    ) {
      throw new Error(STORAGE_CHANGED);
    }

    // Prove usable keys, including the storage identity's own keys. Display
    // inspection is insufficient to reclaim an identity.
    const current = await assertIndependentIdentityControl(
      {identityID: binding.storageID, systemID: binding.storageSystemID},
      {...context, requireAuthorityControl: true},
    );
    if (!sameRevision(current, control.current)) {
      throw new Error(STORAGE_CHANGED);
    }
    reclaimed.push({binding, current: control.current});
  }

  await validatePartialOwners(true);
  await linkReclaimedStorage(reclaimed, context, async data => {
    await validatePartialOwners();

    // The queued writer may have waited for an unlock. Recheck both the local
    // selection and the reviewed on-chain state immediately before linking.
    for (const {binding, current: reviewed} of reclaimed) {
      const source = authorizationSource(binding.storageSystemID, context);
      if (
        !data.storage_ids?.[source.coin.id]?.[
          binding.storageID
        ]?.userIdentityIDs?.includes(
          authorizationStorageOwnerKey(user, binding.storageSystemID),
        )
      ) {
        throw new Error(
          'This storage identity changed in this wallet. Refresh Connected apps before trying again.',
        );
      }

      const current = await loadIdentityRevision(source, {
        identityID: binding.storageID,
        systemID: binding.storageSystemID,
      });
      if (!sameRevision(current, reviewed)) throw new Error(STORAGE_CHANGED);

      const {status, adoptable} = await inspectAuthorizationStorageAccess(
        binding,
        context,
      );
      if (status !== STORAGE_ACCESS_STATE.WALLET_ONLY || !adoptable) {
        throw new Error(
          'Storage ownership or recovery control changed. Refresh Connected apps and review the identity before adding it to your wallet.',
        );
      }
    }

    for (const {view} of views) {
      await assertAuthorizationCredentialsCurrent(view, context);
    }
  });

  return {};
};


/**
 * Revoke app approvals and take back storage. Both are the same operation:
 * one identity update per system that deletes the affected records from each
 * owner identity and leaves only this wallet's keys on each storage identity.
 *
 * `grant` names the approvals to revoke as `{appID, appSystemID, delegateID,
 * delegateSystemID}`. `storageIDs` names storage to take back; every approval
 * that depends on it is removed too. The owners are `user` and
 * `options.relatedUsers`.
 *
 * All or nothing: an owner or storage identity that cannot be read, or a step
 * that fails, fails the whole operation with an error naming it. Nothing is
 * saved. The result is visible on chain, and repeating a removal that has
 * confirmed returns `{alreadyRemoved: true}` without a transaction.
 */
export const removeAccess = async (user, {grant, storageIDs}, options) => {
  const context = captureAuthorizationContext(
    authorizationContext(options, user),
  );
  const storage = storageIDs?.length
    ? selectedStorageIdentities(user, storageIDs)
    : [];
  const {views, association, validatePartialOwners} = await loadStorageOwners(
    user,
    storage,
    options,
    context,
    false,
  );

  // Each chain needs its own transaction and signing keys. Combine storage
  // key changes with the record removals that belong on the same chain.
  const batches = new Map();
  const batchFor = systemID => {
    if (!batches.has(systemID)) {
      batches.set(systemID, {
        systemID,
        updates: [],
        signingKeyIDs: new Set(),
        owners: [],
        reviewed: [],
      });
    }
    return batches.get(systemID);
  };

  for (const binding of storage) {
    const control = await loadStorageControl(binding, context);
    if (!control.foreignKeys.length) continue;

    const {owner, recorded, local} = association(binding);
    if (owner || (!recorded && !local)) throw new Error(NOT_ASSOCIATED);
    if (!control.walletKeys.length || !control.active || !control.thresholdMet) {
      throw new Error(
        `This wallet cannot update ${binding.storageID} with its own keys, so app access to it cannot be removed here. Use the identity’s revoke/recover controls to restore it.`,
      );
    }

    // Only the primary addresses change, and every wallet key already on the
    // identity is retained. Its authorities, threshold, timelock and flags
    // are carried over from the reviewed revision untouched.
    const batch = batchFor(binding.storageSystemID);
    batch.reviewed.push({binding, current: control.current});
    control.signingKeyIDs.forEach(keyID => batch.signingKeyIDs.add(keyID));
    batch.changeAddress = batch.changeAddress || control.walletKeys[0];
    batch.updates.push({
      identityID: binding.storageID,
      reviewedRevision: control.current,
      changes: {primaryaddresses: control.walletKeys},
    });
  }

  const selected = new Set(storage.map(binding => storageBindingKey(binding)));
  for (const owner of views) {
    const {user: selectedUser, view, relationships} = owner;
    const grantIDs = new Set([
      ...view.grants
        .filter(
          entry =>
            grant &&
            entry.identities?.appID === grant.appID &&
            entry.identities?.delegateID === grant.delegateID &&
            entry.record.getDelegateSystemID(view.rootSystemID) ===
              (grant.delegateSystemID ?? user.systemID) &&
            entry.record.getDelegatorSystemID(view.rootSystemID) ===
              (grant.appSystemID ?? user.systemID),
        )
        .map(entry => entry.record.data.grantID),
      // Every grant that depends on the selected storage goes with it.
      ...relationships
        .filter(binding => selected.has(storageBindingKey(binding)))
        .map(binding => binding.grantID),
    ]);
    // Retained storage must still resolve to the same chain after its grant
    // is removed. Qualify inherited nonroot systems in this same update.
    const {entries, records} = preserveInheritedStorageSystems(
      view,
      removedCredentialEntries(view, {grantIDs: [...grantIDs], storage}),
    );
    if (!entries.length) continue;

    const batch = batchFor(selectedUser.systemID);
    batch.owners.push(owner);
    batch.updates.push({
      identityID: selectedUser.identityID,
      reviewedRevision: view.identity,
      contentmultimap: {
        ...(records.length
          ? await encryptAuthorizationCredentials(selectedUser, records, context)
          : {}),
        [ContentMultiMapRemoveKey.vdxfid]: buildAuthorizationRemovals(
          entries,
        ).map(removal => ({
          [ContentMultiMapRemoveKey.vdxfid]: removal.toJson(),
        })),
      },
    });
  }

  if (!batches.size) return {alreadyRemoved: true};

  const sent = [];
  for (const batch of batches.values()) {
    const signingIdentities = batch.owners.map(owner => owner.user);
    const home = batch.systemID === user.systemID;

    try {
      if (!home) {
        await assertAuthorizationChain(
          authorizationSource(batch.systemID, context),
          batch.systemID,
        );
      }
      const txid = await submitAccessRemoval(
        {
          identityID: home
            ? user.identityID
            : signingIdentities[0]?.identityID || batch.updates[0].identityID,
          systemID: batch.systemID,
          updates: batch.updates,
          signingIdentities,
          signingKeyIDs: [...batch.signingKeyIDs],
          ...(!home && !signingIdentities.length
            ? {changeAddress: batch.changeAddress}
            : {}),
          beforeSend: async () => {
            await validatePartialOwners(true);

            for (const {user: selectedUser, view} of batch.owners) {
              await assertIndependentIdentityControl(selectedUser, context);
              await assertAuthorizationCredentialsCurrent(view, context);
            }

            // Never overwrite a concurrent change with reviewed content.
            for (const {binding, current: reviewed} of batch.reviewed) {
              const {current} = await loadStorageControl(binding, context);
              if (!sameRevision(current, reviewed)) {
                throw new Error(
                  'Storage changed during review. Review its current signing keys before removing access.',
                );
              }
            }
          },
        },
        context,
      );
      sent.push({systemID: batch.systemID, txid});
    } catch (error) {
      // What was sent can still confirm, so cached records are stale.
      if (sent.length || error?.submitted) invalidateAuthorizationCredentials();
      assertAuthorizationContext(context);
      if (isSessionChange(error)) throw error;
      const declined = error.code === 'AUTHORIZATION_FEES_DECLINED';
      if (declined && !sent.length) throw error;

      // One transaction per system. Say which were sent and which was not.
      const progress = sent.length
        ? `The removal was sent on ${sent
            .map(item => item.systemID)
            .join(', ')} but not on ${batch.systemID}. Choose the removal again to finish it. `
        : batches.size > 1
        ? `The removal failed on ${batch.systemID} and nothing was sent. `
        : '';
      throw Object.assign(
        new Error(
          `${progress}${error.message || 'The update was rejected.'}${
            declined || error.submitted
              ? ''
              : ' If you already submitted this removal, wait for it to confirm, then refresh.'
          }`,
        ),
        {code: declined ? undefined : error.code, txid: error.txid, sent, cause: error},
      );
    }
  }

  invalidateAuthorizationCredentials();
  return {txid: sent[sent.length - 1].txid, sent};
};
