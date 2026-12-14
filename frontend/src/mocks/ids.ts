/** 假資料的固定 uuid（data-model 1.4）；程式中以常數名稱引用 */
export const NODE = {
  checkout: '5b9e0c1a-0001-4000-8000-000000000001',
  products: '5b9e0c1a-0002-4000-8000-000000000002',
  verifyToken: '5b9e0c1a-0003-4000-8000-000000000003',
  redis: '5b9e0c1a-0004-4000-8000-000000000004',
  createOrder: '5b9e0c1a-0005-4000-8000-000000000005',
  orderDb: '5b9e0c1a-0006-4000-8000-000000000006',
  charge: '5b9e0c1a-0007-4000-8000-000000000007',
  paymentsDb: '5b9e0c1a-0008-4000-8000-000000000008',
  paymentProvider: '5b9e0c1a-0009-4000-8000-000000000009',
  listProducts: '5b9e0c1a-0010-4000-8000-000000000010',
  reserve: '5b9e0c1a-0011-4000-8000-000000000011',
  inventoryDb: '5b9e0c1a-0012-4000-8000-000000000012'
} as const

/** ErrorGroup 的固定 uuid；前 3 個與 data-model 的範例相同 */
export const ERROR = {
  paymentsDbTimeout: 'e7a1d2c3-0001-4000-8000-000000000101',
  chargeCallTimeout: 'e7a1d2c3-0002-4000-8000-000000000102',
  cardDeclined: 'e7a1d2c3-0003-4000-8000-000000000103',
  orderDbTimeout: 'e7a1d2c3-0004-4000-8000-000000000104',
  providerUnavailable: 'e7a1d2c3-0005-4000-8000-000000000105',
  rateLimited: 'e7a1d2c3-0006-4000-8000-000000000106',
  validation: 'e7a1d2c3-0007-4000-8000-000000000107',
  unexpectedEof: 'e7a1d2c3-0008-4000-8000-000000000108',
  inventoryDbTimeoutViaReserve: 'e7a1d2c3-0009-4000-8000-000000000109',
  inventoryDbTimeoutViaList: 'e7a1d2c3-0010-4000-8000-000000000110',
  redisReset: 'e7a1d2c3-0011-4000-8000-000000000111',
  verifyCodeError: 'e7a1d2c3-0012-4000-8000-000000000112',
  createKeyError: 'e7a1d2c3-0013-4000-8000-000000000113',
  createValueError: 'e7a1d2c3-0014-4000-8000-000000000114',
  outOfStock: 'e7a1d2c3-0015-4000-8000-000000000115'
} as const
