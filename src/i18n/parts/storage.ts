// Interface texts of one feature: [English, Ukrainian]. Merged into STRINGS in ../strings.ts.
export const STORAGE_STRINGS = {
  'trash.title': ['Trash', 'Кошик'],
  'trash.intro': [
    'Deleted recipes wait here for {n} days, then they are erased for good.',
    'Видалені рецепти чекають тут {n} днів, потім стираються назавжди.',
  ],
  'trash.empty': ['The trash is empty.', 'Кошик порожній.'],
  'trash.daysLeft': ['{n} days left', 'Залишилось днів: {n}'],
  'trash.lastDay': ['Last day', 'Останній день'],
  'trash.restore': ['Restore', 'Відновити'],
  'trash.purge': ['Delete forever', 'Видалити назавжди'],
  'trash.purge.confirm': [
    'Delete “{title}” forever? It cannot be undone.',
    'Видалити «{title}» назавжди? Повернути його не вдасться.',
  ],
  'trash.untitled': ['Untitled', 'Без назви'],
  'trash.back': ['Back to settings', 'До налаштувань'],
  'settings.trash.open': ['Open the trash · {n}', 'Відкрити кошик · {n}'],
  'draft.question': ['Restore unsaved changes?', 'Відновити незбережені зміни?'],
  'draft.detail': [
    'Changes from {time} were not saved to the recipe.',
    'Зміни від {time} не збережено в рецепт.',
  ],
  'draft.restore': ['Restore', 'Відновити'],
  'draft.discard': ['Discard', 'Відкинути'],
  'storage.save.failed': [
    'Could not save — storage is full or unavailable. Your text is kept as a draft.',
    'Не вдалося зберегти — сховище переповнене або недоступне. Ваш текст лишається в чернетці.',
  ],
  'storage.blocked.title': ['Kitchen Diary is open in another tab', 'Kitchen Diary відкрито в іншій вкладці'],
  'storage.blocked.text': [
    'Close other tabs with Kitchen Diary and reload this page.',
    'Закрийте інші вкладки з Kitchen Diary й перезавантажте цю сторінку.',
  ],
  'storage.broken.title': ['The diary could not be opened', 'Не вдалося відкрити зошит'],
  'storage.broken.text': [
    'Your recipes are still kept in this browser, but they cannot be read right now. Close other tabs with Kitchen Diary and reload; if it happens again, restart the browser.',
    'Ваші рецепти й далі зберігаються в цьому браузері, але зараз їх не вдається прочитати. Закрийте інші вкладки з Kitchen Diary й перезавантажте сторінку; якщо не допоможе — перезапустіть браузер.',
  ],
  'storage.closed.title': ['Kitchen Diary was updated in another tab', 'Kitchen Diary оновлено в іншій вкладці'],
  'storage.closed.text': [
    'Reload this page to keep writing. Nothing has been lost.',
    'Перезавантажте сторінку, щоб писати далі. Нічого не втрачено.',
  ],
  'storage.reload': ['Reload', 'Перезавантажити'],
} as const satisfies Record<string, readonly [en: string, uk: string]>
