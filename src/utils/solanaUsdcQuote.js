import {ERC20} from './constants/intervalConstants';

const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const contract = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
const sourceChain = 'solana:mainnet';
const destinationChain = 'evm:1';
const endpoint = 'https://www.bitpont.com/api/v1/agent/bridge/quote';
const route = '/bridge/solana/usdc/ethereum/usdc/';
export const reviewUrl = 'https://www.bitpont.com' + route + '#bridgeTicket';

const isUsdc = coin =>
  coin?.id === 'USDC' && !coin.testnet && coin.proto === 'erc20' &&
  coin.system_id === '.eth' && coin.decimals === 6 &&
  typeof coin.currency_id === 'string' && coin.currency_id.toLowerCase() === contract;

export const canReceiveEthereumUsdc = (active, selected, wallet, addresses) =>
  isUsdc(active) && isUsdc(selected) && wallet?.id === 'MAIN_WALLET' &&
  wallet.channel === ERC20 && addresses.length === 1 &&
  /^0x(?!0{40}$)[a-f0-9]{40}$/i.test(addresses[0]);

// Never round a source amount or treat an invoice amount as the bridge input.
export function usdcUnits(input) {
  if (!/^\d{1,9}([.,]\d{1,6})?$/.test(input)) return null;
  const [whole, fraction = ''] = input.split(/[.,]/);
  return (whole + fraction.padEnd(6, '0')).replace(/^0+/, '') || null;
}

const validUnits = value =>
  typeof value === 'string' && /^[1-9]\d{0,14}$/.test(value);

const display = units => {
  const digits = units.padStart(7, '0');
  return (digits.slice(0, -6) + '.' + digits.slice(-6)).replace(/\.?0+$/, '');
};

function matches(asset, chain, address) {
  return asset?.chainId === chain && asset.address === address &&
    asset.symbol === 'USDC' && asset.decimals === 6 && asset.isVerified === true;
}

export async function getSolanaUsdcQuote(amount, signal) {
  if (!validUnits(amount)) throw new Error('Invalid USDC amount');
  const requestedAt = Date.now();
  const response = await fetch(endpoint, {
    method: 'POST',
    credentials: 'omit',
    redirect: 'error',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      sourceChain, destinationChain, from: mint, to: contract, amount, slippageBps: 50,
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
      data.provider !== 'debridge' || data.reviewUrl !== route || data.amount !== amount ||
      data.executable !== false || data.submitted !== false || data.warning != null ||
      !matches(data.source, sourceChain, mint) ||
      !matches(data.destination, destinationChain, contract) ||
      !validUnits(data.outAmount) || !validUnits(data.minOut) ||
      Number(data.minOut) > Number(data.outAmount) ||
      lifetime > 60000 || now < requestedAt || expiresAt <= now + 5000 ||
      data.additionalSourceFee != null ||
      fee?.state !== 'quoted' || fee.chainId !== sourceChain ||
      fee.sourceAsset !== mint || fee.basis !== 'source-input' ||
      fee.bps !== 40 || !validUnits(fee.expectedBaseUnits) ||
      Number(fee.expectedBaseUnits) !== Math.floor(Number(amount) / 250)) {
    throw new Error('Unexpected quote');
  }

  return {
    estimate: display(data.outAmount),
    minimum: display(data.minOut),
    fee: display(fee.expectedBaseUnits),
    expiresAt,
  };
}
