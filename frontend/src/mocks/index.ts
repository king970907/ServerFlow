/**
 * 假資料的唯一出口。元件不可直接 import 這裡，一律透過 store 取得。
 */
export { MOCK_TOPOLOGY } from './topology'
export { NODE, ERROR } from './ids'
export { MOCK_ERROR_GROUPS, createCollectionResults, generateMetrics } from './generate'
export {
  buildRequestTrace,
  buildRequestTraceById,
  buildSampleLogs,
  buildTraceSummary,
  listRequests
} from './traces'
export { buildMockAnalysis } from './analysis'
