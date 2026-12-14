<script setup lang="ts">
import { computed } from 'vue'
import { useMonitorStore } from '@/stores/modules/useMonitorStore'
import { ERROR_KIND_META } from '@/types'
import { formatPercent } from '@/utils/format'

const props = defineProps<{ nodeId: string }>()
const store = useMonitorStore()

const node = computed(() => store.nodeById.get(props.nodeId)!)
const totals = computed(() => store.nodeTotals.get(props.nodeId))

/** 這個節點所有的錯誤類型（含業務錯誤），標示是不是由下游造成 */
const errors = computed(() =>
  store.groups
    .filter((g) => g.kind !== 'client' && g.propagationPath.some((s) => s.nodeId === props.nodeId))
    .map((g) => ({
      group: g,
      count: store.counts.get(g.id) ?? 0,
      downstream: !(g.location.type === 'node' && g.location.nodeId === props.nodeId)
    }))
    .filter((e) => e.count > 0)
    .sort((a, b) => b.count - a.count)
)
</script>

<template>
  <div class="space-y-4 text-sm">
    <p class="font-medium">{{ node.service }} / {{ node.label }}</p>
    <div class="grid grid-cols-3 gap-2">
      <div class="rounded-md bg-elevated p-2">
        <p class="text-xs text-muted">請求數</p>
        <p class="font-medium tabular-nums">{{ (totals?.requests ?? 0).toLocaleString() }}</p>
      </div>
      <div class="rounded-md bg-elevated p-2">
        <p class="text-xs text-muted">錯誤率</p>
        <p class="font-medium tabular-nums">{{ formatPercent(totals?.errorRate ?? 0) }}</p>
      </div>
      <div class="rounded-md bg-elevated p-2">
        <p class="text-xs text-muted">p95</p>
        <p class="font-medium tabular-nums">
          {{ totals?.p95Ms != null ? `${totals.p95Ms} ms` : '—' }}
        </p>
      </div>
    </div>
    <div>
      <p class="mb-1 text-xs text-muted">錯誤類型</p>
      <p v-if="errors.length === 0" class="text-xs text-muted">選取時段內沒有錯誤</p>
      <button
        v-for="e in errors"
        :key="e.group.id"
        type="button"
        class="block w-full rounded-md px-2 py-1 text-left hover:bg-elevated"
        @click="store.selectError(e.group.id)"
      >
        <span class="flex justify-between gap-2">
          <span class="break-all">{{ e.group.message }}</span>
          <span class="tabular-nums">×{{ e.count.toLocaleString() }}</span>
        </span>
        <span class="text-xs text-muted">
          {{ ERROR_KIND_META[e.group.kind].label }}{{ e.downstream ? ' · 由下游造成' : '' }}
        </span>
      </button>
    </div>
  </div>
</template>
