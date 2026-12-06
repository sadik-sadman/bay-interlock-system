import { useEffect, useState } from 'react';
import { api } from './api/client';
import type { Junction } from './api/types';
import { Intersection } from './components/Intersection';
import { StatusPanel } from './components/StatusPanel';
import { useJunction } from './hooks/useJunction';

export function App() {
  const [junctions, setJunctions] = useState<Junction[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const { junction, connection } = useJunction(selected);

  useEffect(() => {
    api.listJunctions().then((list) => {
      setJunctions(list);
      setSelected((s) => s ?? list[0]?.id ?? null);
    });
  }, []);

  return (
    <div className="app">
      <header className="topbar">
        <h1>Bay Interlock Operator Console</h1>
        <select value={selected ?? ''} onChange={(e) => setSelected(e.target.value)}>
          {junctions.map((j) => (
            <option key={j.id} value={j.id}>
              {j.name}
            </option>
          ))}
        </select>
        <span className={`conn conn-${connection}`}>{connection}</span>
      </header>
      {junction ? (
        <main className="grid">
          <Intersection junction={junction} />
          <StatusPanel junction={junction} />
        </main>
      ) : (
        <p className="loading">Loading junction…</p>
      )}
    </div>
  );
}
