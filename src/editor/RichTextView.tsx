import { createContext, Fragment, useContext, useId, useMemo, useState, type ReactNode } from 'react'
import { useImageUrl } from '../data/image-url'
import type { DocNode, RichDoc } from '../data/model'
import { isHighlightColor, isSafeHref, isTextColor, sanitizeDoc } from '../domain/doc'
import { t } from '../i18n'
import './richtext.css'

// Read-only rendering of the "how to cook" document by our own whitelist: no editor
// instance, no HTML strings. The document goes through sanitizeDoc first, and the renderer
// below still knows only the whitelisted node and mark types (anything else renders nothing).

/** Cooking mode: every step (a list item or a top-level paragraph) can be ticked off. */
const StepsContext = createContext(false)

type Mark = NonNullable<DocNode['marks']>[number]

function withMark(mark: Mark, child: ReactNode, key: number): ReactNode {
  switch (mark.type) {
    case 'bold':
      return <strong key={key}>{child}</strong>
    case 'italic':
      return <em key={key}>{child}</em>
    case 'underline':
      return <u key={key}>{child}</u>
    case 'strike':
      return <s key={key}>{child}</s>
    case 'textColor': {
      const color = mark.attrs?.color
      return isTextColor(color) ? <span key={key} className={`kd-rt-c kd-rt-c-${color}`}>{child}</span> : child
    }
    case 'highlight': {
      const color = mark.attrs?.color
      return isHighlightColor(color) ? <mark key={key} className={`kd-rt-h kd-rt-h-${color}`}>{child}</mark> : child
    }
    case 'link': {
      const href = mark.attrs?.href
      return isSafeHref(href) ? (
        <a key={key} href={href} rel="noopener noreferrer nofollow" target="_blank">
          {child}
        </a>
      ) : (
        child
      )
    }
    default:
      return child
  }
}

function renderText(node: DocNode, key: number): ReactNode {
  if (typeof node.text !== 'string') return null
  // The first mark is the outermost one, as in the editor's HTML.
  const marks = node.marks ?? []
  let out: ReactNode = node.text
  for (let i = marks.length - 1; i >= 0; i--) out = withMark(marks[i], out, i)
  return <Fragment key={key}>{out}</Fragment>
}

function renderInline(nodes: DocNode[] | undefined): ReactNode[] {
  if (!nodes || nodes.length === 0) return [<br key="empty" />]
  return nodes.map((node, i) => (node.type === 'hardBreak' ? <br key={i} /> : node.type === 'text' ? renderText(node, i) : null))
}

function renderBlocks(nodes: DocNode[] | undefined): ReactNode[] {
  return (nodes ?? []).map((node, i) => <Block key={i} node={node} />)
}

function TaskItem({ node }: { node: DocNode }) {
  const id = useId()
  const [first, ...rest] = node.content ?? []
  return (
    <li className="kd-rt-task">
      <label>
        {/* Ticking a step while cooking is local: it is not saved */}
        <input type="checkbox" defaultChecked={node.attrs?.checked === true} aria-labelledby={id} />
      </label>
      <div>
        {first && first.type === 'paragraph' ? <p id={id}>{renderInline(first.content)}</p> : <span id={id}>{t('rt.task.done')}</span>}
        {renderBlocks(first && first.type !== 'paragraph' ? [first, ...rest] : rest)}
      </div>
    </li>
  )
}

const hasText = (node: DocNode): boolean =>
  typeof node.text === 'string' ? node.text.trim() !== '' : (node.content ?? []).some(hasText)

/** A step that can be ticked off while cooking. The tick is local: it is never saved. */
function Step({ as: Tag, children }: { as: 'li' | 'div'; children: ReactNode }) {
  const id = useId()
  const [done, setDone] = useState(false)
  return (
    <Tag className="kd-rt-step" data-done={done || undefined}>
      <div id={id} className="kd-rt-step-body">{children}</div>
      <label className="kd-rt-step-check">
        <input
          type="checkbox"
          checked={done}
          onChange={(event) => setDone(event.target.checked)}
          aria-label={t('cooking.step.done')}
          aria-describedby={id}
        />
      </label>
    </Tag>
  )
}

function ListItem({ node }: { node: DocNode }) {
  const steps = useContext(StepsContext)
  if (steps && hasText(node)) return <Step as="li">{renderBlocks(node.content)}</Step>
  return <li>{renderBlocks(node.content)}</li>
}

/** A picture: always a box of its own, so a recipe never looks broken while one is missing. */
function Figure({ node }: { node: DocNode }) {
  const imageId = typeof node.attrs?.imageId === 'string' ? node.attrs.imageId : null
  const caption = typeof node.attrs?.caption === 'string' ? node.attrs.caption : ''
  const half = node.attrs?.width === 'half'
  const url = useImageUrl(imageId)
  const [broken, setBroken] = useState<string | null>(null)
  return (
    <figure className={`kd-rt-figure kd-rt-figure-${half ? 'half' : 'full'}`}>
      <div className="kd-rt-figure-frame">
        {url && broken !== url ? (
          <img src={url} alt={caption} loading="lazy" decoding="async" onError={() => setBroken(url)} />
        ) : (
          // Not on this device yet (offline, still syncing) or unreadable: a calm empty box.
          <div className="kd-rt-figure-placeholder" role="img" aria-label={caption || t('photo.missing')} />
        )}
      </div>
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  )
}

function Block({ node }: { node: DocNode }): ReactNode {
  switch (node.type) {
    case 'paragraph':
      return <p>{renderInline(node.content)}</p>
    case 'heading':
      // Level 2 and 3 of the document sit under the screen's own section heading.
      return node.attrs?.level === 3 ? (
        <h4 className="kd-rt-h3">{renderInline(node.content)}</h4>
      ) : (
        <h3 className="kd-rt-h2">{renderInline(node.content)}</h3>
      )
    case 'bulletList':
      return <ul>{renderBlocks(node.content)}</ul>
    case 'orderedList': {
      const start = typeof node.attrs?.start === 'number' ? node.attrs.start : 1
      const type = node.attrs?.type
      return (
        <ol start={start} type={typeof type === 'string' ? (type as '1' | 'a' | 'A' | 'i' | 'I') : undefined}>
          {renderBlocks(node.content)}
        </ol>
      )
    }
    case 'listItem':
      return <ListItem node={node} />
    case 'taskList':
      return <ul className="kd-rt-tasks">{renderBlocks(node.content)}</ul>
    case 'taskItem':
      return <TaskItem node={node} />
    case 'blockquote':
      return <blockquote>{renderBlocks(node.content)}</blockquote>
    case 'horizontalRule':
      return <hr />
    case 'image':
      return <Figure node={node} />
    default:
      return null
  }
}

/** `steps`: cooking mode, where list items and top-level paragraphs get a tick box. */
export function RichTextView({ doc, steps = false }: { doc: RichDoc; steps?: boolean }) {
  const clean = useMemo(() => sanitizeDoc(doc), [doc])
  return (
    <StepsContext.Provider value={steps}>
      <div className="kd-rt kd-rt-view kd-ruled" data-steps={steps || undefined}>
        {(clean.content ?? []).map((node, i) =>
          steps && node.type === 'paragraph' && hasText(node) ? (
            <Step key={i} as="div">
              <Block node={node} />
            </Step>
          ) : (
            <Block key={i} node={node} />
          ),
        )}
      </div>
    </StepsContext.Provider>
  )
}
