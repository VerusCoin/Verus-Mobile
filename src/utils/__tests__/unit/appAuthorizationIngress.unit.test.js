import AsyncStorage from '@react-native-async-storage/async-storage';
const {DEEPLINK_STORAGE_INTERNAL_KEY} = require('../../../../env');
const {SecureStorage, SECURE_STORE_FLAG_KEY} = require('../../keychain/secureStore');
const BN = require('bn.js');
const {createAppAuthorizationRequest} = require('verusid-ts-client');
const {
  AppAuthorizationRequestDetails,
  CompactIAddressObject,
  SaplingPaymentAddress,
  GenericRequest,
  I_ADDR_VERSION,
  SpendableKeyDetails,
  toBase58Check,
} = require('verus-typescript-primitives');
const {
  savePendingDeeplinkRequest,
} = require('../../deeplink/pendingDeeplinkStorage');
const {
  validateAppAuthorizationRequestVDXFObject,
} = require('../../deeplink/validator/appAuthorizationRequestValidator');

const address = marker =>
  toBase58Check(Buffer.alloc(20, marker), I_ADDR_VERSION);
const EXPIRY_SECONDS = 3600;
const gift = () =>
  new SpendableKeyDetails({
    data: Buffer.alloc(32, 19),
    seedFormat: SpendableKeyDetails.SEED_FORMAT_BIP39,
    encryptionFormat: SpendableKeyDetails.ENCRYPTION_FORMAT_NONE,
  });
const request = (overrides = {}) => {
  const createdAt = Math.floor(Date.now() / 1000);
  const result = createAppAuthorizationRequest({
    appID: address(1),
    delegate: {identityID: address(2), systemID: address(3)},
    requestID: address(4),
    createdAt: new BN(createdAt),
    expiryTime: new BN(createdAt + EXPIRY_SECONDS),
    gift: gift(),
    encryptResponseToAddress: new SaplingPaymentAddress({
      d: Buffer.alloc(11, 1),
      pkD: Buffer.alloc(32, 2),
    }),
    ...overrides,
  });
  // Structural tests deliberately do not pretend to verify cryptography.
  result.signature.signatureAsVch = Buffer.from('fixture signature');
  return result;
};

beforeEach(async () => {
  await AsyncStorage.clear();
  await AsyncStorage.setItem(SECURE_STORE_FLAG_KEY, '0');
  await SecureStorage.initialize('test-device-credential');
});

it('does not keep an authorization or its nested gift in pending storage', async () => {
  const original = request();
  const requestBufferString = original.toBuffer().toString('hex');
  expect(
    await savePendingDeeplinkRequest({
      requestBufferString,
      uri: original.toWalletDeeplinkUri(),
    }),
  ).toBeNull();
  expect(await AsyncStorage.getItem(DEEPLINK_STORAGE_INTERNAL_KEY)).toBeNull();
});

it('admits a supported nested gift and rejects reordered handshake details', () => {
  const valid = request();
  expect(() =>
    validateAppAuthorizationRequestVDXFObject(valid, 1),
  ).not.toThrow();
  valid.details.reverse();
  expect(() => validateAppAuthorizationRequestVDXFObject(valid, 1)).toThrow(
    'exactly authentication',
  );
});

it.each([
  'permissions flag',
  'permissions property',
  'missing expiry',
  'expired',
])('rejects %s before gift execution', mutation => {
  const invalid = request();
  if (mutation === 'permissions flag')
    invalid.details[1].data.flags =
      AppAuthorizationRequestDetails.FLAG_CONTAINS_PERMISSIONS;
  if (mutation === 'permissions property')
    invalid.details[1].data.permissions = {};
  if (mutation === 'missing expiry')
    invalid.details[0].data.expiryTime = undefined;
  if (mutation === 'expired') invalid.details[0].data.expiryTime = new BN(1);
  expect(() => validateAppAuthorizationRequestVDXFObject(invalid, 1)).toThrow();
});

it.each([2, 3])('admits an authorization with %i details', count => {
  const original = request(count === 2 ? {appEncryption: false} : {});
  expect(original.details).toHaveLength(count);
  expect(
    original.details[1].data.version.eq(
      AppAuthorizationRequestDetails.VERSION_CURRENT,
    ),
  ).toBe(true);
  expect(() =>
    validateAppAuthorizationRequestVDXFObject(original, 1),
  ).not.toThrow();
});

it.each([2, 3])('requires an envelope response recipient for an authorization with %i details', count => {
  const invalid = request(count === 2 ? {appEncryption: false} : {});
  invalid.encryptResponseToAddress = undefined;
  invalid.flags = invalid.flags.xor(GenericRequest.FLAG_HAS_ENCRYPT_RESPONSE_TO_ADDRESS);
  expect(() => validateAppAuthorizationRequestVDXFObject(invalid, 1)).toThrow('encrypted response recipient');
});

it.each([
  'unsupported version',
  'duplicate channel',
  'wrong ID',
  'wrong recipient',
  'unknown flags',
])(
  'rejects a malformed combined request (%s) before gift execution',
  mutation => {
    const invalid = request();
    const encryption = invalid.details[2].data;
    if (mutation === 'unsupported version')
      invalid.details[1].data.version =
        AppAuthorizationRequestDetails.VERSION_CURRENT.addn(1);
    if (mutation === 'duplicate channel')
      invalid.details.push(invalid.details[2]);
    if (mutation === 'wrong ID')
      encryption.requestID = CompactIAddressObject.fromAddress(address(5));
    if (mutation === 'wrong recipient')
      encryption.encryptResponseToAddress = new SaplingPaymentAddress({
        d: Buffer.alloc(11, 2),
        pkD: Buffer.alloc(32, 3),
      });
    if (mutation === 'unknown flags')
      encryption.flags = encryption.flags.or(new BN(16));
    expect(() =>
      validateAppAuthorizationRequestVDXFObject(invalid, 1),
    ).toThrow();
  },
);
