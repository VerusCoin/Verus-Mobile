import {
  APP_ENCRYPTION_REQUEST_VDXF_KEY,
  toIAddress,
} from 'verus-typescript-primitives';
import {loadIdentityRevision} from 'verusid-ts-client';

import {authorizationSource} from './controls';

/**
 * Return whether the request includes a channel. Channel derivation omits the
 * system ID, so the app and the selected user must share the signer's system.
 */
export const assertAppEncryptionSystem = (request, user) => {
  const hasChannel = request.details.some(
    detail =>
      detail.getIAddressKey?.() === APP_ENCRYPTION_REQUEST_VDXF_KEY.vdxfid,
  );

  if (!hasChannel) {
    return false;
  }

  const systemID = request.signature.systemID.toIAddress();

  if (
    (request.hasAppOrDelegatorID() &&
      request.getDelegatorSystemID() !== systemID) ||
    (user?.systemID && user.systemID !== systemID)
  ) {
    throw new Error(
      'App encryption requires the app and both signers to be on the same system.',
    );
  }

  return true;
};

/**
 * An imported identity retains its issuing system ID. Checking its name under
 * the requested network root also distinguishes mainnet and testnet identities
 * when both profiles use the same Sapling key.
 */
export const assertAppEncryptionUser = async (
  request,
  user,
  context,
  revision,
) => {
  if (!assertAppEncryptionSystem(request, user)) {
    return;
  }

  if (!user?.identityID || !user.systemID) {
    throw new Error(
      'The encryption response is missing its selected user identity.',
    );
  }

  // Reuse the review's revision. A saved response needs an on-chain lookup.
  const current =
    revision ||
    (await loadIdentityRevision(
      authorizationSource(user.systemID, context),
      user,
    ));
  context?.assertActive?.();

  const name = current.fullyqualifiedname;
  const root = request.isTestnet() ? 'VRSCTEST' : 'VRSC';

  // A trailing dot makes the SDK treat the name as absolute and skip this root.
  if (
    current.identity.systemid !== user.systemID ||
    !name ||
    /\.@?$/.test(name) ||
    toIAddress(name, root) !== user.identityID
  ) {
    throw new Error(
      "App encryption requires a user identity native to the request signer's system and network.",
    );
  }
};
