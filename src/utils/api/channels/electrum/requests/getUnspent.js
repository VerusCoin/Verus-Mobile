import { electrumRequest, getMerkleRoot, getBlockInfo } from '../callCreators'
import { getOneTransaction } from './getTransaction'
import { networks } from 'bitgo-utxo-lib'
import { coinsToSats, satsToCoins, kmdCalcInterest, truncateDecimal } from '../../../../math'
import { ELECTRUM } from '../../../../constants/intervalConstants'
import BigNumber from 'bignumber.js'
import { parseAndVerifyRawTransaction } from '../transactionId'
import { getVerifiedParents } from '../../../../vrpc/verifiedParentTransaction'

export const getUnspent = (coinObj, activeUser) => {
  const callType = 'listunspent'
  let params = {}

  if (
    activeUser.keys[coinObj.id] != null &&
    activeUser.keys[coinObj.id].electrum != null &&
    activeUser.keys[coinObj.id].electrum.addresses.length > 0
  ) {
    params.address = activeUser.keys[coinObj.id].electrum.addresses[0];
  } else {
    throw new Error(
      "getUnspent.js: Fatal mismatch error, " +
        activeUser.id +
        " user keys for active coin " +
        coinObj.display_ticker +
        " not found!"
    );
  }

  return new Promise((resolve, reject) => {
    electrumRequest(coinObj, callType, params)
    .then((response) => {
      if(response != false) {
        response.result.address = params.address
      }
      resolve(response)
    })
    .catch((err) => {
      console.error(err)
      reject(err)
    })
  });
}

/**
 * Lists the confirmed utxos of the active address with the values reported by the server. Nothing is verified
 * here: a transaction selects its inputs from this list and passes only those to verifyUtxos.
 * @param {Object} coinObj The coin object for the coin being used for getUnspent. Includes coin servers and coin id.
 * @param {Object} activeUser The current active user object. Includes public address.
 */
export const getUnspentFormatted = async (coinObj, activeUser) => {
  try {
    const getUnspentRes = await getUnspent(coinObj, activeUser)
    const currentHeight = getUnspentRes.blockHeight
    const _utxoList = getUnspentRes.result
    let formattedUtxos = []

    if (!_utxoList.length) throw new Error("No valid UTXO")

    _utxoList.forEach((_utxoItem) => {
      if(Number(currentHeight) - Number(_utxoItem.height) !== 0) {
        formattedUtxos.push({
          txid: _utxoItem["tx_hash"],
          vout: _utxoItem["tx_pos"],
          address:
            activeUser.keys[coinObj.id][ELECTRUM].addresses[0],
          amountSats: _utxoItem.value,
          reportedValueSats: _utxoItem.value,
          blockHeight: _utxoItem.height,
          interestSats: 0,
          confirmed: Number(_utxoItem.height) === 0 ? false : true,
          verifiedMerkle: false,
          verifiedTxid: false,
          merkleRoot: null,
        });
      }
    })

    if (formattedUtxos.length === 0) throw new Error("No confirmed UTXOs. If you just sent a transaction, try waiting a few minutes and sending again.")

    return {
      utxoList: formattedUtxos,
      unshieldedFunds: BigNumber(0),
      firstServer: getUnspentRes.electrumUsed,
    }
  } catch (err) {
    console.log(err)
    throw err
  }
}

/**
 * Verifies the utxos selected as inputs of a transaction.
 * @param {Object} coinObj The coin object for the coin being used. Includes coin servers and coin id.
 * @param {Object[]} utxos The selected utxos, as returned by getUnspentFormatted.
 * @param {Boolean} verifyMerkle (Default: false) When false ("Mid"), the previous transaction of each utxo is fetched
 * and hashed, and its output value is recorded as verifiedValueSats. Previous transactions are fetched once per
 * session. (KMD interest is calculated from the locktime of the same transaction.) When true ("High"), a Merkle proof
 * for each utxo is also checked against its block header. The proof is requested from a different server than the one
 * that listed the utxos when the coin has one. Utxos without a matching proof are returned in `rejected`.
 * @param {Object} firstServer (Optional) The server that listed the utxos.
 */
export const verifyUtxos = async (coinObj, utxos, verifyMerkle = false, firstServer) => {
  const network = networks[coinObj.id.toLowerCase()] ? networks[coinObj.id.toLowerCase()] : networks['default']
  // Several outpoints can share a parent. Fetch, parse and hash it once.
  const parents = await getVerifiedParents(
    coinObj.id,
    utxos.map(utxo => utxo.txid),
    txids => Promise.all(txids.map(txid => getOneTransaction(coinObj, txid).then(response =>
      parseAndVerifyRawTransaction(response?.result, txid, network),
    ))),
  )

  const verified = utxos.map(utxo => {
    const previousTransaction = parents.get(utxo.txid);
    const previousOutput = previousTransaction.outs[utxo.vout];
    let interestSats = utxo.interestSats;

    if (
      previousOutput == null ||
      !Number.isSafeInteger(previousOutput.value) ||
      previousOutput.value < 0
    ) {
      throw new Error(
        "Mismatch error! Unable to verify the referenced previous transaction output value.",
      );
    }

    // KMD interest uses the locktime of the same verified transaction.
    if (
      coinObj.id === 'KMD' &&
      previousTransaction.locktime > 0 &&
      satsToCoins(BigNumber(previousOutput.value)).isGreaterThanOrEqualTo(10)
    ) {
      const interest = kmdCalcInterest(
        previousTransaction.locktime,
        previousOutput.value,
        utxo.blockHeight,
      );
      interestSats = coinsToSats(
        BigNumber(truncateDecimal(interest, 8))
      ).toNumber();
    }

    // Keep the index value for comparison. The hash-verified previous output
    // supplies the amount used for signing.
    return {
      ...utxo,
      verifiedTxid: true,
      verifiedValueSats: previousOutput.value,
      amountSats: previousOutput.value,
      interestSats,
    };
  })

  if (!verifyMerkle) return { utxoList: verified, rejected: [], unshieldedFunds: BigNumber(0) }

  const toSkip =
    firstServer != null && coinObj.electrum_endpoints?.length > 1
      ? [`${firstServer.ip}:${firstServer.port}:${firstServer.proto}`]
      : null
  // If no other server answers, the proof is taken from whichever one is available.
  const getProof = utxo =>
    toSkip == null
      ? getMerkleRoot(coinObj, utxo.txid, utxo.blockHeight)
      : getMerkleRoot(coinObj, utxo.txid, utxo.blockHeight, toSkip).catch(() =>
          getMerkleRoot(coinObj, utxo.txid, utxo.blockHeight),
        )

  const utxoList = []
  const rejected = []
  let unshieldedFunds = BigNumber(0) //This will always be zero if verifyMerkle is false

  const checks = await Promise.all(verified.map(async utxo => {
    const merkle = await getProof(utxo)

    if (!merkle) {
      throw new Error("Fatal mismatch error, no UTXO list found for verified merkle root. If you just sent a transaction, try waiting a few minutes and sending again.")
    }

    if (!merkle.result || !merkle.result.root || !(Number(merkle.result.index) > 0)) {
      return { unshielded: true }
    }

    const blockInfo = await getBlockInfo(coinObj, merkle.result.height)

    return {
      merkleRoot: merkle.result.root,
      matches:
        blockInfo &&
        blockInfo.result &&
        blockInfo.result.merkle_root &&
        blockInfo.result.merkle_root === merkle.result.root,
    }
  }))

  verified.forEach((utxo, index) => {
    const check = checks[index]

    if (check.matches) {
      utxoList.push({ ...utxo, merkleRoot: check.merkleRoot, verifiedMerkle: true })
      return
    }

    if (check.unshielded && coinObj.id === "VRSC") {
      unshieldedFunds = unshieldedFunds.plus(BigNumber(utxo.amountSats));
    } else if (!check.unshielded && __DEV__) {
      console.log("Couldnt verify UTXO merkle root, removing from inputs:")
      console.log(utxo)
    }

    rejected.push(utxo)
  })

  return { utxoList, rejected, unshieldedFunds }
}
