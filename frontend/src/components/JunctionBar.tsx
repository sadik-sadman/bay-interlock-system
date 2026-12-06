import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../api/client';
import type { Junction } from '../api/types';

interface Props {
  junctions: Junction[];
  selected: string | null;
  onSelect: (id: string) => void;
  onCreated: (j: Junction) => void;
}

export function JunctionBar({ junctions, selected, onSelect, onCreated }: Props) {
  const [open, setOpen] = useState(false);
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [minGreen, setMinGreen] = useState(8);
  const [maxGreen, setMaxGreen] = useState(45);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const created = await api.createJunction({ id: id.trim(), name: name.trim(), min_green_s: minGreen, max_green_s: maxGreen });
      onCreated(created);
      setOpen(false);
      setId('');
      setName('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="junction-bar">
      <nav className="tabs" aria-label="Junctions">
        {junctions.map((j) => (
          <button key={j.id} className={j.id === selected ? 'tab active' : 'tab'} onClick={() => onSelect(j.id)}>
            {j.name}
            <span className={`dot-mode mode-${j.mode.toLowerCase()}`} title={j.mode} />
          </button>
        ))}
        <button className="tab add" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          + New junction
        </button>
      </nav>
      {open && (
        <form className="panel create" onSubmit={submit}>
          <label>
            Id
            <input value={id} onChange={(e) => setId(e.target.value)} placeholder="B" pattern="[A-Za-z0-9_\-]{1,40}" required />
          </label>
          <label>
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Junction B" required />
          </label>
          <label>
            Min green (s)
            <input type="number" min={3} max={120} value={minGreen} onChange={(e) => setMinGreen(Number(e.target.value))} />
          </label>
          <label>
            Max green (s)
            <input type="number" min={10} max={600} value={maxGreen} onChange={(e) => setMaxGreen(Number(e.target.value))} />
          </label>
          <button className={`primary ${saving ? 'busy' : ''}`} disabled={saving || !id || !name}>
            Create
          </button>
          <button type="button" onClick={() => setOpen(false)}>
            Cancel
          </button>
          {error && <p className="danger full">{error}</p>}
        </form>
      )}
    </div>
  );
}
