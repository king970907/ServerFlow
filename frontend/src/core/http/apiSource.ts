import axios from 'axios'
import type { DemoStatus, MetricsDataset } from '@/types'
import { API_BASE_URL, http } from './client'
import type { MonitorSource } from './source'

/** 後端 API（docs/spec/backend.md 第 7 章） */
const range = (w: { from: string; to: string }) => ({ from: w.from, to: w.to })

export const apiSource: MonitorSource = {
  async load() {
    const [topology, groups, dataset] = await Promise.all([
      http.get('/topology').then((r) => r.data),
      http.get('/error-groups').then((r) => r.data),
      http.get<MetricsDataset>('/metrics').then((r) => r.data)
    ])
    return { topology, groups, dataset }
  },
  async demoStatus() {
    try {
      return await http.get<DemoStatus>('/demo/status').then((r) => r.data)
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.status === 404) return null
      throw error
    }
  },
  advanceDemo: () => http.post<DemoStatus>('/demo/advance').then((r) => r.data),
  errorGroups: () => http.get('/error-groups').then((r) => r.data),
  summary: (id, w) => http.get(`/errors/${id}/summary`, { params: range(w) }).then((r) => r.data),
  trace: (id, pick, w) =>
    http.get(`/errors/${id}/trace`, { params: { ...range(w), pick } }).then((r) => r.data),
  traceById: (id, requestId) =>
    http.get(`/requests/${requestId}`, { params: { errorGroupId: id } }).then((r) => r.data),
  requests: (id, order, limit, w) =>
    http
      .get(`/errors/${id}/requests`, { params: { ...range(w), order, limit } })
      .then((r) => r.data),
  logs: (id, w) => http.get(`/errors/${id}/logs`, { params: range(w) }).then((r) => r.data),
  // 呼叫 LLM 要等比較久：後端最多 30 秒 × 2 次，這支 API 單獨放寬逾時
  analyze: (id, w, refresh) =>
    http
      .post(`/errors/${id}/analysis`, null, { params: { ...range(w), refresh }, timeout: 65_000 })
      .then((r) => r.data),
  latestAnalysis: (id) => http.get(`/errors/${id}/analysis/latest`).then((r) => r.data),

  subscribe(onResult) {
    // EventSource 斷線會自動重連，並帶上 Last-Event-ID，後端補送漏掉的收集結果
    const events = new EventSource(`${API_BASE_URL}/stream`)
    events.addEventListener('collection', (e) => onResult(JSON.parse((e as MessageEvent).data)))
    return () => events.close()
  }
}
