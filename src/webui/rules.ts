import type { WebUiPanelContext } from 'cortico/web/shared/client-panel.ts';
import { hanafudaCardSvg, hanafudaCardLabel } from './hanafuda-cards.ts';
import type { PanelText } from './strings.ts';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
export function buildRules(ctx: WebUiPanelContext, T: PanelText, game: 'blackjack' | 'oldmaid' | 'holdem' | 'hanafuda' | 'itemb' | null, onClose: () => void): HTMLElement {
  const overlay = el('div', 'rules-overlay');
  const card = el('div', 'rules-card');
  const tpl = document.createElement('template');
  tpl.innerHTML = game === 'oldmaid'
    ? T.rulesOldmaidHtml
    : game === 'holdem'
      ? T.rulesHoldemHtml
      : game === 'hanafuda'
        ? T.rulesHanafudaHtml
        : game === 'itemb'
          ? T.rulesItemBlackjackHtml
          : game === 'blackjack'
            ? T.rulesBlackjackHtml
          : `${T.rulesBlackjackHtml}\n${T.rulesOldmaidHtml}\n${T.rulesHoldemHtml}\n${T.rulesHanafudaHtml}\n${T.rulesItemBlackjackHtml}`;
  card.append(tpl.content.cloneNode(true));
  const close = el('button', 'rules-close', T.rulesCloseBtn);
  close.type = 'button';
  close.addEventListener('click', onClose, { signal: ctx.signal });
  card.append(close);
  overlay.append(card);
  return overlay;
}

/** 花札役种表(图文对照):组成牌用 SVG 牌面小图;光系分值随部署配置(fudawiki/Nintendo)显示。 */
export function buildYaku(ctx: WebUiPanelContext, T: PanelText, scores: { five: number; four: number; three: number } | undefined, onClose: () => void): HTMLElement {
  const overlay = el('div', 'rules-overlay');
  const card = el('div', 'rules-card yaku-card');
  card.append(el('h4', undefined, T.yakuTitle));
  card.append(el('p', 'yaku-note', T.yakuNote));
  const five = scores?.five ?? 15;
  const four = scores?.four ?? 8;
  const three = scores?.three ?? 6;
  type Row = { key: string; name: string; pts: string; cards: Array<[number, number]>; note: string };
  const rows: Array<{ section: string; rows: Row[] }> = [
    {
      section: T.yakuSectionLight,
      rows: [
        { key: 'goko', name: '五光', pts: T.yakuPoints(five), cards: [[1, 0], [3, 0], [8, 0], [11, 0], [12, 0]], note: T.yakuGoko },
        { key: 'ameShiko', name: '雨四光', pts: T.yakuPoints(8), cards: [[11, 0], [1, 0], [3, 0], [8, 0]], note: T.yakuAmeShiko },
        { key: 'shiko', name: '四光', pts: T.yakuPoints(four), cards: [[1, 0], [3, 0], [8, 0], [12, 0]], note: T.yakuShiko },
        { key: 'sanko', name: '三光', pts: T.yakuPoints(three), cards: [[1, 0], [3, 0], [8, 0]], note: T.yakuSanko },
      ],
    },
    {
      section: T.yakuSectionKind,
      rows: [
        { key: 'inoshikacho', name: '猪鹿蝶', pts: T.yakuBonus(5, T.yakuPerKind), cards: [[7, 1], [10, 1], [6, 1]], note: T.yakuIno },
        { key: 'akatan', name: '赤短', pts: T.yakuBonus(5, T.yakuPerTan), cards: [[1, 3], [2, 3], [3, 3]], note: T.yakuAka },
        { key: 'aotan', name: '青短', pts: T.yakuBonus(5, T.yakuPerTan), cards: [[6, 3], [9, 3], [10, 3]], note: T.yakuAo },
        { key: 'hanamiZake', name: '花见酒', pts: T.yakuPoints(5), cards: [[3, 0], [9, 1]], note: T.yakuHanami },
        { key: 'tsukimiZake', name: '月见酒', pts: T.yakuPoints(5), cards: [[8, 0], [9, 1]], note: T.yakuTsukimi },
      ],
    },
    {
      section: T.yakuSectionCount,
      rows: [
        { key: 'tan', name: '短册', pts: T.yakuBonus(1, T.yakuPerTan), cards: [[4, 3], [5, 3], [7, 3], [11, 3]], note: T.yakuTan },
        { key: 'tane', name: '种', pts: T.yakuBonus(1, T.yakuPerKind), cards: [[2, 1], [8, 1], [9, 1], [11, 1]], note: T.yakuTane },
        { key: 'kasu', name: '粕', pts: T.yakuBonus(1, T.yakuPerKasu), cards: [[1, 2], [4, 2], [9, 2], [12, 2]], note: T.yakuKasu },
      ],
    },
  ];
  for (const group of rows) {
    card.append(el('h4', 'yaku-section', group.section));
    for (const row of group.rows) {
      const line = el('div', 'yaku-row');
      const pics = el('div', 'yaku-cards');
      for (const [r, s] of row.cards) {
        const mini = el('div', 'hcard mini');
        mini.innerHTML = hanafudaCardSvg(r, s);
        mini.setAttribute('data-tip', hanafudaCardLabel(r, s));
        pics.append(mini);
      }
      line.append(pics);
      const info = el('div', 'yaku-info');
      const name = el('div', 'yaku-name');
      name.append(el('span', undefined, row.name), el('span', 'yaku-pts', row.pts));
      info.append(name, el('div', 'yaku-desc', row.note));
      line.append(info);
      card.append(line);
    }
  }
  const close = el('button', 'rules-close', T.yakuClose);
  close.type = 'button';
  close.addEventListener('click', onClose, { signal: ctx.signal });
  card.append(close);
  overlay.append(card);
  return overlay;
}

