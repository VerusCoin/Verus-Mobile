import {Buffer} from 'buffer';
import {
  IDENTITY_FLAG_TOKENIZED_CONTROL,
  R_ADDR_VERSION,
  toBase58Check,
} from 'verus-typescript-primitives';
import {
  getIdentityPrimaryKeyIDs,
  loadIdentityRevision,
  MAX_IDENTITY_PRIMARY_AUTHORITIES,
  normalizeIdentityKeyID,
  verifyAppDelegatorState,
} from 'verusid-ts-client';

import store from '../../store';
import {requestServiceStoredData} from '../auth/authBox';
import {VERUSID_SERVICE_ID} from '../constants/services';
import {getUpdatableIdentity} from '../api/channels/verusid/requests/updateIdentity';
import {
  withLinkedVerusId,
  withStorageVerusId,
} from '../../actions/actions/services/dispatchers/verusid/verusid';
import {modifyServiceStoredDataForUser} from '../../actions/actions/services/dispatchers/services';
import {refreshLinkedIdentityWallet} from '../identityManagement/unlinkAfterUpdate';
import {readIdentityFunds} from '../identityManagement/identityFunds';
import {
  assertIndependentIdentityControl,
  assertUsableKeys,
  authorizationSource,
  authorizationRelatedSource,
  walletAuthorizationKeys,
  withAuthorizationReadScope,
} from './controls';
import {sameRevision} from './identityState';
import {assertAuthorizationContext} from './jobs';
import {
  loadStorageOwnerView,
  loadUnavailableAppStorage,
} from './storageAvailability';
import {
  assertAvailableAppStorage,
  storageBindingKey,
} from './storageExclusivity';
import {
  assertGiftAuthorityClosure,
  assertStorageRoles,
  giftWalletBinding,
} from './gift';
import {
  assertAuthorizationCredentialsComplete,
  buildAuthorizationRemovals,
  loadAuthorizationCredentials,
} from './credentials';
import {
  removedCredentialEntries,
  preserveInheritedStorageSystems,
  resolveAuthorizationStorageSystem,
} from './storageManagement';
import {
  authorizationStorageOwnerKey,
  getExistingAuthorizationStorageBindings,
} from './reviewSelections';

const SINGLE_SIGNATURE = 1;

const asAddress = keyID =>
  toBase58Check(Buffer.from(keyID, 'hex'), R_ADDR_VERSION);

const checkStorageSource = async (systemID, source, context) => {
  if (systemID === source.systemID) return source;

  const remote = authorizationRelatedSource(systemID, source, context);
  const info = await remote.rpc.getInfo();
  if (info?.error || info?.result?.chainid !== systemID) {
    throw new Error(
      'Unable to verify the storage identity on its specified system.',
    );
  }

  return remote;
};

// An app's new signing key could spend every currency held by this identity.
export const assertStorageIdentityEmpty = async (
  systemID,
  identityID,
  context,
) => {
  const {rpc} = authorizationSource(systemID, context);
  const {balances} = await readIdentityFunds({
    endpoint: rpc,
    systemId: systemID,
    // Verify every indexed outpoint, including the identity definition.
    subject: {address: identityID},
    call: read => read(),
  });

  if ([...balances.values()].some(amount => !amount.isZero())) {
    throw new Error(`Choose an empty storage identity. ${identityID} has funds.`);
  }
};

// The zero-balance rule stops an app gaining spend access to funds already on
// an identity. Storage this app already shares with this same user is exempt:
// a current grant of the app on the user's identity names it, and a key that
// grant approved is a primary key there today, so nothing new is exposed.
// Both facts come from confirmed chain state, never from the request.
const appAlreadySharesStorage = (existingKeys, grants) =>
  [...(grants || [])].some(({delegate}) =>
    [...primaryKeysOf(delegate)].some(key => existingKeys.includes(key)),
  );

const primaryKeysOf = ({identity}) =>
  getIdentityPrimaryKeyIDs(identity.primaryaddresses, identity.minimumsignatures);

// A retained key can spend future deposits by itself. Other instances need a
// current grant for this exact storage and the original signing authorities.
const assertStoragePrimaryKeys = async (
  existingKeys,
  walletKeys,
  appKeyIDs,
  grants,
  context,
) => {
  const unknown = new Set(existingKeys);
  for (const key of appKeyIDs) unknown.delete(key);

  // A local public-key record identifies a candidate. Open its matching wallet
  // key once in this review scope before treating it as retained wallet control.
  const retained = walletKeys.filter(key => unknown.has(key.keyID));
  if (retained.length) {
    const keyIDs = new Set(retained.map(key => key.keyID));
    await assertUsableKeys(keyIDs, retained[0].coin, context);
    for (const key of keyIDs) unknown.delete(key);
  }

  for (const {delegate, delegator} of grants || []) {
    if (!unknown.size) break;
    const approvedKeys = primaryKeysOf(delegate);
    if (![...approvedKeys].some(key => unknown.has(key))) continue;

    // The verified credential pins both identities to their defining outputs.
    // Reuse the scoped identity reads to check their signing policies today.
    const valid = await Promise.all(
      [delegate, delegator].map(async original => {
        const {systemID, identity} = original;
        const current = await loadIdentityRevision(
          authorizationSource(systemID, context),
          {systemID, identityID: identity.identityaddress},
        );

        const flags = identity.flags | current.identity.flags;
        return !(flags & IDENTITY_FLAG_TOKENIZED_CONTROL.toNumber()) &&
          verifyAppDelegatorState(original, current);
      }),
    );

    if (valid.every(Boolean)) {
      for (const key of approvedKeys) unknown.delete(key);
    }
  }

  if (unknown.size) {
    throw new Error(
      'This storage identity has an unrecognized signing key. Reclaim it or choose another identity.',
    );
  }
};

// Whether storage has the arrangement approved for it today. App data writes
// may advance S while preserving that arrangement, and the user may have
// reclaimed or reassigned S since its update confirmed.
const hasApprovedStorageControl = (current, binding, appKeyIDs) => {
  const keys = [...primaryKeysOf(current)];
  return (
    current.status === 'active' &&
    current.blockheight > 0 &&
    !(current.identity.flags & IDENTITY_FLAG_TOKENIZED_CONTROL.toNumber()) &&
    current.identity.revocationauthority === binding.revocationID &&
    current.identity.recoveryauthority === binding.recoveryID &&
    appKeyIDs.every(key => keys.includes(key))
  );
};

/** Show the selected signer's recovery authority and any existing shared storage. */
export const loadAuthorizationIdentitySelection = (
  user,
  appID,
  context,
  {appSystemID = user.systemID, giftedUser = false, withStorage = true} = {},
) =>
  withAuthorizationReadScope({...context, displayOnly: true}, async scoped => {
    const source = authorizationSource(user.systemID, scoped);

    // Claimed sign-in IDs become self-recovering. For an existing ID this
    // scoped revision is also reused by the storage lookup below.
    const revision = giftedUser ? null : await loadIdentityRevision(source, user);
    const recoveryID = giftedUser ? user.identityID : revision.identity.recoveryauthority;

    if (revision?.status === 'revoked') return {bindings: [], recoveryID, revoked: true};
    if (!withStorage) return {bindings: [], recoveryID};

    // A donated user identity has no approvals encrypted for this wallet yet.
    const view = giftedUser ? null : await loadStorageOwnerView(user, scoped);

    const grantsByStorage = new Map();
    const unavailable = await loadUnavailableAppStorage(
      {appId: appID, appSystemId: appSystemID},
      user,
      view,
      scoped,
      undefined,
      grantsByStorage,
    );
    const bindings = view
      ? getExistingAuthorizationStorageBindings(
          view,
          appID,
          user.systemID,
          appSystemID,
        )
      : [];

    // The credentials identify storage. The current storage revision supplies
    // its revocation and recovery authorities for the review screen.
    const resolved = await Promise.all(
      bindings.map(async binding => {
        const storage = await loadIdentityRevision(
          await checkStorageSource(binding.storageSystemID, source, scoped),
          {
            identityID: binding.storageID,
            systemID: binding.storageSystemID,
          },
        );
        return {
          storageIdentity: binding.storageID,
          ...(binding.storageSystemID !== user.systemID
            ? {storageSystemID: binding.storageSystemID}
            : {}),
          revocationIdentity: storage.identity.revocationauthority,
          recoveryIdentity: storage.identity.recoveryauthority,
          // Lets the review skip its empty-storage check for storage the app
          // already shares. The planner verifies this again at approval.
          ...(appAlreadySharesStorage(
            [...primaryKeysOf(storage)],
            grantsByStorage.get(storageBindingKey(binding, user.systemID)),
          )
            ? {alreadyShared: true}
            : {}),
        };
      }),
    );

    return {bindings: resolved, unavailable, recoveryID};
  });

// `saved` is the service document its caller has just decrypted, if any.
const assertUserNotStorage = async (user, source, saved) => {
  const serviceData =
    saved || (await requestServiceStoredData(VERUSID_SERVICE_ID));
  if (serviceData.storage_ids?.[source.coin.id]?.[user.identityID]) {
    throw new Error(
      'Select a user identity, not an identity managed as app storage.',
    );
  }

  return serviceData;
};

const giftSystemForAuthorization = job => {
  // A gift the user is not taking stays with its donor. The approval is then
  // planned, funded and verified exactly like a request that carried none.
  if (!job.hasGift || job.ignoreGift) return null;
  if (!job.giftDiscovery?.scanUniverseComplete) {
    throw new Error(
      'Discover the complete gift before reviewing authorization.',
    );
  }

  const systems = job.giftDiscovery.systems;
  const system = systems.find(item => item.systemId === job.systemId);
  const hasReserve = utxo =>
    Object.entries(utxo.currencyvalues || {}).some(
      ([currency, amount]) => currency !== job.systemId && Number(amount) !== 0,
    );
  if (
    !system ||
    systems.some(
      item =>
        item.systemId !== job.systemId &&
        (item.identities.length || item.utxos.length || item.currencies.length),
    ) ||
    system.utxos.some(hasReserve) ||
    system.identities.some(identity => (identity.utxos || []).some(hasReserve))
  ) {
    throw new Error(
      'App authorization supports gifts on one network with native funds only. Request a compatible gift.',
    );
  }

  // Spend the complete donor funding set in the authorization transaction.
  // Extra asset outputs must never be silently left on a donor-controlled key.
  if (
    !system.utxos.length ||
    system.utxos.some(
      utxo => !Number.isSafeInteger(utxo.satoshis) || utxo.satoshis <= 0,
    ) ||
    system.identities.some(identity => (identity.utxos || []).length)
  ) {
    throw new Error(
      'App authorization requires native gift funding outputs and no separate identity balances. Request a compatible gift.',
    );
  }

  // Discovery also records outputs the donor cannot spend yet. Every observed
  // asset must be accounted for before the wallet can accept the gift.
  const fundingOutpoints = new Set(
    system.utxos.map(utxo => `${utxo.txid}:${utxo.outputIndex}`),
  );
  const omittedAssets = systems.some(item =>
    (item.observedUtxos || []).some(
      utxo =>
        (Number(utxo.satoshis || 0) !== 0 ||
          Object.values(utxo.currencyvalues || {}).some(
            amount => Number(amount) !== 0,
          )) &&
        (item.systemId !== job.systemId ||
          !fundingOutpoints.has(`${utxo.txid}:${utxo.outputIndex}`)),
    ),
  );
  if (omittedAssets) {
    throw new Error(
      'App authorization cannot leave unavailable gift funds behind. Wait until every gift funding output is spendable.',
    );
  }

  return system;
};

/** Project the complete final arrangement without treating future control as current control. */
export const prepareAuthorizationPlan = async (
  job,
  selection,
  delegate,
  context,
) => {
  const {selectedIdentity, storageBindings = []} = selection;
  if (selectedIdentity.systemID !== job.systemId) {
    throw new Error('Authorization identities must be on the signing network.');
  }
  assertStorageRoles(storageBindings, selectedIdentity);
  const source = authorizationSource(job.systemId, context);
  const serviceData = await assertUserNotStorage(
    selectedIdentity,
    source,
    selection.serviceData,
  );

  const giftSystem = giftSystemForAuthorization(job);
  const donated = new Set(
    (giftSystem?.identities || []).map(item => item.identityAddress),
  );

  const account = store.getState().authentication.activeAccount;
  const walletKeys = walletAuthorizationKeys(account, !!source.coin.testnet);
  const walletBinding = giftSystem
    ? giftWalletBinding(job.giftDiscovery, account)
    : null;
  const giftAddress = walletBinding?.destinationBySystem[job.systemId];
  const giftPrivateAddress =
    walletBinding?.privateAddressBySystem[job.systemId];
  const giftKey =
    giftAddress &&
    walletKeys.find(key => key.keyID === normalizeIdentityKeyID(giftAddress));
  if (giftSystem && !giftKey) {
    throw new Error(
      'The gift destination does not have a usable wallet signing key.',
    );
  }
  if (
    giftSystem &&
    walletKeys.some(key => key.keyID === normalizeIdentityKeyID(giftSystem.claimAddress))
  ) {
    throw new Error(
      'Gift ownership must move to a wallet key unknown to the donor.',
    );
  }
  if (giftSystem) await assertGiftAuthorityClosure(job, context);

  const revisions = new Map();
  const foreignBatches = new Map();
  const signingIdentities = new Map();
  const checkedAuthorities = new Set();
  const signingKeyIDs = new Set();
  if (giftKey) signingKeyIDs.add(giftKey.keyID);

  const read = async (identityID, systemID = job.systemId) => {
    const key = `${systemID}:${identityID}`;
    if (!revisions.has(key)) {
      const current = await loadIdentityRevision(
        authorizationSource(systemID, context),
        {
          identityID,
          systemID,
        },
      );
      if (
        current.status !== 'active' ||
        current.blockheight < 1 ||
        (current.identity.flags &
          IDENTITY_FLAG_TOKENIZED_CONTROL.toNumber()) !==
          0
      ) {
        throw new Error(
          'Authorization requires confirmed, active identities without tokenized control.',
        );
      }
      revisions.set(key, {...current, systemID});
    }
    return revisions.get(key);
  };

  // Signing for an identity and controlling its authorities are separate checks.
  // An earlier signing check cannot satisfy a later authority requirement.
  const requireWalletIdentity = async (
    identityID,
    requireAuthorityControl = true,
    systemID = job.systemId,
  ) => {
    const key = `${systemID}:${identityID}`;
    if (systemID === job.systemId && donated.has(identityID)) return;
    if (
      signingIdentities.has(key) &&
      (!requireAuthorityControl || checkedAuthorities.has(key))
    )
      return;

    const user = {identityID, systemID};
    const current = await assertIndependentIdentityControl(user, {
      ...context,
      requireAuthorityControl,
    });
    revisions.set(key, {...current, systemID});
    signingIdentities.set(key, user);
    if (requireAuthorityControl) checkedAuthorities.add(key);
  };

  await requireWalletIdentity(selectedIdentity.identityID, false);
  const currentUser = await read(selectedIdentity.identityID);

  // Use the same on-chain approvals as app management. A donated user identity
  // has no approvals encrypted for this wallet yet.
  const existingView =
    !donated.has(selectedIdentity.identityID) &&
    (storageBindings.length || giftSystem) &&
    currentUser.identity.privateaddress
      ? await loadAuthorizationCredentials(selectedIdentity, context)
      : null;
  // A record this wallet cannot read may name storage or an approval that
  // this plan would otherwise reuse or overwrite.
  if (existingView) assertAuthorizationCredentialsComplete(existingView);
  if (existingView && !sameRevision(existingView.identity, currentUser)) {
    throw new Error(
      'The user identity changed while reviewing its app approvals. Review authorization again.',
    );
  }

  // Storage named by this user's current grants for this same app.
  let expected = new Set();
  if (existingView && storageBindings.length) {
    const existing = getExistingAuthorizationStorageBindings(
      existingView,
      job.appId,
      job.systemId,
      job.appSystemId || job.systemId,
    );
    const storageKey = binding => storageBindingKey(binding, job.systemId);
    expected = new Set(existing.map(storageKey));
    if (
      expected.size &&
      (expected.size !== storageBindings.length ||
        storageBindings.some(binding => !expected.has(storageKey(binding))))
    ) {
      throw new Error(
        'This app already uses shared storage with this identity. Keep the existing storage selection when adding an instance.',
      );
    }
  }

  const grantsByStorage = new Map();
  if (storageBindings.length) {
    assertAvailableAppStorage(
      storageBindings,
      job.systemId,
      await loadUnavailableAppStorage(
        job,
        selectedIdentity,
        existingView,
        context,
        serviceData,
        grantsByStorage,
      ),
    );
  }

  const appKeyIDs = [...primaryKeysOf(delegate)];

  // Read every gifted and storage identity on the signing chain together.
  // The loops below then take their revisions from memory.
  await Promise.all(
    [
      ...(giftSystem?.identities || []).map(offered => offered.identityAddress),
      ...storageBindings
        .filter(item => (item.storageSystemID || job.systemId) === job.systemId)
        .map(item => item.storageID),
    ].map(identityID => read(identityID)),
  );

  const updates = new Map();
  for (const offered of giftSystem?.identities || []) {
    const current = await read(offered.identityAddress);
    if (!sameRevision(current, offered.result)) {
      throw new Error(
        'A gifted identity changed. Discover and review the gift again.',
      );
    }

    // The current authorities authorize the transfer. Each independent gift
    // identity becomes its own revocation and recovery authority.
    for (const identityID of [
      current.identity.revocationauthority,
      current.identity.recoveryauthority,
    ]) {
      await requireWalletIdentity(identityID);
    }

    updates.set(offered.identityAddress, {
      identityID: offered.identityAddress,
      reviewedRevision: current,
      replacePrivateAddresses: true,
      changes: {
        primaryaddresses: [giftAddress],
        minimumsignatures: SINGLE_SIGNATURE,
        privateaddress: giftPrivateAddress,
        revocationauthority: offered.identityAddress,
        recoveryauthority: offered.identityAddress,
      },
    });
  }

  const preparedBindings = [];
  for (const selected of storageBindings) {
    const systemID = selected.storageSystemID || job.systemId;
    const foreign = systemID !== job.systemId;
    if (foreign) await checkStorageSource(systemID, source, context);
    const current = await read(selected.storageID, systemID);
    const existingKeys = [...primaryKeysOf(current)];

    const gifted = !foreign && donated.has(selected.storageID);
    const bindingKey = storageBindingKey(selected, job.systemId);
    const alreadyShared =
      !gifted &&
      expected.has(bindingKey) &&
      appAlreadySharesStorage(existingKeys, grantsByStorage.get(bindingKey));
    // Newly selected storage must hold nothing the app could then spend.
    if (!gifted && !alreadyShared) {
      await assertStorageIdentityEmpty(systemID, selected.storageID, context);
    }

    const userKey = gifted
      ? giftKey
      : walletKeys.find(
          key =>
            existingKeys.includes(key.keyID) && !appKeyIDs.includes(key.keyID),
        );
    if (
      !userKey ||
      appKeyIDs.includes(userKey.keyID) ||
      (!gifted && current.identity.minimumsignatures !== SINGLE_SIGNATURE)
    ) {
      throw new Error(
        'Shared storage needs an independent wallet key and single-signature control.',
      );
    }

    if (!gifted) {
      await assertStoragePrimaryKeys(
        existingKeys,
        walletKeys,
        appKeyIDs,
        grantsByStorage.get(storageBindingKey(selected, systemID)),
        context,
      );
    }

    // Verify both the authorities approving this change and the ones that
    // will let the wallet reclaim storage after it shares control.
    for (const identityID of new Set([
      selected.revocationID,
      selected.recoveryID,
      current.identity.revocationauthority,
      current.identity.recoveryauthority,
    ]))
      await requireWalletIdentity(identityID, true, systemID);

    const primaryKeyIDs = [
      ...new Set([
        ...(gifted ? [] : existingKeys),
        userKey.keyID,
        ...appKeyIDs,
      ]),
    ];
    if (primaryKeyIDs.length > MAX_IDENTITY_PRIMARY_AUTHORITIES) {
      throw new Error(
        'The shared storage arrangement has too many primary authorities.',
      );
    }

    if (!foreign) signingKeyIDs.add(userKey.keyID);
    preparedBindings.push({
      ...selected,
      storageSystemID: systemID,
      appKeyIDs,
      reused: !gifted,
    });

    if (
      gifted ||
      appKeyIDs.some(key => !existingKeys.includes(key)) ||
      current.identity.revocationauthority !== selected.revocationID ||
      current.identity.recoveryauthority !== selected.recoveryID
    ) {
      // Gifted storage must change ownership and gain app keys in one update.
      const previous = foreign ? undefined : updates.get(selected.storageID);
      const update = {
        ...previous,
        identityID: selected.storageID,
        reviewedRevision: current,
        changes: {
          ...previous?.changes,
          primaryaddresses: primaryKeyIDs.map(asAddress),
          minimumsignatures: SINGLE_SIGNATURE,
          revocationauthority: selected.revocationID,
          recoveryauthority: selected.recoveryID,
        },
      };

      // Each storage network needs its own transaction and signing keys.
      if (foreign) {
        let batch = foreignBatches.get(systemID);
        if (!batch) {
          batch = {
            systemID,
            updates: [],
            signingKeyIDs: [],
            changeAddress: asAddress(userKey.keyID),
          };
          foreignBatches.set(systemID, batch);
        }
        batch.updates.push(update);
        if (!batch.signingKeyIDs.includes(userKey.keyID))
          batch.signingKeyIDs.push(userKey.keyID);
      } else {
        updates.set(selected.storageID, update);
      }
    }
  }

  if (!updates.has(selectedIdentity.identityID)) {
    updates.set(selectedIdentity.identityID, {
      identityID: selectedIdentity.identityID,
      reviewedRevision: currentUser,
    });
  }

  // Check the user keys as they will be after any gift transfer.
  const userUpdate = updates.get(selectedIdentity.identityID);
  const projectedUser = {...currentUser.identity, ...userUpdate.changes};
  if (selection.reviewedRecoveryID && projectedUser.recoveryauthority !== selection.reviewedRecoveryID) {
    throw new Error('The sign-in identity’s recovery authority changed. Refresh and review it again.');
  }

  const userKeys = getIdentityPrimaryKeyIDs(
    projectedUser.primaryaddresses,
    projectedUser.minimumsignatures,
  );
  if ([...userKeys].some(key => appKeyIDs.includes(key))) {
    throw new Error(
      'The user identity must remain independent of the app signing keys.',
    );
  }

  // Existing storage can have approvals from several instances. Removing its
  // app keys also removes those records, so reserve funds for the full cleanup.
  // A newly gifted U has no wallet-encrypted approvals to read.
  let existingRemovals = [];
  let storageSystemReplacements;
  if (giftSystem && !donated.has(selectedIdentity.identityID)) {
    const view =
      existingView ||
      (await loadAuthorizationCredentials(selectedIdentity, context));
    assertAuthorizationCredentialsComplete(view);
    if (!sameRevision(view.identity, currentUser)) {
      throw new Error(
        'The user identity changed while reviewing its app approvals. Review authorization again.',
      );
    }

    const storageIDs = new Set(
      preparedBindings.map(
        binding => `${binding.storageSystemID}:${binding.storageID}`,
      ),
    );
    const grantIDs = new Set([
      ...view.grants
        .filter(
          ({identities, record}) =>
            record.getDelegatorSystemID(view.rootSystemID) ===
              (job.appSystemId || job.systemId) &&
            record.getDelegateSystemID(view.rootSystemID) === job.systemId &&
            identities?.appID === job.appId &&
            identities?.delegateID === job.delegateId,
        )
        .map(({record}) => record.data.grantID),
      ...view.storageBindings
        .filter(({record}) =>
          storageIDs.has(
            `${resolveAuthorizationStorageSystem(view, record)}:${
              record.data.storageID
            }`,
          ),
        )
        .map(({record}) => record.data.grantID),
    ]);

    const removal = preserveInheritedStorageSystems(
      view,
      removedCredentialEntries(view, {
        grantIDs: [...grantIDs],
        storage: preparedBindings.map(binding => ({
          storageSystemID: binding.storageSystemID,
          storageID: binding.storageID,
        })),
      }),
    );
    existingRemovals = buildAuthorizationRemovals(removal.entries).map(entry =>
      entry.toJson(),
    );
    if (removal.records.length) {
      // Removing this approval can leave other storage behind. Reserve space
      // for qualifying those retained bindings without encrypting them now.
      storageSystemReplacements = {
        outerKey: view.outerKey,
        payloads: removal.records.map(record => record.toPayload()),
      };
    }
  }

  return {
    updates: [...updates.values()],
    projectedUser,
    storageBindings: preparedBindings,
    signingIdentities: [...signingIdentities.values()].filter(
      item => item.systemID === job.systemId,
    ),
    foreignStorageUpdates: [...foreignBatches.values()].map(batch => ({
      ...batch,
      signingIdentities: [...signingIdentities.values()].filter(
        item => item.systemID === batch.systemID,
      ),
    })),
    signingKeyIDs: [...signingKeyIDs],
    reviewedIdentities: [...revisions.values()],
    giftIdentityIDs: [...donated],
    ...(walletBinding
      ? {
          fundingUtxos: giftSystem.utxos,
          giftFunding: {
            userIdentityID: selectedIdentity.identityID,
            existingRemovals,
            ...(storageSystemReplacements ? {storageSystemReplacements} : {}),
            // Include reused storage too: removing access will still update S
            // even when this handshake does not need to change its keys.
            storageIdentities: preparedBindings
              .filter(binding => binding.storageSystemID === job.systemId)
              .map(binding => ({
                ...revisions.get(`${job.systemId}:${binding.storageID}`)
                  .identity,
                ...updates.get(binding.storageID)?.changes,
              })),
          },
        }
      : {}),
  };
};

/**
 * Keep shared storage in app management, outside wallet identity lists, and
 * link the identities this authorization gave the wallet. With `systemID`
 * only storage on that system is recorded, and with `appKeyIDs` only storage
 * that has the approved arrangement on chain. Recording again changes nothing.
 */
export const recordAuthorizationStorageIdentities = async (
  job,
  context,
  {confirmedIdentities = [], linkedIdentities = [], systemID, appKeyIDs} = {},
) => {
  const bindings = (job.storageBindings || []).filter(
    binding =>
      !systemID || (binding.storageSystemID || job.systemId) === systemID,
  );
  if (!bindings.length && !linkedIdentities.length) return;

  const source = authorizationSource(job.systemId, context);
  const storageIdentities = [];
  const refreshChains = new Set();
  for (const binding of bindings) {
    const storageSystemID = binding.storageSystemID || job.systemId;
    const storageSource = await checkStorageSource(
      storageSystemID,
      source,
      context,
    );
    const current =
      confirmedIdentities.find(
        identity =>
          storageSystemID === job.systemId &&
          identity.identity.identityaddress === binding.storageID,
      ) ||
      (await loadIdentityRevision(storageSource, {
        identityID: binding.storageID,
        systemID: storageSystemID,
      }));
    if (appKeyIDs && !hasApprovedStorageControl(current, binding, appKeyIDs))
      continue;

    storageIdentities.push({
      current,
      coinID: storageSource.coin.id,
      systemID: storageSystemID,
    });
    if (storageSystemID !== job.systemId)
      refreshChains.add(storageSource.coin.id);
  }

  // Classification and linking affect the same encrypted service document.
  // Apply them together to its latest value inside the existing write queue.
  await modifyServiceStoredDataForUser(
    current => {
      assertAuthorizationContext(context);
      let updated = current;
      for (const {current: identity, coinID, systemID} of storageIdentities) {
        updated = withStorageVerusId(
          updated,
          identity.identity.identityaddress,
          identity.fullyqualifiedname,
          coinID,
          authorizationStorageOwnerKey(job.selectedIdentity, systemID),
          {identityID: job.appId, systemID: job.appSystemId || job.systemId},
        );
      }

      for (const identity of linkedIdentities) {
        const identityID = identity.identity.identityaddress;
        if (
          identityID === job.selectedIdentity.identityID &&
          updated.storage_ids?.[source.coin.id]?.[identityID]
        ) {
          throw new Error(
            'The response identity is managed as app storage and cannot be linked as your user identity.',
          );
        }
        updated = withLinkedVerusId(
          updated,
          identityID,
          identity.fullyqualifiedname,
          source.coin.id,
        );
      }
      return updated;
    },
    VERUSID_SERVICE_ID,
    context.sessionScope.accountHash,
    context,
  );

  for (const chain of refreshChains)
    await refreshLinkedIdentityWallet(chain, context);
};

/**
 * Verify final ownership of every gifted identity against the discovered gift,
 * this profile's wallet keys and the saved selection. Returns the confirmed
 * revisions, and those the wallet now owns outright and should link.
 */
export const reconcileAuthorizationGift = async (job, context, appKeyIDs) => {
  // A gift left unclaimed changed nothing, whether or not it was discovered.
  const gift = job.ignoreGift
    ? undefined
    : job.giftDiscovery?.systems.find(
        system => system.systemId === job.systemId,
      );
  if (!gift?.identities.length) return {confirmed: [], linked: []};

  const binding = giftWalletBinding(
    job.giftDiscovery,
    store.getState().authentication.activeAccount,
  );
  const walletKeyID = normalizeIdentityKeyID(
    binding.destinationBySystem[job.systemId],
  );
  const storageOf = identityID =>
    (job.storageBindings || []).find(
      item =>
        (item.storageSystemID || job.systemId) === job.systemId &&
        item.storageID === identityID,
    );

  const confirmed = await withAuthorizationReadScope(context, async context => {
    const source = authorizationSource(job.systemId, context);
    const confirmed = [];
    for (const {identityAddress: identityID} of gift.identities) {
      const storage = storageOf(identityID);
      const current = await loadIdentityRevision(source, {
        identityID,
        systemID: job.systemId,
      });
      const {identity} = await getUpdatableIdentity(job.systemId, current);
      const actual = identity.toJson();
      // The wallet key alone controls an ordinary gift. Shared storage also
      // has the app signing keys and the authorities chosen for it.
      const expectedKeys = [
        ...new Set([walletKeyID, ...(storage ? appKeyIDs : [])]),
      ];
      if (
        current.status !== 'active' ||
        current.blockheight < 1 ||
        actual.minimumsignatures !== SINGLE_SIGNATURE ||
        JSON.stringify([...primaryKeysOf({identity: actual})].sort()) !==
          JSON.stringify(expectedKeys.sort()) ||
        actual.revocationauthority !== (storage?.revocationID || identityID) ||
        actual.recoveryauthority !== (storage?.recoveryID || identityID) ||
        identity.privateAddresses.length !== SINGLE_SIGNATURE ||
        actual.privateaddress !== binding.privateAddressBySystem[job.systemId]
      ) {
        throw new Error(
          'The confirmed gift differs from the reviewed final ownership.',
        );
      }

      // Verify the wallet can still revoke and recover what it shares.
      for (const authorityID of new Set(
        storage ? [storage.revocationID, storage.recoveryID] : [identityID],
      )) {
        await assertIndependentIdentityControl(
          {identityID: authorityID, systemID: job.systemId},
          {...context, requireAuthorityControl: true},
        );
      }
      confirmed.push(current);
    }

    return confirmed;
  });

  // Do not publish any gift as acquired until the whole final arrangement is
  // verified, including hidden private addresses on every gifted identity.
  return {
    confirmed,
    linked: confirmed.filter(
      current => !storageOf(current.identity.identityaddress),
    ),
  };
};
