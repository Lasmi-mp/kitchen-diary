import { STRINGS } from './strings';
import { detectLang, getLang, setLang, t } from './index';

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

test('getLang працює, коли localStorage недоступний', () => {
  const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
  expect(['en', 'uk']).toContain(getLang());
  spy.mockRestore();
});
