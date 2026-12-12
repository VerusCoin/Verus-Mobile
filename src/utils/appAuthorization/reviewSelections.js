import {
  AppAuthorizationOfferRole,
  AuthorizationCredential,
  verifyAppAuthorizationStorageManifest,
} from 'verus-typescript-primitives';

export const authorizationStorageOwnerKey = (user, storageSystemID) =>
  user.systemID === storageSystemID
    ? user.identityID
    : `${user.systemID}:${user.identityID}`;

/** Reuse an app's complete portable storage arrangement for this user identity. */
export const getExistingAuthorizationStorageBindings = (
  view,
  appID,
  systemID,
  appSystemID = systemID,
) => {
  let existing = [];
  let selectedIDs;
  const checked = new Set();

  for (const {record: grant, identities} of view.grants) {
    const data = grant.data;
    const delegateSystemID = grant.getDelegateSystemID(view.rootSystemID);
    if (grant.getDelegatorSystemID(view.rootSystemID) !== appSystemID) continue;
    if (!identities) {
      throw new Error(
        'An existing app approval could not be identified. Refresh to load its identity history before selecting storage.',
      );
    }
    if (identities.appID !== appID || checked.has(data.grantID)) continue;
    checked.add(data.grantID);

    const sameGrant = view.grants.filter(
      ({record}) => record.data.grantID === data.grantID,
    );
    const payload = JSON.stringify(
      new AuthorizationCredential({...data, delegateSystemID}).toPayload(),
    );
    const records = view.storageBindings
      .map(({record}) => record)
      .filter(record => record.data.grantID === data.grantID);
    if (
      sameGrant.some(
        ({record}) =>
          JSON.stringify(
            new AuthorizationCredential({
              ...record.data,
              delegateSystemID: record.getDelegateSystemID(view.rootSystemID),
            }).toPayload(),
          ) !== payload,
      ) ||
      !verifyAppAuthorizationStorageManifest(grant, records, view.rootSystemID)
    ) {
      throw new Error(
        'This app’s saved storage records are incomplete or conflicting. Review its access in Connected apps before adding an instance.',
      );
    }

    const bindings = [
      ...new Map(
        view.storageBindings
          .filter(({record}) => record.data.grantID === data.grantID)
          .map(({record}) => [
            `${record.getSystemID(delegateSystemID)}:${record.data.storageID}`,
            {
              ...record.data,
              storageSystemID: record.getSystemID(delegateSystemID),
            },
          ]),
      ).values(),
    ].sort((a, b) => a.relationshipIndex - b.relationshipIndex);
    // An approval made without shared storage leaves the first selection open.
    if (!bindings.length) continue;
    const ids = JSON.stringify(
      bindings
        .map(binding => `${binding.storageSystemID}:${binding.storageID}`)
        .sort(),
    );
    if (selectedIDs && selectedIDs !== ids) {
      throw new Error(
        'This identity has different storage selections for the same app. Review its instances in Connected apps before adding another.',
      );
    }
    selectedIDs = ids;
    existing = bindings;
  }

  return existing;
};

/**
 * What the identity behind `view` has already approved of a request's app:
 * 'instance' when a grant names this very delegate, 'app' when it only names
 * other instances of the app, and null otherwise. The identities are the ones
 * the credential loader recovered from each grant's approved revisions. This
 * finds a connection to continue; it never proves that a grant still holds.
 */
export const getAuthorizationConnection = (
  view,
  {appId, appSystemId, systemId, delegateId},
) => {
  let connection = null;

  for (const {record, identities} of view?.grants || []) {
    if (
      identities?.appID !== appId ||
      record.getDelegatorSystemID(view.rootSystemID) !==
        (appSystemId || systemId)
    ) {
      continue;
    }
    if (
      identities.delegateID === delegateId &&
      record.getDelegateSystemID(view.rootSystemID) === systemId
    ) {
      return 'instance';
    }
    connection = 'app';
  }

  return connection;
};

/**
 * Whether a request's gift takes part in the approval being reviewed. A gift
 * sets up a new connection, so it stays unclaimed while the chosen identity
 * continues a connection it already has, unless the user asks for it. With no
 * identity chosen yet, an existing connection will be proposed first.
 */
export const usesAuthorizationGift = (
  hasGift,
  optedIn,
  connections,
  identity,
) =>
  !!hasGift &&
  (optedIn ||
    !(identity
      ? (connections || []).some(
          item =>
            item.identityID === identity.identityID &&
            item.systemID === identity.systemID,
        )
      : connections?.length > 0));

/**
 * The offers that can fill a role. An unclaimed gift supplies nothing: its
 * identities stay with the donor, so only offers this wallet already holds
 * remain usable.
 */
export const getUsableAuthorizationOffers = (review, identities, giftUsed) => {
  const offers = review.offers || [];
  if (!review.hasGift || giftUsed) return offers;

  const held = new Set(
    identities.map(identity => `${identity.systemID}:${identity.identityID}`),
  );
  return offers.filter(offer =>
    held.has(`${offer.systemID || review.systemId}:${offer.identityID}`),
  );
};

// These are review defaults, not ownership evidence. The authorization planner
// still verifies every selected identity and the signed recipient constraints.
// `connections` are the profile's identities that already approved this app,
// and `giftUsed` is false while the request's gift is being left unclaimed.
export const getAuthorizationSelectionDefaults = (
  review,
  gift,
  identities,
  connections = [],
  giftUsed = true,
) => {
  const offers = getUsableAuthorizationOffers(review, identities, giftUsed);
  const roleIDs = role => [
    ...new Set(
      offers
        .filter(offer => offer.role === role)
        .map(offer => offer.identityID),
    ),
  ];
  // Every signed storage offer stays excluded from the user and authority
  // roles, whether or not this review can use it as storage.
  const offeredStorage = (review.offers || []).filter(
    offer => offer.role === AppAuthorizationOfferRole.STORAGE,
  );
  const storageOffers = offers.filter(
    offer => offer.role === AppAuthorizationOfferRole.STORAGE,
  );
  const localStorage = offeredStorage.filter(
    offer => (offer.systemID || review.systemId) === review.systemId,
  );
  const excludedAuthorities = new Set([
    ...(review.appSystemId && review.appSystemId !== review.systemId
      ? []
      : [review.appId]),
    review.delegateId,
    ...localStorage.map(offer => offer.identityID),
    ...identities
      .filter(
        identity => identity.systemID === review.systemId && identity.isStorage,
      )
      .map(identity => identity.identityID),
    ...(gift?.identities || [])
      .filter(
        identity =>
          identity.systemId === review.systemId && identity.unsupportedReason,
      )
      .map(identity => identity.identityAddress),
  ]);
  const excludedUsers = new Set([
    ...excludedAuthorities,
    ...offeredStorage.map(offer => offer.identityID),
  ]);
  const authorities = roleIDs(AppAuthorizationOfferRole.AUTHORITY);
  let userID = review.requestedUserID;
  let undecided = false;

  if (!userID) {
    // An identity that already approved this app continues that connection,
    // ahead of anything the request offers for setting up a new one. One that
    // approved this very instance comes first. Several equally good
    // identities remain the user's choice.
    const connected = (connections || []).filter(
      item =>
        item.systemID === review.systemId &&
        !excludedUsers.has(item.identityID),
    );
    const instances = connected.filter(item => item.instance);
    const candidates = instances.length ? instances : connected;

    if (candidates.length === 1) userID = candidates[0].identityID;
    undecided = candidates.length > 1;
  }

  if (!userID && !undecided && authorities.length === 1) {
    userID = authorities[0];
  }

  if (!userID && !undecided && !authorities.length) {
    // A gift can contain independent identities not listed as role offers.
    // Never infer a storage role for one of those ordinary gifted assets.
    const gifted = (giftUsed ? gift?.identities || [] : []).filter(
      identity =>
        identity.systemId === review.systemId &&
        !identity.unsupportedReason &&
        !excludedUsers.has(identity.identityAddress),
    );
    const giftedIDs = [...new Set(gifted.map(item => item.identityAddress))];

    if (giftedIDs.length === 1) userID = giftedIDs[0];
    else if (
      !giftedIDs.length &&
      (!review.hasGift || !giftUsed || (gift && !gift.requiresPassword))
    ) {
      // Wait for discovery before considering a linked identity, so an empty
      // wallet's intended gifted U cannot lose a race to the inventory hook.
      const linked = identities.filter(
        identity =>
          identity.systemID === review.systemId &&
          !identity.isStorage &&
          !excludedUsers.has(identity.identityID),
      );
      const linkedIDs = [...new Set(linked.map(item => item.identityID))];
      if (linkedIDs.length === 1) userID = linkedIDs[0];
    }
  }

  return {
    user:
      userID && !excludedUsers.has(userID)
        ? {identityID: userID, systemID: review.systemId}
        : null,
    storageID: storageOffers.length === 1 ? storageOffers[0].identityID : null,
    storageSystemID:
      storageOffers.length === 1
        ? storageOffers[0].systemID || review.systemId
        : null,
    // Keep invalid/ambiguous explicit offers from silently becoming a fallback
    // to U. The role remains unset until a valid independent choice is made.
    revocationIDs: roleIDs(AppAuthorizationOfferRole.REVOCATION).map(
      identityID => (excludedAuthorities.has(identityID) ? null : identityID),
    ),
    recoveryIDs: roleIDs(AppAuthorizationOfferRole.RECOVERY).map(identityID =>
      excludedAuthorities.has(identityID) ? null : identityID,
    ),
  };
};
