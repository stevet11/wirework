// The Workshop: a list of lessons, and the panel that shows a lesson's test table
// while the chip editor is open on its board.
import { getChip, normalize, type ChipDef, type Circuit, type PinRef } from '../sim/circuit';
import { toEditBoard } from '../sim/chips';
import { checkLesson, chipIdFor, LESSONS, probeLabel, replayTo, traceProbes, type Lesson, type LessonResult, type LessonRow } from '../workshop';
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

const CW = 14, LH = 18, GAP = 8; // scope: column width, lane height, space between lane groups

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export class Workshop {
  private readonly dialog = $<HTMLDialogElement>('workshopDialog');
  private readonly panel = $('lessonPanel');
  private lesson: Lesson | null = null;
  private hintsShown = 0;
  /** The last check, and the tick the scope is showing on the board (null: the player's own live clicks). */
  private result: LessonResult | null = null;
  private tick: number | null = null;
  private rowEls: HTMLElement[] = [];
  /** Outputs the player picked to watch, as (part, output) pairs. */
  private probes: PinRef[] = [];
  /** Whether input lanes show: null until the player chooses, then long input lists start hidden. */
  private inputsShown: boolean | null = null;
  private cw = CW;

  constructor(private readonly host: WorkshopHost, private readonly edit: ChipEditor, private readonly editor: CircuitEditor) {
    $('workshopBtn').addEventListener('click', () => this.openList());
    this.dialog.querySelector('[data-close]')!.addEventListener('click', () => this.dialog.close());
    this.dialog.addEventListener('click', (e) => { if (e.target === this.dialog) this.dialog.close(); });
    $('lessonHint').addEventListener('click', () => {
      if (!this.lesson || this.hintsShown >= this.lesson.hints.length) return;
      this.hintsShown++;
      this.renderHints();
    });
    $('scopePrev').addEventListener('click', () => this.step(-1));
    $('scopeNext').addEventListener('click', () => this.step(1));
    $('scopeInputs').addEventListener('click', () => {
      const l = this.lesson;
      if (!l) return;
      this.inputsShown = !(this.inputsShown ?? l.inputs.length <= 4);
      this.renderScope();
    });
    $('scopeProbe').addEventListener('click', () => this.setProbeMode(!this.editor.probeMode));
    this.editor.onProbe = (ref) => this.toggleProbe(ref);
    $('scopeLive').addEventListener('click', () => this.select(null));
    $('lessonScope').addEventListener('click', (e) => {
      const plot = (e.target as Element).closest('svg');
      if (!plot || !this.result?.rows.length) return;
      const t = Math.floor((e.clientX - plot.getBoundingClientRect().left) / this.cw);
      this.select(Math.max(0, Math.min(this.result.rows.length - 1, t)));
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
    this.setProbeMode(false);
    this.setProbes([]);
    this.inputsShown = null;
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
    this.result = null;
    this.tick = null;
    this.setProbes([]);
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
    // Any change to the board means the replayed state is stale, so go back to the live one.
    this.result = r;
    this.tick = null;
    this.editor.preview(null);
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
      this.rowEls = [];
      this.renderScope();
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
    const rows: HTMLElement[] = [];
    r.rows.forEach((row, n) => {
      const tr = el('tr', row.ok ? 'ok' : 'bad');
      tr.append(el('td', 'res', row.ok ? '✓' : '✗'), el('td', 'n', String(n + 1)));
      tr.addEventListener('click', () => this.select(n));
      rows.push(tr);
      for (const values of [row.inputs, row.expected, row.got]) values.forEach((v, i) => tr.append(bit(v, i === 0 ? 'gap' : '')));
      t.append(tr);
    });
    table.replaceChildren(t);
    this.rowEls = rows;
    this.renderScope();
  }

  // ---------- the scope ----------

  private setProbeMode(on: boolean): void {
    this.editor.probeMode = on;
    $('scopeProbe').setAttribute('aria-pressed', String(on));
    $('scopeProbe').classList.toggle('on', on);
    $('scopeHint').hidden = !on;
  }

  private setProbes(list: PinRef[], draw = true): void {
    this.probes = list;
    this.editor.probes = list;
    if (!list.length && !this.lesson) this.setProbeMode(false);
    if (draw) this.renderScope();
  }

  private toggleProbe(ref: PinRef): void {
    const i = this.probes.findIndex((p) => p.c === ref.c && p.p === ref.p);
    this.setProbes(i >= 0 ? this.probes.filter((_, k) => k !== i) : [...this.probes, { c: ref.c, p: ref.p }]);
  }

  private step(d: number): void {
    const n = this.result?.rows.length ?? 0;
    if (!n) return;
    this.select(this.tick === null ? (d > 0 ? 0 : n - 1) : Math.max(0, Math.min(n - 1, this.tick + d)));
  }

  /** Shows the board as it was at the end of a tick, or (null) as the player left it. */
  private select(tick: number | null): void {
    const l = this.lesson;
    if (!l || !this.result || this.result.error) return;
    this.tick = tick;
    this.editor.preview(tick === null ? null : replayTo(l, this.editor.current, tick));
    this.renderScope();
    this.rowEls.forEach((tr, i) => tr.classList.toggle('sel', i === tick));
    if (tick !== null) this.rowEls[tick]?.scrollIntoView({ block: 'nearest' });
  }

  /** Every input and both versions of every output as step traces over the lesson's ticks. */
  private renderScope(): void {
    const l = this.lesson, r = this.result;
    const box = $('lessonScope');
    $('scopeTick').textContent = r && this.tick !== null ? `Tick ${this.tick + 1} of ${r.rows.length}` : 'Live';
    $<HTMLButtonElement>('scopeLive').disabled = this.tick === null;
    const inputsOn = this.inputsShown ?? (l ? l.inputs.length <= 4 : true);
    $('scopeInputs').setAttribute('aria-pressed', String(inputsOn));
    $('scopeInputs').classList.toggle('on', inputsOn);
    if (!l || !r || r.error || !r.rows.length) {
      box.replaceChildren();
      return;
    }
    const board = this.editor.current;
    // Probes whose part has been deleted go away quietly.
    const live = this.probes.filter((p) => board.comps.some((c) => c.id === p.c));
    if (live.length !== this.probes.length) this.setProbes(live, false);
    const probed = live.length ? traceProbes(l, board, live) : [];
    // Wanted and Yours share one lane per output (the wanted level only shows where they differ), and a long
    // lesson gets slimmer lanes and columns, so the scope stays readable.
    const showInputs = this.inputsShown ?? l.inputs.length <= 4;
    const count = (showInputs ? l.inputs.length : 0) + l.outputs.length + live.length;
    const lh = count > 8 ? 14 : LH, cw = r.rows.length > 32 ? 9 : CW;
    this.cw = cw;
    const lanes: { name: string; kind: 'in' | 'out' | 'probe'; at: (row: LessonRow, t: number) => boolean; j: number; top: number }[] = [];
    let y = 0;
    const group = (names: string[], kind: 'in' | 'out' | 'probe', pick: (row: LessonRow, t: number) => boolean[]) => {
      if (!names.length) return;
      names.forEach((name, j) => { lanes.push({ name, kind, j, at: (row, t) => pick(row, t)[j], top: y }); y += lh; });
      y += GAP;
    };
    if (showInputs) group(l.inputs, 'in', (row) => row.inputs);
    group(l.outputs, 'out', (row) => row.got);
    group(live.map((p) => probeLabel(board, p)), 'probe', (_row, t) => probed[t]);
    const height = y - GAP, width = r.rows.length * cw;

    const NS = 'http://www.w3.org/2000/svg';
    const mk = (tag: string, attrs: Record<string, string | number>) => {
      const e = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
      return e;
    };
    const svg = mk('svg', { width, height, viewBox: `0 0 ${width} ${height}` });
    if (this.tick !== null) svg.append(mk('rect', { class: 'cursor', x: this.tick * cw, y: 0, width: cw, height }));
    const labels = document.createElement('div');
    labels.className = `scope-labels${lh < LH ? ' slim' : ''}`;
    for (const lane of lanes) {
      const label = document.createElement('div');
      label.textContent = lane.kind === 'probe' ? `${lane.name} ✕` : lane.name;
      if (lane.kind === 'probe') {
        label.className = 'probe';
        label.title = 'Stop watching this signal';
        label.addEventListener('click', () => this.toggleProbe(live[lane.j]));
      }
      label.style.top = `${lane.top}px`;
      label.style.height = `${lh}px`;
      labels.append(label);
      const hi = lane.top + 3, lo = lane.top + lh - 3;
      let d = '', want = '';
      r.rows.forEach((row, t) => {
        d += `${t === 0 ? 'M0 ' : 'V'}${lane.at(row, t) ? hi : lo}H${(t + 1) * cw}`;
        if (lane.kind === 'out' && row.expected[lane.j] !== row.got[lane.j]) {
          svg.append(mk('rect', { class: 'miss', x: t * cw, y: lane.top, width: cw, height: lh }));
          const yw = row.expected[lane.j] ? hi : lo;
          want += `M${t * cw} ${yw}H${(t + 1) * cw}`;
        }
      });
      svg.append(mk('path', { class: `trace ${lane.kind}`, d }));
      if (want) svg.append(mk('path', { class: 'trace want', d: want }));
    }
    // Faint tick lines so a column can be told from its neighbour.
    for (let t = 1; t < r.rows.length; t++) svg.append(mk('line', { class: 'grid', x1: t * cw, x2: t * cw, y1: 0, y2: height }));
    const plot = document.createElement('div');
    plot.className = 'scope-plot';
    plot.append(svg);
    box.replaceChildren(labels, plot);
    labels.style.height = `${height}px`;
  }
}
