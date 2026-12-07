import { act, renderHook } from '@testing-library/react';
import { getRouteSnapshot, navigate, parseRoute, replaceRoute, routeToHash, useRoute, type Route } from './hash';
import { decodeListState, emptyListState, encodeListState } from '../domain/list-state';

test.each<[string, Route]>([
  ['', { name: 'list' }], ['#', { name: 'list' }], ['#/', { name: 'list' }],
  ['#/recipe/abc_1-Z', { name: 'recipe', id: 'abc_1-Z' }],
  ['#/recipe/abc/edit', { name: 'edit', id: 'abc' }],
  ['#/new', { name: 'new' }], ['#/categories', { name: 'categories' }], ['#/products', { name: 'products' }],
  ['#/settings', { name: 'settings' }], ['#/trash', { name: 'trash' }], ['#/s/1AbC', { name: 'shared', id: '1AbC' }],
  ['#/s/v1.' + 'x'.repeat(7000), { name: 'shared', id: 'v1.' + 'x'.repeat(7000) }],
  ['#/fridge', { name: 'fridge' }], ['#/?', { name: 'list' }], ['#/import', { name: 'import' }],
  ['#/?q=%D0%B1%D0%BE%D1%80%D1%89&fav=1', { name: 'list', query: '?q=%D0%B1%D0%BE%D1%80%D1%89&fav=1' }],
])('parseRoute(%j)', (hash, route) => expect(parseRoute(hash)).toEqual(route));

test.each(['#/recipe/', '#/recipe/a b', '#/recipe/a/b/c', '#/щось', '#/s/', '#/s/' + 'x'.repeat(20001), '#/s/a b', '#/s/a%20b', '#/s/v1.x/y',
  '#/recipe/%3Cscript%3E', '#id_token=abc&state=1', '#/trash/x', '#/Trash', '#/fridge/x', '#/import/x', '#/Import', '#/?' + 'x'.repeat(5000)])('сміття %j → список', hash => {
  expect(parseRoute(hash)).toEqual({ name: 'list' });
});

test('routeToHash обернений до parseRoute', () => {
  const routes: Route[] = [{ name: 'list' }, { name: 'recipe', id: 'a1' }, { name: 'edit', id: 'a1' },
    { name: 'new' }, { name: 'categories' }, { name: 'products' }, { name: 'settings' }, { name: 'trash' }, { name: 'shared', id: 'Zz9' },
    { name: 'fridge' }, { name: 'import' }, { name: 'list', query: '?q=a%26b&has=x%2Cy,z&sort=title' }];
  for (const r of routes) expect(parseRoute(routeToHash(r))).toEqual(r);
});

test('стан списку проходить через адресу без втрат, і рядок без стану — це просто список', () => {
  const state = { ...emptyListState(), q: 'м’ясо & 50%', tags: ['Суп'], has: ['chicken', 'сир, твердий'], fav: true, sort: 'title' as const };
  const hash = routeToHash({ name: 'list', query: encodeListState(state) });
  expect(hash.startsWith('#/?q=')).toBe(true);
  const route = parseRoute(hash);
  expect(route.name === 'list' && decodeListState(route.query ?? '')).toEqual(state);
  expect(routeToHash({ name: 'list', query: encodeListState(emptyListState()) })).toBe('#/');
  expect(routeToHash({ name: 'list', query: '' })).toBe('#/');
  // what the categories screen and tag chips build by hand
  const byCategory = '#/' + encodeListState({ ...emptyListState(), category: 'soups' });
  expect(parseRoute(byCategory)).toEqual({ name: 'list', query: '?c=soups' });
  const byTag = '#/' + encodeListState({ ...emptyListState(), tags: ['Швидко'] });
  const tagRoute = parseRoute(byTag);
  expect(tagRoute.name === 'list' && decodeListState(tagRoute.query ?? '').tags).toEqual(['Швидко']);
});

describe('useRoute', () => {
  beforeEach(() => { window.location.hash = ''; });

  test('знімок стабільний, поки хеш не змінився', () => {
    window.location.hash = '#/recipe/abc';
    expect(getRouteSnapshot()).toBe(getRouteSnapshot());
  });

  test('реагує на navigate і hashchange', async () => {
    const { result } = renderHook(() => useRoute());
    expect(result.current).toEqual({ name: 'list' });
    await act(async () => {
      navigate({ name: 'recipe', id: 'x1' });
      await new Promise(r => setTimeout(r, 0));
    });
    expect(result.current).toEqual({ name: 'recipe', id: 'x1' });
  });

  test('replaceRoute міняє адресу без нового запису в історії й одразу повідомляє', () => {
    window.location.hash = '#/';
    const { result } = renderHook(() => useRoute());
    const length = history.length;
    act(() => replaceRoute({ name: 'list', query: '?q=a' }));
    expect(location.hash).toBe('#/?q=a');
    expect(history.length).toBe(length);
    expect(result.current).toEqual({ name: 'list', query: '?q=a' });
    act(() => replaceRoute({ name: 'list' }));
    expect(result.current).toEqual({ name: 'list' });
  });

  test('рендер не змінює посилання без зміни хеша', () => {
    window.location.hash = '#/settings';
    const { result, rerender } = renderHook(() => useRoute());
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });
});
