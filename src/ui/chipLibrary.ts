// The custom chip library: the chip bar, making chips from a selection, the
// floating selection toolbar, and safe deletion.
import { setChips, type ChipDef, type Circuit } from '../sim/circuit';
import { MAX_PIN_NAME, planChipImport, renameChipRefs, usedChips } from '../sim/chips';
import type { SavedCircuit } from '../saves';
import type { CircuitEditor } from './circuitView';
import { ChipEditor } from './chipEditor';
import { toast } from './toast';

export interface ChipHost {
  /** The stored library, keyed by chip id. Mutated in place. */
  library: Record<string, ChipDef>;
  /** Every circuit that might use a chip: each level's board and every saved slot. */
  allCircuits(): { circuits: Circuit[]; slots: SavedCircuit[] };
  persist(): void;
  /** Chip editing started or stopped: pause the robot and lock the room controls. */
  setEditing(active: boolean): void;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const newId = () => `chip-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

export class ChipLibrary {
  private readonly bar = $('chipBar');
  private readonly list = $('chipList');
  private readonly selBar = $('selBar');
  private readonly dialog = $<HTMLDialogElement>('chipDialog');
  private readonly nameInput = $<HTMLInputElement>('chipName');
  private readonly shape = $('chipShape');
  private readonly pinBox = $('chipPins');
  readonly edit: ChipEditor;
  /** Set by the host: writes the given chips (and the chips they use) to a file. */
  onExport: (ids: string[]) => void = () => {};
  private menu: HTMLElement | null = null;

  constructor(private readonly host: ChipHost, private readonly editor: CircuitEditor) {
    this.edit = new ChipEditor(host, editor);
    this.edit.onActive = (on) => host.setEditing(on);
    this.edit.onLibraryChanged = () => this.sync();
    this.sync();
    $('chipForm').addEventListener('submit', (e) => {
      e.preventDefault();
      this.create();
    });
    this.dialog.querySelector('[data-close]')!.addEventListener('click', () => this.dialog.close());
    this.dialog.addEventListener('close', () => { this.editor.chipPreview = null; });
    this.dialog.addEventListener('click', (e) => { if (e.target === this.dialog) this.dialog.close(); });
    $('chipExportAll').addEventListener('click', () => this.onExport(Object.keys(this.host.library)));
    window.addEventListener('pointerdown', (e) => { if (!(e.target as Element).closest?.('.chip-menu')) this.closeMenu(); }, true);
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape') this.closeMenu(); });
    this.selBar.querySelector('[data-act=chip]')!.addEventListener('click', () => this.openMake());
    this.selBar.querySelector('[data-act=edit]')!.addEventListener('click', () => {
      const chip = this.editor.selectedComps().find((c) => c.kind === 'chip');
      if (chip?.chip) this.edit.open(chip.chip);
    });
    this.selBar.querySelector('[data-act=unpack]')!.addEventListener('click', () => this.editor.unpackSelection());
    this.selBar.querySelector('[data-act=dup]')!.addEventListener('click', () => this.editor.duplicateSelection());
    this.selBar.querySelector('[data-act=del]')!.addEventListener('click', () => this.editor.deleteSelection());
  }

  /** Every chip a circuit needs, including chips nested inside them. */
  chipsFor(c: Circuit): ChipDef[] {
    return [...usedChips(c.comps)].map((id) => this.host.library[id]).filter((d): d is ChipDef => !!d);
  }

  /**
   * Adds chips that arrived with a save or file. A chip that matches one you
   * already have is reused; one whose id is taken by a different (since edited)
   * chip is added as a copy. Returns the circuit pointed at the right chips.
   */
  merge(chips: ChipDef[] | undefined, circuit: Circuit): Circuit {
    return this.mergeMany(chips, [circuit])[0];
  }

  /** Like merge, for several circuits that arrived together (they all follow the same renames). */
  mergeMany(chips: ChipDef[] | undefined, circuits: Circuit[]): Circuit[] {
    if (!chips?.length) return circuits;
    const { add, rename } = planChipImport(this.host.library, chips, newId);
    for (const d of add) this.host.library[d.id] = d;
    if (add.length) this.sync();
    const copies = add.filter((d) => [...rename.values()].includes(d.id));
    if (copies.length) {
      toast(`This file’s ${copies.map((d) => `“${d.name}”`).join(', ')} differs from your chip of the same name, so it was added as a separate chip.`);
    }
    return rename.size ? circuits.map((c) => ({ ...c, comps: renameChipRefs(c.comps, rename) })) : circuits;
  }

  /** Pushes the library to the simulator and redraws the chip bar. */
  sync(): void {
    setChips(Object.values(this.host.library));
    this.host.persist();
    const defs = Object.values(this.host.library).sort((a, b) => a.name.localeCompare(b.name));
    this.bar.hidden = defs.length === 0;
    this.list.replaceChildren();
    for (const d of defs) {
      const b = document.createElement('button');
      b.className = 'part chip-part';
      b.title = `${d.name}: ${d.inputs.length} in, ${d.outputs.length} out. Drag onto the board or click to add. Right-click for more.`;
      b.innerHTML = '<i></i><span></span>';
      b.querySelector('span')!.textContent = d.name;
      b.title += ' Double-click to edit.';
      b.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        if (!this.edit.canPlace(d.id)) {
          toast('A chip can’t be placed inside itself.', { error: true });
          return;
        }
        this.editor.beginPlace({ kind: 'chip', chip: d.id }, e);
      });
      b.addEventListener('dblclick', () => this.edit.open(d.id));
      b.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this.openMenu(d, e.clientX, e.clientY);
      });
      this.list.append(b);
    }
  }

  private closeMenu(): void {
    this.menu?.remove();
    this.menu = null;
  }

  /** The right-click menu for a chip in the bar. */
  private openMenu(def: ChipDef, x: number, y: number): void {
    this.closeMenu();
    const menu = document.createElement('div');
    menu.className = 'chip-menu';
    menu.setAttribute('role', 'menu');
    const item = (label: string, run: () => void, danger = false) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.setAttribute('role', 'menuitem');
      if (danger) b.className = 'danger';
      b.addEventListener('click', () => { this.closeMenu(); run(); });
      menu.append(b);
    };
    item('Edit', () => this.edit.open(def.id));
    item('Export to file', () => this.onExport([def.id]));
    item('Delete', () => this.remove(def), true);
    document.body.append(menu);
    menu.style.left = `${Math.max(4, Math.min(innerWidth - menu.offsetWidth - 4, x))}px`;
    menu.style.top = `${Math.max(4, Math.min(innerHeight - menu.offsetHeight - 4, y))}px`;
    this.menu = menu;
    (menu.firstElementChild as HTMLElement).focus();
  }

  /** Positions the floating toolbar over the current selection (call every frame). */
  updateSelectionBar(canvas: HTMLCanvasElement): void {
    const rect = this.editor.selectionRect();
    if (!rect) {
      this.selBar.hidden = true;
      return;
    }
    const comps = this.editor.selectedComps();
    const hasChip = comps.some((c) => c.kind === 'chip');
    (this.selBar.querySelector('[data-act=edit]') as HTMLElement).hidden =
      this.editor.inSub || comps.filter((c) => c.kind === 'chip').length !== 1;
    (this.selBar.querySelector('[data-act=unpack]') as HTMLElement).hidden = !hasChip;
    const label = this.selBar.querySelector('.count') as HTMLElement;
    const text = `${comps.length} selected`;
    if (label.textContent !== text) label.textContent = text;
    this.selBar.hidden = false;
    const panel = this.selBar.offsetParent as HTMLElement | null;
    if (!panel) return;
    const pr = panel.getBoundingClientRect(), cr = canvas.getBoundingClientRect();
    const w = this.selBar.offsetWidth, h = this.selBar.offsetHeight;
    const cx = cr.left - pr.left + (rect.left + rect.right) / 2;
    let top = cr.top - pr.top + rect.top - h - 10;
    if (top < cr.top - pr.top + 4) top = cr.top - pr.top + rect.bottom + 10; // no room above: go below
    this.selBar.style.left = `${Math.max(8, Math.min(pr.width - w - 8, cx - w / 2))}px`;
    this.selBar.style.top = `${top}px`;
  }

  openMake(): void {
    const ids = this.editor.selectedIds();
    if (!ids.length) return;
    const s = this.editor.selectionChipShape();
    const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
    this.shape.textContent = `${plural(s.parts, 'part')} → ${plural(s.inputs, 'input')}, ${plural(s.outputs, 'output')}`;
    this.nameInput.value = '';
    this.pinBox.replaceChildren(
      this.pinColumn('Inputs', s.inputs, (i) => String.fromCharCode(65 + i), s.inputInfo),
      this.pinColumn('Outputs', s.outputs, (i) => String(i + 1), s.outputInfo),
    );
    this.updatePreview(s);
    this.dialog.showModal();
    this.nameInput.focus();
  }

  /** Shows the pins on the board, labelled with the names typed so far (or the defaults). */
  private updatePreview(shape = this.editor.selectionChipShape()): void {
    const names = (col: number, dflt: (i: number) => string) =>
      [...this.pinBox.querySelectorAll('.pin-col')[col].querySelectorAll('input')]
        .map((inp, i) => inp.value.trim().toUpperCase() || dflt(i));
    this.editor.chipPreview = {
      shape,
      inputs: names(0, (i) => String.fromCharCode(65 + i)),
      outputs: names(1, (i) => String(i + 1)),
    };
  }

  private pinColumn(title: string, n: number, dflt: (i: number) => string, info: string[]): HTMLElement {
    const col = document.createElement('div');
    col.className = 'pin-col';
    const h = document.createElement('div');
    h.className = 'pin-col-title';
    h.textContent = title;
    col.append(h);
    for (let i = 0; i < n; i++) {
      const row = document.createElement('label');
      row.className = 'pin-row';
      const note = document.createElement('span');
      note.textContent = info[i];
      const input = document.createElement('input');
      input.type = 'text';
      input.maxLength = MAX_PIN_NAME;
      input.placeholder = dflt(i);
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.setAttribute('aria-label', `${title.slice(0, -1)} ${i + 1} name`);
      input.addEventListener('input', () => this.updatePreview());
      row.append(input, note);
      col.append(row);
    }
    return col;
  }

  private create(): void {
    const name = this.nameInput.value.trim().replace(/\s+/g, ' ').slice(0, 24).toUpperCase();
    if (!name) return;
    const [ins, outs] = [...this.pinBox.querySelectorAll('.pin-col')].map((col) =>
      [...col.querySelectorAll('input')].map((i) => i.value));
    const r = this.editor.makeChip(name, newId(), { inputs: ins, outputs: outs }, ({ def }) => {
      this.host.library[def.id] = def;
      this.sync();
    });
    this.dialog.close();
    if (!r.ok) {
      toast(r.error, { error: true });
      return;
    }
    toast(`Made chip “${name}”. It’s in the chip bar for every level.`);
  }

  private remove(def: ChipDef): void {
    if (this.edit.active) {
      toast('Finish editing the chip first.', { error: true });
      return;
    }
    const { circuits, slots } = this.host.allCircuits();
    const users = circuits.filter((c) => usedChips(c.comps).has(def.id)).length
      + slots.filter((s) => usedChips(s.circuit.comps).has(def.id)).length
      + Object.values(this.host.library).filter((d) => d.id !== def.id && usedChips(d.body.comps).has(def.id)).length;
    if (users) {
      toast(`“${def.name}” is still used in ${users} place${users === 1 ? '' : 's'} (boards, saves or other chips).`, { error: true });
      return;
    }
    delete this.host.library[def.id];
    this.sync();
    toast(`Deleted chip “${def.name}”`, {
      action: 'Undo',
      onAction: () => {
        this.host.library[def.id] = def;
        this.sync();
      },
    });
  }
}
