// Derived by `deriveAuthorizationState` from the saved job and the chain.
// Nothing but `cancelled` and `delivered` is stored.
export const AUTHORIZATION_STATUS = Object.freeze({
  REVIEW: 'review',
  WAITING: 'waiting',
  CONFIRMED: 'confirmed',
  DELIVERED: 'delivered',
  CANCELLED: 'cancelled',
  EXPIRED: 'expired',
});

export const STORAGE_ACCESS_STATE = Object.freeze({
  SHARED: 'shared',
  WALLET_ONLY: 'wallet-only',
  NEEDS_RECOVERY: 'needs-recovery',
  UNAVAILABLE: 'unavailable',
});

// V2 identity signatures contain a seven-byte header followed by each compact
// signature's one-byte length and 65-byte payload. The upstream allocator omits
// the extra length prefixes when several keys sign the same response.
export const IDENTITY_SIGNATURE_VERSION = 2;
export const IDENTITY_SIGNATURE_HEADER_BYTES = 7;
export const IDENTITY_COMPACT_SIGNATURE_BYTES = 66;
