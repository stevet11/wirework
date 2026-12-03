// Editing a chip's insides on the circuit board: the chip's pins appear as IN and
// OUT parts on the edges, the banner above the board has the controls, and Done
// writes the result back to the library (and to every circuit that uses the chip).
import {
  fromEditBoard, pinOrder, remapInChip, remapPins, toEditBoard, usedChips,
} from '../sim/chips';
import type { ChipDef, Circuit, Comp } from '../sim/circuit';
import type { ChipHost } from './chipLibrary';
import type { CircuitEditor } from './circuitView';
import { toast } from './toast';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** What a Workshop lesson needs from the editor it borrows. */
export interface LessonHooks {
  /** The board changed (or just opened). */
  onChange(board: Circuit): void;
  /** A message if the chip can't be finished yet, otherwise null. */
  canFinish(board: Circuit): string | null;
  /** The chip was saved to the library. */
  onFinish(def: ChipDef): void;
  /** The lesson was closed without finishing: keep the work in progress. */
  onClose(board: Circuit): void;
}

interface Session { def: ChipDef; orig: Map<number, number>; lesson?: LessonHooks }

export class ChipEditor {
  private session: Session | null = null;
  private readonly bar = $('chipEditBar');
  private readonly nameInput = $<HTMLInputElement>('ceName');
  private readonly renameInput = $<HTMLInputElement>('pinRename');
  private renaming: number | null = null;

  /** Called when editing starts or stops, so the host can pause the robot and lock the controls. */
  onActive: (active: boolean) => void = () => {};
  /** Called after the library changed (so the chip bar and simulator can refresh). */
  onLibraryChanged: () => void = () => {};

  constructor(private readonly host: ChipHost, private readonly editor: CircuitEditor) {
    $('ceAddIn').addEventListener('click', () => this.addPin('pinIn'));
    $('ceAddOut').addEventListener('click', () => this.addPin('pinOut'));
    $('ceDone').addEventListener('click', () => this.done());
    $('ceCancel').addEventListener('click', () => this.cancel());
    editor.onRenamePin = (comp) => this.startRename(comp);
    editor.onOpenChip = (comp) => { if (comp.chip) this.open(comp.chip); };

    const r = this.renameInput;
    r.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); this.finishRename(true); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.finishRename(false); }
    });
    r.addEventListener('blur', () => this.finishRename(true));
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !this.session || document.querySelector('dialog[open]')) return;
      if ((e.target as HTMLElement).closest('input')) return;
      this.cancel();
    });
  }

  get active(): boolean { return this.session !== null; }

  /** The chip being edited, if any. */
  get editingId(): string | null { return this.session?.def.id ?? null; }

  /** A chip can't be placed inside itself, directly or through another chip. */
  canPlace(chipId: string): boolean {
    const id = this.editingId;
    if (!id) return true;
    return chipId !== id && !usedChips([{ id: -1, kind: 'chip', chip: chipId, x: 0, y: 0 }], (c) => this.host.library[c]).has(id);
  }

  open(chipId: string): void {
    if (this.session) return;
    const def = this.host.library[chipId];
    if (!def) {
      toast('That chip’s definition is missing, so it can’t be edited.', { error: true });
      return;
    }
    const { circuit, orig } = toEditBoard(def);
    this.session = { def, orig };
    this.onActive(true);
    this.editor.enterSub(circuit);
    this.nameInput.value = def.name;
    this.bar.hidden = false;
  }

  /** Opens a Workshop lesson: the same board, with the pins fixed and the lesson checking it. */
  openLesson(def: ChipDef, board: Circuit | null, hooks: LessonHooks): void {
    if (this.session) return;
    const built = toEditBoard(def);
    this.session = { def, orig: built.orig, lesson: hooks };
    this.onActive(true);
    this.editor.enterSub(board ?? built.circuit);
    this.nameInput.value = def.name;
    this.bar.classList.add('lesson');
    this.bar.hidden = false;
    hooks.onChange(this.editor.current);
  }

  /** The board changed; lets an open lesson re-check it. */
  changed(): void {
    this.session?.lesson?.onChange(this.editor.current);
  }

  private addPin(kind: 'pinIn' | 'pinOut'): void {
    const comp = this.editor.addPin(kind);
    if (!comp) {
      toast('A chip can have at most 12 inputs and 12 outputs.', { error: true });
      return;
    }
    this.startRename(comp);
  }

  // ---------- renaming pins ----------

  private startRename(comp: Comp): void {
    if (!this.session) return;
    this.finishRename(true);
    const canvas = $('circuit');
    // The rename box is hidden here (display: none has no offsetParent), so measure from the canvas.
    const panel = canvas.offsetParent as HTMLElement | null;
    if (!panel) return;
    const pr = panel.getBoundingClientRect(), cr = canvas.getBoundingClientRect();
    const rect = this.editor.compRect(comp);
    const w = 64;
    const cx = rect.left + rect.width / 2 + (comp.kind === 'pinIn' ? 20 : -14) * (rect.width / 100);
    this.renaming = comp.id;
    const r = this.renameInput;
    r.value = comp.name ?? '';
    r.hidden = false; // must be visible before offsetHeight can be read below
    r.style.width = `${w}px`;
    r.style.left = `${cr.left - pr.left + cx - w / 2}px`;
    r.style.top = `${cr.top - pr.top + rect.top + rect.height / 2 - r.offsetHeight / 2}px`;
    r.focus();
    r.select();
  }

  private finishRename(commit: boolean): void {
    const id = this.renaming;
    if (id === null) return;
    this.renaming = null;
    const value = this.renameInput.value;
    this.renameInput.hidden = true;
    if (commit) this.editor.renamePin(id, value);
  }

  // ---------- finishing ----------

  private done(): void {
    const s = this.session;
    if (!s) return;
    this.finishRename(true);
    const problem = s.lesson?.canFinish(this.editor.current);
    if (problem) {
      toast(problem, { error: true });
      return;
    }
    // A lesson's pins never change, so each pin simply keeps its place in line.
    const orig = s.lesson ? new Map([...pinOrder(this.editor.current, 'pinIn'), ...pinOrder(this.editor.current, 'pinOut')].map((p, _i, all) => {
      const sameKind = all.filter((q) => q.kind === p.kind);
      return [p.id, sameKind.indexOf(p)] as [number, number];
    })) : s.orig;
    const r = fromEditBoard(this.editor.current, s.def, orig, this.nameInput.value);
    if (!r.ok) {
      toast(r.error, { error: true });
      return;
    }
    const id = s.def.id;
    this.host.library[id] = r.def;

    // Wires on existing uses of the chip follow their pins to the new positions.
    const { circuits, slots } = this.host.allCircuits();
    const all: Circuit[] = [...circuits, ...slots.map((x) => x.circuit)];
    for (const c of all) c.wires = remapPins(c.comps, c.wires, id, r.inMap, r.outMap);
    // Chips saved inside slots are kept in step too, so loading a slot never sees a stale copy.
    for (const slot of slots) {
      if (!slot.chips) continue;
      slot.chips = slot.chips.map((d) => (d.id === id ? structuredClone(r.def) : d));
      for (const d of slot.chips) if (d.id !== id) remapInChip(d, id, r.inMap, r.outMap);
    }
    for (const d of Object.values(this.host.library)) if (d.id !== id) remapInChip(d, id, r.inMap, r.outMap);

    const identity = (m: Map<number, number>, n: number) => m.size === n && [...m].every(([a, b]) => a === b);
    const samePins = identity(r.inMap, s.def.inputs.length) && identity(r.outMap, s.def.outputs.length)
      && r.def.inputs.length === s.def.inputs.length && r.def.outputs.length === s.def.outputs.length;
    this.leave(samePins);
    this.onLibraryChanged();
    if (s.lesson) s.lesson.onFinish(r.def);
    else toast(`Saved chip “${r.def.name}”. Every place that uses it is updated.`);
  }

  cancel(): void {
    if (!this.session) return;
    this.finishRename(false);
    this.session.lesson?.onClose(structuredClone(this.editor.current));
    this.leave(true);
  }

  private leave(keepHistory: boolean): void {
    this.session = null;
    this.bar.hidden = true;
    this.bar.classList.remove('lesson');
    this.renameInput.hidden = true;
    this.editor.exitSub(keepHistory);
    this.onActive(false);
  }
}
