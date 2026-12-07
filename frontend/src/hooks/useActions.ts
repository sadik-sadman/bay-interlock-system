import { useCallback, useState } from 'react';
import { ApiError } from '../api/client';

export type Notice = { id: number; kind: 'ok' | 'warn' | 'error'; text: string };

let noticeId = 0;

/** Tracks which buttons are busy and turns every result or error into a short notice. */
export function useActions() {
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [notices, setNotices] = useState<Notice[]>([]);
  /** Last command the backend rejected, shown as a banner until dismissed. */
  const [rejection, setRejection] = useState<string | null>(null);

  const notify = useCallback((kind: Notice['kind'], text: string) => {
    const id = ++noticeId;
    setNotices((n) => [{ id, kind, text }, ...n].slice(0, 6));
    window.setTimeout(() => setNotices((n) => n.filter((x) => x.id !== id)), kind === 'error' ? 9_000 : 5_000);
  }, []);

  const run = useCallback(
    async <T,>(key: string, action: () => Promise<T>, describe?: (result: T) => string | null): Promise<T | undefined> => {
      setBusy((b) => ({ ...b, [key]: true }));
      try {
        const result = await action();
        const text = describe?.(result);
        if (text) notify('ok', text);
        return result;
      } catch (err) {
        if (err instanceof ApiError) {
          notify(err.offline ? 'error' : 'warn', `${err.code}: ${err.message}`);
          if (!err.offline) setRejection(`${err.code}: ${err.message}`);
        }
        else notify('error', String(err));
        return undefined;
      } finally {
        setBusy((b) => ({ ...b, [key]: false }));
      }
    },
    [notify],
  );

  return { busy, run, notices, notify, rejection, clearRejection: () => setRejection(null), dismiss: (id: number) => setNotices((n) => n.filter((x) => x.id !== id)) };
}
