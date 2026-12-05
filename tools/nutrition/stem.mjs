// The name normalisation and the stem key of src/data/nutrition/dictionary.ts, for the generator.
// KEEP IN SYNC with dictionary.ts (normalizeName, stemKey): products.test.ts compares the two.

const APOSTROPHES = /[ʼ’‘`´′']/g

export function normalizeName(text) {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(APOSTROPHES, "'")
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[-–—•*·\s]+/u, '')
    .replace(/[\s.,;:!?…]+$/u, '')
}

const UK_ENDINGS = [
  'ями', 'ами', 'ові', 'еві', 'єві', 'ого', 'ому', 'ими',
  'ою', 'ею', 'єю', 'ах', 'ях', 'ів', 'їв', 'ей', 'ом', 'ем', 'єм', 'ам', 'ям', 'ий', 'ій', 'ої', 'их', 'им',
  'а', 'я', 'у', 'ю', 'і', 'ї', 'и', 'е', 'є', 'о', 'ь',
]
const CYRILLIC = /[а-яіїєґ]/

function stemUk(word) {
  let w = word
  for (const e of UK_ENDINGS) {
    if (w.endsWith(e) && w.length - e.length >= 3) {
      w = w.slice(0, -e.length)
      break
    }
  }
  if (w.length >= 5) w = w.replace(/(?<=[бвгґджзклмнпрстфхцчшщ])[ое](?=[бвгґджзклмнпрстфхцчшщ]$)/u, '')
  return w
}

function stemEn(word) {
  if (word.length <= 3) return word
  if (word.endsWith('ies')) return word.slice(0, -3) + 'y'
  if (word.endsWith('oes')) return word.slice(0, -2)
  if (/(ches|shes|xes|sses)$/.test(word)) return word.slice(0, -2)
  if (word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1)
  return word
}

const stemWord = (w) => (CYRILLIC.test(w) ? stemUk(w) : stemEn(w))

export function stemKey(normalized) {
  return normalized.split(/[ -]/).filter(Boolean).map(stemWord).sort().join(' ')
}
