import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { docFromPlainText } from '../domain/doc';
import { openDatabase } from './db';
import {
  DRAFT_NEW,
  TRASH_DAYS,
  allCategories,
  allRecipes,
  clearDraft,
  deleteRecipe,
  filterRecipes,
  ingredientKey,
  ingredientKeys,
  purgeExpired,
  purgeRecipe,
  readDraft,
  restoreRecipe,
  saveDraft,
  setLibrary,
  trashDaysLeft,
  findRecipe,
  initLibrary,
  normalizeRecipe,
  patchRecipe,
  saveRecipe,
  trashedRecipes,
  whenSaved,
  writeRecipe,
  type RecipeInput,
} from './library';

const LEGACY = 'kd.library';
const BACKUP = 'kd.library.backup';

/** A recipe as stage 1 stored it: without favorite and ratings. */
function legacyRecipe(id: string, extra: Record<string, unknown> = {}) {
  return { id, title: `Recipe ${id}`, categoryId: null, minutes: null, servings: null, ingredients: [], method: '', ...extra };
}

function draft(id: string, title = `Recipe ${id}`): RecipeInput {
  return { id, title, minutes: null, servings: null, ingredients: [], favorite: false, difficulty: null, taste: null };
}

const byId = <T extends { id: string }>(items: readonly T[]) => [...items].sort((a, b) => a.id.localeCompare(b.id));

/** Waits for every write, then loads everything back from storage as a fresh start would. */
async function restart() {
  await whenSaved();
  await initLibrary({ defaultCategories: false });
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
  await initLibrary({ defaultCategories: false });

  expect(byId(allRecipes()).map((item) => item.id)).toEqual(['a', 'b']);
  expect(findRecipe('a')).toMatchObject({ categoryIds: ['soups'], favorite: false, difficulty: null, taste: null, schemaVersion: 2 });
  expect(allCategories()).toEqual([{ id: 'soups', name: 'Soups', emoji: '' }]);
  expect(localStorage.getItem(LEGACY)).toBeNull();
  expect(localStorage.getItem(BACKUP)).toBe(raw);

  await restart();
  expect(byId(allRecipes()).map((item) => item.id)).toEqual(['a', 'b']);
  expect(allCategories()).toEqual([{ id: 'soups', name: 'Soups', emoji: '' }]);
});

test('повторний запуск нічого не ламає й не дублює', async () => {
  localStorage.setItem(LEGACY, JSON.stringify({ recipes: [legacyRecipe('a')], categories: [{ id: 'c', name: 'C' }] }));
  await initLibrary({ defaultCategories: false });
  await initLibrary({ defaultCategories: false });
  await initLibrary({ defaultCategories: false });
  expect(allRecipes()).toHaveLength(1);
  expect(allCategories()).toHaveLength(1);
  expect(localStorage.getItem(BACKUP)).not.toBeNull();
});

test('запис у базі не перезаписується старим записом з тим самим id', async () => {
  await initLibrary({ defaultCategories: false });
  saveRecipe(draft('a', 'From the database'), 'Soups');
  await whenSaved();
  const soups = allCategories()[0];

  localStorage.setItem(LEGACY, JSON.stringify({
    recipes: [legacyRecipe('a', { title: 'From localStorage' }), legacyRecipe('b')],
    categories: [{ id: soups.id, name: 'Renamed' }, { id: 'new', name: 'New' }],
  }));
  await initLibrary({ defaultCategories: false });

  expect(findRecipe('a')?.title).toBe('From the database');
  expect(findRecipe('b')).toBeDefined();
  expect(allCategories()).toEqual([{ id: soups.id, name: 'Soups', emoji: '' }, { id: 'new', name: 'New', emoji: '' }]);
  expect(localStorage.getItem(LEGACY)).toBeNull();
});

test('пошкоджений JSON лишається на місці й не читається', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  localStorage.setItem(LEGACY, '{"recipes": [');
  await initLibrary({ defaultCategories: false });
  expect(allRecipes()).toEqual([]);
  expect(localStorage.getItem(LEGACY)).toBe('{"recipes": [');
  expect(localStorage.getItem(BACKUP)).toBeNull();
});

test('збереження, видалення й patchRecipe переживають перезапуск', async () => {
  await initLibrary({ defaultCategories: false });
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
  expect(trashedRecipes().map((item) => item.id)).toEqual(['c']);
  expect(findRecipe('no-such')).toBeUndefined();
});

test('категорії, створені під час збереження, переживають перезапуск', async () => {
  await initLibrary({ defaultCategories: false });
  saveRecipe(draft('a'), 'Soups');
  saveRecipe(draft('b'), 'soups ');
  saveRecipe(draft('c'), 'Baking');
  const before = allCategories();
  expect(before.map((item) => item.name)).toEqual(['Soups', 'Baking']);

  await restart();
  expect(allCategories()).toEqual(before);
  expect(findRecipe('b')?.categoryIds).toEqual([before[0].id]);
});

test('невдалий запис не заважає наступним', async () => {
  await initLibrary({ defaultCategories: false });
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementationOnce(() => {
    throw new Error('quota');
  });
  saveRecipe(draft('lost'), '');
  saveRecipe(draft('kept'), '');
  await whenSaved();
  expect(error).toHaveBeenCalled();

  await initLibrary({ defaultCategories: false });
  expect(allRecipes().map((item) => item.id)).toEqual(['kept']);
});

test('без IndexedDB зошит лишається в localStorage, як раніше', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('indexedDB', undefined);
  localStorage.setItem(LEGACY, JSON.stringify({ recipes: [legacyRecipe('a')], categories: [] }));
  await initLibrary({ defaultCategories: false });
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
    await initLibrary({ defaultCategories: false });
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
  await initLibrary({ defaultCategories: false });
  await restart();
  expect(findRecipe('a')).toMatchObject({ difficulty: null, taste: null });
  expect(findRecipe('b')).toMatchObject({ difficulty: null, taste: null });
  expect(findRecipe('c')).toMatchObject({ difficulty: 2, taste: 4 });
});

test('порядок рецептів зберігається після перезапуску й перенесення', async () => {
  // Ids chosen so that the store's own order (by id) differs from the order of writing.
  localStorage.setItem(LEGACY, JSON.stringify({ recipes: [legacyRecipe('z'), legacyRecipe('m'), legacyRecipe('a')], categories: [] }));
  await initLibrary({ defaultCategories: false });
  expect(allRecipes().map((item) => item.id)).toEqual(['z', 'm', 'a']);
  saveRecipe(draft('b'), '');
  saveRecipe(draft('m', 'Renamed'), '');
  await whenSaved();
  await initLibrary({ defaultCategories: false });
  expect(allRecipes().map((item) => item.id)).toEqual(['z', 'm', 'a', 'b']);
  expect(findRecipe('m')?.title).toBe('Renamed');
});

describe('v2: запис, похідні поля, категорії', () => {
  test('кожен запис ставить updated = зараз і dirty; похідні поля перераховуються', async () => {
    await initLibrary({ defaultCategories: false });
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    saveRecipe({ ...draft('a'), ingredients: [{ name: '  Мʼясо  свиняче ', amount: 1, unit: 'kg' }], content: docFromPlainText('Step one\nStep two') }, '');
    expect(findRecipe('a')).toMatchObject({
      created: 1_000, updated: 1_000, dirty: true, plainText: 'Step one\nStep two', ingredientKeys: ["м'ясо свиняче"], schemaVersion: 2,
    });
    now.mockReturnValue(2_000);
    saveRecipe({ ...draft('a'), ingredients: [{ name: 'Flour', amount: null, unit: 'taste' }] });
    expect(findRecipe('a')).toMatchObject({ created: 1_000, updated: 2_000, ingredientKeys: ['flour'], plainText: 'Step one\nStep two' });
    now.mockReturnValue(3_000);
    patchRecipe('a', { favorite: true });
    expect(findRecipe('a')).toMatchObject({ updated: 3_000, dirty: true, favorite: true });
    now.mockRestore();
    await restart();
    expect(findRecipe('a')).toMatchObject({ updated: 3_000, dirty: true, favorite: true, ingredientKeys: ['flour'] });
  });

  test('без нового content рецепт зберігає свій документ як є', async () => {
    await initLibrary({ defaultCategories: false });
    const rich = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Bold', marks: [{ type: 'bold' }] }] }] };
    saveRecipe({ ...draft('a'), content: rich });
    saveRecipe({ ...draft('a'), title: 'Renamed' });
    expect(findRecipe('a')?.content).toEqual(rich);
    expect(findRecipe('a')?.plainText).toBe('Bold');
  });

  test('поле категорії міняє лише першу категорію, решта лишається', async () => {
    await initLibrary({ defaultCategories: false });
    saveRecipe({ ...draft('a'), categoryIds: ['x', 'y'] });
    saveRecipe(draft('a'), 'Soups');
    const soups = allCategories().find((item) => item.name === 'Soups');
    expect(soups).toEqual({ id: expect.any(String), name: 'Soups', emoji: '' });
    expect(findRecipe('a')?.categoryIds).toEqual([soups?.id, 'y']);
    saveRecipe(draft('a'), 'soups');
    expect(findRecipe('a')?.categoryIds).toEqual([soups?.id, 'y']);
    saveRecipe(draft('a'), '');
    expect(findRecipe('a')?.categoryIds).toEqual(['y']);
    saveRecipe(draft('a'));
    expect(findRecipe('a')?.categoryIds).toEqual(['y']);
  });

  test('запис категорій у meta має вигляд { items, updated, dirty }', async () => {
    await initLibrary({ defaultCategories: false });
    saveRecipe(draft('a'), 'Soups');
    await whenSaved();
    const db = await openDatabase();
    const record = await db.get('meta', 'categories');
    db.close();
    expect(record).toEqual({ items: [{ id: expect.any(String), name: 'Soups', emoji: '' }], updated: expect.any(Number), dirty: true });
  });

  test('filterRecipes і категорії працюють з кількома categoryIds', () => {
    setLibrary(
      [normalizeRecipe({ ...legacyRecipe('a'), categoryIds: ['soups', 'quick'] })!, normalizeRecipe({ ...legacyRecipe('b'), categoryIds: ['quick'] })!],
      [],
    );
    expect(filterRecipes('', 'soups').map((item) => item.id)).toEqual(['a']);
    expect(filterRecipes('', 'quick').map((item) => item.id)).toEqual(['a', 'b']);
    setLibrary([], []);
  });
});

describe('кошик', () => {
  const DAY = 24 * 60 * 60 * 1000;

  test('видалення переносить у кошик, нічого не стираючи; відновлення повертає', async () => {
    await initLibrary({ defaultCategories: false });
    saveRecipe({ ...draft('a'), ingredients: [{ name: 'Salt', amount: null, unit: 'taste' }], content: docFromPlainText('Cook') }, 'Soups');
    const base = Date.now() + 1000;
    const now = vi.spyOn(Date, 'now').mockReturnValue(base);
    deleteRecipe('a');
    now.mockRestore();
    expect(findRecipe('a')).toBeUndefined();
    expect(allRecipes()).toEqual([]);
    expect(filterRecipes('', null)).toEqual([]);
    expect(trashedRecipes()).toHaveLength(1);
    expect(trashedRecipes()[0]).toMatchObject({ id: 'a', deleted: true, purged: false, dirty: true, updated: base, plainText: 'Cook' });
    expect(trashDaysLeft(trashedRecipes()[0], base)).toBe(TRASH_DAYS);
    expect(trashDaysLeft(trashedRecipes()[0], base + (TRASH_DAYS - 1) * DAY + 1)).toBe(1);
    expect(trashDaysLeft(trashedRecipes()[0], base + 99 * DAY)).toBe(0);

    await restart();
    expect(trashedRecipes().map((item) => item.id)).toEqual(['a']);
    restoreRecipe('a');
    expect(trashedRecipes()).toEqual([]);
    expect(findRecipe('a')).toMatchObject({ deleted: false, plainText: 'Cook', ingredients: [{ name: 'Salt', amount: null, unit: 'taste' }] });
    await restart();
    expect(findRecipe('a')?.deleted).toBe(false);
  });

  test('видалити назавжди: лишається позначка без змісту, зникають фото й чернетка', async () => {
    await initLibrary({ defaultCategories: false });
    saveRecipe({ ...draft('a', 'Borshch'), ingredients: [{ name: 'Beet', amount: 1, unit: 'pcs' }], content: docFromPlainText('Cook'), imageIds: ['img1'], coverImageId: 'img1', coverThumb: 'data:x', favorite: true }, 'Soups');
    saveRecipe(draft('b'));
    await whenSaved();
    const db = await openDatabase();
    const blob = new Blob(['x']);
    await db.put('images', { id: 'img1', recipeId: 'a', blob, mime: 'image/webp', width: 1, height: 1, updated: 1, dirty: true });
    await db.put('images', { id: 'img2', recipeId: 'b', blob, mime: 'image/webp', width: 1, height: 1, updated: 1, dirty: true });
    db.close();
    await saveDraft('a', { title: 'draft' });

    purgeRecipe('a'); // not in the trash yet: nothing happens
    expect(findRecipe('a')).toBeDefined();
    deleteRecipe('a');
    purgeRecipe('a');
    expect(trashedRecipes()).toEqual([]);
    expect(findRecipe('a')).toBeUndefined();
    await whenSaved();

    const check = await openDatabase();
    const stone = await check.get('recipes', 'a');
    expect(stone).toMatchObject({
      id: 'a', title: 'Borshch', deleted: true, purged: true, dirty: true,
      ingredients: [], ingredientKeys: [], plainText: '', imageIds: [], coverImageId: null, coverThumb: null, categoryIds: [], favorite: false,
    });
    expect(await check.getAllKeys('images')).toEqual(['img2']);
    expect(await check.get('drafts', 'a')).toBeUndefined();
    check.close();
    expect(await readDraft('a')).toBeUndefined();

    await restart();
    expect(allRecipes().map((item) => item.id)).toEqual(['b']);
    expect(trashedRecipes()).toEqual([]);
    restoreRecipe('a');
    expect(findRecipe('a')).toBeUndefined();
  });

  test('purgeExpired стирає лише те, що пролежало в кошику довше TRASH_DAYS; initLibrary робить це сам', async () => {
    await initLibrary({ defaultCategories: false });
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - (TRASH_DAYS + 1) * DAY);
    saveRecipe(draft('old'));
    deleteRecipe('old');
    now.mockRestore();
    saveRecipe(draft('fresh'));
    saveRecipe(draft('live'));
    deleteRecipe('fresh');
    expect(trashedRecipes().map((item) => item.id).sort()).toEqual(['fresh', 'old']);

    await restart();
    expect(trashedRecipes().map((item) => item.id)).toEqual(['fresh']);
    expect(allRecipes().map((item) => item.id)).toEqual(['live']);
    await whenSaved();
    const db = await openDatabase();
    expect(await db.get('recipes', 'old')).toMatchObject({ purged: true, deleted: true });
    db.close();

    expect(purgeExpired(Date.now() + (TRASH_DAYS + 1) * DAY)).toBe(1);
    expect(trashedRecipes()).toEqual([]);
    expect(purgeExpired(Date.now() + 100 * DAY)).toBe(0);
  });
});

describe('чернетки', () => {
  test('у базі: зберегти, прочитати, прибрати; переживають перезапуск', async () => {
    await initLibrary({ defaultCategories: false });
    expect(await readDraft(DRAFT_NEW)).toBeUndefined();
    await saveDraft(DRAFT_NEW, { title: 'Soup' });
    await saveDraft('a', { title: 'A' });
    await restart();
    expect(await readDraft(DRAFT_NEW)).toMatchObject({ recipeId: DRAFT_NEW, content: { title: 'Soup' }, savedAt: expect.any(Number) });
    await clearDraft(DRAFT_NEW);
    expect(await readDraft(DRAFT_NEW)).toBeUndefined();
    expect((await readDraft('a'))?.content).toEqual({ title: 'A' });
  });

  test('без IndexedDB чернетки лежать у localStorage під kd.draft.<id>', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('indexedDB', undefined);
    await initLibrary({ defaultCategories: false });
    await saveDraft('a', { title: 'A' });
    expect(JSON.parse(localStorage.getItem('kd.draft.a') ?? '{}')).toMatchObject({ recipeId: 'a', content: { title: 'A' } });
    expect((await readDraft('a'))?.content).toEqual({ title: 'A' });
    localStorage.setItem('kd.draft.b', '{broken');
    expect(await readDraft('b')).toBeUndefined();
    await clearDraft('a');
    expect(localStorage.getItem('kd.draft.a')).toBeNull();
  });

  test('без initLibrary чернетки живуть у памʼяті, setLibrary їх забуває', async () => {
    // A fresh copy of the module: this one has never been through initLibrary({ defaultCategories: false }).
    vi.resetModules();
    const { saveDraft, readDraft, setLibrary } = await import('./library');
    setLibrary([], []);
    await saveDraft('a', { title: 'A' });
    expect((await readDraft('a'))?.content).toEqual({ title: 'A' });
    setLibrary([], []);
    expect(await readDraft('a')).toBeUndefined();
  });
});

describe('нормалізація', () => {
  test('ingredientKey: нижній регістр, пробіли, усі апострофи → один', () => {
    expect(ingredientKey("  М'ЯСО   Свиняче ")).toBe("м'ясо свиняче");
    for (const name of ['мʼясо', 'м’ясо', 'м`ясо', "м'ясо", 'м‘ясо']) expect(ingredientKey(name)).toBe("м'ясо");
    expect(ingredientKeys([
      { name: 'Мʼясо', amount: null, unit: 'g' }, { name: "м'ясо", amount: null, unit: 'g' }, { name: ' ', amount: null, unit: 'g' },
    ])).toEqual(["м'ясо"]);
  });

  test('normalizeRecipe не падає на смітті', () => {
    const garbage: unknown[] = [
      null, undefined, 0, 'x', [], { id: 5 }, { id: '' },
      { id: 'a', ingredients: 'no', categoryIds: 'no', tags: [1, null, 'Quick', ' quick '], content: 5, method: 7, imageIds: {}, source: 'x', appearance: 3, created: 'x' },
      { id: 'b', ingredients: [null, 1, { name: 5, unit: 'bogus', amount: -1 }], content: { no: 'type' } },
    ];
    for (const raw of garbage) expect(() => normalizeRecipe(raw)).not.toThrow();
    const a = normalizeRecipe(garbage[7], 42)!;
    expect(a).toMatchObject({ id: 'a', title: '', ingredients: [], categoryIds: [], tags: ['Quick'], plainText: '', imageIds: [], source: { kind: 'own' }, appearance: null, created: 0, updated: 42 });
    expect(normalizeRecipe(garbage[8])?.ingredients).toEqual([{ name: '', amount: null, unit: 'taste' }]);
    const hostile = { get id() { throw new Error('boom'); } };
    expect(normalizeRecipe(hostile)).toBeNull();
  });

  test('normalizeRecipe лишає запис v2 таким, як він є', () => {
    const v2 = normalizeRecipe({ ...legacyRecipe('a', { categoryId: 'soups', method: 'Cook' }), created: 10 })!;
    const again = normalizeRecipe({ ...v2, dirty: false })!;
    expect(again).toEqual({ ...v2, dirty: false });
  });
});

describe('updated ніколи не йде назад', () => {
  test('кожна зміна наявного рецепта: updated = max(зараз, попереднє + 1), dirty = true', async () => {
    await initLibrary({ defaultCategories: false });
    const clock = vi.spyOn(Date, 'now').mockReturnValue(10_000);
    saveRecipe(draft('a'));
    expect(findRecipe('a')).toMatchObject({ created: 10_000, updated: 10_000 }); // new: just now
    clock.mockReturnValue(5_000); // this device's clock is behind
    saveRecipe({ ...draft('a'), title: 'Again' });
    expect(findRecipe('a')).toMatchObject({ updated: 10_001, dirty: true });
    patchRecipe('a', { favorite: true });
    expect(findRecipe('a')?.updated).toBe(10_002);
    deleteRecipe('a');
    expect(trashedRecipes()[0].updated).toBe(10_003);
    restoreRecipe('a');
    expect(findRecipe('a')?.updated).toBe(10_004);
    deleteRecipe('a');
    purgeRecipe('a');
    clock.mockRestore();
    await whenSaved();
    const db = await openDatabase();
    expect(await db.get('recipes', 'a')).toMatchObject({ updated: 10_006, purged: true, dirty: true });
    db.close();
  });
});

describe('невдалий запис видно, а памʼять не бреше', () => {
  test('IndexedDB: writeRecipe відхиляється, новий рецепт і нова категорія відкочуються', async () => {
    await initLibrary({ defaultCategories: false });
    saveRecipe(draft('a', 'Stored'), 'Soups');
    await whenSaved();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementationOnce(() => {
      throw new Error('quota');
    });
    const { recipe, written } = writeRecipe(draft('b', 'New'), 'Baking');
    expect(recipe.title).toBe('New');
    expect(findRecipe('b')).toBeDefined(); // shown at once…
    await expect(written).rejects.toThrow('quota');
    expect(findRecipe('b')).toBeUndefined(); // …and taken back when it could not be stored
    expect(allCategories().map((item) => item.name)).toEqual(['Soups']);

    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementationOnce(() => {
      throw new Error('quota');
    });
    const edit = writeRecipe(draft('a', 'Edited'));
    await expect(edit.written).rejects.toThrow();
    expect(findRecipe('a')?.title).toBe('Stored');

    const ok = writeRecipe(draft('a', 'Edited again'));
    await expect(ok.written).resolves.toBeUndefined();
    await restart();
    expect(findRecipe('a')?.title).toBe('Edited again');
    expect(findRecipe('b')).toBeUndefined();
  });

  test('localStorage: відмова setItem теж видна й відкочується', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('indexedDB', undefined);
    await initLibrary({ defaultCategories: false });
    expect(writeRecipe(draft('a')).written).toBeNull();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    const failed = writeRecipe(draft('b'));
    await expect(failed.written).rejects.toThrow();
    expect(findRecipe('b')).toBeUndefined();
    expect(findRecipe('a')).toBeDefined();
  });
});
