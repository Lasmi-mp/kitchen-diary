import { afterEach, describe, expect, it, vi } from 'vitest'
import { forgetListHref, lastListHref, rememberListHref } from './last-list'

afterEach(() => {
  vi.restoreAllMocks()
  forgetListHref()
})

describe('last list href', () => {
  it('defaults to the plain list', () => {
    expect(lastListHref()).toBe('#/')
  })

  it('remembers a list hash with its state and keeps it in sessionStorage', () => {
    rememberListHref('#/?q=%D0%B1&fav=1')
    expect(lastListHref()).toBe('#/?q=%D0%B1&fav=1')
    expect(sessionStorage.getItem('kd.lastList')).toBe('#/?q=%D0%B1&fav=1')
  })

  it('reads sessionStorage when the module has nothing yet (a reload)', () => {
    rememberListHref('#/?c=soups')
    const stored = sessionStorage.getItem('kd.lastList')
    forgetListHref()
    sessionStorage.setItem('kd.lastList', stored!)
    expect(lastListHref()).toBe('#/?c=soups')
  })

  it('ignores anything that is not a list route', () => {
    rememberListHref('#/?fav=1')
    for (const bad of ['#/recipe/x', '#/settings', 'https://evil.example/', 'javascript:alert(1)', '#/fridge']) {
      rememberListHref(bad)
    }
    expect(lastListHref()).toBe('#/?fav=1')
    forgetListHref()
    sessionStorage.setItem('kd.lastList', 'javascript:alert(1)')
    expect(lastListHref()).toBe('#/')
  })

  it('works when storage throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    rememberListHref('#/?tag=a')
    expect(lastListHref()).toBe('#/?tag=a')
    forgetListHref()
    expect(lastListHref()).toBe('#/')
  })
})
