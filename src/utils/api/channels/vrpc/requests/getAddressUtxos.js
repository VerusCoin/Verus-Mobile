import { unpackOutput } from "@bitgo/utxo-lib/dist/src/smart_transactions";
import BigNumber from "bignumber.js";
import { crypto as bcrypto, networks, OptCCParams, script, Transaction } from "@bitgo/utxo-lib";
import { GetAddressMempoolRequest, GetRawTransactionRequest, toBase58Check } from "verus-typescript-primitives";
import { identityOutputAmounts, decodeVerifiedTransaction } from "../../../../identityManagement/identityFunds";
import { satsToCoins } from "../../../../math";
import VrpcProvider from "../../../../vrpc/vrpcInterface"
import { getVerifiedParents } from "../../../../vrpc/verifiedParentTransaction";

export const getAddressUtxos = (systemId, addresses, includeFriendlyNames) => {
  return VrpcProvider.getEndpoint(systemId).getAddressUtxos({
    addresses,
    friendlynames: includeFriendlyNames,
  });
}

export const getSpendableUtxos = async (systemId, currency, addresses) => {
  const response = await getAddressUtxos(systemId, addresses);
  if (response.error) throw new Error(response.error.message);

  // The address index returns all currencies together, including native fee inputs.
  const currencies = new Set(Array.isArray(currency) ? currency : [currency]);
  return response.result.filter(input => {
    if (!input.isspendable) return false;
    if (input.satoshis == 0 && !Object.keys(input.currencyvalues || {}).some(id => currencies.has(id))) {
      return false;
    }

    try {
      unpackOutput({value: input.satoshis, script: Buffer.from(input.script, 'hex')}, systemId, true);
      return true;
    } catch (error) {
      console.warn(error.message);
      return false;
    }
  });
};

/** Match funding candidates to the transaction's actual inputs, in signing order. */
export const getUsedUtxos = (txHex, candidates) => {
  const tx = Transaction.fromHex(txHex, networks.verus);

  return tx.ins.map(input => {
    const txid = Buffer.from(input.hash).reverse().toString('hex');
    const found = candidates.find(utxo => utxo.txid === txid && utxo.outputIndex === input.index);
    if (!found) throw new Error(`Cannot find transaction input ${txid}:${input.index}`);

    return found;
  });
};

// Group transactions into one RPC batch, fetching each only once per session.
const getFundingParents = (systemId, parentIds) => getVerifiedParents(
  systemId,
  parentIds,
  async txids => {
    const responses = await VrpcProvider.getEndpoint(systemId).requestMany(
      txids.map(txid => new GetRawTransactionRequest(systemId, txid, 0)),
    );

    return txids.map((txid, i) => decodeVerifiedTransaction(txid, responses[i]));
  },
);

/** Read the real script and native amount for each selected outpoint. */
export const getFundingPrevouts = async (systemId, candidates) => {
  const parents = await getFundingParents(systemId, candidates.map(input => input.txid));
  const outpoints = new Set();

  return candidates.map(candidate => {
    const outpoint = `${candidate.txid}:${candidate.outputIndex}`;
    if (outpoints.has(outpoint)) throw new Error('Duplicate funding input.');
    outpoints.add(outpoint);

    const output = parents.get(candidate.txid).outs[candidate.outputIndex];
    if (!output) throw new Error(`Missing funding output ${outpoint}`);

    return {
      ...candidate,
      script: output.script.toString('hex'),
      satoshis: output.value,
    };
  });
};

const R_ADDRESS = 60;
const I_ADDRESS = 102;

/** Addresses named by an output that the ordinary send filter accepts. */
const outputAddresses = (output, unpacked) => {
  const bytes = output.script;

  // A bare public key has no address in its script.
  if (unpacked.type === 'pubkey') {
    return [toBase58Check(bcrypto.hash160(script.decompile(bytes)[0]), R_ADDRESS)];
  }

  if (!unpacked.master) return unpacked.destinations;

  const addresses = [];
  script.decompile(bytes).forEach((chunk, index) => {
    if (index % 2 !== 0) return;

    for (const destination of OptCCParams.fromChunk(chunk).destinations) {
      const data = destination.destinationBytes;
      if (destination.destType === 1) addresses.push(toBase58Check(bcrypto.hash160(data), R_ADDRESS));
      else if (destination.destType === 2) addresses.push(toBase58Check(data, R_ADDRESS));
      else if (destination.destType === 4) addresses.push(toBase58Check(data, I_ADDRESS));
    }
  });

  return addresses;
};

/**
 * Amounts of an ordinary spend. Every output type the send filter accepts is
 * allowed, including stake guards and outputs with several destinations.
 */
const spendableOutputAmounts = (output, systemId, source) => {
  const unpacked = unpackOutput(output, systemId, true);
  if (!outputAddresses(output, unpacked).includes(source)) {
    throw new Error('Unexpected funding source destination.');
  }

  // A signature commits to the spent amount and script only for V3 smart outputs.
  if (unpacked.master && [unpacked.master, ...(unpacked.params || [])].some(cc => cc.version < 3)) {
    throw new Error('Cannot spend a legacy (pre-V3) smart transaction output.');
  }

  return Object.entries(unpacked.values).map(([currency, value]) => [
    currency,
    new BigNumber(value.toString(10)),
  ]);
};

/**
 * Bind every funding output to the chosen payer before planning or signing,
 * using only the script and native amount that the wallet will sign. A server
 * that misreports either one obtains an invalid signature, so no previous
 * transaction is fetched. Identity funding accepts only simple single-owner
 * outputs. An ordinary send passes `anySpendableOutput` to accept whatever
 * the send filter accepts.
 */
export const getSignedFundingUtxos = (systemId, candidates, source, options = {}) => {
  return candidates.map(input => {
    if (!Number.isSafeInteger(input.satoshis) || input.satoshis < 0) {
      throw new Error('Invalid funding input amount.');
    }

    const output = {script: Buffer.from(input.script, 'hex'), value: input.satoshis};
    const amounts = options.anySpendableOutput === true
      ? spendableOutputAmounts(output, systemId, source)
      : identityOutputAmounts(output, systemId, source);

    // Reserve amounts live in the source script. Keep the same units as the index.
    const currencyvalues = {};
    for (const [currency, value] of amounts) {
      if (currency !== systemId) currencyvalues[currency] = satsToCoins(value).toFixed();
    }

    return {...input, address: source, currencyvalues};
  });
};

/**
 * Whether `source` alone controls this candidate through a script the strict
 * reader above accepts. The address index also lists outputs it does not, such
 * as a staking output or one that names a second controller. Gift funding and
 * claims leave those out of their candidates, so one of them cannot stop the
 * transaction. An ordinary send can still spend them.
 */
export const isSupportedFundingUtxo = (systemId, candidate, source) => {
  try {
    getSignedFundingUtxos(systemId, [candidate], source);
    return true;
  } catch (_) {
    return false;
  }
};

const previousTxid = input => Buffer.from(input.hash).reverse().toString('hex');

/**
 * Unspent outputs that `source` pays itself in unconfirmed transactions, so
 * that a payment can follow another without waiting for a block. A pending
 * transaction is used only when each of its inputs spends an output that
 * `source` alone controls, and that output is confirmed or was paid by a
 * pending transaction used in turn. Anyone else who funded a pending
 * transaction, even further back, could still double spend it.
 */
export const getPendingChangeUtxos = async (systemId, source) => {
  // A cached mempool could still list change that the last payment spent.
  const [response] = await VrpcProvider.getEndpoint(systemId).requestMany(
    [new GetAddressMempoolRequest(systemId, {addresses: [source], friendlynames: false, verbosity: 1})],
    {cacheMethods: []},
  );
  if (response.error) throw new Error(response.error.message);

  // The index only names the pending transactions. What they spend and pay is
  // read from the transactions themselves, which are checked against their ids.
  const pending = await getFundingParents(systemId, response.result.map(delta => delta.txid));
  if (pending.size === 0) return [];

  const pendingInputs = [...pending.values()].flatMap(tx => tx.ins);
  const previous = await getFundingParents(systemId, pendingInputs.map(previousTxid));
  const spent = new Set(pendingInputs.map(input => `${previousTxid(input)}:${input.index}`));

  const ownOutput = (tx, outputIndex) => {
    const output = tx?.outs[outputIndex];

    return output != null && isSupportedFundingUtxo(
      systemId,
      {script: output.script.toString('hex'), satoshis: output.value},
      source,
    );
  };
  const qualified = new Map();
  const qualifies = txid => {
    if (!qualified.has(txid)) {
      // Marked first, so that no chain of inputs is followed twice.
      qualified.set(txid, false);
      const tx = pending.get(txid);

      // The transaction library cannot decode shielded parts, so their funding is not checked.
      qualified.set(txid, tx instanceof Transaction && tx.ins.every(input => {
        const parentId = previousTxid(input);
        return ownOutput(previous.get(parentId), input.index) &&
          (!pending.has(parentId) || qualifies(parentId));
      }));
    }

    return qualified.get(txid);
  };

  return [...pending.keys()].filter(qualifies).flatMap(txid => {
    const tx = pending.get(txid);

    return tx.outs.flatMap((output, outputIndex) => (
      !spent.has(`${txid}:${outputIndex}`) && ownOutput(tx, outputIndex)
        ? [{txid, outputIndex, script: output.script.toString('hex'), satoshis: output.value}]
        : []
    ));
  });
};
