<script setup lang="ts">
import { computed } from 'vue'
import { useMonitorStore } from '@/stores/modules/useMonitorStore'
import type { RequestTrace, TraceSpan } from '@/types'
import { formatResult, formatSeconds } from '@/utils/format'

const props = defineProps<{ trace: RequestTrace }>()
const store = useMonitorStore()

/** 依呼叫層次排好的列：每一列記住縮排深度 */
const rows = computed(() => {
  const children = new Map<string | null, TraceSpan[]>()
  for (const span of props.trace.spans) {
    const list = children.get(span.parentId) ?? []
    list.push(span)
    children.set(span.parentId, list)
  }
  const result: Array<{ span: TraceSpan; depth: number }> = []
  const visit = (parentId: string | null, depth: number) => {
    for (const span of (children.get(parentId) ?? []).sort((a, b) => a.startMs - b.startMs)) {
      result.push({ span, depth })
      visit(span.id, depth + 1)
    }
  }
  visit(null, 0)
  return result
})

const status = (span: TraceSpan) => formatResult(span.statusCode, span.errorCode)
const bar = (span: TraceSpan) => ({
  left: `${(span.startMs / props.trace.totalMs) * 100}%`,
  width: `${Math.max((span.durationMs / props.trace.totalMs) * 100, 1)}%`
})
</script>

<template>
  <div class="space-y-1 text-xs">
    <div
      v-for="{ span, depth } in rows"
      :key="span.id"
      :class="{ 'rounded bg-(--color-flow-error)/10': span.isOrigin }"
      class="grid grid-cols-[minmax(0,8rem)_1fr_3.5rem_8rem] items-center gap-2"
    >
      <span class="truncate" :style="{ paddingLeft: `${depth * 10}px` }">
        {{ store.nodeById.get(span.nodeId)?.label }}
      </span>
      <span class="relative h-3 rounded bg-elevated">
        <span
          class="absolute top-0 h-3 rounded"
          :class="span.isError ? 'bg-(--color-flow-error)' : 'bg-(--color-flow-edge)'"
          :style="bar(span)"
        />
      </span>
      <span class="text-right tabular-nums">{{ formatSeconds(span.durationMs) }}</span>
      <span :class="span.isError ? 'text-error' : 'text-muted'">
        {{ status(span) }}
        <span v-if="span.isOrigin" class="ml-1">◀ 錯誤來源</span>
      </span>
    </div>
  </div>
</template>
