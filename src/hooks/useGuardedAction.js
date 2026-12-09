import {useCallback, useEffect, useRef, useState} from 'react';

const describeFailure = failure => ({
  code: failure.code,
  message: failure.message || 'Unable to complete this step. Please try again.',
});

/**
 * Run one operation at a time for a screen. A ref closes the double-tap window
 * before React renders a disabled button, and only the mounted flow in the
 * originating session receives a result or an error.
 */
export const useGuardedAction = (
  context,
  {isCurrent = () => true, describeError = describeFailure} = {},
) => {
  const mounted = useRef(true);
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    mounted.current = true;

    return () => {
      mounted.current = false;
    };
  }, []);

  const run = useCallback(async (operation, onSuccess) => {
    if (running.current || !isCurrent()) return;

    running.current = true;
    setBusy(true);
    setError(null);

    let result;
    let succeeded = false;

    try {
      result = await operation(context);
      succeeded = true;
    } catch (failure) {
      if (mounted.current && isCurrent() && failure.code !== 'SESSION_CHANGED') {
        // A new object makes every failure visible, even when a fast retry
        // returns the same message before the cleared state renders.
        setError(describeError(failure));
      }
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
    }

    if (succeeded && mounted.current && isCurrent()) onSuccess?.(result);
  }, [context]);

  return {busy, error, run, running, setError};
};
