jest.mock('react-native', () => ({
  AppState: {addEventListener: () => ({remove: jest.fn()})},
  Linking: {openURL: jest.fn()},
  View: 'View',
}));
jest.mock('react-native-paper', () => ({Text: 'Text', TextInput: 'TextInput'}));
jest.mock('../../../components/Button', () => 'Button');
jest.mock('../../../styles/index', () => ({wideBlock: {}}));
jest.mock('../../solanaUsdcQuote', () => ({
  ...jest.requireActual('../../solanaUsdcQuote'),
  getUsdcQuote: jest.fn(),
  reviewUrl: 'https://www.bitpont.com/bridge/solana/usdc/ethereum/usdc/#bridgeTicket',
}));

const React = require('react');
const {act, create} = require('react-test-renderer');
const {Linking} = require('react-native');
const {getUsdcQuote, reviewUrl} = require('../../solanaUsdcQuote');
const SolanaUsdcQuote = require('../../../containers/Coin/ReceiveCoin/SolanaUsdcQuote').default;

test('only one review opens and its failure cannot overwrite an edited amount', async () => {
  getUsdcQuote.mockResolvedValueOnce({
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
    act(() => press('Bridge USDC to Ethereum')());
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


test('only the source goes to Bitpont and the minimum determines coverage', async () => {
  getUsdcQuote.mockClear().mockResolvedValueOnce({
    estimate: '99.5', minimum: '99', fee: '0.4', expiresAt: Date.now() + 20000,
  });
  Linking.openURL.mockClear();
  let view;
  act(() => {view = create(<SolanaUsdcQuote />);});
  const press = label => view.root.findByProps({children: label}).props.onPress;
  const field = label => view.root.findByProps({label}).props.onChangeText;
  const target = value => act(() => field('USDC needed on Ethereum')(value));
  try {
    act(() => press('Bridge USDC to Ethereum')());
    act(() => field('USDC to send on Solana')('100'));
    await act(async () => press('Get Bitpont quote')());
    act(() => press('Check a receive target')());
    target('99.000001');
    expect(JSON.stringify(view.toJSON())).toContain('0.000001');
    const review = () => view.root.findByProps({children: 'Review on bitpont.com'}).props;
    expect(review().disabled).toBe(true);
    await act(async () => review().onPress());
    expect(Linking.openURL).not.toHaveBeenCalled();
    target('99.0000001');
    expect(review().disabled).toBe(true);
    target('99,00');
    expect(review().disabled).toBe(false);
    await act(async () => review().onPress());
    expect(Linking.openURL.mock.calls).toEqual([[reviewUrl]]);
    expect(getUsdcQuote).toHaveBeenCalledTimes(1);
    expect(getUsdcQuote).toHaveBeenCalledWith('100000000', expect.anything(), 'solana', 'USDC');
    act(() => press('Hide bridge estimate')());
    act(() => press('Bridge USDC to Ethereum')());
    expect(JSON.stringify(view.toJSON())).not.toContain('99,00');
  } finally {
    act(() => view.unmount());
  }
});

test('changing networks cancels the previous preview and opens only the new market', async () => {
  const result = {estimate: '99', minimum: '98', fee: '0.4', expiresAt: Date.now() + 20000};
  let resolve;
  getUsdcQuote.mockClear()
    .mockImplementationOnce(() => new Promise(done => {resolve = done;}))
    .mockResolvedValueOnce(result);
  Linking.openURL.mockClear();
  let view;
  act(() => {view = create(<SolanaUsdcQuote />);});
  const press = label => view.root.findByProps({children: label}).props.onPress;
  const enter = value => view.root.findByType('TextInput').props.onChangeText(value);
  let pending;
  try {
    act(() => press('Bridge USDC to Ethereum')());
    act(() => enter('500'));
    act(() => {pending = press('Get Bitpont quote')();});
    act(() => press('Use BNB Smart Chain')());
    expect(getUsdcQuote.mock.calls[0][1].aborted).toBe(true);
    expect(view.root.findByType('TextInput').props.value).toBe('');
    await act(async () => {resolve(result); await pending;});
    expect(view.root.findAllByProps({children: 'Review on bitpont.com'})).toHaveLength(0);
    act(() => enter('100'));
    await act(async () => press('Get Bitpont quote')());
    expect(getUsdcQuote).toHaveBeenLastCalledWith('100000000', expect.anything(), 'bnb', 'USDC');
    await act(async () => press('Review on bitpont.com')());
    expect(Linking.openURL.mock.calls).toEqual([
      ['https://www.bitpont.com/bridge/evm-56/usdc/ethereum/usdc/#bridgeTicket'],
    ]);
    act(() => press('Use Solana')());
    expect(view.root.findAllByProps({children: 'Review on bitpont.com'})).toHaveLength(0);
  } finally {
    act(() => view.unmount());
  }
});

test('USDT receive keeps the source and fee in USDC and checks the target in USDT', async () => {
  getUsdcQuote.mockClear().mockResolvedValueOnce({
    estimate: '99', minimum: '98', fee: '0.4', expiresAt: Date.now() + 20000,
  });
  Linking.openURL.mockClear();
  let view;
  act(() => {view = create(<SolanaUsdcQuote receive="USDT" />);});
  const button = label => view.root.findByProps({children: label}).props;
  const enter = (label, value) => view.root.findByProps({label}).props.onChangeText(value);
  try {
    act(() => button('Receive USDT from Solana USDC').onPress());
    expect(view.root.findAllByProps({children: 'Use BNB Smart Chain'})).toHaveLength(0);
    act(() => enter('USDC to send on Solana', '100'));
    await act(async () => button('Get Bitpont quote').onPress());
    expect(getUsdcQuote).toHaveBeenCalledWith('100000000', expect.anything(), 'solana', 'USDT');
    const text = view.root.findAllByType('Text').map(t => t.children.join('')).join(' ');
    expect(text).toContain('99 USDT (minimum 98 USDT)');
    expect(text).toContain('0.4 USDC for Bitpont');
    act(() => button('Check a receive target').onPress());
    act(() => enter('USDT needed on Ethereum', '98.000001'));
    expect(button('Review on bitpont.com').disabled).toBe(true);
    act(() => enter('USDT needed on Ethereum', '98'));
    await act(async () => button('Review on bitpont.com').onPress());
    expect(getUsdcQuote).toHaveBeenCalledTimes(1);
    expect(Linking.openURL.mock.calls).toEqual([
      ['https://www.bitpont.com/bridge/solana/usdc/ethereum/usdt/#bridgeTicket'],
    ]);
  } finally {
    act(() => view.unmount());
  }
});
