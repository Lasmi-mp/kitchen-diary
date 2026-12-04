import '@testing-library/jest-dom/vitest'

afterEach(() => vi.restoreAllMocks())

// The plugin's virtual module does not resolve under Vitest: stub it (no new version waiting).
vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: () => ({
    needRefresh: [false, () => {}],
    offlineReady: [false, () => {}],
    updateServiceWorker: () => Promise.resolve(),
  }),
}))
