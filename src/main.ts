import './style.css';
import { checkLevel, isCustomLevel, newLevelId } from './customLevels';
import { LEVELS } from './levels';
import { KINDS, newCircuit, normalize, PALETTE, type ChipDef, type Circuit } from './sim/circuit';
import { Game } from './sim/game';
import type { LevelDef } from './sim/world';
import type { SavedCircuit } from './saves';
import { ChipLibrary } from './ui/chipLibrary';
import { CircuitEditor } from './ui/circuitView';
import { LevelEditor } from './ui/levelEditor';
import { initBackup } from './ui/backup';
import { initSaves } from './ui/savesDialog';
import { Workshop, type WorkshopProgress } from './ui/workshop';
import { isMuted, setMuted, sfx } from './ui/sound';
import { toast } from './ui/toast';
import { Tutorial } from './ui/tutorial';
import { celebrate, drawWorld, endCelebration } from './ui/worldView';

// ---------- persistence ----------

interface Best { ticks: number; parts: number }
interface Save {
  level: number;
  circuits: Record<string, Circuit>; // the working board for each level (autosaved)
  solved: Record<string, Best>;
  slots: Record<string, SavedCircuit[]>; // named saves for each level
  chips: Record<string, ChipDef>; // custom chip library, shared by every level
  custom: LevelDef[]; // levels the player made
  workshop: Record<string, WorkshopProgress>; // Workshop lessons: solved, and work in progress
  tutorialDone?: boolean;
}

const SAVE_KEY = 'wirework.v1';
function loadSave(): Save {
  try {
    const raw = JSON.parse(localStorage.getItem(SAVE_KEY) ?? '') as Partial<Save>;
    return {
      level: raw.level ?? 0,
      circuits: raw.circuits ?? {},
      solved: raw.solved ?? {},
      slots: raw.slots ?? {},
      chips: raw.chips ?? {},
      workshop: raw.workshop ?? {},
      custom: (Array.isArray(raw.custom) ? raw.custom : []).flatMap((l: unknown) => {
        try {
          const id = (l as { id?: unknown }).id;
          return typeof id === 'string' && /^custom-[\w-]{1,40}$/.test(id) ? [checkLevel(l, id)] : [];
        } catch {
          return []; // a damaged level is dropped rather than breaking the game
        }
      }),
      tutorialDone: raw.tutorialDone ?? false,
    };
  } catch {
    return { level: 0, circuits: {}, solved: {}, slots: {}, chips: {}, custom: [], workshop: {} };
  }
}
const save = loadSave();
let saveTimer = 0;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(save));
    } catch {
      toast('Couldn’t save: browser storage is full. Export circuits to files to keep them.', { error: true });
    }
  }, 150);
}

// ---------- DOM ----------

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const worldCanvas = $<HTMLCanvasElement>('world');
const circuitCanvas = $<HTMLCanvasElement>('circuit');
const runBtn = $<HTMLButtonElement>('runBtn');
const statusEl = $('status');
const undoBtn = $<HTMLButtonElement>('undoBtn');
const redoBtn = $<HTMLButtonElement>('redoBtn');
const levelsDialog = $<HTMLDialogElement>('levelsDialog');
const winDialog = $<HTMLDialogElement>('winDialog');

const editor = new CircuitEditor(circuitCanvas);
editor.onEvent = (e) => {
  if (e === 'place') sfx.place();
  else if (e === 'connect') sfx.connect();
  else if (e === 'remove') sfx.remove();
  else sfx.click();
};

// ---------- game state ----------

type Mode = 'ready' | 'running' | 'paused' | 'won';
/** Built-in levels, then the player's own. */
const levels = (): LevelDef[] => [...LEVELS, ...save.custom];
let levelIndex = Math.min(save.level, levels().length - 1);
let game!: Game;
let mode: Mode = 'ready';
let speed = 1;
let acc = 0;
let lastTickAt = 0;

const tickMs = () => 340 / speed;

function loadLevel(i: number) {
  levelIndex = i;
  save.level = i;
  const level = levels()[i];
  const stored = save.circuits[level.id];
  const circuit = stored ? normalize(stored) : newCircuit();
  save.circuits[level.id] = circuit;
  game = new Game(level, circuit);
  editor.load(circuit, game.rt);
  endCelebration();
  setMode('ready');
  tutorial.setEnabled(level.id === 'power-up' && !save.tutorialDone && !save.solved[level.id]);

  $('levelNum').textContent = String(i + 1);
  $('levelTitle').textContent = level.name;
  $('levelBrief').textContent = level.brief;
  $('levelHint').textContent = level.hint;
  ($('levelHint').parentElement as HTMLElement).hidden = !level.hint;
  ($('levelHint').parentElement as HTMLDetailsElement).open = false;
  persist();
  refreshEditButtons();
}

function setMode(m: Mode) {
  mode = m;
  const running = m === 'running';
  runBtn.classList.toggle('running', running);
  // SVG elements have no .hidden property, so toggle the attribute.
  document.getElementById('playIcon')!.toggleAttribute('hidden', running);
  document.getElementById('pauseIcon')!.toggleAttribute('hidden', !running);
  $('runLabel').textContent = running ? 'Pause' : m === 'paused' ? 'Resume' : 'Run';
  acc = 0;
}

function reset() {
  game.reset();
  endCelebration();
  setMode('ready');
}

function step() {
  if (mode === 'won') return;
  const w = game.world;
  const wasStalled = w.last === 'stall', doorsWere = w.doorsOpen;
  const result = game.tick();
  lastTickAt = performance.now();
  if (result === 'move') sfx.move();
  else if (result === 'bump') sfx.bump();
  else if (result === 'stall' && !wasStalled) sfx.stall();
  if (w.doorsOpen && !doorsWere) sfx.door();
  if (w.won) win();
}

function toggleRun() {
  if (mode === 'running') return setMode('paused');
  if (mode === 'won') reset();
  setMode('running');
  lastTickAt = performance.now();
  acc = tickMs(); // first tick fires immediately
}

function win() {
  setMode('won');
  sfx.win();
  celebrate(game.world, performance.now() / 1000);
  const level = levels()[levelIndex];
  const result = { ticks: game.ticks, parts: editor.partCount };
  const prev = save.solved[level.id];
  save.solved[level.id] = prev
    ? { ticks: Math.min(prev.ticks, result.ticks), parts: Math.min(prev.parts, result.parts) }
    : result;
  persist();
  $('winTicks').textContent = String(result.ticks);
  $('winParts').textContent = String(result.parts);
  $('winPartsLabel').textContent = result.parts === 1 ? 'part' : 'parts';
  const par = level.par;
  const met = par !== undefined && result.parts <= par;
  $('parBox').classList.toggle('met', met);
  const parLine = $('winPar');
  parLine.classList.toggle('met', met);
  parLine.textContent = par === undefined ? ''
    : met ? `★ At or under par (${par} part${par === 1 ? '' : 's'})`
    : `Par is ${par} part${par === 1 ? '' : 's'}. Can you trim it down?`;
  const last = levelIndex >= levels().length - 1;
  $('nextBtn').textContent = last ? 'Level list' : 'Next level';
  // Let the robot arrive and the confetti fly before the dialog appears.
  setTimeout(() => { if (mode === 'won') winDialog.showModal(); }, 1100);
}

function updateStatus() {
  const w = game.world;
  let cls = '', text: string;
  if (mode === 'won') { cls = 'won'; text = `Complete · ${game.ticks} ticks`; }
  else if (w.last === 'stall' && mode !== 'ready') { cls = 'warn'; text = 'Stalled: thrusters pulling two ways'; }
  else if (mode === 'running') { cls = 'running'; text = `Running · tick ${game.ticks}`; }
  else if (mode === 'paused') { text = `Paused · tick ${game.ticks}`; }
  else text = 'Ready';
  if (statusEl.dataset.text !== text || statusEl.className !== `status ${cls}`) {
    statusEl.className = `status ${cls}`;
    statusEl.querySelector('b')!.textContent = text;
    statusEl.dataset.text = text;
  }
}

function refreshEditButtons() {
  undoBtn.disabled = !editor.canUndo;
  redoBtn.disabled = !editor.canRedo;
  const n = editor.partCount;
  $('partCount').textContent = `${n} part${n === 1 ? '' : 's'}`;
}

editor.onChange = () => {
  // Edits apply live. When stopped, re-evaluate so the board reflects them at once.
  if (editor.inSub) {
    editor.settleSub();
    chips.edit.changed();
  }
  else if (mode !== 'running') game.preview();
  persist();
  refreshEditButtons();
};

// ---------- palette ----------

const palette = $('palette');
for (const kind of PALETTE) {
  const b = document.createElement('button');
  b.className = 'part';
  b.dataset.kind = kind;
  b.title = `${KINDS[kind].label}: ${KINDS[kind].desc} Drag onto the board or click to add.`;
  b.innerHTML = `<i></i>${KINDS[kind].label}`;
  b.addEventListener('pointerdown', (e) => editor.beginPlace({ kind }, e));
  palette.append(b);
}

// ---------- custom chips ----------
// Must be set up before any level loads: loading checks chip pins against the library.

const chips = new ChipLibrary({
  library: save.chips,
  allCircuits: () => ({
    circuits: [...Object.values(save.circuits), ...Object.values(save.workshop).flatMap((w) => (w.circuit ? [w.circuit] : []))],
    slots: Object.values(save.slots).flat(),
  }),
  persist,
  setEditing: (on) => {
    if (on && mode === 'running') setMode('paused');
    document.body.classList.toggle('chip-editing', on);
    for (const id of ['runBtn', 'stepBtn', 'resetBtn', 'levelsBtn', 'savesBtn', 'workshopBtn']) $<HTMLButtonElement>(id).disabled = on;
  },
}, editor);

new Workshop({ progress: save.workshop, library: save.chips, persist }, chips.edit, editor);
const backup = initBackup({
  library: save.chips,
  progress: save.workshop,
  mergeMany: (defs, circuits) => chips.mergeMany(defs, circuits),
  persist,
  busy: () => chips.edit.active,
});
chips.onExport = backup.exportChips;

// ---------- tutorial ----------

const tutorial = new Tutorial({
  circuit: () => game.circuit,
  running: () => mode === 'running' || mode === 'won',
  finish: () => {
    save.tutorialDone = true;
    persist();
  },
}, editor);

// ---------- sound ----------

function syncMute() {
  const m = isMuted();
  document.getElementById('soundOn')!.toggleAttribute('hidden', m);
  document.getElementById('soundOff')!.toggleAttribute('hidden', !m);
  $('muteBtn').setAttribute('aria-pressed', String(m));
}
function toggleMute() {
  setMuted(!isMuted());
  syncMute();
  sfx.click();
}
$('muteBtn').addEventListener('click', toggleMute);
syncMute();

// ---------- saves ----------

const saves = initSaves({
  level: () => levels()[levelIndex],
  levelNumber: () => levelIndex + 1,
  circuit: () => game.circuit,
  chipsFor: (c) => chips.chipsFor(c),
  slots: (id) => save.slots[id] ?? [],
  setSlots: (id, slots) => {
    save.slots[id] = slots;
    persist();
  },
  apply: (levelId, circuit, extra) => {
    circuit = chips.merge(extra, circuit);
    const i = levels().findIndex((l) => l.id === levelId);
    if (i >= 0 && i !== levelIndex) loadLevel(i);
    editor.replaceWith(circuit);
    reset();
  },
  undo: () => {
    editor.undo();
    reset();
  },
});
$('savesBtn').addEventListener('click', saves.open);

// ---------- controls ----------

runBtn.addEventListener('click', toggleRun);
$('stepBtn').addEventListener('click', () => { if (mode === 'running') setMode('paused'); step(); if (mode === 'ready') setMode('paused'); });
$('resetBtn').addEventListener('click', reset);
undoBtn.addEventListener('click', () => editor.undo());
redoBtn.addEventListener('click', () => editor.redo());
$('clearBtn').addEventListener('click', () => editor.clear());
$('zoomIn').addEventListener('click', () => editor.zoomBy(1.25));
$('zoomOut').addEventListener('click', () => editor.zoomBy(0.8));
$('zoomFit').addEventListener('click', () => editor.fit());

for (const b of document.querySelectorAll<HTMLButtonElement>('#speed button')) {
  b.addEventListener('click', () => {
    speed = Number(b.dataset.speed);
    for (const o of document.querySelectorAll('#speed button')) o.classList.toggle('on', o === b);
  });
}

function renderLevelList() {
  const list = $('levelList');
  list.replaceChildren();
  levels().forEach((level, i) => {
    const best = save.solved[level.id];
    const row = document.createElement('button');
    row.className = `level-row${best ? ' solved' : ''}${i === levelIndex ? ' current' : ''}`;
    row.innerHTML = `
      <span class="n">${best ? '✓' : i + 1}</span>
      <span><div class="t"></div><div class="d"></div></span>
      <span class="best">${best ? `${best.ticks} ticks<br>${best.parts} part${best.parts === 1 ? '' : 's'}${
        level.par !== undefined && best.parts <= level.par ? '<span class="star" title="At or under par">★</span>' : ''}` : ''}</span>`;
    row.querySelector('.t')!.textContent = level.name;
    // First sentence of the brief (the hint would give the answer away).
    const teaser = level.brief.match(/^.*?[.!?](\s|$)/)?.[0].trim() ?? level.brief;
    row.querySelector('.d')!.textContent = level.sandbox ? 'Free play' : teaser;
    row.addEventListener('click', () => { levelsDialog.close(); loadLevel(i); });
    if (!isCustomLevel(level)) return void list.append(row);
    // The player's own levels get an Edit button beside the row (a button can't sit inside a button).
    row.querySelector('.t')!.insertAdjacentHTML('beforeend', '<span class="tag">Yours</span>');
    const edit = document.createElement('button');
    edit.className = 'ghost-btn small edit-btn';
    edit.textContent = 'Edit';
    edit.addEventListener('click', () => { levelsDialog.close(); levelEditor.open(level); });
    const item = document.createElement('div');
    item.className = 'level-item';
    item.append(row, edit);
    list.append(item);
  });
}

// ---------- level editor ----------

const levelEditor = new LevelEditor({
  newId: () => newLevelId(new Set(levels().map((l) => l.id))),
  save: (level, play) => {
    const i = save.custom.findIndex((l) => l.id === level.id);
    if (i < 0) save.custom.push(level);
    else {
      // A changed map means an old best time no longer means anything.
      if (JSON.stringify([save.custom[i].map, save.custom[i].sandbox]) !== JSON.stringify([level.map, level.sandbox])) delete save.solved[level.id];
      save.custom[i] = level;
    }
    persist();
    const index = levels().findIndex((l) => l.id === level.id);
    if (play) loadLevel(index);
    else if (index === levelIndex) loadLevel(index); // the current level was edited: show the new room
    toast(`Saved “${level.name}”`, play ? undefined : { action: 'Play', onAction: () => loadLevel(levels().findIndex((l) => l.id === level.id)) });
  },
  remove: (id) => {
    const level = save.custom.find((l) => l.id === id);
    if (!level) return;
    const kept = { circuit: save.circuits[id], slots: save.slots[id], solved: save.solved[id] };
    if (levels()[levelIndex].id === id) loadLevel(0);
    save.custom = save.custom.filter((l) => l.id !== id);
    delete save.circuits[id];
    delete save.slots[id];
    delete save.solved[id];
    levelIndex = Math.min(levelIndex, levels().length - 1);
    persist();
    toast(`Deleted “${level.name}”`, {
      action: 'Undo',
      onAction: () => {
        save.custom.push(level);
        if (kept.circuit) save.circuits[id] = kept.circuit;
        if (kept.slots) save.slots[id] = kept.slots;
        if (kept.solved) save.solved[id] = kept.solved;
        persist();
      },
    });
  },
});
$('newLevelBtn').addEventListener('click', () => { levelsDialog.close(); levelEditor.open(); });

$('levelsBtn').addEventListener('click', () => { renderLevelList(); levelsDialog.showModal(); });
levelsDialog.querySelector('[data-close]')!.addEventListener('click', () => levelsDialog.close());
levelsDialog.addEventListener('click', (e) => { if (e.target === levelsDialog) levelsDialog.close(); });

$('stayBtn').addEventListener('click', () => winDialog.close());
$('nextBtn').addEventListener('click', () => {
  winDialog.close();
  if (levelIndex < levels().length - 1) loadLevel(levelIndex + 1);
  else { renderLevelList(); levelsDialog.showModal(); }
});

window.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return;
  if ((e.target as HTMLElement).closest('input, textarea')) return;
  const mod = e.ctrlKey || e.metaKey;
  if (chips.edit.active && (e.key === ' ' || e.key === 'ArrowRight' || (!mod && (e.key === 'r' || e.key === 'm')) || (mod && e.key.toLowerCase() === 's'))) {
    if (e.key === ' ' || mod) e.preventDefault();
    return; // the robot and saves are locked while a chip is open
  }
  if (mod && e.key.toLowerCase() === 'd') {
    e.preventDefault();
    editor.duplicateSelection();
  } else if (mod && e.key.toLowerCase() === 'g') {
    e.preventDefault();
    chips.openMake();
  } else if (mod && e.key.toLowerCase() === 's') {
    e.preventDefault();
    saves.open();
  } else if (mod && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    e.shiftKey ? editor.redo() : editor.undo();
  } else if (mod && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    editor.redo();
  } else if (e.key === ' ') {
    e.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur();
    toggleRun();
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    $('stepBtn').click();
  } else if (e.key === 'r' && !mod) {
    reset();
  } else if (e.key === 'm' && !mod) {
    toggleMute();
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    if (editor.deleteSelection()) e.preventDefault();
  }
});

// ---------- main loop ----------

let prevFrame = performance.now();
function frame(now: number) {
  const dt = Math.min(100, now - prevFrame);
  prevFrame = now;

  if (mode === 'running') {
    acc += dt;
    while (acc >= tickMs() && mode === 'running') {
      acc -= tickMs();
      step();
    }
  }

  const anim = Math.min(1, (now - lastTickAt) / Math.min(tickMs() * 0.85, 260));
  const time = now / 1000;
  drawWorld(worldCanvas, game.world, anim, time);
  editor.draw(time, mode === 'running');
  updateStatus();
  tutorial.update();
  chips.updateSelectionBar(circuitCanvas);
  requestAnimationFrame(frame);
}

loadLevel(levelIndex);
requestAnimationFrame(frame);
