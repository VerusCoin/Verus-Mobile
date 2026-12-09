const mockEvents = [];
const mockBroadcast = jest.fn();
const mockBridge = jest.fn();
const mockGetRawTransaction = jest.fn();
let mockPrivateKey;

jest.mock('../../auth/authBox', () => ({
  requestPrivKey: async () => {
    mockEvents.push('unlock');
    return mockPrivateKey;
  },
}));
jest.mock('../../../../env/index', () => ({REQUEST_TIMEOUT_MS: 1000}));
jest.mock('../../vrpc/vrpcInterface', () => ({
  getEndpoint: () => ({
    getRawTransaction: mockGetRawTransaction,
  }),
}));
jest.mock('../../api/channels/vrpc/requests/sendRawTransaction', () => ({
  sendRawTransaction: (...args) => mockBroadcast(...args),
}));
jest.mock('../../api/channels/vrpc/callCreators', () => ({
  sendCurrencyTransfer: (...args) =>
    require('../../api/channels/vrpc/requests/send').sendCurrencyTransfer(
      ...args,
    ),
}));
jest.mock('../../api/channels/erc20/callCreator', () => ({
  sendBridgeTransfer: (...args) => mockBridge(...args),
}));

const {
  sendConvertOrCrossChain,
} = require('../../api/routers/sendConvertOrCrossChain');
const {
  TransactionBuilder,
  Transaction,
  networks,
  ECPair,
  address,
} = require('@bitgo/utxo-lib');
const key = ECPair.fromPrivateKeyBuffer(Buffer.alloc(32, 7), networks.verus);
const script = address.toOutputScript(key.getAddress(), networks.verus);
const builder = new TransactionBuilder(networks.verus);
builder.setVersion(4);
builder.setVersionGroupId(0x892f2085);
builder.setExpiryHeight(150);
builder.addInput(Buffer.alloc(32, 9), 2, undefined, script);
builder.addOutput(key.getAddress(), 9000);

const coin = {id: 'VRSC'};
const user = {accountHash: 'alice'};
const channel = 'vrpc.address.system';
const params = {
  hex: builder.buildIncomplete().toHex(),
  inputs: [{script: script.toString('hex'), satoshis: 10000}],
  value: '0.00009',
  fee: '0.00001',
  feeCurr: 'VRSC',
  toAddress: key.getAddress(),
};
const NOT_FOUND = {error: {code: -5, message: 'No information available'}};

const {
  send,
  sendCurrencyTransfer,
  VRPC_BROADCAST_LOOKUP_DELAY_MS,
} = require('../../api/channels/vrpc/requests/send');

// The router does not expose the lookup delay, so skip the wait with timers.
const settle = async pending => {
  const outcome = pending.then(
    value => ({value}),
    error => ({error}),
  );
  await jest.advanceTimersByTimeAsync(VRPC_BROADCAST_LOOKUP_DELAY_MS);
  const {value, error} = await outcome;
  if (error) throw error;
  return value;
};
const submit = extra =>
  settle(sendConvertOrCrossChain(coin, user, channel, {...params, ...extra}));
const signedTxid = () =>
  Transaction.fromHex(mockBroadcast.mock.calls[0][1], networks.verus).getId();

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  mockEvents.length = 0;
  mockPrivateKey = key.toWIF();

  mockBroadcast.mockImplementation(async (systemId, rawTx) => {
    mockEvents.push('broadcast');
    return {result: Transaction.fromHex(rawTx, networks.verus).getId()};
  });
  mockGetRawTransaction.mockResolvedValue(NOT_FOUND);
});

afterEach(() => {
  jest.useRealTimers();
});

it('checks delegation after opening the payment key and before any broadcast', async () => {
  const beforeSend = jest.fn(async () => {
    mockEvents.push('authorize');
  });
  await expect(submit({beforeSend})).resolves.toMatchObject({err: false});
  expect(mockEvents).toEqual(['unlock', 'authorize', 'broadcast']);
  const rawTx = mockBroadcast.mock.calls[0][1];
  expect(beforeSend).toHaveBeenCalledWith({
    step: 'transfer',
    receipt: {
      systemId: 'system',
      txid: Transaction.fromHex(rawTx, networks.verus).getId(),
      rawTx,
    },
  });
});

it('does not broadcast a payment when the last grant check fails', async () => {
  const result = await submit({
    beforeSend: async () => {
      throw new Error('Grant deleted');
    },
  });
  expect(result).toEqual({err: true, result: 'Grant deleted'});
  expect(mockBroadcast).not.toHaveBeenCalled();
});

it('forwards the same final guard to bridge approvals and transfers', async () => {
  const beforeSend = jest.fn();
  await sendConvertOrCrossChain(coin, {}, 'erc20.address', {
    transferparams: ['transfer'],
    approvalparams: ['approval'],
    gasprice: 1,
    beforeSend,
  });
  expect(mockBridge).toHaveBeenCalledWith(
    coin,
    ['transfer'],
    ['approval'],
    1,
    beforeSend,
  );
});

it('returns the signed transaction id after a clear acceptance without any lookup', async () => {
  const sent = await submit();
  expect(sent).toEqual({err: false, result: {txid: signedTxid()}});
  expect(mockGetRawTransaction).not.toHaveBeenCalled();
});

it.each([
  ['a lost reply', () => mockBroadcast.mockRejectedValueOnce(new Error('Connection closed'))],
  ['an empty reply', () => mockBroadcast.mockResolvedValueOnce({})],
  ['an unexpected transaction id', () => mockBroadcast.mockResolvedValueOnce({result: 'ab'.repeat(32)})],
  ['an already-known reply', () => mockBroadcast.mockResolvedValueOnce({
    error: {code: -26, message: 'Transaction already known'},
  })],
  ['an error envelope that also carries a result', () => mockBroadcast.mockResolvedValueOnce({
    error: {code: -26, message: 'Rejected'}, result: 'conflicting result',
  })],
])('treats %s as sent when one lookup finds the signed transaction', async (_, arrange) => {
  arrange();
  mockGetRawTransaction.mockImplementation(async () => ({
    result: mockBroadcast.mock.calls[0][1],
  }));

  const sent = await submit();

  expect(sent).toEqual({err: false, result: {txid: signedTxid()}});
  expect(mockGetRawTransaction).toHaveBeenCalledTimes(1);
  expect(mockGetRawTransaction).toHaveBeenCalledWith(signedTxid(), 0);
  expect(mockBroadcast).toHaveBeenCalledTimes(1);
});

it.each([
  ['is not found', NOT_FOUND],
  ['fails', {error: {code: -1, message: 'Node busy'}}],
  ['returns other bytes', {result: 'wrong-bytes'}],
])('reports an unknown status with the transaction id when the lookup %s', async (_, lookup) => {
  mockBroadcast.mockRejectedValueOnce(new Error('Connection closed'));
  mockGetRawTransaction.mockResolvedValue(lookup);

  const failure = await submit().catch(e => e);
  const txid = signedTxid();

  expect(failure).toMatchObject({ambiguousBroadcast: true, localTxid: txid, txid});
  expect(failure.message).toBe(
    'The broadcast status of this transaction is unknown. It may or may not have been sent.' +
      `\n\nTransaction ID: ${txid}` +
      '\n\nCheck your transaction history before sending again.' +
      '\n\nDetails: Connection closed',
  );
  // One broadcast and one lookup. Nothing is retried.
  expect(mockBroadcast).toHaveBeenCalledTimes(1);
  expect(mockGetRawTransaction).toHaveBeenCalledTimes(1);
});

it('waits only a few seconds before the single lookup', async () => {
  expect(VRPC_BROADCAST_LOOKUP_DELAY_MS).toBeLessThanOrEqual(5000);
  mockBroadcast.mockRejectedValueOnce(new Error('Connection closed'));

  const pending = sendCurrencyTransfer(coin, channel, params.hex, params.inputs).catch(e => e);
  await jest.advanceTimersByTimeAsync(VRPC_BROADCAST_LOOKUP_DELAY_MS - 1);
  expect(mockGetRawTransaction).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(1);

  await expect(pending).resolves.toMatchObject({ambiguousBroadcast: true});
  expect(mockGetRawTransaction).toHaveBeenCalledTimes(1);
});

it.each([
  {code: -26, message: 'mandatory-script-verify-flag-failed'},
  {code: -25, message: 'Missing inputs'},
  {code: -22, message: 'TX decode failed'},
])('reports a definite node rejection as the node error without a lookup', async error => {
  mockBroadcast.mockResolvedValueOnce({error});

  await expect(submit()).resolves.toEqual({err: true, result: error.message});
  expect(mockGetRawTransaction).not.toHaveBeenCalled();
});

it('does not block a second send right after an ambiguous failure', async () => {
  mockBroadcast.mockRejectedValueOnce(new Error('Connection closed'));
  await expect(submit()).rejects.toMatchObject({ambiguousBroadcast: true});

  // The ordinary send path builds, signs and broadcasts again immediately.
  const sent = await settle(
    send(coin, user, params.toAddress, params.value, params, channel),
  );

  expect(sent).toEqual({err: false, result: {txid: signedTxid()}});
  expect(mockEvents).toEqual(['unlock', 'unlock', 'broadcast']);
  expect(mockBroadcast).toHaveBeenCalledTimes(2);
});

it('reports a signing failure without broadcasting', async () => {
  mockPrivateKey = 'not-a-key';

  await expect(submit()).resolves.toEqual({
    err: true,
    result: 'Cannot spend transaction because user priv keys failed to decrypt.',
  });
  expect(mockBroadcast).not.toHaveBeenCalled();
});

it('refers an ambiguous delegated payment back to its app record', async () => {
  const authorize = jest.fn();
  mockBroadcast.mockRejectedValueOnce(new Error('Connection closed'));

  const failure = await submit({beforeSend: authorize}).catch(e => e);

  expect(failure).toMatchObject({ambiguousBroadcast: true, localTxid: signedTxid()});
  expect(failure.message).toBe(
    `Connection closed\n\nCheck the recorded app payment before taking further action. Transaction ID: ${signedTxid()}`,
  );
  expect(authorize).toHaveBeenCalledTimes(1);
  expect(mockGetRawTransaction).toHaveBeenCalledTimes(1);
});

it('keeps a rejected delegated payment with its app record', async () => {
  mockBroadcast.mockResolvedValueOnce({
    error: {code: -26, message: 'mandatory-script-verify-flag-failed'},
  });

  const failure = await submit({beforeSend: jest.fn()}).catch(e => e);

  expect(failure).toMatchObject({
    ambiguousBroadcast: true,
    localTxid: signedTxid(),
  });
  expect(mockGetRawTransaction).not.toHaveBeenCalled();
});
