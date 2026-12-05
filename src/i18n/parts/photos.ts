// Interface texts of one feature: [English, Ukrainian]. Merged into STRINGS in ../strings.ts.
export const PHOTOS_STRINGS = {
  'photo.insert': ['Insert picture', 'Вставити картинку'],
  'photo.caption': ['Picture caption', 'Підпис до картинки'],
  'photo.caption.placeholder': ['Caption (optional)', 'Підпис (не обовʼязково)'],
  'photo.halfWidth': ['Half width', 'На пів ширини'],
  'photo.remove': ['Remove picture', 'Прибрати картинку'],
  'photo.missing': ['Picture not available on this device yet', 'Картинки ще немає на цьому пристрої'],
  'photo.adding': ['Adding the picture…', 'Додаємо картинку…'],
  'photo.error.notImage': ['This file is not a picture.', 'Цей файл не картинка.'],
  'photo.error.tooLarge': ['This picture is too large.', 'Ця картинка завелика.'],
  'photo.error.failed': ['Could not add the picture.', 'Не вдалося додати картинку.'],
  'photo.error.limit': ['A recipe can hold up to {max} pictures.', 'У рецепті може бути до {max} картинок.'],
  // The cover picture of a recipe
  'photo.cover': ['Cover picture', 'Обкладинка'],
  'photo.cover.add': ['Choose a cover picture', 'Обрати обкладинку'],
  'photo.cover.replace': ['Replace the cover', 'Замінити обкладинку'],
  'photo.cover.remove': ['Remove the cover', 'Прибрати обкладинку'],
  'photo.cover.none': ['No cover picture yet', 'Обкладинки поки немає'],
  'photo.cover.alt': ['Cover picture: {title}', 'Обкладинка: {title}'],
} as const satisfies Record<string, readonly [en: string, uk: string]>
