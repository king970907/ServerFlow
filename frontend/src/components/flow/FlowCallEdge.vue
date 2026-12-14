<script setup lang="ts">
import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps } from '@vue-flow/core'
import { computed } from 'vue'
import { useMonitorStore } from '@/stores/modules/useMonitorStore'
import ErrorBubble from './ErrorBubble.vue'

const props = defineProps<EdgeProps>()
const store = useMonitorStore()

const path = computed(() =>
  getBezierPath({
    sourceX: props.sourceX,
    sourceY: props.sourceY,
    sourcePosition: props.sourcePosition,
    targetX: props.targetX,
    targetY: props.targetY,
    targetPosition: props.targetPosition
  })
)
const state = computed(() => store.topologyView.edges.get(props.id) ?? { look: 'base', dim: false })
const bubble = computed(() => store.bubbles.find((b) => b.key === props.id))

const style = computed(() => {
  const red = state.value.look !== 'base'
  return {
    stroke: red ? 'var(--color-flow-error)' : 'var(--color-flow-edge)',
    strokeWidth: red ? 2.4 : 1.4,
    strokeDasharray: state.value.look === 'call' ? '6 4' : undefined,
    opacity: state.value.dim ? 0.18 : 1,
    transition: 'opacity 0.2s'
  }
})
</script>

<template>
  <BaseEdge :id="id" :path="path[0]" :style="style" :interaction-width="0" />
  <EdgeLabelRenderer v-if="bubble">
    <div
      class="nodrag nopan absolute"
      :style="{ transform: `translate(-50%, -50%) translate(${path[1]}px, ${path[2]}px)` }"
    >
      <ErrorBubble :bubble="bubble" :dim="store.topologyView.dimBubble(bubble.key)" />
    </div>
  </EdgeLabelRenderer>
</template>
