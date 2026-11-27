<script lang="ts">
  import { m } from '#lib/i18n.ts';
  import { focalFromPoint, focalNudge } from './image-plan.ts';

  /** Click or drag on the picture to say what must stay in the frame when it is cut to a different shape. Arrow keys nudge. */
  let { src, x = $bindable(0.5), y = $bindable(0.5), onchange }: { src: string; x?: number; y?: number; onchange?: () => void } = $props();
  let drag = false;

  function setFrom(e: PointerEvent): void {
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const f = focalFromPoint(e.clientX - box.left, e.clientY - box.top, box);
    x = f.x;
    y = f.y;
    onchange?.();
  }
  function key(e: KeyboardEvent): void {
    const d: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const v = d[e.key];
    if (!v) return;
    e.preventDefault();
    const f = focalNudge({ x, y }, v[0], v[1], e.shiftKey ? 0.1 : 0.02);
    x = f.x;
    y = f.y;
    onchange?.();
  }
</script>

<div class="relative inline-block max-w-full overflow-hidden rounded-card border border-line" data-testid="focal-picker">
  <img {src} alt="" class="block max-h-72 max-w-full select-none" draggable="false" />
  <button
    type="button"
    class="absolute inset-0 cursor-crosshair touch-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
    aria-label={m.au_focal_label({ x: Math.round(x * 100), y: Math.round(y * 100) })}
    onpointerdown={(e) => {
      drag = true;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      setFrom(e);
    }}
    onpointermove={(e) => drag && setFrom(e)}
    onpointerup={() => (drag = false)}
    onpointercancel={() => (drag = false)}
    onkeydown={key}
  >
    <span class="pointer-events-none absolute size-6 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-accent/40 shadow-[0_0_0_2px_rgba(0,0,0,0.55)]" style:left="{x * 100}%" style:top="{y * 100}%" data-testid="focal-dot"></span>
  </button>
</div>
