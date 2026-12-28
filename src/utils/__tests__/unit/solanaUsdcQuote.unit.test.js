import {
  canReceiveEthereumUsdc, getSolanaUsdcQuote, usdcUnits,
} from '../../solanaUsdcQuote';

const contract = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const coin = {id: 'USDC', proto: 'erc20', system_id: '.eth', currency_id: contract, decimals: 6};
const wallet = {id: 'MAIN_WALLET', channel: 'erc20'};
const addresses = ['0x' + '1'.repeat(40)];
const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
});

test('only the main Ethereum USDC receive address is eligible', () => {
  expect(canReceiveEthereumUsdc(coin, coin, wallet, addresses)).toBe(true);
  for (const change of [
    {id: 'USDCWYRE'}, {system_id: 'VRSC'}, {currency_id: addresses[0]},
    {proto: 'vrsc'}, {testnet: true}, {decimals: 18},
  ]) {
    expect(canReceiveEthereumUsdc({...coin, ...change}, coin, wallet, addresses)).toBe(false);
    expect(canReceiveEthereumUsdc(coin, {...coin, ...change}, wallet, addresses)).toBe(false);
  }
  expect(canReceiveEthereumUsdc(coin, coin, {...wallet, channel: 'vrpc'}, addresses)).toBe(false);
  for (const invalid of [[], [null], ['0x' + '0'.repeat(40)], ['name.eth'], addresses.concat(addresses)]) {
    expect(canReceiveEthereumUsdc(coin, coin, wallet, invalid)).toBe(false);
  }
});

test('accepts exact source units without rounding', () => {
  expect(usdcUnits('0.000001')).toBe('1');
  expect(usdcUnits('100,5')).toBe('100500000');
  for (const value of ['0.000000', '0', '-1', '1e3', '2.0000001', '1,2.3', '1000000000']) {
    expect(usdcUnits(value)).toBeNull();
  }
});

function mockQuote(changes = {}) {
  const token = {symbol: 'USDC', decimals: 6, isVerified: true};
  const data = {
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
    json: async () => ({resource: 'agent.bridgeQuote', state: 'available', data}),
  });
}

test('requests an unsigned estimate without wallet or invoice data', async () => {
  mockQuote();
  const result = await getSolanaUsdcQuote('100000000');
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
  {expiresAt: 0}, {amount: '1'}, {fee: null}, {minOut: '100000000'},
  {outAmount: '1e8'}, {destination: null}, {source: {address: contract}},
  {additionalSourceFee: '1'}, {warning: 'check route'}, {executable: true},
  {submitted: true}, {reviewUrl: 'https://example.org/'},
])('rejects inconsistent quote %j', async changes => {
  mockQuote(changes);
  await expect(getSolanaUsdcQuote('100000000')).rejects.toThrow();
});
