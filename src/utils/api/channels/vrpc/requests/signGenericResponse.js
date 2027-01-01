import {primitives, requestsStorageIdentities} from 'verusid-ts-client';
import {Buffer} from 'buffer';
import {IdentitySignature, networks} from '@bitgo/utxo-lib';
import {
  AppEncryptionRequestOrdinalVDXFObject,
  EHashTypes,
} from 'verus-typescript-primitives';
import VrpcProvider from '../../../../vrpc/vrpcInterface';
import {requestPrivKey} from '../../../../auth/authBox';
import {VRPC} from '../../../../constants/intervalConstants';
import {withAppEncryptionSigningKeys} from '../../../../deeplink/validator/appEncryptionAuthorization';
import {saveDelegatedResponse} from '../../../../appAuthorization/delegatedOperations';
import {
  IDENTITY_SIGNATURE_VERSION,
  IDENTITY_SIGNATURE_HEADER_BYTES,
  IDENTITY_COMPACT_SIGNATURE_BYTES,
} from '../../../../appAuthorization/constants';

export const signGenericResponse = async (coinObj, response, context = {}) => {
  const genericResponse = new primitives.GenericResponse(response);
  context.assertCurrent?.();
  context.assertActive?.();
  const client = VrpcProvider.getVerusIdInterface(coinObj.system_id);

  if (
    context.request?.hasAppOrDelegatorID?.() ||
    context.request?.details.some(
      detail => detail instanceof AppEncryptionRequestOrdinalVDXFObject,
    )
  ) {
    const signature = genericResponse.signature;

    if (
      !signature ||
      signature.systemID.toIAddress() !== coinObj.system_id ||
      signature.hasBoundHashes() ||
      signature.hasStatements() ||
      signature.hasVdxfKeys() ||
      signature.hasVdxfKeyNames()
    ) {
      throw new Error('Unsupported app encryption response signature.');
    }

    if (
      !signature.version.eq(primitives.VerifiableSignatureData.DEFAULT_VERSION)
    ) {
      throw new Error('Unsupported app encryption response signature version.');
    }

    context.assertActive();
    const height = await client.getCurrentHeight();
    context.assertActive();
    genericResponse.setSigned();
    const hash = genericResponse.getDetailsIdentitySignatureHash(height);
    const identityID = signature.identityID.toIAddress();
    const combined = new IdentitySignature(
      networks.verus,
      IDENTITY_SIGNATURE_VERSION,
      EHashTypes.HASH_SHA256,
      height,
      [],
      coinObj.system_id,
      identityID,
    );

    // The SDK's single-WIF signer replaces existing signatures. Accumulate the
    // fully controlled threshold over one response digest and block height.
    const selectedIdentity = {identityID, systemID: coinObj.system_id};

    const authorization = await withAppEncryptionSigningKeys(
      context.request,
      selectedIdentity,
      {
        ...context,
        // A storage lookup has no transaction to replay. Resolve its current list on every retry.
        executionStep: requestsStorageIdentities(context.request) ? undefined : 'response',
      },
      key => {
        context.assertActive();
        combined.signHashOffline(hash, key);
      },
    );
    context.assertActive();
    // Supply the full size: the library's allocator omits additional prefixes
    // for multisig (7-byte V2 header, then 1 + 65 bytes per compact signature).
    const signatureBytes = Buffer.alloc(
      IDENTITY_SIGNATURE_HEADER_BYTES +
        IDENTITY_COMPACT_SIGNATURE_BYTES * combined.signatures.length,
    );
    combined.toBuffer(signatureBytes);
    signature.signatureAsVch = signatureBytes;
    if (authorization.operation) {
      await saveDelegatedResponse(
        context.request,
        selectedIdentity,
        genericResponse,
        context,
      );
      context.assertActive();
    }
    return genericResponse;
  }

  const [height, identityResult] = await Promise.all([
    client.getCurrentHeight(),
    client.interface.getIdentity(
      genericResponse.signature.identityID.toIAddress(),
    ),
  ]);
  context.assertCurrent?.();
  if (
    identityResult?.error ||
    !identityResult?.result ||
    !Number.isSafeInteger(height) ||
    height < 0
  ) {
    throw new Error('Unable to load the signing identity and block height.');
  }
  context.assertActive?.();
  const privateKey = await requestPrivKey(coinObj.id, VRPC, context);
  // Supplying identity and height avoids the client's internal RPC awaits.
  // After this guard its path to the cryptographic signature is synchronous.
  context.assertCurrent?.();

  context.assertActive?.();
  return client.signGenericResponse(
    genericResponse,
    privateKey,
    identityResult.result,
    height,
  );
};
