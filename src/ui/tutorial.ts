// Level 1 coach marks. Each step is derived from game state, so the tutorial
// advances on its own (and resumes correctly after undo or a reload).
import { portId, type Circuit } from '../sim/circuit';
import type { CircuitEditor } from './circuitView';

interface Step {
  text: string;
  /** Element the card points at; with `inside`, the card sits in the element's top-left corner. */
  target: () => Element | null;
  inside?: boolean;
  pins?: CircuitEditor['highlight'];
  done: () => boolean;
}

export interface TutorialHost {
  circuit(): Circuit;
  running(): boolean;
  finish(): void;
}

export class Tutorial {
  private readonly card = document.getElementById('coach') as HTMLDivElement;
  private readonly stepLabel = this.card.querySelector('.coach-step') as HTMLElement;
  private readonly text = this.card.querySelector('p') as HTMLParagraphElement;
  private readonly steps: Step[];
  private enabled = false;
  private current = -1;
  private marked: Element | null = null;

  constructor(private readonly host: TutorialHost, private readonly editor: CircuitEditor) {
    const hasPower = () => host.circuit().comps.some((c) => c.kind === 'battery');
    const powered = () => {
      const c = host.circuit();
      const thr = portId(c, 'thrE');
      return c.wires.some((w) => w.to.c === thr && c.comps.find((x) => x.id === w.from.c)?.kind === 'battery');
    };
    this.steps = [
      {
        text: 'Drag POWER from the parts bar onto the board.',
        target: () => document.querySelector('.part[data-kind="battery"]'),
        done: hasPower,
      },
      {
        text: 'Now drag from POWER’s output pin (its right side) to the THRUST E pin.',
        target: () => document.getElementById('circuit'),
        inside: true,
        pins: [{ kind: 'battery', io: 'out', p: 0 }, { kind: 'thrE', io: 'in', p: 0 }],
        done: powered,
      },
      {
        text: 'Press Run and watch the robot go.',
        target: () => document.getElementById('runBtn'),
        done: () => host.running(),
      },
    ];
    this.card.querySelector('.coach-skip')!.addEventListener('click', () => {
      this.setEnabled(false);
      host.finish();
    });
    window.addEventListener('resize', () => this.place());
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) this.show(-1);
  }

  /** Call once per frame. */
  update(): void {
    if (!this.enabled) return;
    const idx = this.steps.findIndex((s) => !s.done());
    if (idx === -1) {
      this.setEnabled(false);
      this.host.finish();
      return;
    }
    if (idx !== this.current) this.show(idx);
    this.place();
  }

  private show(idx: number): void {
    this.current = idx;
    this.marked?.classList.remove('coach-target');
    this.marked = null;
    const step = this.steps[idx];
    this.editor.highlight = step?.pins ?? [];
    if (!step) {
      this.card.hidden = true;
      return;
    }
    this.stepLabel.textContent = `Step ${idx + 1} of ${this.steps.length}`;
    this.text.textContent = step.text;
    this.card.hidden = false;
    const target = step.target();
    if (target && !step.inside) {
      target.classList.add('coach-target');
      this.marked = target;
    }
    this.place();
  }

  private place(): void {
    const step = this.steps[this.current];
    const target = step?.target();
    if (!step || !target || this.card.hidden) return;
    const r = target.getBoundingClientRect();
    const w = this.card.offsetWidth, h = this.card.offsetHeight;
    const cx = r.left + r.width / 2;
    // Inside the board, sit in the empty top-left corner, clear of the robot's ports.
    const want = step.inside ? r.left + 14 : cx - w / 2;
    const left = Math.max(12, Math.min(window.innerWidth - w - 12, want));
    const top = step.inside ? r.top + 14 : Math.min(window.innerHeight - h - 12, r.bottom + 14);
    this.card.style.left = `${left}px`;
    this.card.style.top = `${top}px`;
    this.card.classList.toggle('no-arrow', !!step.inside);
    this.card.style.setProperty('--arrow-x', `${Math.max(16, Math.min(w - 16, cx - left))}px`);
  }
}
