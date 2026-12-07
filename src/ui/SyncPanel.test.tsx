import 'fake-indexeddb/auto'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SyncBadge, SyncIndicator, SyncPanel, shownState } from './SyncPanel'
import { allRecipes, initLibrary, saveRecipe } from '../data/library'
import { normalizeRecipe } from '../data/normalize'
import { setLang } from '../i18n'
import { getAuthState, isSyncAvailable, startSync, stopSync } from '../sync/app-sync'

const at = (href: string) => new URL(href) as unknown as Location

beforeEach(async () => {
  localStorage.clear()
  setLang('en')
  await initLibrary()
})

afterEach(() => {
  stopSync()
})

describe('sync on the real site', () => {
  it('offers the real sign-in and never the made-up account, whatever the address says', () => {
    startSync(at('https://example.github.io/kitchen-diary/?emu=anna'))
    expect(isSyncAvailable()).toBe(true)
    expect(getAuthState()).toEqual({ status: 'signed-out', user: null })
    render(
      <>
        <SyncPanel />
        <SyncIndicator href="#/settings" place="head" />
      </>,
    )
    expect(screen.getByText('Only on this device')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument()
    expect(screen.queryByText(/Test mode/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument()
    expect(Object.keys(localStorage).some((key) => key.startsWith('kd.emu.'))).toBe(false)
  })

  it('is not fooled by a host that only looks local', () => {
    for (const href of ['https://localhost.example.com/?emu=anna', 'https://localhost@example.com/?emu=anna']) {
      startSync(at(href))
      expect(getAuthState()).toEqual({ status: 'signed-out', user: null })
      expect(Object.keys(localStorage).some((key) => key.startsWith('kd.emu.'))).toBe(false)
    }
  })

  it('says why a sign-in without the Drive permission did not count', () => {
    sessionStorage.setItem('kd.google.notice', JSON.stringify('no-drive'))
    startSync(at('https://example.github.io/kitchen-diary/'))
    render(<SyncPanel />)
    expect(screen.getByRole('alert')).toHaveTextContent(/not allowed to keep its data in your Google Drive/)
    sessionStorage.clear()
  })
})

describe('sync with a made-up account on the developer machine', () => {
  it('signs in, sends the diary, and signs out without touching the recipes', async () => {
    const recipe = normalizeRecipe({ id: 'r1', title: 'Syrnyky' })
    if (!recipe) throw new Error('the test recipe is invalid')
    saveRecipe(recipe)
    startSync(at('http://localhost:5190/kitchen-diary/?emu=anna'))
    expect(isSyncAvailable()).toBe(true)
    render(
      <>
        <SyncPanel />
        <SyncIndicator href="#/settings" place="head" />
      </>,
    )
    expect(screen.getByText('Only on this device')).toBeInTheDocument()
    expect(screen.getByText('On device')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Sync: Only on this device' })).toHaveAttribute('href', '#/settings')

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    })
    await waitFor(() => expect(screen.getByRole('link', { name: 'Sync: Synced' })).toBeInTheDocument(), { timeout: 4000 })
    expect(screen.getByText(/Signed in as anna/)).toBeInTheDocument()
    // The emulated cloud of this browser now holds the diary
    expect(Object.keys(localStorage).some((key) => key.startsWith('kd.emu.drive.anna'))).toBe(true)

    await waitFor(() => expect(screen.getByRole('button', { name: 'Sign out' })).toBeEnabled())
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument())
    // Signing out never touches the diary on this device
    expect(allRecipes().map((item) => item.title)).toEqual(['Syrnyky'])
  })
})

describe('the words for the state', () => {
  it('never says "synced" while changes are unsent or before the very first run', () => {
    expect(shownState({ state: 'synced', pending: 3, lastSyncedAt: null })).toBe('waiting')
    expect(shownState({ state: 'synced', pending: 0, lastSyncedAt: null })).toBe('waiting')
    expect(shownState({ state: 'synced', pending: 1, lastSyncedAt: 5 })).toBe('waiting')
    expect(shownState({ state: 'synced', pending: 0, lastSyncedAt: 5 })).toBe('synced')
    expect(shownState({ state: 'local-only', pending: 3, lastSyncedAt: null })).toBe('local-only')
    expect(shownState({ state: 'error', pending: 3, lastSyncedAt: null })).toBe('error')

    const { rerender } = render(<SyncBadge status={{ state: 'synced', pending: 3, lastSyncedAt: null }} />)
    expect(screen.getByText('Waiting to sync')).toBeInTheDocument()
    expect(screen.queryByText('Synced')).not.toBeInTheDocument()
    rerender(<SyncBadge status={{ state: 'synced', pending: 0, lastSyncedAt: 5 }} />)
    expect(screen.getByText('Synced')).toBeInTheDocument()
  })

  it('shows a refused sign-in as a marked warning, not as one more grey line', () => {
    sessionStorage.setItem('kd.google.notice', JSON.stringify('no-drive'))
    try {
      startSync(at('https://example.github.io/kitchen-diary/'))
      render(<SyncPanel />)
      const alert = screen.getByRole('alert')
      expect(alert).toHaveTextContent(/was not allowed to keep its data in your Google Drive/)
      expect(alert).toHaveClass('kd-sync-alert')
    } finally {
      sessionStorage.clear()
    }
  })
})
