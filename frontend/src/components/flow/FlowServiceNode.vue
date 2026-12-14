<script setup lang="ts">
import { Handle, Position } from '@vue-flow/core'
import { computed } from 'vue'
import { useMonitorStore } from '@/stores/modules/useMonitorStore'
import { NODE_KIND_META, type ServiceNode } from '@/types'
import ErrorBubble from './ErrorBubble.vue'

const props = defineProps<{ data: { node: ServiceNode } }>()
const store = useMonitorStore()

const state = computed(() => store.topologyView.nodes.get(props.data.node.id)!)
const bubble = computed(() => store.bubbles.find((b) => b.key === props.data.node.id))
</script>

<template>
  <div
    class="flow-node"
    :class="[
      `flow-node--${state.look}`,
      { 'flow-node--dim': state.dim, 'flow-node--selected': state.selected }
    ]"
  >
    <Handle type="target" :position="Position.Top" class="flow-node__handle" />
    <span v-if="state.look === 'origin'" class="flow-node__origin">來源</span>
    <UIcon :name="NODE_KIND_META[data.node.kind].icon" class="flow-node__icon size-4 shrink-0" />
    <span class="truncate">{{ data.node.label }}</span>
    <span v-if="state.look === 'idle' && !state.dim" class="text-xs">· 無流量</span>
    <span v-if="bubble" class="flow-node__bubble">
      <ErrorBubble :bubble="bubble" :dim="store.topologyView.dimBubble(bubble.key)" />
    </span>
    <Handle type="source" :position="Position.Bottom" class="flow-node__handle" />
  </div>
</template>

<style scoped>
.flow-node {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  width: 168px;
  height: 40px;
  padding: 0 12px;
  border: 1px solid var(--color-flow-node-border);
  border-radius: 8px;
  background: var(--color-flow-node);
  color: var(--color-flow-node-text);
  font-size: 13px;
  cursor: pointer;
  transition: opacity 0.2s;
}
.flow-node--idle {
  border-color: var(--color-flow-idle-border);
  background: var(--color-flow-idle);
  color: #5f5e5a;
  opacity: 0.6;
}
.flow-node--origin {
  border-color: var(--color-flow-error);
  background: var(--color-flow-error);
  color: #fff;
}
.flow-node--affected {
  border: 2px solid var(--color-flow-error);
  background: #fff;
  color: #2c2c2a;
}
.flow-node--dim {
  opacity: 0.22;
}
.flow-node--selected {
  outline: 2px solid #2c2c2a;
  outline-offset: 4px;
}
.flow-node__icon {
  color: #5f5e5a;
}
.flow-node--origin .flow-node__icon {
  color: #fff;
}
.flow-node__origin {
  position: absolute;
  top: -20px;
  left: 0;
  padding: 0 6px;
  border-radius: 4px;
  background: var(--color-flow-error-strong);
  color: #fff;
  font-size: 11px;
}
.flow-node__bubble {
  position: absolute;
  top: -12px;
  right: -14px;
  z-index: 1;
}
.flow-node__handle {
  opacity: 0;
  pointer-events: none;
}
</style>
