/** 把字串轉成 32 位元的種子（FNV-1a） */
export function hashString(text: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/** 固定種子的亂數產生器（mulberry32）：同樣的種子永遠產生同樣的序列 */
export function createRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 依 key 產生固定的 0～1 亂數 */
export function randomFor(key: string): number {
  return createRandom(hashString(key))()
}

/** 依 key 產生固定的雜訊倍率，範圍 1 ± spread */
export function noise(key: string, spread = 0.1): number {
  return 1 - spread + randomFor(key) * spread * 2
}
