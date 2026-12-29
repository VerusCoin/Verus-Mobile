jest.mock('react-native', () => ({
  AppState: {addEventListener: () => ({remove: jest.fn()})},
  Linking: {openURL: jest.fn()},
  View: 'View',
}));
jest.mock('react-native-paper', () => ({Text: 'Text', TextInput: 'TextInput'}));
jest.mock('../../../components/Button', () => 'Button');
jest.mock('../../../styles/index', () => ({wideBlock: {}}));
jest.mock('../../solanaUsdcQuote', () => ({
  getSolanaUsdcQuote: jest.fn(),
  reviewUrl: 'https://www.bitpont.com/bridge/solana/usdc/ethereum/usdc/#bridgeTicket',
  usdcUnits: input => input && input + '000000',
}));

const React = require('react');
const {act, create} = require('react-test-renderer');
const {Linking} = require('react-native');
const {getSolanaUsdcQuote, reviewUrl} = require('../../solanaUsdcQuote');
const SolanaUsdcQuote = require('../../../containers/Coin/ReceiveCoin/SolanaUsdcQuote').default;

test('only one review opens and its failure cannot overwrite an edited amount', async () => {
  getSolanaUsdcQuote.mockResolvedValueOnce({
    estimate: '99', minimum: '98', fee: '0.4', expiresAt: Date.now() + 20000,
  });
  let cancel;
  Linking.openURL.mockImplementationOnce(
    () => new Promise((_, reject) => {cancel = reject;}),
  );
  let view;
  act(() => {view = create(<SolanaUsdcQuote />);});
  const press = label => view.root.findByProps({children: label}).props.onPress;
  const enter = value => view.root.findByType('TextInput').props.onChangeText(value);
  try {
    act(() => press('Receive USDC from Solana')());
    act(() => enter('100'));
    await act(async () => press('Get Bitpont quote')());
    const review = press('Review on bitpont.com');
    let pending;
    act(() => {
      pending = review();
      review();
    });
    act(() => enter('50'));
    await act(async () => {
      cancel(new Error('Cancelled'));
      await pending;
    });
    expect(Linking.openURL.mock.calls).toEqual([[reviewUrl]]);
    expect(view.root.findAllByProps({children: 'Unable to open the browser.'})).toHaveLength(0);
  } finally {
    act(() => view.unmount());
  }
});
