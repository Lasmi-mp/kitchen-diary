import { render, screen, fireEvent, act, within } from '@testing-library/react';
import App from './App';
import { setLang } from './i18n';
import { setLibrary } from './data/library';
import { SAMPLE_CATEGORIES, SAMPLE_RECIPES } from './data/sample';

beforeEach(() => {
  localStorage.clear();
  location.hash = '';
  setLibrary(SAMPLE_RECIPES, SAMPLE_CATEGORIES);
  act(() => setLang('en'));
});
afterEach(() => setLibrary([], []));
const go = (hash: string) => act(() => { location.hash = hash; window.dispatchEvent(new HashChangeEvent('hashchange')); });

test('типово показує список і три пункти навігації', () => {
  render(<App />);
  expect(screen.getByRole('main')).toHaveTextContent('Contents · 8');
  expect(screen.getAllByRole('link', { name: /^(recipes|categories|settings)$/i })).toHaveLength(3);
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
  expect(screen.getByRole('main')).toHaveTextContent('Contents · 8');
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
  fireEvent.click(screen.getByRole('button', { name: 'White on black' }));
  expect(document.documentElement.dataset.theme).toBe('ink');
  expect(screen.getByRole('button', { name: 'White on black' })).toHaveAttribute('aria-pressed', 'true');
});

test('категорію обирають у полі пошуку, і список звужується', () => {
  render(<App />);
  const filter = screen.getByRole('button', { name: /category:\s*all/i });
  expect(filter).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(filter);
  const list = screen.getByRole('listbox', { name: 'Choose a category' });
  expect(within(list).getAllByRole('option')).toHaveLength(11);
  fireEvent.click(within(list).getByRole('option', { name: /soups/i }));
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  expect(screen.getByRole('main')).toHaveTextContent('Contents · 2');
  expect(screen.getByRole('link', { name: /borshch/i })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /syrnyky/i })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /clear the category filter/i }));
  expect(screen.getByRole('main')).toHaveTextContent('Contents · 8');
});

test('перелік категорій закривається клавішею Escape', () => {
  render(<App />);
  fireEvent.click(screen.getByRole('button', { name: /category:\s*all/i }));
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
});

test('пошук шукає в назвах та інгредієнтах і пропонує категорію як швидкий фільтр', () => {
  render(<App />);
  const input = screen.getByRole('searchbox', { name: 'Search recipes' });
  fireEvent.change(input, { target: { value: 'garlic' } });
  expect(screen.getByRole('main')).toHaveTextContent('Contents · 2');
  fireEvent.change(input, { target: { value: 'zzz' } });
  expect(screen.getByRole('main')).toHaveTextContent(/nothing found/i);
  fireEvent.change(input, { target: { value: 'bak' } });
  fireEvent.click(screen.getByRole('button', { name: 'Category: Baking' }));
  expect(input).toHaveValue('');
  expect(screen.getByRole('main')).toHaveTextContent('Contents · 1');
});

test('рядок змісту веде на сторінку рецепта, невідомий рецепт має пояснення', () => {
  render(<App />);
  expect(screen.getByRole('link', { name: /deruny/i })).toHaveAttribute('href', '#/recipe/deruny');
  go('#/recipe/deruny');
  expect(screen.getByRole('heading', { level: 1, name: 'Deruny with sour cream' })).toBeInTheDocument();
  expect(screen.getByRole('checkbox', { name: /potatoes/i })).toBeInTheDocument();
  go('#/recipe/no-such');
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/not in the diary/i);
});

test('порожній зошит: запрошення додати перший рецепт, без пошуку', () => {
  setLibrary([], []);
  render(<App />);
  expect(screen.getByRole('main')).toHaveTextContent(/no recipes yet/i);
  expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  expect(within(screen.getByRole('main')).getByRole('link', { name: /new recipe/i })).toHaveAttribute('href', '#/new');
});

test('новий рецепт: без назви не зберігається, з назвою зʼявляється в зошиті й на пристрої', () => {
  render(<App />);
  go('#/new');
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByRole('alert')).toHaveTextContent(/give the recipe a name/i);
  fireEvent.change(screen.getByLabelText('Recipe name'), { target: { value: 'Okroshka' } });
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'soups' } });
  fireEvent.change(screen.getByLabelText('Time, min'), { target: { value: '20' } });
  fireEvent.change(screen.getByLabelText('Ingredient 1'), { target: { value: 'Kefir' } });
  fireEvent.change(screen.getByLabelText('Amount 1'), { target: { value: '0,5' } });
  fireEvent.change(screen.getByLabelText('Unit 1'), { target: { value: 'l' } });
  fireEvent.click(screen.getByRole('button', { name: /add ingredient/i }));
  expect(screen.getByLabelText('Ingredient 2')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  act(() => { window.dispatchEvent(new HashChangeEvent('hashchange')); });
  expect(location.hash).toMatch(/^#\/recipe\/[A-Za-z0-9_-]+$/);
  expect(screen.getByRole('heading', { level: 1, name: 'Okroshka' })).toBeInTheDocument();
  expect(screen.getByRole('main')).toHaveTextContent('Soups · 20 min');
  expect(screen.getByRole('main')).toHaveTextContent('0.5 l');
  const stored = JSON.parse(localStorage.getItem('kd.library') ?? '{}');
  expect(stored.recipes).toHaveLength(9);
  expect(stored.categories).toHaveLength(10);
});

test('рецепт можна відредагувати й видалити після підтвердження', () => {
  render(<App />);
  go('#/recipe/deruny');
  expect(screen.getByRole('link', { name: 'Edit' })).toHaveAttribute('href', '#/recipe/deruny/edit');
  go('#/recipe/deruny/edit');
  expect(screen.getByLabelText('Recipe name')).toHaveValue('Deruny with sour cream');
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.click(screen.getByRole('button', { name: 'Delete recipe' }));
  expect(screen.getByLabelText('Recipe name')).toBeInTheDocument();
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByRole('button', { name: 'Delete recipe' }));
  act(() => { window.dispatchEvent(new HashChangeEvent('hashchange')); });
  expect(screen.getByRole('main')).toHaveTextContent('Contents · 7');
  confirm.mockRestore();
});
