<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'
import ServiceFlow from '@/components/flow/ServiceFlow.vue'
import DetailSidebar from '@/components/panels/DetailSidebar.vue'
import FlowLegend from '@/components/panels/FlowLegend.vue'
import NotificationBell from '@/components/panels/NotificationBell.vue'
import OverviewPanel from '@/components/panels/OverviewPanel.vue'
import ViewControls from '@/components/panels/ViewControls.vue'
import { useMonitorStore } from '@/stores/modules/useMonitorStore'

const store = useMonitorStore()
let stop: (() => void) | undefined

// 先載入資料，再開始接收收集結果（假資料：每 5 分鐘；API：SSE）
onMounted(async () => {
  await store.init()
  if (store.ready) stop = store.startCollecting()
})
onBeforeUnmount(() => stop?.())
</script>

<template>
  <UApp>
    <main v-if="!store.ready" class="flex h-screen w-screen items-center justify-center bg-default">
      <p v-if="store.loadError" class="text-error">
        無法載入資料（{{ store.dataSource === 'api' ? '請確認後端已啟動' : store.loadError }}）
      </p>
      <p v-else class="text-muted">載入中…</p>
    </main>
    <main v-else class="flex h-screen w-screen bg-default">
      <div class="relative min-w-0 flex-1">
        <ServiceFlow />
        <OverviewPanel class="absolute top-3 left-3 z-10" />
        <NotificationBell class="absolute top-3 right-3 z-10" />
        <FlowLegend class="absolute bottom-3 left-3 z-10" />
        <ViewControls class="absolute right-3 bottom-3 z-10" />
        <p
          v-if="!store.bubbles.some((b) => b.systemCount > 0)"
          class="pointer-events-none absolute top-1/2 left-1/2 z-10 -translate-1/2 rounded-full bg-default/90 px-4 py-1 text-sm text-muted"
        >
          這個時段沒有系統錯誤
        </p>
      </div>
      <Transition name="sidebar">
        <DetailSidebar v-if="store.selection.kind !== 'none'" />
      </Transition>
    </main>
  </UApp>
</template>

<style scoped>
.sidebar-enter-active,
.sidebar-leave-active {
  transition: transform 0.25s ease;
}
.sidebar-enter-from,
.sidebar-leave-to {
  transform: translateX(100%);
}
</style>
