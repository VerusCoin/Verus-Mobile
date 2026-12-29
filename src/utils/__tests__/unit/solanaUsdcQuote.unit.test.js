import {
  bnbReviewUrl, canReceiveEthereumStablecoin, getUsdcQuote, receiveShortfall, reviewUrl, usdcUnits,
  usdtReviewUrl,
} from '../../solanaUsdcQuote';

const contract = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const coin = {id: 'USDC', proto: 'erc20', system_id: '.eth', currency_id: contract, decimals: 6};
const wallet = {id: 'MAIN_WALLET', channel: 'erc20'};
const addresses = ['0x' + '1'.repeat(40)];
const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
  jest.restoreAllMocks();
});

test('requires the main Ethereum USDC receive address for USDC', () => {
  expect(canReceiveEthereumStablecoin(coin, coin, wallet, addresses)).toBe(true);
  for (const change of [
    {id: 'USDCWYRE'}, {system_id: 'VRSC'}, {currency_id: addresses[0]},
    {proto: 'vrsc'}, {testnet: true}, {decimals: 18},
  ]) {
    expect(canReceiveEthereumStablecoin({...coin, ...change}, coin, wallet, addresses)).toBe(false);
    expect(canReceiveEthereumStablecoin(coin, {...coin, ...change}, wallet, addresses)).toBe(false);
  }
  expect(canReceiveEthereumStablecoin(coin, coin, {...wallet, channel: 'vrpc'}, addresses)).toBe(false);
  for (const invalid of [[], [null], ['0x' + '0'.repeat(40)], ['name.eth'], addresses.concat(addresses)]) {
    expect(canReceiveEthereumStablecoin(coin, coin, wallet, invalid)).toBe(false);
  }
});

test('accepts exact source units without rounding', () => {
  expect(usdcUnits('0.000001')).toBe('1');
  expect(usdcUnits('100,5')).toBe('100500000');
  for (const value of ['0.000000', '0', '-1', '1e3', '2.0000001', '1,2.3', '1000000000']) {
    expect(usdcUnits(value)).toBeNull();
  }
});

function mockQuote(changes = {}, servedAt = Date.now()) {
  const token = {symbol: 'USDC', decimals: 6, isVerified: true};
  const data = {
    provider: 'debridge',
    source: {...token, chainId: 'solana:mainnet', address: mint},
    destination: {...token, chainId: 'evm:1', address: contract},
    amount: '100000000', outAmount: '99123456', minOut: '99000000',
    reviewUrl: '/bridge/solana/usdc/ethereum/usdc/',
    executable: false, submitted: false, expiresAt: Date.now() + 20000,
    fee: {
      state: 'quoted', chainId: 'solana:mainnet', sourceAsset: mint,
      bps: 40, expectedBaseUnits: '400000', basis: 'source-input',
    },
    ...changes,
  };
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({resource: 'agent.bridgeQuote', state: 'available', servedAt, data}),
  });
}

test('requests an unsigned estimate without wallet or invoice data', async () => {
  mockQuote();
  const result = await getUsdcQuote('100000000');
  expect(result).toMatchObject({estimate: '99.123456', minimum: '99', fee: '0.4'});
  const [url, options] = global.fetch.mock.calls[0];
  expect(url).toBe('https://www.bitpont.com/api/v1/agent/bridge/quote');
  expect(options.credentials).toBe('omit');
  expect(JSON.parse(options.body)).toEqual({
    amount: '100000000', sourceChain: 'solana:mainnet', destinationChain: 'evm:1',
    from: mint, to: contract, slippageBps: 50,
  });
});

test.each([
  {provider: 'other'}, {expiresAt: 0}, {amount: '1'}, {fee: null}, {minOut: '100000000'},
  {outAmount: '1e8'}, {destination: null}, {source: {address: contract}},
  {additionalSourceFee: '1'}, {warning: 'check route'}, {executable: true},
  {submitted: true}, {reviewUrl: 'https://example.org/'},
])('rejects inconsistent quote %j', async changes => {
  mockQuote(changes);
  await expect(getUsdcQuote('100000000')).rejects.toThrow();
});

test('review opens the fixed market form without passing wallet data', () => {
  expect(reviewUrl).toBe('https://www.bitpont.com/bridge/solana/usdc/ethereum/usdc/#bridgeTicket');
});

test.each([-20000, 20000, 120000])('uses server lifetime with a %i ms clock offset', async offset => {
  const servedAt = 1800000000000;
  const localStart = servedAt + offset;
  jest.spyOn(Date, 'now').mockReturnValue(localStart);
  mockQuote({expiresAt: servedAt + 30000}, servedAt);
  const quote = await getUsdcQuote('100000000');
  expect(quote.expiresAt).toBe(localStart + 30000);
});

test.each([null, '1800000000000', 0, 1800000000000.5, 1799999900000, 1800000030000])(
  'rejects a missing, invalid or inconsistent server timestamp %j', async servedAt => {
    jest.spyOn(Date, 'now').mockReturnValue(1800000000000);
    mockQuote({expiresAt: 1800000030000}, servedAt);
    await expect(getUsdcQuote('100000000')).rejects.toThrow();
  },
);

test('rejects a stale reply when the request consumed the useful window', async () => {
  const now = 1800000000000;
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  mockQuote({expiresAt: now + 12000}, now);
  const pending = getUsdcQuote('100000000');
  clock.mockReturnValue(now + 8000);
  await expect(pending).rejects.toThrow();
});


test.each([
  ['100', '99.999999', '0.000001'],
  ['100,5', '100.000001', '0.499999'],
  ['100', '100', '0'],
  ['0.000001', '100.999999', '0'],
  ['999999999.999999', '0.000001', '999999999.999998'],
  ['00001.1', '0.9', '0.2'],
  ['100.0000001', '99', null],
  ['0', '99', null],
  ['1e2', '99', null],
  ['100', '', null],
])('checks a local target of %s against the minimum of %s', (target, minimum, gap) => {
  expect(receiveShortfall(target, minimum)).toBe(gap);
});

const bnbUsdc = '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d';
const bnb = {
  source: {chainId: 'evm:56', address: bnbUsdc, symbol: 'USDC', decimals: 18, isVerified: true},
  amount: '31250001000000000000',
  outAmount: '30210000',
  minOut: '30200000',
  reviewUrl: '/bridge/evm-56/usdc/ethereum/usdc/',
  fee: {
    state: 'quoted', chainId: 'evm:56', sourceAsset: bnbUsdc, bps: 40,
    expectedBaseUnits: '125000004000000000', basis: 'source-input',
  },
};

test('quotes Binance-Peg USDC in 18 decimals and receives Ethereum USDC in six', async () => {
  mockQuote(bnb);
  const quote = await getUsdcQuote(usdcUnits('31.250001'), undefined, 'bnb');
  expect(quote).toMatchObject({estimate: '30.21', minimum: '30.2', fee: '0.125000004'});
  expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({
    amount: bnb.amount, sourceChain: 'evm:56', destinationChain: 'evm:1',
    from: bnbUsdc, to: contract, slippageBps: 50,
  });
  expect(bnbReviewUrl).toBe('https://www.bitpont.com/bridge/evm-56/usdc/ethereum/usdc/#bridgeTicket');
});

test.each([
  {source: {...bnb.source, address: contract}},
  {source: {...bnb.source, chainId: 'evm:1'}},
  {source: {...bnb.source, decimals: 6}},
  {source: {...bnb.source, isVerified: false}},
  {amount: '31250001'},
  {fee: {...bnb.fee, expectedBaseUnits: '125000004000000001'}},
  {fee: {...bnb.fee, chainId: 'solana:mainnet'}},
  {fee: {...bnb.fee, sourceAsset: mint}},
  {additionalSourceFee: {amount: '1', symbol: 'BNB'}},
  {reviewUrl: '/bridge/solana/usdc/ethereum/usdc/'},
])('rejects a mismatched BNB Smart Chain preview %j', async changes => {
  mockQuote({...bnb, ...changes});
  await expect(getUsdcQuote('31250001', undefined, 'bnb')).rejects.toThrow();
});

test('rejects other sources before sending any request', async () => {
  mockQuote();
  await expect(getUsdcQuote('100000000', undefined, 'other')).rejects.toThrow();
  expect(global.fetch).not.toHaveBeenCalled();
});

const usdt = {
  chainId: 'evm:1', address: '0xdac17f958d2ee523a2206206994597c13d831ec7',
  symbol: 'USDT', decimals: 6, isVerified: true,
};
const usdtPath = '/bridge/solana/usdc/ethereum/usdt/';

test('USDT must be the same mainnet token in the account and receive screen', () => {
  const token = {...coin, id: 'USDT', currency_id: usdt.address};
  const allows = (active, selected) => canReceiveEthereumStablecoin(active, selected, wallet, addresses);
  expect(allows(token, token)).toBe(true);
  for (const other of [
    coin, {...token, currency_id: contract}, {...token, id: 'USDTWYRE'},
    {...token, testnet: true}, {...token, system_id: 'VRSC'}, {...token, decimals: 18},
  ]) {
    expect(allows(token, other)).toBe(false);
    expect(allows(other, token)).toBe(false);
  }
});

test('quotes Solana USDC to the fixed Ethereum USDT contract with the fee in USDC', async () => {
  mockQuote({destination: usdt, reviewUrl: usdtPath});
  const result = await getUsdcQuote('100000000', undefined, 'solana', 'USDT');
  expect(result).toMatchObject({estimate: '99.123456', minimum: '99', fee: '0.4'});
  expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({
    amount: '100000000', sourceChain: 'solana:mainnet', destinationChain: 'evm:1',
    from: mint, to: usdt.address, slippageBps: 50,
  });
  expect(usdtReviewUrl).toBe('https://www.bitpont.com/bridge/solana/usdc/ethereum/usdt/#bridgeTicket');
});

test.each([
  {destination: {...usdt, address: contract}},
  {destination: {...usdt, symbol: 'USDC'}},
  {destination: {...usdt, isVerified: false}},
  {destination: {...usdt, decimals: 18}},
  {destination: {...usdt, chainId: 'evm:56'}},
  {reviewUrl: '/bridge/solana/usdc/ethereum/usdc/'},
])('rejects a mismatched USDT destination %j', async changes => {
  mockQuote({destination: usdt, reviewUrl: usdtPath, ...changes});
  await expect(getUsdcQuote('100000000', undefined, 'solana', 'USDT')).rejects.toThrow();
});

test('refuses unsupported pairs before contacting the service', async () => {
  mockQuote();
  await expect(getUsdcQuote('100000000', undefined, 'bnb', 'USDT')).rejects.toThrow();
  await expect(getUsdcQuote('100000000', undefined, 'solana', 'USDT.e')).rejects.toThrow();
  expect(global.fetch).not.toHaveBeenCalled();
});
