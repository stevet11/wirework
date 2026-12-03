// Small synthesized sound set (Web Audio, no files). The audio context is
// created lazily on the first sound, which always follows a user gesture.
const MUTE_KEY = 'wirework.muted';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;
let muted = localStorage.getItem(MUTE_KEY) === '1';

export const isMuted = () => muted;
export function setMuted(m: boolean): void {
  muted = m;
  localStorage.setItem(MUTE_KEY, m ? '1' : '0');
}

function audio(): AudioContext | null {
  if (muted) return null;
  if (!ctx) {
    try {
      ctx = new AudioContext();
    } catch {
      return null;
    }
    master = ctx.createGain();
    master.gain.value = 0.45;
    master.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

interface ToneOpts { type?: OscillatorType; gain?: number; to?: number; delay?: number; attack?: number }

function tone(freq: number, dur: number, o: ToneOpts = {}): void {
  const ac = audio();
  if (!ac || !master) return;
  const t = ac.currentTime + (o.delay ?? 0);
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(freq, t);
  if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + dur);
  const peak = o.gain ?? 0.2;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + (o.attack ?? 0.004));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(master);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

function noise(dur: number, freq: number, gain: number, q = 1): void {
  const ac = audio();
  if (!ac || !master || !noiseBuf) return;
  const t = ac.currentTime;
  const src = ac.createBufferSource();
  src.buffer = noiseBuf;
  const f = ac.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = freq;
  f.Q.value = q;
  const g = ac.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(master);
  src.start(t);
  src.stop(t + dur + 0.02);
}

export const sfx = {
  /** UI tap (buttons, switches). */
  click: () => tone(1400, 0.035, { type: 'square', gain: 0.04 }),
  /** A part lands on the board. */
  place: () => { noise(0.05, 2400, 0.25, 2); tone(520, 0.08, { type: 'triangle', gain: 0.12, to: 380 }); },
  /** A wire snaps into a pin. */
  connect: () => { tone(880, 0.06, { type: 'triangle', gain: 0.12 }); tone(1320, 0.09, { type: 'triangle', gain: 0.1, delay: 0.04 }); },
  /** Something removed. */
  remove: () => tone(420, 0.12, { type: 'triangle', gain: 0.12, to: 180 }),
  /** Robot steps one tile. */
  move: () => noise(0.04, 900, 0.09, 3),
  /** Robot pushes into a wall. */
  bump: () => { tone(120, 0.14, { type: 'sine', gain: 0.3, to: 60 }); noise(0.06, 300, 0.15); },
  /** Thrusters fighting each other. */
  stall: () => tone(90, 0.16, { type: 'sawtooth', gain: 0.06, to: 85 }),
  /** Plate pressed, door opens. */
  door: () => [523, 659, 784].forEach((f, i) => tone(f, 0.22, { type: 'sine', gain: 0.12, delay: i * 0.06 })),
  /** Level solved. */
  win: () => [523, 659, 784, 1047, 1319].forEach((f, i) =>
    tone(f, i === 4 ? 0.6 : 0.24, { type: 'triangle', gain: 0.16, delay: i * 0.085 })),
};
