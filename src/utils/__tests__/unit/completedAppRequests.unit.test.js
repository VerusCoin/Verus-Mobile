import {compactCompletedDelegatedOperation} from '../../appAuthorization/completedRequests';

const receipt = () => ({
  systemId: 'test-system',
  txid: '11'.repeat(32),
  type: 'identity',
  status: 'submitted',
  admittedAt: 100,
  submittedAt: 200,
  rawTx: '0102',
  inputs: [{rawTransaction: '0304'}],
  fundingApproval: {txHex: '0506', unfundedTxHex: '0708'},
});

const completedOperation = () => ({
  id: 'delegated-operation',
  user: {identityID: 'user', systemID: 'test-system'},
  createdAt: 100,
  responseHex: 'frozen-response',
  steps: {
    payment: {startedAt: 110, receipt: receipt()},
    'app-encryption:1': {startedAt: 120, resultHex: 'encrypted-result'},
    response: {startedAt: 130},
  },
});

it('keeps delegated replay markers and frozen bytes while removing redundant results', () => {
  const operation = completedOperation();
  const original = JSON.stringify(operation);
  const compacted = compactCompletedDelegatedOperation(operation);

  expect(compacted.id).toBe(operation.id);
  expect(compacted.user).toBe(operation.user);
  expect(compacted.createdAt).toBe(operation.createdAt);
  expect(compacted.responseHex).toBe(operation.responseHex);
  expect(Object.keys(compacted.steps)).toEqual(Object.keys(operation.steps));
  expect(compacted.steps.payment.startedAt).toBe(110);
  expect(compacted.steps.payment.receipt.txid).toBe(receipt().txid);
  expect(compacted.steps.payment.receipt).not.toHaveProperty('rawTx');
  expect(compacted.steps.payment.receipt).not.toHaveProperty('inputs');
  expect(compacted.steps.payment.receipt).not.toHaveProperty('fundingApproval');
  expect(compacted.steps['app-encryption:1']).toEqual({startedAt: 120});
  expect(compacted.steps.response).toBe(operation.steps.response);
  expect(JSON.stringify(operation)).toBe(original);
  expect(compactCompletedDelegatedOperation(compacted)).toBe(compacted);

  const pending = {...operation, responseHex: undefined};
  expect(compactCompletedDelegatedOperation(pending)).toBe(pending);
});
