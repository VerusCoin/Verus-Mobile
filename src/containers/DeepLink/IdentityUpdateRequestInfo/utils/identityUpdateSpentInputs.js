import {isSpentInputsRefusal} from '../../../../utils/transactions/unconfirmedSpend';

export const IDENTITY_UPDATE_INPUTS_SPENT_MESSAGE =
  'Your previous transaction is not confirmed yet. Nothing was sent. Wait for the next block. Then close this request and open it again.';

// submitReviewedIdentityUpdate reports the node's own refusal as nodeRejected,
// with the node's text in rejection. A spent or unknown input means that an
// earlier transaction is not confirmed yet, and the node accepted nothing.
export const isIdentityUpdateSpentInputsRefusal = error =>
  error?.code === 'BROADCAST_UNKNOWN' &&
  error.nodeRejected === true &&
  isSpentInputsRefusal(error.rejection);
