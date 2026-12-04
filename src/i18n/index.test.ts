import { STRINGS } from './strings';
import { detectLang, getLang, initLang, interpolate, setLang, t } from './index';

beforeEach(() => localStorage.clear());

test('кожен ключ має непорожні тексти обома мовами', () => {
  for (const [key, pair] of Object.entries(STRINGS)) {
    expect(pair, key).toHaveLength(2);
    expect(pair[0].trim(), key + ' en').not.toBe('');
    expect(pair[1].trim(), key + ' uk').not.toBe('');
  }
});

test.each([
  [['uk-UA', 'en'], 'uk'], [['uk'], 'uk'], [['en-US'], 'en'],
  [['pl', 'ru'], 'en'], [[], 'en'], [['ru', 'uk'], 'en'],
])('detectLang(%j) → %s', (langs, expected) => {
  expect(detectLang(langs)).toBe(expected);
});

test('збережена мова має перевагу; невідоме значення ігнорується', () => {
  localStorage.setItem('kd.lang', 'uk');
  expect(getLang()).toBe('uk');
  localStorage.setItem('kd.lang', 'de');
  expect(['en', 'uk']).toContain(getLang());
  expect(localStorage.getItem('kd.lang')).toBe('de');
});

test('setLang перемикає тексти й атрибут lang', () => {
  setLang('uk');
  expect(t('lang.uk')).toBe('Українська');
  expect(document.documentElement.lang).toBe('uk');
  setLang('en');
  expect(t('nav.settings')).toBe(STRINGS['nav.settings'][0]);
});

test('initLang ставить атрибут lang і не пише у сховище', () => {
  document.documentElement.lang = 'xx';
  initLang();
  expect(document.documentElement.lang).toBe(getLang());
  expect(localStorage.getItem('kd.lang')).toBeNull();
});

test('initLang бере збережену мову й не чіпає невідоме значення', () => {
  localStorage.setItem('kd.lang', 'uk');
  initLang();
  expect(document.documentElement.lang).toBe('uk');
  localStorage.setItem('kd.lang', 'de');
  initLang();
  expect(['en', 'uk']).toContain(document.documentElement.lang);
  expect(localStorage.getItem('kd.lang')).toBe('de');
});

test('getLang працює, коли localStorage недоступний', () => {
  const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
  expect(['en', 'uk']).toContain(getLang());
  spy.mockRestore();
});

test('setLang діє, коли localStorage не приймає запис', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
  setLang('uk');
  expect(getLang()).toBe('uk');
  expect(t('lang.uk')).toBe('Українська');
  expect(document.documentElement.lang).toBe('uk');
  vi.restoreAllMocks();
  setLang('en'); // успішний запис скидає запасне значення
});

test('interpolate підставляє {name}, невідомий шаблон лишає як є', () => {
  expect(interpolate('Hi {name}, {n} left, {x}', { name: 'Ann', n: 3 })).toBe('Hi Ann, 3 left, {x}');
  expect(interpolate('plain')).toBe('plain');
});
