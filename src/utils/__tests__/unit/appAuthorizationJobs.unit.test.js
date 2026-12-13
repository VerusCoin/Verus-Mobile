let mockData;
let mockState;
const mockDispatch = jest.fn();
const mockReconcile = jest.fn();
let mockQueue;

jest.mock('../../../store', () => ({
  getState: () => mockState,
  dispatch: mockDispatch,
}));
jest.mock('../../auth/authBox', () => ({
  requestServiceStoredData: async () => JSON.parse(JSON.stringify(mockData)),
}));
jest.mock('../../../actions/actions/services/dispatchers/services', () => ({
  modifyServiceStoredDataForUser: update => {
    const task = mockQueue.then(() => {
      mockData = JSON.parse(JSON.stringify(update(mockData)));
      return mockData;
    });
    mockQueue = task.catch(() => {});
    return task;
  },
}));
// The shared session check lives beside the identity-update submitter.
jest.mock('../../vrpc/vrpcInterface', () => ({}));
jest.mock('../../api/channels/verusid/requests/updateIdentity', () => ({}));
jest.mock('../../appAuthorization/workflow', () => ({
  reconcileAuthorizationJob: (...args) => mockReconcile(...args),
}));

const {
  createAuthorizationJob,
  findAuthorizationJob,
  getAuthorizationJob,
  updateAuthorizationJob,
  requestFromAuthorizationJob,
  captureAuthorizationContext,
  withAuthorizationJob,
  refreshAuthorizationJobs,
  watchAuthorizationJobs,
  deriveAuthorizationState,
  authorizationChainState,
  summarizeAuthorizationJob,
} = require('../../appAuthorization/jobs');
const {
  pendingStorageForOtherApps,
} = require('../../appAuthorization/storageExclusivity');
const {AUTHORIZATION_STATUS: STATUS} = require('../../appAuthorization/constants');
const {
  authorizationNotifications,
} = require('../../appAuthorization/notifications');
const {createAppAuthorizationRequest} = require('verusid-ts-client');
const {
  BigNumber,
  I_ADDR_VERSION,
  SpendableKeyDetails,
  SaplingPaymentAddress,
  toBase58Check,
} = require('verus-typescript-primitives');
const address = marker =>
  toBase58Check(Buffer.alloc(20, marker), I_ADDR_VERSION);
const request = (app = 1, delegate = 2) => {
  const value = createAppAuthorizationRequest({
    appID: address(app),
    delegate: {identityID: address(delegate), systemID: address(3)},
    requestID: address(4),
    encryptResponseToAddress: new SaplingPaymentAddress({
      d: Buffer.alloc(11, 1),
      pkD: Buffer.alloc(32, 2),
    }),
    gift: new SpendableKeyDetails({
      data: Buffer.alloc(32, 19),
      seedFormat: SpendableKeyDetails.SEED_FORMAT_BIP39,
      encryptionFormat: SpendableKeyDetails.ENCRYPTION_FORMAT_NONE,
    }),
  });
  value.signature.signatureAsVch = Buffer.from('structural fixture signature');
  return value;
};

beforeEach(() => {
  mockData = {unrelated: {keep: true}};
  mockQueue = Promise.resolve();
  mockState = {
    authentication: {
      signedIn: true,
      activeAccount: {accountHash: 'alice', testnetOverrides: {}},
      sessionEpoch: 1,
    },
  };
  mockDispatch.mockClear();
  mockReconcile.mockReset().mockResolvedValue(undefined);
});

it('retains exact request and nested gift only in protected storage, with safe resumable notifications', async () => {
  const original = request();
  const job = await createAuthorizationJob(original);
  const restored = await getAuthorizationJob(job.id);
  expect(requestFromAuthorizationJob(restored).toBuffer()).toEqual(
    original.toBuffer(),
  );
  const summaries = mockDispatch.mock.calls.at(-1)[0].payload.authorizationJobs;
  expect(JSON.stringify(summaries)).not.toContain(
    original.toBuffer().toString('hex'),
  );
  expect(Object.keys(summaries[job.id])).not.toContain('requestHex');
  const notices = authorizationNotifications(summaries, 'alice');
  expect(notices).toHaveLength(1);
  const navigate = jest.fn();
  notices[0].onAction({navigation: {navigate}});
  expect(navigate).toHaveBeenCalledWith('DeepLink', {
    screen: 'AppAuthorizationRequestInfo',
    params: {jobId: job.id},
  });
  expect(authorizationNotifications(summaries, 'bob')).toEqual([]);
  expect(mockData.unrelated).toEqual({keep: true});
});

it('resumes identical signed copies and rejects a different signature for the same operation', async () => {
  const original = request();
  const [first, second] = await Promise.all([
    createAuthorizationJob(original),
    createAuthorizationJob(original),
  ]);
  expect(first.id).toBe(second.id);
  const copy = requestFromAuthorizationJob(first);
  copy.signature.signatureAsVch = Buffer.from('a different signature encoding');
  await expect(findAuthorizationJob(copy)).rejects.toThrow(
    'different signature',
  );
  await expect(createAuthorizationJob(copy)).rejects.toThrow(
    'different signature',
  );
  expect(Object.keys(mockData.authorizationJobs.jobs)).toHaveLength(1);
  expect((await getAuthorizationJob(first.id)).requestHex).toBe(
    original.toBuffer().toString('hex'),
  );
});

it('resumes an admitted operation after expiry without admitting a fresh expired one', async () => {
  const original = request();
  const job = await createAuthorizationJob(original);
  const now = jest
    .spyOn(Date, 'now')
    .mockReturnValue((job.expiryTime + 1) * 1000);
  try {
    expect((await findAuthorizationJob(original)).id).toBe(job.id);
    expect((await createAuthorizationJob(original)).id).toBe(job.id);
    const fresh = request();
    fresh.details[0].data.expiryTime = new BigNumber(1);
    await expect(createAuthorizationJob(fresh)).rejects.toThrow();
    expect(Object.keys(mockData.authorizationJobs.jobs)).toHaveLength(1);
  } finally {
    now.mockRestore();
  }
});

it('rejects request replacement and stale revisions, and saves no status', async () => {
  const job = await createAuthorizationJob(request());
  expect(Object.keys(job).sort()).toEqual([
    'accountHash', 'appId', 'appSystemId', 'createdAt', 'delegateId',
    'expiryTime', 'hasGift', 'id', 'network', 'requestHex', 'revision',
    'systemId',
  ]);
  await expect(
    updateAuthorizationJob(job.id, {requestHex: '00'}),
  ).rejects.toThrow('cannot be replaced');
  await expect(
    updateAuthorizationJob(job.id, {revision: job.revision + 1}),
  ).rejects.toThrow('cannot be replaced');
});

it('gives the updater every job of the wallet inside one serialized write', async () => {
  const first = await createAuthorizationJob(request());
  const second = await createAuthorizationJob(request(5, 6));
  let seen;
  await updateAuthorizationJob(second.id, (current, jobs) => {
    seen = Object.keys(jobs);
    return {...current, grantID: 'aa'};
  });
  expect(seen.sort()).toEqual([first.id, second.id].sort());
});

it('preserves the revision and skips publishing an unchanged job', async () => {
  const job = await createAuthorizationJob(request());
  mockDispatch.mockClear();

  const repeated = await updateAuthorizationJob(job.id, {hasGift: job.hasGift});

  expect(repeated).toEqual(job);
  expect(mockDispatch).not.toHaveBeenCalled();
});

it('invalidates outstanding work on profile, session, or network changes', async () => {
  const job = await createAuthorizationJob(request());
  const context = captureAuthorizationContext();
  mockState.authentication.sessionEpoch++;
  await expect(getAuthorizationJob(job.id, context)).rejects.toMatchObject({
    code: 'SESSION_CHANGED',
  });
  mockState.authentication.sessionEpoch--;
  mockState.authentication.activeAccount.testnetOverrides = {VRSC: 'VRSCTEST'};
  await expect(getAuthorizationJob(job.id, context)).rejects.toMatchObject({
    code: 'SESSION_CHANGED',
  });
});

it('shares one operation lock across gift, grant, delivery and cancellation', async () => {
  const context = captureAuthorizationContext();
  let finish;
  const first = withAuthorizationJob(
    'job',
    context,
    () =>
      new Promise(resolve => {
        finish = resolve;
      }),
  );
  await expect(withAuthorizationJob('job', context, () => {})).rejects.toThrow(
    'already',
  );
  finish();
  await first;
  await expect(
    withAuthorizationJob('job', context, () => 'ready'),
  ).resolves.toBe('ready');
});

it('ignores records of formats it does not understand and drops them on the next write', async () => {
  const job = await createAuthorizationJob(request(81));
  const legacy = id => ({...job, id});
  Object.assign(mockData.authorizationJobs.jobs, {
    ['a'.repeat(64)]: {...legacy('a'.repeat(64)), status: 'response_ready', transactions: {grant: {}}},
    ['b'.repeat(64)]: {id: 'b'.repeat(64), kind: 'removal', accountHash: 'alice'},
    ['c'.repeat(64)]: {...legacy('c'.repeat(64)), accountHash: 'bob'},
    ['d'.repeat(64)]: {...legacy('d'.repeat(64)), receipts: {grant: {txid: '11'}}},
    ['e'.repeat(64)]: null,
    mismatched: legacy('f'.repeat(64)),
  });

  await expect(getAuthorizationJob('a'.repeat(64))).rejects.toThrow('not found');
  await expect(getAuthorizationJob(job.id)).resolves.toMatchObject({id: job.id});
  await updateAuthorizationJob(job.id, {grantID: 'aa'});
  expect(Object.keys(mockData.authorizationJobs.jobs)).toEqual([job.id]);
});

it('drops a finished sign-in with the next request once its own request has expired', async () => {
  const HOUR = 60 * 60 * 1000;
  const signedIn = await createAuthorizationJob(request(1));
  const approved = await createAuthorizationJob(request(5));
  const open = await createAuthorizationJob(request(6));
  await updateAuthorizationJob(signedIn.id, {signedIn: true, delivered: true});
  await updateAuthorizationJob(approved.id, {delivered: true});

  // Before the deadline it can still be answered again, so it stays.
  await createAuthorizationJob(request(7));
  expect(Object.keys(mockData.authorizationJobs.jobs)).toHaveLength(4);

  const later = Date.now() + 25 * HOUR;
  jest.spyOn(Date, 'now').mockReturnValue(later);
  try {
    // Writing to an existing request never removes another one.
    await updateAuthorizationJob(open.id, {cancelled: true});
    expect(mockData.authorizationJobs.jobs[signedIn.id]).toBeDefined();

    const next = createAppAuthorizationRequest({
      appID: address(8),
      delegate: {identityID: address(2), systemID: address(3)},
      requestID: address(4),
      createdAt: new BigNumber(Math.floor(later / 1000)),
      expiryTime: new BigNumber(Math.floor(later / 1000) + 3600),
      encryptResponseToAddress: new SaplingPaymentAddress({
        d: Buffer.alloc(11, 1),
        pkD: Buffer.alloc(32, 2),
      }),
    });
    next.signature.signatureAsVch = Buffer.from('structural fixture signature');
    await createAuthorizationJob(next);
  } finally {
    Date.now.mockRestore();
  }

  const saved = mockData.authorizationJobs.jobs;
  // Only the sign-in goes: it changed nothing and can no longer be answered.
  // An approval, and a request that was never answered, keep their records.
  expect(saved[signedIn.id]).toBeUndefined();
  expect(saved[approved.id]).toMatchObject({delivered: true});
  expect(saved[open.id]).toMatchObject({cancelled: true});
  expect(Object.keys(saved)).toHaveLength(4);
  const published = mockDispatch.mock.calls.at(-1)[0].payload.authorizationJobs;
  expect(published[signedIn.id]).toBeUndefined();
});

describe('derived state', () => {
  const systemId = 'chain';
  const base = {id: 'job', systemId, expiryTime: 2000};
  const grant = {txid: 'grant', systemId, expiryHeight: 10};
  const storage = {txid: 'storage', systemId: 'storage-chain', expiryHeight: 9};
  const before = 1000 * 1000;
  const after = 3000 * 1000;

  it.each([
    ['review: nothing broadcast', base, {}, before, STATUS.REVIEW],
    ['review: every receipt expired and was dropped', {...base, receipts: []}, {}, before, STATUS.REVIEW],
    ['review: storage on another chain confirmed, grant not yet sent',
      {...base, receipts: [storage]}, {receipts: {storage: 'confirmed'}}, before, STATUS.REVIEW],
    ['waiting: a broadcast transaction of unknown status', {...base, receipts: [grant]}, {}, before, STATUS.WAITING],
    ['waiting: storage on another chain is pending',
      {...base, receipts: [storage]}, {receipts: {storage: 'pending'}}, before, STATUS.WAITING],
    ['waiting: the grant transaction confirmed but is not yet verified',
      {...base, receipts: [grant]}, {receipts: {grant: 'confirmed'}}, before, STATUS.WAITING],
    ['waiting: a pending transaction outlives the request deadline', {...base, receipts: [grant]}, {}, after, STATUS.WAITING],
    ['confirmed: the grant was found on chain', {...base, receipts: [grant]}, {grant: true}, after, STATUS.CONFIRMED],
    ['delivered', {...base, receipts: [grant], delivered: true}, {}, after, STATUS.DELIVERED],
    ['cancelled', {...base, cancelled: true}, {grant: true}, before, STATUS.CANCELLED],
    ['expired: the deadline passed with nothing broadcast', base, {}, after, STATUS.EXPIRED],
    ['expired: only storage on another chain confirmed',
      {...base, receipts: [storage]}, {receipts: {storage: 'confirmed'}}, after, STATUS.EXPIRED],
  ])('%s', (_label, job, chain, now, expected) => {
    expect(deriveAuthorizationState(job, chain, now)).toBe(expected);
  });

  it('publishes an allowlisted summary with the derived status', async () => {
    const job = await createAuthorizationJob(request());
    await updateAuthorizationJob(job.id, {
      giftDiscovery: {systems: [{claimWif: 'donor-secret'}]},
      receipts: [{txid: 'grant', systemId: job.systemId, expiryHeight: 5}],
    });
    const published = () =>
      mockDispatch.mock.calls.at(-1)[0].payload.authorizationJobs[job.id];
    expect(Object.keys(published()).sort()).toEqual([
      'accountHash', 'appId', 'appSystemId', 'createdAt', 'delegateId',
      'expiryTime', 'hasGift', 'id', 'status', 'systemId',
    ]);
    expect(published().status).toBe(STATUS.WAITING);
    expect(JSON.stringify(mockDispatch.mock.calls)).not.toContain('donor-secret');

    // What the session verified on chain is never saved, only published.
    const context = captureAuthorizationContext();
    authorizationChainState(job.id, context).grant = true;
    expect(
      summarizeAuthorizationJob(
        await getAuthorizationJob(job.id),
        authorizationChainState(job.id, context),
      ).status,
    ).toBe(STATUS.CONFIRMED);
    expect(JSON.stringify(mockData)).not.toContain('confirmed');
  });
});

describe('storage reserved by other requests', () => {
  const job = (overrides = {}) => ({
    id: 'other',
    network: 'main',
    appId: 'other-app',
    systemId: 'chain',
    expiryTime: 2000,
    storageBindings: [{storageID: 'S'}, {storageID: 'R', storageSystemID: 'remote'}],
    ...overrides,
  });
  const app = {appId: 'app', systemId: 'chain'};
  const reserved = (saved, isConfirmed) =>
    [...pendingStorageForOtherApps({other: saved}, app, 'main', isConfirmed)].sort();
  let now;
  beforeEach(() => {
    now = jest.spyOn(Date, 'now').mockReturnValue(1000 * 1000);
  });
  afterEach(() => now.mockRestore());

  it('holds a saved selection until the request is cancelled, delivered, confirmed or abandoned', () => {
    expect(reserved(job())).toEqual(['chain:S', 'remote:R']);
    expect(reserved(job({appId: 'app'}))).toEqual([]);
    expect(reserved(job({network: 'test'}))).toEqual([]);
    expect(reserved(job({cancelled: true}))).toEqual([]);
    expect(reserved(job({delivered: true}))).toEqual([]);
    expect(reserved(job(), () => true)).toEqual([]);

    now.mockReturnValue(3000 * 1000);
    expect(reserved(job())).toEqual([]);
    // A broadcast transaction may still confirm after the deadline.
    expect(reserved(job({receipts: [{txid: 'grant', systemId: 'chain'}]}))).toEqual([
      'chain:S',
      'remote:R',
    ]);
  });
});

describe('poller', () => {
  let job;
  const flush = async () => {
    for (let index = 0; index < 20; index++) await Promise.resolve();
  };
  const advance = async ms => {
    jest.advanceTimersByTime(ms);
    await flush();
  };

  beforeEach(async () => {
    // A new wallet session starts with a fresh poller.
    mockState.authentication.sessionEpoch = Math.floor(Math.random() * 1e9);
    job = await createAuthorizationJob(request());
    await updateAuthorizationJob(job.id, {
      receipts: [{txid: 'grant', systemId: job.systemId, expiryHeight: 5}],
    });
    mockReconcile.mockResolvedValue({status: STATUS.WAITING});
    jest.useFakeTimers({doNotFake: ['nextTick', 'setImmediate']});
  });
  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it('polls a block apart, backs off while nothing changes, and resets on a change', async () => {
    await refreshAuthorizationJobs();
    expect(mockReconcile).toHaveBeenCalledTimes(1);

    // Unchanged polls: 120 s, then every 300 s.
    await advance(119000);
    expect(mockReconcile).toHaveBeenCalledTimes(1);
    await advance(1000);
    expect(mockReconcile).toHaveBeenCalledTimes(2);
    await advance(299000);
    expect(mockReconcile).toHaveBeenCalledTimes(2);
    await advance(1000);
    expect(mockReconcile).toHaveBeenCalledTimes(3);
    await advance(300000);
    expect(mockReconcile).toHaveBeenCalledTimes(4);

    // A just broadcast transaction is checked a block later.
    watchAuthorizationJobs();
    await advance(59000);
    expect(mockReconcile).toHaveBeenCalledTimes(4);
    await advance(1000);
    expect(mockReconcile).toHaveBeenCalledTimes(5);
  });

  it('only republishes between scheduled polls unless the user refreshes', async () => {
    await refreshAuthorizationJobs();
    mockDispatch.mockClear();
    await refreshAuthorizationJobs();
    expect(mockReconcile).toHaveBeenCalledTimes(1);
    expect(mockDispatch).toHaveBeenCalledTimes(1);

    // A foreground check respects its minimum gap. A manual refresh does not.
    await refreshAuthorizationJobs(undefined, {now: true, minGapMs: 15000});
    expect(mockReconcile).toHaveBeenCalledTimes(1);
    await refreshAuthorizationJobs(undefined, {now: true});
    expect(mockReconcile).toHaveBeenCalledTimes(2);
    // The refresh reset the backoff.
    await advance(120000);
    expect(mockReconcile).toHaveBeenCalledTimes(3);
  });

  it('stops once no job is waiting and reports a failed check to its caller', async () => {
    const failure = new Error('RPC unavailable');
    mockReconcile.mockRejectedValueOnce(failure);
    const failures = await refreshAuthorizationJobs(undefined, {now: true});
    expect(failures.get(job.id)).toBe(failure);

    mockReconcile.mockImplementation(async (id, context) => {
      authorizationChainState(id, context).grant = true;
      return {status: STATUS.CONFIRMED};
    });
    await advance(120000);
    expect(mockReconcile).toHaveBeenCalledTimes(2);
    expect(
      mockDispatch.mock.calls.at(-1)[0].payload.authorizationJobs[job.id].status,
    ).toBe(STATUS.CONFIRMED);

    await advance(3600000);
    expect(mockReconcile).toHaveBeenCalledTimes(2);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('never polls a job that another operation is working on', async () => {
    let finish;
    const operation = withAuthorizationJob(
      job.id,
      captureAuthorizationContext(),
      () => new Promise(resolve => (finish = resolve)),
    );
    await refreshAuthorizationJobs(undefined, {now: true});
    expect(mockReconcile).not.toHaveBeenCalled();
    finish();
    await operation;
  });
});
