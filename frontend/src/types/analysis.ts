/** AI 分析引用的 runbook 段落（data-model 5.6） */
export interface AnalysisSource {
  /** runbook 檔名 */
  doc: string
  /** 段落標題 */
  title: string
  /** 段落內容摘錄 */
  excerpt: string
}

/**
 * AI 分析（data-model 5.6）。
 * generated：由 LLM 產生；retrieval_only：沒有金鑰或 LLM 失敗，只有檢索到的段落。
 */
export interface Analysis {
  status: 'generated' | 'retrieval_only'
  /** 可能的原因；retrieval_only 時為空字串 */
  summary: string
  /** 建議的排查步驟；retrieval_only 時為 [] */
  steps: string[]
  /** 依相關度排序 */
  sources: AnalysisSource[]
  /** 分析時段（ISO 8601，UTC） */
  from: string
  to: string
  /** 分析的時間 */
  createdAt: string
}
