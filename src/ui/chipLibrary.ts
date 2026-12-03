// The custom chip library: the chip bar, making chips from a selection, the
// floating selection toolbar, and safe deletion.
import { setChips, type ChipDef, type Circuit } from '../sim/circuit';
import { usedChips } from '../sim/chips';
import type { SavedCircuit } from '../saves';
import type { CircuitEditor } from './circuitView';
import { toast } from './toast';

export interface ChipHost {
  /** The stored library, keyed by chip id. Mutated in place. */
  library: Record<string, ChipDef>;
  /** Every circuit that might use a chip: each level's board and every saved slot. */
  allCircuits(): { circuits: Circuit[]; slots: SavedCircuit[] };
  persist(): void;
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

  constructor(private readonly host: ChipHost, private readonly editor: CircuitEditor) {
    this.sync();
    $('chipForm').addEventListener('submit', (e) => {
      e.preventDefault();
      this.create();
    });
    this.dialog.querySelector('[data-close]')!.addEventListener('click', () => this.dialog.close());
    this.dialog.addEventListener('click', (e) => { if (e.target === this.dialog) this.dialog.close(); });
    this.selBar.querySelector('[data-act=chip]')!.addEventListener('click', () => this.openMake());
    this.selBar.querySelector('[data-act=unpack]')!.addEventListener('click', () => this.editor.unpackSelection());
    this.selBar.querySelector('[data-act=dup]')!.addEventListener('click', () => this.editor.duplicateSelection());
    this.selBar.querySelector('[data-act=del]')!.addEventListener('click', () => this.editor.deleteSelection());
  }

  /** Every chip a circuit needs, including chips nested inside them. */
  chipsFor(c: Circuit): ChipDef[] {
    return [...usedChips(c.comps)].map((id) => this.host.library[id]).filter((d): d is ChipDef => !!d);
  }

  /** Adds chips that arrived with a save or file, keeping existing ones. */
  merge(chips: ChipDef[] | undefined): void {
    if (!chips?.length) return;
    let added = 0;
    for (const d of chips) {
      if (this.host.library[d.id]) continue;
      this.host.library[d.id] = d;
      added++;
    }
    if (added) this.sync();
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
      b.title = `${d.name}: ${d.inputs.length} in, ${d.outputs.length} out. Drag onto the board or click to add. Right-click to delete.`;
      b.innerHTML = '<i></i><span></span>';
      b.querySelector('span')!.textContent = d.name;
      b.addEventListener('pointerdown', (e) => { if (e.button === 0) this.editor.beginPlace({ kind: 'chip', chip: d.id }, e); });
      b.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this.remove(d);
      });
      this.list.append(b);
    }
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
    this.dialog.showModal();
    this.nameInput.focus();
  }

  private create(): void {
    const name = this.nameInput.value.trim().replace(/\s+/g, ' ').slice(0, 24).toUpperCase();
    if (!name) return;
    const r = this.editor.makeChip(name, newId(), ({ def }) => {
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
