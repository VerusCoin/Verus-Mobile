import {confirmedPlainSendFee} from '../../../../web3/plainSendFees';
import { ethers } from "ethers"
import { getWeb3ProviderForNetwork } from '../../../../web3/provider'
import { ERC20, ETH } from "../../../../constants/intervalConstants"
import { scientificToDecimal } from "../../../../math"
import { requestPrivKey } from "../../../../auth/authBox"
import { BRIDGE_APPROVAL_ZERO_OUT_TOKENS, ETHERS, ETH_CONTRACT_ADDRESS } from "../../../../constants/web3Constants"
import { cleanEthersErrorMessage } from "../../../../errors"
import { sendWithBalanceCheck } from "../../../../web3/sendWithBalanceCheck"

export const send = async (coinObj, activeUser, address, amount, passthrough) => {
  try {
    /** @type {BigInt} */
    const maxFeePerGas = passthrough.params.maxFeePerGas;

    /** @type {BigInt} */
    const gasLimit = passthrough.params.gasLimit;
    const confirmedFee = passthrough.params.networkFeeChoice
      ? confirmedPlainSendFee(passthrough.params) : null;

    const maxFeeAllowed = maxFeePerGas * gasLimit;

    const Web3Provider = getWeb3ProviderForNetwork(coinObj.network)
    
    const privKey = await requestPrivKey(coinObj.id, ERC20);
    const contract = Web3Provider.getContract(coinObj.currency_id);
    const currentMaxFeePerGas = confirmedFee ? maxFeePerGas : (await Web3Provider.InfuraProvider.getFeeData()).maxFeePerGas;

    if (currentMaxFeePerGas == null) throw new Error("Couldn't get current gas price");

    const amountBn = ethers.parseUnits(scientificToDecimal(amount.toString()), coinObj.decimals)
    const signableContract = contract.connect(
      new ethers.Wallet(ethers.hexlify(privKey), Web3Provider.InfuraProvider)
    );
    const gasEst = BigInt(await signableContract.transfer.estimateGas(address, amountBn))
    
    const estFee = gasEst * currentMaxFeePerGas;

    if (confirmedFee && gasEst > confirmedFee.gasLimit) {
      throw new Error('Gas estimate exceeds the confirmed gas limit. Review this transaction again.');
    }
    if (estFee > maxFeeAllowed) {
      throw new Error("Estimated fee exceeds maximum fee calculated in confirm step. Try sending again to recalculate fee.")
    }

    const response = await sendWithBalanceCheck(
      () => signableContract.transfer(
        address,
        amountBn,
        { gasLimit: gasLimit, maxFeePerGas: maxFeePerGas, ...(confirmedFee ? {maxPriorityFeePerGas: confirmedFee.maxPriorityFeePerGas} : {}) }
      ),
      () => signableContract.balanceOf.staticCall(
        signableContract.runner.address, { blockTag: 'pending' },
      ),
    );
    
    return {
      err: false,
      result: {
        fee: Number(
          ethers.formatUnits(
            maxFeeAllowed,
            ETHERS
          )
        ),
        feeCurr: ETH.toUpperCase(),
        value: Number(ethers.formatUnits(amountBn, coinObj.decimals)),
        toAddress: address,
        fromAddress: response.from,
        txid: response.hash,
        amountSubmitted: amount.toString(),
        memo: null,
        params: {
          utxoVerified: true,
        },
      },
    };
  } catch(e) {
    if (e.ambiguousBroadcast === true) throw e;

    return {
      err: true,
      result: cleanEthersErrorMessage(e.message, e.body)
    }
  }
}

export const sendBridgeTransfer = async (coinObj, [reserveTransfer, transferOptions], approvalParams, maxGasPrice, beforeSend) => {
  try {
    const Web3Provider = getWeb3ProviderForNetwork(coinObj.network);

    const privKey = await requestPrivKey(coinObj.id, coinObj.proto);
    const signer = new ethers.Wallet(ethers.hexlify(privKey), Web3Provider.InfuraProvider);
    const maxFeePerGas = (await Web3Provider.InfuraProvider.getFeeData()).maxFeePerGas;

    if (maxFeePerGas == null) throw new Error("Couldn't get current gas price");

    const maxGasPriceBn = BigInt(maxGasPrice)

    const delegatorContract = Web3Provider.getVerusBridgeDelegatorContract(Web3Provider.InfuraProvider).connect(signer);
    const delegatorContractAddress = await delegatorContract.getAddress()

    if (maxFeePerGas > maxGasPriceBn) {
      throw new Error("Current gas price exceeds maximum confirmed value, try re-entering form data and sending again.")
    }

    // Use fresh pending balances, bypassing ethers' short getBalance cache.
    let getBalance = async () => BigInt(await Web3Provider.InfuraProvider.send(
      'eth_getBalance', [signer.address, 'pending'],
    ));

    if (coinObj.currency_id !== ETH_CONTRACT_ADDRESS) {
      const [delegatorAddress, approvalAmount, approvalOptions] = approvalParams
      const contract = Web3Provider.getContract(coinObj.currency_id, null, Web3Provider.InfuraProvider).connect(signer);
      getBalance = () => contract.balanceOf.staticCall(
        signer.address, { blockTag: 'pending' },
      );

      // Some tokens require approval amount to be zero before approval is allowed
      if (BRIDGE_APPROVAL_ZERO_OUT_TOKENS.some(x => (x.toLowerCase() === coinObj.currency_id.toLowerCase()))) {
        if (beforeSend) await beforeSend({step: 'clear-token-approval'});
        const zeroOutApproval = await contract.approve(delegatorContractAddress, "0", approvalOptions);
        const zeroOutReply = await zeroOutApproval.wait();

        if (zeroOutReply.status === 0) {
          throw new Error("Zeroing out approval amount failed, please check your ETH balance.");
        }
      }

      if (beforeSend) await beforeSend({step: 'approve-token'});
      const approval = await contract.approve(delegatorContractAddress, approvalAmount, approvalOptions);
      const reply = await approval.wait();

      if (reply.status === 0) {
        throw new Error("Authorising ERC20 token spend failed, please check your balance.");
      }
    }

    const response = await sendWithBalanceCheck(
      async () => {
        if (beforeSend) await beforeSend({step: 'transfer'});
        return delegatorContract.sendTransfer(reserveTransfer, transferOptions);
      },
      getBalance,
    );
    
    return {
      err: false,
      result: {
        txid: response.hash
      },
    };
  } catch(e) {
    if (e.ambiguousBroadcast === true) throw e;

    return {
      err: true,
      result: cleanEthersErrorMessage(e.message)
    }
  }
}
