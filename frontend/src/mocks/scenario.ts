import type { ErrorGroup, ErrorLocation, PropagationStep } from '@/types'
import type { ClockWindow } from './clock'
import { ERROR, NODE } from './ids'

/**
 * 假資料劇本（mock-scenario.md）。
 * 確切的數字寫在這裡、用測試保護；文件只記錄邊界狀況。註解中的 M 編號（例如 M13）對應 mock-scenario.md 第 2 章的邊界狀況。
 * kind、category、傳播路徑照 rules.md 推導（測試會檢查分類規則）。
 */

// ── 流量 ──

/** 入口節點每 5 分鐘的基本請求數（流量倍率 1.0 時） */
export const ENTRY_REQUESTS: Record<string, number> = {
  [NODE.checkout]: 300,
  [NODE.products]: 800
}

/** 下游節點的請求數 = 上游請求數 × 比例（mock-scenario 原則 6） */
export const DOWNSTREAM: Record<string, Array<{ from: string; ratio: number }>> = {
  [NODE.verifyToken]: [{ from: NODE.checkout, ratio: 1 }],
  [NODE.redis]: [{ from: NODE.verifyToken, ratio: 1 }],
  [NODE.createOrder]: [{ from: NODE.checkout, ratio: 0.95 }],
  [NODE.orderDb]: [{ from: NODE.createOrder, ratio: 1 }],
  [NODE.reserve]: [{ from: NODE.createOrder, ratio: 1 }],
  [NODE.charge]: [{ from: NODE.createOrder, ratio: 1 }],
  [NODE.paymentsDb]: [{ from: NODE.charge, ratio: 1 }],
  [NODE.paymentProvider]: [{ from: NODE.charge, ratio: 0.97 }],
  [NODE.listProducts]: [{ from: NODE.products, ratio: 1 }],
  [NODE.inventoryDb]: [
    { from: NODE.reserve, ratio: 1 },
    { from: NODE.listProducts, ratio: 1 }
  ]
}

/** 每小時的流量倍率（台灣時間 0 點起） */
export const HOURLY_TRAFFIC = [
  0.3, 0.25, 0.2, 0.2, 0.2, 0.25, 0.4, 0.6, 0.8, 0.95, 1, 1, 1.05, 1, 1, 0.95, 0.9, 0.95, 1.1, 1.25,
  1.3, 1.2, 0.9, 0.5
]

/** M11 沒有流量的時段 */
export const NO_TRAFFIC: Array<ClockWindow & { nodeIds: string[] }> = [
  { from: '02:00', to: '06:00', nodeIds: [NODE.products, NODE.listProducts] }
]

// ── 延遲 ──

export const BASE_P95_MS: Record<string, number> = {
  [NODE.checkout]: 450,
  [NODE.products]: 120,
  [NODE.verifyToken]: 20,
  [NODE.redis]: 3,
  [NODE.createOrder]: 380,
  [NODE.orderDb]: 15,
  [NODE.charge]: 300,
  [NODE.paymentsDb]: 25,
  [NODE.paymentProvider]: 250,
  [NODE.listProducts]: 60,
  [NODE.reserve]: 40,
  [NODE.inventoryDb]: 10
}

export const LATENCY_WINDOWS: Array<ClockWindow & { p95Ms: Record<string, number> }> = [
  {
    from: '14:00',
    to: '14:20',
    p95Ms: {
      [NODE.paymentsDb]: 3000,
      [NODE.charge]: 3050,
      [NODE.createOrder]: 3100,
      [NODE.checkout]: 3150
    }
  },
  // M10 只有變慢、沒有錯誤
  { from: '17:00', to: '17:40', p95Ms: { [NODE.inventoryDb]: 1600, [NODE.reserve]: 1650 } },
  { from: '20:00', to: '20:40', p95Ms: { [NODE.paymentProvider]: 1200, [NODE.charge]: 1300 } }
]

// ── 沒有資料的時段 ──

/** M13 收集程式斷線：18:00–18:09 沒有收集，18:10 補收；18:00–18:03 的 log 遺失 */
export const COLLECTOR_OFFLINE = { from: '18:00', to: '18:09', lostUntil: '18:03' }

/** M14 只有 inventory 服務斷線（整個時間桶都沒有資料） */
export const SOURCE_OFFLINE: Array<ClockWindow & { service: string }> = [
  { from: '21:00', to: '21:10', service: 'inventory' }
]

// ── 錯誤類型 ──

/** 請求追蹤用：這種錯誤的請求耗時 */
export interface TraceProfile {
  /** 一般失敗的耗時（毫秒） */
  durationMs: number
  jitterMs: number
  /** M15 快速失敗（被拒絕）的比例與耗時 */
  fastFail?: { ratio: number; durationMs: number; errorCode: string }
}

export interface ErrorRule {
  group: ErrorGroup
  /** 平常的比例（佔位置的請求數） */
  baseRate?: number
  /** 特定時段的比例（覆蓋 baseRate） */
  windows?: Array<ClockWindow & { rate: number }>
  /** 指定某個時間桶的確切次數 */
  fixed?: Array<{ at: string; count: number }>
  trace: TraceProfile
}

type StepInput = [nodeId: string, statusCode: number | null, message: string]

function path(...steps: StepInput[]): PropagationStep[] {
  return steps.map(([nodeId, statusCode, message]) => ({ nodeId, statusCode, message }))
}

function group(
  id: string,
  location: ErrorLocation,
  detail: Omit<ErrorGroup, 'id' | 'location'>
): ErrorGroup {
  return { id, location, ...detail }
}

const node = (nodeId: string): ErrorLocation => ({ type: 'node', nodeId })

const CHECKOUT_502: StepInput = [NODE.checkout, 502, 'upstream order responded <N>']
const CREATE_PAYMENT_500: StepInput = [NODE.createOrder, 500, 'payment returned <N>']
const TIMEOUT_TRACE: TraceProfile = { durationMs: 3000, jitterMs: 150 }
const FAST_TRACE: TraceProfile = { durationMs: 250, jitterMs: 80 }

export const ERROR_RULES: ErrorRule[] = [
  // M1 M15 錯誤一路往上傳到入口；部分請求被連線池直接拒絕（約 0.1 秒）
  {
    group: group(ERROR.paymentsDbTimeout, node(NODE.paymentsDb), {
      message: 'DB timeout <N>ms',
      errorCode: 'DB_TIMEOUT',
      statusCode: 504,
      kind: 'system',
      category: 'database',
      propagationPath: path(
        [NODE.paymentsDb, 504, 'DB timeout <N>ms'],
        [NODE.charge, 504, 'payments_db returned <N>'],
        CREATE_PAYMENT_500,
        CHECKOUT_502
      )
    }),
    windows: [
      { from: '14:00', to: '14:20', rate: 0.31 },
      { from: '14:20', to: '15:00', rate: 0.01 }
    ],
    trace: {
      ...TIMEOUT_TRACE,
      fastFail: { ratio: 0.05, durationMs: 20, errorCode: 'DB_POOL_EXHAUSTED' }
    }
  },
  // M2 呼叫失敗：錯誤在 create_order → charge 這次呼叫上
  {
    group: group(
      ERROR.chargeCallTimeout,
      { type: 'call', callerId: NODE.createOrder, calleeId: NODE.charge },
      {
        message: 'call payment timed out after <N>ms',
        errorCode: 'CALL_TIMEOUT',
        statusCode: null,
        kind: 'network',
        category: 'timeout',
        propagationPath: path(
          [NODE.createOrder, 504, 'call payment timed out after <N>ms'],
          CHECKOUT_502
        )
      }
    ),
    windows: [{ from: '14:10', to: '14:40', rate: 0.035 }],
    trace: TIMEOUT_TRACE
  },
  // M7 業務錯誤（一直都有）
  {
    group: group(ERROR.cardDeclined, node(NODE.charge), {
      message: 'card declined by issuer (code <N>)',
      errorCode: 'CARD_DECLINED',
      statusCode: 402,
      kind: 'business',
      category: 'uncategorized',
      propagationPath: path([NODE.charge, 402, 'card declined by issuer (code <N>)'])
    }),
    baseRate: 0.012,
    trace: FAST_TRACE
  },
  // M4 M5 重試後成功（路徑只有錯誤來源）；錯誤率很低的偶發錯誤
  {
    group: group(ERROR.orderDbTimeout, node(NODE.orderDb), {
      message: 'DB timeout <N>ms',
      errorCode: 'DB_TIMEOUT',
      statusCode: 504,
      kind: 'system',
      category: 'database',
      propagationPath: path([NODE.orderDb, 504, 'DB timeout <N>ms'])
    }),
    // 白天偶爾發生；半夜不發生，讓 03:00 成為「完全沒有系統錯誤」的時段（M12）
    windows: [{ from: '09:00', to: '22:00', rate: 0.002 }],
    trace: TIMEOUT_TRACE
  },
  // M6 數字超過 999（20:00–21:00 約 1,400 次）
  {
    group: group(ERROR.providerUnavailable, node(NODE.paymentProvider), {
      message: '503 Service Unavailable',
      errorCode: 'PROVIDER_UNAVAILABLE',
      statusCode: 503,
      kind: 'system',
      category: 'thirdParty',
      propagationPath: path(
        [NODE.paymentProvider, 503, '503 Service Unavailable'],
        [NODE.charge, 502, 'payment provider returned <N>'],
        CREATE_PAYMENT_500,
        CHECKOUT_502
      )
    }),
    windows: [{ from: '20:00', to: '20:40', rate: 0.5 }],
    trace: FAST_TRACE
  },
  // M8 限流 429（client，不是錯誤來源）
  {
    group: group(ERROR.rateLimited, node(NODE.checkout), {
      message: 'rate limit exceeded (<N>/min)',
      errorCode: 'RATE_LIMITED',
      statusCode: 429,
      kind: 'client',
      category: 'uncategorized',
      propagationPath: path([NODE.checkout, 429, 'rate limit exceeded (<N>/min)'])
    }),
    windows: [{ from: '20:05', to: '20:30', rate: 0.02 }],
    trace: { durationMs: 5, jitterMs: 2 }
  },
  // M8 請求格式錯誤 422（client）
  {
    group: group(ERROR.validation, node(NODE.checkout), {
      message: 'invalid request body: <ID> is required',
      errorCode: 'VALIDATION_ERROR',
      statusCode: 422,
      kind: 'client',
      category: 'uncategorized',
      propagationPath: path([NODE.checkout, 422, 'invalid request body: <ID> is required'])
    }),
    baseRate: 0.005,
    trace: { durationMs: 8, jitterMs: 3 }
  },
  // M9 未分類的錯誤
  {
    group: group(ERROR.unexpectedEof, node(NODE.charge), {
      message: 'unexpected EOF',
      errorCode: 'UNKNOWN',
      statusCode: 502,
      kind: 'system',
      category: 'uncategorized',
      propagationPath: path([NODE.charge, 502, 'unexpected EOF'], CREATE_PAYMENT_500, CHECKOUT_502)
    }),
    windows: [{ from: '16:00', to: '16:30', rate: 0.01 }],
    trace: FAST_TRACE
  },
  // M3 同一個錯誤來源往兩個方向傳播（location 與訊息相同，路徑不同）
  {
    group: group(ERROR.inventoryDbTimeoutViaReserve, node(NODE.inventoryDb), {
      message: 'DB timeout <N>ms',
      errorCode: 'DB_TIMEOUT',
      statusCode: 504,
      kind: 'system',
      category: 'database',
      propagationPath: path(
        [NODE.inventoryDb, 504, 'DB timeout <N>ms'],
        [NODE.reserve, 504, 'inventory_db returned <N>'],
        [NODE.createOrder, 500, 'inventory returned <N>'],
        CHECKOUT_502
      )
    }),
    windows: [{ from: '10:00', to: '10:20', rate: 0.04 }],
    trace: TIMEOUT_TRACE
  },
  {
    group: group(ERROR.inventoryDbTimeoutViaList, node(NODE.inventoryDb), {
      message: 'DB timeout <N>ms',
      errorCode: 'DB_TIMEOUT',
      statusCode: 504,
      kind: 'system',
      category: 'database',
      propagationPath: path(
        [NODE.inventoryDb, 504, 'DB timeout <N>ms'],
        [NODE.listProducts, 504, 'inventory_db returned <N>'],
        [NODE.products, 502, 'upstream inventory responded <N>']
      )
    }),
    windows: [{ from: '10:00', to: '10:20', rate: 0.04 }],
    trace: TIMEOUT_TRACE
  },
  // redis 短暫斷線：請求在 verify_token 就失敗，不會走到 create_order（rules.md 3.6）
  {
    group: group(ERROR.redisReset, node(NODE.redis), {
      message: 'connection reset by peer',
      errorCode: 'CACHE_UNAVAILABLE',
      statusCode: 503,
      kind: 'system',
      category: 'cache',
      propagationPath: path(
        [NODE.redis, 503, 'connection reset by peer'],
        [NODE.verifyToken, 503, 'token store unavailable'],
        [NODE.checkout, 503, 'auth service returned <N>']
      )
    }),
    windows: [{ from: '22:10', to: '22:25', rate: 0.9 }],
    trace: FAST_TRACE
  },
  // 獨立的錯誤來源（BDD：verify_token 的程式錯誤）
  {
    group: group(ERROR.verifyCodeError, node(NODE.verifyToken), {
      message: 'NullPointerException in TokenParser',
      errorCode: 'INTERNAL_ERROR',
      statusCode: 500,
      kind: 'system',
      category: 'codeError',
      propagationPath: path(
        [NODE.verifyToken, 500, 'NullPointerException in TokenParser'],
        [NODE.checkout, 502, 'auth service returned <N>']
      )
    }),
    windows: [{ from: '08:00', to: '08:10', rate: 0.02 }],
    trace: FAST_TRACE
  },
  // 上線有 bug 的版本
  {
    group: group(ERROR.createKeyError, node(NODE.createOrder), {
      message: "KeyError: 'shipping_address'",
      errorCode: 'INTERNAL_ERROR',
      statusCode: 500,
      kind: 'system',
      category: 'codeError',
      propagationPath: path([NODE.createOrder, 500, "KeyError: 'shipping_address'"], CHECKOUT_502)
    }),
    windows: [{ from: '09:30', to: '09:50', rate: 0.25 }],
    trace: FAST_TRACE
  },
  // M16 選取時段內只有 1 筆請求
  {
    group: group(ERROR.createValueError, node(NODE.createOrder), {
      message: 'ValueError: invalid coupon <ID>',
      errorCode: 'INTERNAL_ERROR',
      statusCode: 500,
      kind: 'system',
      category: 'codeError',
      propagationPath: path(
        [NODE.createOrder, 500, 'ValueError: invalid coupon <ID>'],
        CHECKOUT_502
      )
    }),
    fixed: [{ at: '07:15', count: 1 }],
    trace: { durationMs: 800, jitterMs: 0 }
  },
  // M7 業務錯誤：商品缺貨
  {
    group: group(ERROR.outOfStock, node(NODE.reserve), {
      message: 'stock not enough (sku=<ID>)',
      errorCode: 'OUT_OF_STOCK',
      statusCode: 409,
      kind: 'business',
      category: 'uncategorized',
      propagationPath: path([NODE.reserve, 409, 'stock not enough (sku=<ID>)'])
    }),
    windows: [{ from: '11:40', to: '12:40', rate: 0.08 }],
    trace: FAST_TRACE
  }
]
