import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api/client';
import type { Junction } from '../api/types';

export type Connection = 'connecting' | 'live' | 'polling' | 'offline';

const POLL_MS = 1_000;
const STREAM_SILENCE_MS = 12_000;

/**
 * Live junction state. Prefers Server-Sent Events; if the stream drops it falls back to
 * polling every second and keeps trying to reconnect the stream in the background.
 */
export function useJunction(id: string | null) {
  const [junction, setJunction] = useState<Junction | null>(null);
  const [connection, setConnection] = useState<Connection>('connecting');
  const [auditTick, setAuditTick] = useState(0);
  const lastVersion = useRef(-1);

  /** Accept only newer versions, so a slow poll can never overwrite a fresher SSE snapshot. */
  const accept = useCallback((next: Junction) => {
    if (next.version < lastVersion.current) return;
    lastVersion.current = next.version;
    setJunction(next);
  }, []);

  useEffect(() => {
    if (!id) return;
    setJunction(null);
    setConnection('connecting');
    lastVersion.current = -1;
    let source: EventSource | null = null;
    let poll: number | null = null;
    let retry: number | null = null;
    let watchdog: number | null = null;
    let closed = false;

    const startPolling = () => {
      if (poll !== null) return;
      const run = () =>
        api
          .getJunction(id)
          .then((j) => {
            accept(j);
            setConnection((c) => (c === 'live' ? c : 'polling'));
          })
          .catch((err) => {
            if (err instanceof ApiError && err.offline) setConnection('offline');
          });
      run();
      poll = window.setInterval(run, POLL_MS);
    };
    const stopPolling = () => {
      if (poll !== null) window.clearInterval(poll);
      poll = null;
    };

    const fail = () => {
      if (watchdog !== null) window.clearTimeout(watchdog);
      watchdog = null;
      source?.close();
      source = null;
      setConnection((c) => (c === 'offline' ? c : 'polling'));
      startPolling();
      if (!closed) retry = window.setTimeout(connect, 3_000);
    };
    // The server pings every 5 s. A proxy can keep a dead stream open, so silence counts as failure.
    const alive = () => {
      if (watchdog !== null) window.clearTimeout(watchdog);
      watchdog = window.setTimeout(fail, STREAM_SILENCE_MS);
    };

    const connect = () => {
      if (closed) return;
      source = new EventSource(`/api/junctions/${encodeURIComponent(id)}/stream`);
      alive();
      source.addEventListener('ping', alive);
      source.addEventListener('snapshot', (e) => {
        alive();
        accept(JSON.parse((e as MessageEvent).data));
        setConnection('live');
        stopPolling();
      });
      source.addEventListener('audit', () => setAuditTick((t) => t + 1));
      source.onerror = fail;
    };

    connect();
    return () => {
      closed = true;
      source?.close();
      stopPolling();
      if (retry !== null) window.clearTimeout(retry);
      if (watchdog !== null) window.clearTimeout(watchdog);
    };
  }, [id, accept]);

  return { junction, connection, auditTick, accept };
}
