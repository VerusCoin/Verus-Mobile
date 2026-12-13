const mockVerifyIdentityUpdateFunding = jest.fn();
const mockApproval = {systemId: 'root-system', nativeFee: '10000'};
jest.mock('../../identityUpdate/verifiedSubmission', () => ({
  captureIdentityUpdateContext: jest.fn(() => ({sessionScope: {accountHash: 'account-a'}})),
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
const mockPbaasCoin = {
  id: 'PBaaS',
  display_ticker: 'PBaaS',
  currency_id: 'pbaas-system',
  system_id: 'pbaas-system',
  testnet: false,
  vrpc_endpoints: ['pbaas-endpoint'],
  compatible_channels: ['vrpc'],
  tags: ['is_pbaas'],
};
const mockIndependentSystemCoins = [
  {
    id: 'iExBJfZYK7KREDpuhj6PzZBzqMAKaFg7d2',
    display_ticker: 'vARRR',
    currency_id: 'iExBJfZYK7KREDpuhj6PzZBzqMAKaFg7d2',
    system_id: 'iExBJfZYK7KREDpuhj6PzZBzqMAKaFg7d2',
    testnet: false,
    vrpc_endpoints: ['varrr-endpoint'],
    compatible_channels: ['verusid', 'vrpc'],
    tags: ['is_pbaas'],
  },
  {
    id: 'iJ3WZocnjG9ufv7GKUA4LijQno5gTMb7tP',
    display_ticker: 'CHIPS',
    currency_id: 'iJ3WZocnjG9ufv7GKUA4LijQno5gTMb7tP',
    system_id: 'iJ3WZocnjG9ufv7GKUA4LijQno5gTMb7tP',
    testnet: false,
    vrpc_endpoints: ['chips-endpoint'],
    compatible_channels: ['verusid', 'vrpc'],
    tags: ['is_pbaas'],
  },
  {
    id: 'iHog9UCTrn95qpUBFCZ7kKz7qWdMA8MQ6N',
    display_ticker: 'vDEX',
    currency_id: 'iHog9UCTrn95qpUBFCZ7kKz7qWdMA8MQ6N',
    system_id: 'iHog9UCTrn95qpUBFCZ7kKz7qWdMA8MQ6N',
    testnet: false,
    vrpc_endpoints: ['vdex-endpoint'],
    compatible_channels: ['verusid', 'vrpc'],
    tags: ['is_pbaas'],
  },
];
const mockBtcCoin = {
  id: 'BTC',
  display_ticker: 'BTC',
  system_id: '.btc',
  testnet: false,
  compatible_channels: ['electrum', 'general'],
  tags: [],
};
const mockEthCoin = {
  id: 'ETH',
  display_ticker: 'ETH',
  system_id: '.eth',
  testnet: false,
  compatible_channels: ['eth', 'general'],
  tags: [],
};
const mockVethAssetCoin = {
  id: 'iS8TfRPfVpKo5FVfSUzfHBQxo9KuzpnqLU',
  display_ticker: 'tBTC.vETH',
  currency_id: 'iS8TfRPfVpKo5FVfSUzfHBQxo9KuzpnqLU',
  system_id: 'i9nwxtKuVYX4MSbeULLiK2ttVi6rUEhh4X',
  testnet: false,
  compatible_channels: ['verusid', 'vrpc', 'general'],
  tags: ['is_verus', 'is_zcash', 'is_pbaas'],
};
const mockRootClaimAddress = 'RRootClaimAddress';
const mockPbaasClaimAddress = 'RPbaasClaimAddress';
const mockDestinationAddress = 'RDCr3h5wYGoMh2QF7akoZy2GNsjCeSqgpu';
const mockPrivateAddress = 'zs1walletprivateaddress';
const mockClaimedIdentityAddress = 'i5w5MuNik5NtLcYmNzcvaoixooEebB6MGV';
const mockOwnerAccountHash = 'account-a';
const mockOwnerWalletBinding = {
  [mockRootCoin.system_id]: {
    coinId: mockRootCoin.id,
    destinationAddress: mockDestinationAddress,
  },
};
const mockBroadcastOwnerPlan = {
  ownerAccountHash: mockOwnerAccountHash,
  reviewContext: {sessionScope: {accountHash: mockOwnerAccountHash}},
  claimPlan: {
    systems: [
      {
        systemId: mockRootCoin.system_id,
        coinObj: mockRootCoin,
      },
    ],
  },
  destinationBySystem: {
    [mockRootCoin.system_id]: mockDestinationAddress,
  },
  privateAddressBySystem: {},
};
const mockEndpoints = {};
const mockTxInputsByHex = {};

const mockInitEndpoint = jest.fn(systemId => {
  if (mockEndpoints[systemId] == null) {
    mockEndpoints[systemId] = {
      getIdentitiesWithAddress: jest.fn().mockResolvedValue({result: []}),
      fundRawTransaction: jest.fn().mockResolvedValue({
        result: {hex: 'funded-sweep'},
      }),
    };
  }
});
const mockGetEndpoint = jest.fn(systemId => mockEndpoints[systemId]);
const mockFindCoinObj = jest.fn((key, _userName, useSystemId) => {
  if (useSystemId) {
    if (key === mockRootCoin.system_id) return mockRootCoin;
    if (key === mockTestCoin.system_id) return mockTestCoin;
    throw new Error(`${key} has no system-name mapping`);
  }

  if (key === mockRootCoin.id || key === mockRootCoin.system_id) {
    return mockRootCoin;
  }
  if (key === mockPbaasCoin.id || key === mockPbaasCoin.system_id) {
    return mockPbaasCoin;
  }
  if (key === mockTestCoin.id || key === mockTestCoin.system_id) {
    return mockTestCoin;
  }

  return mockIndependentSystemCoins.find(coin => coin.id === key) || null;
});
const mockDeriveKeyPair = jest.fn();
const mockGetAddressUtxos = jest.fn();
const mockGetSignedFundingUtxos = jest.fn((_systemId, inputs) => inputs);
const mockIsSupportedFundingUtxo = jest.fn(() => true);
const mockGetInfo = jest.fn();
const mockGetTransaction = jest.fn();
const mockSendRawTransaction = jest.fn();
const mockGetCurrency = jest.fn();
const mockGetFriendlyNameMap = jest.fn();
const mockGetIdentity = jest.fn();
const mockCreateUpdateIdentityTxWithUtxos = jest.fn();
const mockCreateUpdateIdentityWithCurrencyTransferTx = jest.fn();
const mockGetUpdatableIdentity = jest.fn();
const mockSignUpdateIdentityTx = jest.fn();
const mockCreateUnfundedCurrencyTransferTransaction = jest.fn(
  () => 'unfunded-sweep',
);
const mockCreateUnfundedIdentityUpdate = jest.fn(() => 'unfunded-identity');
const mockCompleteFundedIdentityUpdate = jest.fn(() => 'combined-identity-sweep');
const mockValidateFundedCurrencyTransfer = jest.fn(() => ({valid: true}));
const mockSign = jest.fn();
const mockBuild = jest.fn(() => ({toHex: () => 'signed-sweep'}));
const mockGetFundedTxBuilder = jest.fn(() => ({
  sign: mockSign,
  build: mockBuild,
}));
const mockFromWIF = jest.fn(() => ({publicKey: Buffer.alloc(33)}));
const mockTxOutputsByHex = {};
const mockTransactionFromHex = jest.fn(hex => {
  const tx = {
    expiryHeight: 1200,
    ins: mockTxInputsByHex[hex] || [],
    outs: mockTxOutputsByHex[hex] || [],
    addOutput: jest.fn((script, value) => {
      tx.outs.push({script, value});
    }),
    toHex: jest.fn(() => `${hex}-combined`),
    getId: jest.fn(() => {
      if (hex === 'signed-identity') return 'identity-txid';
      if (hex === 'signed-sweep') return 'sweep-txid';
      return `${hex}-txid`;
    }),
  };

  return tx;
});
const mockUnpackOutput = jest.fn(() => ({}));

jest.mock('../../vrpc/vrpcInterface', () => ({
  __esModule: true,
  default: {
    initEndpoint: mockInitEndpoint,
    getEndpoint: mockGetEndpoint,
  },
}));

jest.mock('../../CoinData/CoinDirectory', () => ({
  CoinDirectory: {
    coins: {
      PBaaS: mockPbaasCoin,
      [mockIndependentSystemCoins[0].id]: mockIndependentSystemCoins[0],
      [mockIndependentSystemCoins[1].id]: mockIndependentSystemCoins[1],
      [mockIndependentSystemCoins[2].id]: mockIndependentSystemCoins[2],
    },
    findCoinObj: mockFindCoinObj,
  },
}));

jest.mock('../../CoinData/CoinsList', () => ({
  coinsList: {
    VRSC: mockRootCoin,
    VRSCTEST: mockTestCoin,
  },
}));

jest.mock('../../keys', () => ({
  deriveKeyPair: mockDeriveKeyPair,
}));

jest.mock('../../api/channels/vrpc/callCreators', () => ({
  getAddressUtxos: mockGetAddressUtxos,
  getInfo: mockGetInfo,
  // No getAddressMempool: claims must not read the mempool (PR 266 F4).
  getTransaction: mockGetTransaction,
  sendRawTransaction: mockSendRawTransaction,
}));

jest.mock('../../api/channels/vrpc/requests/getAddressUtxos', () => ({
  ...jest.requireActual('../../api/channels/vrpc/requests/getAddressUtxos'),
  getFundingPrevouts: jest.fn(async (_systemId, inputs) => inputs),
  getSignedFundingUtxos: (...args) => mockGetSignedFundingUtxos(...args),
  isSupportedFundingUtxo: (...args) => mockIsSupportedFundingUtxo(...args),
}));

jest.mock('../../api/channels/verusid/callCreators', () => ({
  getCurrency: mockGetCurrency,
  getFriendlyNameMap: mockGetFriendlyNameMap,
  getIdentity: mockGetIdentity,
}));

jest.mock('../../api/channels/verusid/requests/getIdentity', () => ({
  getIdentity: (...args) => mockGetIdentity(...args),
}));

jest.mock('../../api/channels/verusid/requests/updateIdentity', () => ({
  extractIdOutputFromTx: jest.requireActual('../../api/channels/verusid/requests/updateIdentity').extractIdOutputFromTx,
  createUpdateIdentityWithCurrencyTransferTx: mockCreateUpdateIdentityWithCurrencyTransferTx,
  createUpdateIdentityTxWithUtxos: mockCreateUpdateIdentityTxWithUtxos,
  getUpdatableIdentity: mockGetUpdatableIdentity,
  signUpdateIdentityTx: mockSignUpdateIdentityTx,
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
    completeFundedIdentityUpdate: mockCompleteFundedIdentityUpdate,
    createUnfundedIdentityUpdate: mockCreateUnfundedIdentityUpdate,
    getFundedTxBuilder: mockGetFundedTxBuilder,
    validateFundedCurrencyTransfer: mockValidateFundedCurrencyTransfer,
  },
}));

jest.mock('@bitgo/utxo-lib/dist/src/smart_transactions', () => ({
  unpackOutput: mockUnpackOutput,
}));

const {
  broadcastSpendableKeyClaim,
  discoverSpendableKeyClaims,
  preflightSpendableKeyClaim,
} = require('../../spendableKey/spendableKey');

const makeUtxo = ({
  txid,
  outputIndex = 0,
  satoshis = 0,
  currencyvalues,
  isspendable = true,
  script = '00',
}) => ({
  txid,
  outputIndex,
  satoshis,
  currencyvalues,
  isspendable,
  script,
});

const inputForUtxo = utxo => ({
  hash: Buffer.from(utxo.txid, 'hex').reverse(),
  index: utxo.outputIndex,
});

const rootFeeUtxo = makeUtxo({
  txid: '11'.repeat(32),
  outputIndex: 0,
  satoshis: 20000,
  currencyvalues: {
    [mockRootCoin.system_id]: '0.0002',
  },
});
const rootExactFeeUtxo = makeUtxo({
  txid: '0f'.repeat(32),
  outputIndex: 5,
  satoshis: 10000,
  currencyvalues: {
    [mockRootCoin.system_id]: '0.0001',
  },
});
const rootSweepUtxo = makeUtxo({
  txid: '22'.repeat(32),
  outputIndex: 1,
  satoshis: 50000,
  currencyvalues: {
    [mockRootCoin.system_id]: '0.0005',
  },
});
const rootTokenUtxo = makeUtxo({
  txid: '33'.repeat(32),
  outputIndex: 2,
  satoshis: 0,
  currencyvalues: {
    'token-system': '1.5',
  },
});
const rootTokenCurrencyId = Object.keys(rootTokenUtxo.currencyvalues)[0];
const rootSecondTokenUtxo = makeUtxo({
  txid: '99'.repeat(32),
  outputIndex: 4,
  satoshis: 0,
  currencyvalues: {
    'second-token-system': '2',
  },
});
const rootSecondTokenCurrencyId = Object.keys(
  rootSecondTokenUtxo.currencyvalues,
)[0];
const rootIdentityUtxo = makeUtxo({
  txid: '55'.repeat(32),
  outputIndex: 3,
  satoshis: 0,
  script: 'ff',
});
const rootIdentityFundsUtxo = makeUtxo({
  txid: 'aa'.repeat(32),
  outputIndex: 0,
  satoshis: 40000,
  currencyvalues: {
    'identity-token-system': '0.25',
    [mockRootCoin.system_id]: '0.0004',
  },
  isspendable: false,
});
const rootIdentityTokenCurrencyId = 'identity-token-system';
const rootIdentityFeeUtxo = makeUtxo({
  txid: 'bb'.repeat(32),
  outputIndex: 1,
  satoshis: 20000,
  currencyvalues: {
    [mockRootCoin.system_id]: '0.0002',
    'identity-fee-token-system': '0.25',
  },
  isspendable: false,
});
const rootIdentityNonNativeFeeUtxo = makeUtxo({
  txid: 'cc'.repeat(32),
  outputIndex: 2,
  satoshis: 30000,
  currencyvalues: {
    [mockRootCoin.system_id]: '0.0003',
  },
  isspendable: false,
});
const pbaasUtxo = makeUtxo({
  txid: '44'.repeat(32),
  outputIndex: 0,
  satoshis: 30000,
});

// Use a real identity definition so replay checks inspect the signed output.
const claimIdentityOutput = (flags = 0, externalRecovery = false) => {
  const {Identity, IdentityScript, nameAndParentAddrToIAddr} = require('verus-typescript-primitives');
  const system = nameAndParentAddrToIAddr('VRSCTEST');
  const subject = nameAndParentAddrToIAddr('gift', system);
  const identity = Identity.fromJson({
    version: 3,
    flags,
    name: 'gift',
    parent: system,
    systemid: system,
    primaryaddresses: [mockDestinationAddress],
    minimumsignatures: 1,
    recoveryauthority: externalRecovery ? system : subject,
    revocationauthority: subject,
    timelock: 0,
  });

  return {value: 0, script: IdentityScript.fromIdentity(identity).toBuffer()};
};

describe('spendable key claim utilities', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Object.keys(mockEndpoints).forEach(key => delete mockEndpoints[key]);
    Object.keys(mockTxInputsByHex).forEach(key => delete mockTxInputsByHex[key]);
    Object.keys(mockTxOutputsByHex).forEach(key => delete mockTxOutputsByHex[key]);

    mockEndpoints[mockRootCoin.system_id] = {
      getIdentitiesWithAddress: jest.fn().mockResolvedValue({result: []}),
      fundRawTransaction: jest.fn().mockResolvedValue({
        result: {hex: 'funded-sweep'},
      }),
    };
    mockEndpoints[mockPbaasCoin.system_id] = {
      getIdentitiesWithAddress: jest.fn().mockResolvedValue({result: []}),
      fundRawTransaction: jest.fn().mockResolvedValue({
        result: {hex: 'funded-pbaas-sweep'},
      }),
    };
    mockDeriveKeyPair.mockImplementation(async (_mnemonic, coinObj) => ({
      addresses: [
        coinObj.system_id === mockPbaasCoin.system_id
          ? mockPbaasClaimAddress
          : mockRootClaimAddress,
      ],
      privKey: `wif-${coinObj.system_id}`,
    }));
    mockGetAddressUtxos.mockResolvedValue({result: []});
    mockGetInfo.mockImplementation(async systemId => ({result: {chainid: systemId, blocks: 1000, longestchain: 1200}}));
    mockGetCurrency.mockImplementation(async (_systemId, currencyId) => ({
      result: {
        fullyqualifiedname: `${currencyId}.currency`,
      },
    }));
    mockGetFriendlyNameMap.mockResolvedValue({});
    mockGetIdentity.mockImplementation(async (_systemId, identityAddress) => ({
      result: {
        status: 'active',
        txid: `${identityAddress}-txid`,
        vout: 0,
        fullyqualifiedname:
          identityAddress === 'rpc-identity-address'
            ? 'Brain782.valuid@'
            : 'gift@',
        identity: {
          identityaddress: identityAddress,
          minimumsignatures: 1,
          name:
            identityAddress === 'rpc-identity-address'
              ? 'Brain782'
              : 'gift',
          parent:
            identityAddress === 'rpc-identity-address'
              ? 'valuid-system'
              : mockRootCoin.system_id,
          primaryaddresses: [mockRootClaimAddress],
        },
      },
    }));
    mockGetUpdatableIdentity.mockResolvedValue({
      tx: 'raw-id-tx',
      identity: {
        recoveryAuthority: {toAddress: () => mockClaimedIdentityAddress},
        revocationAuthority: {toAddress: () => mockClaimedIdentityAddress},
        hasTokenizedIdControl: () => false,
        setPrimaryAddresses: jest.fn(),
        setPrivateAddress: jest.fn(),
        toBuffer: jest.fn(() => Buffer.from('dd', 'hex')),
      },
    });
    mockCreateUpdateIdentityTxWithUtxos.mockImplementation(async args => ({
      hex: 'identity-hex',
      utxos: args.utxos,
      deltas: new Map(),
      fundingApproval: {...mockApproval, systemId: args.systemId},
    }));
    mockCreateUpdateIdentityWithCurrencyTransferTx.mockResolvedValue({
      hex: 'combined-identity-sweep',
      utxos: [
        rootFeeUtxo,
        rootTokenUtxo,
        {
          txid: '77'.repeat(32),
          outputIndex: 0,
          script: 'aa',
          satoshis: 0,
        },
      ],
      deltas: new Map(),
      fundingApproval: mockApproval,
    });
    mockSignUpdateIdentityTx.mockReturnValue('signed-identity');
    mockGetTransaction.mockResolvedValue({error: {code: -5, message: 'not found'}});
    mockSendRawTransaction.mockImplementation(async (_systemId, rawTx) => ({
      result: rawTx === 'signed-identity' ? 'identity-txid' : 'sweep-txid',
    }));
    mockTxInputsByHex['funded-sweep'] = [inputForUtxo(rootSweepUtxo)];
    mockTxInputsByHex['signed-sweep'] = [inputForUtxo(rootSweepUtxo)];
    mockTxInputsByHex['funded-pbaas-sweep'] = [inputForUtxo(pbaasUtxo)];
    mockTxOutputsByHex['signed-identity'] = [claimIdentityOutput()];
    mockTxOutputsByHex['raw-id-tx'] = [
      {script: Buffer.from('aa', 'hex'), value: 0},
    ];
    mockTxOutputsByHex['unfunded-identity'] = [
      {script: Buffer.from('bb', 'hex'), value: 0},
    ];
    mockTxOutputsByHex['unfunded-sweep'] = [
      {script: Buffer.from('cc', 'hex'), value: 0},
    ];
  });

  it.each([true, false])(
    'bounds RPC discovery for duplicate user/storage records (full names: %s)',
    async hasFullNames => {
      const userID = 'user-identity';
      const storageID = 'storage-identity';
      const records = [userID, storageID].map((identityID, index) => ({
        status: 'active',
        txid: String(index + 1).repeat(64),
        vout: 0,
        blockheight: 100,
        fullyqualifiedname: hasFullNames ? `${identityID}@` : undefined,
        identity: {
          identityaddress: identityID,
          minimumsignatures: 1,
          primaryaddresses: [mockRootClaimAddress],
          recoveryauthority: userID,
          revocationauthority: userID,
          systemid: 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq',
        },
      }));
      const outputs = records.map((record, index) => ({
        txid: record.txid,
        outputIndex: record.vout,
        height: record.blockheight,
        script: index === 0 ? 'f1' : 'f2',
        satoshis: 0,
        fullyqualifiedname: record.fullyqualifiedname,
      }));
      mockUnpackOutput.mockImplementation(
        (output, _system, _input, allowIdentity) => {
          if (!allowIdentity) throw new Error('identity output');
          const index = output.script.toString('hex') === 'f1' ? 0 : 1;
          return {
            master: {eval: 14, data: {toJson: () => records[index].identity}},
          };
        },
      );
      mockGetAddressUtxos.mockImplementation(async (_system, addresses) => ({
        result: addresses[0] === mockRootClaimAddress ? outputs : [],
      }));
      mockEndpoints[
        mockRootCoin.system_id
      ].getIdentitiesWithAddress.mockResolvedValue({result: records});
      mockGetIdentity.mockImplementation(async (_system, identityID) => ({
        result: {
          ...records.find(
            record => record.identity.identityaddress === identityID,
          ),
          fullyqualifiedname: `${identityID}@`,
        },
      }));
      mockGetFriendlyNameMap.mockImplementation(
        jest.requireActual(
          '../../api/channels/verusid/requests/getFriendlyNameMap',
        ).getFriendlyNameMap,
      );

      const plan = await discoverSpendableKeyClaims({
        mnemonic: 'synthetic seed',
        requestIsTestnet: false,
        activeCoinsForUser: [],
      });
      expect(plan.systems[0].identities).toHaveLength(2);
      expect(
        plan.systems[0].identities.find(
          identity => identity.identityAddress === storageID,
        ).authorityNames,
      ).toEqual({[userID]: `${userID}@`});
      // Before deduplication this fixture made 14 getidentity reads (18 RPC
      // calls total). Complete records now need none; missing names need two.
      expect(mockGetIdentity).toHaveBeenCalledTimes(hasFullNames ? 0 : 2);
      expect(mockGetAddressUtxos).toHaveBeenCalledTimes(3);
      expect(
        mockEndpoints[mockRootCoin.system_id].getIdentitiesWithAddress,
      ).toHaveBeenCalledTimes(1);
    },
  );

  it('keeps top-level identity overrides separate from RPC metadata during discovery', async () => {
    const identity = {
      identityaddress: mockClaimedIdentityAddress,
      minimumsignatures: 1,
      name: 'gift',
      primaryaddresses: ['previous-owner'],
      flags: 1,
      contentmap: {old: 'content'},
      nestedOnly: 'preserved',
    };
    mockEndpoints[mockRootCoin.system_id].getIdentitiesWithAddress.mockResolvedValue({
      result: [{
        identity,
        primaryaddresses: [mockRootClaimAddress],
        flags: 0,
        contentmap: null,
        status: 'active',
        fullyqualifiedname: 'gift@',
        unrelatedMetadata: 'outside the identity',
      }],
    });
    mockGetIdentity.mockResolvedValue({result: {identity, fullyqualifiedname: 'gift@'}});

    const plan = await discoverSpendableKeyClaims({
      mnemonic: 'seed words', requestIsTestnet: false, activeCoinsForUser: [],
    });

    expect(plan.systems[0].identities).toHaveLength(1);
    expect(plan.systems[0].identities[0].result.identity).toEqual({
      ...identity,
      primaryaddresses: [mockRootClaimAddress],
      flags: 0,
      contentmap: null,
    });
  });

  it('enriches partial address-index identities before checking gift ownership', async () => {
    const partial = {identityaddress: mockClaimedIdentityAddress};
    const identity = {
      ...partial,
      minimumsignatures: 1,
      primaryaddresses: [mockRootClaimAddress],
    };
    mockEndpoints[
      mockRootCoin.system_id
    ].getIdentitiesWithAddress.mockResolvedValue({
      result: [{identity: partial}],
    });
    mockGetIdentity.mockResolvedValue({
      result: {identity, fullyqualifiedname: 'gift.parent@'},
    });

    const plan = await discoverSpendableKeyClaims({
      mnemonic: 'seed words',
      requestIsTestnet: false,
      activeCoinsForUser: [],
    });
    expect(plan.systems[0].identities).toHaveLength(1);
    expect(plan.systems[0].identities[0]).toMatchObject({
      identityAddress: mockClaimedIdentityAddress,
      fullyQualifiedName: 'gift.parent@',
    });
    expect(mockGetIdentity).toHaveBeenCalledTimes(1);
  });

  it.each(['gift.dudecoin.VRSCTEST@', undefined])(
    'uses only the full RPC name %s for a claimed identity', async fullName => {
      const identity = {
        identityaddress: mockClaimedIdentityAddress,
        minimumsignatures: 1,
        name: 'gift',
        parent: mockRootCoin.system_id,
        primaryaddresses: [mockRootClaimAddress],
      };
      mockEndpoints[mockRootCoin.system_id].getIdentitiesWithAddress.mockResolvedValue({
        result: [{identity, friendlyname: 'gift@'}],
      });
      mockGetIdentity.mockResolvedValue({result: {
        identity, friendlyname: 'gift@', fullyqualifiedname: fullName,
      }});

      const plan = await discoverSpendableKeyClaims({
        mnemonic: 'seed words', requestIsTestnet: false, activeCoinsForUser: [],
      });

      expect(plan.systems[0].identities).toHaveLength(1);
      expect(plan.systems[0].identities[0].fullyQualifiedName).toBe(fullName);
      expect(mockGetIdentity).toHaveBeenCalledTimes(1);
    },
  );

  it('discovers balances and primary-address identities on active systems', async () => {
    mockUnpackOutput.mockImplementation(
      (output, _systemId, _isInput, allowNonTransferEvals) => {
        if (output.script.toString('hex') !== 'ff') return {};
        if (!allowNonTransferEvals) throw new Error('identity output');

        return {
          master: {
            eval: 14,
            data: {
              toJson: () => ({
                identityaddress: mockClaimedIdentityAddress,
                minimumsignatures: 1,
                name: 'gift',
                primaryaddresses: [mockRootClaimAddress],
              }),
            },
          },
        };
      },
    );
    mockGetAddressUtxos.mockImplementation(async (systemId, addresses) => {
      if (systemId === mockPbaasCoin.system_id) {
        return {result: [pbaasUtxo]};
      }

      if (addresses[0] === mockClaimedIdentityAddress) {
        return {result: [rootIdentityFundsUtxo]};
      }

      if (addresses[0] === 'rpc-identity-address') {
        return {result: []};
      }

      return {result: [rootFeeUtxo, rootTokenUtxo, rootIdentityUtxo]};
    });
    mockGetIdentity.mockImplementation(async (_systemId, identityAddress) => ({
      result: {
        status: 'active',
        txid: `${identityAddress}-txid`,
        vout: 0,
        fullyqualifiedname:
          identityAddress === 'rpc-identity-address'
            ? 'Brain782.valuid@'
            : 'gift@',
        identity: {
          identityaddress: identityAddress,
          minimumsignatures: 1,
          name:
            identityAddress === 'rpc-identity-address'
              ? 'Brain782'
              : 'gift',
          parent:
            identityAddress === 'rpc-identity-address'
              ? 'valuid-system'
              : mockRootCoin.system_id,
          primaryaddresses:
            identityAddress === 'rpc-identity-address'
              ? ['RStaleClaimAddress']
              : [mockRootClaimAddress],
        },
      },
    }));
    mockEndpoints[mockRootCoin.system_id].getIdentitiesWithAddress.mockResolvedValue({
      result: [
        {
          identityaddress: 'rpc-identity-address',
          minimumsignatures: 1,
          name: 'Brain782',
          primaryaddresses: [mockRootClaimAddress],
          txout: {
            txid: '66'.repeat(32),
            voutnum: 0,
          },
        },
      ],
    });

    const claimPlan = await discoverSpendableKeyClaims({
      mnemonic: 'seed words',
      requestIsTestnet: false,
      activeCoinsForUser: [mockPbaasCoin, mockBtcCoin, mockEthCoin],
    });
    const rootSystem = claimPlan.systems.find(
      system => system.systemId === mockRootCoin.system_id,
    );
    const pbaasSystem = claimPlan.systems.find(
      system => system.systemId === mockPbaasCoin.system_id,
    );

    expect(claimPlan.hasClaims).toBe(true);
    expect(claimPlan.systems).toHaveLength(2);
    expect(rootSystem.currencies.map(currency => currency.currencyId)).toEqual(
      expect.arrayContaining([
        mockRootCoin.system_id,
        'token-system',
        rootIdentityTokenCurrencyId,
      ]),
    );
    expect(
      rootSystem.currencies.find(
        currency => currency.currencyId === mockRootCoin.system_id,
      ),
    ).toEqual(
      expect.objectContaining({
        satoshis: '50000',
        amount: '0.0005',
      }),
    );
    expect(
      rootSystem.currencies.find(
        currency => currency.currencyId === rootIdentityTokenCurrencyId,
      ),
    ).toEqual(
      expect.objectContaining({
        satoshis: '25000000',
        amount: '0.25',
      }),
    );
    expect(rootSystem.identities).toHaveLength(2);
    expect(
      rootSystem.identities.map(identity => identity.identityAddress),
    ).toEqual(
      expect.arrayContaining([
        mockClaimedIdentityAddress,
        'rpc-identity-address',
      ]),
    );
    expect(
      rootSystem.identities.find(
        identity => identity.identityAddress === mockClaimedIdentityAddress,
      ).utxos,
    ).toEqual([rootIdentityFundsUtxo]);
    expect(
      rootSystem.identities.find(
        identity => identity.identityAddress === 'rpc-identity-address',
      ).utxos,
    ).toEqual([]);
    expect(
      rootSystem.identities.find(
        identity => identity.identityAddress === 'rpc-identity-address',
      ).result,
    ).toEqual(
      expect.objectContaining({
        txid: '66'.repeat(32),
        vout: 0,
      }),
    );
    expect(
      rootSystem.identities.find(
        identity => identity.identityAddress === 'rpc-identity-address',
      ).fullyQualifiedName,
    ).toBe('Brain782.valuid@');
    expect(
      rootSystem.identities.find(
        identity => identity.identityAddress === 'rpc-identity-address',
      ).result.identity.primaryaddresses,
    ).toEqual([mockRootClaimAddress]);
    expect(pbaasSystem.currencies[0].currencyId).toBe(mockPbaasCoin.system_id);
    expect(mockGetAddressUtxos).toHaveBeenCalledWith(
      mockRootCoin.system_id,
      [mockRootClaimAddress],
      true,
    );
    expect(
      mockEndpoints[mockRootCoin.system_id].getIdentitiesWithAddress,
    ).toHaveBeenCalledWith({address: mockRootClaimAddress, unspent: true});
    expect(mockGetIdentity).toHaveBeenCalledWith(
      mockRootCoin.system_id,
      'rpc-identity-address',
    );
    expect(mockFindCoinObj).not.toHaveBeenCalledWith('.btc', null, true);
    expect(mockFindCoinObj).not.toHaveBeenCalledWith('.eth', null, true);
  });

  it('finds funds on an inactive but locally supported PBaaS system', async () => {
    mockGetAddressUtxos.mockImplementation(async systemId => ({
      result: systemId === mockPbaasCoin.system_id ? [pbaasUtxo] : [],
    }));

    const claimPlan = await discoverSpendableKeyClaims({
      mnemonic: 'seed words',
      requestIsTestnet: false,
      activeCoinsForUser: [],
      includeKnownSystems: true,
    });

    expect(claimPlan.scanUniverseComplete).toBe(true);
    expect(claimPlan.hasClaims).toBe(true);
    expect(
      claimPlan.systems.find(
        system => system.systemId === mockPbaasCoin.system_id,
      ).observedUtxos,
    ).toEqual([pbaasUtxo]);
  });

  it('starts both asset indexes together and marks a failed identity scan incomplete', async () => {
    let resolveUtxos;
    mockGetAddressUtxos.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveUtxos = resolve;
        }),
    );
    const identityLookup =
      mockEndpoints[mockRootCoin.system_id].getIdentitiesWithAddress;
    identityLookup.mockRejectedValueOnce(
      new Error('Identity index unavailable'),
    );
    const discovery = discoverSpendableKeyClaims({
      mnemonic: 'seed words',
      requestIsTestnet: false,
      activeCoinsForUser: [],
      includeKnownSystems: true,
    });

    // Key derivation resolves first; neither network index waits for the other.
    await Promise.resolve();
    expect(mockGetAddressUtxos).toHaveBeenCalledTimes(1);
    expect(identityLookup).toHaveBeenCalledTimes(1);
    resolveUtxos({result: []});

    const plan = await discovery;
    expect(plan.scanUniverseComplete).toBe(false);
    expect(plan.systems[0]).toMatchObject({
      identityLookupSucceeded: false,
      identityLookupError: 'Identity index unavailable',
    });
  });

  it('marks an empty complete locally supported PBaaS scan as exhaustive', async () => {
    const claimPlan = await discoverSpendableKeyClaims({
      mnemonic: 'seed words',
      requestIsTestnet: false,
      activeCoinsForUser: [],
      includeKnownSystems: true,
    });

    expect(claimPlan.systems.map(system => system.systemId)).toEqual([
      mockRootCoin.system_id,
      mockPbaasCoin.system_id,
      ...mockIndependentSystemCoins.map(coin => coin.system_id),
    ]);
    expect(claimPlan.hasClaims).toBe(false);
    expect(claimPlan.scanUniverseComplete).toBe(true);
    for (const coin of mockIndependentSystemCoins) {
      expect(mockFindCoinObj).toHaveBeenCalledWith(coin.id);
      expect(mockFindCoinObj).not.toHaveBeenCalledWith(
        coin.system_id,
        null,
        true,
      );
    }
  });

  it('does not show native funds that will be consumed by identity fees', async () => {
    mockUnpackOutput.mockImplementation(
      (output, _systemId, _isInput, allowNonTransferEvals) => {
        if (output.script.toString('hex') !== 'ff') return {};
        if (!allowNonTransferEvals) throw new Error('identity output');

        return {
          master: {
            eval: 14,
            data: {
              toJson: () => ({
                identityaddress: mockClaimedIdentityAddress,
                minimumsignatures: 1,
                name: 'gift',
                primaryaddresses: [mockRootClaimAddress],
              }),
            },
          },
        };
      },
    );
    mockGetAddressUtxos.mockImplementation(async (systemId, addresses) => {
      if (systemId === mockPbaasCoin.system_id) {
        return {result: []};
      }

      if (addresses[0] === mockClaimedIdentityAddress) {
        return {result: []};
      }

      return {result: [rootExactFeeUtxo, rootIdentityUtxo]};
    });

    const claimPlan = await discoverSpendableKeyClaims({
      mnemonic: 'seed words',
      requestIsTestnet: false,
      activeCoinsForUser: [],
    });
    const rootSystem = claimPlan.systems.find(
      system => system.systemId === mockRootCoin.system_id,
    );

    expect(claimPlan.hasClaims).toBe(true);
    expect(rootSystem.identities).toHaveLength(1);
    expect(rootSystem.currencies).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({currencyId: mockRootCoin.system_id}),
      ]),
    );
  });

  it('reuses cached discovered systems and scans only newly active systems', async () => {
    const cachedRootSystem = {
      systemId: mockRootCoin.system_id,
      coinObj: mockRootCoin,
      claimAddress: mockRootClaimAddress,
      claimWif: 'cached-root-wif',
      utxos: [rootFeeUtxo],
      currencies: [
        {
          currencyId: mockRootCoin.system_id,
          satoshis: '20000',
          amount: '0.0002',
          display: {
            currencyId: mockRootCoin.system_id,
            name: 'VRSC',
            definition: null,
          },
        },
      ],
      identities: [],
    };

    mockGetAddressUtxos.mockImplementation(async systemId => ({
      result: systemId === mockPbaasCoin.system_id ? [pbaasUtxo] : [],
    }));

    const claimPlan = await discoverSpendableKeyClaims({
      mnemonic: 'seed words',
      requestIsTestnet: false,
      activeCoinsForUser: [mockPbaasCoin],
      cachedSystems: [cachedRootSystem],
    });

    expect(claimPlan.systems).toHaveLength(2);
    expect(
      claimPlan.systems.find(
        system => system.systemId === mockRootCoin.system_id,
      ),
    ).toEqual(cachedRootSystem);
    expect(
      claimPlan.systems.find(
        system => system.systemId === mockPbaasCoin.system_id,
      ).currencies[0].currencyId,
    ).toBe(mockPbaasCoin.system_id);
    expect(mockDeriveKeyPair).toHaveBeenCalledTimes(1);
    expect(mockDeriveKeyPair.mock.calls[0][1]).toBe(mockPbaasCoin);
    expect(mockGetAddressUtxos).toHaveBeenCalledWith(
      mockPbaasCoin.system_id,
      [mockPbaasClaimAddress],
      true,
    );
    expect(mockGetAddressUtxos).not.toHaveBeenCalledWith(
      mockRootCoin.system_id,
      [mockRootClaimAddress],
      true,
    );
  });

  it('does not scan bridged vETH systems as spendable-key systems', async () => {
    const claimPlan = await discoverSpendableKeyClaims({
      mnemonic: 'seed words',
      requestIsTestnet: false,
      activeCoinsForUser: [mockVethAssetCoin],
    });

    expect(claimPlan.systems).toHaveLength(1);
    expect(claimPlan.systems[0].systemId).toBe(mockRootCoin.system_id);
    expect(mockFindCoinObj).not.toHaveBeenCalledWith(
      mockVethAssetCoin.system_id,
      null,
      true,
    );
  });

  it('marks a token-controlled gift identity as unsupported during discovery', async () => {
    const identity = {
      identityaddress: mockClaimedIdentityAddress,
      minimumsignatures: 1,
      primaryaddresses: [mockRootClaimAddress],
      flags: 4,
    };
    mockEndpoints[mockRootCoin.system_id].getIdentitiesWithAddress.mockResolvedValue({
      result: [{identity}],
    });
    mockGetIdentity.mockResolvedValue({result: {identity}});

    const plan = await discoverSpendableKeyClaims({
      mnemonic: 'seed words', requestIsTestnet: false, activeCoinsForUser: [],
    });

    expect(plan.systems[0].identities[0].unsupportedReason).toMatch(/control token/);
  });

  it('rejects unsupported multisig identities during preflight', async () => {
    await expect(
      preflightSpendableKeyClaim({
        claimPlan: {
          requestIsTestnet: false,
          systems: [
            {
              systemId: mockRootCoin.system_id,
              coinObj: mockRootCoin,
              utxos: [rootFeeUtxo],
              identities: [
                {
                  unsupportedReason: 'Identity requires multiple signatures.',
                },
              ],
            },
          ],
        },
        destinationBySystem: {
          [mockRootCoin.system_id]: mockDestinationAddress,
        },
      }),
    ).rejects.toThrow('multiple signatures');
  });

  it('requires native fee funds to sweep non-native assets', async () => {
    await expect(
      preflightSpendableKeyClaim({
        claimPlan: {
          requestIsTestnet: false,
          systems: [
            {
              systemId: mockRootCoin.system_id,
              coinObj: mockRootCoin,
              utxos: [rootTokenUtxo],
              identities: [],
            },
          ],
        },
        destinationBySystem: {
          [mockRootCoin.system_id]: mockDestinationAddress,
        },
      }),
    ).rejects.toThrow('no native funds');
  });

  it('pays every verified reserve balance even when the index omits a currency', async () => {
    mockGetSignedFundingUtxos.mockReturnValueOnce([
      rootFeeUtxo, rootTokenUtxo, rootSecondTokenUtxo,
    ]);

    mockTxInputsByHex['funded-sweep'] = [
      inputForUtxo(rootFeeUtxo),
      inputForUtxo(rootTokenUtxo),
      inputForUtxo(rootSecondTokenUtxo),
    ];

    await preflightSpendableKeyClaim({
      claimPlan: {
        requestIsTestnet: false,
        systems: [
          {
            systemId: mockRootCoin.system_id,
            coinObj: mockRootCoin,
            claimWif: 'claim-wif',
            claimAddress: mockRootClaimAddress,
            utxos: [rootFeeUtxo, rootTokenUtxo, {...rootSecondTokenUtxo, currencyvalues: {}}],
            identities: [],
          },
        ],
      },
      destinationBySystem: {
        [mockRootCoin.system_id]: mockDestinationAddress,
      },
    });

    expect(mockGetSignedFundingUtxos).toHaveBeenCalledWith(
      mockRootCoin.system_id,
      expect.any(Array),
      mockRootClaimAddress,
    );
    expect(mockEndpoints[mockRootCoin.system_id].fundRawTransaction).toHaveBeenCalledWith(
      'unfunded-sweep',
      expect.arrayContaining([
        {txid: rootFeeUtxo.txid, voutnum: rootFeeUtxo.outputIndex},
        {txid: rootTokenUtxo.txid, voutnum: rootTokenUtxo.outputIndex},
        {txid: rootSecondTokenUtxo.txid, voutnum: rootSecondTokenUtxo.outputIndex},
      ]),
      mockDestinationAddress,
      0.0002,
    );
    expect(mockCreateUnfundedCurrencyTransferTransaction).toHaveBeenCalledWith(
      mockRootCoin.system_id,
      [
        expect.objectContaining({
          currencies: expect.objectContaining({
            [rootTokenCurrencyId]: '150000000',
            [rootSecondTokenCurrencyId]: '200000000',
          }),
        }),
      ],
      1300,
    );
  });

  describe('outputs the claim key cannot spend by itself', () => {
    // The address index lists it under the claim address, but its script also
    // names another controller.
    const sharedUtxo = makeUtxo({
      txid: '5a'.repeat(32),
      outputIndex: 3,
      satoshis: 5000,
      currencyvalues: {[mockRootCoin.system_id]: '0.00005'},
    });
    const claim = utxos => preflightSpendableKeyClaim({
      claimPlan: {
        requestIsTestnet: false,
        systems: [
          {
            systemId: mockRootCoin.system_id,
            coinObj: mockRootCoin,
            claimWif: 'claim-wif',
            claimAddress: mockRootClaimAddress,
            utxos,
            identities: [],
          },
        ],
      },
      destinationBySystem: {
        [mockRootCoin.system_id]: mockDestinationAddress,
      },
    });

    beforeEach(() => {
      mockIsSupportedFundingUtxo.mockImplementation(
        (_systemId, utxo) => utxo !== sharedUtxo,
      );
    });

    afterEach(() => {
      mockIsSupportedFundingUtxo.mockImplementation(() => true);
    });

    it('stay on the key while everything else is claimed', async () => {
      mockTxInputsByHex['funded-sweep'] = [
        inputForUtxo(rootFeeUtxo),
        inputForUtxo(rootTokenUtxo),
      ];

      const plan = await claim([sharedUtxo, rootFeeUtxo, rootTokenUtxo]);

      expect(mockIsSupportedFundingUtxo).toHaveBeenCalledWith(
        mockRootCoin.system_id,
        sharedUtxo,
        mockRootClaimAddress,
      );
      // It is neither bound for signing nor offered to the node as an input.
      expect(mockGetSignedFundingUtxos).toHaveBeenCalledWith(
        mockRootCoin.system_id,
        [rootFeeUtxo, rootTokenUtxo],
        mockRootClaimAddress,
      );
      expect(mockEndpoints[mockRootCoin.system_id].fundRawTransaction).toHaveBeenCalledWith(
        'unfunded-sweep',
        [
          {txid: rootFeeUtxo.txid, voutnum: rootFeeUtxo.outputIndex},
          {txid: rootTokenUtxo.txid, voutnum: rootTokenUtxo.outputIndex},
        ],
        mockDestinationAddress,
        0.0002,
      );
      expect(plan.transactions).toHaveLength(1);
      expect(plan.transactions[0].inputs).toEqual([rootFeeUtxo, rootTokenUtxo]);
      // The review is told what the claim leaves behind.
      expect(plan.unclaimable).toEqual([
        {
          systemId: mockRootCoin.system_id,
          currencyId: mockRootCoin.system_id,
          satoshis: '5000',
          amount: '0.00005',
        },
      ]);
    });

    it('are named as the reason when nothing else is on the key', async () => {
      await expect(claim([sharedUtxo])).rejects.toThrow(
        'cannot claim with the key alone',
      );
      expect(mockEndpoints[mockRootCoin.system_id].fundRawTransaction).not.toHaveBeenCalled();
    });
  });

  it('reports nothing left behind when the claim key controls every output', async () => {
    mockTxInputsByHex['funded-sweep'] = [inputForUtxo(rootFeeUtxo)];

    const plan = await preflightSpendableKeyClaim({
      claimPlan: {
        requestIsTestnet: false,
        systems: [
          {
            systemId: mockRootCoin.system_id,
            coinObj: mockRootCoin,
            claimWif: 'claim-wif',
            claimAddress: mockRootClaimAddress,
            utxos: [rootFeeUtxo],
            identities: [],
          },
        ],
      },
      destinationBySystem: {
        [mockRootCoin.system_id]: mockDestinationAddress,
      },
    });

    expect(plan.unclaimable).toEqual([]);
  });

  it.each([
    [{[mockRootCoin.system_id]: '10001'}, 'Fee exceeds maximum spendable key claim fee.'],
    [{[mockRootCoin.system_id]: '10000', [rootTokenCurrencyId]: '1'}, 'Unexpected non-native funding fee'],
  ])('rejects an excessive native fee or any reserve fee in a standalone sweep', async (fees, message) => {
    mockValidateFundedCurrencyTransfer.mockReturnValueOnce({
      valid: true,
      fees,
    });

    await expect(
      preflightSpendableKeyClaim({
        claimPlan: {
          requestIsTestnet: false,
          systems: [
            {
              systemId: mockRootCoin.system_id,
              coinObj: mockRootCoin,
              claimWif: 'claim-wif',
              utxos: [rootFeeUtxo, rootSweepUtxo],
              identities: [],
            },
          ],
        },
        destinationBySystem: {
          [mockRootCoin.system_id]: mockDestinationAddress,
        },
      }),
    ).rejects.toThrow(message);
  });

  it('requires the higher native fee for non-native asset sweeps', async () => {
    const smallNativeUtxo = makeUtxo({
      txid: '88'.repeat(32),
      outputIndex: 0,
      satoshis: 10000,
      currencyvalues: {
        [mockRootCoin.system_id]: '0.0001',
      },
    });

    await expect(
      preflightSpendableKeyClaim({
        claimPlan: {
          requestIsTestnet: false,
          systems: [
            {
              systemId: mockRootCoin.system_id,
              coinObj: mockRootCoin,
              claimWif: 'claim-wif',
              utxos: [smallNativeUtxo, rootTokenUtxo],
              identities: [],
            },
          ],
        },
        destinationBySystem: {
          [mockRootCoin.system_id]: mockDestinationAddress,
        },
      }),
    ).rejects.toThrow('does not contain enough native funds');
  });

  it('rejects empty spendable keys during preflight', async () => {
    await expect(
      preflightSpendableKeyClaim({
        claimPlan: {
          requestIsTestnet: false,
          systems: [
            {
              systemId: mockRootCoin.system_id,
              coinObj: mockRootCoin,
              utxos: [],
              identities: [],
            },
          ],
        },
        destinationBySystem: {
          [mockRootCoin.system_id]: mockDestinationAddress,
        },
      }),
    ).rejects.toThrow('No claimable transparent funds or VerusIDs');
  });

  it('keeps independent fee inputs and the final asset sweep usable regardless of RPC order', async () => {
    const {nameAndParentAddrToIAddr} = require('verus-typescript-primitives');
    const secondIdentityAddress = nameAndParentAddrToIAddr('second-claim', mockClaimedIdentityAddress);
    const originalInputs = [rootSweepUtxo, rootTokenUtxo, rootExactFeeUtxo];
    const plan = await preflightSpendableKeyClaim({
      claimPlan: {
        requestIsTestnet: false,
        systems: [{
          systemId: mockRootCoin.system_id,
          coinObj: mockRootCoin,
          claimWif: 'claim-wif',
          utxos: originalInputs,
          identities: [
            {identityAddress: mockClaimedIdentityAddress, result: {blockheight: 20}},
            {identityAddress: secondIdentityAddress, result: {blockheight: 21}},
          ],
        }],
      },
      destinationBySystem: {[mockRootCoin.system_id]: mockDestinationAddress},
    });

    expect(plan.transactions).toHaveLength(2);
    expect(mockCreateUpdateIdentityTxWithUtxos).toHaveBeenCalledWith(
      expect.objectContaining({utxos: [rootExactFeeUtxo]}),
    );
    expect(mockCreateUpdateIdentityWithCurrencyTransferTx).toHaveBeenCalledWith(
      expect.objectContaining({utxos: [rootSweepUtxo, rootTokenUtxo]}),
    );
    expect(originalInputs).toEqual([rootSweepUtxo, rootTokenUtxo, rootExactFeeUtxo]);
    expect(mockEndpoints[mockRootCoin.system_id].fundRawTransaction).not.toHaveBeenCalled();
    expect(mockSendRawTransaction).not.toHaveBeenCalled();
  });

  it('sets the wallet private address on every claimed identity when requested', async () => {
    const secondExactFeeUtxo = makeUtxo({
      txid: '10'.repeat(32),
      outputIndex: 6,
      satoshis: 10000,
      currencyvalues: {
        [mockRootCoin.system_id]: '0.0001',
      },
    });

    const plan = await preflightSpendableKeyClaim({
      claimPlan: {
        requestIsTestnet: false,
        systems: [
          {
            systemId: mockRootCoin.system_id,
            coinObj: mockRootCoin,
            claimWif: 'claim-wif',
            utxos: [rootExactFeeUtxo, secondExactFeeUtxo],
            identities: [
              {
                identityAddress: mockClaimedIdentityAddress,
                fullyQualifiedName: 'gift@',
                result: {
                  blockheight: 20,
                },
              },
              {
                identityAddress: 'iSecondClaimedIdentityAddress',
                fullyQualifiedName: 'second@',
                result: {
                  blockheight: 21,
                },
              },
            ],
          },
        ],
      },
      destinationBySystem: {
        [mockRootCoin.system_id]: mockDestinationAddress,
      },
      privateAddressBySystem: {
        [mockRootCoin.system_id]: mockPrivateAddress,
      },
    });

    expect(plan.transactions).toHaveLength(2);
    expect(mockCreateUpdateIdentityTxWithUtxos).toHaveBeenCalledTimes(2);
    const updateIdentity =
      mockCreateUpdateIdentityTxWithUtxos.mock.calls[0][0].identity;

    expect(updateIdentity.setPrimaryAddresses).toHaveBeenCalledTimes(2);
    expect(updateIdentity.setPrimaryAddresses).toHaveBeenCalledWith([
      mockDestinationAddress,
    ]);
    expect(updateIdentity.setPrivateAddress).toHaveBeenCalledTimes(2);
    expect(updateIdentity.setPrivateAddress).toHaveBeenCalledWith(
      mockPrivateAddress,
    );
  });

  it('sets private addresses only on systems with a provided wallet private address', async () => {
    const rootUpdateIdentity = {
      setPrimaryAddresses: jest.fn(),
      setPrivateAddress: jest.fn(),
      toBuffer: jest.fn(() => Buffer.from('dd', 'hex')),
    };
    const pbaasUpdateIdentity = {
      setPrimaryAddresses: jest.fn(),
      setPrivateAddress: jest.fn(),
      toBuffer: jest.fn(() => Buffer.from('ee', 'hex')),
    };
    const pbaasExactFeeUtxo = makeUtxo({
      txid: '12'.repeat(32),
      outputIndex: 0,
      satoshis: 10000,
      currencyvalues: {
        [mockPbaasCoin.system_id]: '0.0001',
      },
    });

    mockGetUpdatableIdentity.mockImplementation(async systemId => ({
      tx: `raw-id-tx-${systemId}`,
      identity:
        systemId === mockPbaasCoin.system_id
          ? pbaasUpdateIdentity
          : rootUpdateIdentity,
    }));

    const plan = await preflightSpendableKeyClaim({
      claimPlan: {
        requestIsTestnet: false,
        systems: [
          {
            systemId: mockRootCoin.system_id,
            coinObj: mockRootCoin,
            claimWif: 'root-claim-wif',
            utxos: [rootExactFeeUtxo],
            identities: [
              {
                identityAddress: mockClaimedIdentityAddress,
                fullyQualifiedName: 'gift@',
                result: {
                  blockheight: 20,
                },
              },
            ],
          },
          {
            systemId: mockPbaasCoin.system_id,
            coinObj: mockPbaasCoin,
            claimWif: 'pbaas-claim-wif',
            utxos: [pbaasExactFeeUtxo],
            identities: [
              {
                identityAddress: 'iPbaasClaimedIdentityAddress',
                fullyQualifiedName: 'pbaasgift@',
                result: {
                  blockheight: 22,
                },
              },
            ],
          },
        ],
      },
      destinationBySystem: {
        [mockRootCoin.system_id]: mockDestinationAddress,
        [mockPbaasCoin.system_id]: mockDestinationAddress,
      },
      privateAddressBySystem: {
        [mockRootCoin.system_id]: mockPrivateAddress,
      },
    });

    const updateCalls = mockCreateUpdateIdentityTxWithUtxos.mock.calls.map(
      ([args]) => args,
    );

    expect(plan.transactions).toHaveLength(2);
    expect(updateCalls).toHaveLength(2);
    expect(rootUpdateIdentity.setPrimaryAddresses).toHaveBeenCalledWith([
      mockDestinationAddress,
    ]);
    expect(rootUpdateIdentity.setPrivateAddress).toHaveBeenCalledWith(
      mockPrivateAddress,
    );
    expect(pbaasUpdateIdentity.setPrimaryAddresses).toHaveBeenCalledWith([
      mockDestinationAddress,
    ]);
    expect(pbaasUpdateIdentity.setPrivateAddress).not.toHaveBeenCalled();
    expect(updateCalls.find(args => args.systemId === mockRootCoin.system_id))
      .toEqual(expect.objectContaining({identity: rootUpdateIdentity}));
    expect(updateCalls.find(args => args.systemId === mockPbaasCoin.system_id))
      .toEqual(expect.objectContaining({identity: pbaasUpdateIdentity}));
  });

  it('leaves identity private addresses unchanged when no private address is requested', async () => {
    await preflightSpendableKeyClaim({
      claimPlan: {
        requestIsTestnet: false,
        systems: [
          {
            systemId: mockRootCoin.system_id,
            coinObj: mockRootCoin,
            claimWif: 'claim-wif',
            utxos: [rootExactFeeUtxo],
            identities: [
              {
                identityAddress: mockClaimedIdentityAddress,
                fullyQualifiedName: 'gift@',
                result: {
                  blockheight: 20,
                },
              },
            ],
          },
        ],
      },
      destinationBySystem: {
        [mockRootCoin.system_id]: mockDestinationAddress,
      },
    });

    const updateIdentity =
      mockCreateUpdateIdentityTxWithUtxos.mock.calls[0][0].identity;

    expect(updateIdentity.setPrimaryAddresses).toHaveBeenCalledWith([
      mockDestinationAddress,
    ]);
    expect(updateIdentity.setPrivateAddress).not.toHaveBeenCalled();
  });

  it('removes an existing identity private address when the wallet has no z-address', async () => {
    const existingPrivateAddress = {toAddressString: () => 'zs1giftprivateaddress'};
    const updateIdentity = {
      privateAddresses: [existingPrivateAddress],
      setPrimaryAddresses: jest.fn(),
      setPrivateAddress: jest.fn(),
      toBuffer: jest.fn(() => Buffer.from('dd', 'hex')),
    };

    mockGetUpdatableIdentity.mockResolvedValue({
      tx: 'raw-id-tx',
      identity: updateIdentity,
    });

    await preflightSpendableKeyClaim({
      claimPlan: {
        requestIsTestnet: false,
        systems: [
          {
            systemId: mockRootCoin.system_id,
            coinObj: mockRootCoin,
            claimWif: 'claim-wif',
            utxos: [rootExactFeeUtxo],
            identities: [
              {
                identityAddress: mockClaimedIdentityAddress,
                fullyQualifiedName: 'gift@',
                result: {
                  blockheight: 20,
                },
              },
            ],
          },
        ],
      },
      destinationBySystem: {
        [mockRootCoin.system_id]: mockDestinationAddress,
      },
      privateAddressBySystem: {
        [mockRootCoin.system_id]: null,
      },
    });

    expect(updateIdentity.setPrimaryAddresses).toHaveBeenCalledWith([
      mockDestinationAddress,
    ]);
    expect(updateIdentity.setPrivateAddress).not.toHaveBeenCalled();
    expect(updateIdentity.privateAddresses).toEqual([]);
    expect(
      mockCreateUpdateIdentityTxWithUtxos.mock.calls[0][0].identity,
    ).toBe(updateIdentity);
  });

  it('combines an identity update with native funds and sends funds to the claimed VerusID', async () => {
    const plan = await preflightSpendableKeyClaim({
      claimPlan: {
        requestIsTestnet: false,
        systems: [
          {
            systemId: mockRootCoin.system_id,
            coinObj: mockRootCoin,
            claimWif: 'claim-wif',
            utxos: [rootFeeUtxo, rootSweepUtxo],
            identities: [
              {
                identityAddress: mockClaimedIdentityAddress,
                fullyQualifiedName: 'gift@',
                result: {
                  blockheight: 20,
                },
              },
            ],
          },
        ],
      },
      destinationBySystem: {
        [mockRootCoin.system_id]: mockDestinationAddress,
      },
    });

    expect(plan.transactions).toHaveLength(1);
    expect(plan.transactions[0]).toEqual(
      expect.objectContaining({
        type: 'identity',
        txHex: 'combined-identity-sweep',
        includesSweep: true,
      }),
    );
    expect(mockCreateUpdateIdentityTxWithUtxos).not.toHaveBeenCalled();
    expect(mockCreateUpdateIdentityWithCurrencyTransferTx).toHaveBeenCalledWith(
      expect.objectContaining({
        changeAaddr: mockDestinationAddress,
        expectedIdentityPrimaryAddress: mockDestinationAddress,
        currencyTransferOutputs: [
          expect.objectContaining({
            currencies: expect.objectContaining({
              [mockRootCoin.system_id]: '50000',
            }),
          }),
        ],
        maxFee: 0.0002,
      }),
    );

    const combinedOutput =
      mockCreateUpdateIdentityWithCurrencyTransferTx.mock.calls[0][0]
        .currencyTransferOutputs[0];

    expect(combinedOutput.address.getAddressString()).toBe(
      mockClaimedIdentityAddress,
    );
    expect(combinedOutput.address.isIAddr()).toBe(true);
  });

  it.each(['recovery', 'revocation', 'control token'])(
    'checks %s control before funding the claimed identity',
    async authority => {
      const self = mockClaimedIdentityAddress;
      mockGetUpdatableIdentity.mockResolvedValueOnce({
        tx: 'raw-id-tx',
        identity: {
          setPrimaryAddresses: jest.fn(),
          recoveryAuthority: {toAddress: () => authority === 'recovery' ? 'external' : self},
          revocationAuthority: {toAddress: () => authority === 'revocation' ? 'external' : self},
          flags: authority === 'control token' ? 4 : 0,
        },
      });

      // The token is on the bearer key. The gifted ID has the only native
      // input available to pay the fee, so also check the change destination.
      const preflight = preflightSpendableKeyClaim({
        claimPlan: {
          requestIsTestnet: false,
          systems: [{
            systemId: mockRootCoin.system_id,
            coinObj: mockRootCoin,
            claimWif: 'claim-wif',
            utxos: [rootTokenUtxo],
            identities: [{
              identityAddress: self,
              result: {blockheight: 20},
              utxos: [rootIdentityNonNativeFeeUtxo],
            }],
          }],
        },
        destinationBySystem: {[mockRootCoin.system_id]: mockDestinationAddress},
      });

      if (authority === 'control token') {
        await expect(preflight).rejects.toThrow('control token');
        expect(mockCreateUpdateIdentityWithCurrencyTransferTx).not.toHaveBeenCalled();
        return;
      }

      await preflight;
      const build = mockCreateUpdateIdentityWithCurrencyTransferTx.mock.calls[0][0];
      expect(build.changeAaddr).toBe(mockDestinationAddress);
      expect(build.currencyTransferOutputs).toHaveLength(1);
      expect(build.currencyTransferOutputs[0].address.getAddressString()).toBe(mockDestinationAddress);
    },
  );

  it('sets the wallet private address on combined identity and sweep claims', async () => {
    const plan = await preflightSpendableKeyClaim({
      claimPlan: {
        requestIsTestnet: false,
        systems: [
          {
            systemId: mockRootCoin.system_id,
            coinObj: mockRootCoin,
            claimWif: 'claim-wif',
            utxos: [rootFeeUtxo, rootSweepUtxo],
            identities: [
              {
                identityAddress: mockClaimedIdentityAddress,
                fullyQualifiedName: 'gift@',
                result: {
                  blockheight: 20,
                },
              },
            ],
          },
        ],
      },
      destinationBySystem: {
        [mockRootCoin.system_id]: mockDestinationAddress,
      },
      privateAddressBySystem: {
        [mockRootCoin.system_id]: mockPrivateAddress,
      },
    });

    expect(plan.transactions).toHaveLength(1);
    expect(plan.transactions[0]).toEqual(
      expect.objectContaining({
        type: 'identity',
        includesSweep: true,
      }),
    );

    const updateIdentity =
      mockCreateUpdateIdentityWithCurrencyTransferTx.mock.calls[0][0].identity;

    expect(updateIdentity.setPrimaryAddresses).toHaveBeenCalledWith([
      mockDestinationAddress,
    ]);
    expect(updateIdentity.setPrivateAddress).toHaveBeenCalledWith(
      mockPrivateAddress,
    );
  });

  it('combines the last identity update with the sweep when assets would otherwise be left without native fees', async () => {
    const plan = await preflightSpendableKeyClaim({
      claimPlan: {
        requestIsTestnet: false,
        systems: [
          {
            systemId: mockRootCoin.system_id,
            coinObj: mockRootCoin,
            claimWif: 'claim-wif',
            utxos: [rootTokenUtxo, rootFeeUtxo],
            identities: [
              {
                identityAddress: mockClaimedIdentityAddress,
                fullyQualifiedName: 'gift@',
                result: {
                  txid: '77'.repeat(32),
                  vout: 0,
                  blockheight: 20,
                },
              },
            ],
          },
        ],
      },
      destinationBySystem: {
        [mockRootCoin.system_id]: mockDestinationAddress,
      },
    });

    expect(plan.transactions).toHaveLength(1);
    expect(plan.transactions[0]).toEqual(
      expect.objectContaining({
        type: 'identity',
        txHex: 'combined-identity-sweep',
        includesSweep: true,
      }),
    );
    expect(plan.transactions[0].inputs).toEqual([
      rootFeeUtxo,
      rootTokenUtxo,
      expect.objectContaining({
        txid: '77'.repeat(32),
        outputIndex: 0,
        script: 'aa',
      }),
    ]);
    expect(mockCreateUpdateIdentityTxWithUtxos).not.toHaveBeenCalled();
    expect(mockCreateUpdateIdentityWithCurrencyTransferTx).toHaveBeenCalledWith(
      expect.objectContaining({
        systemId: mockRootCoin.system_id,
        changeAaddr: mockDestinationAddress,
        expectedIdentityPrimaryAddress: mockDestinationAddress,
        rawIdTx: 'raw-id-tx',
        idHeight: 20,
        currencyTransferOutputs: [
          expect.objectContaining({
            currencies: expect.objectContaining({
              [rootTokenCurrencyId]: expect.any(String),
            }),
          }),
        ],
        utxos: [rootTokenUtxo, rootFeeUtxo],
        maxFee: 0.0002,
        isTestnet: false,
      }),
    );
    const combinedOutput =
      mockCreateUpdateIdentityWithCurrencyTransferTx.mock.calls[0][0]
        .currencyTransferOutputs[0];

    expect(combinedOutput.address.getAddressString()).toBe(
      mockClaimedIdentityAddress,
    );
    expect(combinedOutput.address.isIAddr()).toBe(true);
  });

  it('combines identity and asset funds even when there are enough native funds for a separate sweep', async () => {
    const plan = await preflightSpendableKeyClaim({
      claimPlan: {
        requestIsTestnet: false,
        systems: [
          {
            systemId: mockRootCoin.system_id,
            coinObj: mockRootCoin,
            claimWif: 'claim-wif',
            utxos: [rootFeeUtxo, rootSweepUtxo, rootTokenUtxo],
            identities: [
              {
                identityAddress: mockClaimedIdentityAddress,
                fullyQualifiedName: 'gift@',
                result: {
                  txid: '77'.repeat(32),
                  vout: 0,
                  blockheight: 20,
                },
              },
            ],
          },
        ],
      },
      destinationBySystem: {
        [mockRootCoin.system_id]: mockDestinationAddress,
      },
    });

    expect(plan.transactions).toHaveLength(1);
    expect(plan.transactions[0]).toEqual(
      expect.objectContaining({
        type: 'identity',
        txHex: 'combined-identity-sweep',
        includesSweep: true,
      }),
    );
    expect(mockCreateUpdateIdentityTxWithUtxos).not.toHaveBeenCalled();
    expect(mockCreateUpdateIdentityWithCurrencyTransferTx).toHaveBeenCalledWith(
      expect.objectContaining({
        changeAaddr: mockDestinationAddress,
        expectedIdentityPrimaryAddress: mockDestinationAddress,
        currencyTransferOutputs: [
          expect.objectContaining({
            currencies: expect.objectContaining({
              [mockRootCoin.system_id]: '50000',
              [rootTokenCurrencyId]: '150000000',
            }),
          }),
        ],
        maxFee: 0.0002,
      }),
    );

    const combinedOutput =
      mockCreateUpdateIdentityWithCurrencyTransferTx.mock.calls[0][0]
        .currencyTransferOutputs[0];

    expect(combinedOutput.address.getAddressString()).toBe(
      mockClaimedIdentityAddress,
    );
    expect(combinedOutput.address.isIAddr()).toBe(true);
  });

  it('uses ID-held native funds to pay identity update fees when the R-address has none', async () => {
    const plan = await preflightSpendableKeyClaim({
      claimPlan: {
        requestIsTestnet: false,
        systems: [
          {
            systemId: mockRootCoin.system_id,
            coinObj: mockRootCoin,
            claimWif: 'claim-wif',
            utxos: [],
            identities: [
              {
                identityAddress: mockClaimedIdentityAddress,
                fullyQualifiedName: 'gift@',
                utxos: [rootIdentityFeeUtxo],
                result: {
                  txid: '77'.repeat(32),
                  vout: 0,
                  blockheight: 20,
                },
              },
            ],
          },
        ],
      },
      destinationBySystem: {
        [mockRootCoin.system_id]: mockDestinationAddress,
      },
    });

    expect(plan.transactions).toHaveLength(1);
    expect(mockCreateUpdateIdentityWithCurrencyTransferTx).not.toHaveBeenCalled();
    expect(mockCreateUpdateIdentityTxWithUtxos).toHaveBeenCalledWith(
      expect.objectContaining({
        changeAaddr: mockClaimedIdentityAddress,
        utxos: [rootIdentityFeeUtxo],
        maxFee: 0.0001,
      }),
    );
    expect(plan.transactions[0].outputs).toEqual([
      {
        currencyId: mockRootCoin.system_id,
        satoshis: '10000',
        amount: '0.0001',
      },
      {
        currencyId: 'identity-fee-token-system',
        satoshis: '25000000',
        amount: '0.25',
      },
    ]);

    expect(plan.transactions[0]).toEqual(
      expect.objectContaining({
        type: 'identity',
        txHex: 'identity-hex',
      }),
    );
  });

  it('uses ID-held native funds as the fee source for combined identity and asset claims', async () => {
    const plan = await preflightSpendableKeyClaim({
      claimPlan: {
        requestIsTestnet: false,
        systems: [
          {
            systemId: mockRootCoin.system_id,
            coinObj: mockRootCoin,
            claimWif: 'claim-wif',
            utxos: [rootTokenUtxo],
            identities: [
              {
                identityAddress: mockClaimedIdentityAddress,
                fullyQualifiedName: 'gift@',
                utxos: [rootIdentityNonNativeFeeUtxo],
                result: {
                  txid: '77'.repeat(32),
                  vout: 0,
                  blockheight: 20,
                },
              },
            ],
          },
        ],
      },
      destinationBySystem: {
        [mockRootCoin.system_id]: mockDestinationAddress,
      },
    });

    expect(plan.transactions).toHaveLength(1);
    expect(plan.transactions[0]).toEqual(
      expect.objectContaining({
        type: 'identity',
        txHex: 'combined-identity-sweep',
        includesSweep: true,
      }),
    );
    expect(mockCreateUpdateIdentityTxWithUtxos).not.toHaveBeenCalled();
    expect(mockCreateUpdateIdentityWithCurrencyTransferTx).toHaveBeenCalledWith(
      expect.objectContaining({
        changeAaddr: mockClaimedIdentityAddress,
        expectedIdentityPrimaryAddress: mockDestinationAddress,
        currencyTransferOutputs: [
          expect.objectContaining({
            currencies: expect.objectContaining({
              [mockRootCoin.system_id]: '10000',
              [rootTokenCurrencyId]: '150000000',
            }),
          }),
        ],
        utxos: [rootTokenUtxo, rootIdentityNonNativeFeeUtxo],
        maxFee: 0.0002,
      }),
    );
    expect(plan.transactions[0].outputs).toEqual(
      expect.arrayContaining([
        {
          currencyId: rootTokenCurrencyId,
          satoshis: '150000000',
          amount: '1.5',
        },
        {
          currencyId: mockRootCoin.system_id,
          satoshis: '10000',
          amount: '0.0001',
        },
      ]),
    );

    const output =
      mockCreateUpdateIdentityWithCurrencyTransferTx.mock.calls[0][0]
        .currencyTransferOutputs[0];

    expect(output.address.getAddressString()).toBe(mockClaimedIdentityAddress);
    expect(output.address.isIAddr()).toBe(true);
  });

  it('uses ID-held native funds for the identity update when combined sweep fees are not covered', async () => {
    const smallNativeUtxo = makeUtxo({
      txid: 'de'.repeat(32),
      outputIndex: 0,
      satoshis: 5000,
      currencyvalues: {
        [mockRootCoin.system_id]: '0.00005',
      },
    });
    const identityExactFeeUtxo = makeUtxo({
      txid: 'ef'.repeat(32),
      outputIndex: 1,
      satoshis: 10000,
      currencyvalues: {
        [mockRootCoin.system_id]: '0.0001',
      },
      isspendable: false,
    });

    const plan = await preflightSpendableKeyClaim({
      claimPlan: {
        requestIsTestnet: false,
        systems: [
          {
            systemId: mockRootCoin.system_id,
            coinObj: mockRootCoin,
            claimWif: 'claim-wif',
            utxos: [smallNativeUtxo],
            identities: [
              {
                identityAddress: mockClaimedIdentityAddress,
                fullyQualifiedName: 'gift@',
                utxos: [identityExactFeeUtxo],
                result: {
                  txid: '77'.repeat(32),
                  vout: 0,
                  blockheight: 20,
                },
              },
            ],
          },
        ],
      },
      destinationBySystem: {
        [mockRootCoin.system_id]: mockDestinationAddress,
      },
    });

    expect(plan.transactions).toHaveLength(1);
    expect(mockCreateUpdateIdentityWithCurrencyTransferTx).not.toHaveBeenCalled();
    expect(mockCreateUpdateIdentityTxWithUtxos).toHaveBeenCalledWith(
      expect.objectContaining({
        changeAaddr: mockClaimedIdentityAddress,
        utxos: [identityExactFeeUtxo],
        maxFee: 0.0001,
      }),
    );
    expect(plan.transactions[0].outputs).toEqual([]);
  });

  it('uses ID-held native funds for combined native sweeps when they cover the combined fee', async () => {
    const smallNativeUtxo = makeUtxo({
      txid: 'da'.repeat(32),
      outputIndex: 0,
      satoshis: 5000,
      currencyvalues: {
        [mockRootCoin.system_id]: '0.00005',
      },
    });
    const identityCombinedFeeUtxo = makeUtxo({
      txid: 'eb'.repeat(32),
      outputIndex: 1,
      satoshis: 20000,
      currencyvalues: {
        [mockRootCoin.system_id]: '0.0002',
      },
      isspendable: false,
    });

    const plan = await preflightSpendableKeyClaim({
      claimPlan: {
        requestIsTestnet: false,
        systems: [
          {
            systemId: mockRootCoin.system_id,
            coinObj: mockRootCoin,
            claimWif: 'claim-wif',
            utxos: [smallNativeUtxo],
            identities: [
              {
                identityAddress: mockClaimedIdentityAddress,
                fullyQualifiedName: 'gift@',
                utxos: [identityCombinedFeeUtxo],
                result: {
                  txid: '77'.repeat(32),
                  vout: 0,
                  blockheight: 20,
                },
              },
            ],
          },
        ],
      },
      destinationBySystem: {
        [mockRootCoin.system_id]: mockDestinationAddress,
      },
    });

    expect(plan.transactions).toHaveLength(1);
    expect(mockCreateUpdateIdentityTxWithUtxos).not.toHaveBeenCalled();
    expect(mockCreateUpdateIdentityWithCurrencyTransferTx).toHaveBeenCalledWith(
      expect.objectContaining({
        changeAaddr: mockClaimedIdentityAddress,
        expectedIdentityPrimaryAddress: mockDestinationAddress,
        currencyTransferOutputs: [
          expect.objectContaining({
            currencies: expect.objectContaining({
              [mockRootCoin.system_id]: '5000',
            }),
          }),
        ],
        utxos: [smallNativeUtxo, identityCombinedFeeUtxo],
        maxFee: 0.0002,
      }),
    );
    expect(plan.transactions[0].outputs).toEqual([
      {
        currencyId: mockRootCoin.system_id,
        satoshis: '5000',
        amount: '0.00005',
      },
    ]);
  });

  it.each(['reviewContext', 'ownerAccountHash'])('rejects a new claim plan missing %s before signing', async missing => {
    const {captureIdentityUpdateContext} = require('../../identityUpdate/verifiedSubmission');
    const preflightPlan = {...mockBroadcastOwnerPlan, transactions: []};
    delete preflightPlan[missing];
    const persistPendingBroadcast = jest.fn();
    await expect(broadcastSpendableKeyClaim({ownerAccountHash: mockOwnerAccountHash,
      preflightPlan, persistPendingBroadcast})).rejects.toThrow(/review|profile/i);
    expect(captureIdentityUpdateContext).not.toHaveBeenCalled();
    expect(mockSignUpdateIdentityTx).not.toHaveBeenCalled();
    expect(mockFromWIF).not.toHaveBeenCalled();
    expect(persistPendingBroadcast).not.toHaveBeenCalled();
    expect(mockSendRawTransaction).not.toHaveBeenCalled();
  });

  it('broadcasts identity updates and locally signed sweeps', async () => {
    const {inspectIdentityUpdateContext} = require('../../identityUpdate/verifiedSubmission');
    inspectIdentityUpdateContext.mockResolvedValueOnce({
      identitySnapshots: [], lockContext: {chainId: mockRootCoin.system_id, nextBlockHeight: 106},
    });
    const persistPendingBroadcast = jest.fn().mockResolvedValue();
    const result = await broadcastSpendableKeyClaim({
      ownerAccountHash: mockOwnerAccountHash,
      preflightPlan: {
        ...mockBroadcastOwnerPlan,
        transactions: [
          {
            type: 'identity',
            fundingApproval: mockApproval,
            systemId: mockRootCoin.system_id,
            txHex: 'identity-hex',
            inputs: [rootFeeUtxo],
            keys: [['claim-wif']],
          },
          {
            type: 'sweep',
            systemId: mockRootCoin.system_id,
            txHex: 'funded-sweep',
            inputs: [rootSweepUtxo],
            claimWif: 'claim-wif',
          },
        ],
      },
      persistPendingBroadcast,
    });

    expect(mockSignUpdateIdentityTx).toHaveBeenCalledWith(
      mockRootCoin.system_id,
      'identity-hex',
      [rootFeeUtxo],
      [['claim-wif']],
      mockApproval,
      {chainId: mockRootCoin.system_id, nextBlockHeight: 106},
    );
    expect(mockFromWIF).toHaveBeenCalledWith('claim-wif', {});
    expect(mockSendRawTransaction.mock.calls).toEqual([
      [mockRootCoin.system_id, 'signed-identity'],
      [mockRootCoin.system_id, 'signed-sweep'],
    ]);
    expect(persistPendingBroadcast.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        ownerAccountHash: mockOwnerAccountHash,
        ownerWalletBinding: mockOwnerWalletBinding,
        transactions: [
          expect.objectContaining({
            rawTx: 'signed-identity',
            txid: 'identity-txid',
            status: 'prepared',
          }),
          expect.objectContaining({
            rawTx: 'signed-sweep',
            txid: 'sweep-txid',
            status: 'prepared',
          }),
        ],
      }),
    );
    expect(result.results.map(tx => tx.txid)).toEqual([
      'identity-txid',
      'sweep-txid',
    ]);
  });

  it('keeps submitted txids on broadcast errors after partial success', async () => {
    mockSendRawTransaction
      .mockResolvedValueOnce({result: 'identity-txid'})
      .mockResolvedValueOnce({error: {message: 'sweep failed'}});

    let error;

    try {
      await broadcastSpendableKeyClaim({
        ownerAccountHash: mockOwnerAccountHash,
        preflightPlan: {
          ...mockBroadcastOwnerPlan,
          transactions: [
            {
              type: 'identity',
              fundingApproval: mockApproval,
              systemId: mockRootCoin.system_id,
              txHex: 'identity-hex',
              inputs: [rootFeeUtxo],
              keys: [['claim-wif']],
            },
            {
              type: 'sweep',
              systemId: mockRootCoin.system_id,
              txHex: 'funded-sweep',
              inputs: [rootSweepUtxo],
              claimWif: 'claim-wif',
            },
          ],
        },
        persistPendingBroadcast: jest.fn().mockResolvedValue(),
      });
    } catch (e) {
      error = e;
    }

    expect(error.message).toBe('sweep failed');
    expect(error.results.map(tx => tx.txid)).toEqual(['identity-txid']);
    expect(error.pendingBroadcast.transactions[1]).toEqual(
      expect.objectContaining({
        rawTx: 'signed-sweep',
        txid: 'sweep-txid',
        status: 'prepared',
      }),
    );

    // A previous release could have signed a sweep with a reserve fee.
    // Its stored bytes must pass the new checks before a second handoff.
    mockValidateFundedCurrencyTransfer.mockReturnValueOnce({
      valid: true,
      fees: {[rootTokenCurrencyId]: '1'},
    });
    await expect(broadcastSpendableKeyClaim({
      ownerAccountHash: mockOwnerAccountHash,
      pendingBroadcast: error.pendingBroadcast,
      currentOwnerWalletBinding: mockOwnerWalletBinding,
      persistPendingBroadcast: jest.fn().mockResolvedValue(),
    })).rejects.toThrow('Unexpected non-native funding fee');
    expect(mockSendRawTransaction).toHaveBeenCalledTimes(2);

    mockSendRawTransaction.mockResolvedValueOnce({result: 'sweep-txid'});
    const retryResult = await broadcastSpendableKeyClaim({
      ownerAccountHash: mockOwnerAccountHash,
      pendingBroadcast: error.pendingBroadcast,
      currentOwnerWalletBinding: mockOwnerWalletBinding,
      persistPendingBroadcast: jest.fn().mockResolvedValue(),
    });

    expect(mockSendRawTransaction.mock.calls).toEqual([
      [mockRootCoin.system_id, 'signed-identity'],
      [mockRootCoin.system_id, 'signed-sweep'],
      [mockRootCoin.system_id, 'signed-sweep'],
    ]);
    expect(require('../../identityUpdate/verifiedSubmission').captureIdentityUpdateContext).toHaveBeenCalledTimes(2);
    expect(mockSignUpdateIdentityTx).toHaveBeenCalledTimes(1);
    expect(retryResult.results.map(tx => tx.txid)).toEqual([
      'identity-txid',
      'sweep-txid',
    ]);
  });

  it('retries the saved signed transaction after its transport response is lost', async () => {
    mockSendRawTransaction.mockRejectedValueOnce(new Error('network lost'));
    const persistPendingBroadcast = jest.fn().mockResolvedValue();
    let error;

    try {
      await broadcastSpendableKeyClaim({
        ownerAccountHash: mockOwnerAccountHash,
        preflightPlan: {
          ...mockBroadcastOwnerPlan,
          transactions: [
            {
              type: 'identity',
              fundingApproval: mockApproval,
              systemId: mockRootCoin.system_id,
              txHex: 'identity-hex',
              inputs: [rootFeeUtxo],
              keys: [['claim-wif']],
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
        rawTx: 'signed-identity',
        txid: 'identity-txid',
        status: 'prepared',
      }),
    );
    expect(mockGetTransaction).not.toHaveBeenCalled();

    mockSendRawTransaction.mockResolvedValueOnce({result: 'identity-txid'});
    const result = await broadcastSpendableKeyClaim({
      ownerAccountHash: mockOwnerAccountHash,
      pendingBroadcast: error.pendingBroadcast,
      currentOwnerWalletBinding: mockOwnerWalletBinding,
      persistPendingBroadcast,
    });

    expect(mockSendRawTransaction.mock.calls.slice(-2)).toEqual([
      [mockRootCoin.system_id, 'signed-identity'],
      [mockRootCoin.system_id, 'signed-identity'],
    ]);
    expect(result.results[0]).toEqual(
      expect.objectContaining({
        txid: 'identity-txid',
        status: 'submitted',
      }),
    );
  });

  it('keeps an explicitly rejected transaction prepared for retry', async () => {
    mockSendRawTransaction.mockResolvedValueOnce({
      error: {message: 'transaction rejected'},
    });

    let error;
    try {
      await broadcastSpendableKeyClaim({
        ownerAccountHash: mockOwnerAccountHash,
        preflightPlan: {
          ...mockBroadcastOwnerPlan,
          transactions: [
            {
              type: 'identity',
              fundingApproval: mockApproval,
              systemId: mockRootCoin.system_id,
              txHex: 'identity-hex',
              inputs: [rootFeeUtxo],
              keys: [['claim-wif']],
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
        txid: 'identity-txid',
        status: 'prepared',
      }),
    );
    expect(mockGetTransaction).not.toHaveBeenCalled();
  });

  it('times out a stalled broadcast and keeps the signed transaction retryable', async () => {
    mockSendRawTransaction.mockReturnValueOnce(new Promise(() => {}));
    const persistPendingBroadcast = jest.fn().mockResolvedValue();
    let error;

    try {
      await broadcastSpendableKeyClaim({
        ownerAccountHash: mockOwnerAccountHash,
        preflightPlan: {
          ...mockBroadcastOwnerPlan,
          transactions: [
            {
              type: 'identity',
              fundingApproval: mockApproval,
              systemId: mockRootCoin.system_id,
              txHex: 'identity-hex',
              inputs: [rootFeeUtxo],
              keys: [['claim-wif']],
            },
          ],
        },
        persistPendingBroadcast,
        requestTimeoutMs: 5,
      });
    } catch (e) {
      error = e;
    }

    expect(error.message).toContain('Transaction broadcast timed out');
    expect(error.pendingBroadcast.transactions[0]).toEqual(
      expect.objectContaining({
        rawTx: 'signed-identity',
        txid: 'identity-txid',
        status: 'prepared',
      }),
    );
    expect(persistPendingBroadcast).toHaveBeenCalledWith(
      expect.objectContaining({
        transactions: [
          expect.objectContaining({status: 'prepared'}),
        ],
      }),
    );
  });

  it('does not broadcast when the signed intent cannot be persisted', async () => {
    await expect(
      broadcastSpendableKeyClaim({
        ownerAccountHash: mockOwnerAccountHash,
        preflightPlan: {
          ...mockBroadcastOwnerPlan,
          transactions: [
            {
              type: 'identity',
              fundingApproval: mockApproval,
              systemId: mockRootCoin.system_id,
              txHex: 'identity-hex',
              inputs: [rootFeeUtxo],
              keys: [['claim-wif']],
            },
          ],
        },
        persistPendingBroadcast: jest
          .fn()
          .mockRejectedValue(new Error('storage unavailable')),
      }),
    ).rejects.toThrow('storage unavailable');

    expect(mockSendRawTransaction).not.toHaveBeenCalled();
  });

  it('refuses to retry a saved claim from a different profile', async () => {
    const persistPendingBroadcast = jest.fn().mockResolvedValue();

    await expect(
      broadcastSpendableKeyClaim({
        ownerAccountHash: 'account-b',
        pendingBroadcast: {
          id: 'saved-broadcast',
          kind: 'spendable-key-claim',
          ownerAccountHash: mockOwnerAccountHash,
          transactions: [
            {
              type: 'identity',
              fundingApproval: mockApproval,
              systemId: mockRootCoin.system_id,
              rawTx: 'signed-identity',
              txid: 'identity-txid',
              status: 'prepared',
            },
          ],
        },
        persistPendingBroadcast,
      }),
    ).rejects.toMatchObject({
      code: 'PENDING_BROADCAST_ACCOUNT_MISMATCH',
    });

    expect(persistPendingBroadcast).not.toHaveBeenCalled();
    expect(mockSendRawTransaction).not.toHaveBeenCalled();
  });

  it('refuses to retry an ownerless saved claim', async () => {
    const persistPendingBroadcast = jest.fn().mockResolvedValue();

    await expect(
      broadcastSpendableKeyClaim({
        ownerAccountHash: mockOwnerAccountHash,
        pendingBroadcast: {
          id: 'saved-broadcast',
          kind: 'spendable-key-claim',
          transactions: [
            {
              type: 'identity',
              fundingApproval: mockApproval,
              systemId: mockRootCoin.system_id,
              rawTx: 'signed-identity',
              txid: 'identity-txid',
              status: 'prepared',
            },
          ],
        },
        persistPendingBroadcast,
      }),
    ).rejects.toMatchObject({
      code: 'PENDING_BROADCAST_OWNER_MISSING',
    });

    expect(persistPendingBroadcast).not.toHaveBeenCalled();
    expect(mockSendRawTransaction).not.toHaveBeenCalled();
  });

  it('refuses a same-name profile whose wallet destinations differ', async () => {
    const persistPendingBroadcast = jest.fn().mockResolvedValue();

    await expect(
      broadcastSpendableKeyClaim({
        ownerAccountHash: mockOwnerAccountHash,
        pendingBroadcast: {
          id: 'saved-broadcast',
          kind: 'spendable-key-claim',
          ownerAccountHash: mockOwnerAccountHash,
          ownerWalletBinding: mockOwnerWalletBinding,
          transactions: [
            {
              type: 'identity',
              fundingApproval: mockApproval,
              systemId: mockRootCoin.system_id,
              rawTx: 'signed-identity',
              txid: 'identity-txid',
              status: 'prepared',
            },
          ],
        },
        currentOwnerWalletBinding: {
          [mockRootCoin.system_id]: {
            coinId: mockRootCoin.id,
            destinationAddress: 'RDifferentWalletAddress',
          },
        },
        persistPendingBroadcast,
      }),
    ).rejects.toMatchObject({
      code: 'PENDING_BROADCAST_WALLET_MISMATCH',
    });

    expect(persistPendingBroadcast).not.toHaveBeenCalled();
    expect(mockSendRawTransaction).not.toHaveBeenCalled();
  });

  it('does not rebroadcast transactions whose accepted status was durably saved', async () => {
    const persistPendingBroadcast = jest.fn().mockResolvedValue();
    const result = await broadcastSpendableKeyClaim({
      ownerAccountHash: mockOwnerAccountHash,
      pendingBroadcast: {
        id: 'saved-broadcast',
        kind: 'spendable-key-claim',
        ownerAccountHash: mockOwnerAccountHash,
        ownerWalletBinding: mockOwnerWalletBinding,
        transactions: [
          {
            type: 'identity',
            fundingApproval: mockApproval,
            systemId: mockRootCoin.system_id,
            rawTx: 'signed-identity',
            txid: 'identity-txid',
            status: 'submitted',
            attempts: 1,
          },
        ],
      },
      currentOwnerWalletBinding: mockOwnerWalletBinding,
      persistPendingBroadcast,
    });

    expect(mockSendRawTransaction).not.toHaveBeenCalled();
    expect(persistPendingBroadcast).toHaveBeenCalledTimes(1);
    expect(result.results).toEqual([
      expect.objectContaining({
        txid: 'identity-txid',
        status: 'submitted',
      }),
    ]);
  });

  it('refuses a corrupted saved raw transaction before any network call', async () => {
    const persistPendingBroadcast = jest.fn().mockResolvedValue();

    await expect(
      broadcastSpendableKeyClaim({
        ownerAccountHash: mockOwnerAccountHash,
        pendingBroadcast: {
          id: 'saved-broadcast',
          kind: 'spendable-key-claim',
          ownerAccountHash: mockOwnerAccountHash,
          ownerWalletBinding: mockOwnerWalletBinding,
          transactions: [
            {
              type: 'identity',
              fundingApproval: mockApproval,
              systemId: mockRootCoin.system_id,
              rawTx: 'signed-identity',
              txid: 'different-txid',
              status: 'prepared',
            },
          ],
        },
        currentOwnerWalletBinding: mockOwnerWalletBinding,
        persistPendingBroadcast,
      }),
    ).rejects.toThrow('does not match its signed transaction ID');

    expect(persistPendingBroadcast).not.toHaveBeenCalled();
    expect(mockSendRawTransaction).not.toHaveBeenCalled();
  });
  describe('released identity claim recovery', () => {
    const releasedClaim = () => ({
      id: 'released-identity-claim',
      kind: 'spendable-key-claim',
      ownerAccountHash: mockOwnerAccountHash,
      ownerWalletBinding: mockOwnerWalletBinding,
      transactions: [{type: 'identity', systemId: mockRootCoin.system_id,
        rawTx: 'signed-identity', txid: 'identity-txid', status: 'prepared',
        inputs: [{txid: '22'.repeat(32), outputIndex: 0, address: mockRootClaimAddress}]}],
    });
    const resume = (pendingBroadcast, extra = {}) => broadcastSpendableKeyClaim({
      pendingBroadcast, ownerAccountHash: mockOwnerAccountHash,
      currentOwnerWalletBinding: mockOwnerWalletBinding,
      loadPendingBroadcast: jest.fn().mockResolvedValue(pendingBroadcast),
      persistPendingBroadcast: jest.fn().mockResolvedValue(), ...extra,
    });

    beforeEach(() => {
      mockTxInputsByHex['signed-identity'] = [{script: Buffer.from('01', 'hex')}];
      mockGetTransaction.mockResolvedValue({error: {code: -5, message: 'Not found'}});
      mockSendRawTransaction.mockResolvedValue({result: 'identity-txid'});
    });

    it.each([false, true])('rejects a saved token-controlled identity before relay (sweep: %s)', async includesSweep => {
      const saved = releasedClaim();
      saved.transactions[0].includesSweep = includesSweep;
      mockTxOutputsByHex['signed-identity'] = [claimIdentityOutput(4)];

      await expect(resume(saved)).rejects.toThrow('control token');
      expect(mockSendRawTransaction).not.toHaveBeenCalled();
    });

    it.each(['wallet', 'identity'])('rechecks a saved combined sweep paying the %s', async target => {
      const {nameAndParentAddrToIAddr} = require('verus-typescript-primitives');
      const {Transaction, networks} = jest.requireActual('@bitgo/utxo-lib');
      const {createUnfundedCurrencyTransfer} = jest.requireActual(
        '@bitgo/utxo-lib/dist/src/smart_transactions',
      );
      const {toTransferDestination} = require('../../spendableKey/claimHelpers');
      const system = nameAndParentAddrToIAddr('VRSCTEST');
      const subject = nameAndParentAddrToIAddr('gift', system);

      const address = target === 'identity' ? subject : mockDestinationAddress;
      const payment = createUnfundedCurrencyTransfer(system, [{
        currency: system,
        satoshis: '10000',
        address: toTransferDestination(address),
      }], networks.verus);
      mockTxOutputsByHex['signed-identity'] = [
        claimIdentityOutput(0, true),
        ...Transaction.fromHex(payment, networks.verus).outs,
      ];

      const saved = releasedClaim();
      saved.transactions[0].includesSweep = true;

      if (target === 'identity') {
        await expect(resume(saved)).rejects.toThrow(/destination|signing conditions/i);
        expect(mockSendRawTransaction).not.toHaveBeenCalled();
      } else {
        await resume(saved);
        expect(mockSendRawTransaction).toHaveBeenCalledTimes(1);
      }
    });

    it('sends the released stored bytes after proving they are absent, without signing again', async () => {
      const saved = releasedClaim();
      const loadPendingBroadcast = jest.fn().mockResolvedValue(saved);
      const persistPendingBroadcast = jest.fn().mockResolvedValue();
      const result = await resume(JSON.parse(JSON.stringify(saved)), {loadPendingBroadcast, persistPendingBroadcast});
      expect(loadPendingBroadcast).toHaveBeenCalledTimes(1);
      expect(mockGetTransaction).toHaveBeenCalledWith(mockRootCoin.system_id, 'identity-txid', 0);
      expect(mockSendRawTransaction).toHaveBeenCalledTimes(1);
      expect(mockSendRawTransaction).toHaveBeenCalledWith(mockRootCoin.system_id, saved.transactions[0].rawTx);
      expect(persistPendingBroadcast.mock.invocationCallOrder[0]).toBeLessThan(mockSendRawTransaction.mock.invocationCallOrder[0]);
      expect(result.results[0]).toMatchObject({txid: 'identity-txid', status: 'submitted'});
      expect(mockSignUpdateIdentityTx).not.toHaveBeenCalled();
      expect(mockDeriveKeyPair).not.toHaveBeenCalled();
      expect(mockGetFundedTxBuilder).not.toHaveBeenCalled();
      expect(mockVerifyIdentityUpdateFunding).not.toHaveBeenCalled();
    });

    it('recognizes an accepted released claim without broadcasting again', async () => {
      const saved = releasedClaim();
      mockGetTransaction.mockResolvedValue({result: saved.transactions[0].rawTx});
      const result = await resume(saved);
      expect(mockGetTransaction).toHaveBeenCalledWith(mockRootCoin.system_id, 'identity-txid', 0);
      expect(result.results[0].status).toBe('submitted');
      expect(mockSendRawTransaction).not.toHaveBeenCalled();
      expect(mockSignUpdateIdentityTx).not.toHaveBeenCalled();
      expect(mockDeriveKeyPair).not.toHaveBeenCalled();
    });

    it.each(['missing loader', 'missing saved entry', 'different transaction'])('rejects %s before recovering a released claim', async problem => {
      const pending = releasedClaim();
      const saved = {...pending, transactions: [{...pending.transactions[0], rawTx: 'other-signed-bytes'}]};
      const loadPendingBroadcast = problem === 'missing loader' ? undefined
        : jest.fn().mockResolvedValue(problem === 'missing saved entry' ? null : saved);
      const persistPendingBroadcast = jest.fn();
      await expect(resume(pending, {loadPendingBroadcast, persistPendingBroadcast})).rejects.toThrow();
      expect(persistPendingBroadcast).not.toHaveBeenCalled();
      expect(mockGetTransaction).not.toHaveBeenCalled();
      expect(mockSendRawTransaction).not.toHaveBeenCalled();
    });

    it.each(['missing account', 'different account', 'different wallet'])('retains released claim ownership checks for %s', async problem => {
      const pending = releasedClaim();
      const saved = {...pending};
      if (problem === 'missing account') delete saved.ownerAccountHash;
      if (problem === 'different account') saved.ownerAccountHash = 'account-b';
      if (problem === 'different wallet') saved.ownerWalletBinding = {
        [mockRootCoin.system_id]: {coinId: mockRootCoin.id, destinationAddress: 'RDifferentWalletAddress'},
      };
      const persistPendingBroadcast = jest.fn();
      await expect(resume(pending, {persistPendingBroadcast,
        loadPendingBroadcast: jest.fn().mockResolvedValue(saved)})).rejects.toThrow();
      expect(persistPendingBroadcast).not.toHaveBeenCalled();
      expect(mockSendRawTransaction).not.toHaveBeenCalled();
      expect(mockSignUpdateIdentityTx).not.toHaveBeenCalled();
    });

    it('does not downgrade a stored approval omitted by the caller', async () => {
      const pending = releasedClaim();
      const saved = {...pending, transactions: pending.transactions.map(transaction => ({...transaction,
        fundingApproval: {...mockApproval, systemId: 'different-network'}}))};
      await expect(resume(pending, {loadPendingBroadcast: jest.fn().mockResolvedValue(saved)})).rejects.toThrow(/approval|network/i);
      expect(mockSendRawTransaction).not.toHaveBeenCalled();
      expect(mockSignUpdateIdentityTx).not.toHaveBeenCalled();
    });
  });

  it.each(['missing', 'wrong network', 'altered transaction'])('rejects %s funding approval before signing', async problem => {
    const approval = problem === 'missing' ? undefined : problem === 'wrong network'
      ? {...mockApproval, systemId: 'wrong-chain'} : mockApproval;
    if (problem === 'altered transaction') mockVerifyIdentityUpdateFunding.mockImplementationOnce(() => { throw new Error('Changed approved change output'); });
    await expect(broadcastSpendableKeyClaim({
      ownerAccountHash: mockOwnerAccountHash,

      preflightPlan: {
        ...mockBroadcastOwnerPlan,

        transactions: [{type: 'identity', systemId: mockRootCoin.system_id,
          fundingApproval: approval, txHex: 'identity-hex', inputs: [], keys: [['claim-wif']],}],
      },
      persistPendingBroadcast: jest.fn(),
    })).rejects.toThrow();
    expect(mockSignUpdateIdentityTx).not.toHaveBeenCalled();
    expect(mockSendRawTransaction).not.toHaveBeenCalled();
  });

});
