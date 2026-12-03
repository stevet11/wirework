// The "Saves" dialog: named saves per level, plus file export/import.
import type { LevelDef } from '../sim/world';
import { isPort, type ChipDef, type Circuit } from '../sim/circuit';
import { cleanName, fileName, fromFile, SaveError, toFile, type SavedCircuit } from '../saves';
import { toast } from './toast';

export interface SavesHost {
  level(): LevelDef;
  levelNumber(): number;
  circuit(): Circuit;
  /** Definitions of every chip a circuit uses, to bundle with it. */
  chipsFor(circuit: Circuit): ChipDef[];
  slots(levelId: string): SavedCircuit[];
  setSlots(levelId: string, slots: SavedCircuit[]): void;
  /** Loads a circuit onto the board (switching level if needed) as an undoable step. */
  apply(levelId: string, circuit: Circuit, chips?: ChipDef[]): void;
  undo(): void;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export function initSaves(host: SavesHost): { open: () => void } {
  const dialog = $<HTMLDialogElement>('savesDialog');
  const form = $<HTMLFormElement>('saveForm');
  const nameInput = $<HTMLInputElement>('saveName');
  const saveBtn = $<HTMLButtonElement>('saveBtn');
  const list = $('slotList');
  const fileInput = $<HTMLInputElement>('importInput');

  const parts = (c: Circuit) => c.comps.filter((x) => !isPort(x.kind)).length;
  const when = (t: number) =>
    new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

  function open() {
    const level = host.level();
    $('savesLevel').textContent = `Level ${host.levelNumber()} · ${level.name}`;
    nameInput.value = '';
    render();
    syncButton();
    dialog.showModal();
    nameInput.focus();
  }

  function syncButton() {
    const name = cleanName(nameInput.value);
    const exists = host.slots(host.level().id).some((s) => s.name.toLowerCase() === name.toLowerCase());
    saveBtn.textContent = exists ? 'Replace' : 'Save';
    saveBtn.disabled = !name;
  }

  function render() {
    const levelId = host.level().id;
    const slots = host.slots(levelId);
    list.replaceChildren();
    if (!slots.length) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = 'No saves for this level yet. Name the current circuit above to keep a copy.';
      list.append(empty);
      return;
    }
    for (const slot of [...slots].sort((a, b) => b.savedAt - a.savedAt)) {
      const row = document.createElement('div');
      row.className = 'slot';
      row.innerHTML = `
        <div class="info"><div class="name"></div><div class="meta"></div></div>
        <button class="ghost-btn small" data-act="load">Load</button>
        <button class="icon-btn small" data-act="export" title="Export to file">
          <svg viewBox="0 0 20 20"><path d="M10 3.5v9M6.5 9l3.5 3.5L13.5 9M4.5 15.5h11"/></svg>
        </button>
        <button class="icon-btn small" data-act="delete" title="Delete">
          <svg viewBox="0 0 20 20"><path d="M5 6h10M8 6V4.5h4V6M6.5 6l.7 9.5h5.6l.7-9.5"/></svg>
        </button>`;
      row.querySelector('.name')!.textContent = slot.name;
      const n = parts(slot.circuit);
      row.querySelector('.meta')!.textContent = `${n} part${n === 1 ? '' : 's'} · ${when(slot.savedAt)}`;
      row.querySelector('[data-act=load]')!.addEventListener('click', () => {
        dialog.close();
        host.apply(levelId, slot.circuit, slot.chips);
        toast(`Loaded “${slot.name}”`, { action: 'Undo', onAction: host.undo });
      });
      row.querySelector('[data-act=export]')!.addEventListener('click', () => download(slot));
      row.querySelector('[data-act=delete]')!.addEventListener('click', () => {
        const before = host.slots(levelId);
        host.setSlots(levelId, before.filter((s) => s !== slot));
        render();
        syncButton();
        toast(`Deleted “${slot.name}”`, {
          action: 'Undo',
          onAction: () => { host.setSlots(levelId, before); if (dialog.open) { render(); syncButton(); } },
        });
      });
      list.append(row);
    }
  }

  nameInput.addEventListener('input', syncButton);

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = cleanName(nameInput.value);
    if (!name) return;
    const levelId = host.level().id;
    const circuit = structuredClone(host.circuit());
    const chips = host.chipsFor(circuit);
    const slot: SavedCircuit = { name, level: levelId, savedAt: Date.now(), circuit, ...(chips.length ? { chips } : {}) };
    const others = host.slots(levelId).filter((s) => s.name.toLowerCase() !== name.toLowerCase());
    const replaced = others.length < host.slots(levelId).length;
    host.setSlots(levelId, [...others, slot]);
    nameInput.value = '';
    render();
    syncButton();
    toast(replaced ? `Replaced “${name}”` : `Saved “${name}”`);
  });

  $('exportBtn').addEventListener('click', () => {
    const level = host.level();
    const chips = host.chipsFor(host.circuit());
    download({
      name: cleanName(nameInput.value) || level.name,
      level: level.id,
      savedAt: Date.now(),
      circuit: host.circuit(),
      ...(chips.length ? { chips } : {}),
    });
  });

  $('importBtn').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    try {
      if (file.size > 2_000_000) throw new SaveError('That file is too large to be a circuit.');
      const loaded = fromFile(await file.text());
      dialog.close();
      host.apply(loaded.level, loaded.circuit, loaded.chips);
      toast(`Imported “${loaded.name}”`, { action: 'Undo', onAction: host.undo });
    } catch (err) {
      toast(err instanceof SaveError ? err.message : 'Couldn’t read that file.', { error: true });
    }
  });

  dialog.querySelector('[data-close]')!.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });

  return { open };
}

function download(save: SavedCircuit) {
  const url = URL.createObjectURL(new Blob([toFile(save)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName(save);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast(`Exported “${save.name}”`);
}
