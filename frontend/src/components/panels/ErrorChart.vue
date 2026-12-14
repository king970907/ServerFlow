<script setup lang="ts">
import { BarChart, LineChart } from 'echarts/charts'
import { GridComponent, MarkLineComponent, TooltipComponent } from 'echarts/components'
import { use, type ComposeOption } from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import type { BarSeriesOption, LineSeriesOption } from 'echarts/charts'
import type {
  GridComponentOption,
  MarkLineComponentOption,
  TooltipComponentOption
} from 'echarts/components'
import { computed } from 'vue'
import VChart from 'vue-echarts'
import { useMonitorStore } from '@/stores/modules/useMonitorStore'
import { summarizeGaps } from '@/utils/aggregate'
import { formatClock, formatDay, formatPercent, formatWindow } from '@/utils/format'
import { windowMinutes } from '@/utils/timeRange'

use([BarChart, LineChart, GridComponent, TooltipComponent, MarkLineComponent, CanvasRenderer])
type Option = ComposeOption<
  | BarSeriesOption
  | LineSeriesOption
  | GridComponentOption
  | TooltipComponentOption
  | MarkLineComponentOption
>

const store = useMonitorStore()

const ERROR = '#e24b4a'
const SYSTEM = '#85b7eb'
const BUSINESS = '#b4b2a9'

const selectedIndex = computed(() =>
  store.selectedBar
    ? store.chartBars.findIndex((b) => b.window.from === store.selectedBar!.from)
    : -1
)
const tracked = computed(() => store.selectedGroup)
const trackedSeries = computed(() => (tracked.value ? store.groupSeries(tracked.value.id) : []))

/** 長條的名稱：時:分；最右邊標示「現在」 */
const labels = computed(() =>
  store.chartBars.map((bar, i) =>
    i === store.chartBars.length - 1 ? '現在' : formatClock(bar.window.from)
  )
)

/** 跨日的位置畫日期分隔線 */
const dayLines = computed(() =>
  store.chartBars
    .map((bar, i) => ({ bar, i }))
    .filter(
      ({ bar, i }) =>
        i > 0 && formatDay(bar.window.from) !== formatDay(store.chartBars[i - 1].window.from)
    )
    .map(({ bar, i }) => ({ xAxis: i, label: { formatter: formatDay(bar.window.from) } }))
)

const dimmed = (i: number) => selectedIndex.value !== -1 && selectedIndex.value !== i

const option = computed<Option>(() => ({
  animation: false,
  grid: { left: 40, right: 8, top: 16, bottom: 22 },
  xAxis: {
    type: 'category',
    data: labels.value,
    axisTick: { show: false },
    axisLabel: { fontSize: 10, interval: store.timeRange === 'lastHour' ? 2 : 5 }
  },
  yAxis: { type: 'value', splitNumber: 3, axisLabel: { fontSize: 10 } },
  tooltip: {
    trigger: 'axis',
    // 放在目前柱子的下方，不遮住圖表，滑鼠可以繼續左右移動查看其他柱子。
    confine: false,
    enterable: false,
    extraCssText:
      'max-width:min(300px,calc(100vw - 24px));white-space:normal;' +
      'overflow-wrap:anywhere;line-height:1.5;',
    position: (point, _params, _dom, _rect, size) => {
      const gap = 8
      const centered = point[0] - size.contentSize[0] / 2
      const maxLeft = Math.max(gap, size.viewSize[0] - size.contentSize[0] - gap)
      return [Math.min(Math.max(centered, gap), maxLeft), size.viewSize[1] + 28]
    },
    axisPointer: { type: 'shadow' },
    formatter: (params: unknown) => {
      const index = (params as Array<{ dataIndex: number }>)[0]?.dataIndex ?? 0
      return tooltipHtml(index)
    }
  },
  series: [
    {
      name: '系統錯誤',
      type: 'bar',
      stack: 'errors',
      data: store.chartBars.map((bar, i) => ({
        value: bar.systemErrors,
        itemStyle: {
          color: bar.isAnomaly ? ERROR : SYSTEM,
          opacity: dimmed(i) ? 0.3 : 1
        }
      })),
      markLine: dayLines.value.length
        ? {
            symbol: 'none',
            silent: true,
            lineStyle: { type: 'dashed', color: '#b4b2a9' },
            label: { position: 'end', fontSize: 10 },
            data: dayLines.value
          }
        : undefined
    },
    {
      name: '業務錯誤',
      type: 'bar',
      stack: 'errors',
      data: store.chartBars.map((bar, i) => ({
        value: bar.businessErrors,
        itemStyle: { color: BUSINESS, opacity: dimmed(i) ? 0.3 : 1 },
        label: { show: bar.isAnomaly, position: 'top', formatter: '▲', color: ERROR, fontSize: 9 }
      }))
    },
    {
      // 沒有資料的時段：整根以斜線顯示，不畫成 0（BDD Feature 5）
      name: '沒有資料',
      type: 'bar',
      barGap: '-100%',
      silent: true,
      z: 0,
      data: store.chartBars.map((bar) => ({
        value: bar.hasGap ? yMax.value : null,
        itemStyle: {
          color: 'rgba(180, 178, 169, 0.18)',
          decal: {
            symbol: 'rect',
            dashArrayX: [1, 0],
            dashArrayY: [2, 4],
            rotation: -Math.PI / 4,
            color: 'rgba(95, 94, 90, 0.35)'
          }
        }
      }))
    },
    ...(tracked.value
      ? [
          {
            name: '目前追蹤',
            type: 'line' as const,
            data: trackedSeries.value,
            symbolSize: 4,
            lineStyle: { color: ERROR, width: 2 },
            itemStyle: { color: ERROR }
          }
        ]
      : [])
  ]
}))

function tooltipHtml(index: number): string {
  const bar = store.chartBars[index]
  if (!bar) return ''
  const minutes = windowMinutes(bar.window)
  const head = `${formatWindow(bar.window)}${minutes !== 60 && store.timeRange === 'last24Hours' ? `（${minutes} 分鐘）` : ''}`
  const gaps = summarizeGaps(bar.window, store.dataset.gaps, store.services)
    .map(
      (g) =>
        `<div style="color:#a32d2d">${g.allServices ? '全部服務 ' : g.services.length ? `${g.services.join('、')} ` : ''}${formatWindow(g)} 沒有收到資料${g.collectorOffline ? `（${g.services.length ? '收集程式也斷線' : '收集程式斷線'}）` : ''}</div>`
    )
    .join('')
  const top = store
    .bubblesIn(bar.window)
    .filter((b) => b.systemCount > 0)
    .slice(0, 3)
    .map((b) => `<div>· ${bubbleName(b.key)} ×${b.systemCount}</div>`)
    .join('')
  return `<div style="font-size:12px"><b>${head}</b><div>系統錯誤 ${bar.systemErrors} · 業務錯誤 ${bar.businessErrors}</div><div>影響的請求比例 ${formatPercent(bar.impactRatio)}</div>${gaps}${top ? `<div style="margin-top:4px;color:#5f5e5a">影響最多的錯誤來源</div>${top}` : ''}</div>`
}

const bubbleName = (key: string) =>
  key
    .split('>')
    .map((id) => store.nodeById.get(id)?.label ?? id)
    .join(' → ')

function onHover(e: { dataIndex?: number }) {
  const bar = store.chartBars[e.dataIndex ?? -1]
  if (!bar) return
  store.pulseBubbles(
    store
      .bubblesIn(bar.window)
      .filter((b) => b.systemCount > 0)
      .slice(0, 3)
      .map((b) => b.key)
  )
}

/** 折線第一次出現的時段裡，第一個時間桶的時間（BDD Feature 6） */
const firstSeen = computed(() => {
  if (!tracked.value) return null
  const index = trackedSeries.value.findIndex((v) => v > 0)
  if (index === -1) return null
  const first = store.groupBuckets(tracked.value.id, store.chartBars[index].window).first
  return first ? formatClock(first) : null
})

/** 長條的最大高度，給「沒有資料」的背景用 */
const yMax = computed(() =>
  Math.max(1, ...store.chartBars.map((b) => b.systemErrors + b.businessErrors))
)
</script>

<template>
  <div>
    <p v-if="tracked" class="mb-1 text-xs text-(--color-flow-error-strong)">
      目前追蹤：{{
        bubbleName(
          tracked.location.type === 'node'
            ? tracked.location.nodeId
            : `${tracked.location.callerId}>${tracked.location.calleeId}`
        )
      }}
      · {{ tracked.message }}
      <template v-if="firstSeen"> · 首次出現 {{ firstSeen }}</template>
    </p>
    <VChart
      class="chart"
      :option="option"
      autoresize
      @click="(e: { dataIndex: number }) => store.clickBar(e.dataIndex)"
      @mouseover="onHover"
      @globalout="store.pulseBubbles([])"
    />
    <div class="flex gap-3 text-[11px] text-muted">
      <span><span class="inline-block size-2 rounded-sm bg-[#85b7eb]" /> 系統錯誤</span>
      <span><span class="inline-block size-2 rounded-sm bg-[#e24b4a]" /> 影響的請求比例 ≥ 5%</span>
      <span><span class="inline-block size-2 rounded-sm bg-[#b4b2a9]" /> 業務錯誤</span>
    </div>
  </div>
</template>

<style scoped>
.chart {
  display: block;
  width: 100%;
  height: 144px;
}
</style>
