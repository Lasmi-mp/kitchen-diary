import { t } from '../i18n'
import { MAX_IMAGES_PER_RECIPE } from '../data/image-process'

export type PhotoError = 'limit' | 'not-image' | 'too-large' | 'failed'

/** Why a picture was not added, in words. */
export function photoErrorText(error: PhotoError): string {
  switch (error) {
    case 'limit':
      return t('photo.error.limit', { max: MAX_IMAGES_PER_RECIPE })
    case 'not-image':
      return t('photo.error.notImage')
    case 'too-large':
      return t('photo.error.tooLarge')
    default:
      return t('photo.error.failed')
  }
}
