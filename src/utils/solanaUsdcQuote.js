import {ERC20} from './constants/intervalConstants';

const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const contract = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
const tether = '0xdac17f958d2ee523a2206206994597c13d831ec7';
const usdtRoute = '/bridge/solana/usdc/ethereum/usdt/';
export const usdtReviewUrl = 'https://www.bitpont.com' + usdtRoute + '#bridgeTicket';
const bnbUsdc = '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d';
const bnbRoute = '/bridge/evm-56/usdc/ethereum/usdc/';
export const bnbReviewUrl = 'https://www.bitpont.com' + bnbRoute + '#bridgeTicket';
const destinationChain = 'evm:1';
const endpoint = 'https://www.bitpont.com/api/v1/agent/bridge/quote';
const route = '/bridge/solana/usdc/ethereum/usdc/';
export const reviewUrl = 'https://www.bitpont.com' + route + '#bridgeTicket';

const isToken = (coin, symbol, address) =>
  coin?.id === symbol && !coin.testnet && coin.proto === 'erc20' &&
  coin.system_id === '.eth' && coin.decimals === 6 &&
  typeof coin.currency_id === 'string' && coin.currency_id.toLowerCase() === address;

export const canReceiveEthereumStablecoin = (active, selected, wallet, addresses) =>
  ((isToken(active, 'USDC', contract) && isToken(selected, 'USDC', contract)) ||
   (isToken(active, 'USDT', tether) && isToken(selected, 'USDT', tether))) &&
  wallet?.id === 'MAIN_WALLET' &&
  wallet.channel === ERC20 && addresses.length === 1 &&
  /^0x(?!0{40}$)[a-f0-9]{40}$/i.test(addresses[0]);

// Never round a source amount or treat an invoice amount as the bridge input.
export function usdcUnits(input) {
  if (typeof input !== 'string' || !/^\d{1,9}([.,]\d{1,6})?$/.test(input)) return null;
  const [whole, fraction = ''] = input.split(/[.,]/);
  return (whole + fraction.padEnd(6, '0')).replace(/^0+/, '') || null;
}

const validUnits = value =>
  typeof value === 'string' && /^[1-9]\d{0,14}$/.test(value);

const display = (units, decimals = 6) => {
  const digits = units.padStart(decimals + 1, '0');
  return (digits.slice(0, -decimals) + '.' + digits.slice(-decimals)).replace(/\.?0+$/, '');
};

// Both inputs are capped at 15 digits in base units, within safe integer range.
// The target stays on the device and never changes the amount sent for quoting.
export function receiveShortfall(target, minimum) {
  const needed = usdcUnits(target);
  const quotedMinimum = usdcUnits(minimum);
  if (!needed || !quotedMinimum) return null;
  const difference = Number(needed) - Number(quotedMinimum);
  return difference > 0 ? display(String(difference)) : '0';
}

function matches(asset, chain, address, decimals = 6, symbol = 'USDC') {
  return asset?.chainId === chain && asset.address === address &&
    asset.symbol === symbol && asset.decimals === decimals && asset.isVerified === true;
}

export async function getUsdcQuote(units, signal, network = 'solana', receive = 'USDC') {
  const bnb = network === 'bnb';
  const usdt = receive === 'USDT';
  if (!validUnits(units) || (!bnb && network !== 'solana') ||
      (!usdt && receive !== 'USDC') || (bnb && usdt)) {
    throw new Error('Invalid USDC request');
  }
  const to = usdt ? tether : contract;
  const expectedRoute = usdt ? usdtRoute : bnb ? bnbRoute : route;
  const sourceChain = bnb ? 'evm:56' : 'solana:mainnet';
  const from = bnb ? bnbUsdc : mint;
  // Input is always exact micro-USDC. Never coerce 18-decimal amounts to Number.
  const amount = bnb ? units + '000000000000' : units;
  // Four parts per thousand of a 15-digit input still fit in a safe integer.
  const expectedFee = bnb
    ? String(Number(units) * 4) + '000000000'
    : String(Math.floor(Number(units) / 250));
  const requestedAt = Date.now();
  const response = await fetch(endpoint, {
    method: 'POST',
    credentials: 'omit',
    redirect: 'error',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      sourceChain, destinationChain, from, to, amount, slippageBps: 50,
    }),
    signal,
  });

  if (!response.ok || (response.url && response.url !== endpoint)) {
    throw new Error('Quote unavailable');
  }
  const {resource, state, servedAt, data} = await response.json();
  if (!Number.isSafeInteger(servedAt) || servedAt <= 0 ||
      !Number.isSafeInteger(data?.expiresAt)) {
    throw new Error('Invalid quote time');
  }
  // Start the server's validity window before sending, so request latency
  // can only shorten it and a slow device clock never adds extra time.
  const lifetime = data.expiresAt - servedAt;
  const expiresAt = requestedAt + lifetime;
  const fee = data.fee;
  const now = Date.now();
  if (resource !== 'agent.bridgeQuote' || state !== 'available' ||
      data.provider !== 'debridge' || data.reviewUrl !== expectedRoute || data.amount !== amount ||
      data.executable !== false || data.submitted !== false || data.warning != null ||
      !matches(data.source, sourceChain, from, bnb ? 18 : 6) ||
      !matches(data.destination, destinationChain, to, 6, receive) ||
      !validUnits(data.outAmount) || !validUnits(data.minOut) ||
      Number(data.minOut) > Number(data.outAmount) ||
      lifetime > 60000 || now < requestedAt || expiresAt <= now + 5000 ||
      data.additionalSourceFee != null ||
      fee?.state !== 'quoted' || fee.chainId !== sourceChain ||
      fee.sourceAsset !== from || fee.basis !== 'source-input' ||
      fee.bps !== 40 || expectedFee === '0' || fee.expectedBaseUnits !== expectedFee) {
    throw new Error('Unexpected quote');
  }

  return {
    estimate: display(data.outAmount),
    minimum: display(data.minOut),
    fee: display(fee.expectedBaseUnits, bnb ? 18 : 6),
    expiresAt,
  };
}
