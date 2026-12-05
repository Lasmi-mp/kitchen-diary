import { useEffect, useState } from 'react'

interface WakeLockSentinelLike {
  release(): Promise<void>
  addEventListener?(type: 'release', listener: () => void): void
}

interface WakeLockLike {
  request(type: 'screen'): Promise<WakeLockSentinelLike>
}

function wakeLockOf(nav: Navigator): WakeLockLike | null {
  const lock = (nav as Navigator & { wakeLock?: WakeLockLike }).wakeLock
  return lock && typeof lock.request === 'function' ? lock : null
}

export type WakeLockState = 'off' | 'on' | 'unsupported'

/**
 * Keeps the screen awake while `active` (cooking mode, architecture §9). The browser drops the
 * lock whenever the page is hidden, so it is asked for again each time the page comes back.
 * Where the browser cannot do it, the state says so and the page tells the cook.
 */
export function useWakeLock(active: boolean): WakeLockState {
  const [state, setState] = useState<WakeLockState>('off')

  useEffect(() => {
    if (!active) {
      setState('off')
      return
    }
    const api = wakeLockOf(navigator)
    if (!api) {
      setState('unsupported')
      return
    }
    let stopped = false
    let sentinel: WakeLockSentinelLike | null = null

    const acquire = async () => {
      if (stopped || sentinel || document.visibilityState !== 'visible') return
      try {
        const got = await api.request('screen')
        if (stopped) {
          void got.release().catch(() => {})
          return
        }
        sentinel = got
        setState('on')
        got.addEventListener?.('release', () => {
          if (sentinel === got) sentinel = null
          if (!stopped) setState('off')
        })
      } catch {
        // Refused (battery saver, no permission): the page works, the screen may just dim.
        if (!stopped) setState('unsupported')
      }
    }

    const onVisible = () => {
      if (document.visibilityState === 'visible') void acquire()
    }
    document.addEventListener('visibilitychange', onVisible)
    void acquire()

    return () => {
      stopped = true
      document.removeEventListener('visibilitychange', onVisible)
      const held = sentinel
      sentinel = null
      if (held) void held.release().catch(() => {})
    }
  }, [active])

  return state
}
