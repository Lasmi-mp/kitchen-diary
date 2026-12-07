// New versions of the site arrive without a question: the service worker takes over as soon as
// it is installed (vite.config.ts, `registerType: 'autoUpdate'`), and the page reloads itself once
// that is safe. No banner, no button.

/** Routes where a reload would interrupt typing: the page waits until the person leaves them. */
export function busyRoute(hash: string): boolean {
  return hash === '#/new' || /^#\/recipe\/[^/]+\/edit$/.test(hash)
}

export interface UpdateEnv {
  /** The service worker container, or null where there is none (old browser, private mode). */
  workers: Pick<ServiceWorkerContainer, 'register' | 'addEventListener'> & { controller: unknown } | null
  swUrl: string
  scope: string
  hash(): string
  reload(): void
  /** Calls back whenever the route changes; used to reload after the editor is left. */
  onRouteChange(listener: () => void): void
  /** Calls back whenever the page becomes visible again. */
  onVisible(listener: () => void): void
}

function browserEnv(): UpdateEnv {
  const base = import.meta.env.BASE_URL
  return {
    workers: 'serviceWorker' in navigator ? navigator.serviceWorker : null,
    swUrl: `${base}sw.js`,
    scope: base,
    hash: () => location.hash,
    reload: () => location.reload(),
    onRouteChange: (listener) => window.addEventListener('hashchange', listener),
    onVisible: (listener) =>
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') listener()
      }),
  }
}

/**
 * Registers the service worker and keeps the page on the newest version by itself. Never throws:
 * without a service worker the site simply works online only.
 */
export function startAutoUpdate(env: UpdateEnv = browserEnv()): void {
  const workers = env.workers
  if (!workers) return
  // The very first worker of a fresh visit also "takes control": that is not a new version.
  const hadController = workers.controller !== null && workers.controller !== undefined
  let waiting = false
  let reloaded = false

  const reloadWhenSafe = () => {
    if (!waiting || reloaded || busyRoute(env.hash())) return
    reloaded = true
    env.reload()
  }

  workers.addEventListener('controllerchange', () => {
    if (!hadController) return
    waiting = true
    reloadWhenSafe()
  })
  env.onRouteChange(reloadWhenSafe)

  void workers
    .register(env.swUrl, { scope: env.scope })
    .then((registration) => {
      // A tab left open for days never reloads: look for a new version each time it is looked at.
      env.onVisible(() => void registration.update().catch(() => {}))
    })
    .catch(() => {
      // No offline copy then; nothing else depends on it.
    })
}
