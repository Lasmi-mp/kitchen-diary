import { useSyncExternalStore } from 'react';

export type Route =
  /** `query`: the list state as written by encodeListState (`?q=…&fav=1`), absent for the plain list. */
  | { name: 'list'; query?: string }
  | { name: 'recipe'; id: string }
  | { name: 'edit'; id: string }
  | { name: 'new' }
  | { name: 'categories' }
  /** The product table, the calorie calculator and the user's own products. */
  | { name: 'products' }
  | { name: 'settings' }
  | { name: 'trash' }
  | { name: 'fridge' }
  /** Opening a shared recipe from a .kdiary file. */
  | { name: 'import' }
  /** A recipe link: `id` is the data after `#/s/` (`v1.…`, the recipe itself; see kdiary/link.ts),
      or an old-style id, which the screen explains. */
  | { name: 'shared'; id: string };

const LIST: Route = { name: 'list' };
const ID = /^[A-Za-z0-9_-]{1,80}$/;
/** A list state in the hash is short (see list-state.ts caps); anything far longer is not ours. */
const MAX_QUERY = 4000;
/** The data of a recipe link: base64url, a version prefix with a dot. Longer than any link the
    reader takes (kdiary/link.ts MAX_LINK_DATA), so a too-long one still reaches its explanation. */
const LINK_DATA = /^[A-Za-z0-9_.-]{1,20000}$/;

/** Parses the raw (not decoded) hash; anything unrecognised is the list. */
export function parseRoute(hash: string): Route {
  if (!hash.startsWith('#/')) return LIST;
  // The list with its search and filters: `#/?q=…`. The query is decoded by decodeListState.
  if (hash.startsWith('#/?')) {
    const query = hash.slice(2);
    return query.length > 1 && query.length <= MAX_QUERY ? { name: 'list', query } : { name: 'list' };
  }
  const parts = hash.slice(2).split('/');
  const [head, id, tail] = parts;
  if (parts.length === 1) {
    if (head === '') return { name: 'list' };
    if (head === 'new') return { name: 'new' };
    if (head === 'categories') return { name: 'categories' };
    if (head === 'products') return { name: 'products' };
    if (head === 'settings') return { name: 'settings' };
    if (head === 'trash') return { name: 'trash' };
    if (head === 'fridge') return { name: 'fridge' };
    if (head === 'import') return { name: 'import' };
  } else if (head === 'recipe' && ID.test(id)) {
    if (parts.length === 2) return { name: 'recipe', id };
    if (parts.length === 3 && tail === 'edit') return { name: 'edit', id };
  } else if (head === 's' && parts.length === 2 && LINK_DATA.test(id)) {
    return { name: 'shared', id };
  }
  return { name: 'list' };
}

export function routeToHash(route: Route): string {
  switch (route.name) {
    case 'list': return route.query && route.query.startsWith('?') && route.query.length > 1 ? `#/${route.query}` : '#/';
    case 'recipe': return `#/recipe/${route.id}`;
    case 'edit': return `#/recipe/${route.id}/edit`;
    case 'new': return '#/new';
    case 'categories': return '#/categories';
    case 'products': return '#/products';
    case 'settings': return '#/settings';
    case 'trash': return '#/trash';
    case 'fridge': return '#/fridge';
    case 'import': return '#/import';
    case 'shared': return `#/s/${route.id}`;
  }
}

/** Event fired after navigate and replaceRoute: replaceState fires no hashchange, and the
    hashchange of a hash assignment comes a task later, while a controlled input needs the new
    state at once. */
const REPLACED = 'kd-route-replaced';

/** Goes to the route with a new history entry ("back" returns here). */
export function navigate(route: Route): void {
  window.location.hash = routeToHash(route);
  window.dispatchEvent(new Event(REPLACED));
}

/**
 * Changes the address without a new history entry (typing in the search box: one entry per
 * keystroke would make "back" useless). Subscribers of useRoute are told at once.
 */
export function replaceRoute(route: Route): void {
  const hash = routeToHash(route);
  if (window.location.hash === hash || (hash === '#/' && window.location.hash === '')) return;
  window.history.replaceState(window.history.state, '', hash);
  window.dispatchEvent(new Event(REPLACED));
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
  window.addEventListener(REPLACED, onChange);
  // Back/forward between entries made by replaceState may fire popstate without hashchange.
  window.addEventListener('popstate', onChange);
  return () => {
    window.removeEventListener('hashchange', onChange);
    window.removeEventListener(REPLACED, onChange);
    window.removeEventListener('popstate', onChange);
  };
}

export function useRoute(): Route {
  return useSyncExternalStore(subscribe, getRouteSnapshot, () => LIST);
}
