import {address, networks, Transaction} from '@bitgo/utxo-lib';
import {DEST_PKH, TransferDestination, fromBase58Check} from 'verus-typescript-primitives';
import {preflightCurrencyTransfer} from '../../api/channels/vrpc/requests/preflight';
import {getCurrency} from '../../api/channels/verusid/callCreators';
import VrpcProvider from '../../vrpc/vrpcInterface';
import {clearVerifiedParents} from '../../vrpc/verifiedParentTransaction';

jest.mock('../../api/channels/verusid/callCreators', () => ({getCurrency: jest.fn(), getIdentity: jest.fn()}));
jest.mock('../../CoinData/CoinData', () => ({getSystemNameFromSystemId: value => value}));
jest.mock('../../vrpc/vrpcInterface', () => ({__esModule: true, default: {getEndpoint: jest.fn()}}));
jest.mock('../../../store', () => ({__esModule: true, default: {getState: jest.fn()}}));

const SYSTEM = 'i5w5MuNik5NtLcYmNzcvaoixooEebB6MGV';
const SOURCE = 'RTqQe58LSj2yr5CrwYFwcsAQ1edQwmrkUU';
const PAYEE = 'R9J8E2no2HVjQmzX6Ntes2ShSGcn7WiRcx';
const CHANNEL = `vrpc.${SOURCE}.${SYSTEM}`;
const COIN = {id: 'VRSC', system_id: SYSTEM};
const ACCOUNT = {id: 'test', keys: {VRSC: {[CHANNEL]: {addresses: [SOURCE]}}}};
const scriptOf = value => address.toOutputScript(value, networks.verus);
const transaction = (previous, outputs, index = 0) => {
  const tx = new Transaction(networks.verus);
  tx.addInput(previous, index);
  outputs.forEach(([destination, value]) => tx.addOutput(scriptOf(destination), value));
  return tx;
};
const confirmed = transaction(Buffer.alloc(32, 1), [[SOURCE, 500000000]]);
const payment = transaction(confirmed.getHash(), [[PAYEE, 100000000], [SOURCE, 399990000]]);
// Funds of another party, which can still double spend whatever they pay for.
const foreign = transaction(Buffer.alloc(32, 2), [[PAYEE, 900000000], [PAYEE, 450000000]]);
const deposit = transaction(foreign.getHash(), [[SOURCE, 900000000]]);
// Takes an offer: one input from this address and one from another party.
const shared = transaction(confirmed.getHash(), [[SOURCE, 450000000]]);
shared.addInput(foreign.getHash(), 1);
// Spent by another wallet with the same key before the deposit confirmed.
const relay = transaction(deposit.getHash(), [[PAYEE, 100000000], [SOURCE, 799990000]]);
const second = transaction(payment.getHash(), [[PAYEE, 100000000], [SOURCE, 299980000]], 1);
const sweep = transaction(payment.getHash(), [[PAYEE, 399980000]], 1);
const parents = [confirmed, payment, foreign, deposit, shared, relay, second, sweep];
const utxo = {
  txid: confirmed.getId(), outputIndex: 0, satoshis: 500000000,
  script: scriptOf(SOURCE).toString('hex'), isspendable: true,
};
const received = (tx, index) => ({
  address: SOURCE, txid: tx.getId(), index, satoshis: tx.outs[index].value, spending: false, timestamp: 1,
});
const spent = tx => ({
  address: SOURCE, txid: tx.getId(), index: 0, satoshis: -500000000, spending: true,
  timestamp: 1, prevtxid: confirmed.getId(), prevout: 0,
});

describe('funding a payment while an earlier one is unconfirmed', () => {
  let pending;
  let endpoint;
  let readMempool;
  let rawParent;
  // Like the daemon since v1.3.0-1, skip candidates that a mempool transaction already spends.
  const fund = async (hex, candidates) => {
    const usable = candidates.filter(({txid}) => txid !== confirmed.getId() || pending.length === 0);
    if (usable.length === 0) return {error: {message: 'Insufficient funds'}};

    const tx = Transaction.fromHex(hex, networks.verus);
    const {txid, voutnum} = usable[0];
    const value = parents.find(x => x.getId() === txid).outs[voutnum].value;
    tx.addInput(Buffer.from(txid, 'hex').reverse(), voutnum);
    tx.addOutput(scriptOf(SOURCE), value - tx.outs[0].value - 10000);
    return {result: {hex: tx.toHex()}};
  };
  const preflight = () => preflightCurrencyTransfer(COIN, CHANNEL, ACCOUNT, {
    currency: SYSTEM,
    satoshis: '100000000',
    address: new TransferDestination({type: DEST_PKH, destinationBytes: fromBase58Check(PAYEE).hash}),
  });

  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    pending = [spent(payment), received(payment, 1)];
    readMempool = jest.fn(() => ({result: pending}));
    rawParent = txid => parents.find(tx => tx.getId() === txid).toHex();
    clearVerifiedParents();
    getCurrency.mockResolvedValue({result: {currencyid: SYSTEM, fullyqualifiedname: 'VRSC', options: 256, systemid: SYSTEM}});
    endpoint = {
      getInfo: jest.fn().mockResolvedValue({result: {longestchain: 100}}),
      getAddressBalance: jest.fn().mockResolvedValue({result: {currencybalance: {[SYSTEM]: 5}}}),
      getAddressUtxos: jest.fn().mockResolvedValue({result: [utxo]}),
      fundRawTransaction: jest.fn(fund),
      requestMany: jest.fn(async requests => requests.map(request => request.cmd === 'getaddressmempool'
        ? readMempool()
        : {result: rawParent(request.getParams()[0])})),
    };
    VrpcProvider.getEndpoint.mockReturnValue(endpoint);
  });

  afterEach(() => jest.restoreAllMocks());

  it('leaves an ordinary payment unchanged', async () => {
    pending = [];
    const {err, result} = await preflight();

    expect(err).toBe(false);
    expect(result.inputs[0].txid).toBe(confirmed.getId());
    expect(endpoint.fundRawTransaction).toHaveBeenCalledTimes(1);
    expect(readMempool).not.toHaveBeenCalled();
  });

  it('pays from the change of the earlier payment', async () => {
    const {err, result} = await preflight();

    expect(err).toBe(false);
    expect(result.inputs).toEqual([expect.objectContaining({
      txid: payment.getId(), outputIndex: 1, satoshis: 399990000, script: scriptOf(SOURCE).toString('hex'),
    })]);
    expect(endpoint.fundRawTransaction.mock.calls[1][1]).toEqual([
      {txid: confirmed.getId(), voutnum: 0}, {txid: payment.getId(), voutnum: 1},
    ]);
    // A cached mempool would offer change that the previous payment already spent.
    expect(endpoint.requestMany).toHaveBeenCalledWith(
      [expect.objectContaining({cmd: 'getaddressmempool'})], {cacheMethods: []},
    );
    expect(result.validation.sent[SYSTEM]).toBe('100000000');
    expect(result.validation.fees[SYSTEM]).toBe('10000');
  });

  it('does not spend an unconfirmed deposit from someone else', async () => {
    pending = [received(deposit, 0)];
    const {err, result} = await preflight();

    expect(err).toBe(true);
    expect(result).toContain('Insufficient funds');
    expect(endpoint.fundRawTransaction).toHaveBeenCalledTimes(1);
  });

  it('does not spend change from a transaction that another party also funded', async () => {
    pending = [spent(shared), received(shared, 0)];
    const {err, result} = await preflight();

    expect(err).toBe(true);
    expect(result).toContain('Insufficient funds');
    expect(endpoint.fundRawTransaction).toHaveBeenCalledTimes(1);
  });

  it('does not use a parent that does not match its transaction ID', async () => {
    rawParent = () => deposit.toHex();
    const {err} = await preflight();

    expect(err).toBe(true);
    expect(endpoint.fundRawTransaction).toHaveBeenCalledTimes(1);
  });

  it('does not retry an error other than insufficient funds', async () => {
    endpoint.fundRawTransaction.mockResolvedValueOnce({error: {message: 'Invalid or spent UTXO in UTXO list.'}});
    const {err, result} = await preflight();

    expect(err).toBe(true);
    expect(result).toBe('Invalid or spent UTXO in UTXO list.');
    expect(readMempool).not.toHaveBeenCalled();
  });

  it('reports the original error when the pending change cannot be used', async () => {
    endpoint.fundRawTransaction
      .mockResolvedValueOnce({error: {message: 'Insufficient funds'}})
      .mockResolvedValueOnce({error: {message: 'Invalid or spent UTXO in UTXO list.'}});
    const {err, result} = await preflight();

    expect(err).toBe(true);
    expect(result).toContain('Insufficient funds');
  });

  it('does not offer change that a later payment already spends', async () => {
    pending = [spent(payment), received(payment, 1), {...spent(sweep), prevtxid: payment.getId(), prevout: 1}];
    const {err} = await preflight();

    expect(err).toBe(true);
    expect(endpoint.fundRawTransaction).toHaveBeenCalledTimes(1);
  });

  it('pays from the change of a chain of earlier payments', async () => {
    pending = [
      spent(payment), received(payment, 1),
      {...spent(second), prevtxid: payment.getId(), prevout: 1}, received(second, 1),
    ];
    const {err, result} = await preflight();

    expect(err).toBe(false);
    expect(result.inputs).toEqual([expect.objectContaining({txid: second.getId(), outputIndex: 1})]);
  });

  it('does not spend change whose funding goes back to someone else', async () => {
    pending = [
      received(deposit, 0),
      {...spent(relay), satoshis: -900000000, prevtxid: deposit.getId(), prevout: 0}, received(relay, 1),
    ];
    const {err, result} = await preflight();

    expect(err).toBe(true);
    expect(result).toContain('Insufficient funds');
    expect(endpoint.fundRawTransaction).toHaveBeenCalledTimes(1);
  });

  it('reads the inputs from the transaction rather than the index', async () => {
    // A server could report spends from this address that the deposit does not make.
    pending = [{...spent(deposit), prevtxid: confirmed.getId(), prevout: 0}, received(deposit, 0)];
    const {err} = await preflight();

    expect(err).toBe(true);
    expect(endpoint.fundRawTransaction).toHaveBeenCalledTimes(1);
  });

  it('reports a network failure during the retry as it is', async () => {
    endpoint.fundRawTransaction
      .mockResolvedValueOnce({error: {message: 'Insufficient funds'}})
      // How the RPC client reports a request that did not reach the server.
      .mockResolvedValueOnce({result: null, error: {code: -32603, message: 'Network Error'}});
    const {err, result} = await preflight();

    expect(err).toBe(true);
    expect(result).toBe('Network Error');
  });

  it('reports why the mempool could not be read', async () => {
    readMempool.mockReturnValue({error: {message: 'Mempool unavailable'}});
    const {err, result} = await preflight();

    expect(err).toBe(true);
    expect(result).toBe('Mempool unavailable');
  });
});
