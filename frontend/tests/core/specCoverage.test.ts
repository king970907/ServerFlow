import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * 規則追蹤。docs/rules/rules.md 中標 ★ 的核心規則，都要有核心測試。
 * - 前端規則（第 5–7 章）：測試必須在 tests/core/
 * - 後端規則（其他章）：測試可以在 tests/core/ 或 tests/mock/（暫以假資料驗證）
 */

/** 還沒實作的核心規則，以及原因。實作後要從這裡移除 */
const PENDING: Record<string, string> = {}

const FRONTEND_CHAPTERS = ['5', '6', '7']

const docsUrl = new URL('../../../docs/', import.meta.url)
const readDoc = (path: string) => readFileSync(fileURLToPath(new URL(path, docsUrl)), 'utf8')

const rulesDoc = readDoc('rules/rules.md')
const mockDoc = readDoc('mock/mock-scenario.md')

const ALL_RULE_IDS = [...rulesDoc.matchAll(/〔(R\d+(?:\.\d+)?)〕/g)].map((m) => m[1])
const CORE_RULE_IDS = [...rulesDoc.matchAll(/〔(R\d+(?:\.\d+)?)〕★/g)].map((m) => m[1])
const MOCK_IDS = [...mockDoc.matchAll(/^\| (M\d+) \|/gm)].map((m) => m[1])

const isFrontend = (id: string) => FRONTEND_CHAPTERS.includes(id.slice(1).split('.')[0])

/** 某個測試資料夾中，describe / it / test 名稱裡出現的編號 */
function idsInTests(folder: 'core' | 'mock'): Set<string> {
  const dir = fileURLToPath(new URL(`../${folder}/`, import.meta.url))
  const ids = new Set<string>()
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.test.ts'))) {
    if (file === 'specCoverage.test.ts') continue
    const source = readFileSync(`${dir}${file}`, 'utf8')
    for (const title of source.matchAll(/\b(?:describe|it|test)\(\s*(['"`])(.*?)\1/g)) {
      for (const id of title[2].matchAll(/\b([RM]\d+(?:\.\d+)?)\b/g)) ids.add(id[1])
    }
  }
  return ids
}

const IN_CORE = idsInTests('core')
const IN_MOCK = idsInTests('mock')
const isTested = (id: string) => IN_CORE.has(id) || (!isFrontend(id) && IN_MOCK.has(id))

describe('規則追蹤', () => {
  it('rules.md 中有核心規則', () => {
    expect(CORE_RULE_IDS.length).toBeGreaterThan(0)
  })

  it('每條核心規則都有核心測試，或列在 PENDING', () => {
    const missing = CORE_RULE_IDS.filter((id) => !isTested(id) && !(id in PENDING))
    expect(missing, '這些核心規則沒有測試（前端規則的測試必須在 tests/core/）').toEqual([])
  })

  it('PENDING 中的編號都是核心規則', () => {
    const unknown = Object.keys(PENDING).filter((id) => !CORE_RULE_IDS.includes(id))
    expect(unknown, 'PENDING 裡有不是核心規則的編號').toEqual([])
  })

  it('PENDING 中的規則還沒有測試（有測試後要從 PENDING 移除）', () => {
    const done = Object.keys(PENDING).filter(isTested)
    expect(done, '這些規則已經有測試，請從 PENDING 移除').toEqual([])
  })

  it('測試名稱引用的編號都存在於文件', () => {
    const known = new Set([...ALL_RULE_IDS, ...MOCK_IDS])
    const unknown = [...IN_CORE, ...IN_MOCK].filter((id) => !known.has(id))
    expect(unknown, '測試名稱引用了文件中不存在的編號').toEqual([])
  })
})
