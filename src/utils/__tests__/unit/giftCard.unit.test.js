jest.mock('../../identityManagement/identityFunds', () => ({
  assertIdentityFundingSource: jest.fn(),
  identityOutputAmounts: jest.fn(),
  isEmptyIdentityMetadata: jest.fn(() => false),
}));
const mockVerifyIdentityUpdateFunding = jest.fn();
const mockApproval = {systemId: 'root-system', nativeFee: '10000'};
jest.mock('../../identityUpdate/verifiedSubmission', () => ({
  captureIdentityUpdateContext: jest.fn(() => ({sessionScope: {accountHash: 'account-a'}, walletBinding: 'wallet-a'})),
  assertIdentityUpdateContext: jest.fn(),
  getIdentityUpdateLockContext: jest.fn(async context => ({chainId: context.systemId, nextBlockHeight: 101})),
  validateIdentityUpdateContext: jest.fn(async () => 100),
  inspectIdentityUpdateContext: jest.fn(async context => ({
    identitySnapshots: [], lockContext: {chainId: context.systemId, nextBlockHeight: 101},
  })),
}));
const mockRootCoin = {
  id: 'VRSC',
  display_ticker: 'VRSC',
  currency_id: 'root-system',
  system_id: 'root-system',
  testnet: false,
  vrpc_endpoints: ['root-endpoint'],
  compatible_channels: ['vrpc'],
  tags: ['is_pbaas'],
};
const mockTestCoin = {
  id: 'VRSCTEST',
  display_ticker: 'VRSCTEST',
  currency_id: 'test-system',
  system_id: 'test-system',
  testnet: true,
  vrpc_endpoints: ['test-endpoint'],
  compatible_channels: ['vrpc'],
  tags: ['is_pbaas'],
};
const mockDeriveKeyPair = jest.fn();
const mockRandomBytes = jest.fn();
const mockInitEndpoint = jest.fn();
const mockGetEndpoint = jest.fn(() => ({
  getIdentitiesWithAddress: jest.fn().mockResolvedValue({result: []}),
}));
const mockGetBlock = jest.fn();
const mockGetBlockHash = jest.fn();
const mockGetAddressMempool = jest.fn();
const mockGetAddressUtxos = jest.fn();
const mockGetAddressDeltas = jest.fn();
const mockGetIdentity = jest.fn();
const mockFundRawTransaction = jest.fn();
const mockGetInfo = jest.fn();
const mockGetSpendableUtxos = jest.fn();
const mockIsSupportedFundingUtxo = jest.fn(() => true);
const mockGetTransaction = jest.fn();
const mockSendRawTransaction = jest.fn();
const mockCreateUpdateIdentityTxWithUtxos = jest.fn();
const mockCreateUpdateIdentityWithCurrencyTransferTx = jest.fn();
const mockGetUpdatableIdentity = jest.fn();
const mockSignUpdateIdentityTx = jest.fn();
const mockRequestPrivKey = jest.fn();
const mockCreateUnfundedCurrencyTransferTransaction = jest.fn(
  () => 'unfunded-gift',
);
const mockValidateFundedCurrencyTransfer = jest.fn(() => ({
  valid: true,
  fees: {
    [mockRootCoin.system_id]: '10000',
  },
}));
const mockGetFundedTxBuilder = jest.fn();
const mockFromWIF = jest.fn();
const mockTransactionFromHex = jest.fn(() => ({ins: []}));

jest.mock('../../crypto/randomBytes', () => ({
  randomBytes: mockRandomBytes,
}));

jest.mock('../../keys', () => ({
  deriveKeyPair: mockDeriveKeyPair,
}));

jest.mock('../../vrpc/vrpcInterface', () => ({
  __esModule: true,
  default: {
    initEndpoint: mockInitEndpoint,
    getEndpoint: mockGetEndpoint,
  },
}));

jest.mock('../../CoinData/CoinsList', () => ({
  coinsList: {
    VRSC: mockRootCoin,
    VRSCTEST: mockTestCoin,
  },
}));

jest.mock('../../CoinData/CoinDirectory', () => ({
  CoinDirectory: {
    findCoinObj: jest.fn(systemId => {
      if (systemId === mockRootCoin.system_id || systemId === 'VRSC') {
        return mockRootCoin;
      }

      if (systemId === mockTestCoin.system_id || systemId === 'VRSCTEST') {
        return mockTestCoin;
      }

      return null;
    }),
  },
}));

jest.mock('../../api/channels/vrpc/callCreators', () => ({
  fundRawTransaction: mockFundRawTransaction,
  getBlock: mockGetBlock,
  getBlockHash: mockGetBlockHash,
  getAddressMempool: mockGetAddressMempool,
  getAddressDeltas: mockGetAddressDeltas,
  getAddressUtxos: mockGetAddressUtxos,
  getInfo: mockGetInfo,
  getSpendableUtxos: mockGetSpendableUtxos,
  getFundingPrevouts: jest.fn(async (_system, inputs) => inputs.map(input => ({
    ...input, script: '00', satoshis: 10000,
  }))),
  getUsedUtxos: (...args) => jest.requireActual('../../api/channels/vrpc/requests/getAddressUtxos').getUsedUtxos(...args),
  getSignedFundingUtxos: jest.fn((_system, inputs) => inputs),
  isSupportedFundingUtxo: (...args) => mockIsSupportedFundingUtxo(...args),
  getTransaction: mockGetTransaction,
  sendRawTransaction: mockSendRawTransaction,
}));

jest.mock('../../api/channels/verusid/callCreators', () => ({
  getCurrency: jest.fn(async (systemId, currencyId) => ({
    result: {
      currencyid: currencyId,
      fullyqualifiedname: currencyId,
    },
  })),
  getFriendlyNameMap: jest.fn(async () => ({})),
  getIdentity: mockGetIdentity,
}));

jest.mock('../../api/channels/verusid/requests/updateIdentity', () => ({
  createUpdateIdentityTxWithUtxos: mockCreateUpdateIdentityTxWithUtxos,
  createUpdateIdentityWithCurrencyTransferTx: mockCreateUpdateIdentityWithCurrencyTransferTx,
  getUpdatableIdentity: mockGetUpdatableIdentity,
  extractIdOutputFromTx: jest.fn(() => ({flags: 0})),
  signUpdateIdentityTx: mockSignUpdateIdentityTx,
}));

jest.mock('../../auth/authBox', () => ({
  requestPrivKey: mockRequestPrivKey,
}));

jest.mock('@bitgo/utxo-lib/dist/src/smart_transactions', () => ({
  unpackOutput: jest.fn(() => ({})),
}));

jest.mock('verusid-ts-client', () => {
  return {
    verifyIdentityUpdateFunding: mockVerifyIdentityUpdateFunding,
    primitives: jest.requireActual('verus-typescript-primitives'),
    VerusIdInterface: {
      createUnfundedCurrencyTransferTransaction: mockCreateUnfundedCurrencyTransferTransaction,
    },
  };
});

jest.mock('@bitgo/utxo-lib', () => ({
  ECPair: {
    fromWIF: mockFromWIF,
  },
  Transaction: {
    fromHex: mockTransactionFromHex,
    SIGHASH_ALL: 1,
  },
  networks: {
    verus: {},
  },
  smarttxs: {
    getFundedTxBuilder: mockGetFundedTxBuilder,
    validateFundedCurrencyTransfer: mockValidateFundedCurrencyTransfer,
  },
}));

const {
  CreateWalletBackupDetailsOrdinalVDXFObject,
  GenericRequest,
  SpendableKeyDetailsOrdinalVDXFObject,
} = require('verus-typescript-primitives');
const {
  GIFT_CARD_STATUS_FUNDED,
  GIFT_CARD_STATUS_REDEEMED,
  addGiftCardPendingFunding,
  broadcastGiftCardFunding,
  buildGiftCardNfcDeeplinkUri,
  canDeleteGiftCard,
  canStartGiftCardFunding,
  createGiftCard,
  discoverGiftCardIdentityFunds,
  getGiftCardClaimInfo,
  getGiftCardPendingFundings,
  getGiftCardFundingTopups,
  getRetryableGiftCardFunding,
  getGiftCardMnemonic,
  getSubmittedGiftCardFundingIdentities,
  hasGiftCardBeenShared,
  hasGiftCardMempoolTransactions,
  hasPendingGiftCardFunding,
  markGiftCardShared,
  normalizeGiftCardServiceData,
  parseGiftCardRequest,
  preflightGiftCardFunding,
  removeGiftCard,
  removeGiftCardIfUnchangedAndDeletable,
  refreshGiftCardStatus,
  unlinkGiftCardFundingIdentitiesFromVerusIdData,
  upsertGiftCard,
  upsertGiftCardIfUnchanged,
  verifyGiftCardAddresses,
} = require('../../giftCard/giftCard');

describe('gift card helpers', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRandomBytes.mockImplementation(length => Promise.resolve(Buffer.alloc(length)));
    mockDeriveKeyPair.mockImplementation(async (mnemonic, coinObj) => ({
      addresses: [`R-${coinObj.system_id}`],
      privKey: `K-${coinObj.system_id}`,
    }));
    mockGetAddressUtxos.mockResolvedValue({result: []});
    mockGetAddressDeltas.mockResolvedValue({result: []});
    mockGetAddressMempool.mockResolvedValue({result: []});
    mockGetBlockHash.mockResolvedValue({result: 'block-hash'});
    mockGetBlock.mockResolvedValue({result: {time: 1710000000}});
    mockFundRawTransaction.mockResolvedValue({result: {hex: 'funded-gift'}});
    mockGetInfo.mockImplementation(async systemId => ({result: {chainid: systemId, blocks: 1000, longestchain: 1200}}));
    mockGetSpendableUtxos.mockResolvedValue([]);
    mockGetTransaction.mockResolvedValue({
      result: {
        confirmations: 1,
      },
    });
    mockSendRawTransaction.mockResolvedValue({result: 'broadcast-txid'});
    mockCreateUnfundedCurrencyTransferTransaction.mockReturnValue('unfunded-gift');
    mockValidateFundedCurrencyTransfer.mockReturnValue({
      valid: true,
      fees: {
        [mockRootCoin.system_id]: '10000',
      },
    });
    mockTransactionFromHex.mockImplementation(hex => ({
      expiryHeight: 1200,
      ins: [],
      getId: () =>
        hex === 'signed-gift-identity'
          ? 'gift-identity-txid'
          : `${hex}-txid`,
    }));
    mockGetIdentity.mockResolvedValue({
      error: {
        message: 'identity not found',
      },
    });
    mockGetUpdatableIdentity.mockResolvedValue({
      tx: 'raw-identity-tx',
      identity: {
        setPrimaryAddresses: jest.fn(),
      },
    });
    mockCreateUpdateIdentityTxWithUtxos.mockImplementation(async args => ({
      hex: 'identity-update-tx',
      utxos: args.utxos,
      deltas: new Map([[args.systemId, '-10000']]),
      fundingApproval: {...mockApproval, systemId: args.systemId},
    }));
    mockCreateUpdateIdentityWithCurrencyTransferTx.mockImplementation(
      async args => ({
        hex: 'identity-update-with-funds-tx',
        utxos: args.utxos,
        deltas: new Map([[args.systemId, '-20000']]),
        fundingApproval: {...mockApproval, systemId: args.systemId, nativeFee: '20000'},
      }),
    );
    mockRequestPrivKey.mockResolvedValue('wallet-spending-key');
    mockSignUpdateIdentityTx.mockReturnValue('signed-gift-identity');
  });

  it('creates an unencrypted spendable-key gift card without storing the mnemonic', async () => {
    const card = await createGiftCard({
      label: 'Welcome',
      requestIsTestnet: false,
      activeCoinsForUser: [],
    });

    expect(card.label).toBe('Welcome');
    expect(card.encrypted).toBe(false);
    expect(card.addressesBySystem[mockRootCoin.system_id]).toBe(
      `R-${mockRootCoin.system_id}`,
    );
    expect(card.mnemonic).toBeUndefined();
    expect(card.sharedAt).toBeNull();
    expect(card.requestUri).toMatch(/^verus:\/\//);
    expect(canDeleteGiftCard(card)).toBe(true);
    expect(parseGiftCardRequest(card).spendableKeyOrdinal).toBeInstanceOf(
      SpendableKeyDetailsOrdinalVDXFObject,
    );
  });

  it('keeps gift cards with duplicate labels keyed by card id', () => {
    const claimedCard = {
      id: 'claimed-card-id',
      label: 'Same Label',
      addressesBySystem: {
        [mockRootCoin.system_id]: 'R-claimed-card',
      },
      status: {
        state: GIFT_CARD_STATUS_REDEEMED,
        redeemed: true,
        systems: [],
      },
    };
    const newCard = {
      id: 'new-card-id',
      label: 'Same Label',
      addressesBySystem: {
        [mockRootCoin.system_id]: 'R-new-card',
      },
      status: {
        state: 'new',
        redeemed: false,
        systems: [],
      },
    };
    const normalized = normalizeGiftCardServiceData({
      cards: {
        'Same Label': claimedCard,
        'other-storage-key': newCard,
      },
    });
    const removedClaimed = removeGiftCard(normalized, claimedCard.id);
    const upserted = upsertGiftCard(removedClaimed, {
      ...newCard,
      label: 'Same Label',
    });

    expect(Object.keys(normalized.cards).sort()).toEqual([
      'claimed-card-id',
      'new-card-id',
    ]);
    expect(removedClaimed.cards[claimedCard.id]).toBeUndefined();
    expect(removedClaimed.cards[newCard.id]).toEqual({
      ...newCard,
      sharedAt: null,
      shareAttempt: null,
    });
    expect(Object.values(upserted.cards)).toHaveLength(1);
    expect(upserted.cards[newCard.id].label).toBe('Same Label');
  });

  it('persists the first share time and never replaces it', () => {
    const firstSharedAt = 1710000000000;
    const card = markGiftCardShared(
      {
        id: 'shared-card',
        sharedAt: null,
        updatedAt: 1,
      },
      firstSharedAt,
    );

    expect(hasGiftCardBeenShared(card)).toBe(true);
    expect(card.sharedAt).toBe(firstSharedAt);
    expect(markGiftCardShared(card, firstSharedAt + 1)).toBe(card);
    expect(
      normalizeGiftCardServiceData({
        cards: {
          [card.id]: card,
        },
      }).cards[card.id].sharedAt,
    ).toBe(firstSharedAt);
  });

  it('allows only the first funding attempt after an unfunded card is shared', () => {
    const sharedCard = {
      id: 'shared-card',
      sharedAt: 1710000000000,
      fundingHistory: [],
      status: {
        state: 'new',
        redeemed: false,
        hasClaims: false,
        systems: [],
      },
    };

    expect(canStartGiftCardFunding(sharedCard)).toBe(true);
    expect(
      canStartGiftCardFunding({
        ...sharedCard,
        fundingHistory: [{status: 'pending'}],
      }),
    ).toBe(false);
    expect(
      canStartGiftCardFunding({
        ...sharedCard,
        status: {
          ...sharedCard.status,
          state: GIFT_CARD_STATUS_FUNDED,
          hasClaims: true,
        },
      }),
    ).toBe(false);
    expect(
      canStartGiftCardFunding({
        ...sharedCard,
        status: {
          ...sharedCard.status,
          state: GIFT_CARD_STATUS_REDEEMED,
          redeemed: true,
        },
      }),
    ).toBe(false);
  });

  it('checks every gift card address for mempool transactions', async () => {
    mockGetAddressMempool
      .mockResolvedValueOnce({result: []})
      .mockResolvedValueOnce({result: [{txid: 'pending-txid'}]});

    await expect(
      hasGiftCardMempoolTransactions({
        addressesBySystem: {
          [mockRootCoin.system_id]: 'R-root-card',
          [mockTestCoin.system_id]: 'R-test-card',
        },
      }),
    ).resolves.toBe(true);
    expect(mockGetAddressMempool).toHaveBeenCalledWith(
      mockRootCoin.system_id,
      ['R-root-card'],
      true,
      1,
    );
    expect(mockGetAddressMempool).toHaveBeenCalledWith(
      mockTestCoin.system_id,
      ['R-test-card'],
      true,
      1,
    );
  });

  it('allows deletion checks when every gift card mempool is empty', async () => {
    await expect(
      hasGiftCardMempoolTransactions({
        addressesBySystem: {
          [mockRootCoin.system_id]: 'R-root-card',
          [mockTestCoin.system_id]: 'R-test-card',
        },
      }),
    ).resolves.toBe(false);
    expect(mockGetAddressMempool).toHaveBeenCalledTimes(2);
  });

  it('fails closed when a gift card mempool cannot be checked', async () => {
    mockGetAddressMempool.mockResolvedValue({
      error: {message: 'mempool unavailable'},
    });

    await expect(
      hasGiftCardMempoolTransactions({
        addressesBySystem: {
          [mockRootCoin.system_id]: 'R-root-card',
        },
      }),
    ).rejects.toThrow('mempool unavailable');
  });

  it('does not overwrite a card changed after a status refresh began', () => {
    const sourceCard = {
      id: 'card-id',
      label: 'Gift',
      sharedAt: null,
      shareAttempt: null,
      updatedAt: 1,
      status: {state: 'new'},
      fundingHistory: [],
    };
    const currentCard = {
      ...sourceCard,
      updatedAt: 2,
      fundingHistory: [{status: 'pending', txids: ['new-tx']}],
    };
    const refreshedCard = {
      ...sourceCard,
      updatedAt: 3,
      status: {state: 'funded'},
    };
    const serviceData = {
      cards: {
        [sourceCard.id]: currentCard,
      },
    };

    expect(
      upsertGiftCardIfUnchanged(
        serviceData,
        sourceCard,
        refreshedCard,
      ).cards[sourceCard.id],
    ).toEqual(currentCard);
  });

  it('removes a deletable gift card only when its stored snapshot is unchanged', () => {
    const expectedCard = {
      id: 'card-id',
      label: 'Gift',
      sharedAt: null,
      shareAttempt: null,
      updatedAt: 1,
      status: {state: 'new', hasClaims: false, systems: []},
      fundingHistory: [],
    };
    const unchangedData = {
      cards: {
        [expectedCard.id]: expectedCard,
      },
    };
    const changedCard = {
      ...expectedCard,
      updatedAt: 2,
    };
    const changedData = {
      cards: {
        [expectedCard.id]: changedCard,
      },
    };

    expect(
      removeGiftCardIfUnchangedAndDeletable(unchangedData, expectedCard).cards[
        expectedCard.id
      ],
    ).toBeUndefined();
    expect(
      removeGiftCardIfUnchangedAndDeletable(changedData, expectedCard).cards[
        expectedCard.id
      ],
    ).toEqual(changedCard);
  });

  it('does not remove an unchanged gift card that is no longer deletable', () => {
    const card = {
      id: 'card-id',
      sharedAt: null,
      shareAttempt: null,
      status: {state: 'funded', hasClaims: true, systems: []},
      fundingHistory: [],
    };
    const serviceData = {
      cards: {
        [card.id]: card,
      },
    };

    expect(
      removeGiftCardIfUnchangedAndDeletable(serviceData, card).cards[card.id],
    ).toEqual(card);
  });

  it('creates encrypted gift cards that require the claim password', async () => {
    const card = await createGiftCard({
      label: 'Encrypted',
      password: 'claim-password',
      kdfIters: 1,
      requestIsTestnet: false,
      activeCoinsForUser: [],
    });

    expect(card.encrypted).toBe(true);
    expect(() => getGiftCardMnemonic({card})).toThrow('encrypted');
    expect(getGiftCardMnemonic({card, password: 'claim-password'})).toContain(
      'abandon',
    );
  });

  it('verifies saved card addresses by deriving them from the card seed', async () => {
    const card = await createGiftCard({
      requestIsTestnet: false,
      activeCoinsForUser: [],
    });

    await expect(
      verifyGiftCardAddresses({
        card,
        activeCoinsForUser: [],
        systems: [mockRootCoin.system_id],
      }),
    ).resolves.toBeTruthy();

    await expect(
      verifyGiftCardAddresses({
        card: {
          ...card,
          addressesBySystem: {
            [mockRootCoin.system_id]: 'R-different',
          },
        },
        activeCoinsForUser: [],
        systems: [mockRootCoin.system_id],
      }),
    ).rejects.toThrow('verification failed');
  });

  it('builds an NFC deeplink with wallet backup request and spendable key details', async () => {
    const card = await createGiftCard({
      requestIsTestnet: false,
      activeCoinsForUser: [],
    });
    const uri = buildGiftCardNfcDeeplinkUri(card);
    const request = GenericRequest.fromWalletDeeplinkUri(uri);

    expect(
      request.details.some(
        detail => detail instanceof CreateWalletBackupDetailsOrdinalVDXFObject,
      ),
    ).toBe(true);
    expect(
      request.details.some(
        detail => detail instanceof SpendableKeyDetailsOrdinalVDXFObject,
      ),
    ).toBe(true);
  });

  it('calculates minimum native redemption fee topups', () => {
    const nonNativeTopup = getGiftCardFundingTopups({
      funds: [
        {
          systemId: mockRootCoin.system_id,
          currencyId: 'reserve-currency',
          amount: '5',
        },
      ],
      identities: [],
    });

    expect(nonNativeTopup[mockRootCoin.system_id].amount).toBe('0.0002');

    const identityTopup = getGiftCardFundingTopups({
      funds: [],
      identities: [
        {
          systemId: mockRootCoin.system_id,
          identityAddress: 'i-id',
        },
      ],
    });

    expect(identityTopup[mockRootCoin.system_id].amount).toBe('0.0001');

    const identityWithNativeFeeFundsTopup = getGiftCardFundingTopups(
      {
        funds: [],
        identities: [
          {
            systemId: mockRootCoin.system_id,
            identityAddress: 'i-funded-id',
          },
        ],
      },
      {
        identityFunding: [
          {
            systemId: mockRootCoin.system_id,
            identityAddress: 'i-funded-id',
            currencies: [
              {
                currencyId: mockRootCoin.system_id,
                satoshis: '10000',
              },
            ],
          },
        ],
      },
    );

    expect(
      identityWithNativeFeeFundsTopup[mockRootCoin.system_id],
    ).toBeUndefined();

    const orderSensitiveTopup = getGiftCardFundingTopups(
      {
        funds: [
          {
            systemId: mockRootCoin.system_id,
            currencyId: 'reserve-currency',
            amount: '5',
          },
        ],
        identities: [
          {
            systemId: mockRootCoin.system_id,
            identityAddress: 'i-combined-first',
          },
          {
            systemId: mockRootCoin.system_id,
            identityAddress: 'i-standalone-second',
          },
        ],
      },
      {
        identityFunding: [
          {
            systemId: mockRootCoin.system_id,
            identityAddress: 'i-combined-first',
            currencies: [
              {
                currencyId: mockRootCoin.system_id,
                satoshis: '15000',
              },
            ],
          },
        ],
      },
    );

    expect(orderSensitiveTopup[mockRootCoin.system_id].satoshis).toBe(
      '15000',
    );

    const covered = getGiftCardFundingTopups({
      funds: [
        {
          systemId: mockRootCoin.system_id,
          currencyId: mockRootCoin.system_id,
          amount: '1',
        },
      ],
      identities: [],
    });

    expect(covered[mockRootCoin.system_id]).toBeUndefined();
  });

  it('tracks only identities with submitted funding transactions on partial results', () => {
    const fundingResult = {
      preflightPlan: {
        selections: {
          identities: [
            {
              chain: 'VRSC',
              systemId: mockRootCoin.system_id,
              identityAddress: 'i-submitted',
              fullyQualifiedName: 'submitted@',
            },
            {
              chain: 'VRSC',
              systemId: mockRootCoin.system_id,
              identityAddress: 'i-not-submitted',
              fullyQualifiedName: 'not-submitted@',
            },
          ],
        },
      },
      results: [
        {
          type: 'identity',
          fundingApproval: mockApproval,
          systemId: mockRootCoin.system_id,
          txid: 'submitted-txid',
          identity: {
            identityAddress: 'i-submitted',
            fullyQualifiedName: 'submitted@',
          },
        },
      ],
    };
    const submittedIdentities =
      getSubmittedGiftCardFundingIdentities(fundingResult);
    const pendingCard = addGiftCardPendingFunding(
      {fundingHistory: []},
      fundingResult,
    );

    expect(submittedIdentities).toEqual([
      {
        chain: 'VRSC',
        systemId: mockRootCoin.system_id,
        identityAddress: 'i-submitted',
        fullyQualifiedName: 'submitted@',
      },
    ]);
    expect(getGiftCardPendingFundings(pendingCard)[0].identities).toEqual(
      submittedIdentities,
    );
  });

  it('allows an unfunded shared card through the funding preflight gate', async () => {
    const card = markGiftCardShared(
      await createGiftCard({
        requestIsTestnet: false,
        activeCoinsForUser: [],
      }),
      1710000000000,
    );

    await expect(
      preflightGiftCardFunding({
        card,
        selections: {
          funds: [],
          identities: [],
        },
      }),
    ).rejects.toThrow('Select funds, a VerusID, or both');
  });

  it('rejects another funding attempt after a shared card records one', async () => {
    await expect(
      preflightGiftCardFunding({
        card: {
          id: 'shared-card',
          sharedAt: 1710000000000,
          fundingHistory: [{status: 'pending'}],
        },
        selections: {
          funds: [],
          identities: [],
        },
      }),
    ).rejects.toThrow('Shared gift cards are single-use');
  });

  it('rejects gift card funding transactions that exceed the planned fee', async () => {
    const cardAddress = 'RDCr3h5wYGoMh2QF7akoZy2GNsjCeSqgpu';

    mockDeriveKeyPair.mockImplementation(async () => ({
      addresses: [cardAddress],
      privKey: `K-${mockRootCoin.system_id}`,
    }));
    mockGetSpendableUtxos.mockResolvedValue([
      {
        txid: 'aa'.repeat(32),
        outputIndex: 0,
        satoshis: 100000000,
        script: '00',
      },
    ]);
    mockValidateFundedCurrencyTransfer.mockReturnValueOnce({
      valid: true,
      sent: {
        [mockRootCoin.system_id]: '100000000',
      },
      fees: {
        [mockRootCoin.system_id]: '10001',
      },
    });

    const card = await createGiftCard({
      requestIsTestnet: false,
      activeCoinsForUser: [],
    });

    await expect(
      preflightGiftCardFunding({
        card,
        selections: {
          funds: [
            {
              systemId: mockRootCoin.system_id,
              currencyId: mockRootCoin.system_id,
              amount: '1',
              coinObj: mockRootCoin,
            },
          ],
          identities: [],
        },
        activeCoinsForUser: [mockRootCoin],
        activeAccount: {
          keys: {
            [mockRootCoin.id]: {
              vrpc: {
                addresses: ['RSourceAddress'],
              },
            },
          },
        },
      }),
    ).rejects.toThrow('Fee exceeds maximum gift card funding fee.');
  });

  describe('outputs the funding address cannot spend by itself', () => {
    const plainUtxo = {
      txid: 'aa'.repeat(32),
      outputIndex: 0,
      satoshis: 100000000,
      script: '00',
    };
    // The address index lists it under the funding address, but its script is
    // not a simple single-owner output (a staking output, for example).
    const stakingUtxo = {
      txid: 'bb'.repeat(32),
      outputIndex: 1,
      satoshis: 500000000,
      script: '01',
    };
    const fund = async () => preflightGiftCardFunding({
      card: await createGiftCard({
        requestIsTestnet: false,
        activeCoinsForUser: [],
      }),
      selections: {
        funds: [
          {
            systemId: mockRootCoin.system_id,
            currencyId: mockRootCoin.system_id,
            amount: '1',
            coinObj: mockRootCoin,
          },
        ],
        identities: [],
      },
      activeCoinsForUser: [mockRootCoin],
      activeAccount: {
        keys: {
          [mockRootCoin.id]: {
            vrpc: {
              addresses: ['RSourceAddress'],
            },
          },
        },
      },
    });

    beforeEach(() => {
      mockDeriveKeyPair.mockImplementation(async () => ({
        addresses: ['RDCr3h5wYGoMh2QF7akoZy2GNsjCeSqgpu'],
        privKey: `K-${mockRootCoin.system_id}`,
      }));
      mockGetSpendableUtxos.mockResolvedValue([stakingUtxo, plainUtxo]);
      mockIsSupportedFundingUtxo.mockImplementation(
        (_systemId, utxo) => utxo !== stakingUtxo,
      );
    });

    afterEach(() => {
      mockIsSupportedFundingUtxo.mockImplementation(() => true);
    });

    it('are never offered to the node as funding inputs', async () => {
      mockTransactionFromHex.mockImplementation(hex => ({
        expiryHeight: 1200,
        ins: hex === 'funded-gift'
          ? [{hash: Buffer.from(plainUtxo.txid, 'hex').reverse(), index: plainUtxo.outputIndex}]
          : [],
        getId: () => `${hex}-txid`,
      }));
      mockValidateFundedCurrencyTransfer.mockReturnValueOnce({
        valid: true,
        sent: {[mockRootCoin.system_id]: '100000000'},
        fees: {[mockRootCoin.system_id]: '10000'},
      });

      const plan = await fund();

      expect(mockIsSupportedFundingUtxo).toHaveBeenCalledWith(
        mockRootCoin.system_id,
        stakingUtxo,
        'RSourceAddress',
      );
      expect(mockFundRawTransaction).toHaveBeenCalledWith(
        mockRootCoin.system_id,
        'unfunded-gift',
        [{txid: plainUtxo.txid, voutnum: plainUtxo.outputIndex}],
        'RSourceAddress',
        0.0001,
      );
      expect(plan.transactions[0].inputs).toEqual([plainUtxo]);
    });

    it('are explained when the remaining funds fall short', async () => {
      mockFundRawTransaction.mockResolvedValueOnce({
        error: {code: -6, message: 'Insufficient funds'},
      });

      await expect(fund()).rejects.toThrow(
        /^Insufficient funds Some funds at this address are in outputs that a gift card cannot be funded from\./,
      );
    });

    it('are not blamed for an unrelated funding error', async () => {
      mockFundRawTransaction.mockResolvedValueOnce({
        error: {code: -32603, message: 'Request timed out'},
      });

      await expect(fund()).rejects.toThrow(/^Request timed out$/);
    });
  });

  it('rejects gift card funding that consumes an unrelated reserve currency as a fee', async () => {
    const cardAddress = 'RDCr3h5wYGoMh2QF7akoZy2GNsjCeSqgpu';

    mockDeriveKeyPair.mockImplementation(async () => ({
      addresses: [cardAddress],
      privKey: `K-${mockRootCoin.system_id}`,
    }));
    mockGetSpendableUtxos.mockResolvedValue([
      {
        txid: 'ab'.repeat(32),
        outputIndex: 0,
        satoshis: 100010000,
        currencyvalues: {
          'unrelated-reserve': 1,
        },
        script: '00',
      },
    ]);
    mockValidateFundedCurrencyTransfer.mockReturnValueOnce({
      valid: true,
      sent: {
        [mockRootCoin.system_id]: '100000000',
      },
      fees: {
        [mockRootCoin.system_id]: '10000',
        'unrelated-reserve': '100000000',
      },
    });

    const card = await createGiftCard({
      requestIsTestnet: false,
      activeCoinsForUser: [],
    });

    await expect(
      preflightGiftCardFunding({
        card,
        selections: {
          funds: [
            {
              systemId: mockRootCoin.system_id,
              currencyId: mockRootCoin.system_id,
              amount: '1',
              coinObj: mockRootCoin,
            },
          ],
          identities: [],
        },
        activeCoinsForUser: [mockRootCoin],
        activeAccount: {
          keys: {
            [mockRootCoin.id]: {
              vrpc: {
                addresses: ['RSourceAddress'],
              },
            },
          },
        },
      }),
    ).rejects.toThrow('Unexpected non-native funding fee');
  });

  it('refuses to create a gift card with a token-controlled identity', async () => {
    mockDeriveKeyPair.mockResolvedValue({
      addresses: ['RDCr3h5wYGoMh2QF7akoZy2GNsjCeSqgpu'],
      privKey: 'card-key',
    });
    const card = await createGiftCard({requestIsTestnet: false, activeCoinsForUser: [mockRootCoin]});
    const subject = {identityAddress: 'i-gift', systemId: mockRootCoin.system_id, chain: 'VRSC'};
    mockGetIdentity.mockResolvedValueOnce({result: {blockheight: 123}});
    mockGetUpdatableIdentity.mockResolvedValueOnce({identity: {flags: 4}});

    await expect(preflightGiftCardFunding({
      card,
      selections: {funds: [], identities: [subject]},
      activeCoinsForUser: [mockRootCoin],
      activeAccount: {keys: {VRSC: {vrpc: {addresses: ['RSourceAddress']}}}},
    })).rejects.toThrow('control token');
    expect(mockCreateUpdateIdentityWithCurrencyTransferTx).not.toHaveBeenCalled();
  });

  it('uses native funds from a mixed-currency VerusID UTXO when wallet fee funds are unavailable', async () => {
    const cardAddress = 'RDCr3h5wYGoMh2QF7akoZy2GNsjCeSqgpu';
    const identityFeeUtxo = {
      txid: 'bb'.repeat(32),
      outputIndex: 1,
      satoshis: 20000,
      currencyvalues: {
        [mockRootCoin.system_id]: 0.0002,
        'reserve-currency': 1,
      },
      script: '00',
      isspendable: 1,
    };

    mockDeriveKeyPair.mockImplementation(async () => ({
      addresses: [cardAddress],
      privKey: `K-${mockRootCoin.system_id}`,
    }));
    mockGetSpendableUtxos.mockResolvedValue([]);
    mockGetIdentity.mockResolvedValueOnce({
      result: {
        blockheight: 123,
      },
    });

    const card = await createGiftCard({
      requestIsTestnet: false,
      activeCoinsForUser: [mockRootCoin],
    });
    const plan = await preflightGiftCardFunding({
      card,
      selections: {
        funds: [],
        identities: [
          {
            key: 'root-system:i-funded-id',
            chain: 'VRSC',
            systemId: mockRootCoin.system_id,
            identityAddress: 'i-funded-id',
            fullyQualifiedName: 'funded@',
          },
        ],
      },
      identityFunding: [
        {
          key: 'root-system:i-funded-id',
          systemId: mockRootCoin.system_id,
          identityAddress: 'i-funded-id',
          currencies: [
            {
              currencyId: mockRootCoin.system_id,
              satoshis: '20000',
            },
          ],
          utxos: [identityFeeUtxo],
        },
      ],
      activeCoinsForUser: [mockRootCoin],
      activeAccount: {
        keys: {
          [mockRootCoin.id]: {
            vrpc: {
              addresses: ['RSourceAddress'],
            },
          },
        },
      },
    });

    expect(plan.topups[mockRootCoin.system_id]).toBeUndefined();
    expect(mockCreateUpdateIdentityTxWithUtxos).toHaveBeenCalledWith(
      expect.objectContaining({
        changeAaddr: 'i-funded-id',
        utxos: [identityFeeUtxo],
      }),
    );
    expect(plan.transactions[0]).toEqual(
      expect.objectContaining({
        type: 'identity',
        usesIdentityFeeFunds: true,
        feeSource: 'identity',
        feeSats: '10000',
      }),
    );
  });

  it('does not spend a VerusID fee UTXO that would leave no native claim fee', async () => {
    const cardAddress = 'RDCr3h5wYGoMh2QF7akoZy2GNsjCeSqgpu';
    const identityFeeUtxo = {
      txid: 'bc'.repeat(32),
      outputIndex: 1,
      satoshis: 10000,
      currencyvalues: {
        [mockRootCoin.system_id]: 0.0001,
        'reserve-currency': 1,
      },
      script: '00',
      isspendable: 1,
    };

    mockDeriveKeyPair.mockImplementation(async () => ({
      addresses: [cardAddress],
      privKey: `K-${mockRootCoin.system_id}`,
    }));
    mockGetSpendableUtxos.mockResolvedValue([]);
    mockGetIdentity.mockResolvedValueOnce({
      result: {
        blockheight: 123,
      },
    });

    const card = await createGiftCard({
      requestIsTestnet: false,
      activeCoinsForUser: [mockRootCoin],
    });

    await expect(
      preflightGiftCardFunding({
        card,
        selections: {
          funds: [],
          identities: [
            {
              systemId: mockRootCoin.system_id,
              identityAddress: 'i-underfunded-id',
            },
          ],
        },
        identityFunding: [
          {
            systemId: mockRootCoin.system_id,
            identityAddress: 'i-underfunded-id',
            currencies: [
              {
                currencyId: mockRootCoin.system_id,
                satoshis: '10000',
              },
            ],
            utxos: [identityFeeUtxo],
          },
        ],
        activeCoinsForUser: [mockRootCoin],
        activeAccount: {
          keys: {
            [mockRootCoin.id]: {
              vrpc: {
                addresses: ['RSourceAddress'],
              },
            },
          },
        },
      }),
    ).rejects.toThrow('retaining the gift card claim fee');
    expect(mockCreateUpdateIdentityTxWithUtxos).not.toHaveBeenCalled();
  });

  it('does not reuse wallet inputs across multiple identity funding transactions', async () => {
    const cardAddress = 'RDCr3h5wYGoMh2QF7akoZy2GNsjCeSqgpu';
    const firstWalletUtxo = {
      txid: 'bd'.repeat(32),
      outputIndex: 0,
      satoshis: 50000,
      script: '00',
      isspendable: 1,
    };
    const secondWalletUtxo = {
      txid: 'be'.repeat(32),
      outputIndex: 1,
      satoshis: 20000,
      script: '00',
      isspendable: 1,
    };

    mockDeriveKeyPair.mockImplementation(async () => ({
      addresses: [cardAddress],
      privKey: `K-${mockRootCoin.system_id}`,
    }));
    mockGetSpendableUtxos.mockResolvedValue([
      firstWalletUtxo,
      secondWalletUtxo,
    ]);
    mockGetIdentity.mockResolvedValue({
      result: {
        blockheight: 123,
      },
    });
    mockCreateUpdateIdentityWithCurrencyTransferTx.mockImplementationOnce(
      async args => ({
        hex: 'first-identity-update',
        utxos: [firstWalletUtxo],
        deltas: new Map([[args.systemId, '-20000']]),
        fundingApproval: {...mockApproval, systemId: args.systemId, nativeFee: '20000'},
      }),
    );

    const card = await createGiftCard({
      requestIsTestnet: false,
      activeCoinsForUser: [mockRootCoin],
    });
    const plan = await preflightGiftCardFunding({
      card,
      selections: {
        funds: [],
        identities: [
          {
            systemId: mockRootCoin.system_id,
            identityAddress: 'i-first',
          },
          {
            systemId: mockRootCoin.system_id,
            identityAddress: 'i-second',
          },
        ],
      },
      identityFunding: [],
      activeCoinsForUser: [mockRootCoin],
      activeAccount: {
        keys: {
          [mockRootCoin.id]: {
            vrpc: {
              addresses: ['RSourceAddress'],
            },
          },
        },
      },
    });

    expect(plan.transactions).toHaveLength(2);
    expect(mockCreateUpdateIdentityTxWithUtxos).toHaveBeenCalledWith(
      expect.objectContaining({
        utxos: [secondWalletUtxo],
      }),
    );
  });

  it('summarizes funds already held by selected VerusIDs', async () => {
    mockGetAddressUtxos.mockResolvedValueOnce({
      result: [
        {
          txid: 'native-and-reserve',
          outputIndex: 0,
          satoshis: 100000000,
          currencyvalues: {
            [mockRootCoin.system_id]: 1,
            'reserve-currency': 2,
          },
        },
        {
          txid: 'native-currency-value',
          outputIndex: 1,
          satoshis: 0,
          currencyvalues: {
            [mockRootCoin.system_id]: 0.25,
          },
        },
      ],
    });

    const fundedIdentities = await discoverGiftCardIdentityFunds({
      identities: [
        {
          key: 'root-system:i-funded',
          systemId: mockRootCoin.system_id,
          identityAddress: 'i-funded',
          fullyQualifiedName: 'funded@',
        },
      ],
    });

    expect(mockGetAddressUtxos).toHaveBeenCalledWith(
      mockRootCoin.system_id,
      ['i-funded'],
      true,
    );
    expect(fundedIdentities[0].currencies).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          currencyId: mockRootCoin.system_id,
          amount: '1.25',
        }),
        expect.objectContaining({
          currencyId: 'reserve-currency',
          amount: '2',
        }),
      ]),
    );
  });

  it('confirms pending funding only after its submitted transaction confirms', async () => {
    const card = await createGiftCard({
      requestIsTestnet: false,
      activeCoinsForUser: [],
    });
    const pendingCard = addGiftCardPendingFunding(card, {
      results: [
        {
          systemId: mockRootCoin.system_id,
          txid: 'funding-txid',
        },
      ],
    });

    expect(hasPendingGiftCardFunding(pendingCard)).toBe(true);
    expect(getGiftCardPendingFundings(pendingCard)[0].txids).toEqual([
      'funding-txid',
    ]);
    expect(canDeleteGiftCard({
      ...pendingCard,
      status: {
        state: GIFT_CARD_STATUS_REDEEMED,
        redeemed: true,
        systems: [],
      },
    })).toBe(false);

    mockGetAddressUtxos.mockResolvedValue({
      result: [
        {
          txid: 'confirmed-funding',
          outputIndex: 0,
          satoshis: 100000000,
          script: '00',
          isspendable: 1,
        },
      ],
    });
    const refreshed = await refreshGiftCardStatus({
      card: pendingCard,
      activeCoinsForUser: [],
    });

    expect(hasPendingGiftCardFunding(refreshed)).toBe(false);
    expect(refreshed.fundingHistory[0].status).toBe('confirmed');
    expect(mockGetTransaction).toHaveBeenCalledWith(
      mockRootCoin.system_id,
      'funding-txid',
      1,
    );
  });

  it('updates one durable funding entry as its exact raw transaction changes status', async () => {
    const card = await createGiftCard({
      requestIsTestnet: false,
      activeCoinsForUser: [],
    });
    const pendingBroadcast = {
      id: 'durable-funding-id',
      kind: 'gift-card-funding',
      createdAt: 100,
      updatedAt: 100,
      transactions: [
        {
          type: 'currency',
          systemId: mockRootCoin.system_id,
          txid: 'durable-funding-txid',
          rawTx: 'signed-funding-transaction',
          status: 'prepared',
        },
      ],
    };
    const preparedCard = addGiftCardPendingFunding(card, {pendingBroadcast});
    const retryBroadcast = {
      ...pendingBroadcast,
      updatedAt: 200,
      transactions: pendingBroadcast.transactions.map(transaction => ({
        ...transaction,
        status: 'prepared',
      })),
    };
    const retryCard = addGiftCardPendingFunding(preparedCard, {
      pendingBroadcast: retryBroadcast,
    });

    expect(retryCard.fundingHistory).toHaveLength(1);
    expect(getRetryableGiftCardFunding(retryCard)).toEqual(
      expect.objectContaining({
        id: 'durable-funding-id',
        updatedAt: 200,
        transactions: [
          expect.objectContaining({
            rawTx: 'signed-funding-transaction',
            status: 'prepared',
          }),
        ],
      }),
    );
  });

  it('does not clear a top-up using claims that were already on the card', async () => {
    const card = await createGiftCard({
      requestIsTestnet: false,
      activeCoinsForUser: [],
    });
    const pendingCard = addGiftCardPendingFunding(
      {
        ...card,
        status: {
          ...card.status,
          state: GIFT_CARD_STATUS_FUNDED,
          hasClaims: true,
        },
      },
      {
        results: [
          {
            systemId: mockRootCoin.system_id,
            txid: 'new-topup-txid',
            type: 'currency',
          },
        ],
      },
    );

    mockGetAddressUtxos.mockResolvedValue({
      result: [
        {
          txid: 'old-card-funding',
          outputIndex: 0,
          satoshis: 100000000,
          script: '00',
          isspendable: 1,
        },
      ],
    });
    mockGetTransaction.mockResolvedValueOnce({
      result: {
        confirmations: 0,
      },
    });

    const refreshed = await refreshGiftCardStatus({
      card: pendingCard,
      activeCoinsForUser: [],
    });

    expect(hasPendingGiftCardFunding(refreshed)).toBe(true);
    expect(refreshed.fundingHistory[0].status).toBe('pending');
  });

  it('keeps funds and ID funding pending until the expected ID is visible', async () => {
    const card = await createGiftCard({
      requestIsTestnet: false,
      activeCoinsForUser: [],
    });
    const pendingCard = addGiftCardPendingFunding(card, {
      preflightPlan: {
        selections: {
          identities: [
            {
              chain: 'VRSC',
              systemId: mockRootCoin.system_id,
              identityAddress: 'i-transfer',
              fullyQualifiedName: 'transfer@',
            },
          ],
        },
      },
      results: [
        {
          systemId: mockRootCoin.system_id,
          txid: 'funds-and-id-txid',
        },
      ],
    });

    mockGetAddressUtxos.mockResolvedValueOnce({
      result: [
        {
          txid: 'fund-output-visible-first',
          outputIndex: 0,
          satoshis: 100000000,
          script: '00',
          isspendable: 1,
        },
      ],
    });
    mockGetIdentity.mockResolvedValue({
      result: {
        identity: {
          identityaddress: 'i-transfer',
          minimumsignatures: 1,
          name: 'transfer',
          parent: mockRootCoin.system_id,
          primaryaddresses: ['R-not-the-card'],
        },
      },
    });

    const refreshed = await refreshGiftCardStatus({
      card: pendingCard,
      activeCoinsForUser: [],
    });

    expect(refreshed.status.currencies).toBeUndefined();
    expect(refreshed.status.systems[0].currencies).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          currencyId: mockRootCoin.system_id,
          amount: '1',
        }),
      ]),
    );
    expect(hasPendingGiftCardFunding(refreshed)).toBe(true);
  });

  it('uses expected pending IDs to refresh identity transfers and carried funds', async () => {
    const card = await createGiftCard({
      requestIsTestnet: false,
      activeCoinsForUser: [],
    });
    const pendingCard = addGiftCardPendingFunding(card, {
      preflightPlan: {
        selections: {
          identities: [
            {
              chain: 'VRSC',
              systemId: mockRootCoin.system_id,
              identityAddress: 'i-transfer',
              fullyQualifiedName: 'transfer@',
            },
          ],
        },
      },
      results: [
        {
          systemId: mockRootCoin.system_id,
          txid: 'funds-and-id-txid',
        },
      ],
    });
    const identityResult = {
      status: 'active',
      identity: {
        identityaddress: 'i-transfer',
        minimumsignatures: 1,
        name: 'transfer',
        parent: mockRootCoin.system_id,
        primaryaddresses: [`R-${mockRootCoin.system_id}`],
      },
    };

    mockGetIdentity.mockResolvedValue({result: identityResult});
    mockGetAddressUtxos
      .mockResolvedValueOnce({result: []})
      .mockResolvedValueOnce({
        result: [
          {
            txid: 'identity-carried-funds',
            outputIndex: 0,
            satoshis: 100000000,
            currencyvalues: {
              'reserve-currency': 2,
            },
            script: '00',
            isspendable: 1,
          },
        ],
      });

    const refreshed = await refreshGiftCardStatus({
      card: pendingCard,
      activeCoinsForUser: [],
    });

    expect(hasPendingGiftCardFunding(refreshed)).toBe(false);
    expect(refreshed.status.systems[0].identities).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          identityAddress: 'i-transfer',
        }),
      ]),
    );
    expect(refreshed.status.systems[0].currencies).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          currencyId: mockRootCoin.system_id,
          amount: '1',
        }),
        expect.objectContaining({
          currencyId: 'reserve-currency',
          amount: '2',
        }),
      ]),
    );
  });

  it('uses RPC-shaped expected IDs from funding history to refresh identity transfers', async () => {
    const card = await createGiftCard({
      requestIsTestnet: false,
      activeCoinsForUser: [],
    });
    const pendingCard = {
      ...card,
      fundingHistory: [
        {
          createdAt: Date.now(),
          status: 'pending',
          pending: true,
          txids: ['identity-funding-txid'],
          systems: [mockRootCoin.system_id],
          identities: [
            {
              systemid: mockRootCoin.system_id,
              identityaddress: 'i-transfer',
              fullyqualifiedname: 'transfer@',
            },
          ],
        },
      ],
    };
    const identityResult = {
      status: 'active',
      identity: {
        identityaddress: 'i-transfer',
        minimumsignatures: 1,
        name: 'transfer',
        parent: mockRootCoin.system_id,
        primaryaddresses: [`R-${mockRootCoin.system_id}`],
      },
    };

    mockGetIdentity.mockResolvedValue({result: identityResult});
    mockGetAddressUtxos.mockResolvedValue({result: []});

    const refreshed = await refreshGiftCardStatus({
      card: pendingCard,
      activeCoinsForUser: [],
    });

    expect(hasPendingGiftCardFunding(refreshed)).toBe(false);
    expect(refreshed.status.systems[0].identities).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          identityAddress: 'i-transfer',
          fullyQualifiedName: 'transfer@',
        }),
      ]),
    );
  });

  it('unlinks VerusIDs transferred to gift cards from service data', () => {
    const serviceData = {
      linked_ids: {
        VRSC: {
          'i-transfer': 'transfer@',
          'i-keep': 'keep@',
        },
        VRSCTEST: {
          'i-transfer': 'test-transfer@',
        },
      },
    };

    const nextServiceData = unlinkGiftCardFundingIdentitiesFromVerusIdData(
      serviceData,
      [
        {
          chain: 'VRSC',
          identityAddress: 'i-transfer',
        },
      ],
    );

    expect(nextServiceData.linked_ids).toEqual({
      VRSC: {
        'i-keep': 'keep@',
      },
      VRSCTEST: {
        'i-transfer': 'test-transfer@',
      },
    });
    expect(serviceData.linked_ids.VRSC['i-transfer']).toBe('transfer@');
  });

  it('classifies refreshed cards as redeemed when empty cards have deltas', async () => {
    const card = await createGiftCard({
      requestIsTestnet: false,
      activeCoinsForUser: [],
    });

    mockGetAddressDeltas.mockResolvedValue({
      result: [{txid: 'spent'}],
    });

    const refreshed = await refreshGiftCardStatus({
      card,
      activeCoinsForUser: [],
    });

    expect(refreshed.status.state).toBe(GIFT_CARD_STATUS_REDEEMED);
    expect(canDeleteGiftCard(refreshed)).toBe(true);
  });

  it('ignores claimed status data from another card with the same label', async () => {
    const card = await createGiftCard({
      label: 'Same Label',
      requestIsTestnet: false,
      activeCoinsForUser: [],
    });
    const currentClaimAddress = card.addressesBySystem[mockRootCoin.system_id];
    const staleStatusCard = {
      ...card,
      status: {
        state: GIFT_CARD_STATUS_REDEEMED,
        redeemed: true,
        hasClaims: false,
        systems: [
          {
            systemId: mockRootCoin.system_id,
            coinObj: mockRootCoin,
            claimAddress: 'R-old-card-address',
            currencies: [],
            identities: [
              {
                identityAddress: 'i-old-identity',
                fullyQualifiedName: 'old@',
              },
            ],
            deltas: [
              {
                txid: 'old-card-claim',
                satoshis: -100000000,
                blocktime: 1710000100,
              },
            ],
          },
        ],
      },
      fundingHistory: [],
    };

    mockGetIdentity.mockResolvedValue({
      result: {
        identity: {
          identityaddress: 'i-old-identity',
          primaryaddresses: ['R-recipient'],
          minimumsignatures: 1,
        },
      },
    });

    expect(getGiftCardClaimInfo(staleStatusCard)).toBeNull();

    const refreshed = await refreshGiftCardStatus({
      card: staleStatusCard,
      activeCoinsForUser: [],
    });

    expect(refreshed.status.state).toBe('new');
    expect(refreshed.status.identityRedemptions).toEqual([]);
    expect(mockGetIdentity).not.toHaveBeenCalledWith(
      mockRootCoin.system_id,
      'i-old-identity',
    );
    expect(refreshed.status.systems[0].claimAddress).toBe(currentClaimAddress);
  });

  it('extracts claimed by and claimed time from redeemed card deltas', async () => {
    const card = await createGiftCard({
      requestIsTestnet: false,
      activeCoinsForUser: [],
    });
    const claimAddress = card.addressesBySystem[mockRootCoin.system_id];

    mockGetAddressDeltas.mockResolvedValue({
      result: [
        {
          txid: 'funding-txid',
          satoshis: 100000000,
          blocktime: 1710000000,
          height: 100,
        },
        {
          txid: 'claim-txid',
          satoshis: -100000000,
          blocktime: 1710000100,
          height: 101,
          sent: {
            outputs: [
              {
                addresses: [claimAddress, 'R-claim-recipient'],
                amounts: {
                  [mockRootCoin.system_id]: 0.9999,
                },
              },
            ],
          },
        },
      ],
    });

    const refreshed = await refreshGiftCardStatus({
      card,
      activeCoinsForUser: [],
    });
    const claimInfo = getGiftCardClaimInfo(refreshed);

    expect(claimInfo).toEqual(
      expect.objectContaining({
        txid: 'claim-txid',
        height: 101,
        claimedAt: 1710000100000,
        claimedByAddresses: ['R-claim-recipient'],
      }),
    );
    expect(claimInfo.systems[0]).toEqual(
      expect.objectContaining({
        txid: 'claim-txid',
        claimedByAddresses: ['R-claim-recipient'],
      }),
    );
  });

  it('classifies ID-only cards as redeemed after the funded identity moves to a recipient address', async () => {
    const recipientAddress = 'RGndY1TFKWqHeJ7CfseU1Pi24KZCuqU4s5';
    const card = await createGiftCard({
      requestIsTestnet: false,
      activeCoinsForUser: [],
    });
    const fundedCard = addGiftCardPendingFunding(card, {
      preflightPlan: {
        selections: {
          identities: [
            {
              chain: 'VRSC',
              systemId: mockRootCoin.system_id,
              identityAddress: 'i-transfer',
              fullyQualifiedName: 'transfer@',
            },
          ],
        },
      },
      results: [
        {
          type: 'identity',
          fundingApproval: mockApproval,
          systemId: mockRootCoin.system_id,
          txid: 'identity-funding-txid',
          identity: {
            identityAddress: 'i-transfer',
            fullyQualifiedName: 'transfer@',
          },
        },
      ],
    });
    const claimAddress = fundedCard.addressesBySystem[mockRootCoin.system_id];
    const observedFundedCard = {
      ...fundedCard,
      status: {
        ...fundedCard.status,
        state: GIFT_CARD_STATUS_FUNDED,
        hasClaims: true,
        systems: [
          {
            systemId: mockRootCoin.system_id,
            coinObj: mockRootCoin,
            claimAddress,
            currencies: [],
            identities: [
              {
                identityAddress: 'i-transfer',
                fullyQualifiedName: 'transfer@',
                result: {
                  txid: 'identity-funding-txid',
                  blockheight: 300,
                  identity: {
                    identityaddress: 'i-transfer',
                    primaryaddresses: [claimAddress],
                    minimumsignatures: 1,
                  },
                },
              },
            ],
            deltas: [],
            deltaCount: 0,
            redeemed: false,
          },
        ],
      },
    };

    mockGetIdentity.mockResolvedValue({
      result: {
        txid: 'identity-claim-txid',
        blockheight: 333,
        identity: {
          identityaddress: 'i-transfer',
          primaryaddresses: [recipientAddress],
          minimumsignatures: 1,
        },
      },
    });
    mockGetBlock.mockResolvedValue({result: {time: 1710000200}});

    const refreshed = await refreshGiftCardStatus({
      card: observedFundedCard,
      activeCoinsForUser: [],
    });
    const claimInfo = getGiftCardClaimInfo(refreshed);

    expect(refreshed.status.state).toBe(GIFT_CARD_STATUS_REDEEMED);
    expect(refreshed.fundingHistory[0]).toEqual(
      expect.objectContaining({
        pending: false,
        status: 'confirmed',
      }),
    );
    expect(refreshed.status.identityRedemptions[0]).toEqual(
      expect.objectContaining({
        systemId: mockRootCoin.system_id,
        txid: 'identity-claim-txid',
        height: 333,
        claimedAt: 1710000200000,
        claimedByAddresses: [recipientAddress],
      }),
    );
    expect(mockGetBlockHash).toHaveBeenCalledWith(mockRootCoin.system_id, 333);
    expect(mockGetBlock).toHaveBeenCalledWith(
      mockRootCoin.system_id,
      'block-hash',
      true,
    );
    expect(claimInfo).toEqual(
      expect.objectContaining({
        txid: 'identity-claim-txid',
        height: 333,
        claimedAt: 1710000200000,
        claimedByAddresses: [recipientAddress],
      }),
    );
  });

  it('keeps a reused ID-only card funded when getidentity returns an older claimed state', async () => {
    const oldRecipientAddress = 'RGndY1TFKWqHeJ7CfseU1Pi24KZCuqU4s5';
    const card = await createGiftCard({
      label: 'Same Label',
      requestIsTestnet: true,
      activeCoinsForUser: [],
    });
    const fundedCard = addGiftCardPendingFunding(card, {
      preflightPlan: {
        selections: {
          identities: [
            {
              chain: 'VRSCTEST',
              systemId: mockTestCoin.system_id,
              identityAddress: 'i8jHXEEYEQ7KEoYe6eKXBib8cUBZ6vjWSd',
              fullyQualifiedName: 'test.VRSCTEST@',
            },
          ],
        },
      },
      results: [
        {
          type: 'identity',
          systemId: mockTestCoin.system_id,
          txid: 'new-card-funding-txid',
          identity: {
            identityAddress: 'i8jHXEEYEQ7KEoYe6eKXBib8cUBZ6vjWSd',
            fullyQualifiedName: 'test.VRSCTEST@',
          },
        },
      ],
    });
    const claimAddress = fundedCard.addressesBySystem[mockTestCoin.system_id];
    const observedFundedCard = {
      ...fundedCard,
      status: {
        ...fundedCard.status,
        state: GIFT_CARD_STATUS_FUNDED,
        hasClaims: true,
        systems: [
          {
            systemId: mockTestCoin.system_id,
            coinObj: mockTestCoin,
            claimAddress,
            currencies: [],
            identities: [
              {
                identityAddress: 'i8jHXEEYEQ7KEoYe6eKXBib8cUBZ6vjWSd',
                fullyQualifiedName: 'test.VRSCTEST@',
                result: {
                  txid: 'new-card-funding-txid',
                  blockheight: 500,
                  identity: {
                    identityaddress: 'i8jHXEEYEQ7KEoYe6eKXBib8cUBZ6vjWSd',
                    primaryaddresses: [claimAddress],
                    minimumsignatures: 1,
                  },
                },
              },
            ],
            deltas: [],
            deltaCount: 0,
            redeemed: false,
          },
        ],
      },
    };

    mockGetIdentity.mockResolvedValue({
      result: {
        txid: 'old-card-claim-txid',
        blockheight: 400,
        fullyqualifiedname: 'test.VRSCTEST@',
        identity: {
          identityaddress: 'i8jHXEEYEQ7KEoYe6eKXBib8cUBZ6vjWSd',
          primaryaddresses: [oldRecipientAddress],
          minimumsignatures: 1,
        },
      },
    });

    const refreshed = await refreshGiftCardStatus({
      card: observedFundedCard,
      activeCoinsForUser: [],
    });

    expect(refreshed.status.state).toBe(GIFT_CARD_STATUS_FUNDED);
    expect(refreshed.status.redeemed).toBe(false);
    expect(refreshed.status.identityRedemptions).toEqual([]);
    expect(refreshed.status.systems[0].identities).toEqual([
      expect.objectContaining({
        identityAddress: 'i8jHXEEYEQ7KEoYe6eKXBib8cUBZ6vjWSd',
        fullyQualifiedName: 'test.VRSCTEST@',
      }),
    ]);
    expect(getGiftCardClaimInfo(refreshed)).toBeNull();
  });

  it('records when ID-only address lookup requires an identity index', async () => {
    const card = await createGiftCard({
      requestIsTestnet: true,
      activeCoinsForUser: [],
    });
    const getIdentitiesWithAddress = jest.fn().mockResolvedValue({
      error: {
        message:
          'getidentitieswithaddress requires -idindex=1 when starting the daemon',
      },
    });

    mockGetEndpoint.mockReturnValueOnce({
      getIdentitiesWithAddress,
    });

    const refreshed = await refreshGiftCardStatus({
      card,
      activeCoinsForUser: [],
    });

    expect(refreshed.status.state).toBe('new');
    expect(refreshed.status.systems[0]).toEqual(
      expect.objectContaining({
        systemId: mockTestCoin.system_id,
        identityLookupError:
          'getidentitieswithaddress requires -idindex=1 when starting the daemon',
      }),
    );
    expect(canDeleteGiftCard(refreshed)).toBe(false);
    expect(getIdentitiesWithAddress).toHaveBeenCalledWith({
      address: card.addressesBySystem[mockTestCoin.system_id],
      unspent: true,
    });
  });

  it('uses previously discovered IDs as expected IDs when indexed address lookup is unavailable', async () => {
    const card = await createGiftCard({
      requestIsTestnet: true,
      activeCoinsForUser: [],
    });
    const claimAddress = card.addressesBySystem[mockTestCoin.system_id];
    const knownIdentityCard = {
      ...card,
      status: {
        ...card.status,
        state: GIFT_CARD_STATUS_FUNDED,
        hasClaims: true,
        systems: [
          {
            systemId: mockTestCoin.system_id,
            coinObj: mockTestCoin,
            claimAddress,
            currencies: [],
            identities: [
              {
                identityAddress: 'i8jHXEEYEQ7KEoYe6eKXBib8cUBZ6vjWSd',
                fullyQualifiedName: 'test.VRSCTEST@',
              },
            ],
          },
        ],
      },
      fundingHistory: [],
    };

    mockGetEndpoint.mockReturnValueOnce({
      getIdentitiesWithAddress: jest.fn().mockResolvedValue({
        error: {
          message:
            'getidentitieswithaddress requires -idindex=1 when starting the daemon',
        },
      }),
    });
    mockGetIdentity.mockResolvedValue({
      result: {
        fullyqualifiedname: 'test.VRSCTEST@',
        status: 'active',
        identity: {
          identityaddress: 'i8jHXEEYEQ7KEoYe6eKXBib8cUBZ6vjWSd',
          primaryaddresses: [claimAddress],
          minimumsignatures: 1,
          name: 'test',
          parent: mockTestCoin.system_id,
        },
      },
    });

    const refreshed = await refreshGiftCardStatus({
      card: knownIdentityCard,
      activeCoinsForUser: [],
    });

    expect(refreshed.status.state).toBe(GIFT_CARD_STATUS_FUNDED);
    expect(refreshed.status.systems[0].identities).toEqual([
      expect.objectContaining({
        identityAddress: 'i8jHXEEYEQ7KEoYe6eKXBib8cUBZ6vjWSd',
        fullyQualifiedName: 'test.VRSCTEST@',
      }),
    ]);
    expect(mockGetIdentity).toHaveBeenCalledWith(
      mockTestCoin.system_id,
      'i8jHXEEYEQ7KEoYe6eKXBib8cUBZ6vjWSd',
    );
  });

  it.each(['reviewContext', 'ownerAccountHash'])('rejects a new funding plan missing %s before signing', async missing => {
    const {captureIdentityUpdateContext} = require('../../identityUpdate/verifiedSubmission');
    const preflightPlan = {ownerAccountHash: 'account-a',
      reviewContext: {sessionScope: {accountHash: 'account-a'}, walletBinding: 'wallet-a'}, transactions: []};
    delete preflightPlan[missing];
    const persistPendingBroadcast = jest.fn();
    await expect(broadcastGiftCardFunding({preflightPlan, persistPendingBroadcast})).rejects.toThrow(/review|profile/i);
    expect(captureIdentityUpdateContext).not.toHaveBeenCalled();
    expect(mockRequestPrivKey).not.toHaveBeenCalled();
    expect(mockSignUpdateIdentityTx).not.toHaveBeenCalled();
    expect(persistPendingBroadcast).not.toHaveBeenCalled();
    expect(mockSendRawTransaction).not.toHaveBeenCalled();
  });

  it('persists signed gift-card funding before broadcasting it', async () => {
    const {inspectIdentityUpdateContext} = require('../../identityUpdate/verifiedSubmission');
    inspectIdentityUpdateContext.mockResolvedValueOnce({
      identitySnapshots: [], lockContext: {chainId: mockRootCoin.system_id, nextBlockHeight: 106},
    });
    mockSendRawTransaction.mockResolvedValueOnce({
      result: 'gift-identity-txid',
    });
    const persistPendingBroadcast = jest.fn().mockResolvedValue();

    const result = await broadcastGiftCardFunding({
      preflightPlan: {
        ownerAccountHash: 'account-a',
        reviewContext: {sessionScope: {accountHash: 'account-a'}, walletBinding: 'wallet-a'},
        transactions: [
          {
            type: 'identity',
            fundingApproval: mockApproval,
            systemId: mockRootCoin.system_id,
            signingCoinId: mockRootCoin.id,
            txHex: 'identity-update-tx',
            inputs: [{txid: '11'.repeat(32), outputIndex: 0}],
            identity: {
              identityAddress: 'i8jHXEEYEQ7KEoYe6eKXBib8cUBZ6vjWSd',
              fullyQualifiedName: 'gift@',
            },
          },
        ],
      },
      persistPendingBroadcast,
    });

    expect(persistPendingBroadcast.mock.invocationCallOrder[0]).toBeLessThan(
      mockSendRawTransaction.mock.invocationCallOrder[0],
    );
    expect(persistPendingBroadcast.mock.calls[0][0].transactions[0]).toEqual(
      expect.objectContaining({
        rawTx: 'signed-gift-identity',
        txid: 'gift-identity-txid',
        status: 'prepared',
      }),
    );
    expect(result.results[0].txid).toBe('gift-identity-txid');
    expect(mockSignUpdateIdentityTx.mock.calls[0][5]).toEqual({chainId: mockRootCoin.system_id, nextBlockHeight: 106});
  });

  it('retries the saved signed gift-card transaction after a lost response', async () => {
    mockGetTransaction.mockResolvedValue({error: {code: -5, message: 'Not found'}});
    mockSendRawTransaction.mockRejectedValueOnce(new Error('socket closed'));
    const persistPendingBroadcast = jest.fn().mockResolvedValue();
    let error;

    try {
      await broadcastGiftCardFunding({
        preflightPlan: {
          ownerAccountHash: 'account-a',
          reviewContext: {sessionScope: {accountHash: 'account-a'}, walletBinding: 'wallet-a'},
          transactions: [
            {
              type: 'identity',
              fundingApproval: mockApproval,
              systemId: mockRootCoin.system_id,
              signingCoinId: mockRootCoin.id,
              txHex: 'identity-update-tx',
              inputs: [{txid: '22'.repeat(32), outputIndex: 1}],
            },
          ],
        },
        persistPendingBroadcast,
      });
    } catch (e) {
      error = e;
    }

    expect(error.pendingBroadcast.transactions[0]).toEqual(
      expect.objectContaining({
        rawTx: 'signed-gift-identity',
        txid: 'gift-identity-txid',
        status: 'prepared',
      }),
    );
    expect(mockGetTransaction).not.toHaveBeenCalled();

    mockSendRawTransaction.mockResolvedValueOnce({
      result: 'gift-identity-txid',
    });
    const result = await broadcastGiftCardFunding({
      pendingBroadcast: error.pendingBroadcast,
      persistPendingBroadcast,
    });

    expect(require('../../identityUpdate/verifiedSubmission').captureIdentityUpdateContext).toHaveBeenCalledTimes(1);
    expect(mockSignUpdateIdentityTx).toHaveBeenCalledTimes(1);
    expect(mockSendRawTransaction.mock.calls.slice(-2)).toEqual([
      [mockRootCoin.system_id, 'signed-gift-identity'],
      [mockRootCoin.system_id, 'signed-gift-identity'],
    ]);
    expect(result.results[0]).toEqual(
      expect.objectContaining({
        txid: 'gift-identity-txid',
        status: 'submitted',
      }),
    );
  });

  it('keeps an explicitly rejected gift-card transaction prepared for retry', async () => {
    mockSendRawTransaction.mockResolvedValueOnce({
      error: {message: 'transaction rejected'},
    });

    let error;
    try {
      await broadcastGiftCardFunding({
        preflightPlan: {
          ownerAccountHash: 'account-a',
          reviewContext: {sessionScope: {accountHash: 'account-a'}, walletBinding: 'wallet-a'},
          transactions: [
            {
              type: 'identity',
              fundingApproval: mockApproval,
              systemId: mockRootCoin.system_id,
              signingCoinId: mockRootCoin.id,
              txHex: 'identity-update-tx',
              inputs: [{txid: '23'.repeat(32), outputIndex: 1}],
            },
          ],
        },
        persistPendingBroadcast: jest.fn().mockResolvedValue(),
      });
    } catch (e) {
      error = e;
    }

    expect(error.pendingBroadcast.transactions[0]).toEqual(
      expect.objectContaining({
        txid: 'gift-identity-txid',
        status: 'prepared',
      }),
    );
    expect(mockGetTransaction).not.toHaveBeenCalled();
  });

  it('times out a stalled gift-card broadcast and keeps its exact raw transaction', async () => {
    mockSendRawTransaction.mockReturnValueOnce(new Promise(() => {}));
    let error;

    try {
      await broadcastGiftCardFunding({
        preflightPlan: {
          ownerAccountHash: 'account-a',
          reviewContext: {sessionScope: {accountHash: 'account-a'}, walletBinding: 'wallet-a'},
          transactions: [
            {
              type: 'identity',
              fundingApproval: mockApproval,
              systemId: mockRootCoin.system_id,
              signingCoinId: mockRootCoin.id,
              txHex: 'identity-update-tx',
              inputs: [{txid: '33'.repeat(32), outputIndex: 2}],
            },
          ],
        },
        persistPendingBroadcast: jest.fn().mockResolvedValue(),
        requestTimeoutMs: 5,
      });
    } catch (e) {
      error = e;
    }

    expect(error.message).toContain('Transaction broadcast timed out');
    expect(error.pendingBroadcast.transactions[0]).toEqual(
      expect.objectContaining({
        rawTx: 'signed-gift-identity',
        txid: 'gift-identity-txid',
        status: 'prepared',
      }),
    );
  });
  it.each(['missing', 'wrong network', 'altered transaction'])('rejects %s funding approval before signing', async problem => {
    const approval = problem === 'missing' ? undefined : problem === 'wrong network'
      ? {...mockApproval, systemId: 'wrong-chain'} : mockApproval;
    if (problem === 'altered transaction') mockVerifyIdentityUpdateFunding.mockImplementationOnce(() => { throw new Error('Changed approved change output'); });
    await expect(broadcastGiftCardFunding({

      preflightPlan: {

        ownerAccountHash: 'account-a',

        reviewContext: {sessionScope: {accountHash: 'account-a'}, walletBinding: 'wallet-a'},

        transactions: [{type: 'identity', systemId: mockRootCoin.system_id,
          fundingApproval: approval, txHex: 'identity-hex', inputs: [], signingCoinId: mockRootCoin.id,}],
      },
      persistPendingBroadcast: jest.fn(),
    })).rejects.toThrow();
    expect(mockSignUpdateIdentityTx).not.toHaveBeenCalled();
    expect(mockSendRawTransaction).not.toHaveBeenCalled();
  });


  describe('released gift funding recovery', () => {
    // Released gift history retained exact signed bytes, but no owner fields or
    // identity funding approval. Its input summaries also omitted scripts/values.
    const releasedFunding = (type = 'identity') => ({
      id: 'released-gift-funding',
      kind: 'gift-card-funding',
      createdAt: 1710000000000,
      updatedAt: 1710000000000,
      transactions: [{type, systemId: mockRootCoin.system_id,
        rawTx: 'signed-gift-identity', txid: 'gift-identity-txid', status: 'prepared',
        inputs: [{txid: '11'.repeat(32), outputIndex: 0, address: 'RPreviousOwner'}]}],
    });

    beforeEach(() => {
      mockTransactionFromHex.mockImplementation(hex => ({
        expiryHeight: 1200,
        ins: [{hash: Buffer.alloc(32, 0x11), index: 0, script: Buffer.from('01', 'hex')}],
        toHex: () => hex,
        getId: () => hex === 'signed-gift-identity' ? 'gift-identity-txid' : `${hex}-txid`,
      }));
      mockGetTransaction.mockResolvedValue({error: {code: -5, message: 'Not found'}});
      mockSendRawTransaction.mockResolvedValue({result: 'gift-identity-txid'});
    });

    it('rechecks the original payer before retrying released gift-card funding', async () => {
      const saved = releasedFunding('currency');
      const {identityOutputAmounts} = require('../../identityManagement/identityFunds');
      identityOutputAmounts.mockImplementationOnce(() => { throw new Error('Unexpected funds destination'); });

      await expect(broadcastGiftCardFunding({
        activeCoinsForUser: [mockRootCoin],
        activeAccount: {keys: {VRSC: {vrpc: {addresses: ['RPreviousOwner']}}}},
        pendingBroadcast: saved,
        loadPendingBroadcast: async () => saved,
        persistPendingBroadcast: jest.fn(),
      })).rejects.toThrow(/destination/);

      expect(identityOutputAmounts).toHaveBeenCalledWith(
        expect.objectContaining({value: 10000}),
        mockRootCoin.system_id,
        'RPreviousOwner',
      );
      expect(mockSendRawTransaction).not.toHaveBeenCalled();
    });

    it('refuses a released card whose signed outputs would turn an understated input into fees', async () => {
      const {getFundingPrevouts} = require('../../api/channels/vrpc/callCreators');
      const Transaction = jest.requireActual('@bitgo/utxo-lib/dist/src/transaction');
      const {verus} = jest.requireActual('@bitgo/utxo-lib/dist/src/networks');
      const {validateFundedCurrencyTransfer} = jest.requireActual('@bitgo/utxo-lib/dist/src/smart_transactions');
      const saved = releasedFunding('currency');
      const receipt = saved.transactions[0];

      // The released wallet saw 1 coin and signed an output less a 10,000-satoshi
      // fee. The parent actually held 2 coins, and its extra coin would be lost.
      const script = Buffer.from('76a914' + '22'.repeat(20) + '88ac', 'hex');
      const signed = new Transaction(verus);
      signed.addInput(Buffer.alloc(32, 0x11), 0);
      signed.addOutput(script, 99990000);
      receipt.rawTx = signed.toHex();
      receipt.txid = signed.getId();
      mockTransactionFromHex.mockImplementation(hex => Transaction.fromHex(hex, verus));
      getFundingPrevouts.mockResolvedValueOnce([{
        ...receipt.inputs[0], script: script.toString('hex'), satoshis: 200000000,
      }]);
      mockValidateFundedCurrencyTransfer.mockImplementationOnce((system, funded, template, payer, _, inputs) =>
        validateFundedCurrencyTransfer(system, funded, template, payer, verus, inputs));

      await expect(broadcastGiftCardFunding({
        activeCoinsForUser: [mockRootCoin],
        activeAccount: {keys: {VRSC: {vrpc: {addresses: ['RPreviousOwner']}}}},
        pendingBroadcast: saved,
        loadPendingBroadcast: async () => saved,
        persistPendingBroadcast: jest.fn(),
      })).rejects.toThrow('Fee exceeds maximum gift card funding fee.');
      expect(mockSendRawTransaction).not.toHaveBeenCalled();
    });

    it('keeps a legacy token-controlled identity card from being relayed', async () => {
      const saved = releasedFunding();
      const {extractIdOutputFromTx} = require('../../api/channels/verusid/requests/updateIdentity');
      extractIdOutputFromTx.mockReturnValueOnce({flags: 4});

      await expect(broadcastGiftCardFunding({
        activeCoinsForUser: [mockRootCoin],
        activeAccount: {keys: {VRSC: {vrpc: {addresses: ['RPreviousOwner']}}}},
        pendingBroadcast: saved,
        loadPendingBroadcast: async () => saved,
        persistPendingBroadcast: jest.fn(),
      })).rejects.toThrow('control token');
      expect(mockSendRawTransaction).not.toHaveBeenCalled();
    });

    it('refuses a released identity funding receipt that spends reserve currency on fees', async () => {
      const saved = releasedFunding();
      mockValidateFundedCurrencyTransfer.mockReturnValueOnce({
        valid: true, fees: {[mockRootCoin.system_id]: '10000', reserve: '1'},
      });

      await expect(broadcastGiftCardFunding({
        activeCoinsForUser: [mockRootCoin],
        activeAccount: {keys: {VRSC: {vrpc: {addresses: ['RPreviousOwner']}}}},
        pendingBroadcast: saved,
        loadPendingBroadcast: async () => saved,
        persistPendingBroadcast: jest.fn(),
      })).rejects.toThrow('Unexpected non-native funding fee');
      expect(mockSendRawTransaction).not.toHaveBeenCalled();
    });

    it.each(['currency', 'identity'])('resumes saved released %s funding without signing again', async type => {
      const saved = releasedFunding(type);
      const loadPendingBroadcast = jest.fn().mockResolvedValue(saved);
      const persistPendingBroadcast = jest.fn().mockResolvedValue();
      const result = await broadcastGiftCardFunding({
        activeCoinsForUser: [mockRootCoin],
        activeAccount: {keys: {VRSC: {vrpc: {addresses: ['RPreviousOwner']}}}},
        pendingBroadcast: JSON.parse(JSON.stringify(saved)), loadPendingBroadcast, persistPendingBroadcast,
      });

      expect(loadPendingBroadcast).toHaveBeenCalledTimes(1);
      expect(mockGetTransaction).toHaveBeenCalledWith(mockRootCoin.system_id, 'gift-identity-txid', 0);
      expect(mockSendRawTransaction).toHaveBeenCalledTimes(1);
      expect(mockSendRawTransaction).toHaveBeenCalledWith(mockRootCoin.system_id, saved.transactions[0].rawTx);
      expect(persistPendingBroadcast.mock.invocationCallOrder[0]).toBeLessThan(mockSendRawTransaction.mock.invocationCallOrder[0]);
      expect(result.results[0]).toMatchObject({txid: 'gift-identity-txid', status: 'submitted'});
      expect(mockRequestPrivKey).not.toHaveBeenCalled();
      expect(mockSignUpdateIdentityTx).not.toHaveBeenCalled();
      expect(mockGetFundedTxBuilder).not.toHaveBeenCalled();
      expect(mockVerifyIdentityUpdateFunding).not.toHaveBeenCalled();
    });

    it('reconciles an accepted released identity transaction before considering replay', async () => {
      const saved = releasedFunding();
      mockGetTransaction.mockResolvedValue({result: saved.transactions[0].rawTx});
      const result = await broadcastGiftCardFunding({pendingBroadcast: saved,
        loadPendingBroadcast: jest.fn().mockResolvedValue(saved), persistPendingBroadcast: jest.fn()});
      expect(mockGetTransaction).toHaveBeenCalledWith(mockRootCoin.system_id, 'gift-identity-txid', 0);
      expect(result.results[0].status).toBe('submitted');
      expect(mockSendRawTransaction).not.toHaveBeenCalled();
      expect(mockRequestPrivKey).not.toHaveBeenCalled();
      expect(mockSignUpdateIdentityTx).not.toHaveBeenCalled();
    });

    it.each(['missing loader', 'missing saved entry', 'type', 'systemId', 'txid', 'rawTx'])('rejects recovery with %s', async difference => {
      const pending = releasedFunding();
      const saved = JSON.parse(JSON.stringify(pending));
      if (['type', 'systemId', 'txid', 'rawTx'].includes(difference)) saved.transactions[0][difference] = 'different';
      const loadPendingBroadcast = difference === 'missing loader' ? undefined
        : jest.fn().mockResolvedValue(difference === 'missing saved entry' ? null : saved);
      const persistPendingBroadcast = jest.fn();
      await expect(broadcastGiftCardFunding({pendingBroadcast: pending, loadPendingBroadcast, persistPendingBroadcast})).rejects.toThrow();
      expect(persistPendingBroadcast).not.toHaveBeenCalled();
      expect(mockGetTransaction).not.toHaveBeenCalled();
      expect(mockSendRawTransaction).not.toHaveBeenCalled();
      expect(mockRequestPrivKey).not.toHaveBeenCalled();
    });

    it.each([
      {ownerAccountHash: 'account-b', ownerWalletBinding: 'wallet-a'},
      {ownerAccountHash: 'account-a', ownerWalletBinding: 'wallet-b'},
      {ownerAccountHash: 'account-a'},
      {ownerWalletBinding: 'wallet-a'},
    ])('preserves saved owner checks for %j', async owner => {
      const saved = {...releasedFunding(), ...owner};
      const persistPendingBroadcast = jest.fn();
      await expect(broadcastGiftCardFunding({pendingBroadcast: releasedFunding(),
        loadPendingBroadcast: jest.fn().mockResolvedValue(saved), persistPendingBroadcast})).rejects.toThrow();
      expect(persistPendingBroadcast).not.toHaveBeenCalled();
      expect(mockSendRawTransaction).not.toHaveBeenCalled();
      expect(mockRequestPrivKey).not.toHaveBeenCalled();
    });

    it('uses stored approval even when the supplied record omits it', async () => {
      const pending = {...releasedFunding(), ownerAccountHash: 'account-a', ownerWalletBinding: 'wallet-a'};
      const saved = {...pending, transactions: pending.transactions.map(transaction => ({...transaction,
        fundingApproval: {...mockApproval, systemId: 'different-network'}}))};
      await expect(broadcastGiftCardFunding({pendingBroadcast: pending,
        loadPendingBroadcast: jest.fn().mockResolvedValue(saved), persistPendingBroadcast: jest.fn()})).rejects.toThrow(/approval|network/i);
      expect(mockSendRawTransaction).not.toHaveBeenCalled();
      expect(mockSignUpdateIdentityTx).not.toHaveBeenCalled();
    });
  });

  it('does not broadcast when expiry is reached during durable persistence', async () => {
    const {getIdentityUpdateLockContext} = require('../../identityUpdate/verifiedSubmission');
    getIdentityUpdateLockContext.mockResolvedValueOnce({chainId: mockRootCoin.system_id, nextBlockHeight: 101})
      .mockResolvedValueOnce({chainId: mockRootCoin.system_id, nextBlockHeight: 1200});
    const persistPendingBroadcast = jest.fn().mockResolvedValue();
    await expect(broadcastGiftCardFunding({
      preflightPlan: {
        ownerAccountHash: 'account-a',
        reviewContext: {sessionScope: {accountHash: 'account-a'}, walletBinding: 'wallet-a'},transactions: [{type: 'identity', fundingApproval: mockApproval,
        systemId: mockRootCoin.system_id, signingCoinId: mockRootCoin.id,
        txHex: 'identity-update-tx', inputs: []}]},
      persistPendingBroadcast,
    })).rejects.toThrow(/expired before submission/);
    // The batch is saved, then the attempt marker. Nothing was handed over,
    // so the marker is withdrawn again.
    expect(persistPendingBroadcast).toHaveBeenCalledTimes(3);
    expect(persistPendingBroadcast.mock.calls[1][0].transactions[0].broadcastAttempted).toBe(true);
    expect(persistPendingBroadcast.mock.calls[2][0].transactions[0]).not.toHaveProperty('broadcastAttempted');
    expect(mockSendRawTransaction).not.toHaveBeenCalled();
  });

});
