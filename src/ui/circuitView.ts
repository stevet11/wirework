import {
  addChip, addPart, connect, defOf, getChip, isEdgePin, isPort, normalize, PORT_LAYOUT, removeComp, Runtime, settle,
  type Circuit, type Comp, type Kind, type PartKind, type PinRef, type Wire,
} from '../sim/circuit';
import { chipShape, duplicate, freePinY, nextPinName, pinOrder, type ChipShape, makeChip, unpackChip, type MakeChipResult } from '../sim/chips';
import { BOARD_MIN, clampPos, layoutBoard, NORMAL, pinsOf, shellOf, size, type IO, type Pin, type Shape } from './geometry';
import { toast } from './toast';
import { junctions, routePreview, routeWires, type Pt } from './router';
import { FONT, fitCanvas, roundRect, theme, type Theme } from './theme';

const GRID = 20;
const PIN_R = 5.5;
const CORNER = 7;

function pathLength(pts: Pt[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.abs(pts[i].x - pts[i - 1].x) + Math.abs(pts[i].y - pts[i - 1].y);
  return len;
}

/** Point at distance d along an orthogonal polyline. */
function pointAt(pts: Pt[], d: number): Pt {
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const seg = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    if (d <= seg) {
      const t = seg ? d / seg : 0;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    d -= seg;
  }
  return pts[pts.length - 1];
}

function distToPath(pts: Pt[], x: number, y: number): number {
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const vx = b.x - a.x, vy = b.y - a.y;
    const len2 = vx * vx + vy * vy || 1;
    const t = Math.max(0, Math.min(1, ((x - a.x) * vx + (y - a.y) * vy) / len2));
    best = Math.min(best, Math.hypot(x - (a.x + vx * t), y - (a.y + vy * t)));
  }
  return best;
}

/** Traces a polyline with rounded corners. */
function tracePath(ctx: CanvasRenderingContext2D, pts: Pt[]) {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    const r = Math.min(CORNER,
      (Math.abs(b.x - a.x) + Math.abs(b.y - a.y)) / 2,
      (Math.abs(c.x - b.x) + Math.abs(c.y - b.y)) / 2);
    ctx.arcTo(b.x, b.y, c.x, c.y, r);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last.x, last.y);
}

/** Loose curve to the cursor while a wire isn't attached to anything yet. */
function looseCurve(ctx: CanvasRenderingContext2D, a: Pin, x: number, y: number) {
  const k = Math.max(30, Math.min(120, Math.hypot(x - a.x, y - a.y) * 0.4));
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.bezierCurveTo(a.x + a.dx * k, a.y + a.dy * k, x, y, x, y);
}

/** Something that can be dragged out of the palette: a built-in part or a custom chip. */
export type PlaceItem = { kind: PartKind } | { kind: 'chip'; chip: string };

type Drag =
  | {
      kind: 'move'; ids: number[]; startX: number; startY: number;
      origin: Map<number, [number, number]>; moved: boolean; snapshot: string; clicked: Comp; shift: boolean;
    }
  | { kind: 'wire'; from: Pin; x: number; y: number; snapshot: string; detached: boolean }
  | { kind: 'place'; item: PlaceItem; x: number; y: number; over: boolean; startCX: number; startCY: number }
  | { kind: 'pan'; cx: number; cy: number; ox: number; oy: number }
  | { kind: 'marquee'; x0: number; y0: number; x1: number; y1: number; base: Set<number>; wire: Wire | null };

export type EditorEvent = 'place' | 'connect' | 'remove' | 'toggle';

/** Canvas-based wiring editor for the robot's circuit board. */
export class CircuitEditor {
  private circuit!: Circuit;
  private runtime!: Runtime;
  /** A replayed state shown in place of the live one (the Workshop's scope scrubbing). */
  private shown: Runtime | null = null;
  private history: string[] = [];
  private future: string[] = [];
  private drag: Drag | null = null;
  private hoverPin: Pin | null = null;
  private hoverComp: Comp | null = null;
  private hoverWire: Wire | null = null;
  private selected = new Set<number>();
  private selectedWire: string | null = null;
  private view = { scale: 1, ox: 0, oy: 0 };
  /** True until the user zooms or pans: the board then always fits the canvas. */
  private autoFit = true;
  private canvasSize = { w: 0, h: 0 };
  private lastPointer: { clientX: number; clientY: number } | null = null;
  private routes = new Map<string, Pt[]>();
  private joints: ReturnType<typeof junctions> = [];
  private routeKey = '';
  /** Boards we left to edit a chip's insides; the last one is restored by exitSub(). */
  private parked: { circuit: Circuit; runtime: Runtime; history: string[]; future: string[] }[] = [];

  /** Called after any change to the circuit. */
  onChange: () => void = () => {};
  /** Called for user actions worth a sound. */
  onEvent: (e: EditorEvent) => void = () => {};
  /** Pins to pulse (used by the tutorial), matched by part kind. */
  highlight: { kind: Kind; io: IO; p: number }[] = [];
  /** Double-click on a chip's own pin (to rename it) or on a chip on the board (to open it). */
  onRenamePin: (comp: Comp) => void = () => {};
  onOpenChip: (comp: Comp) => void = () => {};
  /** While on, clicking a pin, wire or part picks its signal for the Workshop's scope instead of editing. */
  probeMode = false;
  /** Called with the output pin whose signal was picked (a part reports each of its outputs). */
  onProbe: (ref: PinRef) => void = () => {};
  /** Output pins being watched; they get a ring on the board. */
  probes: PinRef[] = [];
  /** While naming a chip's pins: where they are on the board, and the names to show. */
  chipPreview: { shape: ChipShape; inputs: string[]; outputs: string[] } | null = null;

  constructor(private readonly canvas: HTMLCanvasElement) {
    canvas.addEventListener('pointerdown', (e) => this.pointerDown(e));
    canvas.addEventListener('pointermove', (e) => this.pointerMove(e));
    canvas.addEventListener('pointerup', (e) => this.pointerUp(e));
    canvas.addEventListener('pointerleave', () => {
      if (!this.drag) this.setHover(null, null, null);
    });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      const lines = e.deltaMode === 1 ? 16 : 1;
      this.zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp((-e.deltaY * lines) * 0.0015));
    }, { passive: false });
    canvas.addEventListener('dblclick', (e) => {
      const [x, y] = this.toBoard(e);
      if (this.pinAt(x, y)) return;
      const comp = this.compAt(x, y);
      if (!comp) return;
      if (isEdgePin(comp.kind)) this.onRenamePin(comp);
      else if (comp.kind === 'chip' && !this.inSub) this.onOpenChip(comp);
    });
    canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const [x, y] = this.toBoard(e);
      const comp = this.compAt(x, y);
      if (comp && !isPort(comp.kind)) {
        this.mutate(() => removeComp(this.circuit, comp.id));
        this.selected.delete(comp.id);
        return this.onEvent('remove');
      }
      const wire = this.wireAt(x, y);
      if (wire) {
        this.mutate(() => this.dropWire(wire));
        this.onEvent('remove');
      }
    });
  }

  // ---------- zoom and pan ----------

  /** Zooms by `f`, keeping the board point under (px, py) (canvas pixels) where it is. */
  zoomAt(px: number, py: number, f: number): void {
    const v = this.view;
    const scale = Math.max(0.25, Math.min(3, v.scale * f));
    const k = scale / v.scale;
    this.view = { scale, ox: px - (px - v.ox) * k, oy: py - (py - v.oy) * k };
    this.autoFit = false;
  }

  /** Zooms around the middle of the canvas (the zoom buttons). */
  zoomBy(f: number): void {
    this.zoomAt(this.canvasSize.w / 2, this.canvasSize.h / 2, f);
  }

  /** Shows the whole board again. */
  fit(): void {
    this.autoFit = true;
  }

  get zoomPercent(): number {
    return Math.round(this.view.scale * 100);
  }

  /** While dragging a part or wire near the edge of the canvas, slides the view that way. */
  private edgePan(): void {
    const d = this.drag, p = this.lastPointer;
    if (!p || (d?.kind !== 'move' && d?.kind !== 'wire') || this.autoFit) return;
    const r = this.canvas.getBoundingClientRect();
    const zone = 28, speed = 10;
    const dx = p.clientX - r.left < zone ? speed : p.clientX > r.right - zone ? -speed : 0;
    const dy = p.clientY - r.top < zone ? speed : p.clientY > r.bottom - zone ? -speed : 0;
    if (!dx && !dy) return;
    this.view = { ...this.view, ox: this.view.ox + dx, oy: this.view.oy + dy };
    this.pointerMove(p as PointerEvent); // the part under the cursor follows the pan
  }

  private get shownRuntime(): Runtime { return this.shown ?? this.runtime; }

  /** Lights the board with another runtime's signals, or goes back to the live ones with null. */
  preview(runtime: Runtime | null): void { this.shown = runtime; }

  load(circuit: Circuit, runtime: Runtime): void {
    this.shown = null;
    this.autoFit = true;
    this.circuit = circuit;
    this.runtime = runtime;
    this.history = [];
    this.future = [];
    this.clearSelection();
    this.drag = null;
  }

  get partCount(): number {
    return this.circuit.comps.filter((c) => !isPort(c.kind) && !isEdgePin(c.kind)).length;
  }

  // ---------- editing inside a chip ----------

  get inSub(): boolean { return this.parked.length > 0; }

  /** The circuit on the board right now (a chip's insides while editing one). */
  get current(): Circuit { return this.circuit; }

  /** Switches the board to another circuit (a chip's insides), keeping the current one to come back to. */
  enterSub(circuit: Circuit): void {
    this.parked.push({ circuit: this.circuit, runtime: this.runtime, history: this.history, future: this.future });
    this.load(circuit, new Runtime());
    this.settleSub();
  }

  /** Returns to the board we left. The caller says whether its undo history is still valid. */
  exitSub(keepHistory: boolean): void {
    const back = this.parked.pop();
    if (!back) return;
    this.load(back.circuit, back.runtime);
    if (keepHistory) {
      this.history = back.history;
      this.future = back.future;
    }
    this.onChange();
  }

  /** Re-evaluates a chip being edited, so its test inputs light the wires. */
  settleSub(): void {
    if (this.inSub) settle(this.circuit, this.runtime, { N: false, E: false, S: false, W: false, floor: false });
  }

  /** Adds a new input or output pin on the edge of the chip being edited. */
  addPin(kind: 'pinIn' | 'pinOut'): Comp | null {
    if (!this.inSub || pinOrder(this.circuit, kind).length >= 12) return null;
    let comp!: Comp;
    this.mutate(() => {
      comp = { id: this.circuit.nextId++, kind, x: 0, y: 0, name: nextPinName(this.circuit, kind) };
      [comp.x, comp.y] = clampPos(comp, 0, freePinY(this.circuit, kind));
      this.circuit.comps.push(comp);
      this.selectOnly([comp.id]);
    });
    this.onEvent('place');
    return comp;
  }

  /** Renames a chip pin (blank restores the next default name). */
  renamePin(id: number, name: string): void {
    const comp = this.circuit.comps.find((c) => c.id === id);
    if (!comp || !isEdgePin(comp.kind)) return;
    const clean = name.trim().toUpperCase().slice(0, 4);
    if (clean === comp.name) return;
    this.mutate(() => { comp.name = clean || nextPinName(this.circuit, comp.kind as 'pinIn' | 'pinOut'); });
  }

  /** A part's box in canvas CSS pixels (for placing overlays). */
  compRect(comp: Comp): { left: number; top: number; width: number; height: number } {
    const { w, h } = size(comp);
    const { scale, ox, oy } = this.view;
    return { left: ox + (comp.x - w / 2) * scale, top: oy + (comp.y - h / 2) * scale, width: w * scale, height: h * scale };
  }

  get canUndo() { return this.history.length > 0; }
  get canRedo() { return this.future.length > 0; }

  // ---------- selection ----------

  /** Ids of the selected parts (never ports). */
  selectedIds(): number[] {
    return this.circuit.comps.filter((c) => this.selected.has(c.id)).map((c) => c.id);
  }

  selectedComps(): Comp[] {
    return this.circuit.comps.filter((c) => this.selected.has(c.id));
  }

  private clearSelection(): void {
    this.selected.clear();
    this.selectedWire = null;
  }

  private selectOnly(ids: Iterable<number>): void {
    this.clearSelection();
    for (const id of ids) this.selected.add(id);
  }

  /** Pin counts a chip made from the current selection would have. */
  selectionChipShape(): ReturnType<typeof chipShape> {
    return chipShape(this.circuit, this.selectedIds());
  }

  /** Bounding box of the selection in canvas CSS pixels, for positioning a toolbar. */
  selectionRect(): { left: number; top: number; right: number; bottom: number } | null {
    const comps = this.selectedComps();
    if (!comps.length || this.drag?.kind === 'marquee') return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const c of comps) {
      const { w, h } = size(c);
      x0 = Math.min(x0, c.x - w / 2); y0 = Math.min(y0, c.y - h / 2);
      x1 = Math.max(x1, c.x + w / 2); y1 = Math.max(y1, c.y + h / 2);
    }
    const { scale, ox, oy } = this.view;
    return { left: ox + x0 * scale, top: oy + y0 * scale, right: ox + x1 * scale, bottom: oy + y1 * scale };
  }

  // ---------- editing ----------

  private snapshot(): string {
    return JSON.stringify(this.circuit);
  }

  private restore(json: string): void {
    const c = normalize(JSON.parse(json) as Circuit, getChip, !this.inSub);
    this.circuit.comps = c.comps;
    this.circuit.wires = c.wires;
    this.circuit.nextId = c.nextId;
    this.clearSelection();
    this.onChange();
  }

  private commit(before: string): void {
    this.history.push(before);
    if (this.history.length > 200) this.history.shift();
    this.future = [];
    this.onChange();
  }

  private mutate(fn: () => void): void {
    const before = this.snapshot();
    fn();
    this.commit(before);
  }

  undo(): void {
    const prev = this.history.pop();
    if (prev === undefined) return;
    this.future.push(this.snapshot());
    this.restore(prev);
  }

  redo(): void {
    const next = this.future.pop();
    if (next === undefined) return;
    this.history.push(this.snapshot());
    this.restore(next);
  }

  /** Swaps in a whole circuit (e.g. a loaded save) as one undoable step. */
  replaceWith(next: Circuit): void {
    const c = structuredClone(next);
    this.mutate(() => {
      this.circuit.comps = c.comps;
      this.circuit.wires = c.wires;
      this.circuit.nextId = c.nextId;
      this.clearSelection();
    });
  }

  clear(): void {
    if (this.partCount === 0 && this.circuit.wires.length === 0 && !this.circuit.comps.some((c) => isEdgePin(c.kind))) return;
    this.mutate(() => {
      for (const c of [...this.circuit.comps]) if (!isPort(c.kind) && !isEdgePin(c.kind)) removeComp(this.circuit, c.id);
      this.circuit.wires = [];
      this.clearSelection();
    });
    this.onEvent('remove');
  }

  deleteSelection(): boolean {
    const ids = this.selectedIds();
    if (ids.length) {
      this.mutate(() => { for (const id of ids) removeComp(this.circuit, id); });
    } else if (this.selectedWire) {
      const w = this.circuit.wires.find((x) => `${x.to.c}:${x.to.p}` === this.selectedWire);
      if (!w) return false;
      this.mutate(() => this.dropWire(w));
    } else {
      return false;
    }
    this.clearSelection();
    this.onEvent('remove');
    return true;
  }

  duplicateSelection(): boolean {
    const ids = this.selectedIds();
    if (!ids.length) return false;
    this.mutate(() => {
      const copies = duplicate(this.circuit, ids);
      for (const c of this.circuit.comps) {
        if (copies.includes(c.id)) [c.x, c.y] = clampPos(c, c.x, c.y);
      }
      this.selectOnly(copies);
    });
    this.onEvent('place');
    return true;
  }

  /** Collapses the selection into a chip. The caller registers `def` in the library. */
  makeChip(name: string, chipId: string, pinNames: { inputs?: string[]; outputs?: string[] }, register: (r: Extract<MakeChipResult, { ok: true }>) => void): MakeChipResult {
    const before = this.snapshot();
    const r = makeChip(this.circuit, this.selectedIds(), name, chipId, pinNames);
    if (!r.ok) return r;
    register(r); // the def must be known before the chip can be measured
    [r.instance.x, r.instance.y] = clampPos(r.instance, r.instance.x, r.instance.y);
    this.selectOnly([r.instance.id]);
    this.commit(before);
    this.onEvent('place');
    return r;
  }

  /** Unpacks every selected chip back into parts. */
  unpackSelection(): boolean {
    const chips = this.selectedComps().filter((c) => c.kind === 'chip');
    if (!chips.length) return false;
    this.mutate(() => {
      const added: number[] = [];
      for (const c of chips) added.push(...unpackChip(this.circuit, c.id));
      for (const c of this.circuit.comps) {
        if (added.includes(c.id)) [c.x, c.y] = clampPos(c, c.x, c.y);
      }
      this.selectOnly(added);
    });
    this.onEvent('place');
    return true;
  }

  private dropWire(w: Wire): void {
    this.circuit.wires = this.circuit.wires.filter((x) => x !== w);
  }

  /** Starts dragging a new part or chip out of the palette. Click (no drag) drops it in a free spot. */
  beginPlace(item: PlaceItem, e: PointerEvent): void {
    e.preventDefault();
    const [x, y] = this.toBoard(e);
    this.drag = { kind: 'place', item, x, y, over: false, startCX: e.clientX, startCY: e.clientY };
    const move = (ev: PointerEvent) => {
      if (this.drag?.kind !== 'place') return;
      const [bx, by] = this.toBoard(ev);
      this.drag.x = bx;
      this.drag.y = by;
      this.drag.over = this.overCanvas(ev);
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const d = this.drag;
      this.drag = null;
      if (d?.kind !== 'place') return;
      const clicked = Math.hypot(ev.clientX - d.startCX, ev.clientY - d.startCY) < 5;
      let pos: [number, number] | null = null;
      if (this.overCanvas(ev)) pos = clampPos(item, ...this.toBoard(ev));
      else if (clicked) pos = this.freeSpot(item);
      if (!pos) return;
      const [px, py] = pos;
      this.mutate(() => {
        if (item.kind === 'chip') addChip(this.circuit, item.chip, px, py);
        else addPart(this.circuit, item.kind, px, py);
        this.clearSelection(); // a new part isn't selected, so no toolbar pops up over it
      });
      this.onEvent('place');
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  private overCanvas(e: PointerEvent): boolean {
    const r = this.canvas.getBoundingClientRect();
    return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  }

  private freeSpot(item: Shape): [number, number] {
    const { w, h } = size(item);
    const overlaps = (x: number, y: number) => this.circuit.comps.some((c) => {
      const o = size(c);
      return Math.abs(c.x - x) < (o.w + w) / 2 + 24 && Math.abs(c.y - y) < (o.h + h) / 2 + 16;
    });
    for (let ring = 0; ring < 12; ring++) {
      for (let i = -ring; i <= ring; i++) {
        for (const [dx, dy] of [[i, -ring], [i, ring], [-ring, i], [ring, i]]) {
          const [x, y] = clampPos(item, BOARD_MIN.w / 2 + dx * 40, BOARD_MIN.h / 2 + dy * 30);
          if (!overlaps(x, y)) return [x, y];
        }
      }
    }
    return clampPos(item, BOARD_MIN.w / 2, BOARD_MIN.h / 2);
  }

  // ---------- hit testing ----------

  private toBoard(e: { clientX: number; clientY: number }): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [
      (e.clientX - r.left - this.view.ox) / this.view.scale,
      (e.clientY - r.top - this.view.oy) / this.view.scale,
    ];
  }

  private pinAt(x: number, y: number): Pin | null {
    const tol = Math.max(PIN_R + 5, 11 / this.view.scale);
    let best: Pin | null = null, bestD = tol;
    for (const c of this.circuit.comps) {
      for (const p of pinsOf(c)) {
        const d = Math.hypot(p.x - x, p.y - y);
        if (d < bestD) { best = p; bestD = d; }
      }
    }
    return best;
  }

  private compAt(x: number, y: number): Comp | null {
    for (let i = this.circuit.comps.length - 1; i >= 0; i--) {
      const c = this.circuit.comps[i];
      const { w, h } = size(c);
      if (Math.abs(x - c.x) <= w / 2 && Math.abs(y - c.y) <= h / 2) return c;
    }
    return null;
  }

  private findPin(ref: PinRef, io: IO): Pin | undefined {
    const comp = this.circuit.comps.find((c) => c.id === ref.c);
    return comp && pinsOf(comp).find((p) => p.io === io && p.p === ref.p);
  }

  /** Routed path of every wire, recomputed only when the layout changes. */
  private routed(): Map<string, Pt[]> {
    const key = JSON.stringify([this.circuit.comps.map((c) => [c.id, c.kind, c.chip, c.x, c.y]), this.circuit.wires]);
    if (key !== this.routeKey) {
      this.routeKey = key;
      this.routes = routeWires(this.circuit.comps, this.circuit.wires);
      this.joints = junctions(this.circuit.wires, this.routes);
    }
    return this.routes;
  }

  private pathOf(w: Wire): Pt[] | undefined {
    return this.routed().get(`${w.to.c}:${w.to.p}`);
  }

  private wireAt(x: number, y: number): Wire | null {
    const tol = Math.max(6, 8 / this.view.scale);
    for (const w of this.circuit.wires) {
      const pts = this.pathOf(w);
      if (pts && distToPath(pts, x, y) < tol) return w;
    }
    return null;
  }

  /** The output that drives whatever is at this spot: an output pin, the wire into an input pin, a wire, or all of a part's outputs. */
  private probeAt(x: number, y: number): void {
    const pin = this.pinAt(x, y);
    if (pin) {
      if (pin.io === 'out') return this.onProbe({ c: pin.comp.id, p: pin.p });
      const w = this.circuit.wires.find((q) => q.to.c === pin.comp.id && q.to.p === pin.p);
      if (w) this.onProbe(w.from);
      return;
    }
    const comp = this.compAt(x, y);
    if (comp && !isPort(comp.kind)) {
      for (const p of pinsOf(comp)) if (p.io === 'out') this.onProbe({ c: comp.id, p: p.p });
      return;
    }
    const wire = comp ? null : this.wireAt(x, y);
    if (wire) this.onProbe(wire.from);
  }

  private setHover(pin: Pin | null, comp: Comp | null, wire: Wire | null) {
    this.hoverPin = pin;
    this.hoverComp = comp;
    this.hoverWire = wire;
    this.canvas.style.cursor = this.probeMode
      ? pin || comp || wire ? 'pointer' : 'default'
      : pin
      ? 'crosshair'
      : comp && !isPort(comp.kind)
        ? comp.kind === 'switch' ? 'pointer' : 'grab'
        : wire ? 'pointer' : 'default';
  }

  // ---------- pointer handling ----------

  private pointerDown(e: PointerEvent): void {
    if (e.button === 1 || (e.button === 0 && e.altKey)) {
      e.preventDefault();
      this.canvas.setPointerCapture(e.pointerId);
      this.autoFit = false;
      this.drag = { kind: 'pan', cx: e.clientX, cy: e.clientY, ox: this.view.ox, oy: this.view.oy };
      this.canvas.style.cursor = 'grabbing';
      return;
    }
    if (e.button !== 0) return;
    const [x, y] = this.toBoard(e);
    if (this.probeMode) return this.probeAt(x, y);
    this.canvas.setPointerCapture(e.pointerId);
    const pin = this.pinAt(x, y);
    if (pin) {
      const snapshot = this.snapshot();
      if (pin.io === 'in') {
        // Grabbing a connected input picks its wire back up from the source.
        const key = `${pin.comp.id}:${pin.p}`;
        const existing = this.circuit.wires.find((w) => `${w.to.c}:${w.to.p}` === key);
        const src = existing && this.findPin(existing.from, 'out');
        if (existing && src) {
          this.dropWire(existing);
          this.drag = { kind: 'wire', from: src, x, y, snapshot, detached: true };
          return;
        }
      }
      this.drag = { kind: 'wire', from: pin, x, y, snapshot, detached: false };
      return;
    }

    const comp = this.compAt(x, y);
    if (comp && !isPort(comp.kind)) {
      this.selectedWire = null;
      if (e.shiftKey) {
        if (this.selected.has(comp.id)) this.selected.delete(comp.id);
        else this.selected.add(comp.id);
      } else if (!this.selected.has(comp.id)) {
        this.selectOnly([comp.id]);
      }
      const ids = this.selectedIds();
      this.drag = {
        kind: 'move', ids, startX: x, startY: y, moved: false, snapshot: this.snapshot(),
        origin: new Map(this.circuit.comps.filter((c) => ids.includes(c.id)).map((c) => [c.id, [c.x, c.y]])),
        clicked: comp, shift: e.shiftKey,
      };
      this.canvas.style.cursor = 'grabbing';
      return;
    }
    if (comp) return; // ports can't be selected or moved

    // Empty space (or a wire): start a box selection; a plain click picks the wire.
    const base = e.shiftKey ? new Set(this.selected) : new Set<number>();
    this.drag = { kind: 'marquee', x0: x, y0: y, x1: x, y1: y, base, wire: this.wireAt(x, y) };
    if (!e.shiftKey) this.clearSelection();
  }

  private pointerMove(e: PointerEvent): void {
    const [x, y] = this.toBoard(e);
    const d = this.drag;
    if (d) this.lastPointer = { clientX: e.clientX, clientY: e.clientY };
    if (d?.kind === 'pan') {
      this.view = { ...this.view, ox: d.ox + e.clientX - d.cx, oy: d.oy + e.clientY - d.cy };
      return;
    }
    if (d?.kind === 'move') {
      const dx = Math.round((x - d.startX) / 10) * 10, dy = Math.round((y - d.startY) / 10) * 10;
      for (const c of this.circuit.comps) {
        const o = d.origin.get(c.id);
        if (!o) continue;
        const [cx, ny] = clampPos(c, o[0] + dx, o[1] + dy);
        const nx = isEdgePin(c.kind) ? c.x : cx; // a chip's pins stay on their edge
        if (nx !== c.x || ny !== c.y) {
          c.x = nx;
          c.y = ny;
          d.moved = true;
        }
      }
      return;
    }
    if (d?.kind === 'wire') {
      d.x = x;
      d.y = y;
      const pin = this.pinAt(x, y);
      this.setHover(pin && this.compatible(d.from, pin) ? pin : null, null, null);
      return;
    }
    if (d?.kind === 'marquee') {
      d.x1 = x;
      d.y1 = y;
      const x0 = Math.min(d.x0, d.x1), x1 = Math.max(d.x0, d.x1);
      const y0 = Math.min(d.y0, d.y1), y1 = Math.max(d.y0, d.y1);
      this.selected = new Set(d.base);
      for (const c of this.circuit.comps) {
        if (isPort(c.kind)) continue;
        const { w, h } = size(c);
        if (c.x + w / 2 >= x0 && c.x - w / 2 <= x1 && c.y + h / 2 >= y0 && c.y - h / 2 <= y1) this.selected.add(c.id);
      }
      return;
    }
    if (d) return;
    const pin = this.pinAt(x, y);
    const comp = pin ? null : this.compAt(x, y);
    this.setHover(pin, comp, pin || comp ? null : this.wireAt(x, y));
  }

  private pointerUp(e: PointerEvent): void {
    const d = this.drag;
    if (d?.kind === 'place') return; // palette drops are finished by beginPlace's window listener
    this.drag = null;
    if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
    if (!d) return;
    if (d.kind === 'pan') {
      this.pointerMove(e);
      return;
    }
    if (d.kind === 'move') {
      if (d.moved) {
        this.commit(d.snapshot);
      } else if (!d.shift) {
        // A click (no drag) on one part of a group narrows the selection to it.
        this.selectOnly([d.clicked.id]);
        if (d.clicked.kind === 'switch' || d.clicked.kind === 'pinIn') {
          this.mutate(() => { d.clicked.on = !d.clicked.on; });
          this.onEvent('toggle');
        }
      }
    } else if (d.kind === 'wire') {
      const [x, y] = this.toBoard(e);
      const target = this.pinAt(x, y);
      if (target && this.compatible(d.from, target)) {
        const [out, inp] = d.from.io === 'out' ? [d.from, target] : [target, d.from];
        const replaced = this.circuit.wires.some((w) =>
          w.to.c === inp.comp.id && w.to.p === inp.p && !(w.from.c === out.comp.id && w.from.p === out.p));
        connect(this.circuit, { c: out.comp.id, p: out.p }, { c: inp.comp.id, p: inp.p });
        if (replaced) toast('That input takes one wire, so the old one was replaced. Use an OR gate to combine signals.');
        this.clearSelection();
        this.commit(d.snapshot);
        this.onEvent('connect');
      } else if (d.detached) {
        this.commit(d.snapshot); // dragged a wire off into empty space: it's deleted
        this.onEvent('remove');
      }
    } else if (d.kind === 'marquee') {
      const tiny = Math.hypot(d.x1 - d.x0, d.y1 - d.y0) * this.view.scale < 4;
      if (tiny && d.wire) {
        this.selectOnly([]);
        this.selectedWire = `${d.wire.to.c}:${d.wire.to.p}`;
      }
    }
    this.pointerMove(e);
  }

  private compatible(a: Pin, b: Pin): boolean {
    if (a.io === b.io || a.comp.id === b.comp.id) return false;
    return !(isEdgePin(a.comp.kind) && isEdgePin(b.comp.kind)); // an input can't pass straight to an output
  }

  // ---------- rendering ----------

  draw(time: number, running: boolean): void {
    const ctx = this.canvas.getContext('2d')!;
    const { w, h, dpr } = fitCanvas(this.canvas);
    const th = theme();
    this.canvasSize = { w, h };
    const board = layoutBoard(this.circuit.comps);
    const shell = shellOf(board);
    this.edgePan();
    // Fit the board to the canvas, unless the user has taken over (or a drag is in progress).
    if (this.autoFit && !this.drag) {
      const pad = 12;
      const scale = Math.min((w - pad * 2) / board.w, (h - pad * 2) / board.h);
      this.view = { scale, ox: (w - board.w * scale) / 2, oy: (h - board.h * scale) / 2 };
    }
    const { scale, ox, oy } = this.view;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * ox, dpr * oy);

    // Board with a dot grid; the inner outline suggests the robot's shell.
    ctx.fillStyle = th.boardBg;
    roundRect(ctx, 0, 0, board.w, board.h, 18);
    ctx.fill();
    ctx.fillStyle = th.boardDot;
    for (let gx = GRID; gx < board.w; gx += GRID) {
      for (let gy = GRID; gy < board.h; gy += GRID) ctx.fillRect(gx - 0.75, gy - 0.75, 1.5, 1.5);
    }
    ctx.strokeStyle = th.chipBorder;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 6]);
    roundRect(ctx, shell.x0, shell.y0, shell.x1 - shell.x0, shell.y1 - shell.y0, 14);
    ctx.stroke();
    ctx.setLineDash([]);

    this.drawWires(ctx, th, time, running);
    for (const c of this.circuit.comps) this.drawComp(ctx, th, c);
    this.drawHighlights(ctx, th, time);
    this.drawChipPreview(ctx, th, time);

    const d = this.drag;
    if (d?.kind === 'wire') {
      ctx.strokeStyle = th.select;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 5]);
      // Over a valid pin, preview the actual route; otherwise trail the cursor.
      if (this.hoverPin) tracePath(ctx, routePreview(this.circuit.comps, d.from, this.hoverPin));
      else looseCurve(ctx, d.from, d.x, d.y);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (d?.kind === 'place' && d.over) {
      const [px, py] = clampPos(d.item, d.x, d.y);
      ctx.globalAlpha = 0.6;
      this.drawComp(ctx, th, { id: -1, ...d.item, x: px, y: py, on: false });
      ctx.globalAlpha = 1;
    } else if (d?.kind === 'marquee') {
      const x = Math.min(d.x0, d.x1), y = Math.min(d.y0, d.y1);
      const w2 = Math.abs(d.x1 - d.x0), h2 = Math.abs(d.y1 - d.y0);
      ctx.fillStyle = th.select;
      ctx.globalAlpha = 0.08;
      ctx.fillRect(x, y, w2, h2);
      ctx.globalAlpha = 0.7;
      ctx.strokeStyle = th.select;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(x, y, w2, h2);
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }
  }

  private drawChipPreview(ctx: CanvasRenderingContext2D, th: Theme, time: number) {
    const pv = this.chipPreview;
    if (!pv) return;
    ctx.save();
    const pulse = (time * 1.4) % 1;
    const mark = (ref: PinRef, io: IO, label: string) => {
      const comp = this.circuit.comps.find((c) => c.id === ref.c);
      const pin = comp && pinsOf(comp).find((p) => p.io === io && p.p === ref.p);
      if (!pin) return;
      ctx.strokeStyle = th.select;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(pin.x, pin.y, PIN_R + 3, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1 - pulse;
      ctx.beginPath();
      ctx.arc(pin.x, pin.y, PIN_R + 4 + pulse * 10, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.font = `700 11px ${FONT}`;
      const w = ctx.measureText(label).width + 12, h = 17;
      const bx = io === 'in' ? pin.x - 12 - w : pin.x + 12;
      roundRect(ctx, bx, pin.y - h / 2, w, h, 5);
      ctx.fillStyle = th.select;
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, bx + w / 2, pin.y + 0.5);
    };
    pv.shape.inputPins.forEach((r, i) => mark(r, 'in', pv.inputs[i]));
    pv.shape.outputPins.forEach((r, i) => mark(r, 'out', pv.outputs[i]));
    ctx.restore();
  }

  private drawHighlights(ctx: CanvasRenderingContext2D, th: Theme, time: number) {
    if (!this.highlight.length) return;
    const pulse = (time * 1.4) % 1;
    for (const h of this.highlight) {
      const comp = this.circuit.comps.find((c) => c.kind === h.kind);
      const pin = comp && pinsOf(comp).find((p) => p.io === h.io && p.p === h.p);
      if (!pin) continue;
      ctx.strokeStyle = th.select;
      ctx.lineWidth = 2.5;
      ctx.globalAlpha = 1 - pulse;
      ctx.beginPath();
      ctx.arc(pin.x, pin.y, PIN_R + 4 + pulse * 16, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(pin.x, pin.y, PIN_R + 3, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  private drawWires(ctx: CanvasRenderingContext2D, th: Theme, time: number, running: boolean) {
    this.routed(); // refresh routes + junctions even when no wires remain
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    // Dead wires first so live ones always read on top at crossings.
    const wires = [...this.circuit.wires].sort((a, b) =>
      Number(this.shownRuntime.output(a.from.c, a.from.p)) - Number(this.shownRuntime.output(b.from.c, b.from.p)));
    for (const w of wires) {
      const pts = this.pathOf(w);
      if (!pts) continue;
      const on = this.shownRuntime.output(w.from.c, w.from.p);
      const selected = this.selectedWire === `${w.to.c}:${w.to.p}`;
      const hovered = this.hoverWire === w;

      tracePath(ctx, pts);
      if (selected || hovered) {
        ctx.strokeStyle = selected ? th.select : th.chipBorder;
        ctx.globalAlpha = selected ? 0.35 : 0.8;
        ctx.lineWidth = 9;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      if (on) {
        ctx.strokeStyle = th.signalSoft;
        ctx.lineWidth = 7;
        ctx.stroke();
      }
      ctx.strokeStyle = on ? th.signal : th.wireOff;
      ctx.lineWidth = on ? 2.75 : 2.25;
      ctx.stroke();

      // Pulses travel along live wires while the robot runs.
      if (on && running) {
        const len = pathLength(pts);
        const n = Math.max(1, Math.round(len / 70));
        ctx.fillStyle = th.dark ? '#ffd2c4' : '#ffffff';
        for (let i = 0; i < n; i++) {
          const p = pointAt(pts, (((time * 90) / len + i / n) % 1) * len);
          ctx.beginPath();
          ctx.arc(p.x, p.y, 1.6, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.lineCap = 'butt';

    // Dots where one output branches to several inputs.
    for (const j of this.joints) {
      ctx.fillStyle = this.shownRuntime.output(j.from.c, j.from.p) ? th.signal : th.wireOff;
      ctx.beginPath();
      ctx.arc(j.x, j.y, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawComp(ctx: CanvasRenderingContext2D, th: Theme, c: Comp) {
    const def = defOf(c);
    const { w, h } = size(c);
    const x = c.x - w / 2, y = c.y - h / 2;
    const port = isPort(c.kind);
    const chip = c.kind === 'chip';
    const missing = chip && def.inputs.length === 0 && def.outputs.length === 0 && def.label === 'MISSING CHIP';
    const selected = this.selected.has(c.id);
    const hovered = this.hoverComp === c && !port;
    const outs = this.shownRuntime.out.get(c.id) ?? [];

    if (!port) {
      ctx.fillStyle = th.shadow;
      roundRect(ctx, x, y + 2.5, w, h, 10);
      ctx.fill();
    }
    ctx.fillStyle = port ? th.port : th.chip;
    roundRect(ctx, x, y, w, h, port ? 17 : 10);
    ctx.fill();
    if (chip) {
      // A coloured cap marks custom chips.
      ctx.save();
      roundRect(ctx, x, y, w, h, 10);
      ctx.clip();
      ctx.fillStyle = missing ? '#d93a2b' : th.select;
      ctx.globalAlpha = 0.9;
      ctx.fillRect(x, y, w, 4);
      ctx.restore();
    }
    ctx.lineWidth = selected ? 2 : 1;
    ctx.strokeStyle = selected ? th.select : hovered ? th.inkFaint : th.chipBorder;
    if (missing && !selected) {
      ctx.strokeStyle = '#d93a2b';
      ctx.setLineDash([4, 3]);
    }
    roundRect(ctx, x, y, w, h, port ? 17 : 10);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (isEdgePin(c.kind)) {
      const isIn = c.kind === 'pinIn';
      const live = isIn ? outs[0] === true : this.inputOn(c.id, 0);
      ctx.fillStyle = live ? th.signal : th.inkFaint;
      ctx.globalAlpha = live ? 1 : 0.5;
      ctx.beginPath();
      ctx.arc(isIn ? x + 14 : x + w - 14, c.y, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = th.select;
      ctx.font = `700 9px ${FONT}`;
      ctx.textAlign = isIn ? 'left' : 'right';
      ctx.fillText(isIn ? 'IN' : 'OUT', isIn ? x + 24 : x + w - 24, c.y + 0.5);
      ctx.fillStyle = th.ink;
      ctx.font = `700 12px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText(c.name ?? '', isIn ? c.x + 20 : c.x - 14, c.y + 0.5);
    } else if (port) {
      const live = def.outputs.length
        ? outs[0] === true
        : this.inputOn(c.id, 0);
      // status lamp
      ctx.fillStyle = live ? th.signal : th.inkFaint;
      ctx.globalAlpha = live ? 1 : 0.5;
      ctx.beginPath();
      const side = PORT_LAYOUT[c.kind as keyof typeof PORT_LAYOUT].side;
      const [nx] = NORMAL[side];
      const lampX = nx > 0 ? x + 14 : nx < 0 ? x + w - 14 : x + 14;
      ctx.arc(lampX, c.y, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = th.ink;
      ctx.font = `600 10.5px ${FONT}`;
      const textX = nx < 0 ? c.x - 6 : c.x + 6;
      ctx.fillText(def.label, textX, c.y - 0.5);
    } else if (chip) {
      ctx.fillStyle = missing ? '#d93a2b' : th.ink;
      ctx.font = `700 10.5px ${FONT}`;
      const name = def.label.length > 13 ? def.label.slice(0, 12) + '…' : def.label;
      ctx.fillText(name, c.x, y + 15);
      ctx.font = `600 8.5px ${FONT}`;
      ctx.fillStyle = th.inkSoft;
      for (const p of pinsOf(c)) {
        ctx.textAlign = p.io === 'in' ? 'left' : 'right';
        const label = p.io === 'in' ? def.inputs[p.p] : def.outputs[p.p];
        ctx.fillText(label, p.x + (p.io === 'in' ? 9 : -9), p.y);
      }
      ctx.textAlign = 'center';
    } else if (c.kind === 'switch') {
      ctx.fillStyle = th.ink;
      ctx.font = `600 10px ${FONT}`;
      ctx.fillText(def.label, c.x - 10, c.y);
      const tw = 20, thh = 11, tx = c.x + 16, ty = c.y - thh / 2;
      ctx.fillStyle = c.on ? th.signal : th.wireOff;
      roundRect(ctx, tx, ty, tw, thh, thh / 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(c.on ? tx + tw - thh / 2 : tx + thh / 2, c.y, thh / 2 - 1.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (c.kind === 'clock') {
      ctx.fillStyle = th.ink;
      ctx.font = `600 10px ${FONT}`;
      ctx.fillText(def.label, c.x - 8, c.y);
      ctx.strokeStyle = outs[0] ? th.signal : th.inkSoft;
      ctx.lineWidth = 1.5;
      const sx = c.x + 16, sy = c.y;
      ctx.beginPath();
      ctx.moveTo(sx, sy + 4);
      ctx.lineTo(sx, sy - 4);
      ctx.lineTo(sx + 5, sy - 4);
      ctx.lineTo(sx + 5, sy + 4);
      ctx.lineTo(sx + 10, sy + 4);
      ctx.lineTo(sx + 10, sy - 4);
      ctx.stroke();
    } else {
      ctx.fillStyle = th.ink;
      ctx.font = `650 12px ${FONT}`;
      ctx.fillText(def.label, c.x, c.y + (c.kind === 'latch' ? -1 : 0));
      // pin names inside the body for multi-pin parts
      if (c.kind === 'latch') {
        ctx.font = `600 9px ${FONT}`;
        ctx.fillStyle = th.inkSoft;
        for (const p of pinsOf(c)) {
          ctx.textAlign = p.io === 'in' ? 'left' : 'right';
          const label = p.io === 'in' ? def.inputs[p.p] : def.outputs[p.p];
          ctx.fillText(label, p.x + (p.io === 'in' ? 9 : -9), p.y);
        }
        ctx.textAlign = 'center';
      }
    }

    for (const p of pinsOf(c)) {
      const on = p.io === 'out' ? outs[p.p] === true : this.inputOn(c.id, p.p);
      const hot = this.hoverPin && this.hoverPin.comp.id === c.id && this.hoverPin.io === p.io && this.hoverPin.p === p.p;
      ctx.beginPath();
      ctx.arc(p.x, p.y, hot ? PIN_R + 2 : PIN_R, 0, Math.PI * 2);
      ctx.fillStyle = on ? th.signal : th.chip;
      ctx.fill();
      ctx.lineWidth = 1.75;
      ctx.strokeStyle = hot ? th.select : on ? th.signal : th.inkFaint;
      ctx.stroke();
      if (p.io === 'out' && this.probes.some((q) => q.c === c.id && q.p === p.p)) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, PIN_R + 5, 0, Math.PI * 2);
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = th.select;
        ctx.stroke();
      }
    }
  }

  private inputOn(compId: number, pin: number): boolean {
    const w = this.circuit.wires.find((x) => x.to.c === compId && x.to.p === pin);
    return w ? this.shownRuntime.output(w.from.c, w.from.p) : false;
  }
}
