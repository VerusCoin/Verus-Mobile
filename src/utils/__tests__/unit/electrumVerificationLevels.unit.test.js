import {address, ECPair, networks, Transaction} from 'bitgo-utxo-lib';
import BigNumber from 'bignumber.js';
import {getParsedTransactionId} from '../../api/channels/electrum/transactionId';
import {electrumRequest, getMerkleRoot, postElectrum} from '../../api/channels/electrum/callCreators';
import {requestPrivKey} from '../../auth/authBox';
import {sendRawTx, txPreflight} from '../../api/channels/electrum/requests/pushTx';
import {clearVerifiedParents} from '../../vrpc/verifiedParentTransaction';

jest.mock('../../api/channels/electrum/callCreators', () => ({
  electrumRequest: jest.fn(),
  postElectrum: jest.fn(),
  getMerkleRoot: jest.fn(),
  getBlockInfo: (...args) => jest.requireActual('../../api/channels/electrum/requests/getBlockInfo').getBlockInfo(...args),
}));

jest.mock('../../auth/authBox', () => ({requestPrivKey: jest.fn()}));
jest.mock('../../../actions/actionCreators', () => ({saveBlockHeader: jest.fn()}));
jest.mock('../../../store/index', () => ({
  getState: () => ({headers: {headers: {}}}),
}));

// The real legacy builder and parser run against local keys. Only the
// Electrum transport is replaced.
const network = networks.ltc;
const wallet = ECPair.makeRandom({network, rng: size => Buffer.alloc(size, 1)});
const recipient = ECPair.makeRandom({network, rng: size => Buffer.alloc(size, 2)}).getAddress();
const source = wallet.getAddress();
const user = {keys: {LTC: {electrum: {addresses: [source]}}}};

const parentOf = (value, index = 0) => {
  const tx = new Transaction(network);
  tx.addInput(Buffer.alloc(32), index);
  tx.addOutput(address.toOutputScript(source, network), value);
  return tx;
};
const previous = parentOf(100000);
const PARENT_TXID = getParsedTransactionId(previous);

const LIST = 'list:50001:t';
const PROOF = 'proof:50001:t';
const LOW = {verifyMerkle: false, verifyTxid: false};
const MID = {verifyMerkle: false, verifyTxid: true};
const HIGH = {verifyMerkle: true, verifyTxid: true};

const coinWith = endpoints => ({id: 'LTC', decimals: 8, fee: 10000, electrum_endpoints: endpoints});
const requests = method => electrumRequest.mock.calls.filter(call => call[1] === method);

let parents;
let unspent;
let headerRoot;

const reviewAndSend = async (coin, level) => {
  const settings = {network, defaultFee: coin.fee, ...level};
  const {result: review} = await txPreflight(coin, user, recipient, BigNumber('0.0005'), settings, 'electrum');
  const sent = await sendRawTx(coin, user, recipient, BigNumber(review.value), {...settings, ...review});

  return {review, sent};
};

beforeEach(() => {
  jest.clearAllMocks();
  clearVerifiedParents();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});

  parents = {[PARENT_TXID]: previous.toHex()};
  unspent = [{tx_hash: PARENT_TXID, tx_pos: 0, value: 100000, height: 5}];
  headerRoot = () => 'root';

  electrumRequest.mockImplementation(async (coin, method, params) => {
    if (method === 'listunspent') {
      return {result: [...unspent], blockHeight: 6, electrumUsed: {ip: 'list', port: '50001', proto: 't'}};
    }
    if (method === 'gettransaction') return {result: parents[params.txid]};
    if (method === 'getblockinfo') return {result: {merkle_root: headerRoot(params.height)}, blockHeight: 6};

    throw new Error(`Unexpected Electrum request ${method}`);
  });
  getMerkleRoot.mockImplementation(async (coin, txid, height) => ({result: {index: 1, height, root: 'root'}}));
  requestPrivKey.mockResolvedValue(wallet.toWIF());
  postElectrum.mockImplementation((_, __, {rawtx}) => Promise.resolve({
    result: getParsedTransactionId(Transaction.fromHex(rawtx, network)),
  }));
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('Electrum UTXO verification levels', () => {
  it('low: skips previous transactions and still builds and sends', async () => {
    const {review, sent} = await reviewAndSend(coinWith([LIST, PROOF]), LOW);

    expect(requests('gettransaction')).toHaveLength(0);
    expect(requests('getblockinfo')).toHaveLength(0);
    expect(getMerkleRoot).not.toHaveBeenCalled();
    expect(review.params.inputs[0]).toMatchObject({verifiedTxid: false, verifiedMerkle: false, value: 100000});
    expect(postElectrum).toHaveBeenCalledTimes(1);
    expect(sent.result).toMatchObject({toAddress: recipient, value: '0.0005', fee: '0.0001', utxoCrossChecked: false});

    const signed = Transaction.fromHex(postElectrum.mock.lastCall[2].rawtx, network);
    expect(signed.outs.map(output => output.value)).toEqual([50000, 40000]);
  });

  it('mid: hashes the previous transaction once and does not fetch it again to send', async () => {
    const {review, sent} = await reviewAndSend(coinWith([LIST]), MID);

    // The payment is rebuilt for signing from a new listing and the parent verified at review.
    expect(requests('listunspent')).toHaveLength(2);
    expect(requests('gettransaction')).toHaveLength(1);
    expect(requests('getblockinfo')).toHaveLength(0);
    expect(getMerkleRoot).not.toHaveBeenCalled();
    expect(review.params.inputs[0]).toMatchObject({verifiedTxid: true, verifiedValueSats: 100000, verifiedMerkle: false});
    expect(sent.result).toMatchObject({value: '0.0005', utxoCrossChecked: false});
  });

  it.each([MID, HIGH])('verifies only the inputs selected for the payment (%j)', async level => {
    // Two further outputs, with their own parents, that the payment does not need.
    for (const index of [1, 2]) {
      const other = parentOf(100000, index);
      parents[getParsedTransactionId(other)] = other.toHex();
      unspent.push({tx_hash: getParsedTransactionId(other), tx_pos: 0, value: 100000, height: 5});
    }

    const {review} = await reviewAndSend(coinWith([LIST, PROOF]), level);

    expect(review.params.inputs).toHaveLength(1);
    expect(requests('gettransaction')).toEqual([
      [expect.anything(), 'gettransaction', {txid: review.params.inputs[0].txid}],
    ]);
    // The proof is repeated when the payment is rebuilt for signing. Parents are not.
    expect(getMerkleRoot).toHaveBeenCalledTimes(level.verifyMerkle ? 2 : 0);
    expect(getMerkleRoot.mock.calls.every(call => call[1] === review.params.inputs[0].txid)).toBe(true);
  });

  it('mid: fails when the previous transaction does not hash to the listed txid', async () => {
    parents[PARENT_TXID] = parentOf(100000, 1).toHex();
    const coin = coinWith([LIST]);

    await expect(
      txPreflight(coin, user, recipient, BigNumber('0.0005'), {network, defaultFee: coin.fee, ...MID}, 'electrum'),
    ).rejects.toThrow('does not match its expected transaction ID');
    expect(postElectrum).not.toHaveBeenCalled();
  });

  it.each([90000, 110000])('mid: fails when the listed value %d differs from the hashed previous output', async value => {
    unspent[0].value = value;
    const coin = coinWith([LIST]);

    await expect(
      txPreflight(coin, user, recipient, BigNumber('0.0005'), {network, defaultFee: coin.fee, ...MID}, 'electrum'),
    ).rejects.toThrow('does not match the hash-verified previous transaction');
  });

  it('high: checks a Merkle proof from another server against the block header', async () => {
    const coin = coinWith([LIST, PROOF]);
    const {review, sent} = await reviewAndSend(coin, HIGH);

    expect(requests('gettransaction')).toHaveLength(1);
    expect(getMerkleRoot).toHaveBeenLastCalledWith(coin, PARENT_TXID, 5, [LIST]);
    expect(review.params.inputs[0]).toMatchObject({verifiedTxid: true, verifiedMerkle: true});
    expect(review.params.utxoVerified).toBe(true);
    expect(sent.result).toMatchObject({value: '0.0005', utxoCrossChecked: true});
  });

  it.each([
    ['only one host is configured', [LIST]],
    ['the second host cannot be reached', [LIST, PROOF]],
  ])('high: still verifies and sends with one server when %s', async (_, endpoints) => {
    getMerkleRoot.mockImplementation(async (coin, txid, height, toSkip) => {
      if (toSkip) throw new Error('No valid server found out of options provided');
      return {result: {index: 1, height, root: 'root'}};
    });

    const {review, sent} = await reviewAndSend(coinWith(endpoints), HIGH);

    expect(review.params.inputs[0]).toMatchObject({verifiedTxid: true, verifiedValueSats: 100000, verifiedMerkle: true});
    expect(postElectrum).toHaveBeenCalledTimes(1);
    expect(sent.result).toMatchObject({value: '0.0005'});
  });

  it('high: replaces a selected input whose proof does not match its header', async () => {
    const other = parentOf(100000, 1);
    const otherId = getParsedTransactionId(other);
    parents[otherId] = other.toHex();
    unspent.push({tx_hash: otherId, tx_pos: 0, value: 100000, height: 7});
    const coin = coinWith([LIST, PROOF]);
    const settings = {network, defaultFee: coin.fee, ...HIGH};

    // Whichever input is selected first fails. The other one then pays.
    let rejectedHeight;
    getMerkleRoot.mockImplementation(async (_, txid, height) => {
      rejectedHeight ??= height;
      return {result: {index: 1, height, root: 'root'}};
    });
    headerRoot = height => (height === rejectedHeight ? 'conflicting-root' : 'root');

    const {result: review} = await txPreflight(coin, user, recipient, BigNumber('0.0005'), settings, 'electrum');
    expect(review.params.inputs).toHaveLength(1);
    expect(review.params.inputs[0]).toMatchObject({verifiedMerkle: true});
    expect(getMerkleRoot).toHaveBeenCalledTimes(2);
    expect(getMerkleRoot.mock.calls[0][1]).not.toBe(getMerkleRoot.mock.calls[1][1]);
  });

  it('high: fails when the header contradicts the proof', async () => {
    headerRoot = () => 'conflicting-root';
    const coin = coinWith([LIST, PROOF]);
    const settings = {network, defaultFee: coin.fee, ...HIGH};

    const review = await txPreflight(coin, user, recipient, BigNumber('0.0005'), settings, 'electrum');
    expect(review.err).toBe(true);
    expect(review.result).toContain('No spendable funds found');

    await expect(sendRawTx(coin, user, recipient, BigNumber('0.0005'), {
      ...settings, toAddress: recipient, fromAddress: source, value: '0.0005', fee: '0.0001',
    })).rejects.toThrow('No spendable funds found');

    expect(requestPrivKey).not.toHaveBeenCalled();
    expect(postElectrum).not.toHaveBeenCalled();
  });
});
