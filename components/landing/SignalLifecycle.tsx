'use client';
import { useRef, useState } from 'react';
import { SignalShape, shapeForSemantic, type SignalSemantic } from '@/components/brand/signal-engine';

/**
 * S1 / S2 / S3 lifecycle (EXP-05B §08). An accessible tablist: selecting or
 * focusing a stage swaps the detail panel and its decorative signal silhouette,
 * visually communicating convergence → transformation → propagation. Pointer,
 * touch and keyboard (roving tabindex + arrow/Home/End) all drive selection.
 *
 * Every panel's description is real text in the DOM, so reduced-motion users (and
 * anyone with animation disabled by the global kill-switch) get the complete,
 * static, accessible content — no motion is required to read or operate it. The
 * SignalShape silhouette is decorative and respects the resolved motion preference.
 */
type Stage = {
  key: SignalSemantic & ('source' | 'synthesis' | 'social');
  tag: string;
  title: string;
  body: string;
};

const STAGES: Stage[] = [
  {
    key: 'source',
    tag: 'S1',
    title: 'Source',
    body: 'Capture intent and context — briefs, assets and imported material become workspace-scoped content records. Imported content defaults to draft; nothing is assumed ready to publish.',
  },
  {
    key: 'synthesis',
    tag: 'S2',
    title: 'Synthesis',
    body: 'Transform into channel variants, validate against each destination and route through review and explicit approval before anything can publish. An approval binds to exact, unchanged bytes.',
  },
  {
    key: 'social',
    tag: 'S3',
    title: 'Social',
    body: 'Distribute approved content to authorized accounts through official provider APIs, with a durable publication state machine, delivery receipts and recovery — never a blind retry.',
  },
];

export default function SignalLifecycle() {
  const [active, setActive] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);

  const move = (next: number) => {
    const i = (next + STAGES.length) % STAGES.length;
    setActive(i);
    tabs.current[i]?.focus();
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); move(active + 1); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); move(active - 1); }
    else if (e.key === 'Home') { e.preventDefault(); move(0); }
    else if (e.key === 'End') { e.preventDefault(); move(STAGES.length - 1); }
  };

  const stage = STAGES[active];
  return (
    <div className="lx-cycle" data-active={stage.key}>
      <div className="lx-cycle-tabs" role="tablist" aria-label="The signal lifecycle" aria-orientation="horizontal" onKeyDown={onKey}>
        {STAGES.map((s, i) => (
          <button
            key={s.key}
            ref={(el) => { tabs.current[i] = el; }}
            role="tab"
            id={`lx-tab-${s.key}`}
            aria-selected={i === active}
            aria-controls={`lx-panel-${s.key}`}
            tabIndex={i === active ? 0 : -1}
            className={`lx-cycle-tab${i === active ? ' on' : ''} sem-${s.key}`}
            onClick={() => setActive(i)}
          >
            <span className="lx-cycle-tag">{s.tag}</span>
            <span className="lx-cycle-name">{s.title}</span>
            {i < STAGES.length - 1 && <span className="lx-cycle-arrow" aria-hidden="true">→</span>}
          </button>
        ))}
      </div>

      <div className="lx-cycle-body">
        <div className="lx-cycle-stage" aria-hidden="true">
          <SignalShape shape={shapeForSemantic(stage.key)} size={300} className={`lx-cycle-art sem-${stage.key}`} />
        </div>
        {STAGES.map((s, i) => (
          <div
            key={s.key}
            role="tabpanel"
            id={`lx-panel-${s.key}`}
            aria-labelledby={`lx-tab-${s.key}`}
            hidden={i !== active}
            className="lx-cycle-panel"
          >
            <span className="overline">{s.tag} · {s.title}</span>
            <p>{s.body}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
