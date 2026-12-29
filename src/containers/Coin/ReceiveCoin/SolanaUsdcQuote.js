import React, {useEffect, useRef, useState} from 'react';
import {AppState, Linking, View} from 'react-native';
import {Text, TextInput} from 'react-native-paper';
import Button from '../../../components/Button';
import Styles from '../../../styles/index';
import {
  bnbReviewUrl,
  getUsdcQuote,
  receiveShortfall,
  reviewUrl,
  usdcUnits,
  usdtReviewUrl,
} from '../../../utils/solanaUsdcQuote';

export default function SolanaUsdcQuote({receive = 'USDC'}) {
  const usdt = receive === 'USDT';
  const [expanded, setExpanded] = useState(false);
  const [network, setNetwork] = useState('solana');
  const bnb = network === 'bnb';
  const [input, setInput] = useState('');
  const [quote, setQuote] = useState(null);
  const [target, setTarget] = useState(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const request = useRef(null);
  const opening = useRef(null);
  const amount = usdcUnits(input);
  const gap = target && quote ? receiveShortfall(target, quote.minimum) : null;
  const belowTarget = !!target && gap !== '0';

  function reset() {
    opening.current = null;
    request.current?.abort();
    request.current = null;
    setLoading(false);
    setQuote(null);
    setMessage('');
  }

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') {
        reset();
        setTarget(null);
      }
    });
    return () => {
      subscription.remove();
      opening.current = null;
      request.current?.abort();
      request.current = null;
    };
  }, []);

  useEffect(() => {
    if (!quote) return;
    const timeout = setTimeout(() => {
      opening.current = null;
      setQuote(null);
      setMessage('Quote expired. Request a new estimate.');
    }, Math.max(0, quote.expiresAt - Date.now()));
    return () => clearTimeout(timeout);
  }, [quote]);

  async function preview() {
    if (!amount || request.current) return;
    reset();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const result = await getUsdcQuote(amount, controller.signal, network, receive);
      if (request.current === controller && !controller.signal.aborted) setQuote(result);
    } catch {
      if (request.current === controller && !controller.signal.aborted) {
        setMessage('Quote unavailable. Try again later.');
      }
    } finally {
      clearTimeout(timeout);
      if (request.current === controller) {
        request.current = null;
        setLoading(false);
        if (controller.signal.aborted) setMessage('Quote timed out. Try again.');
      }
    }
  }

  async function review() {
    if (opening.current || belowTarget) return;
    if (!quote || Date.now() >= quote.expiresAt) {
      setQuote(null);
      setMessage('Quote expired. Request a new estimate.');
      return;
    }
    // A native launch can finish after the user edits or replaces the quote.
    opening.current = quote;
    setMessage('');
    try {
      await Linking.openURL(usdt ? usdtReviewUrl : bnb ? bnbReviewUrl : reviewUrl);
    } catch {
      if (opening.current === quote && Date.now() < quote.expiresAt) {
        setMessage('Unable to open the browser.');
      }
    } finally {
      if (opening.current === quote) opening.current = null;
    }
  }

  return (
    <View style={Styles.wideBlock}>
      <Button onPress={() => {
        reset();
        setTarget(null);
        setExpanded(!expanded);
      }}>
        {expanded ? 'Hide bridge estimate' : usdt ? 'Receive USDT from Solana USDC' : 'Bridge USDC to Ethereum'}
      </Button>
      {expanded && (
        <View>
          {!usdt && (
            <Button onPress={() => {
              reset();
              setInput('');
              setNetwork(bnb ? 'solana' : 'bnb');
            }}>
              {bnb ? 'Use Solana' : 'Use BNB Smart Chain'}
            </Button>
          )}
          <Text>
            {usdt
              ? 'Send USDC from a separate Solana wallet to receive USDT on Ethereum. Keep SOL for gas.'
              : bnb
              ? 'Send Binance-Peg USDC from BNB Smart Chain to Ethereum. Keep BNB for gas.'
              : 'Send USDC from a separate Solana wallet to Ethereum. Keep SOL for gas.'}
            {' '}Requesting an estimate shares the amount and token pair with Bitpont.
            Your address stays here. The deBridge quote includes a 0.40% Bitpont fee.
          </Text>
          <TextInput
            mode="outlined"
            label={bnb ? 'Binance-Peg USDC to send' : 'USDC to send on Solana'}
            keyboardType="decimal-pad"
            value={input}
            onChangeText={value => {
              reset();
              setInput(value);
            }}
          />
          {input !== '' && !amount && <Text>Enter a positive amount with up to 6 decimals.</Text>}
          {target !== null && (
            <View>
              <TextInput
                mode="outlined"
                label={receive + ' needed on Ethereum'}
                keyboardType="decimal-pad"
                value={target}
                onChangeText={setTarget}
              />
              <Text>Only the source amount is sent. This target stays on your device.</Text>
              {!!target && !usdcUnits(target) && (
                <Text>Enter a positive target with up to 6 decimals.</Text>
              )}
              <Button onPress={() => setTarget(null)}>Remove target</Button>
            </View>
          )}
          <Button disabled={!amount || loading} loading={loading} onPress={preview}>
            Get Bitpont quote
          </Button>
          {!!message && <Text accessibilityLiveRegion="polite">{message}</Text>}
          {quote && (
            <View>
              <Text accessibilityLiveRegion="polite">
                Estimated on Ethereum: {quote.estimate} {receive} (minimum {quote.minimum} {receive}).
                {' '}Includes {quote.fee} USDC for Bitpont. Other costs may apply.
              </Text>
              {target === null && (
                <Button onPress={() => setTarget('')}>Check a receive target</Button>
              )}
              {gap !== null && (
                <Text accessibilityLiveRegion="polite">
                  {gap === '0'
                    ? 'The quoted minimum covers your target. Check it again before approval.'
                    : 'The minimum is ' + gap + ' ' + receive + ' short. Increase the source amount and request a new quote.'}
                </Text>
              )}
              {!belowTarget && (
                <Text>
                  Copy the Ethereum address above. In your browser, enter the amount,
                  paste and verify the recipient, then check the new quote before
                  approving with your source wallet.
                </Text>
              )}
              <Button disabled={belowTarget} onPress={review}>Review on bitpont.com</Button>
            </View>
          )}
        </View>
      )}
    </View>
  );
}
