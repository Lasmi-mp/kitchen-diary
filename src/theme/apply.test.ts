import { applyTheme, getThemeId, initTheme, resolveTheme, setThemeId } from './apply';
import { THEMES } from './themes';

beforeEach(() => { localStorage.clear(); document.documentElement.removeAttribute('style'); });

// A successful write clears the in-memory fallback, so no state leaks into the next test.
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); setThemeId('rose'); });

test('resolveTheme', () => {
  expect(resolveTheme('system', true)).toBe('night');
  expect(resolveTheme('system', false)).toBe('cream');
  expect(resolveTheme('cherry', true)).toBe('cherry');
});

test('типова тема rose; невідоме збережене значення не ламає й не перезаписується', () => {
  expect(getThemeId()).toBe('rose');
  localStorage.setItem('kd.theme', 'neon');
  expect(getThemeId()).toBe('rose');
  expect(localStorage.getItem('kd.theme')).toBe('neon');
});

test('applyTheme пише змінні, атрибути й запамʼятовує фон', () => {
  applyTheme('night');
  const root = document.documentElement;
  expect(root.style.getPropertyValue('--kd-bg')).toBe(THEMES.night.bg);
  expect(root.style.getPropertyValue('--kd-on-accent')).toBe(THEMES.night.onAccent);
  expect(root.dataset.theme).toBe('night');
  expect(root.dataset.base).toBe('dark');
  expect(localStorage.getItem('kd.theme.bg')).toBe(THEMES.night.bg);
});

test('setThemeId зберігає вибір і застосовує тему', () => {
  setThemeId('lavender');
  expect(localStorage.getItem('kd.theme')).toBe('lavender');
  expect(document.documentElement.dataset.theme).toBe('lavender');
});

test('getThemeId працює, коли localStorage недоступний', () => {
  const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
  expect(getThemeId()).toBe('rose');
  spy.mockRestore();
});

test('setThemeId діє, коли сховище відхиляє запис', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
  setThemeId('night');
  expect(getThemeId()).toBe('night');
  expect(document.documentElement.dataset.theme).toBe('night');
});

test('applyTheme не падає без meta theme-color', () => {
  expect(document.querySelector('meta[name="theme-color"]')).toBeNull();
  expect(() => applyTheme('cream')).not.toThrow();
});

test('applyTheme прибирає застарілий вбудований фон <html>', () => {
  const root = document.documentElement;
  root.style.background = 'rgb(1, 2, 3)';
  applyTheme('night');
  expect(root.style.background).toBe('');
  expect(root.style.getPropertyValue('--kd-bg')).toBe(THEMES.night.bg);
});

test('applyTheme синхронізує meta theme-color', () => {
  const meta = document.createElement('meta');
  meta.name = 'theme-color';
  meta.content = '#000000';
  document.head.append(meta);
  try {
    applyTheme('lavender');
    expect(meta.content).toBe(THEMES.lavender.bg);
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
  expect(document.documentElement.dataset.theme).toBe('cream');
  media.goDark();
  expect(document.documentElement.dataset.theme).toBe('night');
  initTheme();
  setThemeId('system');
  expect(media.listeners.size).toBe(1);
  vi.unstubAllGlobals();
});

test('перехід на іменовану тему припиняє стеження за ОС', () => {
  const media = stubMatchMedia();
  localStorage.setItem('kd.theme', 'system');
  initTheme();
  setThemeId('cherry');
  expect(media.listeners.size).toBe(0);
  media.goDark();
  expect(document.documentElement.dataset.theme).toBe('cherry');
  vi.unstubAllGlobals();
});

test('initTheme не падає без matchMedia', () => {
  vi.stubGlobal('matchMedia', undefined);
  localStorage.setItem('kd.theme', 'system');
  expect(() => initTheme()).not.toThrow();
  vi.unstubAllGlobals();
});
