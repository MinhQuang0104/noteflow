<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  /** The challenge ID: it alone decides the colour, so a challenge keeps its colour everywhere. */
  challengeId: string
  /** The full challenge name: hover shows it and the first letter is the badge. */
  name: string
}>()

/** Fixed palette; each entry pairs a background with a text colour that keeps the letter readable. */
const palette = [
  'bg-indigo-700 text-white',
  'bg-emerald-700 text-white',
  'bg-rose-700 text-white',
  'bg-amber-700 text-white',
  'bg-sky-700 text-white',
  'bg-fuchsia-700 text-white',
  'bg-teal-700 text-white',
  'bg-slate-700 text-white',
]

/** A stable string hash (djb2), so the same ID gives the same palette slot on every device. */
function paletteIndex(id: string): number {
  let hash = 5381
  for (let i = 0; i < id.length; i++) hash = ((hash << 5) + hash + id.charCodeAt(i)) >>> 0
  return hash % palette.length
}

// Not focusable: the day cell stays the only interactive element. The name travels in the cell's
// accessible name and in the day panel, so the badge itself is decoration with a hover title.
const letter = computed(() => (Array.from(props.name.trim())[0] ?? '?').toUpperCase())
const colour = computed(() => palette[paletteIndex(props.challengeId)])
</script>

<template>
  <span
    :title="name"
    aria-hidden="true"
    data-testid="challenge-done-badge"
    class="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[0.7rem] font-bold leading-none"
    :class="colour"
  >{{ letter }}</span>
</template>
