import './style.css';
import { LEVELS } from './levels';
import { KINDS, newCircuit, normalize, PALETTE, type Circuit } from './sim/circuit';
import { Game } from './sim/game';
import type { SavedCircuit } from './saves';
import { CircuitEditor } from './ui/circuitView';
import { initSaves } from './ui/savesDialog';
import { toast } from './ui/toast';
import { drawWorld } from './ui/worldView';

// ---------- persistence ----------

interface Best { ticks: number; parts: number }
interface Save {
  level: number;
  circuits: Record<string, Circuit>; // the working board for each level (autosaved)
  solved: Record<string, Best>;
  slots: Record<string, SavedCircuit[]>; // named saves for each level
}

const SAVE_KEY = 'wirework.v1';
function loadSave(): Save {
  try {
    const raw = JSON.parse(localStorage.getItem(SAVE_KEY) ?? '') as Partial<Save>;
    return { level: raw.level ?? 0, circuits: raw.circuits ?? {}, solved: raw.solved ?? {}, slots: raw.slots ?? {} };
  } catch {
    return { level: 0, circuits: {}, solved: {}, slots: {} };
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
const savesDialog = $<HTMLDialogElement>('savesDialog');

const editor = new CircuitEditor(circuitCanvas);

// ---------- game state ----------

type Mode = 'ready' | 'running' | 'paused' | 'won';
let levelIndex = Math.min(save.level, LEVELS.length - 1);
let game!: Game;
let mode: Mode = 'ready';
let speed = 1;
let acc = 0;
let lastTickAt = 0;

const tickMs = () => 340 / speed;

function loadLevel(i: number) {
  levelIndex = i;
  save.level = i;
  const level = LEVELS[i];
  const stored = save.circuits[level.id];
  const circuit = stored ? normalize(stored) : newCircuit();
  save.circuits[level.id] = circuit;
  game = new Game(level, circuit);
  editor.load(circuit, game.rt);
  setMode('ready');

  $('levelNum').textContent = String(i + 1);
  $('levelTitle').textContent = level.name;
  $('levelBrief').textContent = level.brief;
  $('levelHint').textContent = level.hint;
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
  setMode('ready');
}

function step() {
  if (mode === 'won') return;
  game.tick();
  lastTickAt = performance.now();
  if (game.world.won) win();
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
  const level = LEVELS[levelIndex];
  const result = { ticks: game.ticks, parts: editor.partCount };
  const prev = save.solved[level.id];
  save.solved[level.id] = prev
    ? { ticks: Math.min(prev.ticks, result.ticks), parts: Math.min(prev.parts, result.parts) }
    : result;
  persist();
  $('winTicks').textContent = String(result.ticks);
  $('winParts').textContent = String(result.parts);
  const last = levelIndex >= LEVELS.length - 1;
  $('nextBtn').textContent = last ? 'Level list' : 'Next level';
  // Let the robot finish rolling onto the goal before the dialog appears.
  setTimeout(() => { if (mode === 'won') winDialog.showModal(); }, 450);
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
  if (mode !== 'running') game.preview();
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
  b.addEventListener('pointerdown', (e) => editor.beginPlace(kind, e));
  palette.append(b);
}

// ---------- saves ----------

const saves = initSaves({
  level: () => LEVELS[levelIndex],
  levelNumber: () => levelIndex + 1,
  circuit: () => game.circuit,
  slots: (id) => save.slots[id] ?? [],
  setSlots: (id, slots) => {
    save.slots[id] = slots;
    persist();
  },
  apply: (levelId, circuit) => {
    const i = LEVELS.findIndex((l) => l.id === levelId);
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

for (const b of document.querySelectorAll<HTMLButtonElement>('#speed button')) {
  b.addEventListener('click', () => {
    speed = Number(b.dataset.speed);
    for (const o of document.querySelectorAll('#speed button')) o.classList.toggle('on', o === b);
  });
}

function renderLevelList() {
  const list = $('levelList');
  list.replaceChildren();
  LEVELS.forEach((level, i) => {
    const best = save.solved[level.id];
    const row = document.createElement('button');
    row.className = `level-row${best ? ' solved' : ''}${i === levelIndex ? ' current' : ''}`;
    row.innerHTML = `
      <span class="n">${best ? '✓' : i + 1}</span>
      <span><div class="t"></div><div class="d"></div></span>
      <span class="best">${best ? `${best.ticks} ticks<br>${best.parts} parts` : ''}</span>`;
    row.querySelector('.t')!.textContent = level.name;
    row.querySelector('.d')!.textContent = level.sandbox ? 'Free play' : level.hint.split('.')[0] + '.';
    row.addEventListener('click', () => { levelsDialog.close(); loadLevel(i); });
    list.append(row);
  });
}

$('levelsBtn').addEventListener('click', () => { renderLevelList(); levelsDialog.showModal(); });
levelsDialog.querySelector('[data-close]')!.addEventListener('click', () => levelsDialog.close());
levelsDialog.addEventListener('click', (e) => { if (e.target === levelsDialog) levelsDialog.close(); });

$('stayBtn').addEventListener('click', () => winDialog.close());
$('nextBtn').addEventListener('click', () => {
  winDialog.close();
  if (levelIndex < LEVELS.length - 1) loadLevel(levelIndex + 1);
  else { renderLevelList(); levelsDialog.showModal(); }
});

window.addEventListener('keydown', (e) => {
  if (levelsDialog.open || winDialog.open || savesDialog.open) return;
  if ((e.target as HTMLElement).closest('input, textarea')) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 's') {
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
  requestAnimationFrame(frame);
}

loadLevel(levelIndex);
requestAnimationFrame(frame);
