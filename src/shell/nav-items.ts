import type { StringKey } from '../i18n/strings'
import type { Route } from '../router/hash'

const svg = (body: string) =>
  `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`

export const NAV_ITEMS: readonly { route: Route; labelKey: StringKey; icon: string }[] = [
  {
    route: { name: 'list' },
    labelKey: 'nav.recipes',
    icon: svg('<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 21V5"/><path d="M9 8h6"/>'),
  },
  {
    route: { name: 'categories' },
    labelKey: 'nav.categories',
    icon: svg('<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>'),
  },
  {
    route: { name: 'products' },
    labelKey: 'nav.products',
    icon: svg('<path d="M12 7c-3-2.5-8-1-8 4.5C4 16 7 21 9.5 21c1 0 1.5-.5 2.5-.5s1.5.5 2.5.5C17 21 20 16 20 11.5c0-5.5-5-7-8-4.5z"/><path d="M12 7c0-2 1-3.5 3-4"/>'),
  },
  {
    route: { name: 'settings' },
    labelKey: 'nav.settings',
    icon: svg('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>'),
  },
]
