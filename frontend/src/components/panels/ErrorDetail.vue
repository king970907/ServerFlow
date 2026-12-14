<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useMonitorStore } from '@/stores/modules/useMonitorStore'
import {
  ERROR_CATEGORY_LABEL,
  SEVERITY_META,
  type Analysis,
  type ErrorGroup,
  type LogEntry,
  type RequestListItem,
  type RequestTrace,
  type TraceSummary
} from '@/types'
import {
  formatClock,
  formatClockSeconds,
  formatResult,
  formatSeconds,
  formatWindow
} from '@/utils/format'
import { denominatorNodeId } from '@/utils/bubbles'
import { affectedNodeIds, locationKey } from '@/utils/propagation'
import TraceWaterfall from './TraceWaterfall.vue'

const props = defineProps<{ group: ErrorGroup; nodeId: string | null }>()
const store = useMonitorStore()

const order = ref<'slowest' | 'fastest'>('slowest')
const pickedId = ref<string | null>(null)
// 只在換錯誤類型、或使用者自己切換時段時重設（BDD「收到新的收集結果時，邊欄的操作不被重設」）
// 不看 window：「最近 24 小時」每收到新資料就往前移，那不是使用者的操作
watch(
  () => [props.group.id, store.timeRange, store.selectedBar],
  () => {
    order.value = 'slowest'
    pickedId.value = null
  }
)

const label = (id: string) => store.nodeById.get(id)?.label ?? id
const count = computed(() => store.counts.get(props.group.id) ?? 0)
const requestCount = computed(
  () => store.nodeTotals.get(denominatorNodeId(props.group.location))?.requests ?? 0
)
const bubble = computed(() =>
  store.bubbles.find((b) => b.key === locationKey(props.group.location))
)
const buckets = computed(() => store.groupBuckets(props.group.id))
// ── 向資料來源取得（假資料或 API）；切換錯誤類型、時段、排序、點選時重新取得 ──
const loading = ref(false)
const failed = ref(false)
const detail = ref<{
  summary: TraceSummary | null
  representative: RequestTrace | null
  logs: LogEntry[]
}>({ summary: null, representative: null, logs: [] })
const list = ref<RequestListItem[]>([])
const picked = ref<RequestTrace | null>(null)

/** 只採用最後一次請求的結果（快速切換時，較慢回來的舊結果不會蓋掉新的） */
let latest = 0
async function load<T>(task: () => Promise<T>, apply: (value: T) => void) {
  const id = ++latest
  loading.value = true
  failed.value = false
  try {
    const value = await task()
    if (id === latest) apply(value)
  } catch {
    if (id === latest) failed.value = true
  } finally {
    if (id === latest) loading.value = false
  }
}

watch(
  () => [props.group.id, store.window.from, store.window.to, store.dataset] as const,
  () =>
    load(
      () => store.errorDetail(props.group.id),
      (value) => (detail.value = value)
    ),
  { immediate: true }
)
watch(
  () => [props.group.id, store.window.from, store.window.to, order.value, store.dataset] as const,
  async () => {
    try {
      list.value = await store.requestList(props.group.id, order.value)
    } catch {
      list.value = []
    }
  },
  { immediate: true }
)
watch(pickedId, async (id) => {
  picked.value = id ? await store.traceById(props.group.id, id) : null
})

/** 瀑布圖：清單中點擊的那一筆；沒點時是代表性的一筆 */
const trace = computed(() => (pickedId.value && picked.value) || detail.value.representative)
const where = computed(() => {
  const loc = props.group.location
  return loc.type === 'call'
    ? `${label(loc.callerId)} → ${label(loc.calleeId)}（呼叫失敗）`
    : label(loc.nodeId)
})

/** 趨勢：和「次數」同一個時段，沒有錯誤的格子以淡灰色保留位置 */
const trend = computed(() => {
  const slots = store.groupTrend(props.group.id)
  const max = Math.max(1, ...slots.map((s) => s.count))
  return {
    max,
    from: slots[0] ? formatClock(slots[0].window.from) : '',
    to: slots.length ? formatClock(slots[slots.length - 1].window.to) : '',
    bars: slots.map((s) => ({
      count: s.count,
      height: s.count === 0 ? 0 : Math.max(8, (s.count / max) * 100),
      title: `${formatWindow(s.window)}：${s.count} 次`
    }))
  }
})

const role = (id: string) => {
  if (props.group.location.type === 'node' && props.group.propagationPath[0].nodeId === id)
    return '來源'
  return affectedNodeIds(props.group).includes(id) ? '受影響' : ''
}
const step = computed(
  () => props.group.propagationPath.find((s) => s.nodeId === props.nodeId) ?? null
)

// ── AI 分析：不自動分析（呼叫 LLM 會花錢），按下「分析」才取得 ──
// 結果存在後端：打開邊欄時取這個錯誤類型最近一次的分析，標示它的分析時段
const analyzing = ref(false)
const analysisFailed = ref(false)
const analysis = ref<Analysis | null>(null)
watch(
  () => props.group.id,
  async (id) => {
    analysis.value = null
    analyzing.value = false
    analysisFailed.value = false
    try {
      const latest = await store.latestAnalysis(id)
      if (id === props.group.id) analysis.value = latest // 期間換了錯誤類型就丟掉
    } catch {
      // 取不到上次的分析時，顯示「分析」按鈕即可
    }
  },
  { immediate: true }
)

async function runAnalysis(refresh = false) {
  const id = props.group.id
  analyzing.value = true
  analysisFailed.value = false
  try {
    const result = await store.analyze(id, refresh)
    if (id === props.group.id) analysis.value = result
  } catch {
    if (id === props.group.id) analysisFailed.value = true
  } finally {
    if (id === props.group.id) analyzing.value = false
  }
}

async function exportRequests() {
  const { name, content } = await store.exportRequests(props.group.id)
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
}
</script>

<template>
  <div class="space-y-5 text-sm">
    <section>
      <p class="font-medium break-all">{{ group.message }}</p>
      <p class="text-muted">
        {{ where }} · {{ group.statusCode ?? '—' }} · {{ ERROR_CATEGORY_LABEL[group.category] }}
        <template v-if="bubble"> · {{ SEVERITY_META[bubble.severity].label }}</template>
      </p>
    </section>

    <section class="grid grid-cols-[auto_auto_1fr] items-end gap-4 rounded-md bg-elevated p-3">
      <div>
        <p class="text-xs text-muted">錯誤次數</p>
        <p class="text-lg font-medium tabular-nums">{{ count.toLocaleString() }}</p>
      </div>
      <div>
        <p class="text-xs text-muted">請求次數</p>
        <p class="text-lg font-medium tabular-nums">{{ requestCount.toLocaleString() }}</p>
      </div>
      <p class="text-right text-xs text-muted">
        首次出現 {{ buckets.first ? formatClock(buckets.first) : '—' }}<br />最後出現
        {{ buckets.last ? formatClock(buckets.last) : '—' }}
      </p>
    </section>

    <section>
      <p class="mb-1 flex justify-between text-xs text-muted">
        <span>趨勢（{{ formatWindow(store.window) }}）</span><span>最多 {{ trend.max }} 次</span>
      </p>
      <div class="flex h-10 items-end gap-px">
        <span
          v-for="(b, i) in trend.bars"
          :key="i"
          class="relative flex h-full flex-1 items-end rounded-sm bg-elevated"
          :title="b.title"
        >
          <span
            v-if="b.count > 0"
            class="w-full rounded-sm bg-(--color-flow-error)"
            :style="{ height: `${b.height}%` }"
          />
        </span>
      </div>
      <div class="flex justify-between text-[11px] text-muted">
        <span>{{ trend.from }}</span><span>{{ trend.to }}</span>
      </div>
    </section>

    <section>
      <p class="mb-1 text-xs text-muted">傳播路徑（點節點看它在這個錯誤裡的狀況）</p>
      <p v-if="group.location.type === 'call'" class="text-xs text-muted">
        {{ label(group.location.callerId) }} ┄→ {{ label(group.location.calleeId) }}（沒有回應）
      </p>
      <div class="flex flex-wrap items-center gap-1">
        <template v-for="(s, i) in group.propagationPath" :key="s.nodeId">
          <span v-if="i > 0" class="text-muted">→</span>
          <UButton
            size="xs"
            :variant="nodeId === s.nodeId ? 'solid' : 'soft'"
            :color="role(s.nodeId) === '來源' ? 'error' : 'neutral'"
            :label="label(s.nodeId)"
            @click="store.selectNode(s.nodeId)"
          />
        </template>
      </div>
      <div v-if="step" class="mt-2 rounded-md border border-default p-2 text-xs">
        <p class="font-medium">{{ label(step.nodeId) }} · {{ role(step.nodeId) }}</p>
        <p class="text-muted">
          在這個錯誤裡的回應：{{ step.statusCode ?? '—' }} · {{ step.message }}
        </p>
      </div>
    </section>

    <section>
      <div class="mb-1 flex items-center justify-between">
        <p class="text-xs text-muted">請求追蹤</p>
        <UButton
          v-if="detail.summary"
          size="xs"
          variant="ghost"
          icon="i-lucide-download"
          label="匯出明細"
          @click="exportRequests"
        />
      </div>
      <template v-if="detail.summary">
        <p class="mb-2 text-xs">
          {{ detail.summary.count }} 筆
          <template v-if="detail.summary.count > 1">
            · 耗時中位數 {{ formatSeconds(detail.summary.medianMs, 1) }} · 最快
            {{ formatSeconds(detail.summary.minMs, 1) }} · 最慢
            {{ formatSeconds(detail.summary.maxMs, 1) }}
          </template>
          <template v-else> · 耗時 {{ formatSeconds(detail.summary.medianMs, 1) }}</template>
        </p>

        <template v-if="detail.summary.count > 1">
          <div class="mb-1 flex gap-1">
            <UButton
              size="xs"
              :variant="order === 'slowest' ? 'solid' : 'outline'"
              label="最慢 10 筆"
              @click="order = 'slowest'"
            />
            <UButton
              size="xs"
              :variant="order === 'fastest' ? 'solid' : 'outline'"
              label="最快 10 筆"
              @click="order = 'fastest'"
            />
          </div>
          <div class="mb-3 overflow-hidden rounded-md border border-default text-xs">
            <div
              class="grid grid-cols-[4.5rem_minmax(0,6rem)_3.5rem_minmax(0,1fr)] gap-2 border-b border-default bg-elevated px-2 py-1 text-[11px] text-muted"
            >
              <span>時間</span><span>request_id</span><span class="text-right">耗時</span
              ><span>結果</span>
            </div>
            <button
              v-for="r in list"
              :key="r.requestId"
              type="button"
              class="grid w-full grid-cols-[4.5rem_minmax(0,6rem)_3.5rem_minmax(0,1fr)] gap-2 px-2 py-1 text-left tabular-nums hover:bg-elevated"
              :class="{ 'bg-(--color-flow-node) font-medium': trace?.requestId === r.requestId }"
              @click="pickedId = r.requestId"
            >
              <span>{{ formatClockSeconds(r.occurredAt) }}</span>
              <UTooltip :text="r.requestId">
                <span class="truncate font-mono text-muted">{{ r.requestId }}</span>
              </UTooltip>
              <span class="text-right">{{ formatSeconds(r.durationMs) }}</span>
              <UTooltip :text="formatResult(r.statusCode, r.errorCode)">
                <span class="truncate text-error">{{
                  formatResult(r.statusCode, r.errorCode)
                }}</span>
              </UTooltip>
            </button>
          </div>
        </template>

        <template v-if="trace">
          <p class="mb-1 text-xs text-muted">
            {{ trace.requestId }} · {{ formatClockSeconds(trace.occurredAt) }} · 總耗時
            {{ formatSeconds(trace.totalMs) }} · 失敗
            <template v-if="trace.pick === 'representative' && detail.summary.count > 1">
              · 代表性
            </template>
          </p>
          <TraceWaterfall :trace="trace" />
        </template>
      </template>
      <p v-else-if="failed" class="text-xs text-error">無法取得請求追蹤，請稍後再試</p>
      <p v-else-if="loading" class="text-xs text-muted">載入中…</p>
      <p v-else class="text-xs text-muted">選取時段內沒有請求</p>
    </section>

    <section>
      <p class="mb-1 text-xs text-muted">範例 log（最近 5 筆）</p>
      <div
        v-if="detail.logs.length"
        class="mb-1 grid grid-cols-[4.5rem_2.5rem_minmax(0,6rem)_minmax(0,1fr)] gap-2 border-b border-default pb-1 text-[11px] text-muted"
      >
        <span>時間</span><span>等級</span><span>request_id</span><span>訊息</span>
      </div>
      <ul class="space-y-1 font-mono text-xs">
        <li
          v-for="log in detail.logs"
          :key="log.requestId + log.timestamp"
          class="grid grid-cols-[4.5rem_2.5rem_minmax(0,6rem)_minmax(0,1fr)] gap-2"
        >
          <span class="text-muted">{{ formatClockSeconds(log.timestamp) }}</span>
          <span :class="log.level === 'error' ? 'text-error' : 'text-warning'">{{
            log.level
          }}</span>
          <!-- 過長的文字以「…」截斷，滑鼠移上去顯示完整內容 -->
          <UTooltip :text="log.requestId">
            <span class="truncate text-muted">{{ log.requestId }}</span>
          </UTooltip>
          <UTooltip :text="log.message">
            <span class="truncate">{{ log.message }}</span>
          </UTooltip>
        </li>
      </ul>
    </section>

    <section>
      <div class="mb-1 flex items-center justify-between">
        <p class="text-xs text-muted">AI 分析</p>
        <UButton
          v-if="analysis && !analyzing"
          size="xs"
          variant="ghost"
          icon="i-lucide-refresh-cw"
          label="重新分析"
          @click="runAnalysis(true)"
        />
      </div>

      <p v-if="analyzing" class="text-xs text-muted">分析中…（約需數秒）</p>
      <template v-else-if="analysis">
        <p class="mb-2 text-[11px] text-muted">
          分析於 {{ formatClock(analysis.createdAt) }} · 分析時段
          {{ formatWindow({ from: analysis.from, to: analysis.to }) }}
        </p>
        <template v-if="analysis.status === 'generated'">
          <p class="mb-2 text-xs leading-relaxed">{{ analysis.summary }}</p>
          <p class="mb-1 text-xs text-muted">建議的排查步驟</p>
          <ol class="mb-2 list-decimal space-y-1 pl-5 text-xs">
            <li v-for="(s, i) in analysis.steps" :key="i">{{ s }}</li>
          </ol>
        </template>
        <p v-else class="mb-2 text-xs text-warning">未使用 AI 產生，以下是檢索到的 runbook 段落</p>

        <p class="mb-1 text-xs text-muted">引用的 runbook</p>
        <ul class="space-y-2 text-xs">
          <li
            v-for="s in analysis.sources"
            :key="s.doc + s.title"
            class="rounded-md border border-default p-2"
          >
            <p class="font-medium">{{ s.title }}</p>
            <p class="mb-1 font-mono text-[11px] text-muted">{{ s.doc }}</p>
            <p class="text-muted">{{ s.excerpt }}</p>
          </li>
        </ul>
      </template>
      <template v-else>
        <p v-if="analysisFailed" class="mb-1 text-xs text-error">無法分析，請稍後再試</p>
        <UButton size="xs" icon="i-lucide-sparkles" label="分析" @click="runAnalysis()" />
      </template>
    </section>
  </div>
</template>
