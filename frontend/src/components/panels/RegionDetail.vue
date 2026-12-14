<script setup lang="ts">
import { computed } from 'vue'
import { useMonitorStore } from '@/stores/modules/useMonitorStore'
import { formatPercent } from '@/utils/format'

const props = defineProps<{ service: string }>()
const store = useMonitorStore()

const info = computed(() => store.topology.services.find((s) => s.name === props.service)!)
const nodes = computed(() => store.topology.nodes.filter((n) => n.service === props.service))
const sources = computed(() =>
  store.bubbles.filter((b) =>
    nodes.value.some(
      (n) => (b.location.type === 'node' ? b.location.nodeId : b.location.callerId) === n.id
    )
  )
)
const isSource = (id: string) => sources.value.some((b) => b.key === id)
</script>

<template>
  <div class="space-y-4 text-sm">
    <div>
      <p class="font-medium">{{ info.name }} 服務</p>
      <p class="text-muted">{{ info.description }}</p>
    </div>
    <div class="grid grid-cols-3 gap-2">
      <div class="rounded-md bg-elevated p-2">
        <p class="text-xs text-muted">節點數</p>
        <p class="font-medium">{{ nodes.length }}</p>
      </div>
      <div class="rounded-md bg-elevated p-2">
        <p class="text-xs text-muted">錯誤來源數</p>
        <p class="font-medium">{{ sources.length }}</p>
      </div>
      <div class="rounded-md bg-elevated p-2">
        <p class="text-xs text-muted">錯誤總數</p>
        <p class="font-medium tabular-nums">
          {{ sources.reduce((t, b) => t + b.systemCount, 0).toLocaleString() }}
        </p>
      </div>
    </div>
    <div>
      <button
        v-for="n in nodes"
        :key="n.id"
        type="button"
        class="flex w-full justify-between rounded-md px-2 py-1 text-left hover:bg-elevated"
        @click="store.selectNode(n.id)"
      >
        <span
          >{{ n.label
          }}<UBadge
            v-if="isSource(n.id)"
            class="ml-1"
            size="sm"
            color="error"
            variant="soft"
            label="錯誤來源"
        /></span>
        <span class="text-xs text-muted tabular-nums">
          {{ (store.nodeTotals.get(n.id)?.requests ?? 0).toLocaleString() }} 請求 ·
          {{ formatPercent(store.nodeTotals.get(n.id)?.errorRate ?? 0) }}
        </span>
      </button>
    </div>
  </div>
</template>
