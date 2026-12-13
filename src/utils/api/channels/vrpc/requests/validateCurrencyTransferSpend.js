import BigNumber from "bignumber.js";

/** Account for everything leaving the payer after the requested outputs and change were verified. */
export const validateCurrencyTransferSpend = ({
  validation,
  currency,
  satoshis,
  systemId,
  transferFees,
  parentFee,
}) => {
  const deltas = new Map();
  const currencies = new Set([
    currency, systemId, ...Object.keys(transferFees),
    ...Object.keys(validation.in), ...Object.keys(validation.change),
  ]);

  for (const id of currencies) {
    const debit = BigNumber(validation.in[id] || 0).minus(validation.change[id] || 0);
    const sent = id === currency ? BigNumber(satoshis) : BigNumber(0);
    const fee = debit.minus(sent);

    // Only the native currency can pay the parent fee. Other currencies must
    // return every remaining unit after the explicitly quoted transfer fee.
    const explicit = BigNumber(transferFees[id]?.toString() || 0);
    const maximum = id === systemId ? explicit.plus(parentFee) : explicit;
    if (!fee.isInteger() || !fee.gte(explicit) || !fee.lte(maximum)) {
      throw new Error(`Funded transaction fee differs from the approved fee for ${id}.`);
    }

    // Report the wallet's actual debit in each currency. A reserve transfer
    // includes its explicit fee even when the parent fee is paid separately.
    validation.sent[id] = sent.toFixed(0);
    validation.fees[id] = fee.toFixed(0);
    deltas.set(id, debit.negated());
  }

  return deltas;
};
