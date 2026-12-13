import { UNKNOWN_ERROR } from "./constants/errors";

export const throwError = (message, name = UNKNOWN_ERROR) => {
  let error = new Error(message)
  error.name = name
  throw error
}

export const cleanEthersErrorMessage = (msg, body) => {
  try {
    if (body && typeof body === 'object') {
      const errorChars = [];

      for (const x of body) {
        errorChars.push(String.fromCharCode(Number(x)))
      }

      const errorString = errorChars.join('')

      try {
        const errorJson = JSON.parse(errorString);

        if (errorJson.error) {
          return cleanEthersErrorMessage(errorJson.error.message);
        } else return cleanEthersErrorMessage(errorString);
      } catch(r) {
        return cleanEthersErrorMessage(errorString);
      }
    }
  } catch(e) {}

  if (
    msg.includes('API_KEY') || 
    msg.includes('apiKey') || 
    msg.includes('projectId') ||
    msg.includes('etherscan') ||
    msg.includes('infura') ||
    msg.includes('cloudflare') || 
    msg.includes('alchemy')
  ) {
    return 'An error occurred'
  } else return msg;
}

// A node can reject the initial handoff during decoding or input validation.
// Duplicate and already-known replies require a lookup of the signed txid.
export const isNodeTransactionRejection = error => {
  const message = error?.message;

  if (typeof message !== 'string' || !message.trim() || /already|duplicate/i.test(message)) {
    return false;
  }

  return error.code === -22 || error.code === -26 ||
    (error.code === -25 && /^missing inputs\.?$/i.test(message.trim()));
};

// ElectrumX, and servers that follow it, report a node's refusal as their own
// error: this sentence, then the node's reason and the raw transaction. An
// Electrum proxy passes it on as an object or a plain string, without the
// node's RPC code. An "already known" or "duplicate" reason still requires a
// lookup of the signed txid.
const ELECTRUM_REJECTION = /^the transaction was rejected by network rules\b/i;

export const isElectrumTransactionRejection = error => {
  const message = typeof error === 'string' ? error : error?.message;

  return (
    typeof message === 'string' &&
    ELECTRUM_REJECTION.test(message.trim()) &&
    !/already|duplicate/i.test(message)
  );
};

// Shown when signed bytes may have left the device but neither the broadcast
// reply nor a single follow-up lookup could confirm the transaction.
export const broadcastStatusUnknownMessage = (txid, detail) =>
  'The broadcast status of this transaction is unknown. It may or may not have been sent.' +
  `\n\nTransaction ID: ${txid}` +
  '\n\nCheck your transaction history before sending again.' +
  (typeof detail === 'string' && detail.trim() ? `\n\nDetails: ${detail.trim()}` : '');

// Shown instead of sending again when a transaction whose broadcast status was
// unknown turns out to be on the network.
export const earlierBroadcastSentMessage = txids =>
  (txids.length === 1
    ? 'An earlier transaction from this address was sent. Its broadcast status was unknown when you last tried.'
    : 'Earlier transactions from this address were sent. Their broadcast status was unknown when you last tried.') +
  `\n\nTransaction ID${txids.length === 1 ? '' : 's'}:\n${txids.join('\n')}` +
  '\n\nNothing new was sent. Check your balance and transaction history, then review this payment again if you still want to send it.';
