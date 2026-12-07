import { useEffect } from 'react'
import { routeToHash, type Route } from '../router/hash'

const isTyping = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

function focusSearch(tries = 10): void {
  // A retry can fire after the page is gone (a test's environment torn down): nothing to focus.
  if (typeof document === 'undefined') return
  const field = document.querySelector<HTMLInputElement>('.kd-search-input')
  if (field) {
    field.focus()
    field.select()
  } else if (tries > 0) {
    setTimeout(() => focusSearch(tries - 1), 30)
  }
}

/**
 * Keyboard shortcuts for a computer (architecture §10):
 *   /            go to the search field (from any screen);
 *   N            a new recipe;
 *   Ctrl/⌘ + S   save the recipe being edited (works while typing too).
 * Single letters do nothing while the person is typing or holds a modifier.
 */
export function useShortcuts(route: Route): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return
      const editing = route.name === 'new' || route.name === 'edit'
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.code === 'KeyS') {
        if (!editing) return
        const form = document.querySelector<HTMLFormElement>('form.kd-editor')
        if (!form) return
        event.preventDefault()
        form.requestSubmit()
        return
      }
      if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return
      if (event.key === '/') {
        event.preventDefault()
        if (route.name !== 'list') window.location.hash = routeToHash({ name: 'list' })
        focusSearch()
      } else if (event.code === 'KeyN' && !editing) {
        event.preventDefault()
        window.location.hash = routeToHash({ name: 'new' })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [route.name])
}
