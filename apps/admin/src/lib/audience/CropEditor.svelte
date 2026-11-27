<script lang="ts">
  import { untrack } from 'svelte';
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import RotateCw from '@lucide/svelte/icons/rotate-cw';
  import Button from '#lib/components/ui/Button.svelte';
  import { m } from '#lib/i18n.ts';
  import { drawEdited } from './image-pipeline.ts';
  import {
    applyPreset, CROP_PRESETS, fullRect, moveRect, outputSize, PRESET_RATIO, resizeRect, rotateCcw, rotateCw, rotatedSize, type CropPreset, type Edit, type Handle, type Rect,
  } from './image-plan.ts';

  /** Rotate in 90 degree steps and crop (free, 1:1, 16:9, 4:3). The crop is kept in the rotated picture's own pixels. */
  let { bmp, edit = $bindable(), preset = $bindable('free') }: { bmp: ImageBitmap; edit: Edit; preset?: CropPreset } = $props();

  const MAX_W = 560;
  const MAX_H = 360;
  const rot = $derived(rotatedSize({ w: bmp.width, h: bmp.height }, edit.rotation));
  const scale = $derived(Math.min(MAX_W / rot.w, MAX_H / rot.h));
  const dispW = $derived(Math.max(1, Math.round(rot.w * scale)));
  const dispH = $derived(Math.max(1, Math.round(rot.h * scale)));
  const crop = $derived(edit.crop ?? fullRect(rot));
  const out = $derived(outputSize({ w: bmp.width, h: bmp.height }, edit));
  let canvas = $state<HTMLCanvasElement>();

  $effect(() => {
    const c = canvas;
    if (!c) return;
    const off = drawEdited(bmp, edit.rotation, null, dispW, dispH);
    c.width = dispW;
    c.height = dispH;
    c.getContext('2d')!.drawImage(off, 0, 0);
  });

  function setCrop(r: Rect): void {
    edit = { ...edit, crop: r };
  }
  function turn(dir: 'cw' | 'ccw'): void {
    const rotation = dir === 'cw' ? rotateCw(edit.rotation) : rotateCcw(edit.rotation);
    const size = rotatedSize({ w: bmp.width, h: bmp.height }, rotation);
    edit = { rotation, crop: applyPreset(fullRect(size), preset) };
  }
  function choose(p: CropPreset): void {
    preset = p;
    setCrop(applyPreset(untrack(() => crop), p));
  }

  type Drag = { kind: 'move' | Handle; sx: number; sy: number; start: Rect };
  let drag: Drag | null = null;
  const begin = (kind: Drag['kind']) => (e: PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag = { kind, sx: e.clientX, sy: e.clientY, start: { ...crop } };
  };
  function onMove(e: PointerEvent): void {
    if (!drag) return;
    const dx = (e.clientX - drag.sx) / scale;
    const dy = (e.clientY - drag.sy) / scale;
    setCrop(drag.kind === 'move' ? moveRect(drag.start, dx, dy, rot) : resizeRect(drag.start, drag.kind, dx, dy, rot, PRESET_RATIO[preset]));
  }
  const end = () => (drag = null);
  function key(e: KeyboardEvent): void {
    const step = Math.max(1, Math.round(Math.min(rot.w, rot.h) * (e.shiftKey ? 0.1 : 0.02)));
    const d: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const v = d[e.key];
    if (!v) return;
    e.preventDefault();
    setCrop(e.altKey ? resizeRect(crop, 'se', v[0], v[1], rot, PRESET_RATIO[preset]) : moveRect(crop, v[0], v[1], rot));
  }
  const handles: { h: Handle; cls: string; cursor: string }[] = [
    { h: 'nw', cls: '-top-2 -left-2', cursor: 'cursor-nwse-resize' },
    { h: 'ne', cls: '-top-2 -right-2', cursor: 'cursor-nesw-resize' },
    { h: 'sw', cls: '-bottom-2 -left-2', cursor: 'cursor-nesw-resize' },
    { h: 'se', cls: '-right-2 -bottom-2', cursor: 'cursor-nwse-resize' },
  ];
</script>

<div class="flex flex-col gap-3" data-testid="crop-editor">
  <div class="flex flex-wrap items-center gap-2">
    <div class="flex flex-wrap gap-1" role="group" aria-label={m.au_crop_shape()}>
      {#each CROP_PRESETS as p (p)}
        <button type="button" class="rounded-card border border-line px-3 py-1 text-sm hover:bg-surface-muted aria-pressed:border-ring aria-pressed:bg-surface-muted aria-pressed:font-semibold" aria-pressed={preset === p} onclick={() => choose(p)} data-testid="crop-{p.replace(':', 'x')}">{p === 'free' ? m.au_crop_free() : p}</button>
      {/each}
    </div>
    <div class="flex gap-1" role="group" aria-label={m.au_rotate()}>
      <Button variant="outline" size="sm" onclick={() => turn('ccw')} data-testid="rotate-ccw"><RotateCcw class="size-4" aria-hidden="true" />{m.au_rotate_left()}</Button>
      <Button variant="outline" size="sm" onclick={() => turn('cw')} data-testid="rotate-cw"><RotateCw class="size-4" aria-hidden="true" />{m.au_rotate_right()}</Button>
    </div>
  </div>

  <div class="overflow-auto rounded-card border border-line bg-surface-muted p-2">
    <div class="relative mx-auto" style:width="{dispW}px" style:height="{dispH}px" data-testid="crop-stage">
      <canvas bind:this={canvas} class="block" aria-hidden="true"></canvas>
      <div
        class="absolute shadow-[0_0_0_9999px_rgba(0,0,0,0.55)]"
        style:left="{crop.x * scale}px"
        style:top="{crop.y * scale}px"
        style:width="{crop.w * scale}px"
        style:height="{crop.h * scale}px"
        data-testid="crop-rect"
        data-crop="{crop.x},{crop.y},{crop.w},{crop.h}"
      >
        <button type="button" class="absolute inset-0 cursor-move touch-none border-2 border-white outline-1 outline-black/60 focus-visible:outline-2 focus-visible:outline-ring" aria-label={m.au_crop_move()} onpointerdown={begin('move')} onpointermove={onMove} onpointerup={end} onpointercancel={end} onkeydown={key}></button>
        {#each handles as hd (hd.h)}
          <button type="button" tabindex="-1" aria-hidden="true" class="absolute size-4 touch-none rounded-sm border-2 border-white bg-accent {hd.cls} {hd.cursor}" onpointerdown={begin(hd.h)} onpointermove={onMove} onpointerup={end} onpointercancel={end}></button>
        {/each}
      </div>
    </div>
  </div>
  <p class="text-sm text-muted" data-testid="crop-size">{m.au_crop_result({ w: out.w, h: out.h })}</p>
  <p class="text-xs text-muted">{m.au_crop_hint()}</p>
</div>
