import { render, screen, fireEvent, act, within } from '@testing-library/react';
import App from './App';
import { setLang } from './i18n';

beforeEach(() => { localStorage.clear(); location.hash = ''; act(() => setLang('en')); });
const go = (hash: string) => act(() => { location.hash = hash; window.dispatchEvent(new HashChangeEvent('hashchange')); });

test('типово показує список і три пункти навігації', () => {
  render(<App />);
  expect(screen.getByRole('main')).toHaveTextContent(/no recipes yet/i);
  expect(screen.getAllByRole('link', { name: /recipes|categories|settings/i })).toHaveLength(3);
});

test('навігація має доступну назву обома мовами', () => {
  render(<App />);
  expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeInTheDocument();
  act(() => setLang('uk'));
  expect(screen.getByRole('navigation', { name: 'Головна навігація' })).toBeInTheDocument();
});

test('групи налаштувань мають доступні назви обома мовами', () => {
  render(<App />);
  go('#/settings');
  const language = screen.getByRole('group', { name: 'Language' });
  const theme = screen.getByRole('group', { name: 'Theme' });
  expect(within(language).getByRole('button', { name: 'English' })).toBeInTheDocument();
  expect(within(theme).getByRole('button', { name: 'Rose' })).toBeInTheDocument();
  act(() => setLang('uk'));
  expect(screen.getByRole('group', { name: 'Мова' })).toBeInTheDocument();
  expect(screen.getByRole('group', { name: 'Тема' })).toBeInTheDocument();
});

test('перехід за адресою міняє екран і позначає активний пункт', () => {
  render(<App />);
  go('#/settings');
  expect(screen.getByRole('heading', { name: /settings/i })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /settings/i })).toHaveAttribute('aria-current', 'page');
});

test('невідома адреса показує список', () => {
  render(<App />);
  go('#/nothing-here');
  expect(screen.getByRole('main')).toHaveTextContent(/no recipes yet/i);
});

test('перемикач мови міняє тексти навігації', () => {
  render(<App />);
  go('#/settings');
  fireEvent.click(screen.getByRole('button', { name: 'Українська' }));
  expect(screen.getByRole('link', { name: 'Налаштування' })).toBeInTheDocument();
  expect(localStorage.getItem('kd.lang')).toBe('uk');
});

test('вибір теми застосовує її', () => {
  render(<App />);
  go('#/settings');
  fireEvent.click(screen.getByRole('button', { name: /lavender/i }));
  expect(document.documentElement.dataset.theme).toBe('lavender');
  expect(screen.getByRole('button', { name: /lavender/i })).toHaveAttribute('aria-pressed', 'true');
});
