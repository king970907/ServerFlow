import { COLLECTION_INTERVAL_MS } from '@/constants/thresholds'
import {
  MOCK_ERROR_GROUPS,
  MOCK_TOPOLOGY,
  buildRequestTrace,
  buildRequestTraceById,
  buildMockAnalysis,
  buildSampleLogs,
  buildTraceSummary,
  createCollectionResults,
  generateMetrics,
  listRequests
} from '@/mocks'
import { currentNow } from '@/utils/timeRange'
import type { MonitorSource } from './source'

/** 前端假資料（src/mocks）：不用開後端；後端出問題時可以馬上切回來展示 */
const range = (w: { from: string; to: string }) => [new Date(w.from), new Date(w.to)] as const

export const mockSource: MonitorSource = {
  async load() {
    const dataset = generateMetrics(currentNow(new Date()))
    return { topology: MOCK_TOPOLOGY, groups: MOCK_ERROR_GROUPS, dataset }
  },
  demoStatus: async () => null,
  advanceDemo: async () => {
    throw new Error('前端假資料模式不支援手動前進')
  },
  errorGroups: async () => MOCK_ERROR_GROUPS,
  summary: async (id, w, d) => buildTraceSummary(d, id, ...range(w)),
  trace: async (id, pick, w, d) => buildRequestTrace(d, id, pick, ...range(w)),
  traceById: async (id, requestId, w, d) => buildRequestTraceById(d, id, requestId, ...range(w)),
  requests: async (id, order, limit, w, d) => listRequests(d, id, order, ...range(w), limit),
  logs: async (id, w, d) => buildSampleLogs(d, id, ...range(w)),
  analyze: async (id, w) =>
    buildMockAnalysis(
      MOCK_ERROR_GROUPS.find((g) => g.id === id),
      w
    ),
  // 假資料模式只有檢索結果（和後端一樣不存），所以沒有「上次的分析」
  latestAnalysis: async () => null,

  subscribe(onResult) {
    // 跟著真實時間，每 5 分鐘收集一次（mock-scenario 原則 8）
    let timer: ReturnType<typeof setTimeout>
    const schedule = () => {
      const wait = COLLECTION_INTERVAL_MS - (Date.now() % COLLECTION_INTERVAL_MS) + 8_000
      timer = setTimeout(() => {
        createCollectionResults(new Date()).forEach(onResult)
        schedule()
      }, wait)
    }
    schedule()
    return () => clearTimeout(timer)
  }
}
