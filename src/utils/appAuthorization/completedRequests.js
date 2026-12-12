// A completed delegated operation needs only identifiers and submission
// evidence beside its frozen signed response.
const RECEIPT_FIELDS = [
  'systemId',
  'txid',
  'type',
  'status',
  'admittedAt',
];

const retainFields = (value, fields) => {
  if (value == null) return value;
  const retained = {};
  for (const field of fields) {
    if (Object.prototype.hasOwnProperty.call(value, field)) {
      retained[field] = value[field];
    }
  }
  return Object.keys(retained).length === Object.keys(value).length
    ? value
    : retained;
};

// Preserve references when nothing changes so progress updates can skip a
// storage write. Copy changed records; callers may still be displaying them.
const compactRecords = (records, compact) => {
  let updated = records;
  for (const [id, record] of Object.entries(records || {})) {
    const next = compact(record);
    if (next !== record) {
      if (updated === records) updated = {...records};
      updated[id] = next;
    }
  }
  return updated;
};

export const compactCompletedDelegatedOperation = operation => {
  // A reservation or transaction receipt alone is not a completed request.
  // The signed response is the durable result used for every subsequent retry.
  if (!operation.responseHex) return operation;

  const steps = compactRecords(operation.steps, step => {
    const receipt = retainFields(step.receipt, RECEIPT_FIELDS);
    if (
      !Object.prototype.hasOwnProperty.call(step, 'resultHex') &&
      receipt === step.receipt
    ) {
      return step;
    }

    const compacted = {...step};
    delete compacted.resultHex;
    if (step.receipt != null) compacted.receipt = receipt;
    return compacted;
  });
  return steps === operation.steps ? operation : {...operation, steps};
};

