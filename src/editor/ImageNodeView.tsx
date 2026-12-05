import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react'
import { useEffect, useState } from 'react'
import { useImageUrl } from '../data/image-url'
import { DOC_LIMITS } from '../domain/doc'
import { t, useLang } from '../i18n'
import { cleanCaption } from './image-attrs'

// The picture inside the editor: the image itself, a caption field, a half/full width toggle
// and a remove button. Inputs and buttons inside a node view keep their own events
// (TipTap's NodeView.stopEvent), so typing a caption does not type into the text.

export function ImageNodeView({ node, updateAttributes, deleteNode, selected }: ReactNodeViewProps) {
  useLang()
  const imageId = typeof node.attrs.imageId === 'string' ? node.attrs.imageId : null
  const caption = typeof node.attrs.caption === 'string' ? node.attrs.caption : ''
  const half = node.attrs.width === 'half'
  const url = useImageUrl(imageId)
  const [broken, setBroken] = useState<string | null>(null)
  // The field keeps its own text: the node view re-renders after the transaction, and a
  // controlled value arriving late would move the caret. Outside changes (undo) still win.
  const [draft, setDraft] = useState(caption)
  useEffect(() => {
    setDraft((current) => ((cleanCaption(current) ?? '') === caption ? current : caption))
  }, [caption])
  const showImage = url !== null && broken !== url

  return (
    <NodeViewWrapper
      className={`kd-rt-figure kd-rt-figure-${half ? 'half' : 'full'}${selected ? ' is-selected' : ''}`}
      data-image-id={imageId ?? undefined}
    >
      <div className="kd-rt-figure-frame" data-drag-handle="">
        {showImage ? (
          <img src={url} alt={caption} draggable={false} onError={() => setBroken(url)} />
        ) : (
          <div className="kd-rt-figure-placeholder" role="img" aria-label={caption || t('photo.missing')} />
        )}
      </div>
      <div className="kd-rt-figure-tools">
        <input
          className="kd-rt-input kd-rt-figure-caption"
          type="text"
          aria-label={t('photo.caption')}
          placeholder={t('photo.caption.placeholder')}
          maxLength={DOC_LIMITS.maxCaptionLength}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value)
            updateAttributes({ caption: cleanCaption(event.target.value) })
          }}
          onKeyDown={(event) => {
            // Enter would submit nothing here; keep it from reaching the editor too.
            if (event.key === 'Enter') event.preventDefault()
          }}
        />
        <button
          type="button"
          className="kd-rt-btn kd-rt-figure-btn"
          aria-pressed={half}
          aria-label={t('photo.halfWidth')}
          title={t('photo.halfWidth')}
          onClick={() => updateAttributes({ width: half ? undefined : 'half' })}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <rect x="3" y="5" width="18" height="14" rx="2" />
            <path d="M12 5v14" />
          </svg>
        </button>
        <button
          type="button"
          className="kd-rt-btn kd-rt-figure-btn"
          aria-label={t('photo.remove')}
          title={t('photo.remove')}
          onClick={() => deleteNode()}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />
          </svg>
        </button>
      </div>
    </NodeViewWrapper>
  )
}
