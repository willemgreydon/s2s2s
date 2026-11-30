'use client';
// Premium workspace switcher (EXP-02/03 §05). Replaces the native <select> with a
// branded, accessible floating listbox. Consumes real runtime workspace data; no
// workspace is hardcoded. Switching is the same local reselect the dashboard always
// did (all workspaces' state is already loaded and filtered by id) — so there is no
// optimistic unconfirmed data and no stale async to guard here.
import { useRef, useState } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { Popover } from './Floating';

export type WorkspaceOption = { id: string; name: string; slug: string; role: string };

const emblem = (name: string) => (name.trim()[0] || 'S').toUpperCase();
const SEARCH_THRESHOLD = 7;

export function WorkspaceSwitcher({ workspaces, activeId, onSelect, className = '' }: {
  workspaces: WorkspaceOption[];
  activeId: string;
  onSelect: (id: string) => void;
  className?: string;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const active = workspaces.find(w => w.id === activeId);
  const showSearch = workspaces.length > SEARCH_THRESHOLD;
  const q = query.trim().toLowerCase();
  const list = q ? workspaces.filter(w => w.name.toLowerCase().includes(q)) : workspaces;

  function choose(id: string) { if (id !== activeId) onSelect(id); setOpen(false); setQuery(''); }

  // Roving focus between options so the list is operable with the arrow keys.
  function onListKey(e: React.KeyboardEvent) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const opts = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? []);
    if (!opts.length) return;
    e.preventDefault();
    const i = opts.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === 'ArrowDown' ? (i + 1) % opts.length : (i - 1 + opts.length) % opts.length;
    opts[next].focus();
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={('ws-trigger ' + className).trim()}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${active?.name ?? 'none'}. Current workspace: switch`}
        onClick={() => setOpen(o => !o)}
      >
        {/* Emblem initial via a pseudo-element (data-emblem → ::before) so it is not a
            DOM text node — avoids a false label-content-name-mismatch on the decorative mark. */}
        <span className="ws-emblem" data-emblem={emblem(active?.name ?? 'S')} aria-hidden="true" />
        <span className="ws-name">{active?.name ?? 'Select workspace'}</span>
        <ChevronDown size={14} className="ws-caret" aria-hidden="true" />
      </button>

      <Popover open={open} onClose={() => { setOpen(false); setQuery(''); }} triggerRef={triggerRef} role="dialog" label="Switch workspace" className="ws-pop" minWidth={288}>
        {showSearch && (
          <div className="ws-search">
            <Search size={15} aria-hidden="true" />
            <input data-autofocus autoFocus aria-label="Search workspaces" placeholder="Search workspaces…" value={query} onChange={e => setQuery(e.target.value)} />
          </div>
        )}
        <div ref={listRef} role="listbox" aria-label="Workspaces" className="ws-list" onKeyDown={onListKey}>
          {list.length ? list.map((w, i) => {
            const selected = w.id === activeId;
            return (
              <button
                key={w.id}
                type="button"
                role="option"
                aria-selected={selected}
                data-autofocus={!showSearch && (selected || (!active && i === 0)) ? true : undefined}
                className={'ws-option' + (selected ? ' selected' : '')}
                onClick={() => choose(w.id)}
              >
                <span className="ws-emblem" data-emblem={emblem(w.name)} aria-hidden="true" />
                <span className="ws-option-text">
                  <span className="ws-option-name">{w.name}</span>
                  {w.role && <span className="ws-option-role">{w.role}</span>}
                </span>
                {selected && <Check size={16} className="ws-check" aria-hidden="true" />}
              </button>
            );
          }) : <p className="ws-empty">No workspace matches “{query}”.</p>}
        </div>
      </Popover>
    </>
  );
}
