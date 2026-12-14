import type { Topology } from '@/types'
import { NODE } from './ids'

/** 電商結帳流程：5 個服務、12 個節點（data-model 1.4） */
export const MOCK_TOPOLOGY: Topology = {
  services: [
    { name: 'gateway', description: '對外入口，轉發請求到各服務' },
    { name: 'auth', description: '驗證登入 token' },
    { name: 'order', description: '建立與查詢訂單' },
    { name: 'payment', description: '付款與金流串接' },
    { name: 'inventory', description: '商品列表與庫存預留' }
  ],
  nodes: [
    { id: NODE.checkout, parents: [], label: 'POST /checkout', service: 'gateway', kind: 'api' },
    { id: NODE.products, parents: [], label: 'GET /products', service: 'gateway', kind: 'api' },
    {
      id: NODE.verifyToken,
      parents: [NODE.checkout],
      label: 'verify_token',
      service: 'auth',
      kind: 'api'
    },
    { id: NODE.redis, parents: [NODE.verifyToken], label: 'redis', service: 'auth', kind: 'cache' },
    {
      id: NODE.createOrder,
      parents: [NODE.checkout],
      label: 'create_order',
      service: 'order',
      kind: 'api'
    },
    {
      id: NODE.orderDb,
      parents: [NODE.createOrder],
      label: 'order_db',
      service: 'order',
      kind: 'database'
    },
    {
      id: NODE.charge,
      parents: [NODE.createOrder],
      label: 'charge',
      service: 'payment',
      kind: 'api'
    },
    {
      id: NODE.paymentsDb,
      parents: [NODE.charge],
      label: 'payments_db',
      service: 'payment',
      kind: 'database'
    },
    {
      id: NODE.paymentProvider,
      parents: [NODE.charge],
      label: '金流 API',
      service: 'payment',
      kind: 'external'
    },
    {
      id: NODE.listProducts,
      parents: [NODE.products],
      label: 'list_products',
      service: 'inventory',
      kind: 'api'
    },
    {
      id: NODE.reserve,
      parents: [NODE.createOrder],
      label: 'reserve',
      service: 'inventory',
      kind: 'api'
    },
    {
      id: NODE.inventoryDb,
      parents: [NODE.reserve, NODE.listProducts],
      label: 'inventory_db',
      service: 'inventory',
      kind: 'database'
    }
  ]
}

/**
 * 呼叫順序（只給假資料的請求追蹤使用）：所有呼叫都是依序的，前一步失敗後面就不執行（rules.md 3.6）。
 * data-model 不記錄呼叫順序，所以放在這裡。
 */
export const CALL_ORDER: Record<string, string[]> = {
  [NODE.checkout]: [NODE.verifyToken, NODE.createOrder],
  [NODE.verifyToken]: [NODE.redis],
  [NODE.createOrder]: [NODE.orderDb, NODE.reserve, NODE.charge],
  [NODE.charge]: [NODE.paymentsDb, NODE.paymentProvider],
  [NODE.reserve]: [NODE.inventoryDb],
  [NODE.products]: [NODE.listProducts],
  [NODE.listProducts]: [NODE.inventoryDb]
}
