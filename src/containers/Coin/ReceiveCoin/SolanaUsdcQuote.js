import React, {useEffect, useRef, useState} from 'react';
import {AppState, Linking, View} from 'react-native';
import {Text, TextInput} from 'react-native-paper';
import Button from '../../../components/Button';
import Styles from '../../../styles/index';
import {
  getSolanaUsdcQuote,
  reviewUrl,
  usdcUnits,
} from '../../../utils/solanaUsdcQuote';

export default function SolanaUsdcQuote() {
  const [expanded, setExpanded] = useState(false);
  const [input, setInput] = useState('');
  const [quote, setQuote] = useState(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const request = useRef(null);
  const opening = useRef(null);
  const amount = usdcUnits(input);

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
      if (state !== 'active') reset();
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
      const result = await getSolanaUsdcQuote(amount, controller.signal);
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
    if (opening.current) return;
    if (!quote || Date.now() >= quote.expiresAt) {
      setQuote(null);
      setMessage('Quote expired. Request a new estimate.');
      return;
    }
    // A native launch can finish after the user edits or replaces the quote.
    opening.current = quote;
    setMessage('');
    try {
      await Linking.openURL(reviewUrl);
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
        setExpanded(!expanded);
      }}>
        {expanded ? 'Hide bridge estimate' : 'Receive USDC from Solana'}
      </Button>
      {expanded && (
        <View>
          <Text>
            Send USDC from a separate Solana wallet to Ethereum. Requesting an estimate
            shares the amount and token pair with Bitpont. Your address stays here.
            The quote includes a 0.40% Bitpont fee. Keep SOL for gas.
          </Text>
          <TextInput
            mode="outlined"
            label="USDC to send on Solana"
            keyboardType="decimal-pad"
            value={input}
            onChangeText={value => {
              reset();
              setInput(value);
            }}
          />
          {input !== '' && !amount && <Text>Enter a positive amount with up to 6 decimals.</Text>}
          <Button disabled={!amount || loading} loading={loading} onPress={preview}>
            Get Bitpont quote
          </Button>
          {!!message && <Text accessibilityLiveRegion="polite">{message}</Text>}
          {quote && (
            <View>
              <Text accessibilityLiveRegion="polite">
                Estimated on Ethereum: {quote.estimate} USDC (minimum {quote.minimum} USDC).
                {' '}Includes {quote.fee} USDC for Bitpont. Other costs may apply.
              </Text>
              <Text>
                Copy the Ethereum address above. In your browser, enter the amount,
                paste and verify the recipient, then check the new quote before
                approving with your Solana wallet.
              </Text>
              <Button onPress={review}>Review on bitpont.com</Button>
            </View>
          )}
        </View>
      )}
    </View>
  );
}
