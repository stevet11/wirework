// Backups: chips and Workshop progress to and from files. Every entry point (the chip bar,
// the Workshop, the Saves dialog) exports and imports the same file format.
import { applyBackup, buildBackup, type BackupTarget } from '../backup';
import { fromBackupFile, SaveError, toBackupFile } from '../saves';
import { toast } from './toast';

export interface BackupHost extends BackupTarget {
  /** True while a chip or lesson is open on the board (importing then would fight the editor). */
  busy(): boolean;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const MAX_BYTES = 4_000_000;

export function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const stamp = () => new Date().toISOString().slice(0, 10);
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'chip';

export function initBackup(host: BackupHost): { exportChips: (ids: string[]) => void } {
  const input = $<HTMLInputElement>('backupInput');
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

  function exportChips(ids: string[]): void {
    const b = buildBackup(host, { chips: ids });
    if (!b.chips.length) return void toast('There are no chips to export yet.', { error: true });
    const single = ids.length === 1 && host.library[ids[0]];
    download(single ? `${slug(single.name)}.chip.wirework.json` : `wirework-chips-${stamp()}.json`, toBackupFile(b));
    toast(single ? `Exported chip “${single.name}”${b.chips.length > 1 ? ` and the ${plural(b.chips.length - 1, 'chip')} it uses` : ''}.` : `Exported ${plural(b.chips.length, 'chip')}.`);
  }

  function exportWorkshop(): void {
    const b = buildBackup(host, { workshop: true });
    const n = Object.keys(b.workshop).length;
    if (!n) return void toast('There’s no Workshop progress to export yet.', { error: true });
    download(`wirework-workshop-${stamp()}.json`, toBackupFile(b));
    toast(`Exported ${plural(n, 'lesson')} of progress.`);
  }

  function exportAll(): void {
    const b = buildBackup(host, { chips: Object.keys(host.library), workshop: true });
    const n = Object.keys(b.workshop).length;
    if (!b.chips.length && !n) return void toast('There’s nothing to back up yet.', { error: true });
    download(`wirework-backup-${stamp()}.json`, toBackupFile(b));
    toast(`Backed up ${plural(b.chips.length, 'chip')} and ${plural(n, 'lesson')} of progress.`);
  }

  function pick(): void {
    if (host.busy()) return void toast('Close the chip or lesson you are editing first.', { error: true });
    input.click();
  }

  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      if (host.busy()) throw new SaveError('Close the chip or lesson you are editing first.');
      if (file.size > MAX_BYTES) throw new SaveError('That file is too large to be a backup.');
      const message = applyBackup(host, fromBackupFile(await file.text()));
      document.querySelectorAll<HTMLDialogElement>('dialog[open]').forEach((d) => d.close());
      toast(`Imported: ${message}.`);
    } catch (err) {
      toast(err instanceof SaveError ? err.message : 'Couldn’t read that file.', { error: true });
    }
  });

  $('chipImport').addEventListener('click', pick);
  $('workshopImport').addEventListener('click', pick);
  $('backupRestore').addEventListener('click', pick);
  $('workshopExport').addEventListener('click', exportWorkshop);
  $('backupAll').addEventListener('click', exportAll);
  return { exportChips };
}
