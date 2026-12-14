import { apiSource } from './apiSource'
import { mockSource } from './mockSource'
import type { MonitorSource } from './source'

export type { MonitorSource } from './source'

/** 依 VITE_DATA_SOURCE 選擇資料來源；預設用假資料 */
export const DATA_SOURCE = import.meta.env.VITE_DATA_SOURCE === 'api' ? 'api' : 'mock'

export const source: MonitorSource = DATA_SOURCE === 'api' ? apiSource : mockSource
