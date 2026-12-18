import BigNumber from "bignumber.js";
import coinSelect from "coinselect";
import {Transaction} from "bitgo-utxo-lib";
import {getUnspentFormatted, verifyUtxos} from "../../api/channels/electrum/requests/getUnspent";
import {getOneTransaction} from "../../api/channels/electrum/requests/getTransaction";
import {buildSignedTx} from "../../crypto/buildTx";
import {
  ELECTRUM_AMBIGUOUS_BROADCAST_CODE,
  postElectrum,
} from "../../api/channels/electrum/callCreators";
import {
  ELECTRUM_BROADCAST_REJECTED_CODE,
  ELECTRUM_EARLIER_BROADCAST_SENT_CODE,
  ELECTRUM_RECONCILIATION_PROPAGATION_DELAY_MS,
  ELECTRUM_UNRESOLVED_BROADCAST_SETTLE_MS,
  pushTx,
  reconcileElectrumBroadcast,
  resetUnresolvedElectrumBroadcasts,
  sendRawTx,
  txPreflight,
} from "../../api/channels/electrum/requests/pushTx";

jest.mock("../../api/channels/electrum/callCreators", () => ({
  ELECTRUM_AMBIGUOUS_BROADCAST_CODE: "ELECTRUM_AMBIGUOUS_BROADCAST",
  postElectrum: jest.fn(),
}));

jest.mock("../../api/channels/electrum/requests/getUnspent", () => ({
  getUnspentFormatted: jest.fn(),
  verifyUtxos: jest.fn(),
}));

jest.mock("../../api/channels/electrum/requests/getTransaction", () => ({
  getOneTransaction: jest.fn(),
}));

jest.mock("../../crypto/buildTx", () => ({
  buildSignedTx: jest.fn(),
}));

jest.mock("../../auth/authBox", () => ({
  requestPrivKey: jest.fn(() => Promise.resolve("mock-wif")),
}));

jest.mock("coinselect", () => ({
  __esModule: true,
  default: jest.fn(),
}));

jest.mock("bitgo-utxo-lib", () => ({
  address: {toOutputScript: recipient => Buffer.from(recipient)},
  networks: {
    default: {coin: "default"},
    ltc: {coin: "litecoin"},
  },
  Transaction: {
    fromHex: jest.fn(),
  },
}));

const TXID = "b".repeat(64);
const NETWORK = {coin: "litecoin"};
const COIN = {
  id: "LTC",
  decimals: 8,
  display_ticker: "LTC",
  electrum_endpoints: ["electrum.example:50001:t"],
  fee: 10000,
};
const USER = {
  id: "profile",
  accountHash: "profile",
  keys: {
    LTC: {
      electrum: {
        addresses: ["LTC-address"],
      },
    },
  },
};
const VERIFIED_UTXO = {
  txid: TXID,
  vout: 0,
  amountSats: 100000,
  reportedValueSats: 100000,
  verifiedValueSats: 100000,
  verifiedTxid: true,
  verifiedMerkle: true,
  interestSats: 0,
};
const REVIEWED_PAYMENT = {
  fromAddress: USER.keys.LTC.electrum.addresses[0],
  toAddress: "destination",
  value: "0.0009",
  fee: "0.0001",
};

const NO_RECONCILIATION_DELAY = {propagationDelayMs: 0};

describe("Electrum transaction flow security", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetUnresolvedElectrumBroadcasts();

    getUnspentFormatted.mockResolvedValue({
      utxoList: [VERIFIED_UTXO],
      unshieldedFunds: BigNumber(0),
    });
    // The listed inputs already carry their verification results.
    verifyUtxos.mockImplementation(async (coin, utxoList) => ({
      utxoList,
      rejected: [],
      unshieldedFunds: BigNumber(0),
    }));
    coinSelect.mockImplementation(inputs => ({
      inputs,
      outputs: [{value: 100000}],
      fee: 0,
    }));
    buildSignedTx.mockReturnValue("00");
    getOneTransaction.mockRejectedValue(new Error("transaction not found"));
    Transaction.fromHex.mockReturnValue({
      getId: () => TXID,
      get outs() {
        const recipient = buildSignedTx.mock.lastCall?.[0] || "destination";
        return [{value: 90000, script: Buffer.from(recipient)}];
      },
      byteLength: () => 192,
    });
  });

  it("verifies previous transactions with cross-server checks disabled", async () => {
    const result = await txPreflight(
      COIN,
      USER,
      "destination",
      BigNumber("0.0009"),
      {
        ...REVIEWED_PAYMENT,
        defaultFee: COIN.fee,
        network: NETWORK,
        verifyMerkle: false,
      },
      true,
    );

    expect(verifyUtxos).toHaveBeenCalledWith(
      COIN,
      [expect.objectContaining({txid: TXID, vout: 0})],
      false,
      undefined,
    );
    expect(coinSelect.mock.calls[0][0][0].value).toBe(100000);
    expect(buildSignedTx.mock.calls[0][4][0]).toEqual(
      expect.objectContaining({
        value: 100000,
        verifiedValueSats: 100000,
      }),
    );
    expect(result.err).toBe(false);
    expect(result.result.fee).toBe("0.0001");
  });

  it("rejects unverified inputs even when no cross-server check is requested", async () => {
    getUnspentFormatted.mockResolvedValue({
      utxoList: [
        {
          ...VERIFIED_UTXO,
          verifiedTxid: false,
          verifiedMerkle: false,
          verifiedValueSats: undefined,
        },
      ],
      unshieldedFunds: BigNumber(0),
    });

    await expect(txPreflight(
      COIN, USER, "destination", BigNumber("0.0009"),
      {...REVIEWED_PAYMENT, defaultFee: COIN.fee, network: NETWORK, verifyMerkle: false},
      true,
    )).rejects.toThrow("hash-verified previous transactions");

    expect(buildSignedTx).not.toHaveBeenCalled();
  });

  it("builds and sends from server-reported inputs at the lowest verification level", async () => {
    getUnspentFormatted.mockResolvedValue({
      utxoList: [
        {
          ...VERIFIED_UTXO,
          verifiedTxid: false,
          verifiedMerkle: false,
          verifiedValueSats: undefined,
        },
      ],
      unshieldedFunds: BigNumber(0),
    });
    postElectrum.mockResolvedValue({msg: "success", result: TXID});
    const settings = {
      ...REVIEWED_PAYMENT,
      defaultFee: COIN.fee,
      network: NETWORK,
      verifyMerkle: false,
      verifyTxid: false,
    };

    const review = await txPreflight(COIN, USER, "destination", BigNumber("0.0009"), settings, "electrum");
    expect(review).toMatchObject({err: false, result: {fee: "0.0001", value: "0.0009"}});
    expect(verifyUtxos).not.toHaveBeenCalled();

    await expect(sendRawTx(
      COIN, USER, "destination", BigNumber("0.0009"), {...settings, ...review.result}, NO_RECONCILIATION_DELAY,
    )).resolves.toMatchObject({result: {txid: TXID, utxoCrossChecked: false}});
    expect(buildSignedTx.mock.calls[0][4][0]).toEqual(expect.objectContaining({value: 100000}));
  });

  it("only requests signing on final submission, even when the router passes its channel", async () => {
    const result = await txPreflight(
      COIN, USER, "destination", BigNumber("0.0009"),
      {defaultFee: COIN.fee, network: NETWORK}, "electrum",
    );

    expect(result.result.value).toBe("0.0009");
    expect(buildSignedTx).not.toHaveBeenCalled();
  });

  it("preserves the reviewed send-max payment and returns KMD interest as change", async () => {
    const coin = {...COIN, id: "KMD"};
    const user = {accountHash: USER.accountHash, keys: {KMD: {electrum: {addresses: ["wallet"]}}}};
    const settings = {defaultFee: COIN.fee, network: {coin: "kmd"}, verifyMerkle: false};

    getUnspentFormatted.mockResolvedValue({
      utxoList: [{...VERIFIED_UTXO, interestSats: 5000, verifiedMerkle: false}],
      unshieldedFunds: BigNumber(0),
    });
    const {result: review} = await txPreflight(coin, user, "destination", BigNumber("0.001"), settings);
    expect(review.value).toBe("0.0009");
    expect(review.params.change).toBe(5000);

    Transaction.fromHex.mockReturnValue({
      getId: () => TXID,
      outs: [
        {value: 90000, script: Buffer.from("destination")},
        {value: 5000, script: Buffer.from("wallet")},
      ],
      byteLength: () => 226,
    });
    postElectrum.mockResolvedValue({result: TXID});

    const sent = await sendRawTx(
      coin, user, "destination", BigNumber(review.value), {...settings, ...review}, NO_RECONCILIATION_DELAY,
    );
    expect(sent.result).toMatchObject({value: review.value, fee: review.fee, utxoCrossChecked: false});
  });

  it.each([
    {fee: "0.00009"},
    {value: "0.001"},
    {toAddress: "previous-destination"},
    {fromAddress: "previous-wallet"},
  ])("requires a fresh review when the rebuilt payment differs from %j", async changed => {
    const review = {...REVIEWED_PAYMENT, ...changed, defaultFee: COIN.fee, network: NETWORK};

    await expect(sendRawTx(
      COIN, USER, "destination", BigNumber(review.value), review, NO_RECONCILIATION_DELAY,
    )).rejects.toThrow("Review the transaction again");

    expect(buildSignedTx).not.toHaveBeenCalled();
    expect(postElectrum).not.toHaveBeenCalled();
  });

  it("fails when Electrum under-reports a selected input", async () => {
    getUnspentFormatted.mockResolvedValue({
      utxoList: [
        {
          ...VERIFIED_UTXO,
          amountSats: 100000,
          reportedValueSats: 1000,
        },
      ],
      unshieldedFunds: BigNumber(0),
    });

    await expect(
      txPreflight(
        COIN,
        USER,
        "destination",
        BigNumber("0.0009"),
        {
          ...REVIEWED_PAYMENT,
          defaultFee: COIN.fee,
          network: NETWORK,
          verifyMerkle: false,
        },
        false,
      ),
    ).rejects.toThrow("does not match the hash-verified previous transaction");
  });

  it("keeps a proxy error without a node rejection code ambiguous", async () => {
    postElectrum.mockResolvedValue({msg: "error", result: "connection timed out"});

    const result = await pushTx(COIN, "00", NO_RECONCILIATION_DELAY);

    expect(result).toMatchObject({
      ambiguous: true,
      code: ELECTRUM_AMBIGUOUS_BROADCAST_CODE,
      err: true,
      localTxid: TXID,
      result: {detail: "connection timed out"},
    });
    expect(result.result.message).toBe(
      "The broadcast status of this transaction is unknown. It may or may not have been sent." +
      `\n\nTransaction ID: ${TXID}` +
      "\n\nCheck your transaction history before sending again." +
      "\n\nDetails: connection timed out",
    );
    // The signed transaction is looked up exactly once.
    expect(getOneTransaction).toHaveBeenCalledTimes(1);
    expect(postElectrum).toHaveBeenCalledTimes(1);
  });

  it("recognizes a structured RPC rejection as definite", async () => {
    postElectrum.mockResolvedValue({
      result: {code: -26, message: "txn-mempool-conflict"},
    });

    await expect(pushTx(COIN, "00", NO_RECONCILIATION_DELAY)).resolves.toMatchObject({
      ambiguous: false,
      code: -26,
      err: true,
      result: {message: "txn-mempool-conflict"},
    });
  });

  // Captured from a production Electrum proxy for a transaction its node refused.
  const SERVER_WORDED_REJECTION =
    "the transaction was rejected by network rules.\n\nTX decode failed\n[00]";

  it.each([
    ["an error object", {msg: "error", result: {code: 1, message: SERVER_WORDED_REJECTION}}, 1],
    ["an error string", {msg: "error", result: SERVER_WORDED_REJECTION}, ELECTRUM_BROADCAST_REJECTED_CODE],
    ["a result string", {msg: "success", result: SERVER_WORDED_REJECTION}, ELECTRUM_BROADCAST_REJECTED_CODE],
  ])("recognizes a rejection worded by the Electrum server, sent as %s, as definite", async (_form, response, code) => {
    postElectrum.mockResolvedValue(response);

    await expect(pushTx(COIN, "00", NO_RECONCILIATION_DELAY)).resolves.toMatchObject({
      ambiguous: false,
      code,
      err: true,
      localTxid: TXID,
      result: {message: SERVER_WORDED_REJECTION},
    });
    // A definite rejection needs no lookup.
    expect(getOneTransaction).not.toHaveBeenCalled();
  });

  it("looks up a transaction the Electrum server refuses as already known", async () => {
    postElectrum.mockResolvedValue({
      msg: "error",
      result: {
        code: 1,
        message: "the transaction was rejected by network rules.\n\ntransaction already in block chain\n[00]",
      },
    });
    getOneTransaction.mockResolvedValue({result: "00"});

    await expect(pushTx(COIN, "00", NO_RECONCILIATION_DELAY)).resolves.toMatchObject({
      reconciled: true, result: {txid: TXID},
    });
    expect(getOneTransaction).toHaveBeenCalledWith(COIN, TXID);
  });

  it("reconciles an already-known transaction returned inside a rejection envelope", async () => {
    postElectrum.mockResolvedValue({result: {code: -26, message: "txn-already-in-mempool"}});
    getOneTransaction.mockResolvedValue({result: "00"});

    await expect(pushTx(COIN, "00", NO_RECONCILIATION_DELAY)).resolves.toMatchObject({
      reconciled: true, result: {txid: TXID},
    });
  });

  it("returns an ambiguous state when a success response has no txid", async () => {
    postElectrum.mockResolvedValue({msg: "success", result: "not-a-txid"});

    await expect(pushTx(COIN, "00", NO_RECONCILIATION_DELAY)).resolves.toMatchObject({
      ambiguous: true,
      code: ELECTRUM_AMBIGUOUS_BROADCAST_CODE,
      err: true,
      localTxid: TXID,
    });
  });

  it("rejects a server txid that does not match the locally signed transaction", async () => {
    const wrongTxid = "c".repeat(64);
    postElectrum.mockResolvedValue({msg: "success", result: wrongTxid});

    await expect(pushTx(COIN, "00", NO_RECONCILIATION_DELAY)).resolves.toMatchObject({
      ambiguous: true,
      code: ELECTRUM_AMBIGUOUS_BROADCAST_CODE,
      err: true,
      localTxid: TXID,
      serverTxid: wrongTxid,
    });
  });

  it("returns an ambiguous state when the response is lost after dispatch", async () => {
    const error = new Error("connection reset");
    error.ambiguousBroadcast = true;
    postElectrum.mockRejectedValue(error);

    await expect(pushTx(COIN, "00", NO_RECONCILIATION_DELAY)).resolves.toMatchObject({
      ambiguous: true,
      code: ELECTRUM_AMBIGUOUS_BROADCAST_CODE,
      err: true,
      localTxid: TXID,
    });
  });

  it("safely reconciles response loss only when exact local tx lookup succeeds", async () => {
    const error = new Error("connection reset");
    error.ambiguousBroadcast = true;
    postElectrum.mockRejectedValue(error);
    getOneTransaction.mockResolvedValue({result: "00"});

    await expect(pushTx(COIN, "00", NO_RECONCILIATION_DELAY)).resolves.toEqual({
      err: false,
      reconciled: true,
      result: {
        params: {reconciled: true},
        txid: TXID,
      },
    });
    expect(getOneTransaction).toHaveBeenCalledWith(COIN, TXID);
  });

  it("keeps response loss ambiguous when lookup returns a different transaction", async () => {
    const error = new Error("connection reset");
    error.ambiguousBroadcast = true;
    postElectrum.mockRejectedValue(error);
    getOneTransaction.mockResolvedValue({result: "different-raw-transaction"});
    Transaction.fromHex.mockImplementation(rawTransaction => ({
      getId: () =>
        rawTransaction === "different-raw-transaction"
          ? "e".repeat(64)
          : TXID,
      outs: [{value: 90000}],
      byteLength: () => 192,
    }));

    await expect(pushTx(COIN, "00", NO_RECONCILIATION_DELAY)).resolves.toMatchObject({
      ambiguous: true,
      code: ELECTRUM_AMBIGUOUS_BROADCAST_CODE,
      err: true,
      localTxid: TXID,
    });
  });

  it("bounds an unavailable exact-transaction reconciliation lookup", async () => {
    jest.useFakeTimers();
    getOneTransaction.mockReturnValue(new Promise(() => {}));

    try {
      const reconciliation = reconcileElectrumBroadcast(
        COIN,
        TXID,
        NETWORK,
        {
          requestTimeoutMs: 25,
          propagationDelayMs: 0,
        },
      );
      jest.advanceTimersByTime(25);

      await expect(reconciliation).resolves.toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it("waits only a few seconds for propagation before the single lookup", async () => {
    let releaseDelay;
    const wait = jest.fn(
      () => new Promise(resolve => {
        releaseDelay = resolve;
      }),
    );
    getOneTransaction.mockResolvedValue({result: "00"});
    const onReconciliationStatus = jest.fn();

    const reconciliation = reconcileElectrumBroadcast(
      COIN,
      TXID,
      NETWORK,
      {wait, onReconciliationStatus},
    );

    await Promise.resolve();
    expect(wait).toHaveBeenCalledWith(
      ELECTRUM_RECONCILIATION_PROPAGATION_DELAY_MS,
    );
    expect(ELECTRUM_RECONCILIATION_PROPAGATION_DELAY_MS).toBeLessThanOrEqual(5000);
    expect(getOneTransaction).not.toHaveBeenCalled();

    releaseDelay();

    await expect(reconciliation).resolves.toBe(true);
    expect(getOneTransaction).toHaveBeenCalledWith(COIN, TXID);
    expect(onReconciliationStatus.mock.calls).toEqual([
      [
        expect.objectContaining({
          phase: 'waiting',
          delayMs: ELECTRUM_RECONCILIATION_PROPAGATION_DELAY_MS,
          txid: TXID,
          coinId: COIN.id,
        }),
      ],
      [
        expect.objectContaining({
          phase: 'checking',
          delayMs: ELECTRUM_RECONCILIATION_PROPAGATION_DELAY_MS,
          txid: TXID,
          coinId: COIN.id,
        }),
      ],
    ]);
  });

  it("reads reconciliation options from params when the router passes channelId sixth", async () => {
    const error = new Error("connection reset");
    error.ambiguousBroadcast = true;
    postElectrum.mockRejectedValue(error);
    getOneTransaction.mockResolvedValue({result: "00"});
    const onReconciliationStatus = jest.fn();

    await expect(
      sendRawTx(
        COIN,
        USER,
        "destination",
        BigNumber("0.0009"),
        {
          ...REVIEWED_PAYMENT,
          defaultFee: COIN.fee,
          network: NETWORK,
          verifyMerkle: false,
          reconciliationOptions: {
            propagationDelayMs: 0,
            onReconciliationStatus,
          },
        },
        "electrum",
      ),
    ).resolves.toMatchObject({
      reconciled: true,
      result: {txid: TXID},
    });
    expect(onReconciliationStatus.mock.calls).toEqual([
      [expect.objectContaining({phase: 'waiting', delayMs: 0, txid: TXID})],
      [expect.objectContaining({phase: 'checking', delayMs: 0, txid: TXID})],
    ]);
  });

  it("reports an unknown broadcast status with the txid when the lookup finds nothing", async () => {
    const error = new Error("connection reset");
    error.ambiguousBroadcast = true;
    postElectrum.mockRejectedValue(error);

    const failure = await sendRawTx(
      COIN,
      USER,
      "destination",
      BigNumber("0.0009"),
      {
        ...REVIEWED_PAYMENT,
        defaultFee: COIN.fee,
        network: NETWORK,
        verifyMerkle: false,
      },
      NO_RECONCILIATION_DELAY,
    ).catch(e => e);

    expect(failure).toMatchObject({
      ambiguousBroadcast: true,
      code: ELECTRUM_AMBIGUOUS_BROADCAST_CODE,
      localTxid: TXID,
    });
    expect(failure.message).toContain("broadcast status of this transaction is unknown");
    expect(failure.message).toContain(`Transaction ID: ${TXID}`);
    expect(failure.message).toContain("Check your transaction history before sending again.");
    expect(getOneTransaction).toHaveBeenCalledTimes(1);
    expect(postElectrum).toHaveBeenCalledTimes(1);
  });

  it("treats the send as successful when the lookup finds the signed transaction", async () => {
    const error = new Error("connection reset");
    error.ambiguousBroadcast = true;
    postElectrum.mockRejectedValue(error);
    getOneTransaction.mockResolvedValue({result: "00"});

    await expect(
      sendRawTx(
        COIN,
        USER,
        "destination",
        BigNumber("0.0009"),
        {
          ...REVIEWED_PAYMENT,
          defaultFee: COIN.fee,
          network: NETWORK,
          verifyMerkle: false,
        },
        NO_RECONCILIATION_DELAY,
      ),
    ).resolves.toMatchObject({
      err: false,
      result: {txid: TXID, toAddress: "destination", value: "0.0009", fee: "0.0001"},
    });
    expect(postElectrum).toHaveBeenCalledTimes(1);
  });

  describe("after a send whose broadcast status stayed unknown", () => {
    const params = {
      ...REVIEWED_PAYMENT,
      defaultFee: COIN.fee,
      network: NETWORK,
      verifyMerkle: false,
    };
    const send = (destination, options = NO_RECONCILIATION_DELAY, user = USER) =>
      sendRawTx(
        COIN,
        user,
        destination,
        BigNumber("0.0009"),
        {
          ...params,
          toAddress: destination,
          fromAddress: user.keys.LTC.electrum.addresses[0],
        },
        options,
      );
    // What a production Electrum proxy answers for a transaction its node does not have.
    const NOT_ON_NETWORK = {
      result: {
        code: 2,
        message: "daemon error: DaemonError({'code': -5, 'message': 'No information available about transaction'})",
      },
    };

    beforeEach(async () => {
      const responseLoss = new Error("connection reset");
      responseLoss.ambiguousBroadcast = true;
      postElectrum
        .mockRejectedValueOnce(responseLoss)
        .mockResolvedValue({msg: "success", result: TXID});

      await expect(send("destination")).rejects.toMatchObject({
        ambiguousBroadcast: true,
        localTxid: TXID,
      });

      [getOneTransaction, getUnspentFormatted, buildSignedTx, postElectrum].forEach(
        mock => mock.mockClear(),
      );
    });

    it("stops the next send from that address when the earlier transaction is on the network", async () => {
      getOneTransaction.mockResolvedValue({result: "00"});

      const failure = await send("different-destination").catch(e => e);

      expect(failure).toMatchObject({
        code: ELECTRUM_EARLIER_BROADCAST_SENT_CODE,
        earlierBroadcastSent: true,
        earlierTxids: [TXID],
      });
      expect(failure.message).toContain(`Transaction ID:\n${TXID}`);
      expect(failure.message).toContain("Nothing new was sent.");
      expect(getOneTransaction).toHaveBeenCalledWith(COIN, TXID);
      // Nothing was listed, built, signed or broadcast for the new payment.
      expect(getUnspentFormatted).not.toHaveBeenCalled();
      expect(buildSignedTx).not.toHaveBeenCalled();
      expect(postElectrum).not.toHaveBeenCalled();

      // The earlier payment is accounted for, so a fresh review can be sent.
      getOneTransaction.mockClear();
      await expect(send("different-destination")).resolves.toMatchObject({
        result: {txid: TXID, toAddress: "different-destination"},
      });
      expect(getOneTransaction).not.toHaveBeenCalled();
    });

    it("sends once a server answers without the earlier transaction, and does not ask again", async () => {
      getOneTransaction.mockResolvedValue(NOT_ON_NETWORK);

      await expect(send("different-destination")).resolves.toMatchObject({
        result: {txid: TXID, toAddress: "different-destination"},
      });
      expect(getOneTransaction).toHaveBeenCalledTimes(1);
      expect(getOneTransaction).toHaveBeenCalledWith(COIN, TXID);
      // The lookup comes before anything is built for the new payment.
      expect(getOneTransaction.mock.invocationCallOrder[0]).toBeLessThan(
        getUnspentFormatted.mock.invocationCallOrder[0],
      );
      expect(buildSignedTx).toHaveBeenCalledTimes(1);
      expect(postElectrum).toHaveBeenCalledTimes(1);

      getOneTransaction.mockClear();
      await send("different-destination");
      expect(getOneTransaction).not.toHaveBeenCalled();
    });

    it("does not hold a send back when the lookup cannot be completed, and repeats it before the next one", async () => {
      getOneTransaction.mockRejectedValue(new Error("network unavailable"));

      await expect(send("different-destination")).resolves.toMatchObject({
        result: {txid: TXID, toAddress: "different-destination"},
      });
      expect(getOneTransaction).toHaveBeenCalledTimes(1);

      await send("different-destination");
      expect(getOneTransaction).toHaveBeenCalledTimes(2);
    });

    it("does not check sends from another address", async () => {
      const other = {
        ...USER,
        keys: {LTC: {electrum: {addresses: ["other-LTC-address"]}}},
      };

      await expect(send("destination", NO_RECONCILIATION_DELAY, other)).resolves.toMatchObject({
        result: {txid: TXID},
      });
      expect(getOneTransaction).not.toHaveBeenCalled();
    });

    it("gives relays the rest of the settle time and reports the check as an earlier transaction", async () => {
      const wait = jest.fn(() => Promise.resolve());
      const onReconciliationStatus = jest.fn();
      getOneTransaction.mockResolvedValue(NOT_ON_NETWORK);

      await send("different-destination", {wait, onReconciliationStatus});

      expect(wait).toHaveBeenCalledTimes(1);
      expect(wait.mock.calls[0][0]).toBeGreaterThan(0);
      expect(wait.mock.calls[0][0]).toBeLessThanOrEqual(
        ELECTRUM_UNRESOLVED_BROADCAST_SETTLE_MS,
      );
      expect(onReconciliationStatus.mock.calls.map(([status]) => status)).toEqual([
        expect.objectContaining({earlier: true, phase: "waiting", txid: TXID}),
        expect.objectContaining({earlier: true, phase: "checking", txid: TXID}),
      ]);
    });
  });

  it("reports a definite node rejection as the node's error and allows another send", async () => {
    postElectrum
      .mockResolvedValueOnce({
        msg: "error",
        error: {code: -26, message: "mandatory-script-verify-flag-failed"},
      })
      .mockResolvedValueOnce({msg: "success", result: TXID});
    const params = {
      ...REVIEWED_PAYMENT,
      defaultFee: COIN.fee,
      network: NETWORK,
      verifyMerkle: false,
    };

    await expect(
      sendRawTx(
        COIN,
        USER,
        "destination",
        BigNumber("0.0009"),
        params,
        NO_RECONCILIATION_DELAY,
      ),
    ).rejects.toMatchObject({
      ambiguousBroadcast: false,
      code: -26,
      message: "mandatory-script-verify-flag-failed",
    });
    // A definite rejection needs no lookup.
    expect(getOneTransaction).not.toHaveBeenCalled();

    await expect(
      sendRawTx(
        COIN,
        USER,
        "different-destination",
        BigNumber("0.0009"),
        {...params, toAddress: "different-destination"},
        NO_RECONCILIATION_DELAY,
      ),
    ).resolves.toMatchObject({result: {txid: TXID}});

    expect(buildSignedTx).toHaveBeenCalledTimes(2);
    expect(postElectrum).toHaveBeenCalledTimes(2);
  });

  it("accepts only a valid transaction id as broadcast success", async () => {
    const wait = jest.fn(() => Promise.resolve());
    const onReconciliationStatus = jest.fn();
    postElectrum.mockResolvedValue({msg: "success", result: TXID});

    await expect(
      pushTx(COIN, "00", {wait, onReconciliationStatus}),
    ).resolves.toEqual({
      err: false,
      result: {params: {}, txid: TXID},
    });
    expect(wait).not.toHaveBeenCalled();
    expect(onReconciliationStatus).not.toHaveBeenCalled();
  });
});
