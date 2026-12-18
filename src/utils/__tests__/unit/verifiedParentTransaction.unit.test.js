// Real scripts and transactions: RPC responses are the only mocked boundary.
import {ECPair, Transaction, TransactionBuilder, address, crypto as bcrypto, networks} from '@bitgo/utxo-lib';
import {VerusIdInterface} from 'verusid-ts-client';
import {BigNumber as BN, DEST_PKH, EVALS, KeyID, SmartTransactionScript, TransferDestination,
  TxDestination, fromBase58Check, nameAndParentAddrToIAddr} from 'verus-typescript-primitives';
import {decodeVerifiedTransaction, readIdentityFunds} from '../../identityManagement/identityFunds';
import {getFundingPrevouts, getSignedFundingUtxos} from '../../api/channels/vrpc/requests/getAddressUtxos';
import {clearVerifiedParents, getVerifiedParents, hashTransactionId, readShieldedParentTransaction} from '../../vrpc/verifiedParentTransaction';
import VrpcProvider from '../../vrpc/vrpcInterface';

jest.mock('../../vrpc/vrpcInterface', () => ({
  __esModule: true,
  default: {getEndpoint: jest.fn()},
}));

const SYSTEM = nameAndParentAddrToIAddr('VRSCTEST');
const TOKEN = nameAndParentAddrToIAddr('token', SYSTEM);
const KEY = ECPair.fromPrivateKeyBuffer(Buffer.alloc(32, 31), networks.verus);
const SOURCE = KEY.getAddress();
const OTHER = ECPair.fromPrivateKeyBuffer(Buffer.alloc(32, 32), networks.verus).getAddress();
const UNVERIFIED = 'Unable to verify funding transaction.';
const MISMATCH = 'Funding transaction does not match its output.';

const p2pkh = (owner = SOURCE) => address.toOutputScript(owner, networks.verus);
const smart = (currencies, owner = SOURCE) => Transaction.fromHex(
  VerusIdInterface.createUnfundedCurrencyTransferTransaction(SYSTEM, [{
    currencies,
    address: new TransferDestination({type: DEST_PKH, destinationBytes: fromBase58Check(owner).hash}),
  }], 120),
  networks.verus,
).outs[0];
const edit = (output, mutate) => {
  const parsed = new SmartTransactionScript();
  parsed.fromBuffer(output.script);
  mutate(parsed);
  return {...output, script: parsed.toBuffer()};
};
const stakeguard = () => edit({...smart({[TOKEN]: '50'}), value: 70000}, parsed => {
  parsed.paramsOptCC.evalCode = new BN(EVALS.EVAL_STAKEGUARD);
});
const shared = () => edit(smart({[TOKEN]: '50'}), parsed => {
  parsed.paramsOptCC.n = new BN(2);
  parsed.paramsOptCC.destinations.push(new TxDestination(new KeyID(fromBase58Check(OTHER).hash)));
});

const transparent = outputs => {
  const builder = new TransactionBuilder(networks.verus);
  builder.setVersion(4);
  builder.setVersionGroupId(0x892f2085);
  builder.setExpiryHeight(120);
  builder.addInput(Buffer.alloc(32, 44), 0);
  for (const output of outputs) builder.addOutput(output.script, output.value);

  return builder.buildIncomplete();
};

const idOf = hex => Buffer.from(bcrypto.hash256(Buffer.from(hex, 'hex'))).reverse().toString('hex');
const record = (size, fill) => Buffer.alloc(size, fill).toString('hex');
// Replace the empty shielded tail (value balance and three zero counts) of a transparent transaction.
const withTail = (tx, tail) => {
  const hex = tx.toHex();
  expect(hex.endsWith('00'.repeat(11))).toBe(true);
  const shielded = hex.slice(0, -22) + tail;

  return {hex: shielded, txid: idOf(shielded)};
};
const shieldedOutputTail = () =>
  '00e1f505000000ff' + '00' + '01' + record(948, 7) + '00' + record(64, 9);
const shieldedSpendTail = () =>
  '00e1f50500000000' + '02' + record(384, 3) + record(384, 4) + '01' + record(948, 7) + '00' + record(64, 9);
const joinSplitTail = () =>
  '0000000000000000' + '00' + '00' + '01' + record(1698, 5) + record(96, 6);

const serve = transactions => {
  const getRawTransaction = jest.fn(async txid => (
    transactions[txid] ? {result: transactions[txid]} : {error: {message: 'Unknown transaction'}}
  ));
  VrpcProvider.getEndpoint.mockReturnValue({
    requestMany: async requests => Promise.all(requests.map(request => getRawTransaction(...request.getParams()))),
  });

  return getRawTransaction;
};
const candidate = (txid, outputIndex = 0) => ({
  txid, outputIndex, satoshis: 1, script: '00', isspendable: true, currencyvalues: {[TOKEN]: '999'},
});
// An index entry carrying the script and amount the wallet would sign.
const indexed = (tx, outputIndex) => ({
  ...candidate(tx.getId(), outputIndex),
  satoshis: tx.outs[outputIndex].value,
  script: tx.outs[outputIndex].script.toString('hex'),
});

beforeEach(() => clearVerifiedParents());

describe('verified parent transactions', () => {
  const outputs = [{script: p2pkh(), value: 123456789}, smart({[TOKEN]: '50'})];

  it('uses the same transaction id as the transaction library', () => {
    const tx = transparent(outputs);

    expect(hashTransactionId(tx.toBuffer())).toBe(tx.getId());
  });

  it('decodes a fully transparent parent with the transaction library as before', () => {
    const tx = transparent(outputs);
    const decoded = decodeVerifiedTransaction(tx.getId(), {result: tx.toHex()});

    expect(decoded).toBeInstanceOf(Transaction);
    expect(decoded.toHex()).toBe(tx.toHex());
    expect(decodeVerifiedTransaction(tx.getId(), {result: {hex: tx.toHex().toUpperCase()}}).getId()).toBe(tx.getId());
    expect(() => decodeVerifiedTransaction(Buffer.alloc(32, 1).toString('hex'), {result: tx.toHex()}))
      .toThrow(MISMATCH);
  });

  it.each([
    ['a shielded output and value balance', shieldedOutputTail],
    ['shielded spends', shieldedSpendTail],
    ['a JoinSplit', joinSplitTail],
  ])('reads the transparent outputs of a parent with %s', (_name, tail) => {
    const tx = transparent(outputs);
    const {hex, txid} = withTail(tx, tail());
    expect(() => Transaction.fromHex(hex, networks.verus)).toThrow();

    const decoded = decodeVerifiedTransaction(txid, {result: hex});

    expect(decoded.getId()).toBe(txid);
    expect(decoded.toHex()).toBe(hex);
    expect(decoded.ins.map(input => [input.hash.toString('hex'), input.index]))
      .toEqual(tx.ins.map(input => [input.hash.toString('hex'), input.index]));
    expect(decoded.outs.map(output => [output.value, output.script.toString('hex')]))
      .toEqual(tx.outs.map(output => [output.value, output.script.toString('hex')]));
    expect(decodeVerifiedTransaction(txid, {result: {hex: hex.toUpperCase()}}).outs[0].value).toBe(123456789);
  });

  it('rejects shielded bytes that do not hash to the requested transaction', () => {
    const {hex, txid} = withTail(transparent(outputs), shieldedOutputTail());
    const other = withTail(transparent([{script: p2pkh(OTHER), value: 123456789}]), shieldedOutputTail());
    const flipped = hex.slice(0, -2) + '0a';

    expect(() => decodeVerifiedTransaction(other.txid, {result: hex})).toThrow(MISMATCH);
    expect(() => decodeVerifiedTransaction(txid, {result: other.hex})).toThrow(MISMATCH);
    expect(() => decodeVerifiedTransaction(txid, {result: flipped})).toThrow(MISMATCH);
    expect(() => decodeVerifiedTransaction(txid, {result: hex.slice(0, -2)})).toThrow(MISMATCH);
  });

  it('rejects shielded bytes whose transparent part is malformed or truncated', () => {
    const good = withTail(transparent(outputs), shieldedOutputTail()).hex;
    const rejected = hex => expect(() => decodeVerifiedTransaction(idOf(hex), {result: hex})).toThrow(UNVERIFIED);

    rejected(good.slice(0, 200));
    rejected(good.slice(0, 16));
    // Input and output counts beyond the available bytes.
    rejected(good.slice(0, 16) + 'fdffff' + good.slice(18));

    for (const hex of ['', 'nothex', good.slice(1), `${good}0`]) {
      expect(() => decodeVerifiedTransaction(idOf(good), {result: hex})).toThrow(UNVERIFIED);
    }
    expect(() => readShieldedParentTransaction(idOf(good), undefined)).toThrow(UNVERIFIED);
  });

  it('rejects an output amount that cannot be represented exactly', () => {
    const tx = transparent([{script: p2pkh(), value: 1}]);
    const safe = withTail(tx, shieldedOutputTail()).hex;
    const marker = '0100000000000000' + '19' + p2pkh().toString('hex');
    expect(safe.split(marker)).toHaveLength(2);

    const maximum = safe.replace(marker, 'ffffffffffff1f00' + marker.slice(16));
    const excessive = safe.replace(marker, '0000000000002000' + marker.slice(16));

    expect(decodeVerifiedTransaction(idOf(maximum), {result: maximum}).outs[0].value).toBe(Number.MAX_SAFE_INTEGER);
    expect(() => decodeVerifiedTransaction(idOf(excessive), {result: excessive})).toThrow(UNVERIFIED);
  });
});

describe('funding inputs with shielded parents', () => {
  const tx = transparent([{script: p2pkh(), value: 123456789}, smart({[TOKEN]: '50'})]);

  it('binds selected inputs to the transparent outputs of a shielded parent', async () => {
    const {hex, txid} = withTail(tx, shieldedOutputTail());
    const getRawTransaction = serve({[txid]: hex});

    const prevouts = await getFundingPrevouts(SYSTEM, [candidate(txid, 0), candidate(txid, 1)]);
    expect(prevouts.map(input => [input.satoshis, input.script]))
      .toEqual(tx.outs.map(output => [output.value, output.script.toString('hex')]));
    expect(getRawTransaction).toHaveBeenCalledTimes(1);

    // The parent is authenticated once per session.
    await getFundingPrevouts(SYSTEM, [candidate(txid, 1)]);
    expect(getRawTransaction).toHaveBeenCalledTimes(1);

    await expect(getFundingPrevouts(SYSTEM, [candidate(txid, 2)])).rejects.toThrow(/Missing funding output/);
  });

  it('rejects a shielded parent substituted by the server', async () => {
    const {txid} = withTail(tx, shieldedOutputTail());
    const forged = withTail(transparent([{script: p2pkh(), value: 987654321}]), shieldedOutputTail());
    serve({[txid]: forged.hex});

    await expect(getFundingPrevouts(SYSTEM, [candidate(txid)])).rejects.toThrow(MISMATCH);
  });

  it('counts identity funds received from a shielded transaction', async () => {
    const subject = {address: SOURCE, txid: Buffer.alloc(32, 5).toString('hex'), vout: 0};
    const {hex, txid} = withTail(tx, shieldedOutputTail());
    const endpoint = {
      getAddressMempool: jest.fn().mockResolvedValue({result: []}),
      getAddressUtxos: jest.fn().mockResolvedValue({result: [
        {txid, outputIndex: 0, height: 10, isspendable: true},
        {txid, outputIndex: 1, height: 10, isspendable: true},
      ]}),
      getRawTransaction: jest.fn().mockResolvedValue({result: hex}),
    };

    const funds = await readIdentityFunds({endpoint, systemId: SYSTEM, subject, call: task => task()});

    expect(funds.balances.get(SYSTEM).toFixed()).toBe('123456789');
    expect(funds.balances.get(TOKEN).toFixed()).toBe('50');
    expect(funds.utxos.map(input => input.script)).toEqual(tx.outs.map(output => output.script.toString('hex')));
  });
});

describe('session cache of verified parents', () => {
  it('fetches each parent once and evicts the oldest entry', async () => {
    const fetch = jest.fn(async txids => txids.map(txid => ({txid})));

    expect([...(await getVerifiedParents('a', ['1', '2', '1'], fetch)).keys()]).toEqual(['1', '2']);
    await getVerifiedParents('a', ['2', '3'], fetch);
    await getVerifiedParents('b', ['1'], fetch);
    expect(fetch.mock.calls.map(call => call[0])).toEqual([['1', '2'], ['3'], ['1']]);

    const many = Array.from({length: 500}, (_, index) => `n${index}`);
    await getVerifiedParents('a', many, fetch);
    fetch.mockClear();
    await getVerifiedParents('a', ['1', 'n499'], fetch);
    expect(fetch.mock.calls).toEqual([[['1']]]);
  });

  it('does not keep a parent that failed verification', async () => {
    await expect(getVerifiedParents('a', ['1'], async () => { throw new Error(MISMATCH); })).rejects.toThrow(MISMATCH);
    const fetch = jest.fn(async () => [{}]);
    await getVerifiedParents('a', ['1'], fetch);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('funding inputs bound to the signed script and amount', () => {
  const PLAIN = {anySpendableOutput: true};
  const p2pk = {
    script: Buffer.concat([Buffer.from([33]), KEY.getPublicKeyBuffer(), Buffer.from([0xac])]),
    value: 40000,
  };
  const parent = transparent([stakeguard(), shared(), p2pk, {script: p2pkh(), value: 60000}, smart({[TOKEN]: '9'})]);
  const candidates = () => parent.outs.map((_, index) => indexed(parent, index));

  it('reads amounts from the signed script without fetching the parent', () => {
    const getRawTransaction = serve({});
    const verified = getSignedFundingUtxos(SYSTEM, candidates(), SOURCE, PLAIN);

    // The index reported 999 of the token on every output.
    expect(verified.map(input => input.currencyvalues))
      .toEqual([{}, {[TOKEN]: '0.0000005'}, {}, {}, {[TOKEN]: '0.00000009'}]);
    expect(verified.every(input => input.address === SOURCE)).toBe(true);
    expect(getRawTransaction).not.toHaveBeenCalled();
  });

  it('keeps the strict single-owner rules for identity funding', () => {
    const [guarded, multiple, ...simple] = candidates();

    expect(() => getSignedFundingUtxos(SYSTEM, [guarded], SOURCE)).toThrow(/unsupported output type/);
    expect(() => getSignedFundingUtxos(SYSTEM, [multiple], SOURCE)).toThrow(/unsupported signing conditions/);
    expect(() => getSignedFundingUtxos(SYSTEM, [guarded], SOURCE, {anySpendableOutput: 1}))
      .toThrow(/unsupported output type/);
    expect(getSignedFundingUtxos(SYSTEM, simple, SOURCE, PLAIN)).toEqual(getSignedFundingUtxos(SYSTEM, simple, SOURCE));
  });

  it('still binds every ordinary input to the payer and to supported scripts', () => {
    const foreign = transparent([
      {script: p2pkh(OTHER), value: 60000},
      smart({[TOKEN]: '9'}, OTHER),
      {script: Buffer.from('a914' + '11'.repeat(20) + '87', 'hex'), value: 5},
    ]);
    const at = index => [indexed(foreign, index)];

    expect(() => getSignedFundingUtxos(SYSTEM, at(0), SOURCE, PLAIN)).toThrow(/destination/);
    expect(() => getSignedFundingUtxos(SYSTEM, at(1), SOURCE, PLAIN)).toThrow(/destination/);
    expect(() => getSignedFundingUtxos(SYSTEM, at(2), SOURCE, PLAIN)).toThrow(/Unsupported output type/);
    expect(getSignedFundingUtxos(SYSTEM, at(0), OTHER, PLAIN)).toHaveLength(1);
    expect(() => getSignedFundingUtxos(SYSTEM, [{...at(0)[0], satoshis: '60000'}], OTHER, PLAIN))
      .toThrow('Invalid funding input amount.');
  });

  it('refuses a smart output older than version 3, whose amount no signature protects', () => {
    const legacy = part => edit(smart({[TOKEN]: '9'}), parsed => { parsed[part].version = new BN(2); });

    for (const part of ['masterOptCC', 'paramsOptCC']) {
      const input = indexed(transparent([legacy(part)]), 0);

      expect(() => getSignedFundingUtxos(SYSTEM, [input], SOURCE, PLAIN)).toThrow(/pre-V3/);
      expect(() => getSignedFundingUtxos(SYSTEM, [input], SOURCE)).toThrow(/unsupported signing conditions/);
    }
  });
});
