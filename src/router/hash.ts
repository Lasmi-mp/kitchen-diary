import { useSyncExternalStore } from 'react';

export type Route =
  | { name: 'list' }
  | { name: 'recipe'; id: string }
  | { name: 'edit'; id: string }
  | { name: 'new' }
  | { name: 'categories' }
  | { name: 'settings' }
  | { name: 'trash' }
  | { name: 'shared'; id: string };

const LIST: Route = { name: 'list' };
const ID = /^[A-Za-z0-9_-]{1,80}$/;

/** Parses the raw (not decoded) hash; anything unrecognised is the list. */
export function parseRoute(hash: string): Route {
  if (!hash.startsWith('#/')) return LIST;
  const parts = hash.slice(2).split('/');
  const [head, id, tail] = parts;
  if (parts.length === 1) {
    if (head === '') return { name: 'list' };
    if (head === 'new') return { name: 'new' };
    if (head === 'categories') return { name: 'categories' };
    if (head === 'settings') return { name: 'settings' };
    if (head === 'trash') return { name: 'trash' };
  } else if (head === 'recipe' && ID.test(id)) {
    if (parts.length === 2) return { name: 'recipe', id };
    if (parts.length === 3 && tail === 'edit') return { name: 'edit', id };
  } else if (head === 's' && parts.length === 2 && ID.test(id)) {
    return { name: 'shared', id };
  }
  return { name: 'list' };
}

export function routeToHash(route: Route): string {
  switch (route.name) {
    case 'list': return '#/';
    case 'recipe': return `#/recipe/${route.id}`;
    case 'edit': return `#/recipe/${route.id}/edit`;
    case 'new': return '#/new';
    case 'categories': return '#/categories';
    case 'settings': return '#/settings';
    case 'trash': return '#/trash';
    case 'shared': return `#/s/${route.id}`;
  }
}

export function navigate(route: Route): void {
  window.location.hash = routeToHash(route);
}

let cachedHash: string | null = null;
let cachedRoute: Route = LIST;

/** Snapshot for useSyncExternalStore: same object while the hash is unchanged. */
export function getRouteSnapshot(): Route {
  const hash = window.location.hash;
  if (hash !== cachedHash) {
    cachedHash = hash;
    cachedRoute = parseRoute(hash);
  }
  return cachedRoute;
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

export function useRoute(): Route {
  return useSyncExternalStore(subscribe, getRouteSnapshot, () => LIST);
}
