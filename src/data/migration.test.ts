import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { DB_NAME, openDatabase } from './db';
import {
  allCategories, allRecipes, findRecipe, getStorageStatus, initLibrary, readDraft, saveRecipe, whenSaved, writeRecipe, type Recipe,
} from './library';

// The move from the stage 1 storage (IndexedDB v1 and the older localStorage record) to the v2
// model must not lose a single recipe or category, and must leave v2 records behind.

const V1_RECIPES = [
  {
    id: 'borshch',
    title: 'Borshch',
    categoryId: 'soups',
    minutes: 120,
    servings: 6,
    ingredients: [
      { name: 'Beetroot', amount: 2, unit: 'pcs' },
      { name: 'Мʼясо  ', amount: 0.5, unit: 'kg' },
      { name: "м'ясо", amount: null, unit: 'taste' },
    ],
    method: 'Simmer the beans.\nAdd the beetroot.\n\nRest for half an hour.',
    created: 1_700_000_000_000,
    favorite: true,
    difficulty: 4,
    taste: 5,
  },
  {
    id: 'deruny',
    title: 'Deruny',
    categoryId: null,
    minutes: null,
    servings: null,
    ingredients: [],
    method: '',
    created: 1_700_000_100_000,
    favorite: false,
    difficulty: null,
    taste: null,
  },
  // Written before ratings existed and without a timestamp.
  { id: 'kvas', title: 'Kvas', categoryId: 'drinks', minutes: null, servings: 10, ingredients: [], method: 'Wait three days.' },
];

const V1_CATEGORIES = { items: [{ id: 'soups', name: 'Soups' }, { id: 'drinks', name: 'Drinks' }] };

/** A database exactly as stage 1 left it: version 1, old-shape records. */
function createV1Database(recipes: object[], categories: object | null): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('recipes', { keyPath: 'id' });
      db.createObjectStore('meta');
      const tx = request.transaction!;
      recipes.forEach((recipe) => tx.objectStore('recipes').put(recipe));
      if (categories) tx.objectStore('meta').put(categories, 'categories');
    };
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
    request.onerror = () => reject(request.error);
  });
}

async function rawDatabase() {
  await whenSaved();
  const db = await openDatabase();
  const result = {
    version: db.version,
    stores: [...db.objectStoreNames].sort(),
    recipes: await db.getAll('recipes'),
    categories: await db.get('meta', 'categories'),
    imageIndexes: [...db.transaction('images').store.indexNames],
  };
  db.close();
  return result;
}

const V2_KEYS = [
  'appearance', 'categoryIds', 'content', 'coverImageId', 'coverThumb', 'created', 'deleted', 'difficulty', 'dirty',
  'favorite', 'id', 'imageIds', 'ingredientKeys', 'ingredients', 'minutes', 'plainText', 'purged', 'schemaVersion',
  'servings', 'source', 'tags', 'taste', 'title', 'updated',
];

function expectV2(recipe: Recipe) {
  expect(Object.keys(recipe).sort()).toEqual(V2_KEYS);
  expect(recipe).toMatchObject({
    schemaVersion: 2, deleted: false, purged: false, dirty: true, tags: [], imageIds: [], coverImageId: null,
    coverThumb: null, appearance: null, source: { kind: 'own' },
  });
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('indexedDB', new IDBFactory());
});

afterEach(async () => {
  await whenSaved();
  vi.unstubAllGlobals();
});

test('база v1 переходить на v2: кожен рецепт і категорія на місці, з правильними полями', async () => {
  await createV1Database(V1_RECIPES, V1_CATEGORIES);
  const before = Date.now();
  await initLibrary({ defaultCategories: false });

  expect(allRecipes().map((item) => item.id)).toEqual(['kvas', 'borshch', 'deruny']); // by created; 0 comes first
  const borshch = findRecipe('borshch')!;
  expectV2(borshch);
  expect(borshch).toMatchObject({
    title: 'Borshch',
    categoryIds: ['soups'],
    minutes: 120,
    servings: 6,
    favorite: true,
    difficulty: 4,
    taste: 5,
    created: 1_700_000_000_000,
    updated: 1_700_000_000_000,
    ingredients: V1_RECIPES[0].ingredients,
    ingredientKeys: ['beetroot', "м'ясо"],
    plainText: 'Simmer the beans.\nAdd the beetroot.\n\nRest for half an hour.',
  });
  expect(borshch.content).toEqual({
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Simmer the beans.' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Add the beetroot.' }] },
      { type: 'paragraph' },
      { type: 'paragraph', content: [{ type: 'text', text: 'Rest for half an hour.' }] },
    ],
  });
  expect(findRecipe('deruny')).toMatchObject({ categoryIds: [], plainText: '', favorite: false, difficulty: null, taste: null });
  const kvas = findRecipe('kvas')!;
  expectV2(kvas);
  expect(kvas).toMatchObject({ categoryIds: ['drinks'], servings: 10, plainText: 'Wait three days.', favorite: false, difficulty: null, taste: null, created: 0 });
  expect(kvas.updated).toBeGreaterThanOrEqual(before);

  expect(allCategories()).toEqual([
    { id: 'soups', name: 'Soups', emoji: '' },
    { id: 'drinks', name: 'Drinks', emoji: '' },
  ]);

  // The database itself now holds v2 records, written once.
  const raw = await rawDatabase();
  expect(raw.version).toBe(2);
  expect(raw.stores).toEqual(['drafts', 'images', 'meta', 'recipes']);
  expect(raw.imageIndexes).toEqual(['recipeId']);
  expect(raw.recipes).toHaveLength(3);
  for (const record of raw.recipes) {
    expectV2(record);
    expect(record).not.toHaveProperty('categoryId');
    expect(record).not.toHaveProperty('method');
  }
  expect(raw.recipes.find((item) => item.id === 'borshch')).toEqual(borshch);
  expect(raw.categories).toEqual({ items: allCategories(), updated: expect.any(Number), dirty: true });
});

test('після переходу повторні запуски нічого не міняють і не дублюють', async () => {
  await createV1Database(V1_RECIPES, V1_CATEGORIES);
  await initLibrary({ defaultCategories: false });
  const first = await rawDatabase();
  await initLibrary({ defaultCategories: false });
  await initLibrary({ defaultCategories: false });
  const again = await rawDatabase();
  expect(again.recipes).toEqual(first.recipes);
  expect(again.categories).toEqual(first.categories);
  expect(allRecipes()).toHaveLength(3);
});

test('після переходу рецепт редагується й зберігається як звичайно', async () => {
  await createV1Database(V1_RECIPES, V1_CATEGORIES);
  await initLibrary({ defaultCategories: false });
  saveRecipe({ id: 'borshch', title: 'Red borshch' }, 'Soups');
  await initLibrary({ defaultCategories: false });
  expect(findRecipe('borshch')).toMatchObject({ title: 'Red borshch', categoryIds: ['soups'], favorite: true, taste: 5, plainText: expect.stringContaining('beetroot') });
});

test('база v1 без категорій і без рецептів відкривається', async () => {
  await createV1Database([], null);
  await initLibrary({ defaultCategories: false });
  expect(allRecipes()).toEqual([]);
  expect(allCategories()).toEqual([]);
  const raw = await rawDatabase();
  expect(raw.version).toBe(2);
  expect(raw.categories).toBeUndefined();
});

test('дивні записи бази v1 не губляться під час переходу', async () => {
  const odd = { id: 'odd', title: 42, ingredients: 'none', method: null };
  const unreadable = { id: 7, title: 'A number for an id' };
  await createV1Database([...V1_RECIPES, odd, unreadable], V1_CATEGORIES);
  await initLibrary({ defaultCategories: false });
  expect(findRecipe('odd')).toMatchObject({ title: '', ingredients: [], plainText: '' });
  expect(allRecipes()).toHaveLength(4);
  // A record the app cannot read is not shown, but it stays in the database untouched.
  const raw = await rawDatabase();
  expect(raw.recipes).toHaveLength(5);
  expect(raw.recipes).toContainEqual(unreadable);
});

test('старий запис у localStorage переходить у базу v2 з тими самими даними', async () => {
  const raw = JSON.stringify({ recipes: V1_RECIPES, categories: V1_CATEGORIES.items });
  localStorage.setItem('kd.library', raw);
  await initLibrary({ defaultCategories: false });

  expect(allRecipes().map((item) => item.id).sort()).toEqual(['borshch', 'deruny', 'kvas']);
  const borshch = findRecipe('borshch')!;
  expectV2(borshch);
  expect(borshch).toMatchObject({ categoryIds: ['soups'], favorite: true, difficulty: 4, taste: 5, ingredientKeys: ['beetroot', "м'ясо"] });
  // A record without a timestamp gets one, so that the order of writing survives.
  expect(findRecipe('kvas')?.created).toBeGreaterThan(0);
  expect(findRecipe('kvas')?.updated).toBe(findRecipe('kvas')?.created);
  expect(allCategories()).toEqual([
    { id: 'soups', name: 'Soups', emoji: '' },
    { id: 'drinks', name: 'Drinks', emoji: '' },
  ]);
  expect(localStorage.getItem('kd.library')).toBeNull();
  expect(localStorage.getItem('kd.library.backup')).toBe(raw);

  const stored = await rawDatabase();
  expect(stored.recipes).toHaveLength(3);
  stored.recipes.forEach(expectV2);
  expect(stored.categories).toEqual({ items: allCategories(), updated: expect.any(Number), dirty: true });
});

test('без IndexedDB старий запис читається у v2 і переписується у v2 при першій зміні', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('indexedDB', undefined);
  localStorage.setItem('kd.library', JSON.stringify({ recipes: V1_RECIPES, categories: V1_CATEGORIES.items }));
  await initLibrary({ defaultCategories: false });
  expect(findRecipe('borshch')).toMatchObject({ categoryIds: ['soups'], plainText: expect.stringContaining('beans'), favorite: true });
  expect(allCategories()[0]).toEqual({ id: 'soups', name: 'Soups', emoji: '' });

  saveRecipe({ id: 'new', title: 'New' }, 'Baking');
  const stored = JSON.parse(localStorage.getItem('kd.library') ?? '{}');
  expect(stored.recipes).toHaveLength(4);
  stored.recipes.forEach(expectV2);
  expect(stored.categories).toHaveLength(3);
  expect(stored.categoriesDirty).toBe(true);

  await initLibrary({ defaultCategories: false });
  expect(allRecipes()).toHaveLength(4);
  expect(findRecipe('borshch')).toMatchObject({ favorite: true, difficulty: 4, taste: 5, categoryIds: ['soups'] });

  // When IndexedDB comes back, the v2 record moves into the database like the stage 1 one did.
  vi.stubGlobal('indexedDB', new IDBFactory());
  await initLibrary({ defaultCategories: false });
  expect(allRecipes()).toHaveLength(4);
  expect(findRecipe('new')).toMatchObject({ title: 'New', schemaVersion: 2 });
  expect(allCategories().map((item) => item.name)).toEqual(['Soups', 'Drinks', 'Baking']);
});

describe('коли базою користуватися не можна', () => {
  /** A stage 1 tab that is still open: it holds v1 and ignores requests to let go. */
  async function holdV1(): Promise<IDBDatabase> {
    await createV1Database(V1_RECIPES, V1_CATEGORIES);
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  test('база заблокована іншою вкладкою: initLibrary не чекає вічно, зошит не вдає порожнього й нікуди не пише', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const old = await holdV1();
    await initLibrary({ defaultCategories: false, blockedAfterMs: 30 });
    expect(getStorageStatus()).toBe('blocked');
    expect(allRecipes()).toEqual([]);
    const { written } = writeRecipe({ id: 'x', title: 'Written while blocked' });
    await expect(written).rejects.toThrow();
    expect(findRecipe('x')).toBeUndefined();
    expect(localStorage.getItem('kd.library')).toBeNull();
    expect(await readDraft('x')).toBeUndefined();

    // The other tab closes: the diary finishes loading by itself.
    old.close();
    await vi.waitFor(() => expect(getStorageStatus()).toBe('ready'));
    expect(allRecipes()).toHaveLength(3);
    expect(findRecipe('borshch')).toMatchObject({ schemaVersion: 2, categoryIds: ['soups'] });
  });

  test('інша вкладка відкрила новішу версію: зʼєднання закривається, видима вкладка перезавантажується', async () => {
    const reload = vi.fn();
    await initLibrary({ defaultCategories: false, reload });
    saveRecipe({ id: 'a', title: 'Before' });
    await whenSaved();
    const newer = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 3);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    newer.close();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(getStorageStatus()).toBe('closed');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(writeRecipe({ id: 'b', title: 'After' }).written).rejects.toThrow();
  });

  test('схована вкладка перезавантажується, коли її знову покажуть', async () => {
    const reload = vi.fn();
    await initLibrary({ defaultCategories: false, reload });
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const newer = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open(DB_NAME, 3);
      request.onsuccess = () => resolve(request.result);
    });
    newer.close();
    expect(getStorageStatus()).toBe('closed');
    expect(reload).not.toHaveBeenCalled();
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  test('невдалий перехід v1 → v2: повідомлення замість порожнього зошита, без запису в localStorage; v1 цілий', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await createV1Database(V1_RECIPES, V1_CATEGORIES);
    const update = vi.spyOn(IDBCursor.prototype, 'update').mockImplementation(() => {
      throw new Error('quota');
    });
    await initLibrary({ defaultCategories: false });
    expect(getStorageStatus()).toBe('broken');
    expect(allRecipes()).toEqual([]);
    await expect(writeRecipe({ id: 'x', title: 'X' }).written).rejects.toThrow();
    expect(localStorage.getItem('kd.library')).toBeNull();

    update.mockRestore();
    await initLibrary({ defaultCategories: false });
    expect(getStorageStatus()).toBe('ready');
    expect(allRecipes()).toHaveLength(3);
  });

  test('база вже містила зошит (є backup), а відкрити її не вдалося: повідомлення, не порожній localStorage-зошит', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    localStorage.setItem('kd.library.backup', '{"recipes":[],"categories":[]}');
    vi.stubGlobal('indexedDB', { open() { throw new Error('denied'); } });
    await initLibrary({ defaultCategories: false });
    expect(getStorageStatus()).toBe('broken');
    await expect(writeRecipe({ id: 'x', title: 'X' }).written).rejects.toThrow();
    expect(localStorage.getItem('kd.library')).toBeNull();
  });
});

describe('злиття зі старим записом і копії', () => {
  test('для однакового id перемагає новіший updated, рецепт stage 1 без updated базу не перезаписує', async () => {
    await initLibrary({ defaultCategories: false });
    saveRecipe({ id: 'a', title: 'A in the database' });
    saveRecipe({ id: 'b', title: 'B in the database' });
    saveRecipe({ id: 'c', title: 'C in the database' });
    await whenSaved();
    const a = findRecipe('a')!;
    const b = findRecipe('b')!;
    localStorage.setItem('kd.library', JSON.stringify({
      recipes: [
        { ...a, title: 'A newer in localStorage', updated: a.updated + 1000 },
        { ...b, title: 'B older in localStorage', updated: b.updated - 1000 },
        { id: 'c', title: 'C from stage 1', categoryId: null, method: '' },
      ],
      categories: [],
    }));
    await initLibrary({ defaultCategories: false });
    expect(findRecipe('a')?.title).toBe('A newer in localStorage');
    expect(findRecipe('b')?.title).toBe('B in the database');
    expect(findRecipe('c')?.title).toBe('C in the database');
    await initLibrary({ defaultCategories: false });
    expect(findRecipe('a')?.title).toBe('A newer in localStorage');
  });

  test('наявний kd.library.backup ніколи не перезаписується; однаковий не дублюється', async () => {
    localStorage.setItem('kd.library.backup', 'an older copy');
    const first = JSON.stringify({ recipes: [V1_RECIPES[0]], categories: [] });
    localStorage.setItem('kd.library', first);
    await initLibrary({ defaultCategories: false });
    expect(localStorage.getItem('kd.library.backup')).toBe('an older copy');
    expect(localStorage.getItem('kd.library.backup.2')).toBe(first);

    localStorage.setItem('kd.library', first); // the same text again (another old tab wrote it back)
    await initLibrary({ defaultCategories: false });
    expect(localStorage.getItem('kd.library.backup.3')).toBeNull();
    expect(localStorage.getItem('kd.library')).toBeNull();

    const second = JSON.stringify({ recipes: [V1_RECIPES[1]], categories: [] });
    localStorage.setItem('kd.library', second);
    await initLibrary({ defaultCategories: false });
    expect(localStorage.getItem('kd.library.backup.3')).toBe(second);
    expect(localStorage.getItem('kd.library.backup')).toBe('an older copy');
  });
});
