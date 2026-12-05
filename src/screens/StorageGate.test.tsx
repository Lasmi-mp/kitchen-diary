import { act, fireEvent, render, screen } from '@testing-library/react';
import { setLang } from '../i18n';
import { initLibrary, setLibrary } from '../data/library';
import { StorageGate } from './StorageGate';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

test('поки зошит доступний, показує застосунок', () => {
  setLibrary([], []);
  render(<StorageGate><p>The app</p></StorageGate>);
  expect(screen.getByText('The app')).toBeInTheDocument();
});

test('коли база недоступна, замість застосунку — сторінка з поясненням і кнопкою «Перезавантажити»', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  act(() => setLang('en'));
  localStorage.setItem('kd.library.backup', 'a diary was moved into IndexedDB before');
  vi.stubGlobal('indexedDB', { open() { throw new Error('denied'); } });
  await act(() => initLibrary());
  const reload = vi.fn();
  render(<StorageGate reload={reload}><p>The app</p></StorageGate>);
  expect(screen.queryByText('The app')).not.toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('The diary could not be opened');
  fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
  expect(reload).toHaveBeenCalledTimes(1);
  act(() => setLang('uk'));
  expect(screen.getByRole('heading', { name: 'Не вдалося відкрити зошит' })).toBeInTheDocument();
  act(() => setLang('en'));
});
