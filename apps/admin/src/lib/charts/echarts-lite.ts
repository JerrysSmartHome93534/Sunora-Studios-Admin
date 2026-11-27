// The only module that imports ECharts. Chart.svelte loads it with a dynamic import, so ECharts (about 400 kB) is a
// separate chunk fetched when the first chart mounts, never part of the first-load bundle. Only the pieces the
// presets use are registered (tree-shaken): line, bar, pie, heatmap; grid, tooltip, legend, dataset, visualMap; canvas.
import * as echarts from 'echarts/core';
import { BarChart, HeatmapChart, LineChart, PieChart } from 'echarts/charts';
import { DatasetComponent, GridComponent, LegendComponent, TooltipComponent, VisualMapComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';

echarts.use([LineChart, BarChart, PieChart, HeatmapChart, GridComponent, TooltipComponent, LegendComponent, DatasetComponent, VisualMapComponent, CanvasRenderer]);

export { echarts };
export type EChartsInstance = ReturnType<typeof echarts.init>;
