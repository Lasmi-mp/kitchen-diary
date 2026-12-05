import { THEMES, THEME_IDS } from './themes';
import { contrastRatio } from './contrast';

test('contrastRatio: чорний на білому 21, однакові кольори 1', () => {
  expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 0);
  expect(contrastRatio('#C9356A', '#C9356A')).toBeCloseTo(1, 5);
});

test.each(Object.entries(THEMES))('тема %s читабельна (AA)', (_name, k) => {
  expect(contrastRatio(k.text, k.bg)).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatio(k.text, k.surface)).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatio(k.textMuted, k.bg)).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatio(k.onAccent, k.accent)).toBeGreaterThanOrEqual(4.5);
});

test.each(Object.entries(THEMES))('тема %s: контур зірок і пальців помітний на сторінці (3:1)', (_name, k) => {
  expect(contrastRatio(k.ratingLine, k.surface)).toBeGreaterThanOrEqual(3);
});

test('жодна тема не має чисто білого фону', () => {
  for (const k of Object.values(THEMES)) expect(k.bg.toUpperCase()).not.toBe('#FFFFFF');
});

test('перелік тем', () => {
  expect(THEME_IDS).toEqual(['rose', 'paper', 'ink']);
});

test.each(Object.entries(THEMES))('тема %s: кольори й маркер багатого тексту читабельні (AA)', (_name, k) => {
  const inks = [k.text, k.accent, ...Object.values(k.rtColors)];
  const papers = [k.surface, ...Object.values(k.rtHighlights)];
  for (const ink of inks) {
    for (const paper of papers) expect(contrastRatio(ink, paper), `${ink} on ${paper}`).toBeGreaterThanOrEqual(4.5);
  }
});

test('чорно-біла й біло-чорна теми лишаються безбарвними й у багатому тексті', () => {
  const grey = (hex: string) => hex.slice(1, 3) === hex.slice(3, 5) && hex.slice(3, 5) === hex.slice(5, 7);
  for (const name of ['paper', 'ink'] as const) {
    const k = THEMES[name];
    for (const hex of [...Object.values(k.rtColors), ...Object.values(k.rtHighlights)]) expect(grey(hex), hex).toBe(true);
    // Shades alone are hard to tell apart, so the keys differ by line style as well
    expect(new Set(Object.values(k.rtDecorations)).size).toBe(Object.keys(k.rtDecorations).length);
  }
});
