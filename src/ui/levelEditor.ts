// The level editor: paint a map, write the brief, then save it, play it, or share it as a file.
import {
  blankMap, checkLevel, ensureRobot, levelFileName, levelFromFile, levelProblems, levelToFile, LevelError, LIMITS, resizeMap, wallIn,
} from '../customLevels';
import { World, type LevelDef } from '../sim/world';
import { toast } from './toast';
import { drawWorld, worldLayout } from './worldView';

export interface LevelEditorHost {
  /** Stores the level (a new id means a new level). `play` loads it straight away. */
  save(level: LevelDef, play: boolean): void;
  remove(id: string): void;
  newId(): string;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export class LevelEditor {
  private readonly dialog = $<HTMLDialogElement>('levelEditor');
  private readonly canvas = $<HTMLCanvasElement>('leCanvas');
  private readonly name = $<HTMLInputElement>('leName');
  private readonly brief = $<HTMLTextAreaElement>('leBrief');
  private readonly hint = $<HTMLTextAreaElement>('leHint');
  private readonly par = $<HTMLInputElement>('lePar');
  private readonly sandbox = $<HTMLInputElement>('leSandbox');
  private readonly wInput = $<HTMLInputElement>('leW');
  private readonly hInput = $<HTMLInputElement>('leH');
  private readonly problems = $('leProblems');
  private readonly file = $<HTMLInputElement>('leFile');

  private id: string | null = null; // the level being edited, or null for a new one
  private map: string[] = blankMap();
  private tool = '#';
  private history: string[][] = [];
  private painting = false;
  private raf = 0;

  constructor(private readonly host: LevelEditorHost) {
    for (const b of document.querySelectorAll<HTMLButtonElement>('#leTools button')) {
      b.addEventListener('click', () => {
        this.tool = b.dataset.tool!;
        for (const o of document.querySelectorAll('#leTools button')) o.classList.toggle('on', o === b);
      });
    }
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => this.pointerDown(e));
    c.addEventListener('pointermove', (e) => { if (this.painting) this.paintAt(e, e.buttons === 2 ? ' ' : this.tool); });
    c.addEventListener('pointerup', () => { this.painting = false; });
    c.addEventListener('contextmenu', (e) => e.preventDefault());

    this.wInput.addEventListener('change', () => this.resize());
    this.hInput.addEventListener('change', () => this.resize());
    $('leWallIn').addEventListener('click', () => this.edit(() => { this.map = wallIn(this.map); }));
    $('leUndo').addEventListener('click', () => this.undo());
    $('leClear').addEventListener('click', () => this.edit(() => { this.map = blankMap(this.map[0].length, this.map.length); }));
    for (const el of [this.sandbox, this.par]) el.addEventListener('input', () => this.refresh());
    $('leSave').addEventListener('click', () => this.save(false));
    $('lePlay').addEventListener('click', () => this.save(true));
    $('leDelete').addEventListener('click', () => {
      if (!this.id) return;
      this.dialog.close();
      this.host.remove(this.id);
    });
    $('leExport').addEventListener('click', () => this.export());
    $('leImport').addEventListener('click', () => this.file.click());
    this.file.addEventListener('change', () => this.import());

    this.dialog.querySelector('[data-close]')!.addEventListener('click', () => this.dialog.close());
    this.dialog.addEventListener('click', (e) => { if (e.target === this.dialog) this.dialog.close(); });
    this.dialog.addEventListener('close', () => cancelAnimationFrame(this.raf));
    this.dialog.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !(e.target as HTMLElement).closest('input, textarea')) {
        e.preventDefault();
        this.undo();
      }
    });
  }

  /** Opens the editor on a level, or on a fresh blank one. */
  open(level?: LevelDef): void {
    this.id = level?.id ?? null;
    this.map = level ? [...level.map] : blankMap();
    this.history = [];
    this.name.value = level?.name ?? '';
    this.brief.value = level?.brief ?? '';
    this.hint.value = level?.hint ?? '';
    this.par.value = level?.par !== undefined ? String(level.par) : '';
    this.sandbox.checked = level?.sandbox === true;
    $('leDelete').hidden = !level;
    $('leSub').textContent = level ? 'Editing a level you made' : 'A new level';
    this.refresh();
    this.dialog.showModal();
    this.name.focus();
    const loop = (t: number) => {
      this.draw(t / 1000);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  // ---------- map editing ----------

  private edit(change: () => void): void {
    this.history.push([...this.map]);
    if (this.history.length > 100) this.history.shift();
    change();
    this.map = ensureRobot(this.map);
    this.refresh();
  }

  private undo(): void {
    const prev = this.history.pop();
    if (!prev) return;
    this.map = prev;
    this.refresh();
  }

  private resize(): void {
    const w = clamp(Number(this.wInput.value) || this.map[0].length, LIMITS.minW, LIMITS.maxW);
    const h = clamp(Number(this.hInput.value) || this.map.length, LIMITS.minH, LIMITS.maxH);
    this.edit(() => { this.map = resizeMap(this.map, w, h); });
  }

  private cellAt(e: PointerEvent): [number, number] | null {
    const r = this.canvas.getBoundingClientRect();
    const world = new World({ id: 'x', name: '', brief: '', hint: '', map: this.map });
    const { s, ox, oy } = worldLayout(r.width, r.height, world);
    const x = Math.floor((e.clientX - r.left - ox) / s), y = Math.floor((e.clientY - r.top - oy) / s);
    return x >= 0 && y >= 0 && x < world.w && y < world.h ? [x, y] : null;
  }

  private pointerDown(e: PointerEvent): void {
    if (e.button !== 0 && e.button !== 2) return;
    this.canvas.setPointerCapture(e.pointerId);
    this.history.push([...this.map]);
    if (this.history.length > 100) this.history.shift();
    this.painting = true;
    this.paintAt(e, e.button === 2 ? ' ' : this.tool);
  }

  private paintAt(e: PointerEvent, ch: string): void {
    const cell = this.cellAt(e);
    if (!cell) return;
    const [x, y] = cell;
    const here = this.map[y][x];
    if (here === ch || (here === 'R' && ch !== 'R')) return; // the robot only moves by placing it somewhere else
    const rows = this.map.map((r) => r.split(''));
    if (ch === 'R') for (const row of rows) row.forEach((c, i) => { if (c === 'R') row[i] = '.'; });
    rows[y][x] = ch;
    this.map = rows.map((r) => r.join(''));
    this.refresh();
  }

  // ---------- the level ----------

  private draft(id = this.id ?? 'custom-draft'): LevelDef {
    const par = Number(this.par.value);
    return {
      id,
      name: this.name.value.trim() || 'My level',
      brief: this.brief.value.trim(),
      hint: this.hint.value.trim(),
      map: this.map,
      ...(this.sandbox.checked ? { sandbox: true } : {}),
      ...(!this.sandbox.checked && Number.isInteger(par) && par > 0 ? { par } : {}),
    };
  }

  private refresh(): void {
    this.wInput.value = String(this.map[0].length);
    this.hInput.value = String(this.map.length);
    const { errors, warnings } = levelProblems(this.draft());
    this.problems.replaceChildren(
      ...errors.map((m) => line('err', m)),
      ...warnings.map((m) => line('warn', m)),
    );
    for (const id of ['leSave', 'lePlay']) $<HTMLButtonElement>(id).disabled = errors.length > 0;
    this.par.disabled = this.sandbox.checked;
    $<HTMLButtonElement>('leUndo').disabled = this.history.length === 0;
  }

  private save(play: boolean): void {
    try {
      const id = this.id ?? this.host.newId();
      const level = checkLevel(this.draft(id), id);
      this.dialog.close();
      this.host.save(level, play);
    } catch (err) {
      toast(err instanceof LevelError ? err.message : 'Couldn’t save that level.', { error: true });
    }
  }

  private export(): void {
    try {
      const level = checkLevel(this.draft(), this.id ?? 'custom-draft');
      const url = URL.createObjectURL(new Blob([levelToFile(level)], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = levelFileName(level);
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast(`Exported “${level.name}”`);
    } catch (err) {
      toast(err instanceof LevelError ? err.message : 'Couldn’t export that level.', { error: true });
    }
  }

  private async import(): Promise<void> {
    const f = this.file.files?.[0];
    this.file.value = '';
    if (!f) return;
    try {
      if (f.size > 200_000) throw new LevelError('That file is too large to be a level.');
      const level = levelFromFile(await f.text(), this.id ?? 'custom-draft');
      this.history.push([...this.map]);
      this.map = level.map;
      this.name.value = level.name;
      this.brief.value = level.brief;
      this.hint.value = level.hint;
      this.par.value = level.par !== undefined ? String(level.par) : '';
      this.sandbox.checked = level.sandbox === true;
      this.refresh();
      toast(`Imported “${level.name}”. Press Save to keep it.`);
    } catch (err) {
      toast(err instanceof LevelError ? err.message : 'Couldn’t read that file.', { error: true });
    }
  }

  private draw(time: number): void {
    drawWorld(this.canvas, new World(this.draft()), 1, time);
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));
function line(cls: string, text: string): HTMLElement {
  const d = document.createElement('div');
  d.className = cls;
  d.textContent = text;
  return d;
}
