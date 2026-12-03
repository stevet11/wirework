// The Workshop: a list of lessons, and the panel that shows a lesson's test table
// while the chip editor is open on its board.
import { getChip, normalize, type ChipDef, type Circuit } from '../sim/circuit';
import { toEditBoard } from '../sim/chips';
import { checkLesson, chipIdFor, LESSONS, type Lesson, type LessonResult } from '../workshop';
import type { ChipEditor } from './chipEditor';
import type { CircuitEditor } from './circuitView';
import { toast } from './toast';

export interface WorkshopProgress {
  solved?: boolean;
  starred?: boolean;
  /** Work in progress on the lesson's board. */
  circuit?: Circuit;
}

export interface WorkshopHost {
  progress: Record<string, WorkshopProgress>;
  library: Record<string, ChipDef>;
  persist(): void;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export class Workshop {
  private readonly dialog = $<HTMLDialogElement>('workshopDialog');
  private readonly panel = $('lessonPanel');
  private lesson: Lesson | null = null;
  private hintsShown = 0;

  constructor(private readonly host: WorkshopHost, private readonly edit: ChipEditor, private readonly editor: CircuitEditor) {
    $('workshopBtn').addEventListener('click', () => this.openList());
    this.dialog.querySelector('[data-close]')!.addEventListener('click', () => this.dialog.close());
    this.dialog.addEventListener('click', (e) => { if (e.target === this.dialog) this.dialog.close(); });
    $('lessonHint').addEventListener('click', () => {
      if (!this.lesson || this.hintsShown >= this.lesson.hints.length) return;
      this.hintsShown++;
      this.renderHints();
    });
    $('lessonSolution').addEventListener('click', () => {
      if (!this.lesson) return;
      this.editor.replaceWith(toEditBoard(this.lesson.reference).circuit);
      toast('Loaded a working chip. Undo brings your own work back.', { action: 'Undo', onAction: () => this.editor.undo() });
    });
  }

  private openList(): void {
    const list = $('workshopList');
    list.replaceChildren();
    LESSONS.forEach((lesson, i) => {
      const pr = this.host.progress[lesson.id];
      const row = document.createElement('button');
      row.className = `level-row${pr?.solved ? ' solved' : ''}`;
      row.innerHTML = `
        <span class="n">${pr?.solved ? '✓' : i + 1}</span>
        <span><div class="t"></div><div class="d"></div></span>
        <span class="best">${pr?.starred ? '<span class="star" title="At or under par">★</span>' : ''}</span>`;
      row.querySelector('.t')!.textContent = lesson.title;
      row.querySelector('.d')!.textContent =
        `Builds the ${lesson.chip} chip · ${lesson.inputs.length} in, ${lesson.outputs.length} out · par ${lesson.par}`;
      row.addEventListener('click', () => this.start(lesson));
      list.append(row);
    });
    this.dialog.showModal();
  }

  private start(lesson: Lesson): void {
    this.dialog.close();
    if (this.edit.active) return;
    this.lesson = lesson;
    this.hintsShown = 0;
    const pr = (this.host.progress[lesson.id] ??= {});
    const existing = this.host.library[chipIdFor(lesson)];
    const stub: ChipDef = {
      id: chipIdFor(lesson), name: lesson.chip, inputs: lesson.inputs, outputs: lesson.outputs,
      body: { comps: [], wires: [] }, ins: lesson.inputs.map(() => []), outs: lesson.outputs.map(() => null),
    };
    const saved = pr.circuit ? normalize(structuredClone(pr.circuit), getChip, false) : null;

    $('lessonTitle').textContent = lesson.title;
    $('lessonBrief').textContent = lesson.brief;
    $('ceTitle').textContent = 'Workshop';
    $('ceDone').textContent = 'Finish';
    $('ceCancel').textContent = 'Close';
    this.renderHints();
    document.body.classList.add('lesson-mode');
    this.panel.hidden = false;

    this.edit.openLesson(existing ?? stub, saved, {
      onChange: (board) => this.render(checkLesson(lesson, board)),
      canFinish: (board) => {
        const r = checkLesson(lesson, board);
        return r.solved ? null : r.error ?? 'Every row of the table has to match first.';
      },
      onFinish: (def) => {
        pr.solved = true;
        pr.starred = pr.starred || def.body.comps.length <= lesson.par;
        delete pr.circuit;
        this.host.persist();
        this.end();
        toast(`Your ${def.name} chip is in the chip bar${def.body.comps.length <= lesson.par ? ', and it’s at par ★' : ''}.`);
      },
      onClose: (board) => {
        pr.circuit = board;
        this.host.persist();
        this.end();
      },
    });
  }

  private end(): void {
    this.lesson = null;
    this.panel.hidden = true;
    document.body.classList.remove('lesson-mode');
    $('ceTitle').textContent = 'Editing chip';
    $('ceDone').textContent = 'Done';
    $('ceCancel').textContent = 'Cancel';
    $<HTMLButtonElement>('ceDone').disabled = false;
  }

  private renderHints(): void {
    const l = this.lesson;
    if (!l) return;
    const list = $('lessonHints');
    list.replaceChildren(...l.hints.slice(0, this.hintsShown).map((h) => {
      const li = document.createElement('li');
      li.textContent = h;
      return li;
    }));
    const btn = $<HTMLButtonElement>('lessonHint');
    const left = l.hints.length - this.hintsShown;
    btn.disabled = left === 0;
    btn.textContent = this.hintsShown === 0 ? 'Show a hint' : left ? `Another hint (${left} left)` : 'No more hints';
  }

  private render(r: LessonResult): void {
    const l = this.lesson;
    if (!l) return;
    $<HTMLButtonElement>('ceDone').disabled = !r.solved;
    const status = $('lessonStatus');
    status.className = `status${r.solved ? ' won' : r.error ? ' warn' : ''}`;
    const par = r.solved ? ` · ${r.parts} part${r.parts === 1 ? '' : 's'}${r.starred ? ' ★' : ` (par ${l.par})`}` : '';
    status.querySelector('b')!.textContent = r.error ? 'Pins changed' : `${r.passed} of ${l.sequence.length} rows match${par}`;

    const table = $('lessonTable');
    if (r.error) {
      const p = document.createElement('p');
      p.style.padding = '10px 12px';
      p.textContent = r.error;
      table.replaceChildren(p);
      return;
    }
    const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text) e.textContent = text;
      return e;
    };
    const t = el('table');
    // The ✓/✗ comes first so it never scrolls out of view, and headers share one short label per group.
    const group = el('tr', 'group');
    group.append(el('th', '', ''), el('th', '', ''));
    for (const [label, n] of [['Inputs', l.inputs.length], ['Wanted', l.outputs.length], ['Yours', l.outputs.length]] as const) {
      const th = el('th', 'gap', label);
      th.colSpan = n;
      group.append(th);
    }
    const head = el('tr');
    head.append(el('th', '', ''), el('th', '', '#'));
    for (const names of [l.inputs, l.outputs, l.outputs]) names.forEach((n, i) => head.append(el('th', i === 0 ? 'gap' : '', n)));
    t.append(group, head);
    const bit = (v: boolean, extra = '') => el('td', `${v ? 'on' : 'off'} ${extra}`.trim(), v ? '1' : '0');
    r.rows.forEach((row, n) => {
      const tr = el('tr', row.ok ? 'ok' : 'bad');
      tr.append(el('td', 'res', row.ok ? '✓' : '✗'), el('td', 'n', String(n + 1)));
      for (const values of [row.inputs, row.expected, row.got]) values.forEach((v, i) => tr.append(bit(v, i === 0 ? 'gap' : '')));
      t.append(tr);
    });
    table.replaceChildren(t);
  }
}
