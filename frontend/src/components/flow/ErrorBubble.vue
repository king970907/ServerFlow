<script setup lang="ts">
import { computed } from 'vue'
import { useMonitorStore } from '@/stores/modules/useMonitorStore'
import { ERROR_CATEGORY_LABEL, SEVERITY_META } from '@/types'
import type { Bubble } from '@/utils/bubbles'
import { formatCount } from '@/utils/bubbles'

const props = defineProps<{ bubble: Bubble; dim: boolean }>()
const store = useMonitorStore()

const increment = computed(() => store.increments.get(props.bubble.key) ?? 0)

const open = computed({
  get: () => store.openBubbleKey === props.bubble.key,
  set: (value) => store.openBubble(value ? props.bubble.key : null)
})

const title = computed(() => {
  const loc = props.bubble.location
  if (loc.type === 'call')
    return `${store.nodeById.get(loc.callerId)?.label} → ${store.nodeById.get(loc.calleeId)?.label}（呼叫失敗）`
  const node = store.nodeById.get(loc.nodeId)
  return `${node?.service} / ${node?.label}`
})

const percent = (rate: number) => `${(rate * 100).toFixed(rate > 0 && rate < 0.01 ? 2 : 1)}%`
const summary = computed(() => {
  const b = props.bubble
  if (b.systemCount === 0) return `業務錯誤 ${b.businessCount.toLocaleString()}（不計入錯誤率）`
  const base = `錯誤率 ${percent(b.errorRate)}（${b.systemCount.toLocaleString()} / ${b.requests.toLocaleString()} 次請求${b.location.type === 'call' ? '，以呼叫端計算' : ''}）`
  return b.businessCount > 0
    ? `${base} · 系統錯誤 ${b.systemCount} · 業務錯誤 ${b.businessCount}`
    : base
})

const entryLabel = (path: { nodeId: string }[]) => store.nodeById.get(path.at(-1)!.nodeId)?.label

/** 同一個位置有多個錯誤類型往不同入口傳時，每一列標示它傳到的入口（BDD Feature 3） */
const showEntry = computed(
  () => new Set(props.bubble.groups.map((g) => g.group.message)).size < props.bubble.groups.length
)
</script>

<template>
  <UPopover
    v-model:open="open"
    :content="{
      side: 'right',
      align: 'start',
      updatePositionStrategy: 'always',
      collisionPadding: { left: 400, top: 12, right: 12, bottom: 12 }
    }"
  >
    <button
      type="button"
      class="error-bubble nodrag nopan"
      :class="[
        `error-bubble--${bubble.severity}`,
        {
          'error-bubble--dim': dim,
          'error-bubble--pulse': store.pulseKeys.has(bubble.key),
          'error-bubble--glow': store.glowKeys.has(bubble.key)
        }
      ]"
      :aria-label="`${title}：${bubble.count} 次`"
      @click.stop
    >
      <UIcon :name="SEVERITY_META[bubble.severity].icon" class="size-3" />
      <span :key="bubble.count" class="error-bubble__count">{{ formatCount(bubble.count) }}</span>
      <!-- 這次收集增加的數量，3 秒後淡出（BDD Feature 9） -->
      <span
        v-if="increment"
        :key="store.latestCollection?.collectedAt"
        class="error-bubble__increment"
      >
        +{{ increment }}
      </span>
    </button>

    <template #content>
      <div class="w-80 text-sm">
        <!-- 上半部：錯誤來源 -->
        <div class="border-b border-default bg-elevated/60 px-4 pt-3 pb-2">
          <p class="text-[11px] text-muted">錯誤來源</p>
          <p class="font-semibold">{{ title }}</p>
          <p class="text-xs text-muted">{{ summary }}</p>
        </div>
        <!-- 下半部：錯誤類型 -->
        <div class="space-y-1.5 p-2">
          <p class="px-2 text-[11px] text-muted">錯誤類型（{{ bubble.groups.length }}）</p>
          <button
            v-for="item in bubble.groups"
            :key="item.group.id"
            type="button"
            class="w-full rounded-md border border-default px-3 py-2 text-left hover:border-(--color-flow-node-border) hover:bg-(--color-flow-node)"
            @click="store.selectError(item.group.id)"
          >
            <span class="flex items-start justify-between gap-2">
              <span class="break-all">
                {{ item.group.message }}
                <UBadge
                  v-if="item.group.kind === 'business'"
                  size="sm"
                  color="neutral"
                  variant="soft"
                  label="業務錯誤"
                />
                <UBadge
                  v-else-if="item.group.category === 'uncategorized'"
                  size="sm"
                  color="neutral"
                  variant="soft"
                  label="未分類"
                />
              </span>
              <span class="shrink-0 tabular-nums">×{{ item.count.toLocaleString() }}</span>
            </span>
            <span class="block text-xs text-muted">
              {{ item.group.statusCode ?? '—' }} · {{ ERROR_CATEGORY_LABEL[item.group.category] }}
              <template v-if="showEntry">
                · → {{ entryLabel(item.group.propagationPath) }}</template
              >
            </span>
          </button>
        </div>
      </div>
    </template>
  </UPopover>
</template>

<style scoped>
.error-bubble {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  min-width: 26px;
  height: 22px;
  padding: 0 6px;
  border: 2px solid #fff;
  border-radius: 999px;
  color: #fff;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  pointer-events: all;
  transition: opacity 0.2s;
}
.error-bubble--error {
  background: var(--color-severity-error);
}
.error-bubble--warning {
  background: var(--color-severity-warning);
}
.error-bubble--business {
  background: var(--color-severity-business);
}
.error-bubble--dim {
  opacity: 0.22;
}
.error-bubble {
  position: relative;
}
.error-bubble__increment {
  position: absolute;
  top: -18px;
  left: 50%;
  transform: translateX(-50%);
  color: var(--color-flow-error-strong);
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
  animation: increment-fade 3s forwards;
}
@keyframes increment-fade {
  0% {
    opacity: 0;
    transform: translate(-50%, 4px);
  }
  10%,
  70% {
    opacity: 1;
    transform: translate(-50%, 0);
  }
  100% {
    opacity: 0;
  }
}
.error-bubble__count {
  display: inline-block;
  animation: count-pop 0.4s ease-out;
}
@keyframes count-pop {
  0% {
    transform: scale(1.5);
  }
}
.error-bubble--glow {
  box-shadow:
    0 0 0 6px rgb(226 75 74 / 35%),
    0 0 16px 4px rgb(226 75 74 / 50%);
}
.error-bubble--pulse {
  animation: bubble-pulse 0.8s ease-in-out infinite;
}
@keyframes bubble-pulse {
  50% {
    transform: scale(1.35);
    box-shadow: 0 0 0 6px rgb(226 75 74 / 25%);
  }
}
</style>
