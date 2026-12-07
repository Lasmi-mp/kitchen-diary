import { useEffect, useId, useRef, type KeyboardEvent } from 'react'
import { t } from '../i18n'
import { ProductTable } from './ProductTable'

/**
 * The product table as a window over the editor: tap a product and its name goes into the
 * ingredient row. Escape, the cross and a tap outside close it; focus stays inside while open.
 */
export function ProductPicker({
  onPick,
  onCreate,
  onClose,
  initialQuery,
}: {
  onPick(name: string): void
  onCreate?: (typed: string) => void
  onClose(): void
  /** What was already typed in the row: the list opens searched for it. */
  initialQuery?: string
}) {
  const titleId = useId()
  const panel = useRef<HTMLDivElement>(null)

  // The page under the window must not scroll while the list is being scrolled.
  useEffect(() => {
    const before = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = before
    }
  }, [])

  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      onClose()
      return
    }
    if (event.key !== 'Tab' || !panel.current) return
    const stops = panel.current.querySelectorAll<HTMLElement>('button, input')
    if (stops.length === 0) return
    const first = stops[0]
    const last = stops[stops.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return (
    <div className="kd-ppick-veil" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div ref={panel} className="kd-ppick" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={keyDown}>
        <div className="kd-ppick-head">
          <h2 id={titleId} className="kd-ppick-title">
            {t('products.pick.title')}
          </h2>
          <button type="button" className="kd-ppick-close" aria-label={t('products.pick.close')} onClick={onClose}>
            <span aria-hidden="true">×</span>
          </button>
        </div>
        <ProductTable onPick={onPick} onCreate={onCreate} initialQuery={initialQuery} autoFocus />
      </div>
    </div>
  )
}
