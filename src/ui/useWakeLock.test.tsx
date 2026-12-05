import { act, render, screen } from '@testing-library/react'
import { useWakeLock } from './useWakeLock'

function Probe({ active }: { active: boolean }) {
  return <p>{useWakeLock(active)}</p>
}

function installWakeLock(request: () => Promise<unknown>) {
  Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true })
}

afterEach(() => {
  Reflect.deleteProperty(navigator, 'wakeLock')
})

const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve() })

describe('useWakeLock', () => {
  it('says so when the browser cannot keep the screen awake', async () => {
    render(<Probe active />)
    await settle()
    expect(screen.getByText('unsupported')).toBeInTheDocument()
  })

  it('takes the lock while active and gives it back afterwards', async () => {
    const release = vi.fn(() => Promise.resolve())
    const request = vi.fn(() => Promise.resolve({ release, addEventListener: () => {} }))
    installWakeLock(request)
    const view = render(<Probe active />)
    await settle()
    expect(request).toHaveBeenCalledTimes(1)
    expect(screen.getByText('on')).toBeInTheDocument()
    view.rerender(<Probe active={false} />)
    await settle()
    expect(release).toHaveBeenCalledTimes(1)
    expect(screen.getByText('off')).toBeInTheDocument()
  })

  it('asks again when the page comes back after the browser dropped the lock', async () => {
    let dropped: (() => void) | null = null
    const request = vi.fn(() =>
      Promise.resolve({
        release: () => Promise.resolve(),
        addEventListener: (_type: string, listener: () => void) => { dropped = listener },
      }),
    )
    installWakeLock(request)
    render(<Probe active />)
    await settle()
    act(() => dropped?.())
    expect(screen.getByText('off')).toBeInTheDocument()
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    await settle()
    expect(request).toHaveBeenCalledTimes(2)
    expect(screen.getByText('on')).toBeInTheDocument()
  })

  it('a refusal does not break the page', async () => {
    installWakeLock(() => Promise.reject(new Error('NotAllowedError')))
    render(<Probe active />)
    await settle()
    expect(screen.getByText('unsupported')).toBeInTheDocument()
  })
})
