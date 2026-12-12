const {
  AuthorizationCredential,
  AuthorizationStorageBindingCredential,
  deriveAppAuthorizationStorageManifest,
  nameAndParentAddrToIAddr,
} = require('verus-typescript-primitives');
const {
  AppAuthorizationOfferRole,
} = require('verus-typescript-primitives');
const {
  getAuthorizationConnection,
  getAuthorizationSelectionDefaults,
  getExistingAuthorizationStorageBindings,
  getUsableAuthorizationOffers,
  usesAuthorizationGift,
} = require('../../appAuthorization/reviewSelections');

const systemID = nameAndParentAddrToIAddr('VRSC');
const id = name => nameAndParentAddrToIAddr(name, systemID);
const appID = id('app');
const revision = {txid: '11'.repeat(32), vout: 0};

const connection = (marker, storage = ['storage'], app = appID) => {
  const grantID = marker.repeat(64);
  const storageBindings = storage.map((name, relationshipIndex) => ({
    record: new AuthorizationStorageBindingCredential({
      version: AuthorizationStorageBindingCredential.VERSION_CURRENT,
      grantID,
      relationshipIndex,
      storageSystemID: systemID,
      storageID: id(name),
    }),
  }));
  const records = storageBindings.map(({record}) => record);
  const grant = new AuthorizationCredential({
    version: AuthorizationCredential.VERSION_CURRENT,
    flags: storage.length
      ? AuthorizationCredential.FLAG_CONTAINS_STORAGE_BINDINGS
      : AuthorizationCredential.FLAGS_NONE,
    grantID,
    delegateSystemID: systemID,
    delegateRevision: revision,
    delegatorRevision: revision,
    ...(records.length
      ? {storageManifestHash: deriveAppAuthorizationStorageManifest(records)}
      : {}),
  });
  return {
    rootSystemID: systemID,
    grants: [
      {
        record: grant,
        identities: {appID: app, delegateID: id(`instance-${marker}`)},
      },
    ],
    storageBindings,
  };
};
const merge = (...views) => ({
  rootSystemID: views[0].rootSystemID,
  ...Object.fromEntries(
    ['grants', 'storageBindings'].map(key => [
      key,
      views.flatMap(view => view[key]),
    ]),
  ),
});
const selected = view =>
  getExistingAuthorizationStorageBindings(view, appID, systemID);

test('requires the same complete storage set across instances regardless of relationship ordering', () => {
  const view = merge(
    connection('1', ['one', 'two']),
    connection('2', ['two', 'one']),
  );
  expect(
    selected(view)
      .map(binding => binding.storageID)
      .sort(),
  ).toEqual([id('one'), id('two')].sort());
});

test('deduplicates identical encrypted copies without losing a relationship', () => {
  const view = connection('1', ['one', 'two']);
  expect(selected(merge(view, view))).toHaveLength(2);
});

test('accepts explicit and omitted root systems in equivalent copies of a grant and its storage', () => {
  const explicit = connection('1');
  const implicit = connection('1');
  delete implicit.grants[0].record.data.delegateSystemID;
  delete implicit.storageBindings[0].record.data.storageSystemID;

  expect(selected(merge(explicit, implicit))).toEqual([
    expect.objectContaining({storageID: id('storage'), storageSystemID: systemID}),
  ]);
});

test.each(['VRSC', 'VRSCTEST'])(
  'resolves omitted grant and storage systems against the %s network root',
  network => {
    const rootSystemID = nameAndParentAddrToIAddr(network);
    const view = connection('1');
    view.rootSystemID = rootSystemID;
    const grant = view.grants[0].record;
    delete grant.data.delegateSystemID;
    delete view.storageBindings[0].record.data.storageSystemID;
    grant.data.storageManifestHash = deriveAppAuthorizationStorageManifest(
      view.storageBindings.map(({record}) => record),
      rootSystemID,
    );

    expect(
      getExistingAuthorizationStorageBindings(view, appID, rootSystemID),
    ).toEqual([
      expect.objectContaining({storageSystemID: rootSystemID}),
    ]);
    expect(view.storageBindings[0].record.data.storageSystemID).toBeUndefined();
  },
);

test('inherits a nonroot grant system without treating its host identity as the default', () => {
  const nonrootSystemID = id('other-system');
  const view = connection('1');
  const grant = view.grants[0].record;
  grant.data.delegateSystemID = nonrootSystemID;
  delete view.storageBindings[0].record.data.storageSystemID;
  grant.data.storageManifestHash = deriveAppAuthorizationStorageManifest(
    view.storageBindings.map(({record}) => record),
    nonrootSystemID,
  );

  expect(
    getExistingAuthorizationStorageBindings(view, appID, nonrootSystemID),
  ).toEqual([
    expect.objectContaining({storageSystemID: nonrootSystemID}),
  ]);
  delete grant.data.delegateSystemID;
  expect(
    getExistingAuthorizationStorageBindings(view, appID, nonrootSystemID),
  ).toEqual([]);
});

test('ignores other apps and leaves a connection without storage open for a first selection', () => {
  expect(
    selected(
      merge(connection('1', []), connection('2', ['foreign'], id('other-app'))),
    ),
  ).toEqual([]);
  expect(
    selected(merge(connection('1', []), connection('2'))).map(
      binding => binding.storageID,
    ),
  ).toEqual([id('storage')]);
});

test('rejects conflicting storage sets instead of silently selecting or combining them', () => {
  expect(() =>
    selected(merge(connection('1', ['one']), connection('2', ['two']))),
  ).toThrow('different storage selections');
});

test('rejects incomplete storage records instead of permitting a new selection', () => {
  const view = connection('1');
  view.storageBindings = [];
  expect(() => selected(view)).toThrow('incomplete or conflicting');
});

test('rejects conflicting copies of the same grant', () => {
  const view = merge(connection('1'), connection('1', ['other-storage']));
  expect(() => selected(view)).toThrow('incomplete or conflicting');
});

test('requires identity history before allowing a new storage selection', () => {
  const view = connection('1');
  delete view.grants[0].identities;
  view.grants[0].identityError = 'Identity history unavailable';

  expect(() => selected(view)).toThrow('Refresh to load its identity history');
});

test('distinguishes identical storage addresses on different systems and reused app IDs on different delegator systems', () => {
  const view = connection('1', ['same', 'other']);
  view.storageBindings[1].record.data.storageID = id('same');
  const foreign = id('foreign');
  const grant = view.grants[0].record;
  grant.data.delegatorSystemID = foreign;
  view.storageBindings[1].record.data.storageSystemID = foreign;
  grant.data.storageManifestHash = deriveAppAuthorizationStorageManifest(view.storageBindings.map(item => item.record), systemID);
  expect(selected(view)).toEqual([]);
  expect(getExistingAuthorizationStorageBindings(view, appID, systemID, foreign).map(binding => [binding.storageID, binding.storageSystemID]))
    .toEqual([[id('same'), systemID], [id('same'), foreign]]);
});

describe('continuing a connection an identity already has', () => {
  const job = marker => ({
    appId: appID,
    appSystemId: systemID,
    systemId: systemID,
    delegateId: id(`instance-${marker}`),
  });

  test('tells an approved instance from another instance of the same app, and from another app', () => {
    const view = merge(connection('1'), connection('2', ['foreign'], id('other-app')));

    expect(getAuthorizationConnection(view, job('1'))).toBe('instance');
    // The app is approved, but through a different delegate.
    expect(getAuthorizationConnection(view, job('3'))).toBe('app');
    // The delegate of another app's grant does not make this app approved.
    expect(
      getAuthorizationConnection(view, {...job('2'), appId: id('third-app')}),
    ).toBeNull();
    expect(getAuthorizationConnection(connection('2', [], id('other-app')), job('2'))).toBeNull();
    expect(getAuthorizationConnection(null, job('1'))).toBeNull();
  });

  test('matches the app and the delegate on their own systems', () => {
    const view = connection('1');
    const foreign = id('foreign');

    // The same app address under another delegator system is another app.
    expect(
      getAuthorizationConnection(view, {...job('1'), appSystemId: foreign}),
    ).toBeNull();
    // The same delegate address on another signing system is another instance.
    view.grants[0].record.data.delegatorSystemID = systemID;
    view.grants[0].record.data.delegateSystemID = foreign;
    expect(getAuthorizationConnection(view, job('1'))).toBe('app');
  });

  test('ignores an approval whose identities could not be recovered from the chain', () => {
    const view = connection('1');
    delete view.grants[0].identities;
    view.grants[0].identityError = 'Identity history unavailable';

    expect(getAuthorizationConnection(view, job('1'))).toBeNull();
  });
});

describe('proposing who answers a request', () => {
  const review = (changes = {}) => ({
    appId: appID,
    delegateId: id('delegate'),
    systemId: systemID,
    offers: [],
    ...changes,
  });
  const linked = name => ({identityID: id(name), systemID});
  const connected = (name, instance = false) => ({...linked(name), instance});
  const chosen = (...args) => getAuthorizationSelectionDefaults(...args).user;
  const gifted = {
    hasGift: true,
    offers: [
      {role: AppAuthorizationOfferRole.AUTHORITY, identityID: id('gift-user')},
      {role: AppAuthorizationOfferRole.STORAGE, identityID: id('gift-storage')},
    ],
  };

  test('continues the one existing connection ahead of offered and gifted identities', () => {
    const identities = [linked('mine'), linked('other')];

    expect(chosen(review(gifted), null, identities, [connected('mine')], false))
      .toEqual(linked('mine'));
    // Without a connection the request's own proposal stands, as before.
    expect(chosen(review(gifted), null, identities, [], true))
      .toEqual(linked('gift-user'));
    expect(chosen(review(gifted), null, identities)).toEqual(linked('gift-user'));
  });

  test('prefers the identity that approved this very instance', () => {
    const connections = [connected('app-only'), connected('signed-in', true)];

    expect(chosen(review(), null, [], connections)).toEqual(linked('signed-in'));
  });

  test('leaves several equally connected identities to the user instead of falling back to an offer', () => {
    const connections = [connected('one'), connected('two')];

    expect(chosen(review(gifted), null, [linked('one'), linked('two')], connections, false))
      .toBeNull();
    expect(
      chosen(review(), null, [], [connected('one', true), connected('two', true)]),
    ).toBeNull();
  });

  test('keeps the identity the signed request requires', () => {
    expect(
      chosen(review({requestedUserID: id('required')}), null, [], [connected('mine', true)]),
    ).toEqual(linked('required'));
  });

  test('never proposes a connection on another system or one that is offered as storage', () => {
    const elsewhere = {identityID: id('mine'), systemID: id('other-system')};
    const storageOffer = review({
      offers: [{role: AppAuthorizationOfferRole.STORAGE, identityID: id('mine')}],
    });

    expect(chosen(review(), null, [], [elsewhere])).toBeNull();
    expect(chosen(storageOffer, null, [], [connected('mine')])).toBeNull();
  });

  test('an unclaimed gift offers nothing, while offers the wallet already holds stay usable', () => {
    const held = {...linked('gift-storage'), isStorage: true};
    const defaults = getAuthorizationSelectionDefaults(
      review(gifted), null, [linked('mine')], [connected('mine')], false,
    );
    expect(defaults).toMatchObject({user: linked('mine'), storageID: null});

    expect(getUsableAuthorizationOffers(review(gifted), [linked('mine')], false)).toEqual([]);
    expect(getUsableAuthorizationOffers(review(gifted), [held], false)).toEqual([
      gifted.offers[1],
    ]);
    // A claimed gift, or a request without one, keeps every signed offer.
    expect(getUsableAuthorizationOffers(review(gifted), [], true)).toEqual(gifted.offers);
    expect(
      getUsableAuthorizationOffers(review({offers: gifted.offers}), [], false),
    ).toEqual(gifted.offers);
  });

  test('does not propose a discovered gift identity while the gift is left unclaimed', () => {
    const gift = {identities: [{identityAddress: id('gift-user'), systemId: systemID}]};

    expect(chosen(review({hasGift: true}), gift, [], [], true)).toEqual(linked('gift-user'));
    expect(chosen(review({hasGift: true}), gift, [], [], false)).toBeNull();
  });

  test('a gift takes part unless the chosen identity continues a connection', () => {
    const connections = [connected('mine')];

    expect(usesAuthorizationGift(false, true, [], null)).toBe(false);
    // Nothing chosen yet: an existing connection will be proposed first.
    expect(usesAuthorizationGift(true, false, connections, null)).toBe(false);
    expect(usesAuthorizationGift(true, false, [], null)).toBe(true);
    expect(usesAuthorizationGift(true, false, connections, linked('mine'))).toBe(false);
    expect(usesAuthorizationGift(true, false, connections, linked('gift-user'))).toBe(true);
    // The user can still ask for it, and an unfinished lookup assumes nothing.
    expect(usesAuthorizationGift(true, true, connections, linked('mine'))).toBe(true);
    expect(usesAuthorizationGift(true, false, null, linked('mine'))).toBe(true);
  });
});
