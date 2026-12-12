let mockJob;
const mockState = {authentication: {activeAccount: {accountHash: 'alice'}}};
const mockScope = {sessionScope: {accountHash: 'alice'}};
const mockCreateUpdate = jest.fn();
const mockCreateBatch = jest.fn();
const mockGiftFunding = jest.fn();
const mockSpendable = jest.fn();
const mockSign = jest.fn();
const mockOpenKeys = jest.fn();
const mockRequestPrivateKey = jest.fn();
const mockWalletKeys = jest.fn();
const mockConfirmFees = jest.fn();
const mockVerifiedFees = jest.fn();
const mockIdentity = {clearContentMultiMap: jest.fn()};
const mockWrites = jest.fn();
const mockWatch = jest.fn();

jest.mock('../../../store', () => ({getState: () => mockState}));
jest.mock('../../appAuthorization/jobs', () => ({
  captureAuthorizationContext: options => options || mockScope,
  assertAuthorizationContext: jest.fn(),
  watchAuthorizationJobs: (...args) => mockWatch(...args),
  updateAuthorizationJob: async (_id, update, context) => {
    mockWrites(context);
    mockJob =
      typeof update === 'function' ? update(mockJob) : {...mockJob, ...update};
    return mockJob;
  },
}));
jest.mock('../../api/channels/verusid/requests/getIdentity', () => ({
  getIdentity: async () => ({result: {blockheight: 10}}),
}));
jest.mock('../../api/channels/verusid/requests/updateIdentity', () => ({
  getUpdatableIdentity: async () => ({tx: 'old-id-tx', identity: mockIdentity}),
  createUpdateIdentityTxWithUtxos: (...args) => mockCreateUpdate(...args),
}));
jest.mock('../../api/channels/vrpc/requests/getAddressUtxos', () => ({
  getSpendableUtxos: (...args) => mockSpendable(...args),
}));
jest.mock('../../api/channels/vrpc/callCreators', () => ({
  getTransaction: jest.fn(),
  getBlock: jest.fn(),
}));
jest.mock('../../identityManagement/identityDefinition', () => ({
  buildModifiedIdentity: () => mockIdentity,
}));
jest.mock('../../identityUpdate/verifiedSubmission', () => ({
  captureIdentityUpdateContext: options => options,
  getIdentityUpdateLockContext: jest.fn(),
  submitReviewedIdentityUpdate: (...args) => mockSign(...args),
}));
jest.mock('../../CoinData/CoinDirectory', () => ({
  CoinDirectory: {
    getBasicCoinObj: () => ({
      id: 'VRSC',
      system_id: 'chain',
      vrpc_endpoints: ['rpc'],
      bitgojs_network_key: 'verus',
    }),
  },
}));
jest.mock('../../vrpc/vrpcInterface', () => ({
  initEndpoint: jest.fn(),
  getVerusIdInterface: () => ({
    createUpdateIdentitiesTransaction: (...args) => mockCreateBatch(...args),
  }),
}));
jest.mock('../../auth/authBox', () => ({
  requestPrivKey: (...args) => mockRequestPrivateKey(...args),
}));
jest.mock('../../spendableKey/reviewFees', () => ({
  confirmVerifiedClaimFees: (...args) => mockConfirmFees(...args),
  verifiedClaimFees: (...args) => mockVerifiedFees(...args),
}));
jest.mock('../../appAuthorization/controls', () => ({
  walletAuthorizationKeys: (...args) => mockWalletKeys(...args),
  assertIndependentIdentityControl: (...args) => mockOpenKeys(...args),
}));
jest.mock('../../appAuthorization/funding', () => ({
  authorizationFee: () => 10000,
  prepareAuthorizationGiftFunding: (...args) => mockGiftFunding(...args),
}));

const {address, ECPair, TransactionBuilder, networks} = require('@bitgo/utxo-lib');
const {normalizeIdentityKeyID} = require('verusid-ts-client');
const {
  confirmAuthorizationFees,
  submitAccessRemoval,
  submitAuthorizationUpdate,
} = require('../../appAuthorization/transactions');
// Tests name the saved job by its ID. The submitter receives the job itself.
const submitForJob = (jobId, options, context) =>
  submitAuthorizationUpdate(jobId == null ? null : mockJob, options, context);
const submitAuthorizationIdentityUpdate = async (...args) => {
  const {job} = await submitForJob(...args);
  return job.receipts.at(-1);
};
const userKey = ECPair.fromPrivateKeyBuffer(
  Buffer.alloc(32, 1),
  networks.verus,
);
const storageKey = ECPair.fromPrivateKeyBuffer(
  Buffer.alloc(32, 2),
  networks.verus,
);
const authorityKey = ECPair.fromPrivateKeyBuffer(
  Buffer.alloc(32, 3),
  networks.verus,
);
const storageKeyID = normalizeIdentityKeyID(storageKey.getPublicKeyBuffer());
const tx = new TransactionBuilder(networks.verus);
tx.setVersion(4);
tx.setVersionGroupId(0x892f2085);
tx.setExpiryHeight(100);
tx.addInput(Buffer.alloc(32, 9), 0);
tx.addOutput(userKey.getAddress(), 10000);
const rawTx = tx.buildIncomplete().toHex();
const txid = tx.buildIncomplete().getId();
const user = {identityID: 'user', systemID: 'chain'};

// Keep real monetary scripts in the constructed result so this test exercises
// the same payer check used between the SDK builder and the fee review.
const fundingInput = (key, txid = 'funds') => ({
  txid,
  outputIndex: 0,
  address: key.getAddress(),
  script: address.toOutputScript(key.getAddress(), networks.verus).toString('hex'),
  satoshis: 20000,
});
const walletInput = fundingInput(userKey);
const donorInput = fundingInput(authorityKey, 'donor-funding');

beforeEach(() => {
  jest.clearAllMocks();
  mockJob = {
    id: 'job',
    systemId: 'chain',
    selectedIdentity: user,
    expiryTime: Math.floor(Date.now() / 1000) + 60,
  };
  mockWalletKeys.mockReturnValue([
    {
      keyID: storageKeyID,
      coin: {id: 'VRSC', bitgojs_network_key: 'verus'},
      channel: 'vrpc',
    },
  ]);
  mockRequestPrivateKey.mockResolvedValue(storageKey.toWIF());
  mockOpenKeys.mockImplementation(async (identity, _context, callback) =>
    callback(identity.identityID === 'authority' ? authorityKey : userKey),
  );
  mockSpendable.mockResolvedValue([walletInput]);
  mockCreateUpdate.mockImplementation(async ({utxos, changeAaddr}) => ({
    hex: rawTx,
    utxos,
    fundingApproval: {
      identity: {txid: 'user-id', outputIndex: 0},
      changeAddress: changeAaddr,
      nativeFee: '10000',
    },
  }));
  mockCreateBatch.mockImplementation(async (_updates, changeAddress, inputs) => ({
    hex: rawTx,
    utxos: [
      {txid: 'user-id', outputIndex: 0},
      {txid: 'storage-id', outputIndex: 0},
      ...inputs,
    ],
    fundingApproval: {
      nativeFee: '10000',
      changeAddress,
      identities: [
        {identityAddress: 'user', txid: 'user-id', outputIndex: 0},
        {identityAddress: 'storage', txid: 'storage-id', outputIndex: 0},
      ],
    },
  }));
  mockConfirmFees.mockResolvedValue(true);
  mockGiftFunding.mockReturnValue({
    changeAddress: 'storage',
    nativeFee: '10000',
    allocatedAtomic: '10000',
    currencyTransferOutputs: [{address: 'user-reserve'}, {address: 'storage-funds'}],
    allocation: {
      currency: 'chain',
      reserve: {identityID: 'user', atomic: '2500', coins: '0.000025'},
      storage: [{identityID: 'storage', atomic: '7500', coins: '0.000075'}],
    },
  });
  mockVerifiedFees.mockReturnValue([
    {currency: 'chain', atomic: '10000', coins: '0.0001'},
  ]);
  require('../../appAuthorization/jobs')
    .assertAuthorizationContext.mockReset()
    .mockImplementation(context => context.assertActive?.());
  // The saved test transaction expires at height 100.
  require('../../identityUpdate/verifiedSubmission')
    .getIdentityUpdateLockContext.mockResolvedValue({nextBlockHeight: 50});
  mockSign.mockImplementation(async options => {
    await options.getKeys();
    await options.beforeSend();
    return {txid};
  });
});

test('funds access removal from current wallet and selected identity addresses with distinct authority keys', async () => {
  const beforeSend = jest.fn(async () => {
    expect(mockJob.receipts).toBeUndefined();
  });
  const receipt = await submitAuthorizationIdentityUpdate('job', {
    identityID: 'storage',
    systemID: 'chain',
    signingIdentity: user,
    signingIdentities: [{identityID: 'authority', systemID: 'chain'}],
    signingKeyIDs: [storageKeyID],
    beforeSend,
  });
  expect(mockSpendable).toHaveBeenCalledWith(
    'chain',
    'chain',
    expect.arrayContaining([
      'user',
      'storage',
      userKey.getAddress(),
      storageKey.getAddress(),
      authorityKey.getAddress(),
    ]),
  );
  expect(mockCreateUpdate).toHaveBeenCalledWith(
    expect.objectContaining({utxos: [walletInput], changeAaddr: userKey.getAddress()}),
  );
  expect(mockRequestPrivateKey).toHaveBeenCalledWith('VRSC', 'vrpc', mockScope);
  expect(mockConfirmFees).toHaveBeenCalled();
  expect(receipt).toMatchObject({txid, expiryHeight: 100});
  expect(beforeSend).toHaveBeenCalledTimes(1);
});

test('records the transaction in one unconditional write after the broadcast', async () => {
  // Nothing is saved while the transaction is signed and checked.
  const beforeSend = jest.fn(async () => {
    expect(mockJob.receipts).toBeUndefined();
    expect(mockWrites).not.toHaveBeenCalled();
  });
  const context = {...mockScope, network: '{}', signal: {aborted: false}};
  // An earlier transaction on this system expired; one on another system stays.
  const storage = {txid: 'storage-tx', systemId: 'storage-chain', expiryHeight: 90};
  mockSign.mockImplementationOnce(async options => {
    await options.beforeSend();
    mockJob = {
      ...mockJob,
      cancelled: true,
      receipts: [storage, {txid: 'old', systemId: 'chain', expiryHeight: 50}],
    };
    return {txid};
  });

  const {job} = await submitForJob('job', {...user, beforeSend}, context);

  expect(beforeSend).toHaveBeenCalledTimes(1);
  expect(mockWrites).toHaveBeenCalledTimes(1);
  // The write is bound to the session alone, and no state of the job or of
  // any other job can refuse it.
  expect(mockWrites).toHaveBeenCalledWith({
    sessionScope: mockScope.sessionScope,
    network: '{}',
  });
  // No signed bytes, inputs or funding approval are stored.
  expect(job).toBe(mockJob);
  expect(mockJob.receipts).toEqual([
    storage,
    {txid, systemId: 'chain', expiryHeight: 100},
  ]);
  // The poller starts watching the new transaction.
  expect(mockWatch).toHaveBeenCalledTimes(1);
});

test('reuses the keys and identity revisions its caller already holds', async () => {
  const signingKeys = [userKey.toWIF()];
  const reviewed = {
    systemID: 'chain',
    txid: 'user-id',
    vout: 0,
    blockheight: 77,
    identity: {identityaddress: 'user'},
  };
  mockSign.mockImplementationOnce(async options => {
    expect(await options.getKeys()).toEqual([[userKey.toWIF()]]);
    await options.beforeSend();
    return {txid};
  });

  await submitAuthorizationUpdate(mockJob, {
    ...user,
    signingKeys,
    reviewedIdentities: [reviewed],
  });

  expect(mockOpenKeys).not.toHaveBeenCalled();
  expect(mockCreateUpdate).toHaveBeenCalledWith(
    expect.objectContaining({idHeight: 77}),
  );
  // Opened keys never outlive the submission.
  expect(signingKeys).toEqual([]);
});

test('rejects a mismatched storage private key before preparing or signing', async () => {
  mockRequestPrivateKey.mockResolvedValue(authorityKey.toWIF());
  await expect(
    submitAuthorizationIdentityUpdate('job', {
      identityID: 'storage',
      systemID: 'chain',
      signingIdentity: user,
      signingKeyIDs: [storageKeyID],
    }),
  ).rejects.toThrow('does not match');
  expect(mockCreateUpdate).not.toHaveBeenCalled();
  expect(mockSign).not.toHaveBeenCalled();
});

test('does not sign or persist a transaction when verified fees are declined', async () => {
  mockConfirmFees.mockResolvedValue(false);
  await expect(
    submitAuthorizationIdentityUpdate('job', {...user}),
  ).rejects.toThrow('cancelled before signing');
  expect(mockSign).not.toHaveBeenCalled();
  expect(mockJob.receipts).toBeUndefined();
});

test('shows only verified fees before signing through the screen callback', async () => {
  const confirmFees = jest.fn(async summary => {
    expect(mockSign).not.toHaveBeenCalled();
    expect(mockJob.receipts).toBeUndefined();
    expect(summary).toEqual({
      type: 'removal',
      identityID: 'user',
      systemID: 'chain',
      transactionCount: 1,
      fees: [
        {currency: 'chain', atomic: '10000', coins: '0.0001', ticker: 'VRSC'},
      ],
    });
    return true;
  });

  await submitAuthorizationIdentityUpdate(
    'job',
    {...user},
    {...mockScope, confirmFees},
  );
  expect(confirmFees).toHaveBeenCalledTimes(1);
  expect(mockVerifiedFees).toHaveBeenCalledTimes(1);
  expect(mockConfirmFees).not.toHaveBeenCalled();
  expect(mockSign).toHaveBeenCalledTimes(1);
});

test('gift splits funds between user and storage in one reviewed batch', async () => {
  const fundingUtxos = [donorInput];
  const sign = mockSign.getMockImplementation();
  mockSign.mockImplementationOnce(async options => {
    const signingKeys = await options.getKeys();
    expect(signingKeys[0]).toContain(userKey.toWIF());
    expect(signingKeys[2]).toEqual([authorityKey.toWIF()]);
    return sign(options);
  });
  const confirmFees = jest.fn(async summary => {
    expect(summary).toMatchObject({
      type: 'authorization',
      transactionCount: 1,
      paidFromGift: true,
      giftAllocation: mockGiftFunding().allocation,
    });
    expect(mockSign).not.toHaveBeenCalled();
    return true;
  });
  await submitAuthorizationIdentityUpdate(
    'job',
    {
      ...user,
      updates: [{identityID: 'user'}, {identityID: 'storage'}],
      signingIdentities: [user],
      donorKeys: [authorityKey.toWIF()],
      fundingUtxos,
      giftFunding: {userIdentityID: 'user', storageIdentities: []},
      sweepFunding: true,
    },
    {...mockScope, confirmFees},
  );
  expect(mockCreateBatch).toHaveBeenCalledWith(
    [
      {
        identity: mockIdentity,
        rawIdentityTransaction: 'old-id-tx',
        identityTransactionHeight: 10,
      },
      {
        identity: mockIdentity,
        rawIdentityTransaction: 'old-id-tx',
        identityTransactionHeight: 10,
      },
    ],
    'storage',
    fundingUtxos,
    expect.objectContaining({
      useAllFundingInputs: true,
      nativeFee: '10000',
      currencyTransferOutputs: mockGiftFunding().currencyTransferOutputs,
    }),
  );
  expect(mockCreateUpdate).not.toHaveBeenCalled();
  expect(mockSpendable).not.toHaveBeenCalled();
  expect(mockOpenKeys).toHaveBeenCalledTimes(1);
  expect(mockSign).toHaveBeenCalledTimes(1);
  expect(mockJob.receipts.at(-1)).toMatchObject({txid});
});

test('combined storage and approval removal presents one removal fee review', async () => {
  const confirmFees = jest.fn(async summary => {
    expect(summary).toMatchObject({
      type: 'removal',
      transactionCount: 1,
    });
    expect(summary.paidFromGift).not.toBe(true);
    return true;
  });
  await submitAuthorizationIdentityUpdate(
    'job',
    {
      ...user,
      updates: [{identityID: 'storage'}, {identityID: 'user'}],
      signingIdentities: [user],
      signingKeyIDs: [normalizeIdentityKeyID(storageKey.getPublicKeyBuffer())],
      feeType: 'removal',
    },
    {...mockScope, confirmFees},
  );
  expect(confirmFees).toHaveBeenCalledTimes(1);
  expect(mockCreateBatch).toHaveBeenCalledTimes(1);
  expect(mockSign).toHaveBeenCalledTimes(1);
  expect(mockJob.receipts.at(-1)).toMatchObject({txid});
});

test('declining the screen fee review leaves the unsigned job resumable', async () => {
  await expect(
    submitAuthorizationIdentityUpdate(
      'job',
      {...user},
      {...mockScope, confirmFees: async () => false},
    ),
  ).rejects.toMatchObject({code: 'AUTHORIZATION_FEES_DECLINED'});
  expect(mockSign).not.toHaveBeenCalled();
  expect(mockJob.receipts).toBeUndefined();
});

test('unverified fees never reach the screen or the signer', async () => {
  const confirmFees = jest.fn();
  mockVerifiedFees.mockImplementationOnce(() => {
    throw new Error('The claim fee has not been verified.');
  });
  await expect(
    submitAuthorizationIdentityUpdate(
      'job',
      {...user},
      {...mockScope, confirmFees},
    ),
  ).rejects.toThrow('not been verified');
  expect(confirmFees).not.toHaveBeenCalled();
  expect(mockSign).not.toHaveBeenCalled();
});

test('leaving the screen during fee review prevents signing', async () => {
  let active = true;
  const assertActive = () => {
    if (!active) throw new Error('Authorization screen closed');
  };
  await expect(
    submitAuthorizationIdentityUpdate(
      'job',
      {...user},
      {
        ...mockScope,
        assertActive,
        confirmFees: async () => {
          active = false;
          return true;
        },
      },
    ),
  ).rejects.toThrow('Authorization screen closed');
  expect(mockSign).not.toHaveBeenCalled();
  expect(mockJob.receipts).toBeUndefined();
});

test.each([1.5, '1', undefined])(
  'does not accept non-integer confirmation evidence: %s',
  async confirmations => {
    const {
      getTransaction,
      getBlock,
    } = require('../../api/channels/vrpc/callCreators');
    const {
      confirmAuthorizationTransaction,
    } = require('../../appAuthorization/transactions');
    getTransaction.mockResolvedValue({
      result: {confirmations, txid, hex: rawTx, blockhash: 'block'},
    });
    expect(
      await confirmAuthorizationTransaction({rawTx, txid, systemId: 'chain'}),
    ).toBe(false);
    expect(getBlock).not.toHaveBeenCalled();
  },
);

test('the fallback fee prompt includes both gift destinations and amounts', async () => {
  await confirmAuthorizationFees([], {
    paidFromGift: true,
    giftAllocation: mockGiftFunding().allocation,
  }, mockScope);

  expect(mockConfirmFees).toHaveBeenCalledWith(
    {transactions: []},
    expect.any(Function),
    expect.objectContaining({
      description: expect.stringContaining('0.000025 VRSC reserved at user'),
    }),
  );
  expect(mockConfirmFees.mock.calls[0][2].description)
    .toContain('0.000075 VRSC to storage');
});

test.each([
  {allocatedAtomic: '9999'},
  {allocatedAtomic: '10001'},
  {nativeFee: '10001'},
])('rejects a changed verified gift balance or fee before consent: %j', async changed => {
  mockGiftFunding.mockReturnValue({...mockGiftFunding(), ...changed});
  const confirmFees = jest.fn(async () => true);

  await expect(submitAuthorizationIdentityUpdate(
    'job',
    {
      ...user,
      updates: [{identityID: 'user'}, {identityID: 'storage'}],
      signingIdentities: [],
      donorKeys: [authorityKey.toWIF()],
      fundingUtxos: [donorInput],
      giftFunding: {userIdentityID: 'user', storageIdentities: []},
      sweepFunding: true,
    },
    {...mockScope, confirmFees},
  )).rejects.toThrow('verified gift balance changed');

  expect(confirmFees).not.toHaveBeenCalled();
  expect(mockSign).not.toHaveBeenCalled();
  expect(mockJob.receipts).toBeUndefined();
});

test('access-removal change returns to the transparent address paying the fee', async () => {
  // A second eligible address can have money too. Its funds stay untouched.
  mockSpendable.mockResolvedValue([walletInput, fundingInput(storageKey, 'other')]);
  await submitAuthorizationIdentityUpdate('job', {
    ...user, signingKeyIDs: [storageKeyID],
  });

  expect(mockCreateUpdate).toHaveBeenCalledWith(expect.objectContaining({
    changeAaddr: userKey.getAddress(),
    utxos: [walletInput],
  }));
  expect(mockSpendable).toHaveBeenCalledWith(
    'chain', 'chain', expect.arrayContaining([user.identityID]),
  );
});

test('spends a sufficient removal reserve and returns its change to that identity', async () => {
  const {nameAndParentAddrToIAddr} = require('verus-typescript-primitives');
  const {paymentOutput} = require('verusid-ts-client/lib/identity/registrationTransaction');
  const systemID = nameAndParentAddrToIAddr('VRSCTEST');
  const identityID = nameAndParentAddrToIAddr('fee-payer', systemID);
  const reserve = {
    ...walletInput,
    txid: 'reserve',
    address: identityID,
    script: paymentOutput(identityID, {[systemID]: '20000'}, systemID, 'change').scriptHex,
  };
  mockSpendable.mockResolvedValue([{...walletInput, satoshis: 100000}, reserve]);

  mockJob.systemId = systemID;
  await submitAuthorizationIdentityUpdate('job', {systemID, identityID});

  expect(mockCreateUpdate).toHaveBeenCalledWith(expect.objectContaining({
    utxos: [reserve],
    changeAaddr: identityID,
  }));
});

test('rejects wallet inputs reported as donor funds', async () => {
  await expect(submitAuthorizationIdentityUpdate('job', {
    ...user,
    updates: [{identityID: 'user'}],
    signingIdentities: [user],
    donorKeys: [authorityKey.toWIF()],
    fundingUtxos: [walletInput],
    giftFunding: {userIdentityID: 'user', storageIdentities: []},
    sweepFunding: true,
  })).rejects.toThrow('Unexpected identity funds destination');
  expect(mockConfirmFees).not.toHaveBeenCalled();
  expect(mockSign).not.toHaveBeenCalled();
});

test('rejects an active profile key reused as a donor address', async () => {
  await expect(submitAuthorizationIdentityUpdate('job', {
    ...user,
    updates: [{identityID: 'user'}],
    donorKeys: [storageKey.toWIF()],
    fundingUtxos: [fundingInput(storageKey)],
    giftFunding: {userIdentityID: 'user', storageIdentities: []},
    sweepFunding: true,
  })).rejects.toThrow('wallet-owned address');
  expect(mockConfirmFees).not.toHaveBeenCalled();
  expect(mockSign).not.toHaveBeenCalled();
});

test('checks the signed deadline after every other check, just before the handoff', async () => {
  const clock = jest.spyOn(Date, 'now');
  // The deadline may pass while the caller's own final check runs.
  const beforeSend = jest.fn(async () => {
    clock.mockReturnValue(mockJob.expiryTime * 1000);
  });
  mockSign.mockImplementationOnce(async options => {
    await options.getKeys();
    await options.beforeSend();
    throw new Error('The transaction was handed off after its deadline.');
  });
  try {
    await expect(submitAuthorizationIdentityUpdate('job', {
      ...user, beforeSend,
    })).rejects.toThrow('The authorization request has expired.');
    expect(beforeSend).toHaveBeenCalledTimes(1);
    expect(mockWrites).not.toHaveBeenCalled();
  } finally {
    clock.mockRestore();
  }
});

test.each([
  [100, undefined, 'missing'],
  [101, {result: {confirmations: 0}}, 'pending'],
  [101, {error: {code: -5}}, 'expired'],
])('expires a transaction only when it is still unknown past its last valid block (%s)', async (height, later, expected) => {
  const {getAuthorizationTransactionStatus} = require('../../appAuthorization/transactions');
  const {getTransaction} = require('../../api/channels/vrpc/callCreators');
  const {getIdentityUpdateLockContext} = require('../../identityUpdate/verifiedSubmission');
  getTransaction.mockResolvedValueOnce({error: {code: -5}});
  if (later) getTransaction.mockResolvedValueOnce(later);
  getIdentityUpdateLockContext.mockResolvedValue({nextBlockHeight: height});

  await expect(getAuthorizationTransactionStatus(
    {txid, expiryHeight: 100, systemId: 'chain'}, mockScope, {checkExpiry: true},
  )).resolves.toBe(expected);
});

test('confirms a receipt from the confirmations the node reports, hashing the fetched bytes', async () => {
  const {getTransaction, getBlock} = require('../../api/channels/vrpc/callCreators');
  const {confirmAuthorizationTransaction} = require('../../appAuthorization/transactions');
  getTransaction.mockResolvedValue({
    result: {confirmations: 2, txid, hex: rawTx, blockhash: 'active-block'},
  });

  await expect(confirmAuthorizationTransaction({txid, systemId: 'chain'}))
    .resolves.toBe(true);
  expect(getTransaction).toHaveBeenCalledTimes(1);
  expect(getBlock).not.toHaveBeenCalled();

  // A transaction that left the active chain reports no confirmations.
  getTransaction.mockResolvedValue({result: {confirmations: 0, txid, hex: rawTx}});
  await expect(confirmAuthorizationTransaction({txid, systemId: 'chain'}))
    .resolves.toBe(false);
});

test('rejects RPC transaction bytes that do not hash to the retained transaction ID', async () => {
  const {getTransaction, getBlock} = require('../../api/channels/vrpc/callCreators');
  const {confirmAuthorizationTransaction} = require('../../appAuthorization/transactions');
  const claimedID = 'f'.repeat(64);
  getTransaction.mockResolvedValue({
    result: {confirmations: 1, txid: claimedID, hex: rawTx, blockhash: 'block'},
  });

  await expect(confirmAuthorizationTransaction({txid: claimedID, systemId: 'chain'}))
    .rejects.toThrow('does not match');
  expect(getBlock).not.toHaveBeenCalled();
});

// --- Failed and rejected submissions -----------------------------------------

const submitGrant = (options = {}, context) =>
  submitAuthorizationIdentityUpdate('job', {...user, ...options}, context);
const handOff = async options => {
  await options.getKeys();
  await options.beforeSend();
};
const unknownBroadcast = extra =>
  Object.assign(new Error('Delivery of identity update is not confirmed.'), {
    code: 'BROADCAST_UNKNOWN',
    txid,
    submitted: true,
    ...extra,
  });

test.each([
  ['the caller’s final check failing', async options => {
    await handOff(options);
  }, 'identity changed'],
  ['the identity inspection failing', async options => {
    await options.getKeys();
    throw Object.assign(new Error('An approved transaction input is no longer available.'), {
      code: 'REVIEW_CHANGED',
    });
  }, 'no longer available'],
])('a failure before the handoff (%s) leaves the job in review, untouched', async (_label, sign, message) => {
  const before = mockJob;
  mockSign.mockImplementationOnce(sign);
  const beforeSend = message === 'identity changed'
    ? jest.fn().mockRejectedValue(new Error('An identity changed after review.'))
    : jest.fn();

  await expect(submitGrant({beforeSend})).rejects.toThrow(message);
  expect(mockJob).toBe(before);
  expect(mockWrites).not.toHaveBeenCalled();

  // The next approval builds and reviews a new transaction.
  await submitGrant();
  expect(mockConfirmFees).toHaveBeenCalledTimes(2);
  expect(mockJob.receipts).toEqual([{txid, systemId: 'chain', expiryHeight: 100}]);
});

test('a definite node rejection records nothing and shows the node’s reason', async () => {
  const before = mockJob;
  mockSign.mockImplementationOnce(async options => {
    await handOff(options);
    throw unknownBroadcast({nodeRejected: true, rejection: '16: bad-txns-inputs-spent'});
  });

  const failure = await submitGrant().catch(error => error);
  expect(failure.message).toContain('16: bad-txns-inputs-spent');
  expect(failure.submitted).toBeUndefined();
  expect(mockJob).toBe(before);
  expect(mockWrites).not.toHaveBeenCalled();
});

test('an ambiguous handoff records the local transaction ID and waits for it', async () => {
  mockSign.mockImplementationOnce(async options => {
    await handOff(options);
    throw unknownBroadcast();
  });

  const failure = await submitGrant().catch(error => error);
  expect(failure).toMatchObject({code: 'BROADCAST_UNKNOWN', submitted: true});
  expect(mockWrites).toHaveBeenCalledTimes(1);
  expect(mockJob.receipts).toEqual([
    {txid, systemId: 'chain', expiryHeight: 100},
  ]);
  expect(mockWatch).toHaveBeenCalledTimes(1);
});

describe('access removal without a saved job', () => {
  const removal = {...user, updates: undefined};

  test('reviews the removal fee, sends once and returns the transaction ID', async () => {
    await expect(submitAccessRemoval(removal, mockScope)).resolves.toBe(txid);
    expect(mockConfirmFees).toHaveBeenCalledTimes(1);
    expect(mockSign).toHaveBeenCalledTimes(1);
    expect(mockWrites).not.toHaveBeenCalled();
  });

  test('declining the fee or failing the final check sends and saves nothing', async () => {
    mockConfirmFees.mockResolvedValueOnce(false);
    await expect(submitAccessRemoval(removal, mockScope)).rejects.toMatchObject({
      code: 'AUTHORIZATION_FEES_DECLINED',
    });
    await expect(
      submitAccessRemoval(
        {...removal, beforeSend: async () => { throw new Error('Credentials changed.'); }},
        mockScope,
      ),
    ).rejects.toThrow('Credentials changed.');
    expect(mockWrites).not.toHaveBeenCalled();
  });

  test('an ambiguous handoff reports its transaction ID without saving it', async () => {
    mockSign.mockImplementation(async options => {
      await handOff(options);
      throw unknownBroadcast();
    });
    await expect(submitAccessRemoval(removal, mockScope)).rejects.toMatchObject({
      code: 'BROADCAST_UNKNOWN',
    });
    expect(mockWrites).not.toHaveBeenCalled();
  });
});

describe('a fee the wallet cannot pay', () => {
  const approval = {
    ...user,
    updates: [{identityID: 'user'}, {identityID: 'storage'}],
    // Opens the user's own key, whose address may pay.
    signingIdentities: [user],
    signingKeyIDs: [storageKeyID],
  };
  const unfunded = () =>
    mockCreateBatch.mockRejectedValue(new Error("Couldn't fund raw transaction"));

  test('says how much is needed, what is held and where to send funds', async () => {
    // The removal reserve of a gifted identity: less than this update costs.
    mockSpendable.mockResolvedValue([{...walletInput, satoshis: 3500}]);
    unfunded();

    const failure = await submitAuthorizationIdentityUpdate('job', approval).catch(error => error);
    expect(failure.code).toBe('AUTHORIZATION_FEE_UNFUNDED');
    expect(failure.message).toContain('Not enough VRSC to pay the network fee');
    expect(failure.message).toContain('needs about 0.0001 VRSC at one address');
    expect(failure.message).toContain(`holds is 0.000035 VRSC (${userKey.getAddress()})`);
    expect(failure.message).toContain(
      'Funds held by your other identities and addresses cannot pay this fee.',
    );
    expect(failure.message).toContain(`Send VRSC to ${user.identityID} or `);
    expect(failure.message).not.toContain('raw transaction');
    expect(mockConfirmFees).not.toHaveBeenCalled();
    expect(mockSign).not.toHaveBeenCalled();
    expect(mockJob.receipts).toBeUndefined();
  });

  test('stops before building anything when no eligible address holds funds', async () => {
    mockSpendable.mockResolvedValue([]);
    await expect(submitAuthorizationIdentityUpdate('job', approval)).rejects.toThrow(
      'none of the eligible addresses holds any',
    );
    expect(mockCreateBatch).not.toHaveBeenCalled();
  });

  test('reports the node asking for more than an estimate that looked covered', async () => {
    unfunded();
    await expect(submitAuthorizationIdentityUpdate('job', approval)).rejects.toThrow(
      `The network asked for more than the 0.0002 VRSC held at ${userKey.getAddress()}.`,
    );
  });

  test('keeps any other builder failure, and a gift’s own funding errors, as they are', async () => {
    mockCreateBatch.mockRejectedValue(new Error('An identity changed after review.'));
    await expect(submitAuthorizationIdentityUpdate('job', approval)).rejects.toThrow(
      'An identity changed after review.',
    );

    unfunded();
    await expect(submitAuthorizationIdentityUpdate('job', {
      ...approval,
      donorKeys: [authorityKey.toWIF()],
      fundingUtxos: [donorInput],
      giftFunding: {userIdentityID: 'user', storageIdentities: []},
      sweepFunding: true,
    })).rejects.toThrow("Couldn't fund raw transaction");
  });
});
