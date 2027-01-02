import BigNumber from "bignumber.js";
import { getAddressBalances } from "./getAddressBalances";
import { coinsToSats, satsToCoins } from "../../../../math";
import { DEST_ID, DEST_PKH, TransferDestination, fromBase58Check, toIAddress } from "verus-typescript-primitives";
import { Transaction, networks, smarttxs } from "@bitgo/utxo-lib";
import { calculateCurrencyTransferFee } from "./calculateCurrencyTransferFee";
import { getInfo } from "./getInfo";
import { fundRawTransaction } from "./fundRawTransaction";
import { getSpendableUtxos, getUsedUtxos, getSignedFundingUtxos, getPendingChangeUtxos } from "./getAddressUtxos";
import { getCurrency, getIdentity } from "../../verusid/callCreators";
import { getSystemNameFromSystemId } from "../../../../CoinData/CoinData";
import { estimateConversion } from "./estimateConversion";
import {
  IS_FRACTIONAL_FLAG,
  IS_GATEWAY_FLAG,
  IS_TOKEN_FLAG,
} from "../../../../constants/currencies";
import { coinsList } from "../../../../CoinData/CoinsList";
import { getSendCurrencyTransaction } from "./getSendCurrencyTransaction";
import { I_ADDRESS_VERSION, R_ADDRESS_VERSION } from "../../../../constants/constants";
import VrpcProvider from "../../../../vrpc/vrpcInterface"
import { Alert } from "react-native";
import { getCurrencyTransferIntentContext, validateCurrencyTransferTag } from "./currencyTransferIntent";
import {
  BURN_CHANGE_PRICE_PARENT_TRANSACTION_FEE,
  calculateBurnChangePriceTransferFeeSatoshis,
  createUnfundedBurnChangePriceTransaction,
  validateBurnChangePriceTransferOutput,
} from "./createBurnChangePriceTransaction";
import {
  validateCurrencyTransferSpend,
} from "./validateCurrencyTransferSpend";
const { createUnfundedCurrencyTransfer, validateCurrencyTransferIntent, validateFundedCurrencyTransfer } = smarttxs

//TODO: Calculate fee for each coin seperately
export const preflight = async (coinObj, activeUser, address, amount, params, channelId) => {
  try {
    const [channelName, iAddress, systemId] = channelId.split('.')
    
    const selectAddress = async (addr) => {
      let keyhash;

      if (addr.endsWith("@")) {
        const identityRes = await getIdentity(systemId, addr);

        if (identityRes.error) throw new Error(`Failed to get information about ${addr}. Try using the i-address of this VerusID.`);

        keyhash = identityRes.result.identity.identityaddress;
      } else keyhash = addr;

      const { hash, version } = fromBase58Check(keyhash);
      let type;

      if (version === R_ADDRESS_VERSION) type = DEST_PKH;
      else if (version === I_ADDRESS_VERSION) type = DEST_ID;
      else throw new Error("Incompatible address type.");

      return new TransferDestination({
        destinationBytes: hash,
        type
      })
    }

    const preflightRes = await preflightCurrencyTransfer(coinObj, channelId, activeUser, {
      currency: coinObj.currency_id,
      address: await selectAddress(address),
      satoshis: coinsToSats(BigNumber(amount)).toString()
    })

    if (preflightRes.err) return preflightRes;

    const { validation, source } = preflightRes.result;
    const { sent, fees } = validation;
    let valueBn = BigNumber(0);
    let feeBn = BigNumber(0);

    for (const currencyid in sent) {
      const amountSent = BigNumber(sent[currencyid])

      if (currencyid === coinObj.currency_id) {
        valueBn = amountSent;
      } else if (amountSent.isGreaterThan(BigNumber(0))) {
        throw new Error("Cannot send " + currencyid + " in tx meant to be sending " + coinObj.display_ticker);
      }
    }

    for (const currencyid in fees) {
      const feePaid = BigNumber(fees[currencyid]);

      if (currencyid === systemId) {
        feeBn = feePaid;
      } else if (feePaid.isGreaterThan(BigNumber(0))) {
        throw new Error(
          'Cannot pay fee in ' +
            currencyid +
            ' in tx meant to be paying fee in system currency ' +
            systemId,
        );
      }
    }

    return {
      err: false,
      result: {
        fee: satsToCoins(feeBn).toString(),
        feeCurr:
          systemId === 'i5w5MuNik5NtLcYmNzcvaoixooEebB6MGV' ||
          systemId === 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq'
              ? getSystemNameFromSystemId(systemId)
              : systemId,
        value: satsToCoins(valueBn).toString(),
        toAddress: address,
        fromAddress: source,
        amountSubmitted: amount.toString(),
        names: preflightRes.result.names,
        hex: preflightRes.result.hex,
        inputs: preflightRes.result.inputs,
        params: {
          feeTakenFromAmount: preflightRes.result.submittedsats !== preflightRes.result.output.satoshis,
        },
      },
    };
  } catch(e) {
    return {
      err: true,
      result: e.message
    }
  }
}

export const validateCurrencyTransferOutputParams = obj => {
  if (typeof obj !== 'object' || obj === null) {
    throw new Error('Input must be an object');
  }

  const requiredKeys = ['currency', 'satoshis', 'address'];
  const optionalKeys = [
    'convertto',
    'exportto',
    'feecurrency',
    'via',
    'feesatoshis',
    'refundto',
    'preconvert',
    'burn',
    'burnweight',
    'mintnew',
    'mapto',
    'vdxftag'
  ];
  const allKeys = [...requiredKeys, ...optionalKeys];

  // Check if all required keys are present
  for (const key of requiredKeys) {
    if (!(key in obj)) {
      throw new Error(`Missing required key: ${key}`);
    }
  }

  // Check if all keys in the object are valid
  for (const key in obj) {
    if (!allKeys.includes(key)) {
      throw new Error(`Invalid key: ${key}`);
    }
  }

  // Check if all values are of the correct type
  for (const key in obj) {
    if (
      typeof obj[key] !== 'string' &&
      key !== 'address' &&
      key !== 'refundto' &&
      key !== 'preconvert' &&
      key !== 'burn' &&
      key !== 'burnweight' &&
      key !== 'mintnew'
    ) {
      throw new Error(`Invalid type for key ${key}: expected string`);
    }

    if (key === 'address' || key === 'refundto') {
      if (!(obj[key] instanceof TransferDestination)) {
        throw new Error(`Invalid type for key ${key}: expected TransferDestination`);
      }
    }

    if (
      key === 'preconvert' ||
      key === 'burn' ||
      key === 'burnweight' ||
      key === 'mintnew'
    ) {
      if (typeof obj[key] !== 'boolean') {
        throw new Error(`Invalid type for key ${key}: expected boolean`);
      }
    }
  }

  validateCurrencyTransferTag(obj.vdxftag);
  validateBurnChangePriceTransferOutput(obj);

  // If we made it here, the object is valid
  return true;
};


export const preflightCurrencyTransfer = async (coinObj, channelId, activeUser, output) => {
  let source;
  const submittedAmount = output.satoshis;

  const [channelName, iAddress, systemId] = channelId.split('.');
  
  if (
    activeUser.keys[coinObj.id] != null &&
    activeUser.keys[coinObj.id][channelId] != null &&
    activeUser.keys[coinObj.id][channelId].addresses.length > 0
  ) {
    source = activeUser.keys[coinObj.id][channelId].addresses[0];
  } else {
    return {
      err: true,
      result:
        'Error, ' +
        activeUser.id +
        ' user keys for active coin ' +
        coinObj.display_ticker +
        ' not found!',
    };
  }

  const friendlyNames = new Map();
  const currencyDefs = new Map();
  let nativeFeesPaid = BigNumber(0);
  let _feeamount;
  delete output.bridgeprelaunch

  try {
    validateCurrencyTransferOutputParams(output)

    const saveFriendlyName = async (iaddrOrName) => {
      if (!iaddrOrName) return;

      let requestedCurrencyId;
      try {
        if (fromBase58Check(iaddrOrName).version === I_ADDRESS_VERSION) {
          requestedCurrencyId = iaddrOrName;
        }
      } catch (_) {} // Names still need RPC resolution.
      
      const currRes = await getCurrency(systemId, iaddrOrName);

      if (currRes.error) throw new Error("Couldn't get currency " + iaddrOrName);
      else {
        if (requestedCurrencyId && currRes.result.currencyid !== requestedCurrencyId) {
          throw new Error("Currency definition does not match the requested currency.");
        }
        friendlyNames.set(currRes.result.currencyid, currRes.result.fullyqualifiedname);
        currencyDefs.set(currRes.result.currencyid, currRes.result);
        return currRes.result.currencyid;
      }
    }

    const saveVerusIdName = async (iaddrOrName) => {
      if (!iaddrOrName) return;
      
      const idRes = await getIdentity(systemId, iaddrOrName);

      if (idRes.error) throw new Error("Couldn't get identity " + iaddrOrName);
      else {
        friendlyNames.set(
          idRes.result.identity.identityaddress,
          idRes.result.fullyqualifiedname.replace('@', ''),
        );
        return idRes.result.identity.identityaddress;
      }
    }

    output.exportto = await saveFriendlyName(output.exportto);
    output.convertto = await saveFriendlyName(output.convertto);
    output.currency = await saveFriendlyName(output.currency);
    output.feecurrency = await saveFriendlyName(output.feecurrency);
    output.via = await saveFriendlyName(output.via);

    if (!friendlyNames.has(coinObj.system_id)) {
      await saveFriendlyName(coinObj.system_id)
    }

    if (!friendlyNames.has(systemId)) {
      await saveFriendlyName(systemId)
    }

    const {
      currency,
      convertto,
      exportto,
      feecurrency,
      via,
      feesatoshis,
      preconvert,
      address,
      vdxftag
    } = output;

    if (address.isIAddr()) {
      try {
        await saveVerusIdName(address.getAddressString());
      } catch(e) {}
    }

    const isConversionOrExport = exportto != null || convertto != null;
    const isNativeSend = currency === systemId;
    const isBasicNativeSend = !isConversionOrExport && currency === systemId;
    const _feecurrency =
      feecurrency == null && (isConversionOrExport || output.burn === true)
        ? systemId
        : feecurrency;
    const parentTransactionFee =
      output.burn === true
        ? BURN_CHANGE_PRICE_PARENT_TRANSACTION_FEE
        : isConversionOrExport || isBasicNativeSend
          ? 0.0001
          : 0.0002;

    const useSendCurrencyOutput =
      address.isETHAccount() ||
      (isConversionOrExport &&
      (exportto === coinsList.VRSC.system_id ||
        exportto === coinsList.VRSCTEST.system_id || 
        exportto === "i9nwxtKuVYX4MSbeULLiK2ttVi6rUEhh4X" || // vETH i-addr on VRSC
        exportto === "iCtawpxUiCc2sEupt7Z4u8SDAncGZpgSKm"));  // vETH i-addr on VRSCTEST

    _feeamount = feesatoshis;
    nativeFeesPaid = coinsToSats(BigNumber(parentTransactionFee));
    let importToSource = false;
    
    const sourceDefinition = currencyDefs.get(currency);

    if (output.burn === true) {
      if (
        (Number(sourceDefinition.options) & IS_TOKEN_FLAG) !== IS_TOKEN_FLAG
      ) {
        throw new Error("Only token currencies can be burned.");
      }

      if (
        (Number(sourceDefinition.options) & IS_GATEWAY_FLAG) ===
        IS_GATEWAY_FLAG
      ) {
        throw new Error("Gateway currencies cannot be burned.");
      }

      if (sourceDefinition.systemid !== systemId) {
        throw new Error(
          "Currency burns must be created on the currency's native system.",
        );
      }
    }

    if ((sourceDefinition.options & IS_FRACTIONAL_FLAG) == IS_FRACTIONAL_FLAG) {
      importToSource = convertto != null && via == null && sourceDefinition.currencies.includes(convertto);
    }

    let approvedTransfer;

    if (useSendCurrencyOutput) {
      // Resolve routing/refunds and quote both fee legs before requesting the
      // candidate. Never use the candidate to establish its own expected values.
      approvedTransfer = await getCurrencyTransferIntentContext(
        systemId, output, source, currencyDefs, saveFriendlyName,
      );
      _feeamount = approvedTransfer.totalFeeSatoshis;
    } else if (_feeamount == null && output.burn === true) {
      _feeamount = calculateBurnChangePriceTransferFeeSatoshis(address);
    } else if (_feeamount == null && isConversionOrExport) {
      _feeamount = await calculateCurrencyTransferFee(
        systemId,
        currency,
        exportto,
        convertto,
        _feecurrency,
        via,
        source,
        address.getAddressString(),
        preconvert,
        vdxftag
      );
    }

    if (_feeamount != null && (feecurrency == null || feecurrency === systemId)) {
      nativeFeesPaid = nativeFeesPaid.plus(BigNumber(_feeamount));
    }

    const balanceRes = await getAddressBalances(systemId, [source]);
    if (balanceRes.error) throw new Error(balanceRes.error.message);

    const balanceBn = balanceRes.result.currencybalance[systemId]
      ? coinsToSats(BigNumber(balanceRes.result.currencybalance[systemId]))
      : BigNumber(0);
    const txSatsBn = BigNumber(output.satoshis);

    if (isNativeSend && (txSatsBn.plus(nativeFeesPaid)).isGreaterThan(balanceBn)) {
      output.satoshis = txSatsBn.minus(nativeFeesPaid).toString();
      const newTxSatsBn = BigNumber(output.satoshis);

      if (
        newTxSatsBn.plus(nativeFeesPaid).isGreaterThan(balanceBn) ||
        newTxSatsBn.isLessThanOrEqualTo(BigNumber(0))
      ) {
        throw new Error('Insufficient funds.');
      }
    }

    const infoRes = await getInfo(systemId);

    if (infoRes.error) throw new Error(infoRes.error.message)

    let bridgeid;

    if (currencyDefs.has(exportto)) {
      const exportDefinition = currencyDefs.get(exportto);

      // Check that destination ID has been exported.
      if (address.isIAddr()) {
        const iAddr = address.getAddressString();
        const addrName = friendlyNames.has(iAddr) ? friendlyNames.get(iAddr) : iAddr;

        if (VrpcProvider.isSystemIdActivated(exportto)) {
          const destIdRes = await getIdentity(exportto, iAddr);

          if (destIdRes.error) throw new Error("Unable to verify presence of " + addrName + "@ on destination network. It may need to be exported to the " + exportDefinition.fullyqualifiedname + " chain.");
        } else {
          Alert.alert(
            'Warning',
            `Cannot verify that destination VerusID exists on destination network. If you would like to continue, be aware that funds sent to ${addrName}@ on ${exportDefinition.fullyqualifiedname} may not be spendable if the VerusID is not yet exported. Adding ${exportDefinition.fullyqualifiedname} as a currency card to your wallet may allow Verus Mobile to automatically verify this and avoid this warning.`
          )
        }
      }

      if (exportDefinition.gatewayconverterid) {
        bridgeid = currencyDefs.get(exportto).gatewayconverterid;
      }
    }

    let unfundedTxHex;

    if (
      useSendCurrencyOutput
    ) {
      const addrDest = address.getAddressString();

      const sendCurrencyRes = await getSendCurrencyTransaction(
        systemId,
        currency,
        satsToCoins(BigNumber(output.satoshis)).toNumber(),
        addrDest,
        exportto,
        convertto,
        _feecurrency,
        via,
        source,
        vdxftag,
        {
          preconvert,
          refundto: approvedTransfer.refundto.getAddressString(),
        },
      );

      if (sendCurrencyRes.error) throw new Error(sendCurrencyRes.error.message);

      unfundedTxHex = sendCurrencyRes.result.hextx;
      const intentValidation = validateCurrencyTransferIntent(
        systemId,
        unfundedTxHex,
        { ...output, importtosource: importToSource },
        networks.verus,
        approvedTransfer.context,
      );

      if (!intentValidation.valid) throw new Error(intentValidation.message);
    } else {
      const expiryHeight = Number(
        BigNumber(infoRes.result.longestchain).plus(BigNumber(100)).toString(),
      );

      if (output.burn === true) {
        // The legacy builder used by other send paths does not count `burn`
        // alone as a reserve transfer and would emit an ordinary output.
        unfundedTxHex = createUnfundedBurnChangePriceTransaction(
          systemId,
          {
            ...output,
            feesatoshis: _feeamount,
            feecurrency: _feecurrency,
          },
          expiryHeight,
        );
      } else {
        unfundedTxHex = createUnfundedCurrencyTransfer(
          systemId,
          [
            {
              ...output,
              feesatoshis: _feeamount,
              feecurrency: _feecurrency,
              importtosource: importToSource,
              bridgeid,
              vdxftag
            },
          ],
          networks.verus,
          expiryHeight,
          4,
          0x892f2085,
        );
      }
    }

    // Budget only fees present in the approved transfer. Plain payments have none.
    const plannedOutput = Transaction.fromHex(unfundedTxHex, networks.verus).outs[0];
    const transferFees = smarttxs.unpackOutput(plannedOutput, systemId, false, true).fees;
    let utxoList = await getSpendableUtxos(systemId, [currency, _feecurrency], [source]);

    const fundFromUtxos = utxos => fundRawTransaction(
      systemId,
      unfundedTxHex,
      utxos.map(utxo => {
        return {
          voutnum: utxo.outputIndex,
          txid: utxo.txid,
        };
      }),
      source,
      parentTransactionFee,
    );

    let fundRes = await fundFromUtxos(utxoList);

    if (fundRes.error?.message?.includes('Insufficient funds')) {
      // An earlier payment may hold these funds until it confirms. Its change
      // is only used when confirmed funds cannot cover the payment. A network
      // or verification failure is reported as it is.
      const pendingChange = await getPendingChangeUtxos(systemId, source);

      if (pendingChange.length > 0) {
        const pendingUtxoList = [...utxoList, ...pendingChange];
        const pendingRes = await fundFromUtxos(pendingUtxoList);

        if (!pendingRes.error) {
          utxoList = pendingUtxoList;
          fundRes = pendingRes;
        } else if (!/Insufficient funds|Invalid or spent UTXO/.test(pendingRes.error.message ?? '')) {
          // The RPC client returns a network failure rather than throwing it.
          // Any other funding failure reports that confirmed funds are insufficient.
          fundRes = pendingRes;
        }
      }
    }

    if (fundRes.error) throw new Error(fundRes.error.message);

    // Amounts are read from the same script and satoshis that are signed.
    const inputs = getSignedFundingUtxos(
      systemId,
      getUsedUtxos(fundRes.result.hex, utxoList),
      source,
      // Ordinary sends accept every output the candidate filter accepts.
      {anySpendableOutput: true},
    );
    const validation = validateFundedCurrencyTransfer(
      systemId,
      fundRes.result.hex,
      unfundedTxHex,
      source,
      networks.verus,
      inputs,
    );
    if (!validation.valid) throw new Error(validation.message);

    const deltas = validateCurrencyTransferSpend({
      validation,
      currency,
      satoshis: output.satoshis,
      systemId,
      transferFees,
      parentFee: coinsToSats(BigNumber(parentTransactionFee)),
    });

    let conversionEstimate;

    if (convertto) {
      const estimateRes = await estimateConversion(
        systemId,
        currency,
        convertto,
        satsToCoins(BigNumber(output.satoshis)).toNumber(),
        via,
        preconvert,
      );

      if (
        estimateRes.error == null &&
        estimateRes.result.outputcurrencyid === convertto
      ) {
        conversionEstimate = estimateRes.result;
      }
    }

    return {
      err: false,
      result: {
        output,
        validation,
        hex: fundRes.result.hex,
        names: friendlyNames,
        deltas,
        source,
        inputs,
        converterdef: output.convertto ? currencyDefs.get(output.convertto) : output.convertto,
        submittedsats: submittedAmount,
        estimate: conversionEstimate
      },
    }
  } catch (e) {
    console.error(e)

    let message = e.message;

    if (message != null && typeof message === 'string' && message.includes('Insufficient funds')) {
      const systemName = friendlyNames.has(systemId)
        ? friendlyNames.get(systemId)
        : systemId
      const feeCurrencyName = output.feecurrency
        ? friendlyNames.has(output.feecurrency)
          ? friendlyNames.get(output.feecurrency)
          : output.feecurrency
        : systemName;
      const nativeFeeAmount = satsToCoins(nativeFeesPaid).toString();

      message = `Insufficient funds. Ensure you have at least ${
        (output.feecurrency == null || output.feecurrency === systemId)
          ? nativeFeeAmount
            : satsToCoins(BigNumber(_feeamount)).toString()
            } ${feeCurrencyName} on the ${systemName} network to fund the fee for transaction.`;
    }

    return {
      err: true,
      result: message
    };
  }
}
