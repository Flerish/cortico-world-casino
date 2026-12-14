import cardFaceUrl from './assets/card-face.jpg';
import cardBackUrl from './assets/card-back.jpg';

const SUIT_TONE: Record<string, string> = { '♠': 'idx-black', '♣': 'idx-black', '♥': 'idx-red', '♦': 'idx-red' };
const seenCards = new Set<string>();

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function imgEl(url: string): HTMLImageElement {
  const img = document.createElement('img');
  img.src = url;
  img.className = 'cardimg';
  img.draggable = false;
  return img;
}

export function cardEl(text: string, hidden = false, anim?: { key: string; kind: 'deal' | 'flip' | 'move' }): HTMLElement {
  const card = el('div', 'pcard');
  if (anim) card.dataset.motionKey = anim.key;
  if (hidden) {
    if (anim && !seenCards.has(anim.key) && anim.kind !== 'move') { card.classList.add(anim.kind === 'flip' ? 'flip-in' : 'deal-in'); seenCards.add(anim.key); }
    card.append(imgEl(cardBackUrl));
    return card;
  }
  if (anim && !seenCards.has(anim.key) && anim.kind !== 'move') { card.classList.add(anim.kind === 'flip' ? 'flip-in' : 'deal-in'); seenCards.add(anim.key); }
  card.append(imgEl(cardFaceUrl));
  const suit = text.slice(0, 1);
  const rank = text.slice(1);
  const tone = SUIT_TONE[suit] ?? 'idx-black';
  const corner = el('div', `idx ${tone}`);
  corner.append(el('div', 'idx-rank', rank), el('div', 'idx-suit', suit));
  const cornerFlip = el('div', `idx idx-flip ${tone}`);
  cornerFlip.append(el('div', 'idx-rank', rank), el('div', 'idx-suit', suit));
  card.append(corner, cornerFlip, el('div', `pip ${tone}`, suit));
  return card;
}

export function chipsEl(label: string, amount: number, tone: string): HTMLElement {
  const box = el('div', 'chipbox');
  if (label) box.append(el('span', 'chipbox-label', label));
  box.append(el('div', `chip chip-${tone}`, String(amount)));
  return box;
}

function chipBreakdown(amount: number): Array<{ v: number; tone: string }> {
  const out: Array<{ v: number; tone: string }> = [];
  let rest = Math.max(0, Math.floor(amount));
  for (const [v, tone] of [[100, 'black'], [50, 'green'], [10, 'red']] as const) {
    while (rest >= v) { out.push({ v, tone }); rest -= v; }
  }
  if (rest > 0) out.push({ v: rest, tone: 'dark' });
  return out;
}

export function chipStackEl(amount: number): HTMLElement {
  const wrap = el('div', 'chipstack');
  const chips = chipBreakdown(amount);
  for (let col = 0; col < chips.length; col += 8) {
    const column = el('div', 'chipcol');
    for (const c of chips.slice(col, col + 8)) {
      const chip = el('div', `chip chip-${c.tone}`, String(c.v));
      chip.title = String(c.v);
      column.append(chip);
    }
    wrap.append(column);
  }
  return wrap;
}
