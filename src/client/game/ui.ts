// Small DOM helpers: typed lookups, element building, dialogs, toasts and announcements.

/** Finds an element by id and checks its type, so a missing element fails loudly. */
export function byId<T extends Element>(id: string, kind: { new (): T; prototype: T }): T {
  const node = document.getElementById(id);
  if (!(node instanceof kind)) throw new Error(`Missing element #${id}`);
  return node;
}

type Child = Node | string | null | undefined | false;

/** Builds an element. Text always goes through textContent, so usernames can never inject HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Record<string, string | undefined> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined) continue;
    if (key === 'class') node.className = value;
    else node.setAttribute(key, value);
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child);
  }
  return node;
}

const SVG = 'http://www.w3.org/2000/svg';

export function icon(name: string, className = 'icon'): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG, 'use');
  use.setAttribute('href', `#${name}`);
  svg.append(use);
  return svg;
}

/** Opens a native modal dialog. Escape, the close buttons and a tap on the backdrop close it. */
export function wireDialog(dialog: HTMLDialogElement): void {
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
    const target = event.target;
    if (target instanceof Element && target.closest('[data-close]')) dialog.close();
  });
}

let toastTimer = 0;

/** A short status message. Messages with a next step belong in the page, not in a toast. */
export function toast(message: string): void {
  const node = byId('toast', HTMLDivElement);
  node.textContent = message;
  node.dataset.visible = '';
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    delete node.dataset.visible;
  }, 4200);
}

/** Read a message to screen reader users without showing it. */
export function announce(message: string): void {
  const node = byId('live', HTMLDivElement);
  node.textContent = '';
  window.requestAnimationFrame(() => {
    node.textContent = message;
  });
}

export function hexToRgb(hex: string): [number, number, number] {
  const value = hex.replace('#', '');
  const full = value.length === 3 ? [...value].map((c) => c + c).join('') : value;
  const n = Number.parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function ordinal(n: number): string {
  const rules = new Intl.PluralRules('en-US', { type: 'ordinal' });
  const suffix: Record<string, string> = { one: 'st', two: 'nd', few: 'rd', other: 'th' };
  return `${n}${suffix[rules.select(n)] ?? 'th'}`;
}

export function plural(n: number, one: string, other: string): string {
  return new Intl.PluralRules('en-US').select(n) === 'one' ? one : other;
}

export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function shortDate(day: string): string {
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`)
  );
}
