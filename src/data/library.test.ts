import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import {
  allCategories,
  allRecipes,
  deleteRecipe,
  findRecipe,
  initLibrary,
  normalizeRecipe,
  patchRecipe,
  saveRecipe,
  whenSaved,
  type Recipe,
} from './library';

const LEGACY = 'kd.library';
const BACKUP = 'kd.library.backup';

/** A recipe as stage 1 stored it: without favorite and ratings. */
function legacyRecipe(id: string, extra: Record<string, unknown> = {}) {
  return { id, title: `Recipe ${id}`, categoryId: null, minutes: null, servings: null, ingredients: [], method: '', ...extra };
}

function draft(id: string, title = `Recipe ${id}`): Omit<Recipe, 'categoryId' | 'created'> {
  return { id, title, minutes: null, servings: null, ingredients: [], method: '', favorite: false, difficulty: null, taste: null };
}

const byId = <T extends { id: string }>(items: readonly T[]) => [...items].sort((a, b) => a.id.localeCompare(b.id));

/** Waits for every write, then loads everything back from storage as a fresh start would. */
async function restart() {
  await whenSaved();
  await initLibrary();
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('indexedDB', new IDBFactory());
});

afterEach(async () => {
  await whenSaved();
  vi.unstubAllGlobals();
});

test('міграція: рецепти й категорії переходять у базу з типовими полями, стара копія — у backup', async () => {
  const raw = JSON.stringify({
    recipes: [legacyRecipe('a', { categoryId: 'soups' }), legacyRecipe('b')],
    categories: [{ id: 'soups', name: 'Soups' }],
  });
  localStorage.setItem(LEGACY, raw);
  await initLibrary();

  expect(byId(allRecipes()).map((item) => item.id)).toEqual(['a', 'b']);
  expect(findRecipe('a')).toMatchObject({ categoryId: 'soups', favorite: false, difficulty: null, taste: null });
  expect(allCategories()).toEqual([{ id: 'soups', name: 'Soups' }]);
  expect(localStorage.getItem(LEGACY)).toBeNull();
  expect(localStorage.getItem(BACKUP)).toBe(raw);

  await restart();
  expect(byId(allRecipes()).map((item) => item.id)).toEqual(['a', 'b']);
  expect(allCategories()).toEqual([{ id: 'soups', name: 'Soups' }]);
});

test('повторний запуск нічого не ламає й не дублює', async () => {
  localStorage.setItem(LEGACY, JSON.stringify({ recipes: [legacyRecipe('a')], categories: [{ id: 'c', name: 'C' }] }));
  await initLibrary();
  await initLibrary();
  await initLibrary();
  expect(allRecipes()).toHaveLength(1);
  expect(allCategories()).toHaveLength(1);
  expect(localStorage.getItem(BACKUP)).not.toBeNull();
});

test('запис у базі не перезаписується старим записом з тим самим id', async () => {
  await initLibrary();
  saveRecipe(draft('a', 'From the database'), 'Soups');
  await whenSaved();
  const soups = allCategories()[0];

  localStorage.setItem(LEGACY, JSON.stringify({
    recipes: [legacyRecipe('a', { title: 'From localStorage' }), legacyRecipe('b')],
    categories: [{ id: soups.id, name: 'Renamed' }, { id: 'new', name: 'New' }],
  }));
  await initLibrary();

  expect(findRecipe('a')?.title).toBe('From the database');
  expect(findRecipe('b')).toBeDefined();
  expect(allCategories()).toEqual([{ id: soups.id, name: 'Soups' }, { id: 'new', name: 'New' }]);
  expect(localStorage.getItem(LEGACY)).toBeNull();
});

test('пошкоджений JSON лишається на місці й не читається', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  localStorage.setItem(LEGACY, '{"recipes": [');
  await initLibrary();
  expect(allRecipes()).toEqual([]);
  expect(localStorage.getItem(LEGACY)).toBe('{"recipes": [');
  expect(localStorage.getItem(BACKUP)).toBeNull();
});

test('збереження, видалення й patchRecipe переживають перезапуск', async () => {
  await initLibrary();
  saveRecipe(draft('a'), '');
  saveRecipe(draft('b'), '');
  saveRecipe(draft('c'), '');
  saveRecipe({ ...draft('b'), title: 'Changed' }, '');
  deleteRecipe('c');
  patchRecipe('a', { favorite: true, difficulty: 3, taste: 5 });
  patchRecipe('a', { taste: 4 });
  patchRecipe('no-such', { favorite: true });
  const before = byId(allRecipes());

  await restart();
  expect(byId(allRecipes())).toEqual(before);
  expect(findRecipe('a')).toMatchObject({ favorite: true, difficulty: 3, taste: 4 });
  expect(findRecipe('b')?.title).toBe('Changed');
  expect(findRecipe('c')).toBeUndefined();
  expect(findRecipe('no-such')).toBeUndefined();
});

test('категорії, створені під час збереження, переживають перезапуск', async () => {
  await initLibrary();
  saveRecipe(draft('a'), 'Soups');
  saveRecipe(draft('b'), 'soups ');
  saveRecipe(draft('c'), 'Baking');
  const before = allCategories();
  expect(before.map((item) => item.name)).toEqual(['Soups', 'Baking']);

  await restart();
  expect(allCategories()).toEqual(before);
  expect(findRecipe('b')?.categoryId).toBe(before[0].id);
});

test('невдалий запис не заважає наступним', async () => {
  await initLibrary();
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementationOnce(() => {
    throw new Error('quota');
  });
  saveRecipe(draft('lost'), '');
  saveRecipe(draft('kept'), '');
  await whenSaved();
  expect(error).toHaveBeenCalled();

  await initLibrary();
  expect(allRecipes().map((item) => item.id)).toEqual(['kept']);
});

test('без IndexedDB зошит лишається в localStorage, як раніше', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('indexedDB', undefined);
  localStorage.setItem(LEGACY, JSON.stringify({ recipes: [legacyRecipe('a')], categories: [] }));
  await initLibrary();
  expect(findRecipe('a')).toMatchObject({ favorite: false, difficulty: null, taste: null });

  saveRecipe(draft('b'), 'Soups');
  patchRecipe('a', { favorite: true });
  const stored = JSON.parse(localStorage.getItem(LEGACY) ?? '{}');
  expect(stored.recipes).toHaveLength(2);
  expect(stored.categories).toHaveLength(1);
  expect(localStorage.getItem(BACKUP)).toBeNull();

  await restart();
  expect(byId(allRecipes()).map((item) => item.id)).toEqual(['a', 'b']);
  expect(findRecipe('a')?.favorite).toBe(true);
});

test('після відкриття бази просимо постійне сховище; відмова нічого не ламає', async () => {
  const persist = vi.fn().mockRejectedValue(new Error('denied'));
  Object.defineProperty(navigator, 'storage', { configurable: true, value: { persist } });
  try {
    await initLibrary();
    expect(persist).toHaveBeenCalledTimes(1);
  } finally {
    Reflect.deleteProperty(navigator, 'storage');
  }
});

test('нормалізатор: оцінки лише цілі 1–5, favorite за замовчуванням false', () => {
  for (const bad of [0, 6, 2.5, '3', -1, NaN, true, undefined]) {
    expect(normalizeRecipe(legacyRecipe('x', { difficulty: bad, taste: bad }))).toMatchObject({ difficulty: null, taste: null });
  }
  expect(normalizeRecipe(legacyRecipe('x', { difficulty: 1, taste: 5 }))).toMatchObject({ difficulty: 1, taste: 5 });
  expect(normalizeRecipe(legacyRecipe('x'))?.favorite).toBe(false);
  expect(normalizeRecipe(legacyRecipe('x', { favorite: 'yes' }))?.favorite).toBe(false);
  expect(normalizeRecipe(legacyRecipe('x', { favorite: true }))?.favorite).toBe(true);
  expect(normalizeRecipe({ title: 'no id' })).toBeNull();
});

test('міграція відкидає неправильні оцінки', async () => {
  localStorage.setItem(LEGACY, JSON.stringify({
    recipes: [legacyRecipe('a', { difficulty: 0, taste: 6 }), legacyRecipe('b', { difficulty: 2.5, taste: '3' }), legacyRecipe('c', { difficulty: 2, taste: 4 })],
    categories: [],
  }));
  await initLibrary();
  await restart();
  expect(findRecipe('a')).toMatchObject({ difficulty: null, taste: null });
  expect(findRecipe('b')).toMatchObject({ difficulty: null, taste: null });
  expect(findRecipe('c')).toMatchObject({ difficulty: 2, taste: 4 });
});

test('порядок рецептів зберігається після перезапуску й перенесення', async () => {
  // Ids chosen so that the store's own order (by id) differs from the order of writing.
  localStorage.setItem(LEGACY, JSON.stringify({ recipes: [legacyRecipe('z'), legacyRecipe('m'), legacyRecipe('a')], categories: [] }));
  await initLibrary();
  expect(allRecipes().map((item) => item.id)).toEqual(['z', 'm', 'a']);
  saveRecipe(draft('b'), '');
  saveRecipe(draft('m', 'Renamed'), '');
  await whenSaved();
  await initLibrary();
  expect(allRecipes().map((item) => item.id)).toEqual(['z', 'm', 'a', 'b']);
  expect(findRecipe('m')?.title).toBe('Renamed');
});
