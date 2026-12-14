/** 節點種類：API，或服務依賴的資料庫、快取、外部 API（data-model 1.2） */
export type NodeKind = 'api' | 'database' | 'cache' | 'external'

/** 服務（data-model 1.1）；name 同時作為識別 */
export interface ServiceInfo {
  name: string
  description: string
}

/**
 * 節點（data-model 1.2）。
 * 以 parents 記錄被誰呼叫；節點之間是有向無環圖（DAG），不是樹。
 */
export interface ServiceNode {
  id: string
  /** 呼叫這個節點的節點 id；入口節點為 [] */
  parents: string[]
  label: string
  /** 所屬服務的 name */
  service: string
  kind: NodeKind
}

/** 整個結構（data-model 1.3） */
export interface Topology {
  services: ServiceInfo[]
  nodes: ServiceNode[]
}

/** 節點種類的名稱與圖示（Iconify 名稱）；圖示只表示種類，一律使用中性色 */
export const NODE_KIND_META: Record<NodeKind, { label: string; icon: string }> = {
  api: { label: 'API', icon: 'i-lucide-code' },
  database: { label: '資料庫', icon: 'i-lucide-database' },
  cache: { label: '快取', icon: 'i-lucide-zap' },
  external: { label: '外部 API', icon: 'i-lucide-globe' }
}
