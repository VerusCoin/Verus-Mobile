import {
  authorizationRelatedSource,
  authorizationSource,
} from '../../../../appAuthorization/controls';
import VrpcProvider from '../../../../vrpc/vrpcInterface';

/**
 * Verifies a generic request object using the VrpcProvider context
 * @param {*} coinObj
 * @param {import('verus-typescript-primitives').GenericRequest} req
 * @returns {Promise<boolean>}
 */
export const verifyGenericRequest = (coinObj, req, getIdentityResult, acceptUnsigned) => {
  return VrpcProvider.getVerusIdInterface(coinObj.system_id).verifyGenericRequest(
    req,
    getIdentityResult,
    undefined,
    undefined,
    acceptUnsigned,
    systemID =>
      authorizationRelatedSource(systemID, authorizationSource(coinObj.system_id)).client,
  );
};
