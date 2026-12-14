<script setup lang="ts">
import { computed } from 'vue'
import { useMonitorStore } from '@/stores/modules/useMonitorStore'
import ErrorDetail from './ErrorDetail.vue'
import NodeDetail from './NodeDetail.vue'
import RegionDetail from './RegionDetail.vue'

const store = useMonitorStore()
const title = computed(
  () =>
    ({ error: '錯誤細節', node: '節點資訊', region: '服務資訊', none: '' })[store.selection.kind]
)
</script>

<template>
  <aside class="flex h-full w-[30%] min-w-[360px] flex-col border-l border-default bg-default">
    <header class="flex items-center justify-between border-b border-default px-4 py-3">
      <p class="font-medium">{{ title }}</p>
      <UButton
        icon="i-lucide-x"
        color="neutral"
        variant="ghost"
        aria-label="關閉"
        @click="store.clearSelection()"
      />
    </header>
    <div class="flex-1 overflow-y-auto p-4">
      <ErrorDetail
        v-if="store.selection.kind === 'error' && store.selectedGroup"
        :group="store.selectedGroup"
        :node-id="store.selection.nodeId"
      />
      <NodeDetail v-else-if="store.selection.kind === 'node'" :node-id="store.selection.nodeId" />
      <RegionDetail
        v-else-if="store.selection.kind === 'region'"
        :service="store.selection.service"
      />
    </div>
  </aside>
</template>
