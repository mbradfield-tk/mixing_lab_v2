import { useEffect, useRef, useState } from "react";

/** `value`, updated only after it has stopped changing for `ms`. */
export function useDebounced<T>(value: T, ms = 250): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return debounced;
}

/**
 * Keeps a page's results in step with its inputs: runs ``run`` once ``requestKey`` (the serialised
 * request; null while the inputs are invalid) has settled, and passes the result to ``onResult``
 * unless the inputs changed again meanwhile.
 *
 * ``resultKey`` is the request the page's current results were computed for, so nothing is re-run
 * when the page is reopened with results that are still current.
 */
export function useAutoCompute<T>(options: {
  requestKey: string | null;
  resultKey: string | null;
  run: () => Promise<T>;
  onResult: (result: T, key: string) => void;
  enabled?: boolean;
  delay?: number;
}): { pending: boolean; error: string | null; retry: () => void } {
  const { requestKey, resultKey, enabled = true, delay = 400 } = options;
  const settled = useDebounced(requestKey, delay);
  const requested = useRef<string | null>(null);
  const latest = useRef(options);
  latest.current = options;
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled || !requestKey || settled !== requestKey) return;
    if (requestKey === requested.current || requestKey === resultKey) return;
    const key = requestKey;
    requested.current = key;
    setFailure(null);
    // Started in a microtask so a synchronous throw in ``run`` is reported like a rejection.
    Promise.resolve()
      .then(() => latest.current.run())
      .then(
        (result) => {
          if (requested.current === key) latest.current.onResult(result, key);
        },
        (e: unknown) => {
          if (requested.current === key) setFailure({ key, message: e instanceof Error ? e.message : String(e) });
        },
      );
  }, [settled, requestKey, resultKey, enabled, attempt]);

  const error = failure && failure.key === requestKey ? failure.message : null;
  return {
    pending: enabled && !!requestKey && requestKey !== resultKey && !error,
    error,
    retry: () => {
      requested.current = null;
      setFailure(null);
      setAttempt((a) => a + 1);
    },
  };
}

/**
 * Guards against out-of-order responses. ``const current = begin("vessel")`` before a request;
 * ``current()`` is false once a later request of the same name has started.
 */
export function useSequence(): (name: string) => () => boolean {
  const counters = useRef<Record<string, number>>({});
  return (name) => {
    const id = (counters.current[name] = (counters.current[name] ?? 0) + 1);
    return () => counters.current[name] === id;
  };
}
