import {Transaction, networks} from '@bitgo/utxo-lib';
import {isNodeTransactionRejection} from '../errors';
import {REQUEST_TIMEOUT_MS} from '../../../env/index';

export const getErrorMessage = error => {
  if (error?.error?.message) return error.error.message;

  if (error?.result?.message) return error.result.message;

  if (error?.message) return error.message;

  return String(error || 'Transaction broadcast failed.');
};

export const deriveRawTransactionId = rawTx => {
  if (typeof rawTx !== 'string' || rawTx.length === 0) {
    throw new Error(
      'Cannot derive a transaction ID without a signed transaction.',
    );
  }

  return Transaction.fromHex(rawTx, networks.verus).getId();
};

const withRequestTimeout = (request, timeoutMs, operation) => {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error('Transaction request timeout must be a positive number.');
  }

  let timeoutId;
  const timeoutPromise = new Promise((resolve, reject) => {
    timeoutId = setTimeout(() => {
      const error = new Error(`${operation} timed out after ${timeoutMs}ms.`);

      error.timedOut = true;
      reject(error);
    }, timeoutMs);
  });

  return Promise.race([Promise.resolve(request), timeoutPromise]).finally(
    () => {
      clearTimeout(timeoutId);
    },
  );
};

// Only a definite "not found" permits a retry. A successful lookup must
// identify the exact signed bytes previously handed to the network.
export const findSignedTransaction = async (
  receipt,
  request,
  timeoutMs = REQUEST_TIMEOUT_MS,
  assertCurrent,
) => {
  const found = await withRequestTimeout(
    request,
    timeoutMs,
    'Transaction lookup',
  );
  if (assertCurrent) assertCurrent();

  const hex =
    typeof found?.result === 'string' ? found.result : found?.result?.hex;

  if (
    found?.error == null &&
    hex === receipt.rawTx &&
    deriveRawTransactionId(hex) === receipt.txid
  ) {
    return true;
  }
  if (found?.error?.code === -5 && found.result == null) return false;

  throw new Error(
    'The network could not confirm whether the saved transaction was submitted.',
  );
};

// The local txid identifies the payment even if a server loses its reply.
export const broadcastSignedTransaction = async (
  receipt,
  request,
  timeoutMs = REQUEST_TIMEOUT_MS,
  assertCurrent,
) => {
  const response = await withRequestTimeout(
    request,
    timeoutMs,
    'Transaction broadcast',
  );
  if (assertCurrent) assertCurrent();

  if (response?.error != null) {
    throw Object.assign(new Error(getErrorMessage(response)), {
      nodeRejected:
        response.result == null && isNodeTransactionRejection(response.error),
    });
  }

  if (typeof response?.result !== 'string' || !response.result) {
    throw new Error('Transaction broadcast returned no transaction ID.');
  }
  if (response.result.toLowerCase() !== receipt.txid.toLowerCase()) {
    throw new Error(
      'Transaction broadcast returned an unexpected transaction ID.',
    );
  }
};
