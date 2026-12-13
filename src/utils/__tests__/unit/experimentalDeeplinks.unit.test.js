const {
  AuthenticationRequestDetails,
  AuthenticationRequestOrdinalVDXFObject,
  BigNumber,
  CompactIAddressObject,
  CreateWalletBackupDetails,
  CreateWalletBackupDetailsOrdinalVDXFObject,
  GenericRequest,
  SpendableKeyDetails,
  SpendableKeyDetailsOrdinalVDXFObject,
  VerifiableSignatureData,
  VerusPayInvoiceDetails,
  VerusPayInvoiceDetailsOrdinalVDXFObject,
  toIAddress,
  APP_AUTHORIZATION_REQUEST_VDXF_KEY,
  APP_ENCRYPTION_REQUEST_VDXF_KEY,
  DATA_PACKET_REQUEST_VDXF_KEY,
  IDENTITY_UPDATE_REQUEST_VDXF_KEY,
  USER_DATA_REQUEST_VDXF_KEY,
} = require('verus-typescript-primitives');
const {
  EXPERIMENTAL_DEEPLINK_DISABLED_MESSAGE,
  assertExperimentalGenericRequestAllowed,
  isExperimentalGenericRequestDetailKey,
} = require('../../deeplink/experimentalDeeplinks');

const disabledState = {
  settings: {
    generalWalletSettings: {
      enableExperimentalGenericRequests: false,
    },
  },
};

const enabledState = {
  settings: {
    generalWalletSettings: {
      enableExperimentalGenericRequests: true,
    },
  },
};

const detail = key => ({
  getIAddressKey: () => key,
});

describe('experimental deeplink gating', () => {
  const experimentalDetailKeys = [
    APP_AUTHORIZATION_REQUEST_VDXF_KEY.vdxfid,
    IDENTITY_UPDATE_REQUEST_VDXF_KEY.vdxfid,
    APP_ENCRYPTION_REQUEST_VDXF_KEY.vdxfid,
    USER_DATA_REQUEST_VDXF_KEY.vdxfid,
    DATA_PACKET_REQUEST_VDXF_KEY.vdxfid,
  ];

  it('marks each experimental generic request detail key as experimental', () => {
    for (const detailKey of experimentalDetailKeys) {
      expect(isExperimentalGenericRequestDetailKey(detailKey)).toBe(true);
    }
  });

  it('blocks experimental generic request details when the setting is disabled', () => {
    for (const detailKey of experimentalDetailKeys) {
      expect(() =>
        assertExperimentalGenericRequestAllowed(
          {details: [detail(detailKey)]},
          disabledState,
        ),
      ).toThrow(EXPERIMENTAL_DEEPLINK_DISABLED_MESSAGE);
    }
  });

  it('allows experimental generic request details when the setting is enabled', () => {
    expect(() =>
      assertExperimentalGenericRequestAllowed(
        {details: experimentalDetailKeys.map(detail)},
        enabledState,
      ),
    ).not.toThrow();
  });

  describe('delegated requests', () => {
    const systemID = toIAddress('VRSC', 'VRSC');
    const invoice = () => {
      const data = new VerusPayInvoiceDetails({requestedcurrencyid: systemID});
      data.setFlags({acceptsAnyAmount: true, acceptsAnyDestination: true});
      return new VerusPayInvoiceDetailsOrdinalVDXFObject({data});
    };
    // Detail types that are not themselves experimental.
    const ordinaryDetails = {
      authentication: () =>
        new AuthenticationRequestOrdinalVDXFObject({
          data: new AuthenticationRequestDetails(),
        }),
      'storage-identity login': () =>
        new AuthenticationRequestOrdinalVDXFObject({
          data: new AuthenticationRequestDetails({
            flags: AuthenticationRequestDetails.FLAG_RETURN_STORAGE_IDENTITIES,
            expiryTime: new BigNumber(4102444800),
          }),
        }),
      invoice,
      'spendable key': () =>
        new SpendableKeyDetailsOrdinalVDXFObject({
          data: new SpendableKeyDetails({
            data: Buffer.alloc(32, 7),
            seedFormat: SpendableKeyDetails.SEED_FORMAT_BIP39,
            encryptionFormat: SpendableKeyDetails.ENCRYPTION_FORMAT_NONE,
          }),
        }),
      'wallet backup': () =>
        new CreateWalletBackupDetailsOrdinalVDXFObject({
          data: new CreateWalletBackupDetails(),
        }),
    };
    const signature = () =>
      new VerifiableSignatureData({
        version: VerifiableSignatureData.DEFAULT_VERSION,
        systemID: CompactIAddressObject.fromAddress(systemID),
        identityID: CompactIAddressObject.fromAddress(toIAddress('signer', 'VRSC')),
        signatureAsVch: Buffer.alloc(72, 1),
      });
    const build = (detail, {delegated = false, signed = true} = {}) => {
      const request = new GenericRequest({
        details: [detail()],
        createdAt: new BigNumber(1000),
        ...(signed ? {signature: signature()} : {}),
        ...(delegated
          ? {appOrDelegatorID: CompactIAddressObject.fromAddress(toIAddress('app', 'VRSC'))}
          : {}),
      });
      if (signed) request.setSigned();
      // Classify the request as it arrives from a link or QR code.
      const parsed = new GenericRequest();
      parsed.fromBuffer(request.toBuffer(), 0);
      return parsed;
    };
    const cases = Object.entries(ordinaryDetails);

    it.each(cases)('leaves an ordinary signed %s request unaffected when the setting is disabled', (_, detail) => {
      const request = build(detail);
      expect(request.isSigned()).toBe(true);
      expect(() => assertExperimentalGenericRequestAllowed(request, disabledState)).not.toThrow();
      expect(() => assertExperimentalGenericRequestAllowed(request, enabledState)).not.toThrow();
      expect(() => assertExperimentalGenericRequestAllowed(request, undefined)).not.toThrow();
    });

    it.each(cases.filter(([name]) => ['invoice', 'spendable key', 'wallet backup'].includes(name)))(
      'leaves an ordinary unsigned %s request unaffected when the setting is disabled',
      (_, detail) => {
        const request = build(detail, {signed: false});
        expect(request.isSigned()).toBe(false);
        expect(() => assertExperimentalGenericRequestAllowed(request, disabledState)).not.toThrow();
      },
    );

    // App-scoped requests signed by a wallet-controlled identity share this
    // envelope flag, so ingress leaves them alone. Grant use is gated where the
    // grant is read (appEncryptionAuthorization.js).
    it.each(cases)('does not block an app-scoped %s request at ingress when the setting is disabled', (_, detail) => {
      const request = build(detail, {delegated: true});
      expect(request.hasAppOrDelegatorID()).toBe(true);
      expect(() => assertExperimentalGenericRequestAllowed(request, disabledState)).not.toThrow();
      expect(() => assertExperimentalGenericRequestAllowed(request, undefined)).not.toThrow();
    });

    it.each(cases)('honours a delegated %s request when the setting is enabled', (_, detail) => {
      expect(() =>
        assertExperimentalGenericRequestAllowed(build(detail, {delegated: true}), enabledState),
      ).not.toThrow();
    });
  });
});
