#!/usr/bin/env node
// Regenerates src/data/nutrition/products.ts from USDA FoodData Central "SR Legacy" (April 2018).
//
//   node tools/nutrition/build-products.mjs <path-to-unzipped-SR-Legacy-CSV-folder> [--report]
//
// Download: https://fdc.nal.usda.gov/download-datasets/ → "SR Legacy" → CSV
//   (FoodData_Central_sr_legacy_food_csv_2018-04.zip). Unzip it OUTSIDE the project.
// Only Node built-ins are used. What we ship and how it is named lives in selection.mjs;
// every number comes from the CSV files. See docs/nutrition-source.md.

import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SELECTION } from './selection.mjs'
import { normalizeName as norm, stemKey } from './stem.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const OUT = join(here, '..', '..', 'src', 'data', 'nutrition', 'products.ts')

const args = process.argv.slice(2)
const dir = args.find((a) => !a.startsWith('--'))
const report = args.includes('--report')
if (!dir || !existsSync(join(dir, 'food.csv'))) {
  console.error('Usage: node tools/nutrition/build-products.mjs <SR Legacy CSV folder> [--report]')
  process.exit(1)
}

/** Minimal RFC 4180 CSV reader: quoted fields, "" escapes, commas inside quotes. */
function readCsv(file) {
  const text = readFileSync(join(dir, file), 'utf8').replace(/^﻿/, '')
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++ } else quoted = false
      } else field += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') { row.push(field); field = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(field); field = ''
      if (row.length > 1 || row[0] !== '') rows.push(row)
      row = []
    } else field += ch
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row) }
  const [head, ...body] = rows
  return body.map((r) => Object.fromEntries(head.map((h, k) => [h, r[k] ?? ''])))
}

const wanted = new Set(SELECTION.map((r) => String(r[1])))

const foods = new Map()
for (const r of readCsv('food.csv')) if (wanted.has(r.fdc_id)) foods.set(r.fdc_id, r)

// 1008 Energy (kcal), 1003 Protein, 1004 Total lipid (fat), 1005 Carbohydrate, by difference.
// 2047/2048 (Atwater energy) are only a fallback when 1008 is absent.
const NUTRIENTS = { 1008: 'kcal', 2047: 'kcalAtwaterGeneral', 2048: 'kcalAtwaterSpecific', 1003: 'protein', 1004: 'fat', 1005: 'carbs' }
const nutr = new Map()
for (const r of readCsv('food_nutrient.csv')) {
  const key = NUTRIENTS[r.nutrient_id]
  if (!key || !wanted.has(r.fdc_id)) continue
  if (!nutr.has(r.fdc_id)) nutr.set(r.fdc_id, {})
  nutr.get(r.fdc_id)[key] = Number(r.amount)
}

const units = new Map(readCsv('measure_unit.csv').map((r) => [r.id, r.name]))
const portions = new Map()
for (const r of readCsv('food_portion.csv')) {
  if (!wanted.has(r.fdc_id)) continue
  const unit = units.get(r.measure_unit_id)
  const label = [unit && unit !== 'undetermined' ? unit : '', r.modifier, r.portion_description]
    .filter(Boolean).join(' ').replace(/\s+/g, ' ').trim().toLowerCase()
  if (!portions.has(r.fdc_id)) portions.set(r.fdc_id, [])
  portions.get(r.fdc_id).push({ label, amount: Number(r.amount), grams: Number(r.gram_weight) })
}

// US customary volumes in ml (the USDA portions are US measures).
const VOLUME_ML = [
  [/^(cup|cups)\b/, 236.588],
  [/^(tbsp|tablespoon|tablespoons)\b/, 14.787],
  [/^(tsp|teaspoon|teaspoons)\b/, 4.929],
  [/^fl oz\b/, 29.574],
  [/^quart\b/, 946.353],
  [/^(liter|litre)\b/, 1000],
  [/^ml\b/, 1],
]

function findPortion(fdc, wantedLabel, id) {
  const list = portions.get(fdc) ?? []
  const w = wantedLabel.toLowerCase()
  const hit = list.find((p) => p.label === w) ?? list.find((p) => p.label.startsWith(w))
  if (!hit) {
    throw new Error(`${id} (${fdc}): no portion "${wantedLabel}". Available: ${list.map((p) => `${p.amount} ${p.label}=${p.grams}`).join('; ')}`)
  }
  return hit
}

const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d
const fail = []
const report_ = { equivalents: [], approx: [], fallbacks: [] }
const products = []

for (const [id, fdcId, en, uk, aliasesEn, aliasesUk, opt = {}] of SELECTION) {
  const fdc = String(fdcId)
  const food = foods.get(fdc)
  const n = nutr.get(fdc)
  if (!food || !n) { fail.push(`${id}: fdcId ${fdc} not found in this dataset`); continue }
  let kcal = n.kcal
  if (kcal === undefined) {
    kcal = n.kcalAtwaterSpecific ?? n.kcalAtwaterGeneral
    report_.fallbacks.push(`${id}: Energy 1008 absent, Atwater energy used`)
  }
  if (kcal === undefined) { fail.push(`${id}: no energy value`); continue }
  for (const k of ['protein', 'fat', 'carbs']) {
    if (n[k] === undefined) { report_.fallbacks.push(`${id}: ${k} absent in source, 0 written`); n[k] = 0 }
  }
  const p = {
    id, fdcId, en, uk,
    aliasesEn: aliasesEn ? aliasesEn.split('|') : [],
    aliasesUk: aliasesUk ? aliasesUk.split('|') : [],
    kcal: round(kcal, 1), protein: round(n.protein, 2), fat: round(n.fat, 2), carbs: round(n.carbs, 2),
    source: food.description,
  }
  const approx = []
  try {
    if (opt.v) {
      const por = findPortion(fdc, opt.v, id)
      const vol = VOLUME_ML.find(([re]) => re.test(por.label))
      if (!vol) throw new Error(`${id}: portion "${por.label}" is not a volume`)
      p.gPerMl = round(por.grams / (por.amount * vol[1]), 3)
      p.densityFrom = `${por.amount} ${por.label} = ${por.grams} g`
    } else if (opt.dA) {
      p.gPerMl = opt.dA
      approx.push('density')
    }
    if (opt.pc) {
      const por = findPortion(fdc, opt.pc, id)
      p.gPerPiece = round(por.grams / por.amount, por.grams / por.amount < 1 ? 2 : 1)
      p.pieceFrom = `${por.amount} ${por.label} = ${por.grams} g`
    } else if (opt.pA) {
      p.gPerPiece = opt.pA
      approx.push('piece')
    }
    if (opt.cl) {
      const por = findPortion(fdc, opt.cl, id)
      p.gPerClove = round(por.grams / por.amount, 1)
    }
  } catch (e) { fail.push(e.message); continue }
  if (approx.length) { p.approx = approx; report_.approx.push(`${id}: ${approx.join(', ')} — ${opt.eq ?? ''}`) }
  if (opt.st) p.staple = true
  if (opt.sz) p.seasoning = true
  if (opt.eq) report_.equivalents.push(`${uk} (${id}) → ${food.description} [${fdcId}]: ${opt.eq}`)
  products.push(p)
}

if (fail.length) {
  console.error(fail.join('\n'))
  process.exit(2)
}

// Same normalisation and stem key as src/data/nutrition/dictionary.ts (stem.mjs; a test compares them).
const seen = new Map()
const seenStem = new Map()
for (const p of products) {
  const names = new Set([p.en, p.uk, ...p.aliasesEn, ...p.aliasesUk].map(norm))
  for (const nm of names) {
    if (seen.has(nm)) fail.push(`name "${nm}" is used by ${seen.get(nm)} and ${p.id}`)
    seen.set(nm, p.id)
    // two products with one stem key would make the stem lookup ambiguous (no match at all)
    const k = stemKey(nm)
    const prev = seenStem.get(k)
    if (prev && prev.id !== p.id) {
      fail.push(`stem clash: "${nm}" (${p.id}) and "${prev.name}" (${prev.id}) both stem to "${k}"`)
    } else seenStem.set(k, { id: p.id, name: nm })
  }
  // normalise apostrophes in what we ship
  const apos = (s) => s.replace(/[ʼ’‘`´′]/g, "'")
  p.uk = apos(p.uk)
  p.aliasesUk = p.aliasesUk.map(apos)
  p.aliasesEn = p.aliasesEn.map(apos)
}
const ids = new Set()
for (const p of products) { if (ids.has(p.id)) fail.push(`duplicate id ${p.id}`); ids.add(p.id) }
if (fail.length) { console.error(fail.join('\n')); process.exit(3) }

// ── Emit ────────────────────────────────────────────────────────────────────────────────────
const j = (v) => JSON.stringify(v)
const num = (v) => (v === undefined ? "''" : String(v))
const flags = (p) => [p.staple ? 's' : '', p.seasoning ? 'z' : '', ...(p.approx ?? []).map((a) => ({ density: 'D', piece: 'P', clove: 'C' })[a])].join('')
const lines = products.map((p) => {
  const row = [j(p.id), p.fdcId, j(p.en), j(p.uk), j(p.aliasesEn.join('|')), j(p.aliasesUk.join('|')),
    p.kcal, p.protein, p.fat, p.carbs, num(p.gPerMl), num(p.gPerPiece), num(p.gPerClove), j(flags(p))]
  return `  [${row.join(',')}],`
})

const out = `// GENERATED by tools/nutrition/build-products.mjs from tools/nutrition/selection.mjs — DO NOT EDIT BY HAND.
// Source: USDA FoodData Central, SR Legacy (April 2018), https://fdc.nal.usda.gov/ — public domain, CC0 1.0.
// Values per 100 g: kcal (Energy, 1008), protein (1003), fat (1004), carbs (1005, by difference).
// Every row keeps its fdcId: https://fdc.nal.usda.gov/food-details/<fdcId>/nutrients . See docs/nutrition-source.md.

import type { Product, ProductApprox } from './types'

type Row = [id: string, fdcId: number, en: string, uk: string, aliasesEn: string, aliasesUk: string,
  kcal: number, protein: number, fat: number, carbs: number,
  gPerMl: number | '', gPerPiece: number | '', gPerClove: number | '', flags: string]

// prettier-ignore
const ROWS: Row[] = [
${lines.join('\n')}
]

const APPROX: Record<string, ProductApprox> = { D: 'density', P: 'piece', C: 'clove' }

function expand(r: Row): Product {
  const [id, fdcId, en, uk, aEn, aUk, kcal, protein, fat, carbs, gPerMl, gPerPiece, gPerClove, f] = r
  const p: Product = {
    id, fdcId, en, uk,
    aliasesEn: aEn ? aEn.split('|') : [],
    aliasesUk: aUk ? aUk.split('|') : [],
    kcal, protein, fat, carbs,
  }
  if (gPerMl !== '') p.gPerMl = gPerMl
  if (gPerPiece !== '') p.gPerPiece = gPerPiece
  if (gPerClove !== '') p.gPerClove = gPerClove
  const approx = [...f].filter((c) => c in APPROX).map((c) => APPROX[c])
  if (approx.length) p.approx = approx
  if (f.includes('s')) p.staple = true
  if (f.includes('z')) p.seasoning = true
  return p
}

/** The bundled ingredient dictionary with nutrition per 100 g. */
export const PRODUCTS: readonly Product[] = ROWS.map(expand)

/** Dataset the numbers come from (shown on the settings screen and in the docs). */
export const NUTRITION_SOURCE = {
  name: 'USDA FoodData Central — SR Legacy',
  version: 'April 2018',
  url: 'https://fdc.nal.usda.gov/',
  licence: 'Public domain (CC0 1.0)',
  creditEn:
    'Nutrition data: U.S. Department of Agriculture, Agricultural Research Service. FoodData Central, SR Legacy (April 2018). fdc.nal.usda.gov. Public domain (CC0 1.0). Spoon and cup weights are common Ukrainian kitchen-table values, approximate.',
  creditUk:
    'Дані про калорійність: Міністерство сільського господарства США, Agricultural Research Service. FoodData Central, SR Legacy (квітень 2018), fdc.nal.usda.gov. Суспільне надбання (CC0 1.0). Маса ложок і склянок — звичайні значення української кухонної таблиці мір, наближені.',
} as const
`
writeFileSync(OUT, out)
console.log(`Wrote ${products.length} products to ${OUT} (${Buffer.byteLength(out)} bytes)`)

if (report) {
  console.log('\n## Equivalents\n' + report_.equivalents.map((s) => '- ' + s).join('\n'))
  console.log('\n## Approximate conversions\n' + report_.approx.map((s) => '- ' + s).join('\n'))
  console.log('\n## Fallbacks\n' + (report_.fallbacks.map((s) => '- ' + s).join('\n') || '- none'))
  console.log('\n## Conversions taken from USDA portions')
  for (const p of products) {
    const bits = [p.densityFrom && `density ${p.gPerMl} g/ml ← ${p.densityFrom}`, p.pieceFrom && `piece ${p.gPerPiece} g ← ${p.pieceFrom}`].filter(Boolean)
    if (bits.length) console.log(`- ${p.id} [${p.fdcId}]: ${bits.join('; ')}`)
  }
}
