import { useMemo } from 'react'
import { t, useLang } from '../i18n'
import type { StringKey } from '../i18n/strings'
import { RecipeLinkError, decodeRecipeLink, type LinkErrorCode, type ParsedFile } from '../data/kdiary'
import { routeToHash } from '../router/hash'
import { ImportScreen } from './ImportScreen'
import './settings.css'

// `#/s/{data}`: a recipe link (architecture §8.3). The recipe travels inside the address; it is
// read here with the limits and checks of link.ts and shown in the same preview as a shared
// file, with "Save to my diary". Nothing is stored until that button is pressed. An address that
// is not a readable link (an old-style `#/s/{id}`, a cut link) explains itself and offers a file.

const MESSAGES: Record<LinkErrorCode, StringKey> = {
  'not-link': 'shared.notLink',
  'newer-version': 'shared.newer',
  'too-big': 'shared.tooBig',
  corrupt: 'shared.corrupt',
}

type Read = { ok: true; parsed: ParsedFile } | { ok: false; code: LinkErrorCode }

function read(data: string): Read {
  try {
    return { ok: true, parsed: decodeRecipeLink(data) }
  } catch (error) {
    return { ok: false, code: error instanceof RecipeLinkError ? error.code : 'corrupt' }
  }
}

export function SharedScreen({ id }: { id: string }) {
  useLang()
  const result = useMemo(() => read(id), [id])
  if (result.ok) return <ImportScreen key={id} initial={result.parsed} note={t('shared.noPhotos')} />
  return (
    <div className="kd-settings">
      <h1>{t('screen.shared.title')}</h1>
      <p>{t(MESSAGES[result.code])}</p>
      <div className="kd-choices">
        <a className="kd-choice kd-choice-link" href={routeToHash({ name: 'import' })}>
          {t('shared.openFile')}
        </a>
      </div>
    </div>
  )
}
