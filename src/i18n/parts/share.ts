// Interface texts of one feature: [English, Ukrainian]. Merged into STRINGS in ../strings.ts.
// "Share" on a recipe: as a .kdiary file or as plain text.
export const SHARE_STRINGS = {
  'share.button': ['Share', 'Поділитися'],
  'share.title': ['Share the recipe', 'Поділитися рецептом'],
  'share.close': ['Close', 'Закрити'],
  'share.contains': [
    'Only this recipe is shared: title, ingredients, text, photos, category names and the name you give. No ratings, favourites or other recipes.',
    'Ділитесь лише цим рецептом: назва, інгредієнти, текст, фото, назви категорій та імʼя, яке ви вкажете. Без оцінок, «обраного» й інших рецептів.',
  ],
  'share.file': ['As a file', 'Файлом'],
  'share.author': ['Your name for the recipient (optional)', 'Ваше імʼя для одержувача (необовʼязково)'],
  'share.file.send': ['Send as a file', 'Надіслати файлом'],
  'share.file.building': ['Preparing the file…', 'Готуємо файл…'],
  'share.file.shared': ['The file was handed over.', 'Файл передано.'],
  'share.file.downloaded': ['The file was saved to your downloads: {name}', 'Файл збережено в завантаження: {name}'],
  'share.file.ready': ['The file is ready. Choose how to send it.', 'Файл готовий. Оберіть, як його надіслати.'],
  'share.file.share': ['Share the file', 'Поділитися файлом'],
  'share.file.download': ['Download the file', 'Завантажити файл'],
  'share.file.error': ['The file could not be made. {reason}', 'Файл не вдалося зробити. {reason}'],
  'share.text': ['As text', 'Текстом'],
  'share.text.send': ['Send as text', 'Надіслати текстом'],
  'share.text.shared': ['The text was handed over.', 'Текст передано.'],
  'share.text.copied': ['Copied: paste it into a message.', 'Скопійовано: вставте в повідомлення.'],
  'share.text.manual': ['Select the text below and copy it.', 'Виділіть текст нижче й скопіюйте.'],
  'share.text.area': ['Recipe text', 'Текст рецепта'],
} as const satisfies Record<string, readonly [en: string, uk: string]>
