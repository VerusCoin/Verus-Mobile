import {
  assertIdentityUpdateRequestSupported,
  createGenericRequestRejectionError,
  GENERIC_REQUEST_REJECTION_CODES,
} from '../genericRequestRejection';
import { IdentityUpdateRequestOrdinalVDXFObject, GenericRequest, GenericResponse, IDENTITY_CREDENTIAL } from "verus-typescript-primitives";
import VrpcProvider from '../../vrpc/vrpcInterface';
import { getFriendlyNameMap, getIdentity } from "../../api/channels/verusid/callCreators";
import { getIdentityContent } from "../../api/channels/verusid/requests/getIdentityContent";
import { getInfo } from "../../api/channels/vrpc/callCreators";
import { CoinDirectory } from "../../CoinData/CoinDirectory";
import { createUpdateIdentityTx, getUpdatableIdentity } from "../../api/channels/verusid/requests/updateIdentity";
import {getGenericResponseSigner} from "../genericResponse/ensureGenericResponseSigner";
import {reviewIdentityUpdateNamespaces} from "./identityUpdateNamespaces";
import {createLocalIdentityUploadCrypto} from '../../identityUpdate/localUploadCrypto';
import {identityToDisplayJson} from '../../identityUpdate/identityDisplay';
import {cloneIdentityUpdateRequest} from '../../identityUpdate/cloneRequest';
import {assertIdentityUpdateRequestConstraints} from '../validator/identityUpdateRequestValidator';
import {dropEmptyIdentityContent, validatePartialIdentityDefinition} from 'verusid-ts-client/lib/identity/identityValidation';
import {validateLocalIdentityUploadRequest} from 'verusid-ts-client/lib/identity/localUpdateData';
import {validAddress} from 'verusid-ts-client/lib/identity/fundingPrimitives';
import {IdentityID} from 'verus-typescript-primitives';
import BN from 'bn.js';

const identityUpdateRefusal = message => createGenericRequestRejectionError(
  GENERIC_REQUEST_REJECTION_CODES.IDENTITY_UPDATE_REFUSED, message,
);

// Same envelope checks, in the same order, as the SDK's
// prepareIdentityUpdateTransaction preflight. They fail the same way on every
// try, so the screen shows the reason and no retry.
const validateRequestEnvelope = details => {
  if (!BN.isBN(details.flags) || details.flags.isNeg() || details.flags.gtn(31)) {
    throw new Error('Unsupported identity update request flags.');
  }
  if (details.expires() || details.expiryHeight !== undefined) {
    if (!BN.isBN(details.expiryHeight) ||
        details.expiryHeight.isNeg() ||
        details.expiryHeight.bitLength() > 32) {
      throw new Error('Invalid identity update request expiry height.');
    }
  }
  if (details.containsSystem() || details.systemID !== undefined) {
    if (!(details.systemID instanceof IdentityID)) {
      throw new Error('Invalid identity update request system.');
    }
    validAddress(details.systemID.toAddress(), true);
  }
  if ((details.containsTxid() || details.txid !== undefined) &&
      (!Buffer.isBuffer(details.txid) || details.txid.length !== 32)) {
    throw new Error('Invalid identity update request txid.');
  }
};
import {getSignedRequestDisplayProps} from './requestDisplayUtils';

/**
 * @param {GenericRequest} request
 * @param {GenericResponse} response
 * @param {number} detailIndex
 * @returns {{
 *  displayProps: {
 *    detailsBufferString: string;
 *    sigtime?: number;
 *    signerFqn?: string;
 *    signerSystemID?: string;
 *    signerSystemName?: string;
 *    signerIdentityID?: string;
 *    coinObj: any;
 *    chainInfo: any;
 *    subjectIdentity: any;
 *    subjectIdentityContent: any;
 *    identityUpdates: any;
 *    friendlyNames: any;
 *    cmmDataKeys: any;
 *    subjectIdTxHex: string;
 *    identityPreviewPrepared: boolean;
 *  }
 *  response: GenericResponse;
 *  handledIndices: Array<number>;
 * }}
 */
export const handleIdentityUpdateRequestDetailsVDXFObject = async (request, response, detailIndex) => {
  /**
   * @type {IdentityUpdateRequestOrdinalVDXFObject}
   */
  const details = request.getDetails(detailIndex);

  if (details == null) throw identityUpdateRefusal("Invalid index for request details");
  if (!(details instanceof IdentityUpdateRequestOrdinalVDXFObject)) throw identityUpdateRefusal("Identity update request details not found at specified index");

  const rootSystem = request.isTestnet() ? 'VRSCTEST' : 'VRSC';
  const requestDetails = cloneIdentityUpdateRequest(details.data, rootSystem);
  // Redesign: refuse unsupported upload options with their own message before any lookup.
  assertIdentityUpdateRequestSupported(requestDetails);
  // Match the SDK's local preflight on a separate copy. Empty-key cleanup must
  // not change the request passed to the builder or returned in display props.
  const validationRequest = cloneIdentityUpdateRequest(requestDetails, rootSystem);
  dropEmptyIdentityContent(validationRequest.identity);
  try {
    validateRequestEnvelope(validationRequest);
    validatePartialIdentityDefinition(validationRequest.identity);
    validateLocalIdentityUploadRequest(validationRequest, request.isTestnet());
  } catch (error) {
    throw identityUpdateRefusal(error.message);
  }
  const requestSystem = requestDetails.containsSystem()
    ? requestDetails.systemID.toAddress()
    : rootSystem;

  const coinObj = CoinDirectory.getBasicCoinObj(requestSystem);
  VrpcProvider.initEndpoint(coinObj.system_id, coinObj.vrpc_endpoints[0]);

  const chainInfo = await getInfo(coinObj.system_id);
  if (chainInfo.error) throw new Error(chainInfo.error.message);
  assertIdentityUpdateRequestConstraints(requestDetails, {
    systemId: coinObj.system_id,
    isTestnet: request.isTestnet(),
    height: chainInfo.result.blocks,
    chainId: chainInfo.result.chainid,
  });

  const identityAddress = requestDetails.getIdentityAddress(request.isTestnet());
  const subjectIdentityRes = await getIdentity(coinObj.system_id, identityAddress);
  if (subjectIdentityRes.error) throw new Error(subjectIdentityRes.error.message);

  const updatableIdentity = await getUpdatableIdentity(coinObj.system_id, subjectIdentityRes.result);
  const subjectIdClass = updatableIdentity.identity;
  const subjectIdTxHex = updatableIdentity.tx;
  // Review control changes against the same identity used to prepare the update.
  const subjectIdentity = {
    ...subjectIdentityRes.result,
    identity: identityToDisplayJson(subjectIdClass),
  };

  if (requestDetails.identity.containsFlags && requestDetails.identity.containsFlags()) {
    if (subjectIdClass.hasActiveCurrency() !== requestDetails.identity.hasActiveCurrency()) {
      throw identityUpdateRefusal("Cannot change active currency status.");
    }

    if (subjectIdClass.hasTokenizedIdControl() !== requestDetails.identity.hasTokenizedIdControl()) {
      throw identityUpdateRefusal("Cannot change tokenized id control status.");
    }
  }

  let friendlyNames;

  try {
    const initAddresses = [];

    if (requestDetails.identity.containsRevocation && requestDetails.identity.containsRevocation()) {
      initAddresses.push(requestDetails.identity.revocationAuthority.toAddress());
    }

    if (requestDetails.identity.containsRecovery && requestDetails.identity.containsRecovery()) {
      initAddresses.push(requestDetails.identity.recoveryAuthority.toAddress());
    }

    friendlyNames = await getFriendlyNameMap(coinObj.system_id, subjectIdentity, initAddresses);
  } catch (e) {
    friendlyNames = {
      ['i5w5MuNik5NtLcYmNzcvaoixooEebB6MGV']: 'VRSC',
      ['iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq']: 'VRSCTEST',
      [subjectIdentity.identity.identityaddress]: subjectIdentity.fullyqualifiedname
    };
  }

  let cmmDataKeys;
  try {
    ({cmmDataKeys} = await reviewIdentityUpdateNamespaces(
      request, requestDetails, {systemID: coinObj.system_id, identityID: identityAddress}, getGenericResponseSigner(response),
    ));
  } catch (error) {
    // Redesign: a key the signer may not set fails the same way on every try,
    // so the screen shows it as a refusal with no retry. Other errors pass through.
    if (/^(Cannot update with |Invalid fully qualified VDXF key|Invalid VDXF key name)/.test(error?.message || '')) {
      throw identityUpdateRefusal(error.message);
    }
    throw error;
  }

  // Detect encrypted credential keys in contentMultiMap
  const partialIdentity = requestDetails.identity;
  const hasEncryptedKeys = !!(
    partialIdentity.containsContentMultiMap() &&
    partialIdentity.contentMultiMap.kvContent.hasAddress(IDENTITY_CREDENTIAL.vdxfid)
  );

  // Credentials are encrypted to the VerusID's own private address. Without one,
  // fee preparation would fail later with the same cause, so refuse now. The
  // match with the wallet's Z recovery secret needs the key and stays at fee time.
  if (hasEncryptedKeys && !subjectIdentity.identity?.privateaddress) {
    throw identityUpdateRefusal(
      'This VerusID has no private address, which credentials need for encryption. Add one, then open the request again.',
    );
  }

  // Credential encryption via signDataMap is not supported on mobile
  if (requestDetails.containsSignData()) {
    if (requestDetails.signDataMap.hasAddress(IDENTITY_CREDENTIAL.vdxfid)) {
      throw identityUpdateRefusal('Encrypted credentials in signDataMap are not supported on mobile');
    }
  }

  // Credentials retain their separate review and local encryption flow. Upload
  // construction is local too; no plaintext is sent to daemon builders.
  let identityUpdates;
  let identityPreviewPrepared = false;

  if (hasEncryptedKeys) {
    // Overlay the partial identity fields onto the current on-chain identity
    // to produce the merged view for the review UI.
    const baseJson = identityToDisplayJson(subjectIdClass);
    const partialJson = identityToDisplayJson(requestDetails.identity);
    identityUpdates = { ...baseJson, ...partialJson, contentmultimap: partialJson.contentmultimap || {} };
  } else {
    let crypto;
    try {
      crypto = requestDetails.signDataMap?.size
        ? await createLocalIdentityUploadCrypto({
          systemId: coinObj.system_id, request: requestDetails,
        })
        : undefined;
      const updateIdentityTx = await createUpdateIdentityTx(
        coinObj.system_id,
        requestDetails,
        subjectIdClass.getIdentityAddress(),
        subjectIdTxHex,
        subjectIdentity.blockheight,
        false,
        request.isTestnet(),
        crypto,
        chainInfo.result.blocks,
      );
      identityUpdates = identityToDisplayJson(updateIdentityTx.identity);
      identityPreviewPrepared = true;
    } finally {
      crypto?.dispose();
    }
  }

  // getidentity contains only the latest transaction's CMM operations. Review
  // additions/removals against accumulated content, without using it to build a tx.
  let displaySubjectIdentity = subjectIdentity;
  const hasCmmUpdates = (
    partialIdentity.containsContentMultiMap() &&
    Array.from(partialIdentity.contentMultiMap.kvContent.entries()).some(([, values]) => values.length > 0)
  ) || (requestDetails.containsSignData() && requestDetails.signDataMap.size > 0);
  if (hasCmmUpdates) {
    const contentRes = await getIdentityContent(
      coinObj.system_id, identityAddress, 0, subjectIdentity.blockheight,
    );
    if (contentRes.error) throw new Error(contentRes.error.message);
    if (contentRes.result.identity.identityaddress !== identityAddress) {
      throw identityUpdateRefusal('Identity content does not match the identity being updated');
    }
    displaySubjectIdentity = {
      ...subjectIdentity,
      identity: {
        ...subjectIdentity.identity,
        contentmultimap: contentRes.result.identity.contentmultimap || {},
      },
    };
  }

  const signer = await getSignedRequestDisplayProps(request);

  return {
    displayProps: {
      detailsBufferString: requestDetails.toBuffer().toString('hex'),
      ...signer,
      subjectIdentity: displaySubjectIdentity,
      // The redesigned review compares requested content with this accumulated content.
      subjectIdentityContent: displaySubjectIdentity,
      identityUpdates,
      identityPreviewPrepared,
      coinObj,
      chainInfo: chainInfo.result,
      friendlyNames,
      cmmDataKeys,
      subjectIdTxHex,
      hasEncryptedKeys,
    },
    response,
    handledIndices: []
  }
}
