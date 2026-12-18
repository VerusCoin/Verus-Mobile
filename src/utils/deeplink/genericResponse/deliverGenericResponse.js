import axios from 'axios';
import base64url from 'base64url';
import {URL} from 'react-native-url-polyfill';
import {Linking} from 'react-native';
import {
  GENERIC_RESPONSE_DEEPLINK_VDXF_KEY,
  ResponseURI,
} from 'verus-typescript-primitives';

import {
  assertNoPlaintextAppEncryptionResponse,
  assertSecurePostResponseUri,
} from './responseDeliverySecurity';

// A response URI can carry the SDK's big-number type or its serialized value.
const hasResponseUriType = (uri, type) => {
  if (uri?.type == null) return false;

  return uri.type.eq ? uri.type.eq(type) : Number(uri.type) === type.toNumber();
};

export const isPostResponseUri = uri =>
  hasResponseUriType(uri, ResponseURI.TYPE_POST);

export const isRedirectResponseUri = uri =>
  hasResponseUriType(uri, ResponseURI.TYPE_REDIRECT);

// Prefer a direct POST when the requester also offers an app redirect.
export const getGenericResponseUri = uris =>
  (uris || []).find(isPostResponseUri) ||
  (uris || []).find(isRedirectResponseUri) ||
  null;

/** Send the prepared response bytes so delivery can be retried after signing. */
export const deliverGenericResponse = async (request, response) => {
  const uri = getGenericResponseUri(request?.responseURIs);
  if (!uri) return;

  assertNoPlaintextAppEncryptionResponse(response);

  if (isPostResponseUri(uri)) {
    const destination = assertSecurePostResponseUri(uri.getUriString());

    try {
      await axios.post(destination, response.toBuffer(), {
        headers: {'Content-Type': 'application/octet-stream'},
      });
    } catch (error) {
      // Axios errors may include the response bytes in their request config.
      // The retry UI only needs the HTTP status and the delivery error flag.
      const suffix =
        error?.response?.status == null
          ? ''
          : ` (HTTP ${error.response.status})`;

      throw Object.assign(
        new Error(`Failed to send the response to the requester${suffix}.`),
        {isResponsePostError: true},
      );
    }

    return;
  }

  // Keep the requester's other query parameters when attaching the response.
  const destination = new URL(uri.getUriString());
  destination.searchParams.set(
    GENERIC_RESPONSE_DEEPLINK_VDXF_KEY.vdxfid,
    base64url(response.toBuffer()),
  );

  await Linking.openURL(destination.toString());
};
