'use client';
// Global command palette (EXP-02/03 §06). Cmd/Ctrl+K. Immediate, case-insensitive,
// grouped filtering over REAL application actions supplied by the dashboard — every
// command does something; nothing speculative, no cross-workspace data, no backend.
import { useMemo, useState } from 'react';
import { CornerDownLeft, Search } from 'lucide-react';
import { useModal } from './Floating';

export type Command = {
  id: string;
  group: string;
  label: string;
  hint?: string;          // right-aligned secondary metadata / shortcut
  keywords?: string;      // extra match text, never shown
  icon?: React.ReactNode;
  run: () => void;
};

const GROUP_ORDER = ['Navigate', 'Actions', 'Workspace'];
const groupRank = (g: string) => { const i = GROUP_ORDER.indexOf(g); return i === -1 ? GROUP_ORDER.length : i; };

export function CommandPalette({ open, onClose, commands }: { open: boolean; onClose: () => void; commands: Command[] }) {
  const paletteRef = useModal(open, onClose);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const q = query.trim().toLowerCase();
  const results = useMemo(() => {
    const matched = q
      ? commands.filter(c => (c.label + ' ' + (c.keywords ?? '') + ' ' + c.group).toLowerCase().includes(q))
      : commands;
    return [...matched].sort((a, b) => groupRank(a.group) - groupRank(b.group));
  }, [commands, q]);

  if (!open) return null;

  const sel = Math.min(active, Math.max(0, results.length - 1));
  const run = (c: Command) => { onClose(); c.run(); };

  function onKey(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => Math.min(i + 1, results.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); const c = results[sel]; if (c) run(c); }
  }

  // Grouped render while preserving the flat index the keyboard cursor uses.
  let flat = -1;
  const groups: { name: string; items: { c: Command; index: number }[] }[] = [];
  for (const c of results) {
    flat += 1;
    const last = groups[groups.length - 1];
    if (last && last.name === c.group) last.items.push({ c, index: flat });
    else groups.push({ name: c.group, items: [{ c, index: flat }] });
  }

  return (
    <div className="modal-layer cmd-layer" ref={paletteRef}>
      <div className="modal-backdrop" onClick={onClose} />
      <div className="cmd-surface floating-surface" role="dialog" aria-modal="true" aria-label="Command palette">
        <div className="cmd-input">
          <Search size={17} aria-hidden="true" />
          <input
            data-autofocus
            role="combobox"
            aria-expanded="true"
            aria-controls="cmd-listbox"
            aria-activedescendant={results[sel] ? `cmd-opt-${results[sel].id}` : undefined}
            aria-label="Search commands"
            placeholder="Search actions and destinations…"
            value={query}
            onChange={e => { setQuery(e.target.value); setActive(0); }}
            onKeyDown={onKey}
          />
          <kbd className="cmd-esc">esc</kbd>
        </div>
        <div className="cmd-list" id="cmd-listbox" role="listbox" aria-label="Commands">
          {results.length ? groups.map(g => (
            <div className="cmd-group" key={g.name} role="group" aria-label={g.name}>
              <div className="cmd-group-label">{g.name}</div>
              {g.items.map(({ c, index }) => (
                <button
                  key={c.id}
                  id={`cmd-opt-${c.id}`}
                  type="button"
                  role="option"
                  aria-selected={index === sel}
                  className={'cmd-opt' + (index === sel ? ' active' : '')}
                  onMouseMove={() => setActive(index)}
                  onClick={() => run(c)}
                >
                  {c.icon && <span className="cmd-opt-icon" aria-hidden="true">{c.icon}</span>}
                  <span className="cmd-opt-label">{c.label}</span>
                  {c.hint && <span className="cmd-opt-hint">{c.hint}</span>}
                  {index === active && <CornerDownLeft size={13} className="cmd-opt-enter" aria-hidden="true" />}
                </button>
              ))}
            </div>
          )) : <p className="cmd-empty">No command matches “{query}”.</p>}
        </div>
      </div>
    </div>
  );
}
