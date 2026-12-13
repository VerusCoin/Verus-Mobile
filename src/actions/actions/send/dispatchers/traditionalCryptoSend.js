import BigNumber from "bignumber.js";
import { MID_VERIFICATION, NO_VERIFICATION } from "../../../../utils/constants/constants";
import { isNumber, satsToCoins } from "../../../../utils/math";
import { networks } from 'bitgo-utxo-lib';
import { extractIdentityAddress } from "../../../../utils/api/channels/verusid/callCreators";
import { send } from "../../../../utils/api/routers/send";
import { preflightSend } from "../../../../utils/api/routers/preflightSend";
import store from "../../../../store";
import { toLowerCaseCLocale } from "verus-typescript-primitives";

export class TraditionalCryptoSendFee {
  constructor (fee, isPerByte = false) {
    this.fee = fee
    this.isPerByte = isPerByte
  }

  getParamValue() {
    return isNumber(this.fee) ? BigNumber(this.fee) : null;
  }
}

export const traditionalCryptoSend = async (
  coinObj,
  channel,
  address,
  amount,
  memo,
  tradSendFee,
  returnTx = false,
  passthrough = {}
) => {
  const state = store.getState()

  const activeUser = state.authentication.activeAccount;
  const coinSettings = state.settings.coinSettings;

  const network = networks[toLowerCaseCLocale(coinObj.id)]
    ? networks[toLowerCaseCLocale(coinObj.id)]
    : networks["default"];

  // Low (0) trusts the server-reported inputs, Mid (1) checks every input
  // against its hashed previous transaction, High (2) also checks a Merkle
  // proof against a header from a second server.
  let verifyMerkle, verifyTxid;

  if (coinSettings[coinObj.id]) {
    verifyMerkle = coinSettings[coinObj.id].verificationLvl > MID_VERIFICATION ? true : false;
    verifyTxid = coinSettings[coinObj.id].verificationLvl > NO_VERIFICATION ? true : false;
  } else {
    console.warn(
      `No coin settings data found for ${coinObj.id} in ConfirmSend, assuming highest verification level`
    );
    verifyMerkle = true;
    verifyTxid = true;
  }

  try {
    let identity;
    let destinationAddress;

    if (address.includes("@")) {
      const { address: extractedAddress, label } = await extractIdentityAddress(address, coinObj, channel);

      destinationAddress = extractedAddress;
      identity = label;
    } else {
      destinationAddress = address;
    }

    const params = [
      coinObj,
      activeUser,
      destinationAddress,
      amount,
      channel,
      {
        defaultFee:
          tradSendFee != null
            ? tradSendFee.isPerByte
              ? { feePerByte: tradSendFee.fee }
              : tradSendFee.fee
            : coinObj.fee,
        network,
        verifyMerkle,
        verifyTxid,
        memo,
        ...passthrough
      },
    ];

    const res = !returnTx ? await send(...params) : await preflightSend(...params);

    if (res.err || !res) {
      throw new Error(res ? res.result : "Unknown error");
    } else {
      if (!returnTx) {
        const resultToAddress =
          typeof res.result.toAddress === 'string' &&
          res.result.toAddress.length > 0
            ? res.result.toAddress
            : destinationAddress;
        const resultHasMemo = Object.prototype.hasOwnProperty.call(
          res.result,
          'memo',
        );

        return {
          toAddress: resultToAddress,
          fees: [
            {
              amount:
                res.result.fee != null
                  ? res.result.fee
                  : tradSendFee != null
                  ? tradSendFee.getParamValue()
                  : coinObj.fee,
              isPerByte: res.result.fee == null && tradSendFee?.isPerByte === true,
              currency: res.result.feeCurr == null ? coinObj.id : res.result.feeCurr,
            },
          ],
          utxoCrossChecked: res.result.utxoCrossChecked ?? true,
          coinObj,
          channel,
          memo: resultHasMemo ? res.result.memo : memo,
          finalTxAmount: res.result.value != null ? res.result.value : amount.toString(),
          fromAddress: res.result.fromAddress,
          txid: res.result.txid,
          fullResult: res.result,
          names: res.names
        };
      } else {
        const feeTakenFromAmount = res.result.params.feeTakenFromAmount;

        const finalTxAmount = res.result.value

        const consistentFeeCurr = res.result.feeCurr == null || res.result.feeCurr === coinObj.id

        const balanceDelta = !consistentFeeCurr
          ? BigNumber(0).minus(BigNumber(finalTxAmount)).toString()
          : BigNumber(0)
              .minus(BigNumber(finalTxAmount))
              .minus(BigNumber(res.result.fee))
              .toString();
        
        let feeTakenMessage;

        if (feeTakenFromAmount) {
          if (
            res.result.unshieldedFunds == null ||
            res.result.unshieldedFunds.isEqualTo(BigNumber(0))
          ) {
            feeTakenMessage =
              "Your transaction amount has been changed to " +
              finalTxAmount +
              " " +
              coinObj.display_ticker +
              " as you do not have sufficient funds to cover your submitted amount of " +
              res.result.amountSubmitted +
              " " +
              coinObj.display_ticker +
              " + a fee of " +
              res.result.fee +
              " " +
              coinObj.display_ticker +
              ".";
          } else if (res.result.unshieldedFunds != null) {
            feeTakenMessage =
              "Your transaction amount has been changed to " +
              finalTxAmount +
              " " +
              coinObj.display_ticker +
              " as you do not have sufficient funds to cover your submitted amount of " +
              res.result.amountSubmitted +
              " " +
              coinObj.display_ticker +
              " + a fee of " +
              res.result.fee +
              " " +
              coinObj.display_ticker +
              ". This could be due to the " +
              satsToCoins(res.result.unshieldedFunds).toString() +
              " in unshielded " +
              coinObj.display_ticker +
              " your " +
              "wallet contains. Log into a native client and shield your mined funds to be able to use them.";
          }
        }

        return {
          toAddress: res.result.toAddress,
          identity,
          network: res.result.params.network,
          amountSubmitted: res.result.amountSubmitted,
          utxoCrossChecked: res.result.params.utxoVerified,
          coinObj: coinObj,
          channel,
          memo: res.result.memo,
          balanceDelta,
          finalTxAmount: finalTxAmount,
          fromAddress: res.result.fromAddress,
          fees: [
            {
              amount: res.result.fee,
              isPerByte: false,
              currency: res.result.feeCurr == null ? coinObj.id : res.result.feeCurr,
            },
          ],
          tradSendFee,
          txid: res.result.txid,
          feeTakenMessage,
          fullResult: res.result,
          names: res.result.names
        };
      }
    }
  } catch (e) {
    console.warn(e)

    if (e.message && e.message.includes("has no matching Script")) {
      throw new Error(`"${address}" is not a valid destination.`)
    } else if (e.message) {
      // Preserve structured broadcast state (including ambiguity and the
      // locally-derived txid) so the confirmation UI can prevent an unsafe
      // duplicate send.
      throw e
    } else {
      throw new Error("Unknown error while building transaction, double check form data")
    }
  }
};
