<script setup lang="ts">
import { computed, ref } from 'vue'
import { useMonitorStore } from '@/stores/modules/useMonitorStore'
import { ERROR_CATEGORY_LABEL, SEVERITY_META, type ErrorCategory, type Severity } from '@/types'

const store = useMonitorStore()

// ── 搜尋（節點與服務） ──
type SearchItem = {
  label: string
  name: string
  value: string
  kind: 'node' | 'service'
  icon: string
}
const searchItems = computed<SearchItem[]>(() => [
  ...store.topology.nodes.map((n) => ({
    label: `${n.label}（${n.service}）`,
    name: n.label,
    value: n.id,
    kind: 'node' as const,
    icon: 'i-lucide-box'
  })),
  ...store.services.map((s) => ({
    label: `${s} 服務`,
    name: s,
    value: s,
    kind: 'service' as const,
    icon: 'i-lucide-layers'
  }))
])
const searchOpen = ref(false)

function onSearch(item: SearchItem | undefined) {
  if (!item) return
  searchOpen.value = false
  store.clearSelection()
  if (item.kind === 'node') {
    store.flashNode(item.value)
    store.panTo([item.value])
  } else {
    store.panTo(store.topology.nodes.filter((n) => n.service === item.value).map((n) => n.id))
  }
}

// ── 篩選 ──
const CATEGORIES = Object.keys(ERROR_CATEGORY_LABEL) as ErrorCategory[]
const SEVERITIES = Object.keys(SEVERITY_META) as Severity[]

function toggleCategory(category: ErrorCategory, on: boolean) {
  const next = new Set(store.categories ?? CATEGORIES)
  if (on) next.add(category)
  else next.delete(category)
  store.categories = next.size === CATEGORIES.length ? null : next
}

function toggleSeverity(severity: Severity, on: boolean) {
  const next = new Set(store.severities ?? SEVERITIES)
  if (on) next.add(severity)
  else next.delete(severity)
  store.severities = next.size === SEVERITIES.length ? null : next
}

// ── 匯出 ──
function exportCsv() {
  const { name, content } = store.exportCsv()
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
}
</script>

<template>
  <div class="flex flex-col items-end gap-2">
    <UButton
      icon="i-lucide-scan"
      color="neutral"
      variant="outline"
      label="置中"
      @click="store.requestCenter()"
    />

    <UPopover v-model:open="searchOpen" :content="{ side: 'left' }">
      <UButton icon="i-lucide-search" color="neutral" variant="outline" label="搜尋" />
      <template #content>
        <div class="w-64 p-2">
          <USelectMenu
            :items="searchItems"
            placeholder="輸入節點或服務名稱"
            :filter-fields="['name']"
            :search-input="{ placeholder: '例如 pay' }"
            class="w-full"
            default-open
            @update:model-value="(item: SearchItem) => onSearch(item)"
          >
            <template #empty>找不到符合的節點</template>
          </USelectMenu>
        </div>
      </template>
    </UPopover>

    <UPopover :content="{ side: 'left' }">
      <UChip :show="store.isFiltered" color="primary" size="sm">
        <UButton icon="i-lucide-filter" color="neutral" variant="outline" label="篩選" />
      </UChip>
      <template #content>
        <div class="w-56 space-y-3 p-3 text-sm">
          <div>
            <p class="mb-1 text-xs text-muted">錯誤分類</p>
            <UCheckbox
              v-for="c in CATEGORIES"
              :key="c"
              :label="ERROR_CATEGORY_LABEL[c]"
              :model-value="!store.categories || store.categories.has(c)"
              @update:model-value="(v) => toggleCategory(c, v === true)"
            />
          </div>
          <div>
            <p class="mb-1 text-xs text-muted">嚴重度</p>
            <UCheckbox
              v-for="s in SEVERITIES"
              :key="s"
              :label="SEVERITY_META[s].label"
              :model-value="!store.severities || store.severities.has(s)"
              @update:model-value="(v) => toggleSeverity(s, v === true)"
            />
          </div>
          <USwitch v-model="store.showBusiness" label="顯示業務錯誤" />
          <UButton size="xs" variant="link" label="清除篩選" @click="store.resetFilter()" />
        </div>
      </template>
    </UPopover>

    <UDropdownMenu
      :items="[{ label: 'CSV', icon: 'i-lucide-file-spreadsheet', onSelect: exportCsv }]"
      :content="{ side: 'left' }"
    >
      <UButton icon="i-lucide-download" color="neutral" variant="outline" label="匯出" />
    </UDropdownMenu>
  </div>
</template>
