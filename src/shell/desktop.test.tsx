import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { peekPendingImport } from '../data/backup'
import { setLibrary } from '../data/library'
import { setLang } from '../i18n'

vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: () => ({ needRefresh: [false, vi.fn()], offlineReady: [false, vi.fn()], updateServiceWorker: vi.fn() }),
}))

const go = async (hash: string) => {
  await act(async () => {
    window.location.hash = hash
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
}

beforeEach(async () => {
  localStorage.clear()
  localStorage.setItem('kd.tourSeen', '1')
  setLang('en')
  setLibrary([], [])
  await go('#/')
})

describe('keyboard shortcuts', () => {
  it('N opens a new recipe, but not while typing', async () => {
    render(<App />)
    await go('#/settings')
    fireEvent.keyDown(document.body, { key: 'n', code: 'KeyN' })
    await waitFor(() => expect(window.location.hash).toBe('#/new'))
    const title = await screen.findByLabelText(/title|name/i, { selector: 'input' })
    await go('#/new')
    fireEvent.keyDown(title, { key: 'n', code: 'KeyN' })
    expect(window.location.hash).toBe('#/new')
  })

  it('/ leads to the list from another screen; with a modifier nothing happens', async () => {
    render(<App />)
    await go('#/categories')
    fireEvent.keyDown(document.body, { key: '/', code: 'Slash', ctrlKey: true })
    expect(window.location.hash).toBe('#/categories')
    fireEvent.keyDown(document.body, { key: '/', code: 'Slash' })
    await waitFor(() => expect(['', '#/']).toContain(window.location.hash))
  })

  it('Ctrl+S submits the recipe being edited and is left alone elsewhere', async () => {
    render(<App />)
    await go('#/new')
    const form = document.querySelector<HTMLFormElement>('form.kd-editor')!
    const submit = vi.fn()
    form.requestSubmit = submit
    const event = new KeyboardEvent('keydown', { key: 's', code: 'KeyS', ctrlKey: true, bubbles: true, cancelable: true })
    act(() => void document.body.dispatchEvent(event))
    expect(submit).toHaveBeenCalledTimes(1)
    expect(event.defaultPrevented).toBe(true)
    await go('#/settings')
    const other = new KeyboardEvent('keydown', { key: 's', code: 'KeyS', ctrlKey: true, bubbles: true, cancelable: true })
    act(() => void document.body.dispatchEvent(other))
    expect(other.defaultPrevented).toBe(false)
  })
})

describe('dropping a file on the window', () => {
  const drop = (files: File[]) => {
    const event = new Event('drop', { bubbles: true, cancelable: true }) as Event & { dataTransfer: unknown }
    event.dataTransfer = { types: ['Files'], files }
    act(() => void window.dispatchEvent(event))
    return event
  }

  it('explains a file that is not a diary file and writes nothing', async () => {
    render(<App />)
    const event = drop([new File(['not a zip'], 'broken.kdiary')])
    expect(event.defaultPrevented).toBe(true)
    const note = await screen.findByRole('button', { name: 'OK' })
    expect(peekPendingImport()).toBeNull()
    expect(window.location.hash).not.toBe('#/import')
    fireEvent.click(note)
    expect(screen.queryByRole('button', { name: 'OK' })).toBeNull()
  })

  it('never lets the browser open some other dropped file', () => {
    render(<App />)
    const event = drop([new File(['x'], 'photo.png', { type: 'image/png' })])
    expect(event.defaultPrevented).toBe(true)
    expect(screen.queryByRole('button', { name: 'OK' })).toBeNull()
  })
})
