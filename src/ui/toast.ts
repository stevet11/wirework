// A single bottom-of-screen notice with an optional action button.
const el = document.getElementById('toast') as HTMLDivElement;
const text = el.querySelector('span') as HTMLSpanElement;
const action = el.querySelector('button') as HTMLButtonElement;
let timer = 0;
let onAction: (() => void) | null = null;

action.addEventListener('click', () => {
  const fn = onAction;
  hide();
  fn?.();
});

export function toast(message: string, opts: { action?: string; onAction?: () => void; error?: boolean } = {}): void {
  text.textContent = message;
  onAction = opts.onAction ?? null;
  action.textContent = opts.action ?? '';
  action.hidden = !opts.action;
  el.classList.toggle('error', !!opts.error);
  el.classList.add('show');
  clearTimeout(timer);
  timer = window.setTimeout(hide, opts.action ? 6000 : 3200);
}

function hide() {
  el.classList.remove('show');
  onAction = null;
}
