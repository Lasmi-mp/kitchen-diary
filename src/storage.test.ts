import { readLocal, writeLocal } from './storage';

test('пише, читає й видаляє', () => {
  expect(writeLocal('kd.x', '1')).toBe(true);
  expect(readLocal('kd.x')).toBe('1');
  expect(writeLocal('kd.x', null)).toBe(true);
  expect(readLocal('kd.x')).toBeNull();
});

test('недоступне сховище не кидає помилку', () => {
  const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
  const spy2 = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
  expect(readLocal('kd.x')).toBeNull();
  expect(writeLocal('kd.x', '1')).toBe(false);
  spy.mockRestore(); spy2.mockRestore();
});
