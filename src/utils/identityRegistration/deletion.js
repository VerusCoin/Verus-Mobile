const hasSignedReceipt = receipt => !!(receipt?.signedHex || receipt?.txid);
const registrationDeliveryStates = new Set([
  'registration_signed', 'registration_broadcast', 'registration_broadcast_unknown',
]);

// Expired replacements can have an unsigned current transaction. The warning
// must describe the signed commitment being abandoned, not its new estimate.
export const registrationCommitmentFee = job => {
  const history = Array.isArray(job?.previousCommitments) ? job.previousCommitments : [];
  const receipt = hasSignedReceipt(job?.commitment) ? job.commitment :
    [...history].reverse().find(hasSignedReceipt) || job?.commitment;
  const amount = receipt?.prepared?.quote?.commitmentFee;
  return typeof amount === 'string' && /^\d+$/.test(amount) ? amount : undefined;
};

// True while the current signed second payment can still confirm on chain.
// An expired reveal cannot confirm: the engine replaces it only after its
// expiry height. Archived reveals in previousRegistrations all expired.
export const registrationCanStillConfirm = job => {
  if (!job || ['registered', 'complete', 'registration_expired'].includes(job.status)) return false;
  return registrationDeliveryStates.has(job.status) || hasSignedReceipt(job.registration);
};

// The last block in which the current signed second payment can confirm.
export const registrationExpiryHeight = job => {
  const height = job?.registration?.prepared?.snapshot?.expiryHeight;
  return registrationCanStillConfirm(job) && Number.isSafeInteger(height) && height > 0 ? height : undefined;
};

// What deleting a record gives up, from least to most. A finished registration
// and an unpaid draft lose nothing of value.
const deletionLoss = {draft: 0, completed: 0, commitment: 1, registration: 2};
const knownKind = kind => Object.prototype.hasOwnProperty.call(deletionLoss, kind);

// Every saved registration can be deleted, whatever its stage. This only names
// the warning its owner must accept first, and never whether deletion is
// allowed. It describes the saved receipt, not current chain evidence.
// Public reviews and summaries expose only the returned classification.
//   draft         nothing was signed
//   commitment    a name commitment was signed, so its fee is at stake
//   registration  a registration payment was signed and may still confirm
//   completed     the identity was registered
export const registrationDeletionKind = job => {
  if (!job) return null;
  if (['registered', 'complete'].includes(job.status)) return 'completed';

  const receipts = history => Array.isArray(history) ? history : [];
  // A history that cannot be read is assumed to hold a signed payment.
  const unreadable = [job.previousCommitments, job.previousRegistrations]
    .some(history => history != null && !Array.isArray(history));

  if (unreadable || registrationDeliveryStates.has(job.status) ||
    [job.registration, ...receipts(job.previousRegistrations)].some(hasSignedReceipt)) return 'registration';

  return [job.commitment, ...receipts(job.previousCommitments)].some(hasSignedReceipt)
    ? 'commitment' : 'draft';
};

// The warning to show for a classification that is missing or not recognized:
// the one for the largest loss.
export const confirmableDeletionKind = kind => knownKind(kind) ? kind : 'registration';

// A confirmation covers the record as it is now when the accepted warning is
// the current one, or was for a larger loss than is now at stake.
export const registrationDeletionCovers = (confirmedKind, currentKind) =>
  knownKind(confirmedKind) && knownKind(currentKind) &&
  (confirmedKind === currentKind || deletionLoss[currentKind] < deletionLoss[confirmedKind]);
