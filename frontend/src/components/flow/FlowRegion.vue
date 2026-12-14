<script setup lang="ts">
import { computed } from 'vue'
import { useMonitorStore } from '@/stores/modules/useMonitorStore'

const props = defineProps<{ data: { service: string; width: number; height: number } }>()
const store = useMonitorStore()

const dim = computed(() => store.topologyView.regions.get(props.data.service)?.dim ?? false)
const active = computed(
  () => store.selection.kind === 'region' && store.selection.service === props.data.service
)
</script>

<template>
  <div
    class="flow-region"
    :class="{ 'flow-region--dim': dim }"
    :style="{ width: `${data.width}px`, height: `${data.height}px` }"
  >
    <!-- 只有標題可以選取區域；區域其他地方等於畫布空白處（BDD Feature 4） -->
    <button
      type="button"
      class="flow-region__title nodrag"
      :class="{ 'flow-region__title--active': active }"
      @click.stop="store.selectRegion(data.service)"
    >
      {{ data.service }}
    </button>
  </div>
</template>

<style scoped>
.flow-region {
  border: 1px dashed #b4b2a9;
  border-radius: 12px;
  pointer-events: none;
  transition: opacity 0.2s;
}
.flow-region--dim {
  opacity: 0.3;
}
.flow-region__title {
  margin: 6px;
  padding: 1px 8px;
  border-radius: 6px;
  background: #f1efe8;
  color: #5f5e5a;
  font-size: 12px;
  cursor: pointer;
  pointer-events: all;
}
.flow-region__title--active {
  background: var(--color-flow-node);
  color: var(--color-flow-node-text);
}
</style>
