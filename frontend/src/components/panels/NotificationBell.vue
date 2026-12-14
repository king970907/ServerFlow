<script setup lang="ts">
import { ref } from 'vue'
import { useMonitorStore } from '@/stores/modules/useMonitorStore'
import type { AppNotification } from '@/types'
import { formatClock, formatWindow } from '@/utils/format'

const store = useMonitorStore()
const toast = useToast()
const listOpen = ref(false)

const COLOR: Record<AppNotification['severity'], string> = {
  error: 'border-l-(--color-severity-error)',
  warning: 'border-l-(--color-severity-warning)',
  none: 'border-l-(--color-flow-idle-border)'
}

const text = (n: AppNotification) =>
  n.errorCount > 0
    ? `${formatClock(n.collectedAt)} 收集完成 · ${n.errorCount} 筆錯誤 · ${n.sourceCount} 個錯誤來源`
    : `${formatClock(n.collectedAt)} 收集完成 · 沒有系統錯誤`

function open(n: AppNotification) {
  listOpen.value = false
  if (store.openNotification(n.id))
    toast.add({ title: '已清除篩選，以顯示這次收集的錯誤', color: 'neutral' })
}
</script>

<template>
  <UPopover v-model:open="listOpen" :content="{ side: 'bottom', align: 'end' }">
    <UChip :text="store.unreadCount" :show="store.unreadCount > 0" color="error" size="xl">
      <UButton icon="i-lucide-bell" color="neutral" variant="outline" aria-label="收集通知" />
    </UChip>
    <template #content>
      <div class="w-96 p-2">
        <div class="flex items-center justify-between px-2 pb-2">
          <p class="font-medium">收集通知</p>
          <UButton size="xs" variant="link" label="全部標為已讀" @click="store.markAllRead()" />
        </div>
        <p v-if="store.notifications.length === 0" class="px-2 py-4 text-center text-sm text-muted">
          還沒有收集通知（每 5 分鐘收集一次）
        </p>
        <div class="max-h-96 space-y-1 overflow-y-auto">
          <button
            v-for="n in store.notifications"
            :key="n.id"
            type="button"
            class="block w-full rounded-md border-l-4 px-3 py-2 text-left text-sm hover:bg-elevated"
            :class="[COLOR[n.severity], { 'bg-elevated/60': !n.read }]"
            @click="open(n)"
          >
            <span class="flex items-center gap-1" :class="{ 'font-medium': !n.read }">
              {{ text(n) }}
              <UBadge v-if="n.isBackfill" size="sm" color="neutral" variant="soft" label="補收" />
            </span>
            <span class="block text-xs text-muted">
              涵蓋 {{ formatWindow(n) }}
              <template v-if="n.gapServices.length">
                · 資料不完整（{{ n.gapServices.join('、') }}）</template
              >
            </span>
          </button>
        </div>
      </div>
    </template>
  </UPopover>
</template>
