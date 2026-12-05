import { act, renderHook } from '@testing-library/react';
import { getRouteSnapshot, navigate, parseRoute, routeToHash, useRoute, type Route } from './hash';

test.each<[string, Route]>([
  ['', { name: 'list' }], ['#', { name: 'list' }], ['#/', { name: 'list' }],
  ['#/recipe/abc_1-Z', { name: 'recipe', id: 'abc_1-Z' }],
  ['#/recipe/abc/edit', { name: 'edit', id: 'abc' }],
  ['#/new', { name: 'new' }], ['#/categories', { name: 'categories' }],
  ['#/settings', { name: 'settings' }], ['#/trash', { name: 'trash' }], ['#/s/1AbC', { name: 'shared', id: '1AbC' }],
])('parseRoute(%j)', (hash, route) => expect(parseRoute(hash)).toEqual(route));

test.each(['#/recipe/', '#/recipe/a b', '#/recipe/a/b/c', '#/щось', '#/s/', '#/s/' + 'x'.repeat(81),
  '#/recipe/%3Cscript%3E', '#id_token=abc&state=1', '#/trash/x', '#/Trash'])('сміття %j → список', hash => {
  expect(parseRoute(hash)).toEqual({ name: 'list' });
});

test('routeToHash обернений до parseRoute', () => {
  const routes: Route[] = [{ name: 'list' }, { name: 'recipe', id: 'a1' }, { name: 'edit', id: 'a1' },
    { name: 'new' }, { name: 'categories' }, { name: 'settings' }, { name: 'trash' }, { name: 'shared', id: 'Zz9' }];
  for (const r of routes) expect(parseRoute(routeToHash(r))).toEqual(r);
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

  test('рендер не змінює посилання без зміни хеша', () => {
    window.location.hash = '#/settings';
    const { result, rerender } = renderHook(() => useRoute());
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });
});
