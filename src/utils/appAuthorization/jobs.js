import {Buffer} from 'buffer';
import {GenericRequest} from 'verus-typescript-primitives';
import {
  getAppAuthorizationOperationID,
  validateAppAuthorizationRequest,
} from 'verusid-ts-client';
import store from '../../store';
import {requestServiceStoredData} from '../auth/authBox';
import {VERUSID_SERVICE_ID} from '../constants/services';
import {SET_APP_AUTHORIZATION_JOBS} from '../constants/storeType';
import {modifyServiceStoredDataForUser} from '../../actions/actions/services/dispatchers/services';
import {
  captureSessionScope,
  scopeSessionAction,
} from '../../actions/actions/updates/sessionRequests';
import {assertIdentityUpdateContext} from '../identityUpdate/verifiedSubmission';
import {AUTHORIZATION_STATUS} from './constants';

export {AUTHORIZATION_STATUS};

const COLLECTION_VERSION = 1;

/*
 * A saved job holds the signed request, what the user chose, and what was
 * broadcast. Everything else is derived from it and the chain:
 *
 *   id, accountHash, network, requestHex, createdAt, revision
 *   systemId, delegateId, appId, appSystemId, expiryTime, hasGift
 *     (read once from the signed request; never change)
 *   giftDiscovery                         the discovered gift, until delivery
 *   selectedIdentity, storageBindings, grantID   the selection last approved
 *   ignoreGift                            that selection leaves the gift unclaimed
 *   receipts: [{txid, systemId, expiryHeight}]   one broadcast update per system
 *   cancelled, delivered
 *   signedIn                              delivered from an approval that already
 *                                         existed, with no transaction of its own
 */

export const grantReceipt = job =>
  job.receipts?.find(receipt => receipt.systemId === job.systemId);

/**
 * The state of a job. `chain` is what this session has verified on chain:
 * `receipts[txid]` is a transaction status and `grant` is true once the grant
 * was found in the user's credentials. Without it a broadcast transaction is
 * assumed to be pending.
 */
export const deriveAuthorizationState = (job, chain = {}, now = Date.now()) => {
  if (job.cancelled) return AUTHORIZATION_STATUS.CANCELLED;
  if (job.delivered) return AUTHORIZATION_STATUS.DELIVERED;
  if (chain.grant) return AUTHORIZATION_STATUS.CONFIRMED;

  // Storage on another chain confirms before the grant is reviewed and sent.
  const pending = (job.receipts || []).some(
    receipt =>
      receipt.systemId === job.systemId ||
      chain.receipts?.[receipt.txid] !== 'confirmed',
  );
  if (pending) return AUTHORIZATION_STATUS.WAITING;

  return now >= job.expiryTime * 1000
    ? AUTHORIZATION_STATUS.EXPIRED
    : AUTHORIZATION_STATUS.REVIEW;
};

const chainStates = new Map();
const sessionKey = ({sessionScope}) =>
  `${sessionScope.accountHash}:${sessionScope.sessionEpoch}`;

/** What this wallet session has verified on chain for a job. Never saved. */
export const authorizationChainState = (jobId, context) => {
  const key = `${sessionKey(context)}:${jobId}`;
  if (!chainStates.has(key)) chainStates.set(key, {receipts: {}, grant: false});
  return chainStates.get(key);
};

const activeOperations = new Set();

// One local lock covers authorization writes and delivery for a job.
export const withAuthorizationJob = async (jobId, context, operation) => {
  assertAuthorizationContext(context);
  const key = `${context.sessionScope.accountHash}:${jobId}`;
  if (activeOperations.has(key))
    throw new Error('This authorization is already being processed.');
  activeOperations.add(key);
  try {
    return await operation({
      ...context,
      assertActive: () => assertAuthorizationContext(context),
    });
  } finally {
    activeOperations.delete(key);
  }
};

const activeNetwork = () =>
  JSON.stringify(
    store.getState().authentication.activeAccount?.testnetOverrides || {},
  );

export const captureAuthorizationContext = (context = {}) => ({
  ...context,
  sessionScope: context.sessionScope || captureSessionScope(store.getState()),
  network: context.network ?? activeNetwork(),
});

// The identity-update check covers the wallet session and abort signal.
export const assertAuthorizationContext = context => {
  assertIdentityUpdateContext(context);
  if (activeNetwork() !== context.network) {
    throw Object.assign(
      new Error('The wallet changed. Open the authorization again.'),
      {code: 'SESSION_CHANGED'},
    );
  }
  context.assertActive?.();
};

// Deliberately allowlist fields. The original request can contain a gift seed.
export const summarizeAuthorizationJob = (job, chain) => ({
  id: job.id,
  accountHash: job.accountHash,
  systemId: job.systemId,
  delegateId: job.delegateId,
  appId: job.appId,
  appSystemId: job.appSystemId,
  status: deriveAuthorizationState(job, chain),
  expiryTime: job.expiryTime,
  createdAt: job.createdAt,
  hasGift: job.hasGift === true,
});

// Records this build does not understand, including those of formats that
// never shipped, are ignored and disappear with the next write.
const readableJob = (id, job, accountHash) =>
  /^[a-f0-9]{64}$/.test(id) &&
  job?.id === id &&
  job.accountHash === accountHash &&
  typeof job.requestHex === 'string' &&
  typeof job.systemId === 'string' &&
  Number.isSafeInteger(job.expiryTime) &&
  (job.receipts == null || Array.isArray(job.receipts)) &&
  !('status' in job);

const readJobs = (data, context) => {
  const collection = data.authorizationJobs;
  if (collection == null) return {};
  if (
    collection.version !== COLLECTION_VERSION ||
    collection.accountHash !== context.sessionScope.accountHash ||
    !collection.jobs ||
    typeof collection.jobs !== 'object' ||
    Array.isArray(collection.jobs)
  ) {
    throw new Error(
      'Unsupported app authorization storage. Existing recovery data has been retained.',
    );
  }
  return Object.fromEntries(
    Object.entries(collection.jobs).filter(([id, job]) =>
      readableJob(id, job, collection.accountHash),
    ),
  );
};

const publish = (jobs, context) => {
  assertAuthorizationContext(context);
  const summaries = Object.fromEntries(
    Object.entries(jobs).map(([id, job]) => [
      id,
      summarizeAuthorizationJob(job, authorizationChainState(id, context)),
    ]),
  );
  store.dispatch(
    scopeSessionAction(
      {
        type: SET_APP_AUTHORIZATION_JOBS,
        payload: {authorizationJobs: summaries},
      },
      context.sessionScope,
    ),
  );
  return summaries;
};

const loadJobs = async context => {
  assertAuthorizationContext(context);
  const data = await requestServiceStoredData(VERUSID_SERVICE_ID);
  return readJobs(data, context);
};

// Management can reuse the validated journal for display relationships without
// treating its historical grants as current authorization evidence.
export {loadJobs as loadAuthorizationJobs, readJobs as readAuthorizationJobs};

export const requestFromAuthorizationJob = job => {
  const request = new GenericRequest();
  const bytes = Buffer.from(job.requestHex, 'hex');
  if (
    request.fromBuffer(bytes) !== bytes.length ||
    getAppAuthorizationOperationID(request) !== job.id
  ) {
    throw new Error(
      'The saved authorization request does not match this operation.',
    );
  }
  return request;
};

/** A job with the decrypted service document it was read from. */
export const readAuthorizationJob = async (id, options) => {
  const context = captureAuthorizationContext(options);
  assertAuthorizationContext(context);
  const serviceData = await requestServiceStoredData(VERUSID_SERVICE_ID);
  const job = readJobs(serviceData, context)[id];
  if (!job) throw new Error('App authorization was not found in this wallet.');
  if (job.network !== context.network)
    throw new Error(
      'Switch to the original network to continue this authorization.',
    );
  return {job, serviceData};
};

export const getAuthorizationJob = async (id, options) =>
  (await readAuthorizationJob(id, options)).job;

// The operation ID ignores signature encoding for replay protection. A reply
// acknowledges the exact signed bytes, so a re-signed copy cannot reuse it.
const matchSignedAuthorizationRequest = (job, requestHex) => {
  if (job.requestHex !== requestHex) {
    throw new Error('This authorization was already received with a different signature. Reopen the original signed request.');
  }
  return job;
};

export const findAuthorizationJob = async (request, options) => {
  const context = captureAuthorizationContext(options);
  const id = getAppAuthorizationOperationID(request);
  const jobs = await loadJobs(context);
  return jobs[id]?.network === context.network
    ? matchSignedAuthorizationRequest(
        jobs[id],
        request.toBuffer().toString('hex'),
      )
    : null;
};

// A sign-in wrote nothing to the chain, and its request is only answered
// again before the signed deadline. After that its record, and the request
// with any gift it left unclaimed, has no further use. One sign-in per visit
// would otherwise grow this collection without bound.
const withoutSpentSignIns = (jobs, now = Date.now()) =>
  Object.fromEntries(
    Object.entries(jobs).filter(
      ([, job]) =>
        !(job.signedIn && job.delivered && now >= job.expiryTime * 1000),
    ),
  );

// `updater` receives the saved job and every job of this wallet.
const writeJob = async (id, updater, context, create = false) => {
  let saved;
  let changed = false;
  const data = await modifyServiceStoredDataForUser(
    current => {
      assertAuthorizationContext(context);
      const jobs = readJobs(current, context);
      const previous = jobs[id];
      if (!previous && !create)
        throw new Error('App authorization was not found in this wallet.');
      const proposed = updater(previous, jobs);
      if (proposed?.then)
        throw new Error('Authorization storage updates must be synchronous.');
      if (
        previous &&
        (proposed.requestHex !== previous.requestHex ||
          proposed.revision !== previous.revision)
      ) {
        throw new Error('A saved authorization request cannot be replaced.');
      }
      // Returning the existing service document skips encryption and leaves
      // the revision unchanged, so subscribers do not reload an unchanged job.
      if (previous && JSON.stringify(proposed) === JSON.stringify(previous)) {
        saved = previous;
        return current;
      }
      changed = true;
      saved = {...proposed, revision: (previous?.revision || 0) + 1};
      return {
        ...current,
        authorizationJobs: {
          version: COLLECTION_VERSION,
          accountHash: context.sessionScope.accountHash,
          // A new request is the moment to drop sign-ins that are over.
          jobs: {...(previous ? jobs : withoutSpentSignIns(jobs)), [id]: saved},
        },
      };
    },
    VERUSID_SERVICE_ID,
    context.sessionScope.accountHash,
    context,
  );
  if (changed) publish(readJobs(data, context), context);
  return saved;
};

export const updateAuthorizationJob = (id, update, options) =>
  writeJob(
    id,
    typeof update === 'function'
      ? update
      : previous => ({...previous, ...update}),
    captureAuthorizationContext(options),
  );

export const createAuthorizationJob = async (request, options) => {
  const context = captureAuthorizationContext(options);
  assertAuthorizationContext(context);
  const {authentication, authorization} = validateAppAuthorizationRequest(
    request,
    {checkExpiry: false},
  );
  const id = getAppAuthorizationOperationID(request);
  const requestHex = request.toBuffer().toString('hex');
  return writeJob(
    id,
    previous => {
      if (previous)
        return matchSignedAuthorizationRequest(previous, requestHex);
      validateAppAuthorizationRequest(request);
      return {
        id,
        accountHash: context.sessionScope.accountHash,
        network: context.network,
        requestHex,
        systemId: request.signature.systemID.toIAddress(),
        delegateId: request.signature.identityID.toIAddress(),
        appId: request.appOrDelegatorID.toIAddress(),
        appSystemId: request.getDelegatorSystemID(),
        expiryTime: authentication.expiryTime.toNumber(),
        hasGift: authorization.gift != null,
        createdAt: Date.now(),
      };
    },
    context,
    true,
  );
};

export const publishAuthorizationJobs = async options => {
  const context = captureAuthorizationContext(options);
  return publish(await loadJobs(context), context);
};

// One poller per wallet session checks transactions that may still confirm:
// about a block apart, less often while nothing changes, and not at all once
// no job is waiting.
const POLL_DELAYS_MS = [60000, 120000, 300000];
let poller = null;

const sessionPoller = context => {
  const scope = `${sessionKey(context)}:${context.network}`;
  if (poller?.scope !== scope) {
    clearTimeout(poller?.timer);
    poller = {scope, unchanged: 0, lastPoll: 0, timer: null, running: null};
    for (const key of chainStates.keys()) {
      if (!key.startsWith(`${sessionKey(context)}:`)) chainStates.delete(key);
    }
  }
  return poller;
};

const schedulePoll = (state, {sessionScope, network}) => {
  clearTimeout(state.timer);
  // The timer outlives the screen or service call that started it.
  state.timer = setTimeout(() => {
    state.timer = null;
    refreshAuthorizationJobs({sessionScope, network}).catch(() => {});
  }, POLL_DELAYS_MS[Math.min(state.unchanged, POLL_DELAYS_MS.length - 1)]);
};

/** Start watching a transaction that was just broadcast. */
export const watchAuthorizationJobs = options => {
  const context = captureAuthorizationContext(options);
  const state = sessionPoller(context);
  state.unchanged = 0;
  if (!state.running) schedulePoll(state, context);
};

const pollWaitingJobs = async context => {
  const {accountHash} = context.sessionScope;
  const waiting = job =>
    job.network === context.network &&
    !activeOperations.has(`${accountHash}:${job.id}`) &&
    deriveAuthorizationState(job, authorizationChainState(job.id, context)) ===
      AUTHORIZATION_STATUS.WAITING;
  const failures = new Map();
  let changed = false;

  for (const job of Object.values(await loadJobs(context)).filter(waiting)) {
    try {
      const {reconcileAuthorizationJob} = require('./workflow');
      const {status} = await reconcileAuthorizationJob(job.id, context);
      changed = changed || status !== AUTHORIZATION_STATUS.WAITING;
    } catch (error) {
      // Keep the receipt on RPC failure. A session change stops the poll.
      assertAuthorizationContext(context);
      failures.set(job.id, error);
    }
  }

  const jobs = await loadJobs(context);
  publish(jobs, context);
  return {changed, failures, waiting: Object.values(jobs).some(waiting)};
};

/**
 * Publish the saved jobs and keep the poller running while any is waiting.
 * A call between scheduled polls only republishes. `now` polls at once and
 * resets the backoff, unless the last poll was under `minGapMs` ago. Resolves
 * with the failures of this poll by job ID.
 */
export const refreshAuthorizationJobs = async (
  options,
  {now = false, minGapMs = 0} = {},
) => {
  const context = captureAuthorizationContext(options);
  assertAuthorizationContext(context);
  const state = sessionPoller(context);
  if (now) state.unchanged = 0;
  if (state.running) return state.running;

  if (now ? Date.now() - state.lastPoll < minGapMs : state.timer) {
    publish(await loadJobs(context), context);
    return new Map();
  }

  clearTimeout(state.timer);
  state.timer = null;
  state.lastPoll = Date.now();
  state.running = pollWaitingJobs(context)
    .then(({changed, failures, waiting}) => {
      state.unchanged = changed || !waiting ? 0 : state.unchanged + 1;
      if (waiting && poller === state) schedulePoll(state, context);
      return failures;
    })
    .finally(() => {
      state.running = null;
    });
  return state.running;
};
