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
