import {address, networks, smarttxs, Transaction} from '@bitgo/utxo-lib';
import {
  BigNumber as BN,
  DEST_ETH,
  DEST_PKH,
  FLAG_DEST_AUX,
  FLAG_DEST_GATEWAY,
  OptCCParams,
  ReserveTransfer,
  TransferDestination,
  compile,
  decompile,
  fromBase58Check,
  toBase58Check,
} from 'verus-typescript-primitives';
import {preflightCurrencyTransfer} from '../../api/channels/vrpc/requests/preflight';
import {getAddressBalances} from '../../api/channels/vrpc/requests/getAddressBalances';
import {getSpendableUtxos} from '../../api/channels/vrpc/requests/getAddressUtxos';
import VrpcProvider from '../../vrpc/vrpcInterface';
import {getInfo} from '../../api/channels/vrpc/requests/getInfo';
import {fundRawTransaction} from '../../api/channels/vrpc/requests/fundRawTransaction';
import {getSendCurrencyTransaction} from '../../api/channels/vrpc/requests/getSendCurrencyTransaction';
import {estimateConversion} from '../../api/channels/vrpc/requests/estimateConversion';
import {getCurrency} from '../../api/channels/verusid/callCreators';

jest.mock('../../api/channels/vrpc/requests/getAddressBalances', () => ({getAddressBalances: jest.fn()}));
jest.mock('../../api/channels/vrpc/requests/getAddressUtxos', () => ({
  ...jest.requireActual('../../api/channels/vrpc/requests/getAddressUtxos'),
  getAddressUtxos: jest.fn(),
  getSpendableUtxos: jest.fn(),
}));
jest.mock('../../api/channels/vrpc/requests/getInfo', () => ({getInfo: jest.fn()}));
jest.mock('../../api/channels/vrpc/requests/fundRawTransaction', () => ({fundRawTransaction: jest.fn()}));
jest.mock('../../api/channels/vrpc/requests/getSendCurrencyTransaction', () => ({
  // Keep the real parent fee constant so balance checks see a real fee.
  SEND_CURRENCY_PARENT_FEE: jest.requireActual('../../api/channels/vrpc/requests/getSendCurrencyTransaction').SEND_CURRENCY_PARENT_FEE,
  getSendCurrencyTransaction: jest.fn(),
}));
jest.mock('../../api/channels/vrpc/requests/estimateConversion', () => ({estimateConversion: jest.fn()}));
jest.mock('../../api/channels/verusid/callCreators', () => ({getCurrency: jest.fn(), getIdentity: jest.fn()}));
jest.mock('../../CoinData/CoinData', () => ({getSystemNameFromSystemId: value => value}));
jest.mock('../../vrpc/vrpcInterface', () => ({
  __esModule: true,
  default: {isSystemIdActivated: () => false, getEndpoint: jest.fn()},
}));
jest.mock('../../../store', () => ({__esModule: true, default: {getState: jest.fn()}}));

const SYSTEM = 'i5w5MuNik5NtLcYmNzcvaoixooEebB6MGV';
const REMOTE = 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq';
const GATEWAY = 'i9nwxtKuVYX4MSbeULLiK2ttVi6rUEhh4X';
const CONVERTER = 'iECDGNNufPkSa9aHfbnQUjvhRN6YGR8eKM';
const TOKEN = 'iQP7TeWNDNsF7aaaCkQzNyS4jDjdKncNWf';
const ZERO_CODE = 'i3UXS5QPRQGNRDDqVnyWTnmFCTHDbzmsYk';
const SOURCE = 'RTqQe58LSj2yr5CrwYFwcsAQ1edQwmrkUU';
const REFUND = 'R9J8E2no2HVjQmzX6Ntes2ShSGcn7WiRcx';
const TAG = toBase58Check(Buffer.alloc(20, 8), 137);
const OTHER_TAG = toBase58Check(Buffer.alloc(20, 9), 137);
const CHANNEL = `vrpc.${SOURCE}.${SYSTEM}`;
const COIN = {id: 'VRSC', system_id: SYSTEM};
const ACCOUNT = {id: 'test', keys: {VRSC: {[CHANNEL]: {addresses: [SOURCE]}}}};
const parent = new Transaction(networks.verus);
parent.addInput(Buffer.alloc(32, 1), 0);
parent.addOutput(address.toOutputScript(SOURCE, networks.verus), 500000000);
const getRawTransaction = jest.fn();
const INPUT = {
  txid: parent.getId(), outputIndex: 0, satoshis: 500000000,
  script: address.toOutputScript(SOURCE, networks.verus).toString('hex'),
  isspendable: true,
};
const pkh = value => new TransferDestination({type: DEST_PKH, destinationBytes: fromBase58Check(value).hash});
const definitions = {
  [SYSTEM]: {options: 256, systemid: SYSTEM, launchsystemid: SYSTEM},
  [REMOTE]: {options: 256, systemid: REMOTE, launchsystemid: SYSTEM},
  [GATEWAY]: {options: 128, systemid: SYSTEM, gatewayid: GATEWAY, gatewayconverterid: CONVERTER},
  [CONVERTER]: {options: 1, systemid: SYSTEM, launchsystemid: SYSTEM, currencies: [SYSTEM, GATEWAY]},
  [TOKEN]: {options: 32, systemid: SYSTEM, launchsystemid: SYSTEM},
};

const makeOutput = kind => ({
  currency: SYSTEM,
  satoshis: '100000000',
  ...(kind === 'gateway' ? {
    exportto: GATEWAY, convertto: GATEWAY, via: CONVERTER,
    address: new TransferDestination({type: DEST_ETH, destinationBytes: Buffer.alloc(20, 1)}),
  } : kind === 'preconvert' ? {
    exportto: SYSTEM, convertto: CONVERTER, preconvert: true,
    address: pkh(SOURCE), refundto: pkh(REFUND),
  } : {exportto: REMOTE, address: pkh(SOURCE)}),
});

// Fixed protocol fixtures are independent of the RPC candidate being validated.
const makeTransaction = (output, kind, principal) => {
  const gateway = kind === 'gateway';
  const destination = new TransferDestination({
    type: output.address.type.or(FLAG_DEST_AUX).or(gateway ? FLAG_DEST_GATEWAY : new BN(0)),
    destinationBytes: output.address.destinationBytes,
    auxDests: [output.refundto || pkh(SOURCE)],
    ...(gateway ? {gatewayID: GATEWAY, gatewayCode: ZERO_CODE, fees: new BN(30000)} : {}),
  });
  const hex = smarttxs.createUnfundedCurrencyTransfer(SYSTEM, [{
    currency: SYSTEM, satoshis: principal, address: destination,
    convertto: output.convertto, via: output.via, preconvert: output.preconvert,
    ...(kind === 'direct' ? {exportto: REMOTE, bridgeid: REMOTE} : {}),
    feecurrency: SYSTEM, feesatoshis: '20000',
  }], networks.verus, 200);
  const tx = Transaction.fromHex(hex, networks.verus);
  if (output.vdxftag) {
    const chunks = decompile(tx.outs[0].script);
    // Independent protocol fixture: v3, EVAL_NONE, 1-of-1 master with one TYPE_INDEX.
    chunks[0] = Buffer.from('04030001011505' + fromBase58Check(output.vdxftag).hash.toString('hex'), 'hex');
    tx.outs[0].script = compile(chunks);
  }
  tx.outs[0].value = Number(principal) + (gateway ? 50000 : 20000);
  return tx.toHex();
};

const rewriteTransfer = (hex, mutate) => {
  const tx = Transaction.fromHex(hex, networks.verus);
  const chunks = decompile(tx.outs[0].script);
  const params = OptCCParams.fromChunk(chunks[2]);
  const transfer = new ReserveTransfer();
  transfer.fromBuffer(params.vData[0]);
  mutate(transfer);
  params.vData[0] = transfer.toBuffer();
  chunks[2] = params.toChunk();
  tx.outs[0].script = compile(chunks);
  return tx.toHex();
};

const prepareRpc = (kind, mutate, outputOverrides = {}) => {
  const output = {...makeOutput(kind), ...outputOverrides};
  const quote = makeTransaction(output, kind, '0');
  let candidate = makeTransaction(output, kind, output.satoshis);
  if (mutate) candidate = rewriteTransfer(candidate, mutate);
  getSendCurrencyTransaction.mockImplementation(async (_system, _currency, amount) => ({
    result: {
      hextx: amount === 0 ? quote : candidate,
      outputtotals: {[SYSTEM]: kind === 'gateway' ? 0.0005 : 0.0002},
    },
  }));
  return output;
};

describe('RPC currency transfer intent validation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    getCurrency.mockImplementation(async (_system, id) => ({
      result: {currencyid: id, fullyqualifiedname: id, ...definitions[id]},
    }));
    getInfo.mockResolvedValue({result: {longestchain: 100}});
    getAddressBalances.mockResolvedValue({result: {currencybalance: {[SYSTEM]: 5}}});
    getRawTransaction.mockResolvedValue({result: parent.toHex()});
    VrpcProvider.getEndpoint.mockReturnValue({
      requestMany: async requests => Promise.all(requests.map(request => getRawTransaction(...request.getParams()))),
    });
    getSpendableUtxos.mockResolvedValue([INPUT]);
    estimateConversion.mockResolvedValue({result: {outputcurrencyid: GATEWAY, estimatedcurrencyout: 1}});
    fundRawTransaction.mockImplementation(async (_system, hex) => {
      const tx = Transaction.fromHex(hex, networks.verus);
      tx.addInput(Buffer.from(INPUT.txid, 'hex').reverse(), INPUT.outputIndex);
      tx.addOutput(address.toOutputScript(SOURCE, networks.verus), INPUT.satoshis - tx.outs[0].value - 10000);
      return {result: {hex: tx.toHex()}};
    });
  });

  afterEach(() => jest.restoreAllMocks());

  it('rejects a currency lookup that substitutes an explicitly requested ID', async () => {
    const output = prepareRpc('gateway');
    getCurrency.mockResolvedValueOnce({
      result: {currencyid: REMOTE, fullyqualifiedname: REMOTE, ...definitions[REMOTE]},
    });

    const result = await preflightCurrencyTransfer(COIN, CHANNEL, ACCOUNT, output);

    expect(result).toEqual({err: true, result: 'Currency definition does not match the requested currency.'});
    expect(getSendCurrencyTransaction).not.toHaveBeenCalled();
    expect(fundRawTransaction).not.toHaveBeenCalled();
  });

  it.each(['gateway', 'direct'])('validates and funds the approved %s transfer', async kind => {
    const output = prepareRpc(kind);
    const result = await preflightCurrencyTransfer(COIN, CHANNEL, ACCOUNT, output);

    expect(result).toMatchObject({err: false, result: {validation: {valid: true, sent: {[SYSTEM]: '100000000'}}}});
    expect(fundRawTransaction).toHaveBeenCalledTimes(1);
    expect(getSendCurrencyTransaction.mock.calls.map(call => call[2])).toEqual([0, 1]);
    for (const call of getSendCurrencyTransaction.mock.calls) {
      expect(call[10]).toMatchObject({refundto: SOURCE});
    }
  });

  it.each(['gateway', 'direct', 'preconvert'])('validates and funds the approved tagged %s invoice payment', async kind => {
    const output = prepareRpc(kind, undefined, {vdxftag: TAG});
    const result = await preflightCurrencyTransfer(COIN, CHANNEL, ACCOUNT, output);

    expect(result).toMatchObject({err: false, result: {
      output: {vdxftag: TAG}, validation: {valid: true, sent: {[SYSTEM]: '100000000'}},
    }});
    expect(fundRawTransaction).toHaveBeenCalledTimes(1);
    expect(getCurrency.mock.calls.every(call => call[1] !== TAG)).toBe(true);
    expect(getSendCurrencyTransaction.mock.calls.map(call => call[2])).toEqual([0, 1]);
    expect(getSendCurrencyTransaction.mock.calls.map(call => call[9])).toEqual([TAG, TAG]);
    const tx = Transaction.fromHex(result.result.hex, networks.verus);
    expect(decompile(tx.outs[0].script)[0].toString('hex')).toBe(
      '04030001011505' + fromBase58Check(TAG).hash.toString('hex'),
    );
  });

  it.each([['native', SYSTEM], ['token', TOKEN]])('preserves a tagged %s invoice through local construction and funding', async (_, currency) => {
    const output = {currency, satoshis: '100000000', address: pkh(REFUND), vdxftag: TAG};
    if (currency === TOKEN) {
      const tokenTx = Transaction.fromHex(smarttxs.createUnfundedCurrencyTransfer(SYSTEM, [{
        currency: TOKEN, satoshis: output.satoshis, address: pkh(SOURCE),
      }], networks.verus, 200), networks.verus);
      tokenTx.addInput(Buffer.alloc(32, 2), 0);
      getRawTransaction.mockImplementation(async txid => ({
        result: txid === tokenTx.getId() ? tokenTx.toHex() : parent.toHex(),
      }));
      const tokenInput = {
        ...INPUT, txid: tokenTx.getId(), satoshis: tokenTx.outs[0].value,
        script: tokenTx.outs[0].script.toString('hex'),
      };
      getSpendableUtxos.mockResolvedValue([INPUT, tokenInput]);
      const fund = fundRawTransaction.getMockImplementation();
      fundRawTransaction.mockImplementation(async (...args) => {
        const response = await fund(...args);
        const tx = Transaction.fromHex(response.result.hex, networks.verus);
        tx.addInput(Buffer.from(tokenInput.txid, 'hex').reverse(), tokenInput.outputIndex);
        response.result.hex = tx.toHex();
        return response;
      });
    }

    const result = await preflightCurrencyTransfer(COIN, CHANNEL, ACCOUNT, output);

    expect(result).toMatchObject({err: false, result: {
      output: {vdxftag: TAG}, validation: {valid: true, sent: {[currency]: output.satoshis}},
    }});
    expect(getSendCurrencyTransaction).not.toHaveBeenCalled();
    const tx = Transaction.fromHex(result.result.hex, networks.verus);
    const chunks = decompile(tx.outs[0].script);
    expect(chunks[0].toString('hex')).toBe('04030001011505' + fromBase58Check(TAG).hash.toString('hex'));
    const payment = OptCCParams.fromChunk(chunks[2]);
    expect(payment.destinations[0].type.eq(DEST_PKH)).toBe(true);
    expect(payment.destinations[0].data.toBuffer()).toEqual(fromBase58Check(REFUND).hash);
  });

  it.each(['', 'vrsc::invoice.payment', SOURCE])('rejects an unresolved or malformed tag (%s) before RPC lookups', async vdxftag => {
    const output = {...prepareRpc('gateway'), vdxftag};

    const result = await preflightCurrencyTransfer(COIN, CHANNEL, ACCOUNT, output);

    expect(result).toEqual({err: true, result: 'Transaction VDXF tag must be a valid X-address.'});
    expect(getCurrency).not.toHaveBeenCalled();
    expect(getSendCurrencyTransaction).not.toHaveBeenCalled();
    expect(fundRawTransaction).not.toHaveBeenCalled();
  });

  it('still rejects a substituted gateway route on a tagged invoice payment', async () => {
    const output = prepareRpc('gateway', transfer => {
      transfer.transferDestination.gatewayID = REMOTE;
    }, {vdxftag: TAG});

    const result = await preflightCurrencyTransfer(COIN, CHANNEL, ACCOUNT, output);

    expect(result.err).toBe(true);
    expect(result.result).toMatch(/match/i);
    expect(fundRawTransaction).not.toHaveBeenCalled();
  });

  it.each([
    ['missing', TAG, undefined],
    ['substituted', TAG, OTHER_TAG],
    ['unexpected', undefined, TAG],
  ])('rejects an RPC candidate with a %s invoice tag before funding', async (_, approvedTag, candidateTag) => {
    const output = prepareRpc('gateway', undefined, approvedTag ? {vdxftag: approvedTag} : {});
    const quote = getSendCurrencyTransaction.getMockImplementation();
    getSendCurrencyTransaction.mockImplementation(async (...args) => {
      const response = await quote(...args);
      if (args[2] !== 0) {
        response.result.hextx = makeTransaction({...output, vdxftag: candidateTag}, 'gateway', output.satoshis);
      }
      return response;
    });

    const result = await preflightCurrencyTransfer(COIN, CHANNEL, ACCOUNT, output);

    expect(result.err).toBe(true);
    expect(fundRawTransaction).not.toHaveBeenCalled();
  });

  it('rejects an invoice tag changed during funding', async () => {
    const output = prepareRpc('gateway', undefined, {vdxftag: TAG});
    const fund = fundRawTransaction.getMockImplementation();
    fundRawTransaction.mockImplementation(async (...args) => {
      const response = await fund(...args);
      const tx = Transaction.fromHex(response.result.hex, networks.verus);
      const chunks = decompile(tx.outs[0].script);
      chunks[0] = Buffer.from('04030001011505' + fromBase58Check(OTHER_TAG).hash.toString('hex'), 'hex');
      tx.outs[0].script = compile(chunks);
      response.result.hex = tx.toHex();
      return response;
    });

    const result = await preflightCurrencyTransfer(COIN, CHANNEL, ACCOUNT, output);

    expect(result.err).toBe(true);
    expect(result.result).toMatch(/does not match unfunded component/i);
    expect(fundRawTransaction).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['conversion target', transfer => {transfer.secondReserveID = REMOTE;}],
    ['gateway route', transfer => {transfer.transferDestination.gatewayID = REMOTE;}],
    ['refund address', transfer => {transfer.transferDestination.auxDests[0] = pkh(REFUND);}],
    ['fee split with unchanged total', transfer => {
      transfer.feeAmount = transfer.feeAmount.addn(1);
      transfer.transferDestination.fees = transfer.transferDestination.fees.subn(1);
    }],
  ])('rejects a substituted %s before funding', async (_name, mutate) => {
    const result = await preflightCurrencyTransfer(COIN, CHANNEL, ACCOUNT, prepareRpc('gateway', mutate));

    expect(result.err).toBe(true);
    expect(result.result).toMatch(/match/i);
    expect(getSendCurrencyTransaction.mock.calls.map(call => call[2])).toEqual([0, 1]);
    expect(fundRawTransaction).not.toHaveBeenCalled();
  });

  it('rejects an explicit fee total that differs from the independent quote', async () => {
    const output = {...prepareRpc('gateway'), feesatoshis: '49999'};
    const result = await preflightCurrencyTransfer(COIN, CHANNEL, ACCOUNT, output);

    expect(result.err).toBe(true);
    expect(result.result).toMatch(/fee/i);
    expect(getSendCurrencyTransaction.mock.calls.map(call => call[2])).toEqual([0]);
    expect(fundRawTransaction).not.toHaveBeenCalled();
  });

  it('reads amounts from the signed script and fetches no previous transaction', async () => {
    // The index reports a reserve balance that the plain script does not carry.
    getSpendableUtxos.mockResolvedValue([{...INPUT, currencyvalues: {[TOKEN]: '1'}}]);

    const result = await preflightCurrencyTransfer(COIN, CHANNEL, ACCOUNT, prepareRpc('gateway'));

    expect(result.err).toBe(false);
    expect(result.result.inputs).toEqual([expect.objectContaining({satoshis: INPUT.satoshis, currencyvalues: {}})]);
    expect(result.result.validation.in).toEqual({[SYSTEM]: String(INPUT.satoshis)});
    expect(getRawTransaction).not.toHaveBeenCalled();
  });

  it('rejects change short of the approved parent fee even when the recipient output matches', async () => {
    const fund = fundRawTransaction.getMockImplementation();
    fundRawTransaction.mockImplementation(async (...args) => {
      const response = await fund(...args);
      const tx = Transaction.fromHex(response.result.hex, networks.verus);
      tx.outs[1].value -= 1;
      return {result: {hex: tx.toHex()}};
    });

    const result = await preflightCurrencyTransfer(COIN, CHANNEL, ACCOUNT, prepareRpc('gateway'));
    expect(result).toMatchObject({err: true, result: expect.stringMatching(/approved fee/)});
  });

  it('checks the signed script for the funding address even when index metadata names the payer', async () => {
    const otherParent = new Transaction(networks.verus);
    otherParent.addInput(Buffer.alloc(32, 2), 0);
    otherParent.addOutput(address.toOutputScript(REFUND, networks.verus), INPUT.satoshis);
    getSpendableUtxos.mockResolvedValue([{
      ...INPUT, txid: otherParent.getId(), address: SOURCE, script: otherParent.outs[0].script.toString('hex'),
    }]);
    fundRawTransaction.mockImplementation(async (_system, hex) => {
      const tx = Transaction.fromHex(hex, networks.verus);
      tx.addInput(Buffer.from(otherParent.getId(), 'hex').reverse(), 0);
      return {result: {hex: tx.toHex()}};
    });

    const result = await preflightCurrencyTransfer(COIN, CHANNEL, ACCOUNT, prepareRpc('gateway'));
    expect(result).toMatchObject({err: true, result: expect.stringMatching(/destination/)});
  });

  it('still rejects changes introduced during funding after intent validation passes', async () => {
    const output = prepareRpc('gateway');
    const fund = fundRawTransaction.getMockImplementation();
    fundRawTransaction.mockImplementation(async (...args) => {
      const response = await fund(...args);
      response.result.hex = rewriteTransfer(response.result.hex, transfer => {
        transfer.secondReserveID = REMOTE;
      });
      return response;
    });

    const result = await preflightCurrencyTransfer(COIN, CHANNEL, ACCOUNT, output);

    expect(result.err).toBe(true);
    expect(result.result).toMatch(/does not match unfunded component/i);
    expect(fundRawTransaction).toHaveBeenCalledTimes(1);
  });

  it('forwards explicit refund and preconversion to both quote and candidate', async () => {
    const output = prepareRpc('preconvert');
    const result = await preflightCurrencyTransfer(COIN, CHANNEL, ACCOUNT, output);

    expect(result).toMatchObject({err: false, result: {validation: {valid: true}}});
    expect(getSendCurrencyTransaction.mock.calls.map(call => call[2])).toEqual([0, 1]);
    for (const call of getSendCurrencyTransaction.mock.calls) {
      expect(call[10]).toEqual({preconvert: true, refundto: REFUND});
    }
    expect(fundRawTransaction).toHaveBeenCalledTimes(1);
  });
});

// Upstream balance rules for a plain native VRPC send (review I5). Balance is
// 5 VRSC and the parent fee is 0.0001 VRSC (10000 sats) in every case.
describe('RPC native send balance rules', () => {
  const plainSend = satoshis => ({currency: SYSTEM, satoshis, address: pkh(REFUND)});

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    getCurrency.mockImplementation(async (_system, id) => ({
      result: {currencyid: id, fullyqualifiedname: id, ...definitions[id]},
    }));
    getInfo.mockResolvedValue({result: {longestchain: 100}});
    getAddressBalances.mockResolvedValue({result: {currencybalance: {[SYSTEM]: 5}}});
    getSpendableUtxos.mockResolvedValue([INPUT]);
    fundRawTransaction.mockImplementation(async (_system, hex) => {
      const tx = Transaction.fromHex(hex, networks.verus);
      tx.addInput(Buffer.from(INPUT.txid, 'hex').reverse(), INPUT.outputIndex);
      const change = INPUT.satoshis - tx.outs[0].value - 10000;
      if (change > 0) tx.addOutput(address.toOutputScript(SOURCE, networks.verus), change);
      return {result: {hex: tx.toHex()}};
    });
  });

  afterEach(() => jest.restoreAllMocks());

  it('rejects an amount above the balance and prepares nothing', async () => {
    const result = await preflightCurrencyTransfer(COIN, CHANNEL, ACCOUNT, plainSend('600000000'));

    expect(result.err).toBe(true);
    expect(result.result).toMatch(/^Insufficient funds\./);
    expect(fundRawTransaction).not.toHaveBeenCalled();
  });

  it('says how much confirmed funds can be sent when the amount is above them', async () => {
    // 5 VRSC confirmed. The Amount screen may count an incoming payment that
    // still confirms; funding spends confirmed outputs only.
    const result = await preflightCurrencyTransfer(COIN, CHANNEL, ACCOUNT, plainSend('600000000'));

    expect(result.result).toBe(
      `Insufficient funds. You can send up to 5 ${SYSTEM} now. Funds that are not confirmed yet can be sent after the next block.`,
    );
  });

  it('keeps the fee text when the confirmed balance cannot pay the fee', async () => {
    getAddressBalances.mockResolvedValue({result: {currencybalance: {[SYSTEM]: 0.00005}}});
    const result = await preflightCurrencyTransfer(COIN, CHANNEL, ACCOUNT, plainSend('600000000'));

    expect(result.result).toMatch(/^Insufficient funds\. Ensure you have at least 0\.0001 /);
  });

  it('lowers a send of exactly the balance by the fee', async () => {
    const result = await preflightCurrencyTransfer(COIN, CHANNEL, ACCOUNT, plainSend('500000000'));

    expect(result).toMatchObject({err: false, result: {
      submittedsats: '500000000', output: {satoshis: '499990000'},
    }});
  });

  it('lowers an amount inside the fee band by the whole fee', async () => {
    // 4.99995 VRSC: amount fits the balance, amount plus fee does not.
    const result = await preflightCurrencyTransfer(COIN, CHANNEL, ACCOUNT, plainSend('499995000'));

    expect(result).toMatchObject({err: false, result: {
      submittedsats: '499995000', output: {satoshis: '499985000'},
    }});
  });

  it('accepts a payment below 0.00000546', async () => {
    // 0.000001 VRSC: the Verus network has no dust minimum.
    const result = await preflightCurrencyTransfer(COIN, CHANNEL, ACCOUNT, plainSend('100'));

    expect(result).toMatchObject({err: false, result: {output: {satoshis: '100'}}});
    expect(fundRawTransaction).toHaveBeenCalledTimes(1);
  });
});
