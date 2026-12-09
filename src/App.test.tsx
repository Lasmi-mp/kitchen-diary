import { render, screen, fireEvent, act, within } from '@testing-library/react';
import App from './App';
import { setLang } from './i18n';
import {
  DRAFT_NEW, allCategories, allRecipes, findRecipe, initLibrary, patchRecipe, readDraft, saveDraft, saveRecipe, setLibrary, trashedRecipes,
} from './data/library';
import { SAMPLE_CATEGORIES, SAMPLE_RECIPES } from './data/sample';
import { readSetting, writeSetting } from './data/library';
import { decodeListState, emptyListState, encodeListState } from './domain/list-state';

// The real editor (TipTap) has its own tests in src/editor; here a plain textarea with the same
// props stands in for it, so these tests can type a method the simple way.
vi.mock('./editor/RichTextEditor', async () => {
  const { useState } = await import('react');
  const { docFromPlainText, docToPlainText } = await import('./domain/doc');
  type Doc = ReturnType<typeof docFromPlainText>;
  function RichTextEditor({ value, onChange, ariaLabelledBy }: { value: Doc; onChange(doc: Doc): void; ariaLabelledBy?: string }) {
    const [text, setText] = useState(() => docToPlainText(value));
    const [shown, setShown] = useState(value);
    if (value !== shown) {
      setShown(value);
      setText(docToPlainText(value));
    }
    return (
      <textarea
        aria-labelledby={ariaLabelledBy}
        value={text}
        onChange={(event) => {
          const doc = docFromPlainText(event.target.value.replace(/\s+$/, ''));
          setText(event.target.value);
          setShown(doc);
          onChange(doc);
        }}
      />
    );
  }
  return { RichTextEditor };
});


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
  // all, ten categories, «without a category»
  expect(within(list).getAllByRole('option')).toHaveLength(12);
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
  fireEvent.click(screen.getByRole('button', { name: 'Soups' }));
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
  // Without initLibrary() changes stay in memory; persistence is covered in data/library.test.ts.
  expect(allRecipes()).toHaveLength(9);
  expect(allCategories()).toHaveLength(10);
  expect(localStorage.getItem('kd.library')).toBeNull();
});

test('рецепт можна відредагувати й видалити після підтвердження', () => {
  render(<App />);
  go('#/recipe/deruny');
  expect(screen.getByRole('link', { name: 'Edit' })).toHaveAttribute('href', '#/recipe/deruny/edit');
  go('#/recipe/deruny/edit');
  expect(screen.getByLabelText('Recipe name')).toHaveValue('Deruny with sour cream');
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.click(screen.getByRole('button', { name: 'Delete recipe' }));
  expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/trash.*30 days/i));
  expect(screen.getByLabelText('Recipe name')).toBeInTheDocument();
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByRole('button', { name: 'Delete recipe' }));
  act(() => { window.dispatchEvent(new HashChangeEvent('hashchange')); });
  expect(screen.getByRole('main')).toHaveTextContent('Contents · 7');
  expect(trashedRecipes().map((recipe) => recipe.id)).toEqual(['deruny']);
  confirm.mockRestore();
});

const tocRow = (name: RegExp) => screen.getByRole('link', { name }).closest('li') as HTMLElement;

// ── Search, filters and the fridge (stage 5) ───────────────────────────────────────────────

/** The sample diary with what the filters need: tags, ratings, a photo, an imported recipe. */
function filterLibrary() {
  const patch: Record<string, Partial<(typeof SAMPLE_RECIPES)[number]>> = {
    deruny: { favorite: true, tags: ['Quick'], difficulty: 2, taste: 5, coverThumb: 'data:image/png;base64,AAAA', updated: 100 },
    borshch: { tags: ['quick', 'Soup'], difficulty: 4, taste: 3, source: { kind: 'imported', authorName: 'Olia' }, updated: 90 },
    'honey-chicken': { coverImageId: 'i1', imageIds: ['i1'], updated: 80 },
  };
  setLibrary(SAMPLE_RECIPES.map((r) => ({ ...r, ...patch[r.id] })), SAMPLE_CATEGORIES);
}

const contents = () => screen.getByText(/^Contents · \d+/).textContent?.match(/^Contents · \d+/)?.[0];
const openFilters = () => fireEvent.click(screen.getByRole('button', { name: /^filters/i }));
const pick = (field: string, text: string, option: string) => {
  const input = screen.getByRole('combobox', { name: field });
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: text } });
  fireEvent.click(within(screen.getByRole('listbox', { name: 'Suggestions' })).getByRole('option', { name: option }));
};

describe('пошук і фільтри', () => {
  beforeEach(filterLibrary);

  test('пошук звужує список, пишеться в адресу без нового запису історії й переживає перезавантаження', () => {
    const { unmount } = render(<App />);
    const length = history.length;
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search recipes' }), { target: { value: 'deru' } });
    expect(contents()).toBe('Contents · 1');
    expect(location.hash).toBe('#/?q=deru');
    expect(history.length).toBe(length);
    unmount();
    render(<App />);
    expect(screen.getByRole('searchbox', { name: 'Search recipes' })).toHaveValue('deru');
    expect(screen.getByRole('link', { name: /deruny/i })).toBeInTheDocument();
    expect(contents()).toBe('Contents · 1');
  });

  test('пошук терпить одруківку й ранжує за релевантністю', () => {
    render(<App />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'pumpkn' } });
    expect(screen.getAllByRole('link', { name: /pumpkin cream soup/i })[0]).toBeInTheDocument();
    expect(contents()).toBe('Contents · 1');
  });

  test('фільтри згорнуті, поки їх не відкрити; лічильник показує ввімкнені', () => {
    render(<App />);
    const toggle = screen.getByRole('button', { name: /^filters/i });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('checkbox', { name: 'Favourites only' })).not.toBeInTheDocument();
    openFilters();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Favourites only' }));
    const after = screen.getByRole('button', { name: /^filters/i });
    expect(after).toHaveAttribute('aria-expanded', 'true');
    expect(after).toHaveAccessibleName('Filters · 1 active');
  });

  test('теги: усі обрані мають бути, без огляду на регістр', () => {
    render(<App />);
    openFilters();
    fireEvent.click(screen.getByRole('button', { name: /quick\s*2/i }));
    expect(contents()).toBe('Contents · 2');
    fireEvent.click(screen.getByRole('button', { name: /soup\s*1/i }));
    expect(contents()).toBe('Contents · 1');
    expect(screen.getByRole('button', { name: /soup\s*1/i })).toHaveAttribute('aria-pressed', 'true');
    // the chip shows the spelling seen first when two are equally common
    expect(decodeListState(location.hash).tags).toEqual(['quick', 'Soup']);
  });

  test('«містить» і «без» працюють через словник продуктів', () => {
    render(<App />);
    openFilters();
    pick('Contains', 'potat', 'Potato');
    expect(contents()).toBe('Contents · 2');
    expect(screen.getByRole('button', { name: 'Remove Potato' })).toBeInTheDocument();
    pick('Without', 'garl', 'Garlic');
    expect(contents()).toBe('Contents · 1');
    expect(screen.getByRole('link', { name: /deruny/i })).toBeInTheDocument();
    expect(location.hash).toBe('#/?has=potato&no=garlic');
    fireEvent.click(screen.getByRole('button', { name: 'Remove Garlic' }));
    expect(contents()).toBe('Contents · 2');
  });

  test('обрані, з фото, імпортовані', () => {
    render(<App />);
    openFilters();
    const only = (name: string, expected: RegExp) => {
      const box = screen.getByRole('checkbox', { name });
      fireEvent.click(box);
      expect(contents()).toBe('Contents · 1');
      expect(screen.getByRole('link', { name: expected })).toBeInTheDocument();
      fireEvent.click(box);
      expect(contents()).toBe('Contents · 8');
    };
    only('Favourites only', /deruny/i);
    only('With a photo only', /honey glazed chicken/i);
    only('Imported only', /borshch/i);
  });

  test('складність від/до і смак від; без оцінки не проходить', () => {
    render(<App />);
    openFilters();
    fireEvent.change(screen.getByRole('combobox', { name: 'Difficulty from' }), { target: { value: '3' } });
    expect(contents()).toBe('Contents · 1');
    fireEvent.change(screen.getByRole('combobox', { name: 'Difficulty from' }), { target: { value: '' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Difficulty up to' }), { target: { value: '2' } });
    expect(contents()).toBe('Contents · 1');
    expect(screen.getByRole('link', { name: /deruny/i })).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'Difficulty up to' }), { target: { value: '' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Taste from' }), { target: { value: '3' } });
    expect(contents()).toBe('Contents · 2');
    expect(location.hash).toBe('#/?tmin=3');
  });

  test('категорія «без категорії» і сортування за назвою', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /category:\s*all/i }));
    fireEvent.click(screen.getByRole('option', { name: /without a category/i }));
    expect(screen.getByText(/nothing found/i)).toBeInTheDocument();
    go('#/');
    openFilters();
    fireEvent.change(screen.getByRole('combobox', { name: 'Order' }), { target: { value: 'title' } });
    const names = within(document.querySelector('.kd-toc') as HTMLElement).getAllByRole('link').map((a) => a.textContent);
    expect(names[0]).toMatch(/^Apple sharlotka/);
    expect(names[7]).toMatch(/^Varenyky/);
  });

  test('без запиту — нещодавно змінені; із запитом порядок «найкращий збіг»', () => {
    render(<App />);
    const first = () => within(document.querySelector('.kd-toc') as HTMLElement).getAllByRole('link')[0].textContent;
    expect(first()).toMatch(/^Deruny/);
    openFilters();
    expect(screen.getByRole('combobox', { name: 'Order' })).toHaveDisplayValue('Recently changed');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'garlic' } });
    expect(screen.getByRole('combobox', { name: 'Order' })).toHaveDisplayValue('Best match');
  });

  test('«Скинути фільтри» повертає весь зміст, а пошук лишає', () => {
    render(<App />);
    openFilters();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Favourites only' }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'd' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
    expect(location.hash).toBe('#/?q=d');
    expect(screen.queryByRole('button', { name: 'Reset filters' })).not.toBeInTheDocument();
  });

  test('нічого не знайдено: так і сказано, і можна показати все', () => {
    render(<App />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zzzz' } });
    expect(screen.getByText(/nothing found/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show all recipes' }));
    expect(contents()).toBe('Contents · 8');
    expect(screen.getByRole('searchbox')).toHaveValue('');
  });

  test('фільтр → адреса → назад: стан відновлюється з адреси', () => {
    render(<App />);
    openFilters();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Favourites only' }));
    const favHash = location.hash;
    expect(favHash).toBe('#/?fav=1');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Imported only' }));
    expect(location.hash).toBe('#/?fav=1&imp=1');
    expect(screen.getByText(/nothing found/i)).toBeInTheDocument();
    go('#/recipe/deruny');
    go(favHash); // what "back" does: the earlier address comes back
    expect(contents()).toBe('Contents · 1');
    openFilters();
    expect(screen.getByRole('checkbox', { name: 'Favourites only' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Imported only' })).not.toBeChecked();
  });

  test('справжня кнопка «назад» браузера відновлює попередній стан фільтрів', async () => {
    render(<App />);
    openFilters();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Favourites only' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'With a photo only' }));
    expect(screen.getByText(/nothing found/i)).toBeInTheDocument();
    await act(async () => {
      history.back();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(location.hash).toBe('#/?fav=1');
    expect(contents()).toBe('Contents · 1');
    expect(screen.getByRole('checkbox', { name: 'With a photo only' })).not.toBeChecked();
  });

  test('посилання категорії й тегу з інших екранів відкривають відфільтрований зміст', () => {
    render(<App />);
    go('#/' + encodeListState({ ...emptyListState(), category: 'soups' }));
    expect(contents()).toBe('Contents · 2');
    go('#/' + encodeListState({ ...emptyListState(), tags: ['QUICK'] }));
    expect(contents()).toBe('Contents · 2');
  });

  test('рядок показує мініатюру обкладинки фіксованого розміру без підпису', () => {
    render(<App />);
    const img = tocRow(/deruny/i).querySelector('img') as HTMLImageElement;
    expect(img).toHaveAttribute('alt', '');
    expect(img).toHaveAttribute('loading', 'lazy');
    expect(img).toHaveAttribute('width', '36');
    expect(tocRow(/borshch/i).querySelector('img')).toBeNull();
  });
});

describe('що є в холодильнику', () => {
  beforeEach(async () => {
    filterLibrary();
    await writeSetting('fridge', undefined);
  });

  test('до холодильника веде посилання зі змісту; «Рецепти» лишаються позначеними', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('link', { name: 'What’s in the fridge?' }));
    go('#/fridge');
    expect(screen.getByRole('heading', { level: 1, name: 'What’s in the fridge' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Recipes' })).toHaveAttribute('aria-current', 'page');
  });

  test('спершу порожньо з поясненням; базові продукти вже запропоновано', () => {
    render(<App />);
    go('#/fridge');
    expect(screen.getByText(/dishes you can cook from it will appear here/i)).toBeInTheDocument();
    const always = screen.getByRole('group', { name: 'Always at home' });
    expect(within(always).getByRole('button', { name: 'Remove Salt' })).toBeInTheDocument();
  });

  test('додане зберігається в налаштуванні й ранжує рецепти, з «бракує»', async () => {
    render(<App />);
    go('#/fridge');
    await act(async () => pick('Have now', 'potat', 'Potato'));
    expect(readSetting<{ have: string[]; alwaysHave: string[] } | null>('fridge', null)).toMatchObject({ have: ['potato'] });
    expect(readSetting<{ alwaysHave: string[] } | null>('fridge', null)?.alwaysHave).toContain('wheat-flour');
    const few = screen.getByRole('region', { name: 'Missing 1–2' });
    const row = within(few).getByRole('link', { name: /deruny/i }).closest('li') as HTMLElement;
    expect(row).toHaveTextContent('have 2 of 4');
    expect(row).toHaveTextContent('missing: Onion, Egg');
    expect(within(screen.getByRole('region', { name: 'Missing more' })).getByRole('link', { name: /borshch/i })).toBeInTheDocument();

    await act(async () => pick('Have now', 'onio', 'Onion'));
    await act(async () => pick('Have now', 'egg', 'Egg'));
    expect(within(screen.getByRole('region', { name: 'Ready to cook' })).getByRole('link', { name: /deruny/i })).toBeInTheDocument();

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Remove Onion' })));
    expect(readSetting<{ have: string[] } | null>('fridge', null)?.have).toEqual(['potato', 'egg']);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Clear “have now”' })));
    expect(readSetting<{ have: string[] } | null>('fridge', null)?.have).toEqual([]);
    expect(screen.getByText(/dishes you can cook from it will appear here/i)).toBeInTheDocument();
  });

  test('«завжди є» можна змінити: прибрана сіль стає «бракує»', async () => {
    await writeSetting('fridge', { have: ['farmer-cheese'], alwaysHave: [], updated: 1 });
    render(<App />);
    go('#/fridge');
    const row = screen.getByRole('link', { name: /syrnyky/i }).closest('li') as HTMLElement;
    expect(row).toHaveTextContent(/missing: .*Flour/);
  });

  test('зміна мови перекладає назви продуктів зі словника', async () => {
    await writeSetting('fridge', { have: ['potato'], alwaysHave: ['salt'], updated: 1 });
    render(<App />);
    go('#/fridge');
    expect(screen.getByRole('button', { name: 'Remove Potato' })).toBeInTheDocument();
    act(() => setLang('uk'));
    expect(screen.getByRole('button', { name: 'Прибрати: Картопля' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Прибрати: Сіль' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Що є в холодильнику' })).toBeInTheDocument();
  });
});


test('серце в рядку змісту позначає обране й не відкриває рецепт', () => {
  render(<App />);
  const row = tocRow(/deruny/i);
  const heart = within(row).getByRole('button', { name: 'Add to favourites' });
  expect(heart).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(heart);
  expect(findRecipe('deruny')?.favorite).toBe(true);
  expect(location.hash).toBe('');
  const pressed = within(tocRow(/deruny/i)).getByRole('button', { name: 'Remove from favourites' });
  expect(pressed).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(pressed);
  expect(findRecipe('deruny')?.favorite).toBe(false);
});

test('імпорт рецепта має постійний вхід: у новому рецепті, в налаштуваннях і в порожньому зошиті', async () => {
  render(<App />);
  await go('#/new');
  expect(screen.getByRole('link', { name: 'Import a recipe' })).toHaveAttribute('href', '#/import');
  await go('#/settings');
  expect(screen.getByRole('link', { name: 'Import a recipe' })).toHaveAttribute('href', '#/import');
  act(() => setLibrary([], SAMPLE_CATEGORIES));
  await go('#/');
  expect(screen.getByRole('link', { name: 'Import a recipe' })).toHaveAttribute('href', '#/import');
});

test('у рядку змісту часу приготування немає', () => {
  render(<App />);
  // The samples have cooking times; none of them reaches the contents.
  expect(SAMPLE_RECIPES.some((recipe) => recipe.minutes)).toBe(true);
  const list = document.querySelector('.kd-toc') as HTMLElement;
  expect(list.querySelector('.kd-toc-time')).toBeNull();
  expect(list).not.toHaveTextContent(/\d\s*(min|h)/i);
});

test('у рядку змісту оцінки видно лише тоді, коли їх поставлено', () => {
  render(<App />);
  expect(tocRow(/deruny/i)).not.toHaveTextContent(/difficulty|taste/i);
  act(() => patchRecipe('deruny', { difficulty: 3 }));
  expect(tocRow(/deruny/i)).toHaveTextContent('Difficulty: 3 of 5');
  expect(tocRow(/deruny/i)).not.toHaveTextContent(/taste/i);
  act(() => patchRecipe('deruny', { taste: 5 }));
  expect(tocRow(/deruny/i)).toHaveTextContent('Taste: 5 of 5');
});

test('на сторінці рецепта складність і смак ставлять і знімають окремо', () => {
  render(<App />);
  go('#/recipe/deruny');
  const difficulty = screen.getByRole('radiogroup', { name: 'Difficulty' });
  const taste = screen.getByRole('radiogroup', { name: 'Taste' });
  fireEvent.click(within(difficulty).getByRole('radio', { name: '4 of 5' }));
  expect(findRecipe('deruny')?.difficulty).toBe(4);
  expect(within(difficulty).getByRole('radio', { name: '4 of 5' })).toHaveAttribute('aria-checked', 'true');
  fireEvent.click(within(taste).getByRole('radio', { name: '2 of 5' }));
  expect(findRecipe('deruny')).toMatchObject({ difficulty: 4, taste: 2 });
  fireEvent.click(within(difficulty).getByRole('radio', { name: '4 of 5' }));
  expect(findRecipe('deruny')).toMatchObject({ difficulty: null, taste: 2 });
  expect(within(difficulty).getAllByRole('radio').every((radio) => radio.getAttribute('aria-checked') === 'false')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Add to favourites' }));
  expect(findRecipe('deruny')?.favorite).toBe(true);
});

test('редактор зберігає оцінки й показує вже поставлені', () => {
  act(() => patchRecipe('deruny', { difficulty: 2, taste: 5, favorite: true }));
  render(<App />);
  go('#/recipe/deruny/edit');
  const difficulty = screen.getByRole('radiogroup', { name: 'Difficulty' });
  const taste = screen.getByRole('radiogroup', { name: 'Taste' });
  expect(within(difficulty).getByRole('radio', { name: '2 of 5' })).toHaveAttribute('aria-checked', 'true');
  expect(within(taste).getByRole('radio', { name: '5 of 5' })).toHaveAttribute('aria-checked', 'true');
  fireEvent.click(within(difficulty).getByRole('radio', { name: '3 of 5' }));
  fireEvent.click(within(taste).getByRole('radio', { name: '5 of 5' }));
  expect(findRecipe('deruny')?.difficulty).toBe(2);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(findRecipe('deruny')).toMatchObject({ difficulty: 3, taste: null, favorite: true });
});

test('новий рецепт зберігається з оцінками', () => {
  render(<App />);
  go('#/new');
  fireEvent.change(screen.getByLabelText('Recipe name'), { target: { value: 'Okroshka' } });
  fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Difficulty' })).getByRole('radio', { name: '1 of 5' }));
  fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Taste' })).getByRole('radio', { name: '4 of 5' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  const saved = allRecipes().find((recipe) => recipe.title === 'Okroshka');
  expect(saved).toMatchObject({ difficulty: 1, taste: 4, favorite: false });
});

describe('кошик', () => {
  const trashRow = (name: RegExp) => screen.getByText(name).closest('li') as HTMLElement;

  test('видалений рецепт видно в кошику з днями; Налаштування лишаються позначеними', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<App />);
    go('#/settings');
    expect(screen.getByRole('link', { name: 'Open the trash · 0' })).toHaveAttribute('href', '#/trash');
    go('#/trash');
    expect(screen.getByRole('heading', { level: 1, name: 'Trash' })).toBeInTheDocument();
    expect(screen.getByText('The trash is empty.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page');

    go('#/recipe/deruny/edit');
    fireEvent.click(screen.getByRole('button', { name: 'Delete recipe' }));
    act(() => { window.dispatchEvent(new HashChangeEvent('hashchange')); });
    go('#/settings');
    expect(screen.getByRole('link', { name: 'Open the trash · 1' })).toBeInTheDocument();
    go('#/trash');
    const row = trashRow(/deruny with sour cream/i);
    expect(row).toHaveTextContent('30 days left');
    expect(screen.queryByText('The trash is empty.')).not.toBeInTheDocument();
  });

  test('відновлення повертає рецепт у зміст', () => {
    act(() => saveRecipe({ id: 'deruny', title: 'Deruny with sour cream' }));
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<App />);
    go('#/recipe/deruny/edit');
    fireEvent.click(screen.getByRole('button', { name: 'Delete recipe' }));
    go('#/trash');
    fireEvent.click(within(trashRow(/deruny/i)).getByRole('button', { name: 'Restore' }));
    expect(screen.getByText('The trash is empty.')).toBeInTheDocument();
    go('#/');
    expect(screen.getByRole('main')).toHaveTextContent('Contents · 8');
    expect(findRecipe('deruny')?.deleted).toBe(false);
  });

  test('видалити назавжди — лише після підтвердження; рецепт більше ніде не видно', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<App />);
    go('#/recipe/deruny/edit');
    fireEvent.click(screen.getByRole('button', { name: 'Delete recipe' }));
    go('#/trash');
    confirm.mockReturnValue(false);
    fireEvent.click(within(trashRow(/deruny/i)).getByRole('button', { name: 'Delete forever' }));
    expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining('Deruny with sour cream'));
    expect(trashedRecipes()).toHaveLength(1);
    confirm.mockReturnValue(true);
    fireEvent.click(within(trashRow(/deruny/i)).getByRole('button', { name: 'Delete forever' }));
    expect(screen.getByText('The trash is empty.')).toBeInTheDocument();
    expect(trashedRecipes()).toEqual([]);
    go('#/recipe/deruny');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/not in the diary/i);
    go('#/');
    expect(screen.getByRole('main')).toHaveTextContent('Contents · 7');
  });

  test('тексти кошика є обома мовами', () => {
    render(<App />);
    go('#/trash');
    act(() => setLang('uk'));
    expect(screen.getByRole('heading', { level: 1, name: 'Кошик' })).toBeInTheDocument();
    expect(screen.getByText('Кошик порожній.')).toBeInTheDocument();
  });
});

describe('редактор і модель v2', () => {
  test('незмінений текст приготування не перетворюється на простий текст', async () => {
    const rich = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Grate the potatoes', marks: [{ type: 'bold' }] }] }],
    };
    act(() => saveRecipe({ id: 'deruny', title: 'Deruny with sour cream', content: rich }));
    render(<App />);
    go('#/recipe/deruny/edit');
    expect((await screen.findByLabelText('Method'))).toHaveValue('Grate the potatoes');
    fireEvent.change(screen.getByLabelText('Recipe name'), { target: { value: 'Deruny' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(findRecipe('deruny')?.content).toEqual(rich);

    go('#/recipe/deruny/edit');
    fireEvent.change((await screen.findByLabelText('Method')), { target: { value: 'Line one\nLine two\n' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(findRecipe('deruny')).toMatchObject({
      plainText: 'Line one\nLine two',
      content: { type: 'doc', content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Line one' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Line two' }] },
      ] },
    });
    go('#/recipe/deruny');
    expect(screen.getByRole('main')).toHaveTextContent('Line one');
  });

  test('кілька категорій: чипи вмикають і вимикають, нові категорії зʼявляються лише після збереження', () => {
    // 'from-sync' is a category this device does not know yet: the recipe keeps it.
    act(() => saveRecipe({ id: 'deruny', title: 'Deruny with sour cream', categoryIds: ['breakfast', 'from-sync', 'sides'], favorite: true }));
    render(<App />);
    go('#/recipe/deruny');
    expect(screen.getByRole('main')).toHaveTextContent('Breakfast, Side dishes');
    go('#/recipe/deruny/edit');
    expect(screen.getByRole('button', { name: 'Breakfast' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Side dishes' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Soups' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Breakfast' }));
    fireEvent.click(screen.getByRole('button', { name: 'Soups' }));
    fireEvent.click(screen.getByRole('button', { name: 'Salads' }));
    fireEvent.click(screen.getByRole('button', { name: 'Salads' }));
    expect(screen.getByRole('button', { name: 'Salads' })).toHaveAttribute('aria-pressed', 'false');
    // Enter in the "new category" line adds a chip; the category itself waits for Save.
    fireEvent.change(screen.getByLabelText('New category'), { target: { value: 'Pancakes' } });
    fireEvent.keyDown(screen.getByLabelText('New category'), { key: 'Enter' });
    expect(location.hash).toBe('#/recipe/deruny/edit');
    expect(screen.getByRole('button', { name: 'Pancakes' })).toHaveAttribute('aria-pressed', 'true');
    expect(allCategories().some((item) => item.name === 'Pancakes')).toBe(false);
    // An existing name (any case) is just that category.
    fireEvent.change(screen.getByLabelText('New category'), { target: { value: 'side DISHES' } });
    fireEvent.keyDown(screen.getByLabelText('New category'), { key: 'Enter' });
    expect(screen.queryByRole('button', { name: 'side DISHES' })).not.toBeInTheDocument();
    // A name left typed in the line is added on save.
    fireEvent.change(screen.getByLabelText('New category'), { target: { value: 'Brunch' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const pancakes = allCategories().find((item) => item.name === 'Pancakes');
    const brunch = allCategories().find((item) => item.name === 'Brunch');
    expect(findRecipe('deruny')?.categoryIds).toEqual(['from-sync', 'sides', 'soups', pancakes!.id, brunch!.id]);
    // Fields the editor does not show are kept.
    expect(findRecipe('deruny')?.favorite).toBe(true);
  });

  test('нова категорія, додана в редакторі, зникає разом зі скасуванням', () => {
    render(<App />);
    go('#/recipe/deruny/edit');
    const before = allCategories().length;
    fireEvent.change(screen.getByLabelText('New category'), { target: { value: 'Never saved' } });
    fireEvent.click(screen.getByRole('button', { name: '+ Add' }));
    expect(screen.getByRole('button', { name: 'Never saved' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('link', { name: 'Cancel' }));
    expect(allCategories()).toHaveLength(before);
  });

  test('теги: Enter і кома додають, × прибирає, підказки з уже вживаних', () => {
    act(() => saveRecipe({ id: 'syrnyky', title: 'Syrnyky', tags: ['quick', 'sweet'] }));
    render(<App />);
    go('#/recipe/deruny/edit');
    const input = screen.getByLabelText('Tags');
    fireEvent.change(input, { target: { value: 'qu' } });
    const list = screen.getByRole('listbox', { name: 'Tag suggestions' });
    expect(within(list).getAllByRole('option').map((item) => item.textContent)).toEqual(['quick']);
    fireEvent.click(within(list).getByRole('option', { name: 'quick' }));
    expect(input).toHaveValue('');
    fireEvent.change(input, { target: { value: 'Lunch  box' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.change(input, { target: { value: 'vegan,' } });
    fireEvent.change(input, { target: { value: 'QUICK' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove tag: vegan' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    // The text left in the line is a tag too; the same tag in another case is not added twice.
    expect(findRecipe('deruny')?.tags).toEqual(['quick', 'Lunch box']);
    expect(screen.getByRole('link', { name: 'Recipes tagged “Lunch box”' })).toHaveAttribute('href', '#/?tag=Lunch%20box');
  });

  test('теги: Backspace у порожньому рядку прибирає останній; на межі текст лишається й є пояснення', () => {
    const twenty = Array.from({ length: 19 }, (_, index) => `t${index + 1}`);
    act(() => saveRecipe({ id: 'deruny', title: 'Deruny with sour cream', tags: twenty }));
    render(<App />);
    go('#/recipe/deruny/edit');
    const input = screen.getByLabelText('Tags');
    fireEvent.change(input, { target: { value: 'last' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByRole('button', { name: 'Remove tag: last' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('A recipe can have up to 20 tags.')).toBeInTheDocument();

    fireEvent.change(input, { target: { value: 'one more' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input).toHaveValue('one more');
    expect(screen.getByRole('alert')).toHaveTextContent('A recipe can have up to 20 tags.');
    fireEvent.change(input, { target: { value: 'one more,' } });
    expect(input).toHaveValue('one more');

    fireEvent.change(input, { target: { value: '' } });
    fireEvent.keyDown(input, { key: 'Backspace' });
    expect(screen.queryByRole('button', { name: 'Remove tag: last' })).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(findRecipe('deruny')?.tags).toEqual(twenty);
  });

  test('чернетка старого редактора з назвою категорії відновлюється в чипи', async () => {
    act(() => saveRecipe({ id: 'deruny', title: 'Deruny with sour cream', categoryIds: ['breakfast', 'sides'] }));
    await act(async () => {
      await saveDraft('deruny', { form: { title: 'Deruny', category: 'soups', minutes: '', servings: '', rows: [] }, baseUpdated: 1 });
      await saveDraft(DRAFT_NEW, { title: 'Okroshka', category: 'Cold soups', rows: [{ name: 'Kefir', amount: '1', unit: 'l' }] });
    });
    render(<App />);
    go('#/recipe/deruny/edit');
    fireEvent.click(await screen.findByRole('button', { name: 'Restore' }));
    expect(screen.getByRole('button', { name: 'Soups' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Breakfast' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(findRecipe('deruny')?.categoryIds).toEqual(['soups', 'sides']);

    // A name that is not a category yet comes back in the "new category" line and is created on save.
    go('#/new');
    fireEvent.click(await screen.findByRole('button', { name: 'Restore' }));
    expect(screen.getByLabelText('New category')).toHaveValue('Cold soups');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const saved = allRecipes().find((item) => item.title === 'Okroshka');
    expect(saved?.categoryIds.map((id) => allCategories().find((item) => item.id === id)?.name)).toEqual(['Cold soups']);
  });

  test('збереження ставить updated і dirty', () => {
    render(<App />);
    go('#/recipe/deruny/edit');
    const before = Date.now();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(findRecipe('deruny')?.updated).toBeGreaterThanOrEqual(before);
    expect(findRecipe('deruny')?.dirty).toBe(true);
  });
});

describe('чернетки редактора', () => {
  const hide = () => act(() => { window.dispatchEvent(new Event('pagehide')); });

  test('чернетка пишеться через 3 с після останньої зміни', async () => {
    vi.useFakeTimers();
    try {
      render(<App />);
      go('#/new');
      fireEvent.change(screen.getByLabelText('Recipe name'), { target: { value: 'Okro' } });
      act(() => { vi.advanceTimersByTime(2000); });
      fireEvent.change(screen.getByLabelText('Recipe name'), { target: { value: 'Okroshka' } });
      act(() => { vi.advanceTimersByTime(2500); });
      expect(await readDraft(DRAFT_NEW)).toBeUndefined();
      act(() => { vi.advanceTimersByTime(600); });
      expect((await readDraft(DRAFT_NEW))?.content).toMatchObject({ form: { title: 'Okroshka' }, baseUpdated: null });
    } finally {
      vi.useRealTimers();
    }
  });

  test('чернетка пишеться одразу, коли вкладку сховали', async () => {
    render(<App />);
    go('#/new');
    fireEvent.change(screen.getByLabelText('Recipe name'), { target: { value: 'Okroshka' } });
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    state.mockRestore();
    expect((await readDraft(DRAFT_NEW))?.content).toMatchObject({ form: { title: 'Okroshka' }, baseUpdated: null });
  });

  test('нова чернетка: «Відновити» повертає все, «Зберегти» прибирає чернетку', async () => {
    render(<App />);
    go('#/new');
    expect(screen.queryByText('Restore unsaved changes?')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Recipe name'), { target: { value: 'Okroshka' } });
    fireEvent.click(screen.getByRole('button', { name: 'Soups' }));
    fireEvent.change(screen.getByLabelText('Ingredient 1'), { target: { value: 'Kefir' } });
    fireEvent.click(screen.getByRole('button', { name: /add ingredient/i }));
    fireEvent.change(screen.getByLabelText('Ingredient 2'), { target: { value: 'Radish' } });
    fireEvent.change((await screen.findByLabelText('Method')), { target: { value: 'Chop.\nPour.' } });
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Taste' })).getByRole('radio', { name: '4 of 5' }));
    hide();
    go('#/');
    go('#/new');

    expect(await screen.findByText('Restore unsaved changes?')).toBeInTheDocument();
    expect(screen.getByLabelText('Recipe name')).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
    expect(screen.queryByText('Restore unsaved changes?')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Recipe name')).toHaveValue('Okroshka');
    expect(screen.getByRole('button', { name: 'Soups' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Ingredient 2')).toHaveValue('Radish');
    expect((await screen.findByLabelText('Method'))).toHaveValue('Chop.\nPour.');
    expect(within(screen.getByRole('radiogroup', { name: 'Taste' })).getByRole('radio', { name: '4 of 5' })).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(allRecipes().find((recipe) => recipe.title === 'Okroshka')).toMatchObject({ plainText: 'Chop.\nPour.', taste: 4 });
    expect(await readDraft(DRAFT_NEW)).toBeUndefined();
  });

  test('«Відкинути» й «Скасувати» прибирають чернетку', async () => {
    render(<App />);
    go('#/recipe/deruny/edit');
    fireEvent.change(screen.getByLabelText('Recipe name'), { target: { value: 'Changed' } });
    hide();
    expect(await readDraft('deruny')).toBeDefined();
    go('#/recipe/deruny');
    go('#/recipe/deruny/edit');
    fireEvent.click(await screen.findByRole('button', { name: 'Discard' }));
    expect(screen.queryByText('Restore unsaved changes?')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Recipe name')).toHaveValue('Deruny with sour cream');
    expect(await readDraft('deruny')).toBeUndefined();

    fireEvent.change(screen.getByLabelText('Recipe name'), { target: { value: 'Changed again' } });
    hide();
    expect(await readDraft('deruny')).toBeDefined();
    fireEvent.click(screen.getByRole('link', { name: 'Cancel' }));
    // jsdom follows the link a moment later: let it happen inside this test.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(await readDraft('deruny')).toBeUndefined();
    expect(findRecipe('deruny')?.title).toBe('Deruny with sour cream');
  });

  test('чернетку, яка нічим не відрізняється від рецепта, тихо прибирають', async () => {
    render(<App />);
    go('#/recipe/deruny/edit');
    fireEvent.change(screen.getByLabelText('Recipe name'), { target: { value: 'Something else' } });
    hide();
    fireEvent.change(screen.getByLabelText('Recipe name'), { target: { value: 'Deruny with sour cream' } });
    hide();
    expect((await readDraft('deruny'))?.content).toMatchObject({ form: { title: 'Deruny with sour cream' } });
    go('#/recipe/deruny');
    go('#/recipe/deruny/edit');
    await act(async () => {});
    expect(screen.queryByText('Restore unsaved changes?')).not.toBeInTheDocument();
    expect(await readDraft('deruny')).toBeUndefined();
  });

  test('чернетку не стирають через сердечко, оцінку чи відновлення з кошика', async () => {
    render(<App />);
    go('#/recipe/deruny/edit');
    fireEvent.change(screen.getByLabelText('Recipe name'), { target: { value: 'Deruny, my way' } });
    hide();
    go('#/recipe/deruny');
    // Each of these moves `updated` past the draft's time.
    act(() => patchRecipe('deruny', { favorite: true }));
    act(() => patchRecipe('deruny', { taste: 3 }));
    const draft = await readDraft('deruny');
    expect(findRecipe('deruny')!.updated).toBeGreaterThanOrEqual(draft!.savedAt);
    expect(draft?.content).toMatchObject({ baseUpdated: SAMPLE_RECIPES.find((item) => item.id === 'deruny')!.updated });
    go('#/recipe/deruny/edit');
    expect(await screen.findByText('Restore unsaved changes?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
    expect(screen.getByLabelText('Recipe name')).toHaveValue('Deruny, my way');
  });

  test('сповіщення оголошується й отримує фокус', async () => {
    await act(() => saveDraft(DRAFT_NEW, { form: { title: 'Soup' }, baseUpdated: null }));
    render(<App />);
    go('#/new');
    const notice = await screen.findByRole('status');
    expect(notice).toHaveTextContent('Restore unsaved changes?');
    expect(notice).toHaveFocus();
  });

  test('поки пропозиція без відповіді, стара чернетка не переписується, а «Скасувати» її лишає', async () => {
    await act(() => saveDraft('deruny', { form: { title: 'Draft A' }, baseUpdated: 1 }));
    render(<App />);
    go('#/recipe/deruny/edit');
    await screen.findByText('Restore unsaved changes?');
    fireEvent.change(screen.getByLabelText('Recipe name'), { target: { value: 'Typed meanwhile' } });
    hide();
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    state.mockRestore();
    expect((await readDraft('deruny'))?.content).toMatchObject({ form: { title: 'Draft A' } });
    fireEvent.click(screen.getByRole('link', { name: 'Cancel' }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect((await readDraft('deruny'))?.content).toMatchObject({ form: { title: 'Draft A' } });
  });

  test('після відповіді чернетка знову пишеться: «Відкинути» зберігає вже набране', async () => {
    await act(() => saveDraft('deruny', { form: { title: 'Draft A' }, baseUpdated: 1 }));
    render(<App />);
    go('#/recipe/deruny/edit');
    await screen.findByText('Restore unsaved changes?');
    fireEvent.change(screen.getByLabelText('Recipe name'), { target: { value: 'Typed meanwhile' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Discard' })); });
    expect((await readDraft('deruny'))?.content).toMatchObject({ form: { title: 'Typed meanwhile' } });
  });

  test('сповіщення про чернетку є обома мовами', async () => {
    await act(() => saveDraft(DRAFT_NEW, { title: 'Soup' }));
    act(() => setLang('uk'));
    render(<App />);
    go('#/new');
    expect(await screen.findByText('Відновити незбережені зміни?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Відкинути' })).toBeInTheDocument();
  });
});

describe('редактор не губить того, чого не показує', () => {
  test('групи інгредієнтів переживають редагування лише назви', () => {
    act(() => saveRecipe({
      id: 'deruny',
      title: 'Deruny with sour cream',
      ingredients: [
        { name: 'Potatoes', amount: 1, unit: 'kg', group: 'Dough' },
        { name: 'Sour cream', amount: 200, unit: 'g', group: 'To serve' },
        { name: 'Salt', amount: null, unit: 'taste' },
      ],
    }));
    render(<App />);
    go('#/recipe/deruny/edit');
    fireEvent.change(screen.getByLabelText('Recipe name'), { target: { value: 'Deruny' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(findRecipe('deruny')).toMatchObject({
      title: 'Deruny',
      ingredients: [
        { name: 'Potatoes', amount: 1, unit: 'kg', group: 'Dough' },
        { name: 'Sour cream', amount: 200, unit: 'g', group: 'To serve' },
        { name: 'Salt', amount: null, unit: 'taste' },
      ],
    });
    expect(findRecipe('deruny')?.ingredients[2]).not.toHaveProperty('group');
  });
});

// Keep this block last: it switches the diary to the localStorage mode (jsdom has no IndexedDB).
describe('невдале збереження', () => {
  test('якщо сховище не прийняло рецепт: лишаємось у редакторі з поясненням, чернетку не стираємо', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await initLibrary();
    act(() => setLibrary(SAMPLE_RECIPES, SAMPLE_CATEGORIES));
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === 'kd.library') throw new Error('QuotaExceededError');
      setItem.call(this, key, value);
    });
    render(<App />);
    go('#/recipe/deruny/edit');
    fireEvent.change(screen.getByLabelText('Recipe name'), { target: { value: 'Lost?' } });
    fireEvent.change(screen.getByLabelText('New category'), { target: { value: 'Brand new category' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });

    expect(screen.getByRole('alert')).toHaveTextContent('Could not save — storage is full or unavailable. Your text is kept as a draft.');
    expect(location.hash).toBe('#/recipe/deruny/edit');
    expect(screen.getByLabelText('Recipe name')).toHaveValue('Lost?');
    // Memory says what storage says: the change was rolled back, the new category too.
    expect(findRecipe('deruny')?.title).toBe('Deruny with sour cream');
    expect(allCategories().some((item) => item.name === 'Brand new category')).toBe(false);
    expect((await readDraft('deruny'))?.content).toMatchObject({ form: { title: 'Lost?' } });
    expect(screen.getByRole('button', { name: 'Save' })).not.toBeDisabled();
  });
});
