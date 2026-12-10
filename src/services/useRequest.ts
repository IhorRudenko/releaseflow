import { useEffect, useState } from 'react';

export type RequestState<T> =
  | { kind: 'loading' }
  | { kind: 'ready'; data: T }
  | { kind: 'error'; message: string };

export function useRequest<T>(load: (signal: AbortSignal) => Promise<T>, revision: number): RequestState<T> {
  const [state, setState] = useState<RequestState<T>>({ kind: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    setState({ kind: 'loading' });

    void load(controller.signal).then(data => {
      if (!controller.signal.aborted) setState({ kind: 'ready', data });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setState({
          kind: 'error',
          message: error instanceof Error ? error.message : 'Die Daten konnten nicht geladen werden.',
        });
      }
    });

    return () => controller.abort();
  }, [load, revision]);

  return state;
}
