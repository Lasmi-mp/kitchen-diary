import { describe, expect, it, vi } from 'vitest'
import { busyRoute, startAutoUpdate, type UpdateEnv } from './auto-update'

function makeEnv(start: { controller: unknown; hash: string }) {
  const world = { hash: start.hash, reloads: 0, updates: 0 }
  let onControl = () => {}
  let onRoute = () => {}
  let onVisible = () => {}
  const registration = { update: () => (world.updates++, Promise.resolve()) }
  const register = vi.fn(() => Promise.resolve(registration as unknown as ServiceWorkerRegistration))
  const env: UpdateEnv = {
    workers: {
      controller: start.controller,
      register,
      addEventListener: ((type: string, listener: () => void) => {
        if (type === 'controllerchange') onControl = listener
      }) as ServiceWorkerContainer['addEventListener'],
    },
    swUrl: '/kitchen-diary/sw.js',
    scope: '/kitchen-diary/',
    hash: () => world.hash,
    reload: () => void world.reloads++,
    onRouteChange: (listener) => void (onRoute = listener),
    onVisible: (listener) => void (onVisible = listener),
  }
  return {
    env, world, register,
    newVersionTakesOver: () => onControl(),
    goTo(hash: string) {
      world.hash = hash
      onRoute()
    },
    lookAgain: () => onVisible(),
  }
}

describe('updating without a question', () => {
  it('knows the routes where a reload would interrupt typing', () => {
    expect(busyRoute('#/new')).toBe(true)
    expect(busyRoute('#/recipe/abc/edit')).toBe(true)
    expect(busyRoute('#/recipe/abc')).toBe(false)
    expect(busyRoute('#/')).toBe(false)
    expect(busyRoute('')).toBe(false)
  })

  it('registers the worker and reloads once when a new version takes over', () => {
    const t = makeEnv({ controller: {}, hash: '#/' })
    startAutoUpdate(t.env)
    expect(t.register).toHaveBeenCalledWith('/kitchen-diary/sw.js', { scope: '/kitchen-diary/' })
    expect(t.world.reloads).toBe(0)
    t.newVersionTakesOver()
    expect(t.world.reloads).toBe(1)
    // Whatever happens next, the page is reloaded once, not in a loop.
    t.newVersionTakesOver()
    t.goTo('#/settings')
    expect(t.world.reloads).toBe(1)
  })

  it('does not reload on the very first visit, when the first worker takes control', () => {
    const t = makeEnv({ controller: null, hash: '#/' })
    startAutoUpdate(t.env)
    t.newVersionTakesOver()
    t.goTo('#/settings')
    expect(t.world.reloads).toBe(0)
  })

  it('waits while a recipe is being written and reloads after the editor is left', () => {
    const t = makeEnv({ controller: {}, hash: '#/new' })
    startAutoUpdate(t.env)
    t.newVersionTakesOver()
    expect(t.world.reloads).toBe(0)
    t.goTo('#/recipe/abc/edit')
    expect(t.world.reloads).toBe(0)
    t.goTo('#/recipe/abc')
    expect(t.world.reloads).toBe(1)
  })

  it('does not reload on a route change while nothing new has arrived', () => {
    const t = makeEnv({ controller: {}, hash: '#/' })
    startAutoUpdate(t.env)
    t.goTo('#/settings')
    expect(t.world.reloads).toBe(0)
  })

  it('looks for a new version each time the page is looked at again', async () => {
    const t = makeEnv({ controller: {}, hash: '#/' })
    startAutoUpdate(t.env)
    await Promise.resolve()
    await Promise.resolve()
    t.lookAgain()
    t.lookAgain()
    expect(t.world.updates).toBe(2)
  })

  it('survives a browser without service workers and a failed registration', async () => {
    const none = makeEnv({ controller: null, hash: '#/' })
    expect(() => startAutoUpdate({ ...none.env, workers: null })).not.toThrow()
    const broken = makeEnv({ controller: {}, hash: '#/' })
    broken.register.mockImplementationOnce(() => Promise.reject(new Error('blocked')))
    expect(() => startAutoUpdate(broken.env)).not.toThrow()
    await Promise.resolve()
  })
})
