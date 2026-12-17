// TASK-166: skin/decoration price lines must name the currency (the platinum word was lost: "separately for 20").
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const dir = new URL('../src-tauri/data/assets/data/', import.meta.url)
const UNIT = /Platinum|Credit|Ducats|Standing|Endo|Creds|Aya|Kuva|Vitus|Essence|Talents|Höllars/i
const BARE = /(?<![\d,.])(?:[Ss]eparately|[Mm]arket|[Bb]undle|[Pp]ack|[Cc]ollection|[Ss]et|purchase|sold|Skin|Tennobaum) for (?:\d{1,3}(?:,\d{3})+|\d{1,4})(?=[ ,.;]|$)|\b(?:Pack|Bundle|bundle|Collection|[IVX]+) (?:\d{1,3}(?:,\d{3})+|\d{2,4})(?= and | or |[.,;)]|$)/

const ALWAYS = /(?:Offerings?|offerings|can be sold) for (?:\d{1,3}(?:,\d{3})+|\d{1,4})(?![\d,])(?! [A-Z])(?=[ ,.;]|$)/

for (const f of ['acquisition_overrides.json', 'acquisition_override_templates.json', 'verified-routes.cosmetics.json', 'verified-routes.json', 'verified-routes.other.json']) {
  test(f + ': no price line without a currency', () => {
    const bad = []
    const walk = (o, k = '') => {
      if (Array.isArray(o)) o.forEach((v) => walk(v, k))
      else if (o && typeof o === 'object') Object.entries(o).forEach(([kk, v]) => walk(v, kk))
      else if (typeof o === 'string' && ((!UNIT.test(o) && BARE.test(o)) || ALWAYS.test(o))) bad.push(k + ': ' + o.slice(0, 120))
    }
    walk(JSON.parse(readFileSync(new URL(f, dir), 'utf8')))
    assert.equal(bad.length, 0, bad.length + ' lines, e.g. ' + bad.slice(0, 3).join(' || '))
  })
}
