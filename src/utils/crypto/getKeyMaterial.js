/**
 * getKeyMaterial.js
 *
 * Shared utility to retrieve an extended spending key (extsk) for Sapling
 * encryption operations. Used by both appEncryptionRequestHandler and
 * encryptCredentials.
 */

import { CoinDirectory } from "../CoinData/CoinDirectory";
import { requestPrivKey } from "../auth/authBox";
import { DLIGHT_PRIVATE } from "../constants/intervalConstants";
import { spendingKeyHex } from "./spendingKeyHex";
import store from "../../store";
import {PROFILE_SECURITY_SETTINGS_LABEL} from "../settings/settingsLabels";

export { spendingKeyHex } from "./spendingKeyHex";

const MISSING_KEY_MESSAGE =
  `No Z recovery secret has been set up. ` +
  `Set up a Z recovery secret in Settings > ${PROFILE_SECURITY_SETTINGS_LABEL}, then open the request again.`;

// Check the profile's key record without prompting for its spending key.
export const assertShieldedSeedConfigured = (account, coinId) => {
  if (!account?.keys?.[coinId]?.[DLIGHT_PRIVATE]) {
    throw new Error(MISSING_KEY_MESSAGE);
  }
};

/**
 * Gets an extended spending key for zGetEncryptionAddress.
 * The stored key may be bech32-encoded (secret-extended-key-main...).
 * Both native bridges expect raw hex, so we decode Bech32 keys here.
 *
 * @param {string} systemID - Coin system ID (e.g. 'VRSC')
 * @param {object} requestContext - Optional session scope for private key access
 * @returns {Promise<{extsk: string}>} extsk as hex string
 * @throws {Error} If no key material can be retrieved
 */
export const getKeyMaterial = async (systemID, requestContext = null) => {
  const coinObj = CoinDirectory.getBasicCoinObj(systemID);
  requestContext?.assertActive?.();

  const { activeAccount, sessionKey } = store.getState().authentication;

  if (activeAccount && sessionKey) {
    assertShieldedSeedConfigured(activeAccount, coinObj.id);
  }

  // Authentication and session errors must retain their original meaning.
  const esk = await requestPrivKey(coinObj.id, DLIGHT_PRIVATE, requestContext);
  requestContext?.assertActive?.();

  if (esk) {
    return { extsk: spendingKeyHex(esk) };
  }

  throw new Error(MISSING_KEY_MESSAGE);
};
