import {
  confirmableDeletionKind,
  registrationCanStillConfirm,
  registrationCommitmentFee,
  registrationDeletionCovers,
  registrationDeletionKind,
  registrationExpiryHeight,
} from '../../identityRegistration/deletion';

const commitment = {signedHex: 'signed-commitment', txid: 'commitment-txid'};
const registration = {signedHex: 'signed-registration', txid: 'registration-txid'};

describe('registration deletion classification', () => {
  it('distinguishes an unpaid draft from a saved commitment, including an archived commitment', () => {
    expect(registrationDeletionKind({status: 'commitment_prepared', commitment: {prepared: {}}})).toBe('draft');
    expect(registrationDeletionKind({status: 'commitment_confirmed', commitment})).toBe('commitment');
    expect(registrationDeletionKind({status: 'registration_prepared', commitment, registration: {prepared: {}}})).toBe('commitment');
    expect(registrationDeletionKind({status: 'commitment_prepared', commitment: {prepared: {}}, previousCommitments: [commitment]})).toBe('commitment');
    expect(registrationDeletionKind({status: 'commitment_expired', commitment})).toBe('commitment');
    expect(registrationDeletionKind({status: 'commitment_spent', commitment})).toBe('commitment');
  });

  it.each([
    'registration_signed', 'registration_broadcast', 'registration_broadcast_unknown',
    'registration_expired', 'commitment_spent',
  ])('classifies a signed registration in state %s for the signed-payment warning', status => {
    expect(registrationDeletionKind({status, commitment, registration})).toBe('registration');
  });

  it('applies the signed-payment warning to any historical signed reveal or unexplained transaction ID', () => {
    expect(registrationDeletionKind({status: 'registration_prepared', commitment,
      registration: {prepared: {}}, previousRegistrations: [registration]})).toBe('registration');
    expect(registrationDeletionKind({status: 'registration_prepared', commitment, registration: {txid: 'possibly-sent'}})).toBe('registration');
    expect(registrationDeletionKind({status: 'registration_broadcast_unknown', commitment})).toBe('registration');
    expect(registrationDeletionKind({status: 'commitment_prepared', commitment: {prepared: {}},
      previousCommitments: [commitment], previousRegistrations: [registration]})).toBe('registration');
  });

  it.each(['registered', 'complete'])('classifies a %s registration as completed whatever its saved receipts hold', status => {
    const job = {status, commitment, registration: {...registration, height: 12, blockHash: 'a'.repeat(64)}, previousRegistrations: [registration]};
    expect(registrationDeletionKind(job)).toBe('completed');
    expect(registrationDeletionKind({...job, registration: {...job.registration, height: 0}})).toBe('completed');
    expect(registrationDeletionKind({...job, registration: {...job.registration, blockHash: undefined}})).toBe('completed');
    expect(registrationDeletionKind({...job, registration: undefined, commitment: undefined})).toBe('completed');
    expect(registrationDeletionKind({...job, status: 'registration_broadcast'})).toBe('registration');
  });

  it('classifies every record, using the strongest warning when its history cannot be read', () => {
    expect(registrationDeletionKind(null)).toBeNull();
    expect(registrationDeletionKind(undefined)).toBeNull();
    expect(registrationDeletionKind({})).toBe('draft');
    expect(registrationDeletionKind({status: 'a-future-status'})).toBe('draft');
    expect(registrationDeletionKind({status: 'commitment_prepared', previousRegistrations: {signedHex: 'hidden'}})).toBe('registration');
    expect(registrationDeletionKind({status: 'commitment_prepared', previousCommitments: {signedHex: 'hidden'}})).toBe('registration');
  });

  it('uses the latest signed commitment fee when a replacement is still unsigned', () => {
    const previousCommitments = [
      {...commitment, prepared: {quote: {commitmentFee: '10000'}}},
      {...commitment, prepared: {quote: {commitmentFee: '20000'}}},
    ];
    const current = {prepared: {quote: {commitmentFee: '30000'}}};
    expect(registrationCommitmentFee({commitment: current, previousCommitments})).toBe('20000');
    expect(registrationCommitmentFee({commitment: {...commitment, ...current}, previousCommitments})).toBe('30000');
    expect(registrationCommitmentFee({commitment: current})).toBe('30000');
    expect(registrationCommitmentFee({commitment: {prepared: {quote: {commitmentFee: 'private-data'}}}})).toBeUndefined();
  });
});

describe('registration deletion confirmation', () => {
  const kinds = ['draft', 'commitment', 'registration', 'completed'];

  it.each(kinds)('accepts the %s warning for a record that still matches it', kind => {
    expect(registrationDeletionCovers(kind, kind)).toBe(true);
  });

  it.each([
    ['draft', 'commitment'], ['draft', 'registration'],
    ['commitment', 'registration'],
    ['completed', 'commitment'], ['completed', 'registration'],
    ['draft', 'completed'], ['completed', 'draft'],
  ])('requires a new confirmation when a %s warning was accepted but the record is now %s', (confirmed, current) => {
    expect(registrationDeletionCovers(confirmed, current)).toBe(false);
  });

  it.each([
    ['commitment', 'draft'], ['commitment', 'completed'],
    ['registration', 'draft'], ['registration', 'commitment'], ['registration', 'completed'],
  ])('lets a %s warning cover a record that is now only %s', (confirmed, current) => {
    expect(registrationDeletionCovers(confirmed, current)).toBe(true);
  });

  it('never treats a missing or unknown classification as confirmed', () => {
    for (const kind of [undefined, null, '', 'toString', 'constructor', 'unknown']) {
      expect(registrationDeletionCovers(kind, 'draft')).toBe(false);
      expect(registrationDeletionCovers('registration', kind)).toBe(false);
    }
  });

  it('asks for the strongest warning when a classification is missing or unknown', () => {
    for (const kind of kinds) expect(confirmableDeletionKind(kind)).toBe(kind);
    for (const kind of [undefined, null, '', 'toString', 'unknown']) {
      expect(confirmableDeletionKind(kind)).toBe('registration');
    }
    // The strongest warning covers every classification a record can have.
    for (const kind of kinds) expect(registrationDeletionCovers('registration', kind)).toBe(true);
  });
});

// Redesign (PR 266 review R7 option 2): the delete warning says whether a
// signed second payment can still confirm, and until which block.
describe('registration deletion warning facts', () => {
  it.each([
    ['registration_signed', true],
    ['registration_broadcast', true],
    ['registration_broadcast_unknown', true],
    ['registration_expired', false],
  ])('tells whether a signed registration in state %s can still confirm', (status, canConfirm) => {
    const job = {status, commitment, registration: {...registration, prepared: {snapshot: {expiryHeight: 1284536}}}};
    expect(registrationCanStillConfirm(job)).toBe(canConfirm);
    expect(registrationExpiryHeight(job)).toBe(canConfirm ? 1284536 : undefined);
  });

  it('treats archived reveals as expired and an unexplained reveal as able to confirm', () => {
    expect(registrationCanStillConfirm({status: 'registration_prepared', commitment,
      registration: {prepared: {}}, previousRegistrations: [registration]})).toBe(false);
    const unexplained = {status: 'registration_prepared', commitment, registration: {txid: 'possibly-sent'}};
    expect(registrationCanStillConfirm(unexplained)).toBe(true);
    expect(registrationExpiryHeight(unexplained)).toBeUndefined();
  });

  it.each(['registered', 'complete'])('never says a %s registration can still confirm', status => {
    expect(registrationCanStillConfirm({status, commitment, registration})).toBe(false);
  });
});
