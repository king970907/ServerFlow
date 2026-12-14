/** 泡泡嚴重度門檻（rules.md 6.2）：錯誤率 ≥ 此值為「錯誤」，否則為「警告」。p95 不影響嚴重度 */
export const SEVERITY_ERROR_RATE = 0.05

/** 一個時間桶的長度（分鐘） */
export const BUCKET_MINUTES = 5

/** demo 的收集間隔（毫秒）：每 5 分鐘一次，每次涵蓋剛結束的 1 個時間桶 */
export const COLLECTION_INTERVAL_MS = BUCKET_MINUTES * 60_000
