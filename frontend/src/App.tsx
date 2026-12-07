import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from './api/client';
import type { Junction } from './api/types';
import { AuditLog } from './components/AuditLog';
import { ControlPanel } from './components/ControlPanel';
import { Intersection } from './components/Intersection';
import { JunctionBar } from './components/JunctionBar';
import { Notices } from './components/Notices';
import { StatusPanel } from './components/StatusPanel';
import { useActions } from './hooks/useActions';
import { useJunction } from './hooks/useJunction';

export function App() {
  const [junctions, setJunctions] = useState<Junction[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const { junction, connection, auditTick, accept } = useJunction(selected);
  const actions = useActions();

  const loadList = useCallback(() => {
    api
      .listJunctions()
      .then((list) => {
        setJunctions(list);
        setListError(null);
        setSelected((s) => (s && list.some((j) => j.id === s) ? s : list[0]?.id ?? null));
      })
      .catch((e) => setListError(e instanceof ApiError ? e.message : String(e)));
  }, []);

  useEffect(() => {
    loadList();
    const t = window.setInterval(loadList, 5_000); // keeps tab badges current and retries after an outage
    return () => window.clearInterval(t);
  }, [loadList]);

  // Keep the tab of the selected junction in step with the live view.
  useEffect(() => {
    if (junction) setJunctions((list) => list.map((j) => (j.id === junction.id ? junction : j)));
  }, [junction]);

  const offline = connection === 'offline' || (listError !== null && !junction);

  return (
    <div className="app">
      <header className="topbar">
        <h1>Bay Interlock Operator Console</h1>
        <span className={`conn conn-${connection}`} title="live = Server-Sent Events, polling = fallback">
          {connection}
        </span>
      </header>

      {offline && (
        <div className="banner banner-error" role="alert">
          Backend offline. Showing the last known state; retrying automatically.
          {listError && <span className="muted"> ({listError})</span>}
        </div>
      )}
      {!offline && connection === 'polling' && (
        <div className="banner banner-warn" role="status">
          Live stream interrupted. Polling every second until it reconnects.
        </div>
      )}
      {actions.rejection && (
        <div className="banner banner-warn banner-dismiss" role="alert">
          <span>Command rejected: {actions.rejection}</span>
          <button aria-label="Dismiss" onClick={actions.clearRejection}>×</button>
        </div>
      )}
      {junction?.mode === 'DEGRADED' && (
        <div className="banner banner-error" role="alert">
          {junction.name} is DEGRADED ({junction.degraded_reason}). All signals are held RED. Get the controller to confirm ALL_RED, then reset to
          automatic.
        </div>
      )}

      <JunctionBar
        junctions={junctions}
        selected={selected}
        onSelect={setSelected}
        onCreated={(j) => {
          setJunctions((list) => [...list, j]);
          setSelected(j.id);
          actions.notify('ok', `${j.name} created`);
        }}
      />
      <Notices notices={actions.notices} onDismiss={actions.dismiss} />

      {junction ? (
        <main className={`grid ${offline ? 'stale' : ''}`}>
          <Intersection junction={junction} />
          <div className="stack">
            <StatusPanel junction={junction} />
            <ControlPanel junction={junction} actions={actions} onSnapshot={accept} />
          </div>
          <AuditLog junctionId={junction.id} refreshKey={auditTick} />
        </main>
      ) : (
        <div className="panel loading">{offline ? 'Waiting for the backend…' : selected ? 'Loading junction…' : 'No junctions yet. Create one above.'}</div>
      )}
    </div>
  );
}
