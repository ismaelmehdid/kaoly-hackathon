"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Runs `load` whenever `key` changes. `data` is the last good answer and stays while the next one loads;
 * `dataKey` says which key it answers. A null key means the inputs are incomplete: nothing runs.
 */
export function useLoad<T>(key: string | null, load: (signal: AbortSignal) => Promise<T>, delay = 0) {
  const [state, setState] = useState<{ key: string | null; data: T | null; error: string | null }>({
    key: null,
    data: null,
    error: null,
  });
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(load);
  useEffect(() => {
    latest.current = load;
  });

  useEffect(() => {
    if (key === null) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      latest.current(abort.signal).then(
        (data) => !abort.signal.aborted && setState({ key, data, error: null }),
        (e: Error) => !abort.signal.aborted && setState({ key, data: null, error: e.message }),
      );
    }, delay);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [key, delay, attempt]);

  const settled = state.key === key;
  return {
    data: key === null ? null : state.data,
    dataKey: state.key,
    error: settled && key !== null ? state.error : null,
    loading: key !== null && !settled,
    retry: () => {
      setState({ key: null, data: null, error: null });
      setAttempt((n) => n + 1);
    },
  };
}
