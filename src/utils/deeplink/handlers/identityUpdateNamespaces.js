import {
  DATA_TYPE_DEFINEDKEY,
  DefinedKey,
  getDataKey,
  IdentityUpdateRequestOrdinalVDXFObject,
  NULL_I_ADDR,
} from 'verus-typescript-primitives';
import {loadCurrentIdentityContent} from 'verusid-ts-client';

import {authorizationSource} from '../../appAuthorization/controls';
import {getIdentityContent} from '../../api/channels/verusid/requests/getIdentityContent';
import {capitalizeString} from '../../stringUtils';
import {getKnownVDXFKeyName} from '../../vdxf/vdxfTypeLabels';
import {assertAppEncryptionAuthorization} from '../validator/appEncryptionAuthorization';

// An explicit VDXF namespace has no implicit VRSC or VRSCTEST suffix.
const namedKey = uri => {
  const separator = uri.indexOf(':');

  if (
    separator <= 0 ||
    !uri.startsWith('::', separator) ||
    separator + 2 === uri.length
  ) {
    throw new Error('Invalid fully qualified VDXF key.');
  }

  const keyName = uri.slice(separator + 2);
  const {id, namespace} = getDataKey(uri);
  if (id === NULL_I_ADDR) throw new Error('Invalid VDXF key name.');

  return {
    id,
    info: {
      vdxfuri: uri,
      nsid: namespace,
      label: capitalizeString(keyName.split('.').join(' ')),
    },
  };
};

function definedKeys(identity, expectedID) {
  const found = new Map();
  if (identity?.identityaddress !== expectedID) return found;

  const values = identity.contentmultimap?.[DATA_TYPE_DEFINEDKEY.vdxfid] || [];
  for (const raw of Array.isArray(values) ? values : [values]) {
    if (typeof raw !== 'string' || !/^(?:[\da-f]{2})+$/i.test(raw)) continue;

    try {
      const bytes = Buffer.from(raw, 'hex');
      const definition = new DefinedKey();

      // Only a supported definition that round-trips exactly can identify a key.
      if (
        definition.fromBuffer(bytes) !== bytes.length ||
        !definition.version.eq(DefinedKey.DEFINEDKEY_VERSION_CURRENT) ||
        !definition.flags.isZero() ||
        !definition.toBuffer().equals(bytes)
      ) {
        continue;
      }

      // An identity can declare compact keys only for its own namespace.
      const {id, info} = namedKey(definition.vdxfuri);
      if (info.nsid === expectedID) found.set(id, info);
    } catch (_) {
      // Skip malformed declarations so other keys can still be resolved.
    }
  }

  return found;
}

async function currentDefinitions(owner, context) {
  const source = authorizationSource(owner.systemID, context);
  const {revision} = await loadCurrentIdentityContent(
    source,
    owner,
    DATA_TYPE_DEFINEDKEY.vdxfid,
  );
  if (revision.status !== 'active') {
    throw new Error('The namespace identity is no longer active.');
  }

  context?.assertActive?.();
  return definedKeys(revision.identity, owner.identityID);
}

async function resolveNamespaces(request, details, cmmDataKeys, context) {
  const signer = {
    identityID: request.signature.identityID.toIAddress(),
    systemID: request.signature.systemID.toIAddress(),
  };
  const app = request.hasAppOrDelegatorID?.()
    ? {
        identityID: request.appOrDelegatorID.toIAddress(),
        systemID: request.getDelegatorSystemID(),
      }
    : null;

  let signerDefinitions;
  let appDefinitions;
  let requiresDelegatorGrant = false;

  for (const key of new Set(details.getContentMultiMapKeys())) {
    let custom;

    if (key.includes('::')) {
      // A fully qualified name identifies its namespace directly.
      custom = namedKey(key);
      if (getKnownVDXFKeyName(custom.id)) continue;
    } else {
      if (getKnownVDXFKeyName(key)) continue;

      // For a custom key address, find a name that hashes to it in the signer's
      // or app's confirmed declarations. Reuse those reads for subsequent keys.
      if (!signerDefinitions) {
        signerDefinitions = await currentDefinitions(signer, context);
      }

      let info = signerDefinitions.get(key);
      if (!info && app && app.identityID !== signer.identityID) {
        if (!appDefinitions) {
          appDefinitions = await currentDefinitions(app, context);
        }

        info = appDefinitions.get(key);
      }

      if (!info) throw new Error('Cannot update with unknown key ' + key);
      custom = {id: key, info};
    }

    // A key under the named app requires the user's grant for this delegate.
    if (custom.info.nsid !== signer.identityID) {
      if (custom.info.nsid !== app?.identityID) {
        throw new Error(
          'Cannot update with a key outside the signer or authorized delegator namespace.',
        );
      }

      requiresDelegatorGrant = true;
    }

    cmmDataKeys[custom.id] = custom.info;
  }

  return requiresDelegatorGrant;
}

export async function reviewIdentityUpdateNamespaces(
  request,
  details,
  subject,
  selectedUser,
) {
  const signerID = request.signature.identityID.toIAddress();
  const signerSystem = request.signature.systemID.toIAddress();
  let labels;

  try {
    // Label existing fields and removal targets for the review.
    const response = await getIdentityContent(signerSystem, signerID);
    labels = definedKeys(response?.result?.identity, signerID);
  } catch (_) {
    // Display labels are optional.
  }

  const cmmDataKeys = Object.fromEntries(labels || []);
  const requiresDelegatorGrant = await resolveNamespaces(
    request,
    details,
    cmmDataKeys,
  );

  if (requiresDelegatorGrant) {
    await assertAppEncryptionAuthorization(request, selectedUser || subject, {
      requireDelegatorGrant: true,
    });
  }

  return {cmmDataKeys, requiresDelegatorGrant};
}

// Review labels can be stale by signing time. Match the signed bytes before
// resolving the current namespace definitions again.
export async function signedUpdateNeedsDelegatorGrant(
  request,
  detailIndex,
  details,
  context,
) {
  const signed = request.getDetails(detailIndex);
  if (
    !(signed instanceof IdentityUpdateRequestOrdinalVDXFObject) ||
    !signed.data.toBuffer().equals(details.toBuffer())
  ) {
    throw new Error(
      'The identity update differs from the signed request. Review it again.',
    );
  }

  return resolveNamespaces(request, signed.data, {}, context);
}
