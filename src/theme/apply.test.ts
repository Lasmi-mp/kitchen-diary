import { applyTheme, getThemeId, initTheme, resolveTheme, setThemeId } from './apply';
import { THEMES } from './themes';

beforeEach(() => { localStorage.clear(); document.documentElement.removeAttribute('style'); });

// A successful write clears the in-memory fallback, so no state leaks into the next test.
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); setThemeId('rose'); });

test('resolveTheme', () => {
  expect(resolveTheme('system', true)).toBe('ink');
  expect(resolveTheme('system', false)).toBe('paper');
  expect(resolveTheme('paper', true)).toBe('paper');
});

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

function stubMatchMedia() {
  let dark = false;
  const handlers = new Set<() => void>();
  const mql = {
    get matches() { return dark; },
    addEventListener: (_: string, h: () => void) => handlers.add(h),
    removeEventListener: (_: string, h: () => void) => handlers.delete(h),
  };
  vi.stubGlobal('matchMedia', () => mql);
  return {
    listeners: handlers,
    goDark() { dark = true; handlers.forEach((h) => h()); },
  };
}

test('initTheme: збережена system слідкує за змінами ОС', () => {
  const media = stubMatchMedia();
  localStorage.setItem('kd.theme', 'system');
  initTheme();
  expect(document.documentElement.dataset.theme).toBe('paper');
  media.goDark();
  expect(document.documentElement.dataset.theme).toBe('ink');
  initTheme();
  setThemeId('system');
  expect(media.listeners.size).toBe(1);
  vi.unstubAllGlobals();
});

test('перехід на іменовану тему припиняє стеження за ОС', () => {
  const media = stubMatchMedia();
  localStorage.setItem('kd.theme', 'system');
  initTheme();
  setThemeId('paper');
  expect(media.listeners.size).toBe(0);
  media.goDark();
  expect(document.documentElement.dataset.theme).toBe('paper');
  vi.unstubAllGlobals();
});

test('initTheme не падає без matchMedia', () => {
  vi.stubGlobal('matchMedia', undefined);
  localStorage.setItem('kd.theme', 'system');
  expect(() => initTheme()).not.toThrow();
  vi.unstubAllGlobals();
});
