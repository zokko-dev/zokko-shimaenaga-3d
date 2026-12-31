import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ACTIONS } from '../src/enaga/EnagaActions.ts'
import { ja } from '../src/viewer/ja.ts'
import { t } from '../src/viewer/i18n.ts'
import { FOCUS, VIEWS } from '../src/viewer/Orbit.ts'
import { DEBUG } from '../src/viewer/Overlay.ts'
import { PROPS } from '../src/viewer/Stage.ts'

describe('interface text', () => {
  const dir = new URL('../src/viewer/', import.meta.url),
    source = readdirSync(dir)
      .filter((f) => f.endsWith('.ts') && !['ja.ts', 'i18n.ts', 'Winter.ts', 'Export.ts', 'Voice.ts'].includes(f))
      .map((f) => readFileSync(new URL(f, dir), 'utf8'))
      .join('\n')
      .replace(/^\s*(?:\/\/|\/?\*).*$/gm, '')

  const found = (r: RegExp) => [...source.matchAll(r)].map((m) => m[1])

  it('has a Japanese translation for every label', () => {
    const labels = [
      ...[ACTIONS, FOCUS, VIEWS].flatMap((x) => Object.values(x).map((v) => v.label)),
      ...Object.values(DEBUG),
      ...Object.values(PROPS),
      // literals passed to the panel helpers and to t()
      ...found(/(?<![.\w])(?:t|button|section|slider|check|choose|late|hold|onNotice|notice)\(\s*'((?:[^'\\]|\\.)+)'/g),
      // rows of the help tables, the round buttons, and texts picked with a condition
      ...found(/^\s+\['([^']+)', '[^']+'\],$/gm),
      ...found(/^\s+\['[^']+', '([^']+)'\],$/gm),
      ...found(/\b(?:label|hint): '([^']+)'/g),
      ...found(/\b(?:t|say|onNotice)\([^()]*\? '([^']+)'/g),
      ...found(/\b(?:t|say|onNotice)\([^()]*\? [^:]+ : '([^']+)'/g),
      // names of plumages, moods, layers and twigs, status words, statistics rows and notices: every capitalized text
      ...found(/'([A-Z][a-z][^'\n]*)'/g),
    ]
    expect(labels.length).toBeGreaterThan(150)
    // names of keys stay as they are
    const key = /^([A-Z]|W A S D|Shift|Space|Key[A-Z])$/
    expect([...new Set(labels)].filter((x) => !(x in ja) && !(x in ACTIONS) && !key.test(x))).toEqual([])
  })
  it('keeps the same placeholders in both languages', () => {
    const slots = (s: string) => (s.match(/\{\d\}/g) ?? []).sort()
    for (const [en, text] of Object.entries(ja)) expect(slots(text), en).toEqual(slots(en))
  })
  it('has no translation that nothing uses', () => {
    const all = source + JSON.stringify(ACTIONS),
      used = (k: string) => all.includes(`'${k.replace(/'/g, "\\'")}'`) || all.includes(`"${k}"`)
    expect(Object.keys(ja).filter((k) => !used(k) && !new RegExp(`\\b${k}: `).test(source))).toEqual([])
  })
  it('falls back to English and fills in values', () => {
    expect(t('Grip {0} %', 80)).toBe('Grip 80 %')
    expect(t('not in the table')).toBe('not in the table')
  })
})
