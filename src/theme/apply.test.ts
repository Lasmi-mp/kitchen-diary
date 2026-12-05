import { applyTheme, getThemeId, initTheme, setThemeId } from './apply';
import { THEMES } from './themes';

beforeEach(() => { localStorage.clear(); document.documentElement.removeAttribute('style'); });

// A successful write clears the in-memory fallback, so no state leaks into the next test.
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); setThemeId('rose'); });

test('типова тема rose; невідоме збережене значення не ламає й не перезаписується', () => {
  expect(getThemeId()).toBe('rose');
  localStorage.setItem('kd.theme', 'neon');
  expect(getThemeId()).toBe('rose');
  expect(localStorage.getItem('kd.theme')).toBe('neon');
});

test('applyTheme пише змінні, атрибути й запамʼятовує фон', () => {
  applyTheme('ink');
  const root = document.documentElement;
  expect(root.style.getPropertyValue('--kd-bg')).toBe(THEMES.ink.bg);
  expect(root.style.getPropertyValue('--kd-on-accent')).toBe(THEMES.ink.onAccent);
  expect(root.style.getPropertyValue('--kd-rating')).toBe(THEMES.ink.rating);
  expect(root.style.getPropertyValue('--kd-rating-line')).toBe(THEMES.ink.ratingLine);
  expect(root.dataset.theme).toBe('ink');
  expect(root.dataset.base).toBe('dark');
  expect(localStorage.getItem('kd.theme.bg')).toBe(THEMES.ink.bg);
});

test('setThemeId зберігає вибір і застосовує тему', () => {
  setThemeId('paper');
  expect(localStorage.getItem('kd.theme')).toBe('paper');
  expect(document.documentElement.dataset.theme).toBe('paper');
});

test('getThemeId працює, коли localStorage недоступний', () => {
  const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
  expect(getThemeId()).toBe('rose');
  spy.mockRestore();
});

test('setThemeId діє, коли сховище відхиляє запис', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
  setThemeId('ink');
  expect(getThemeId()).toBe('ink');
  expect(document.documentElement.dataset.theme).toBe('ink');
});

test('applyTheme не падає без meta theme-color', () => {
  expect(document.querySelector('meta[name="theme-color"]')).toBeNull();
  expect(() => applyTheme('paper')).not.toThrow();
});

test('applyTheme прибирає застарілий вбудований фон <html>', () => {
  const root = document.documentElement;
  root.style.background = 'rgb(1, 2, 3)';
  applyTheme('ink');
  expect(root.style.background).toBe('');
  expect(root.style.getPropertyValue('--kd-bg')).toBe(THEMES.ink.bg);
});

test('applyTheme синхронізує meta theme-color', () => {
  const meta = document.createElement('meta');
  meta.name = 'theme-color';
  meta.content = '#000000';
  document.head.append(meta);
  try {
    applyTheme('paper');
    expect(meta.content).toBe(THEMES.paper.bg);
  } finally {
    meta.remove();
  }
});

test('збережена колишня тема system повертає Троянду, навіть коли ОС темна', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  localStorage.setItem('kd.theme', 'system');
  expect(getThemeId()).toBe('rose');
  initTheme();
  expect(document.documentElement.dataset.theme).toBe('rose');
  expect(localStorage.getItem('kd.theme.bg')).toBe(THEMES.rose.bg);
});

test('initTheme застосовує збережену тему', () => {
  localStorage.setItem('kd.theme', 'ink');
  initTheme();
  expect(document.documentElement.dataset.theme).toBe('ink');
});

test('applyTheme пише палітру багатого тексту (ключ → змінна)', () => {
  applyTheme('paper');
  const root = document.documentElement;
  expect(root.style.getPropertyValue('--kd-rt-c-red')).toBe(THEMES.paper.rtColors.red);
  expect(root.style.getPropertyValue('--kd-rt-d-blue')).toBe(THEMES.paper.rtDecorations.blue);
  expect(root.style.getPropertyValue('--kd-rt-h-yellow')).toBe(THEMES.paper.rtHighlights.yellow);
});
