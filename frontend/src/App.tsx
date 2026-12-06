import { useEffect, useState } from 'react';

export function App() {
  const [health, setHealth] = useState<string>('checking...');

  useEffect(() => {
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.statusText))))
      .then((d: { database: string }) => setHealth(`backend ok, database: ${d.database}`))
      .catch(() => setHealth('backend offline'));
  }, []);

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: 24 }}>
      <h1>Bay Interlock Operator Console</h1>
      <p>{health}</p>
    </main>
  );
}
