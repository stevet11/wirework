import type { Dir } from '../sim/circuit';
import { DELTA, type World } from '../sim/world';
import { fitCanvas, roundRect, theme, type Theme } from './theme';

const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

// ---------- win celebration ----------

interface Bit { x: number; y: number; vx: number; vy: number; rot: number; vr: number; life: number; c: number; w: number }
let party: { start: number; last: number; bits: Bit[] } | null = null;

/** Starts the confetti + hop at the robot's position. `time` is in seconds. */
export function celebrate(world: World, time: number): void {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const bits: Bit[] = [];
  for (let i = 0; i < 80; i++) {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2;
    const v = 4 + Math.random() * 7;
    bits.push({
      x: world.x + 0.5, y: world.y + 0.5,
      vx: Math.cos(a) * v, vy: Math.sin(a) * v,
      rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 14,
      life: 1.4 + Math.random() * 0.9, c: i % 4, w: 0.07 + Math.random() * 0.07,
    });
  }
  party = { start: time, last: time, bits };
}

export function endCelebration(): void {
  party = null;
}

function drawParty(ctx: CanvasRenderingContext2D, th: Theme, s: number, time: number) {
  if (!party) return;
  const dt = Math.min(0.05, time - party.last);
  party.last = time;
  const colors = [th.signal, th.goal, th.marker, th.plate];
  for (const b of party.bits) {
    b.vy += 14 * dt; // gravity, tiles/s²
    b.vx *= 1 - 1.5 * dt;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.rot += b.vr * dt;
    b.life -= dt;
    if (b.life <= 0) continue;
    ctx.save();
    ctx.globalAlpha = Math.min(1, b.life * 2);
    ctx.translate(b.x * s, b.y * s);
    ctx.rotate(b.rot);
    ctx.fillStyle = colors[b.c];
    ctx.fillRect((-b.w * s) / 2, (-b.w * s) / 4, b.w * s, (b.w * s) / 2);
    ctx.restore();
  }
  if (party.bits.every((b) => b.life <= 0)) party.bits = [];
}

/** Robot's hop height (in tiles) during the celebration. */
function hop(time: number): number {
  if (!party) return 0;
  const t = time - party.start;
  if (t > 1.6) return 0;
  return Math.abs(Math.sin(t * 7)) * 0.22 * (1 - t / 1.6);
}

/** Tile size and top-left corner of the room inside a w×h canvas (also used to find the tile under the mouse). */
export function worldLayout(w: number, h: number, world: Pick<World, 'w' | 'h'>): { s: number; ox: number; oy: number } {
  const pad = 20;
  const s = Math.max(1, Math.floor(Math.min((w - pad * 2) / world.w, (h - pad * 2) / world.h, 64)));
  return { s, ox: Math.round((w - s * world.w) / 2), oy: Math.round((h - s * world.h) / 2) };
}

/**
 * Draws the room. `t` (0..1) is progress through the current tick's
 * animation; `time` is wall-clock seconds for idle animation.
 */
export function drawWorld(canvas: HTMLCanvasElement, world: World, t: number, time: number): void {
  const ctx = canvas.getContext('2d')!;
  const { w, h, dpr } = fitCanvas(canvas);
  const th = theme();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const { s, ox, oy } = worldLayout(w, h, world);
  ctx.translate(ox, oy);

  // Floor first so walls can cast onto it.
  for (let y = 0; y < world.h; y++) {
    for (let x = 0; x < world.w; x++) {
      const tile = world.tile(x, y);
      if (tile === ' ' || tile === '#') continue;
      ctx.fillStyle = th.floor;
      roundRect(ctx, x * s + 1, y * s + 1, s - 2, s - 2, s * 0.14);
      ctx.fill();
      drawTileDetail(ctx, th, tile, x * s, y * s, s, world.doorsOpen, time);
    }
  }
  for (let y = 0; y < world.h; y++) {
    for (let x = 0; x < world.w; x++) {
      if (world.tile(x, y) !== '#') continue;
      const lift = Math.max(3, s * 0.08);
      ctx.fillStyle = th.wallSide;
      roundRect(ctx, x * s + 1, y * s + 1, s - 2, s - 2, s * 0.16);
      ctx.fill();
      ctx.fillStyle = th.wallTop;
      roundRect(ctx, x * s + 1, y * s + 1, s - 2, s - 2 - lift, s * 0.16);
      ctx.fill();
    }
  }

  drawRobot(ctx, th, world, s, t, time);
  drawParty(ctx, th, s, time);
}

function drawTileDetail(
  ctx: CanvasRenderingContext2D, th: Theme, tile: string,
  px: number, py: number, s: number, doorsOpen: boolean, time: number,
) {
  const cx = px + s / 2, cy = py + s / 2;
  switch (tile) {
    case 'G': {
      const pulse = 0.5 + 0.5 * Math.sin(time * 3);
      ctx.strokeStyle = th.goal;
      ctx.globalAlpha = 0.25 + 0.25 * pulse;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, s * (0.3 + 0.04 * pulse), 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = th.goal;
      ctx.beginPath();
      ctx.arc(cx, cy, s * 0.14, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'P': {
      const inset = s * 0.2;
      ctx.strokeStyle = th.plate;
      ctx.lineWidth = 2;
      roundRect(ctx, px + inset, py + inset, s - inset * 2, s - inset * 2, s * 0.1);
      if (doorsOpen) {
        ctx.fillStyle = th.plate;
        ctx.fill();
      }
      ctx.stroke();
      break;
    }
    case 'D': {
      ctx.strokeStyle = th.plate;
      ctx.fillStyle = th.plate;
      if (doorsOpen) {
        ctx.globalAlpha = 0.35;
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 1.5;
        roundRect(ctx, px + s * 0.12, py + s * 0.12, s * 0.76, s * 0.76, s * 0.12);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
      } else {
        const bw = s * 0.1;
        for (let i = 0; i < 3; i++) {
          roundRect(ctx, px + s * (0.24 + i * 0.22) - bw / 2, py + s * 0.12, bw, s * 0.76, bw / 2);
          ctx.fill();
        }
        roundRect(ctx, px + s * 0.12, py + s * 0.44, s * 0.76, s * 0.12, s * 0.06);
        ctx.fill();
      }
      break;
    }
    case 'M': {
      ctx.save();
      roundRect(ctx, px + 3, py + 3, s - 6, s - 6, s * 0.12);
      ctx.clip();
      ctx.fillStyle = th.marker;
      ctx.globalAlpha = 0.22;
      ctx.fillRect(px, py, s, s);
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = s * 0.08;
      ctx.strokeStyle = th.marker;
      for (let k = -s; k < s * 2; k += s * 0.25) {
        ctx.beginPath();
        ctx.moveTo(px + k, py + s);
        ctx.lineTo(px + k + s, py);
        ctx.stroke();
      }
      ctx.restore();
      break;
    }
  }
}

function drawRobot(ctx: CanvasRenderingContext2D, th: Theme, world: World, s: number, t: number, time: number) {
  const e = ease(Math.min(1, Math.max(0, t)));
  let rx = world.prevX + (world.x - world.prevX) * e;
  let ry = world.prevY + (world.y - world.prevY) * e;
  if (world.last === 'bump' && world.lastDir) {
    const nudge = Math.sin(Math.min(1, t) * Math.PI) * 0.12;
    rx += DELTA[world.lastDir][0] * nudge;
    ry += DELTA[world.lastDir][1] * nudge;
  } else if (world.last === 'stall') {
    rx += Math.sin(time * 60) * 0.025;
  }

  const lift = hop(time) * s;
  const cx = rx * s + s / 2, cy = ry * s + s / 2 - lift;
  const body = s * 0.66;
  const r = body * 0.26;

  // Shadow
  ctx.fillStyle = th.shadow;
  ctx.beginPath();
  const shrink = 1 - Math.min(0.4, lift / s);
  ctx.ellipse(cx, cy + lift + body * 0.48, body * 0.42 * shrink, body * 0.12 * shrink, 0, 0, Math.PI * 2);
  ctx.fill();

  // Sensors: little pads on each side that light up on contact.
  for (const d of ['N', 'E', 'S', 'W'] as Dir[]) {
    const [dx, dy] = DELTA[d];
    const on = world.sensors[d];
    const len = body * 0.34, thick = Math.max(3, s * 0.06);
    const px = cx + dx * (body / 2 + thick * 0.2), py = cy + dy * (body / 2 + thick * 0.2);
    const ww = dx ? thick : len, hh = dx ? len : thick;
    ctx.fillStyle = on ? th.signal : th.inkFaint;
    ctx.globalAlpha = on ? 1 : 0.45;
    roundRect(ctx, px - ww / 2, py - hh / 2, ww, hh, thick / 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Body
  const bob = world.last === 'move' ? 0 : Math.sin(time * 2.2) * s * 0.012;
  ctx.fillStyle = th.robot;
  roundRect(ctx, cx - body / 2, cy - body / 2 + bob, body, body, r);
  ctx.fill();

  // Visor with an eye that looks where the robot faces.
  const vw = body * 0.64, vh = body * 0.3;
  const vx = cx - vw / 2, vy = cy - body * 0.2 + bob;
  ctx.fillStyle = th.dark ? '#141821' : '#2b3345';
  roundRect(ctx, vx, vy, vw, vh, vh / 2);
  ctx.fill();
  const look = DELTA[world.facing];
  const active = Object.values(world.thrust).some(Boolean);
  ctx.fillStyle = active ? th.signal : th.dark ? '#8fa0c0' : '#8ea0c2';
  ctx.beginPath();
  ctx.arc(cx + look[0] * vw * 0.24, vy + vh / 2 + look[1] * vh * 0.18, vh * 0.28, 0, Math.PI * 2);
  ctx.fill();

  // Thrust chevrons point the way the robot is being pushed.
  ctx.strokeStyle = th.signal;
  ctx.lineWidth = Math.max(2, s * 0.05);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const d of ['N', 'E', 'S', 'W'] as Dir[]) {
    if (!world.thrust[d]) continue;
    const [dx, dy] = DELTA[d];
    const flick = 0.5 + 0.5 * Math.sin(time * 14);
    const dist = body / 2 + s * (0.13 + 0.03 * flick);
    const ax = cx + dx * dist, ay = cy + dy * dist + bob;
    const k = s * 0.08;
    ctx.beginPath();
    ctx.moveTo(ax - dx * k + dy * k * 1.2, ay - dy * k + dx * k * 1.2);
    ctx.lineTo(ax, ay);
    ctx.lineTo(ax - dx * k - dy * k * 1.2, ay - dy * k - dx * k * 1.2);
    ctx.stroke();
  }
  ctx.lineCap = 'butt';
}
