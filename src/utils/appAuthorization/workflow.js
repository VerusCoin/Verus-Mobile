import {
  AppAuthorizationOutcome,
  AppAuthorizationRequestDetails,
  AuthorizationCredential,
  AuthorizationStorageBindingCredential,
  CompactIAddressObject,
  DataDescriptor,
  RecipientConstraint,
  deriveAppAuthorizationGrantID,
  deriveAppAuthorizationStorageManifest,
  verifyAppAuthorizationStorageManifest,
} from 'verus-typescript-primitives';
import {
  assertAppDelegatorProfileSupportedV1,
  createAppAuthorizationResponse,
  getIdentityPrimaryKeyIDs,
  loadIdentityRevision,
  validateAppAuthorizationRequest,
  validateAuthenticationRecipient,
  verifyAppDelegatorState,
} from 'verusid-ts-client';
import store from '../../store';
import {signGenericResponse} from '../api/channels/vrpc/requests/signGenericResponse';
import {assertShieldedSeedConfigured} from '../crypto/getKeyMaterial';
import {refreshLinkedIdentityWallet} from '../identityManagement/unlinkAfterUpdate';
import {assertExperimentalGenericRequestAllowed} from '../deeplink/experimentalDeeplinks';
import {
  assertAppEncryptionSystem,
  assertAppEncryptionUser,
} from './channelScope';
import {encryptGenericResponseDetails} from '../deeplink/genericResponse/encryptGenericResponseDetails';
import {
  deliverGenericResponse,
  getGenericResponseUri,
} from '../deeplink/genericResponse/deliverGenericResponse';
import {
  loadAuthorizationCredentials,
  encryptAuthorizationCredentials,
  encryptProjectedAuthorizationCredentials,
  assertAuthorizationCredentialsComplete,
  assertAuthorizationCredentialsCurrent,
} from './credentials';
import {
  assertAuthorizationStorageControl,
  assertIndependentIdentityControl,
  withAuthorizationReadScope,
  authorizationSource,
  authorizationRelatedSource,
} from './controls';
import {sameRevision} from './identityState';
import {
  AUTHORIZATION_STATUS as STATUS,
  assertAuthorizationContext,
  authorizationChainState,
  captureAuthorizationContext,
  deriveAuthorizationState,
  getAuthorizationJob,
  grantReceipt,
  publishAuthorizationJobs,
  readAuthorizationJob,
  requestFromAuthorizationJob,
  summarizeAuthorizationJob,
  updateAuthorizationJob,
  withAuthorizationJob,
} from './jobs';
import {
  assertAvailableAppStorage,
  pendingStorageForOtherApps,
  storageBindingKey,
} from './storageExclusivity';
import {
  collectAuthorizationSigningKeys,
  getAuthorizationTransactionStatus,
  submitAuthorizationUpdate,
} from './transactions';

const stateOf = (job, context) =>
  deriveAuthorizationState(job, authorizationChainState(job.id, context));

const summarize = (job, context) =>
  summarizeAuthorizationJob(job, authorizationChainState(job.id, context));

// Cancelling is a local decision. The wallet never signs or sends anything to
// the app for a cancelled request.
const assertNotCancelled = job => {
  if (job.cancelled) {
    throw new Error(
      'This request was cancelled in this wallet. Nothing is sent to the app for a cancelled request; manage any existing app access in Connected apps.',
    );
  }
};

// What a submission changes on the open review, from the saved job alone.
const savedReview = (job, context) => ({
  ...summarize(job, context),
  selectedIdentity: job.selectedIdentity,
  // A broadcast transaction carries the saved selection. Before that it is
  // only the choice the user last reviewed, and stays editable.
  selectionsLocked:
    !!job.receipts?.length || job.cancelled === true || job.delivered === true,
  storageBindings: (job.storageBindings || []).map(binding => ({
    storageIdentity: binding.storageID,
    storageSystemID: binding.storageSystemID ?? job.systemId,
    revocationIdentity: binding.revocationID,
    recoveryIdentity: binding.recoveryID,
  })),
});

// Build the cancellation screen from saved data so the user can stop offline.
const localAuthorizationReview = (job, context, delegate) => {
  let hasResponseDestination = false;
  try {
    hasResponseDestination = !!getGenericResponseUri(
      requestFromAuthorizationJob(job).responseURIs,
    );
  } catch (_) {
    // An unreadable request must never prevent stopping the job locally.
  }

  return {
    ...savedReview(job, context),
    hasResponseDestination,
    appName: job.appId,
    delegateName: delegate?.fullyqualifiedname || job.delegateId,
    delegateAuthorities: delegate?.identity.primaryaddresses || [],
    delegateThreshold: delegate?.identity.minimumsignatures,
    delegateRevision: delegate && {
      txid: delegate.txid,
      vout: delegate.vout,
      blockheight: delegate.blockheight,
    },
    offers: [],
    requiresSharedStorage: false,
  };
};

// Admission costs about a dozen chain reads. One result serves the review and
// the approval that follows it for a minute.
const ADMISSION_MAX_AGE_MS = 60000;
const admissions = new Map();

const checkAdmission = async (job, context) => {
  assertAuthorizationContext(context);
  const request = requestFromAuthorizationJob(job);
  assertExperimentalGenericRequestAllowed(request, store.getState());
  validateAppAuthorizationRequest(request);
  assertAppEncryptionSystem(request);

  // The signed deadline can pass while identity reads are in flight.
  context.authorizationChecks?.add(() =>
    validateAppAuthorizationRequest(request),
  );

  const {accountHash, sessionEpoch} = context.sessionScope;
  const key = `${accountHash}:${sessionEpoch}:${job.network}:${job.id}`;
  const at = Date.now();
  const saved = admissions.get(key);
  if (
    saved?.requestHex === job.requestHex &&
    at - saved.at < ADMISSION_MAX_AGE_MS
  ) {
    return {request, delegate: saved.delegate, delegator: saved.delegator};
  }

  const source = authorizationSource(job.systemId, context);
  const appSource = authorizationRelatedSource(
    job.appSystemId,
    source,
    context,
  );

  // The SDK verifies the request signatures against the delegate at signing
  // height and its current revision. This scope shares that current revision,
  // which is the one the user reviews and the grant records.
  const [valid, delegate, delegator] = await Promise.all([
    source.client.verifyGenericRequest(
      request,
      undefined,
      job.systemId,
      undefined,
      false,
      systemID => authorizationRelatedSource(systemID, source, context).client,
    ),
    loadIdentityRevision(source, {
      systemID: job.systemId,
      identityID: job.delegateId,
    }),
    assertAppDelegatorProfileSupportedV1(appSource, {
      systemID: job.appSystemId,
      identityID: job.appId,
    }),
  ]);
  if (!valid) throw new Error('The authorization request is no longer valid.');
  if (delegate.blockheight < 1) {
    throw new Error('Wait for the delegate identity to confirm.');
  }

  for (const [saved, entry] of admissions) {
    if (at - entry.at >= ADMISSION_MAX_AGE_MS) admissions.delete(saved);
  }
  admissions.set(key, {at, requestHex: job.requestHex, delegate, delegator});
  return {request, delegate, delegator};
};

const primaryKeysOf = ({identity}) => [
  ...getIdentityPrimaryKeyIDs(
    identity.primaryaddresses,
    identity.minimumsignatures,
  ),
];

const normalizedBindings = (bindings, delegateSystemID) =>
  (bindings || []).map(binding => ({
    storageID: binding.storageIdentity,
    storageSystemID: binding.storageSystemID ?? delegateSystemID,
    revocationID: binding.revocationIdentity,
    recoveryID: binding.recoveryIdentity,
  }));

const managementRecords = job =>
  (job.storageBindings || []).map(
    (binding, relationshipIndex) =>
      new AuthorizationStorageBindingCredential({
        version: AuthorizationStorageBindingCredential.VERSION_CURRENT,
        grantID: job.grantID,
        relationshipIndex,
        storageSystemID:
          binding.storageSystemID === job.systemId
            ? undefined
            : binding.storageSystemID,
        storageID: binding.storageID,
      }),
  );

const authorizationGrant = (job, records, rootSystemID, delegate, delegator) =>
  new AuthorizationCredential({
    version: AuthorizationCredential.VERSION_CURRENT,
    flags: records.length
      ? AuthorizationCredential.FLAG_CONTAINS_STORAGE_BINDINGS
      : AuthorizationCredential.FLAGS_NONE,
    grantID: job.grantID,
    delegateSystemID: job.systemId === rootSystemID ? undefined : job.systemId,
    delegatorSystemID:
      job.appSystemId === job.systemId ? undefined : job.appSystemId,
    delegateRevision: {txid: delegate.txid, vout: delegate.vout},
    delegatorRevision: {txid: delegator.txid, vout: delegator.vout},
    ...(records.length
      ? {
          storageManifestHash: deriveAppAuthorizationStorageManifest(
            records,
            job.systemId,
          ),
        }
      : {}),
  });

// A request may gift assets to an existing identity. The wallet checks the full
// authority graph when the selected response identity is itself a gift.
const responseIdentityControlContext = (job, context) => ({
  ...context,
  requireAuthorityControl:
    job.giftDiscovery?.systems.some(
      system =>
        system.systemId === job.selectedIdentity.systemID &&
        system.identities.some(
          identity =>
            identity.identityAddress === job.selectedIdentity.identityID,
        ),
    ) === true,
});

// Navigation receives the display fields. The signed request stays in the job.
export const loadAuthorizationReview = (jobId, options) =>
  withAuthorizationReadScope(
    {...captureAuthorizationContext(options), displayOnly: true},
    async context => {
      const job = await getAuthorizationJob(jobId, context);
      if (job.cancelled) return localAuthorizationReview(job, context);

      const request = requestFromAuthorizationJob(job);
      const {authentication, authorization, appEncryption} =
        validateAppAuthorizationRequest(request, {
          checkExpiry: false,
        });

      // Only a request that can still be approved needs admission. The review
      // displays this delegate revision so approval can detect a later change.
      let delegate;
      let app;
      if (stateOf(job, context) === STATUS.REVIEW) {
        ({delegate, delegator: app} = await checkAdmission(job, context));
      } else {
        const source = authorizationSource(job.systemId, context);
        [delegate, app] = await Promise.all([
          loadIdentityRevision(source, {
            systemID: job.systemId,
            identityID: job.delegateId,
          }),
          loadIdentityRevision(
            authorizationRelatedSource(job.appSystemId, source, context),
            {systemID: job.appSystemId, identityID: job.appId},
          ),
        ]);
      }

      const requestedUsers = [
        ...new Set(
          (authentication.recipientConstraints || [])
            .filter(
              constraint => constraint.type === RecipientConstraint.REQUIRED_ID,
            )
            .map(constraint => constraint.identity.toIAddress()),
        ),
      ];

      return {
        ...localAuthorizationReview(job, context, delegate),
        requestedUserID: requestedUsers.length === 1 ? requestedUsers[0] : null,
        appEncryption: appEncryption && {
          returnESK: appEncryption.returnESK(),
          hasDerivationID: appEncryption.hasDerivationID(),
        },
        appName: app.fullyqualifiedname || job.appId,
        offers: (authorization.offeredIdentities || []).map(offer => ({
          role: offer.role,
          identityID: offer.identity.toIAddress(),
          systemID: offer.systemID?.toIAddress() ?? job.systemId,
        })),
        requiresSharedStorage: !authorization.flags
          .and(AppAuthorizationRequestDetails.FLAG_REQUIRES_SHARED_STORAGE)
          .isZero(),
      };
    },
  );

/**
 * Plan the selection against the chain, save it, then fee-review, sign and
 * broadcast its next transaction. Storage on a different chain is updated and
 * must confirm first, one transaction per approval. A selection that already
 * has a transaction on chain is planned again from the saved job: storage that
 * confirmed needs no further update, so the grant comes next.
 */
const submitAuthorizationPlan = async (job, selection, context) => {
  const {prepareAuthorizationPlan} = require('./plan');
  const locked = !!job.receipts?.length;
  const selectedIdentity = locked
    ? job.selectedIdentity
    : selection.selectedIdentity;
  const storageBindings = locked
    ? job.storageBindings || []
    : normalizedBindings(selection.storageBindings, job.systemId);
  let signingKeys;

  try {
    // One read scope shares identity reads between admission, planning,
    // credential encryption and key collection, and verifies them together.
    const prepared = await withAuthorizationReadScope(context, async scoped => {
      // Bind this approval to the delegate revision displayed during review.
      const {request, delegate, delegator} = await checkAdmission(job, scoped);
      if (!sameRevision(selection.delegateRevision, delegate)) {
        throw Object.assign(
          new Error(
            'The delegate changed after review. Review its current authority before approving.',
          ),
          {code: 'AUTHORIZATION_DELEGATE_CHANGED'},
        );
      }
      if (!selectedIdentity?.identityID || !selectedIdentity.systemID) {
        throw new Error('Select an independently controlled user identity.');
      }

      const {authorization} = validateAppAuthorizationRequest(request);
      if (
        !authorization.flags
          .and(AppAuthorizationRequestDetails.FLAG_REQUIRES_SHARED_STORAGE)
          .isZero() &&
        !storageBindings.length
      ) {
        throw new Error(
          'This app requires at least one shared storage identity.',
        );
      }

      const plan = await prepareAuthorizationPlan(
        job,
        {
          selectedIdentity,
          storageBindings,
          reviewedRecoveryID: selection.reviewedRecoveryID,
          serviceData: selection.serviceData,
        },
        delegate,
        scoped,
      );
      validateAuthenticationRecipient(request.details[0].data, {
        ...selectedIdentity,
        parentID: plan.projectedUser.parent,
      });

      // The grant needs the profile's own Z seed. Require it before any fee
      // is paid, and check a gifted user against its reviewed on-chain origin.
      const source = authorizationSource(job.systemId, scoped);
      assertShieldedSeedConfigured(
        store.getState().authentication.activeAccount,
        source.coin.id,
      );
      await assertAppEncryptionUser(
        request,
        selectedIdentity,
        scoped,
        plan.updates.find(
          update => update.identityID === selectedIdentity.identityID,
        )?.reviewedRevision,
      );

      const approved = {
        selectedIdentity,
        storageBindings,
        grantID: deriveAppAuthorizationGrantID(
          selectedIdentity,
          {systemID: job.systemId, identityID: job.delegateId},
          job.appId,
          request.getRawDataSha256().toString('hex'),
          job.appSystemId,
        ),
      };
      const {reviewedIdentities} = plan;

      const [foreign] = plan.foreignStorageUpdates;
      if (foreign) {
        return {
          approved,
          update: {
            ...foreign,
            identityID: foreign.updates[0].identityID,
            reviewedIdentities,
          },
        };
      }

      const projected = {...job, ...approved};
      const records = managementRecords(projected);
      const grant = authorizationGrant(
        projected,
        records,
        source.rootSystemID,
        delegate,
        delegator,
      );

      // A gifted user receives credentials under its new wallet authority.
      const contentmultimap = plan.giftIdentityIDs.includes(
        selectedIdentity.identityID,
      )
        ? await encryptProjectedAuthorizationCredentials(
            selectedIdentity,
            [grant, ...records],
            plan.projectedUser,
            scoped,
          )
        : await encryptAuthorizationCredentials(
            selectedIdentity,
            [grant, ...records],
            scoped,
          );

      // A gift is paid from the donor's outpoints, the reviewed funding
      // source. The plan itself never holds the donor key.
      const gifted = plan.fundingUtxos != null;
      const donorKey =
        gifted &&
        job.giftDiscovery.systems.find(
          system => system.systemId === job.systemId,
        ).claimWif;
      if (gifted && !donorKey) {
        throw new Error('The reviewed gift funding key is missing.');
      }

      // The grant and every update on the signing chain share one transaction.
      const update = {
        ...selectedIdentity,
        sweepFunding: gifted,
        donorKeys: gifted ? [donorKey] : [],
        updates: plan.updates.map(item =>
          item.identityID === selectedIdentity.identityID
            ? {...item, contentmultimap}
            : item,
        ),
        signingIdentities: plan.signingIdentities,
        signingKeyIDs: plan.signingKeyIDs,
        fundingUtxos: plan.fundingUtxos,
        giftFunding: plan.giftFunding,
        reviewedIdentities,
      };

      // Open its keys while the identity reads are shared.
      signingKeys = await collectAuthorizationSigningKeys(update, scoped);
      return {approved, update};
    });

    // Two reviews can finish their chain reads together. This serialized
    // write reserves the selected storage before either of them broadcasts.
    const saved = await updateAuthorizationJob(
      job.id,
      (current, jobs) => {
        if (storageBindings.length) {
          assertAvailableAppStorage(
            storageBindings,
            job.systemId,
            pendingStorageForOtherApps(
              jobs,
              job,
              context.network,
              other => authorizationChainState(other.id, context).grant,
            ),
          );
        }
        return {...current, ...prepared.approved};
      },
      context,
    );

    const submitted = await submitAuthorizationUpdate(
      saved,
      {...prepared.update, signingKeys},
      context,
    );
    return savedReview(submitted.job, context);
  } finally {
    if (signingKeys) signingKeys.length = 0;
  }
};

export const approveAuthorization = async (jobId, selection, options) =>
  withAuthorizationJob(
    jobId,
    captureAuthorizationContext(options),
    async context => {
      // One decryption serves the job and the plan's storage registry check.
      let {job, serviceData} = await readAuthorizationJob(jobId, context);
      assertNotCancelled(job);

      if (job.delivered || job.receipts?.length) {
        // Only the chain can move a broadcast transaction on.
        const summary = await reconcileJob(job, context);
        if (summary.status !== STATUS.REVIEW) return summary;
        ({job, serviceData} = await readAuthorizationJob(jobId, context));
      }

      return submitAuthorizationPlan(job, {...selection, serviceData}, context);
    },
  );

/**
 * Find the grant in the user's credentials by its ID and verify it against
 * the saved selection. The approved delegate and app revisions and the storage
 * manifest are the ones the confirmed grant recorded on chain.
 */
const checkConfirmedGrant = async (job, context) => {
  const user = await assertIndependentIdentityControl(
    job.selectedIdentity,
    responseIdentityControlContext(job, context),
  );
  validateAuthenticationRecipient(
    requestFromAuthorizationJob(job).details[0].data,
    {...job.selectedIdentity, parentID: user.identity.parent},
  );

  const source = authorizationSource(job.systemId, context);
  const view = await loadAuthorizationCredentials(
    job.selectedIdentity,
    context,
  );
  // A record this wallet cannot read could change what the grant approves.
  assertAuthorizationCredentialsComplete(view);

  const grants = view.grants.filter(
    entry => entry.record.data.grantID === job.grantID,
  );
  if (!grants.length) {
    throw new Error(
      'The confirmed authorization is absent from the effective credential view.',
    );
  }

  const [grant] = grants;
  if (
    grant.identities?.appID !== job.appId ||
    grant.identities.delegateID !== job.delegateId
  ) {
    throw new Error(
      'The approved identity revisions could not be verified. Refresh the authorization before notifying the app.',
    );
  }

  const delegator = await assertAppDelegatorProfileSupportedV1(
    authorizationRelatedSource(job.appSystemId, source, context),
    {systemID: job.appSystemId, identityID: job.appId},
  );
  if (!verifyAppDelegatorState(grant.identities.delegator, delegator)) {
    throw new Error(
      'The app signing authority changed. Request a new authorization.',
    );
  }

  // Every copy of this grant must match, and its manifest must name exactly
  // the storage the user selected.
  const management = view.storageBindings
    .filter(entry => entry.record.data.grantID === job.grantID)
    .map(entry => entry.record);
  const selected = (job.storageBindings || []).map(binding =>
    storageBindingKey(binding, job.systemId),
  );
  if (
    grants.some(
      entry =>
        JSON.stringify(entry.record.toPayload()) !==
        JSON.stringify(grant.record.toPayload()),
    ) ||
    !verifyAppAuthorizationStorageManifest(
      grant.record,
      management,
      source.rootSystemID,
    ) ||
    management.length !== selected.length ||
    management.some(
      record =>
        !selected.includes(
          `${record.getSystemID(job.systemId)}:${record.data.storageID}`,
        ),
    )
  ) {
    throw new Error(
      'The confirmed authorization or storage records differ from the approved arrangement.',
    );
  }

  const appKeyIDs = primaryKeysOf(grant.identities.delegate);
  await Promise.all(
    management.map(record =>
      assertAuthorizationStorageControl(
        record,
        appKeyIDs,
        context,
        job.systemId,
      ),
    ),
  );

  await assertAuthorizationCredentialsCurrent(view, context);
  return {user, appKeyIDs};
};

export const reconcileAuthorizationJob = async (jobId, options) => {
  const context = captureAuthorizationContext(options);
  return reconcileJob(await getAuthorizationJob(jobId, context), context);
};

/**
 * Bring what this session knows of a job's transactions up to date. One the
 * node does not know is waited for until the chain passes its expiry height.
 * Its receipt is then dropped, which returns the job to review. A confirmed
 * grant is verified once per session, and the identities and storage it gave
 * the wallet are recorded. Recording them again changes nothing.
 */
const reconcileJob = async (job, context) => {
  const chain = authorizationChainState(job.id, context);
  if (job.cancelled || chain.grant || !job.receipts?.length) {
    return summarize(job, context);
  }

  const before = stateOf(job, context);
  const source = authorizationSource(job.systemId, context);
  const {
    recordAuthorizationStorageIdentities,
    reconcileAuthorizationGift,
  } = require('./plan');

  for (const receipt of job.receipts) {
    const foreign = receipt.systemId !== job.systemId;
    if (foreign && chain.receipts[receipt.txid] === 'confirmed') continue;

    const status = await getAuthorizationTransactionStatus(receipt, context, {
      checkExpiry: !job.delivered,
    });
    if (status === 'expired') {
      job = await updateAuthorizationJob(
        job.id,
        current => ({
          ...current,
          receipts: (current.receipts || []).filter(
            item => item.txid !== receipt.txid,
          ),
        }),
        context,
      );
    } else if (status === 'confirmed' && foreign) {
      // Storage on another chain is manageable as soon as its update
      // confirms, before any grant names it.
      const delegate = await loadIdentityRevision(source, {
        systemID: job.systemId,
        identityID: job.delegateId,
      });
      await recordAuthorizationStorageIdentities(job, context, {
        systemID: receipt.systemId,
        appKeyIDs: primaryKeysOf(delegate),
      });
    }
    chain.receipts[receipt.txid] = status;
  }

  const grant = grantReceipt(job);
  if (grant && chain.receipts[grant.txid] === 'confirmed') {
    const {user, appKeyIDs} = await withAuthorizationReadScope(
      context,
      scoped => checkConfirmedGrant(job, scoped),
    );
    const gift = await reconcileAuthorizationGift(job, context, appKeyIDs);
    const {identityID} = job.selectedIdentity;
    await recordAuthorizationStorageIdentities(job, context, {
      confirmedIdentities: gift.confirmed,
      linkedIdentities: [
        ...gift.linked.filter(
          linked => linked.identity.identityaddress !== identityID,
        ),
        {...user, identity: {...user.identity, identityaddress: identityID}},
      ],
    });
    await refreshLinkedIdentityWallet(source.coin.id, context);
    assertAuthorizationContext(context);
    chain.grant = true;
  }

  // A confirmation changes no saved field, so it is published from here.
  if (stateOf(job, context) !== before) await publishAuthorizationJobs(context);
  return summarize(job, context);
};

/**
 * Sign a response reporting the confirmed approval and hand it to the app.
 * Nothing of the response is saved: a retry derives and signs it again.
 */
export const deliverAuthorizationResponse = async (
  jobId,
  options,
  onManualExport,
) =>
  withAuthorizationJob(
    jobId,
    captureAuthorizationContext(options),
    async context => {
      const job = await getAuthorizationJob(jobId, context);
      assertNotCancelled(job);
      const request = requestFromAuthorizationJob(job);
      assertAppEncryptionSystem(request, job.selectedIdentity);

      await reconcileJob(job, context);
      if (!authorizationChainState(jobId, context).grant) {
        throw new Error('Wait for the authorization transaction to confirm.');
      }

      const source = authorizationSource(job.systemId, context);
      const user = await loadIdentityRevision(source, job.selectedIdentity);
      // A grant submitted on time may confirm after the request expires.
      const {appEncryption} = validateAppAuthorizationRequest(request, {
        checkExpiry: false,
      });

      let appEncryptionResponse;
      if (appEncryption) {
        await assertAppEncryptionUser(
          request,
          job.selectedIdentity,
          context,
          user,
        );
        const {
          deriveEncryptedAppEncryptionResponse,
          buildEncryptedAppEncryptionResponseDetail,
        } = require('../deeplink/handlers/appEncryptionRequestHandler');
        const result = await deriveEncryptedAppEncryptionResponse({
          encryptionRequest: appEncryption,
          responseSignerID: job.selectedIdentity.identityID,
          coinObj: source.coin,
          appScopeID: job.appId,
          context,
        });
        appEncryptionResponse = buildEncryptedAppEncryptionResponseDetail(
          appEncryption,
          DataDescriptor.fromJson(result.encryptedDescriptorJson),
        );
      }

      let response = createAppAuthorizationResponse(request, {
        user: {...job.selectedIdentity, parentID: user.identity.parent},
        outcome: AppAuthorizationOutcome.SUCCESS,
        ...(appEncryptionResponse ? {appEncryptionResponse} : {}),
        ...(job.storageBindings?.length
          ? {
              storageIDs: job.storageBindings.map(binding => ({
                storageID: CompactIAddressObject.fromAddress(binding.storageID),
                systemID:
                  binding.storageSystemID &&
                  binding.storageSystemID !== job.systemId
                    ? CompactIAddressObject.fromAddress(binding.storageSystemID)
                    : undefined,
              })),
            }
          : {}),
      });
      response = await encryptGenericResponseDetails({request, response});

      // The shared signer proves control of the user identity again after
      // unlocking, and signs with every key of its threshold.
      response = await signGenericResponse(source.coin, response, {
        ...responseIdentityControlContext(job, context),
        request,
        grantConfirmed: true,
      });
      assertAuthorizationContext(context);

      if (onManualExport && !getGenericResponseUri(request.responseURIs)) {
        onManualExport(response);
      } else {
        await deliverGenericResponse(request, response);
      }

      // Record delivery after the callback returns. A suspended wallet can
      // retry. The gift's donor key has no further use.
      return summarize(
        await updateAuthorizationJob(
          jobId,
          // eslint-disable-next-line no-unused-vars
          ({giftDiscovery, ...current}) => ({...current, delivered: true}),
          context,
        ),
        context,
      );
    },
  );

/**
 * Stop a request locally: one write, with no chain read, signature or message
 * to the app. A transaction handed to the network cannot be recalled, so a
 * request stops only while none is outstanding. Closing a confirmed request
 * drops the reply only: the approval is removed in Connected apps instead.
 */
export const cancelAuthorization = async (jobId, options) =>
  withAuthorizationJob(
    jobId,
    captureAuthorizationContext(options),
    async context =>
      localAuthorizationReview(
        await updateAuthorizationJob(
          jobId,
          job => {
            if (job.cancelled || job.delivered) return job;
            const state = stateOf(job, context);
            if (state === STATUS.WAITING) {
              throw new Error(
                'This approval was already submitted. After it confirms, you can revoke it in Connected apps.',
              );
            }
            return {...job, cancelled: true};
          },
          context,
        ),
        context,
      ),
  );
