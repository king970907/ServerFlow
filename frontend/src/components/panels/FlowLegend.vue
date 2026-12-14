<script setup lang="ts">
import { ref } from 'vue'
import { NODE_KIND_META, SEVERITY_META, type NodeKind } from '@/types'

const open = ref(false)
const LOOKS = [
  { label: '平常', class: 'legend-swatch--base' },
  { label: '錯誤來源', class: 'legend-swatch--origin' },
  { label: '受影響', class: 'legend-swatch--affected' },
  { label: '無流量（變淡）', class: 'legend-swatch--idle' }
]
const LINES = [
  { label: '平常的連線', class: 'legend-line--base' },
  { label: '錯誤經過', class: 'legend-line--path' },
  { label: '呼叫失敗（被呼叫端維持變淡）', class: 'legend-line--call' }
]
</script>

<template>
  <section
    class="w-64 rounded-xl border border-default bg-default/95 p-3 text-xs shadow-sm backdrop-blur"
  >
    <button
      type="button"
      class="flex w-full items-center justify-between font-medium"
      @click="open = !open"
    >
      圖例
      <UIcon :name="open ? 'i-lucide-chevron-down' : 'i-lucide-chevron-up'" />
    </button>
    <div v-if="open" class="mt-2 space-y-2">
      <div>
        <p class="text-muted">泡泡顏色＝錯誤率，數字＝次數</p>
        <p class="flex items-center gap-1">
          <UIcon :name="SEVERITY_META.error.icon" class="text-(--color-severity-error)" /> 錯誤率 ≥
          5%
        </p>
        <p class="flex items-center gap-1">
          <UIcon :name="SEVERITY_META.warning.icon" class="text-(--color-severity-warning)" />
          錯誤率 &lt; 5%
        </p>
        <p class="flex items-center gap-1">
          <UIcon :name="SEVERITY_META.business.icon" class="text-(--color-severity-business)" />
          只有業務錯誤
        </p>
      </div>
      <div class="grid grid-cols-2 gap-1">
        <span v-for="l in LOOKS" :key="l.label" class="flex items-center gap-1">
          <span class="legend-swatch" :class="l.class" />{{ l.label }}
        </span>
      </div>
      <div class="space-y-1">
        <span v-for="l in LINES" :key="l.label" class="flex items-center gap-1">
          <span class="legend-line" :class="l.class" />{{ l.label }}
        </span>
        <span class="flex items-center gap-1"
          ><span class="legend-swatch legend-swatch--selected" />選取中</span
        >
      </div>
      <div class="grid grid-cols-2 gap-1">
        <span
          v-for="(meta, kind) in NODE_KIND_META"
          :key="kind as NodeKind"
          class="flex items-center gap-1"
        >
          <UIcon :name="meta.icon" />{{ meta.label }}
        </span>
      </div>
    </div>
  </section>
</template>

<style scoped>
.legend-swatch {
  display: inline-block;
  width: 14px;
  height: 10px;
  border-radius: 3px;
}
.legend-swatch--base {
  border: 1px solid var(--color-flow-node-border);
  background: var(--color-flow-node);
}
.legend-swatch--origin {
  background: var(--color-flow-error);
}
.legend-swatch--affected {
  border: 2px solid var(--color-flow-error);
}
.legend-swatch--idle {
  background: var(--color-flow-idle);
  opacity: 0.6;
}
.legend-swatch--selected {
  outline: 1.5px solid #2c2c2a;
  outline-offset: 1px;
}
.legend-line {
  display: inline-block;
  width: 18px;
  border-top: 2px solid var(--color-flow-error);
}
.legend-line--base {
  border-top: 1.5px solid var(--color-flow-edge);
}
.legend-line--call {
  border-top-style: dashed;
}
</style>
