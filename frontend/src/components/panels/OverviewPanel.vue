<script setup lang="ts">
import { ref } from 'vue'
import { useMonitorStore } from '@/stores/modules/useMonitorStore'
import { formatClock, formatDay, formatPercent, formatWindow } from '@/utils/format'
import { TIME_RANGE_LABEL, type TimeRangeKey } from '@/utils/timeRange'
import ErrorChart from './ErrorChart.vue'

const store = useMonitorStore()
const collapsed = ref(false)

const rangeItems = (Object.keys(TIME_RANGE_LABEL) as TimeRangeKey[]).map((value) => ({
  value,
  label: TIME_RANGE_LABEL[value]
}))
</script>

<template>
  <section
    class="w-[calc(100vw-1.5rem)] max-w-[400px] rounded-xl border border-default bg-default/95 shadow-sm backdrop-blur"
  >
    <header class="flex items-center gap-2 px-3 py-2">
      <p class="font-medium">概況：{{ TIME_RANGE_LABEL[store.timeRange] }}</p>
      <USelect
        :model-value="store.timeRange"
        :items="rangeItems"
        size="xs"
        class="ml-auto w-32"
        @update:model-value="(v: unknown) => store.setTimeRange(v as TimeRangeKey)"
      />
      <UButton
        :icon="collapsed ? 'i-lucide-chevron-down' : 'i-lucide-chevron-up'"
        size="xs"
        color="neutral"
        variant="ghost"
        :aria-label="collapsed ? '展開' : '收合'"
        @click="collapsed = !collapsed"
      />
    </header>

    <div
      v-if="store.demoStatus"
      class="mx-3 mb-2 flex items-center gap-2 rounded-md bg-elevated px-2 py-1.5 text-xs"
    >
      <UIcon name="i-lucide-presentation" class="size-4 text-muted" />
      <span>
        展示模式 · {{ formatDay(store.demoStatus.now) }} {{ formatClock(store.demoStatus.now) }}
      </span>
      <UButton
        class="ml-auto"
        icon="i-lucide-step-forward"
        label="下一個 5 分鐘"
        size="xs"
        color="neutral"
        variant="soft"
        :loading="store.demoAdvancing"
        :disabled="store.demoAdvancing"
        @click="store.advanceDemo()"
      />
    </div>

    <div class="flex items-center gap-2 px-3 pb-2 text-xs">
      <span class="text-muted">選取時段</span>
      <!-- 有選取長條時用強調色標示，旁邊有明顯的取消按鈕（BDD Feature 5） -->
      <span
        v-if="store.selectedBar"
        class="inline-flex items-center gap-1 rounded-full border border-(--color-flow-node-border) bg-(--color-flow-node) py-0.5 pr-1 pl-2.5 text-(--color-flow-node-text)"
      >
        {{ formatWindow(store.window) }}
        <button
          type="button"
          class="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 hover:bg-white"
          aria-label="取消選取，顯示整個時間範圍"
          @click="store.selectBar(null)"
        >
          <UIcon name="i-lucide-x" class="size-3" />取消選取
        </button>
      </span>
      <span v-else class="text-muted">{{ formatWindow(store.window) }}（整個時間範圍）</span>
    </div>

    <div v-if="!collapsed" class="space-y-3 px-3 pb-3">
      <div class="grid grid-cols-4 gap-2">
        <div class="rounded-md bg-elevated px-2 py-1.5">
          <p class="text-[11px] whitespace-nowrap text-muted">系統錯誤</p>
          <p class="font-medium tabular-nums">{{ store.cards.systemErrors.toLocaleString() }}</p>
        </div>
        <div class="rounded-md bg-elevated px-2 py-1.5">
          <p class="text-[11px] whitespace-nowrap text-muted">錯誤來源</p>
          <p class="font-medium tabular-nums">{{ store.cards.sources }}</p>
        </div>
        <div class="rounded-md bg-elevated px-2 py-1.5">
          <p class="text-[11px] whitespace-nowrap text-muted">影響的請求比例</p>
          <p class="font-medium tabular-nums">{{ formatPercent(store.cards.impactRatio) }}</p>
        </div>
        <div class="rounded-md bg-elevated px-2 py-1.5">
          <p class="text-[11px] whitespace-nowrap text-muted">業務錯誤</p>
          <p class="font-medium tabular-nums">{{ store.cards.businessErrors.toLocaleString() }}</p>
        </div>
      </div>

      <ErrorChart />
    </div>
  </section>
</template>
