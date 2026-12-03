export interface Theme {
  dark: boolean;
  ink: string;
  inkSoft: string;
  inkFaint: string;
  signal: string;
  signalSoft: string;
  // room
  roomBg: string;
  floor: string;
  wallTop: string;
  wallSide: string;
  goal: string;
  plate: string;
  marker: string;
  robot: string;
  robotFace: string;
  shadow: string;
  // board
  boardBg: string;
  boardDot: string;
  chip: string;
  chipBorder: string;
  port: string;
  wireOff: string;
  select: string;
}

const light: Theme = {
  dark: false,
  ink: '#1d2230',
  inkSoft: '#5b6475',
  inkFaint: '#a3abb9',
  signal: '#ff5a36',
  signalSoft: 'rgba(255,90,54,0.16)',
  roomBg: '#ffffff',
  floor: '#f2f4f7',
  wallTop: '#d9dee6',
  wallSide: '#c3cad5',
  goal: '#1fb57a',
  plate: '#5b6cff',
  marker: '#ffb020',
  robot: '#1d2230',
  robotFace: '#323a4d',
  shadow: 'rgba(20,28,45,0.14)',
  boardBg: '#fbfbfc',
  boardDot: '#dde1e8',
  chip: '#ffffff',
  chipBorder: '#d5dae2',
  port: '#f1f3f6',
  wireOff: '#b8c0cc',
  select: '#5b6cff',
};

const dark: Theme = {
  dark: true,
  ink: '#e8ebf2',
  inkSoft: '#9aa3b5',
  inkFaint: '#596276',
  signal: '#ff6a47',
  signalSoft: 'rgba(255,106,71,0.18)',
  roomBg: '#141821',
  floor: '#1f2531',
  wallTop: '#323a4a',
  wallSide: '#262d3a',
  goal: '#2ccf8e',
  plate: '#7b88ff',
  marker: '#ffb93d',
  robot: '#e8ebf2',
  robotFace: '#c9cfdb',
  shadow: 'rgba(0,0,0,0.35)',
  boardBg: '#161a23',
  boardDot: '#272d3a',
  chip: '#1f2430',
  chipBorder: '#343c4d',
  port: '#1b202b',
  wireOff: '#4a5367',
  select: '#7b88ff',
};

const mq = window.matchMedia('(prefers-color-scheme: dark)');
export const theme = (): Theme => (mq.matches ? dark : light);

/** Keeps a canvas's backing store matched to its CSS size × devicePixelRatio. */
export function fitCanvas(canvas: HTMLCanvasElement): { w: number; h: number; dpr: number } {
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const w = canvas.clientWidth, h = canvas.clientHeight;
  const bw = Math.round(w * dpr), bh = Math.round(h * dpr);
  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw;
    canvas.height = bh;
  }
  return { w, h, dpr };
}

export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
}

export const FONT = '"Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
