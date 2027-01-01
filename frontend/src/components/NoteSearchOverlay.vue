<script lang="ts">
import type { InjectionKey, Ref } from 'vue'

export interface SearchOpenRequest {
  notebookId: string
  noteId: string
}

/** Set by the shell when a search result is opened; the Notes view takes it to reload that note. */
export const SEARCH_OPEN_REQUEST: InjectionKey<Ref<SearchOpenRequest | null>> = Symbol('searchOpenRequest')
</script>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import {
  createLatestNoteSearch,
  isAbortError,
  NOTE_SEARCH_MAX_QUERY_LENGTH,
  type NoteSearchResult,
} from '../api/notes'
import { useSyncStore } from '../stores/sync'

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'open-result', result: NoteSearchResult): void
}>()

const latest = createLatestNoteSearch()
const query = ref('')
const trimmed = computed(() => query.value.trim())
const results = ref<NoteSearchResult[]>([])
const state = ref<'idle' | 'loading' | 'done' | 'error'>('idle')
const activeIndex = ref(0)
const inputRef = ref<HTMLInputElement | null>(null)
const dialogRef = ref<HTMLElement | null>(null)

/** The control that had focus when the overlay opened. */
const opener = typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
  ? document.activeElement
  : null

/** Only the response of the newest search is shown, even if an aborted one still arrives. */
let sequence = 0

async function run(text: string): Promise<void> {
  const current = ++sequence
  results.value = []
  activeIndex.value = 0
  if (text === '') {
    latest.cancel()
    state.value = 'idle'
    return
  }
  state.value = 'loading'
  try {
    const response = await latest.search(text)
    if (current !== sequence) return
    results.value = response.results
    state.value = 'done'
  } catch (error) {
    if (current !== sequence || isAbortError(error)) return
    state.value = 'error'
  }
}

watch(trimmed, (text) => void run(text))

// A new data epoch replaced the account's notes: the old-epoch search is aborted,
// its results are dropped (a late response is ignored by the sequence) and the
// current query is searched again against the new data.
const stopEpochListener = useSyncStore().onDataEpochChange(() => void run(trimmed.value))

const activeId = computed(() => results.value[activeIndex.value] ? `note-search-option-${activeIndex.value}` : undefined)

function move(step: number): void {
  const count = results.value.length
  if (count === 0) return
  activeIndex.value = Math.min(Math.max(activeIndex.value + step, 0), count - 1)
  void nextTick(() => {
    document.getElementById(activeId.value ?? '')?.scrollIntoView?.({ block: 'nearest' })
  })
}

function openResult(result: NoteSearchResult | undefined): void {
  if (result) emit('open-result', result)
}

function close(): void {
  emit('close')
  if (opener?.isConnected) opener.focus()
}

function onKeydown(event: KeyboardEvent): void {
  // Keys that compose Vietnamese text belong to the input method.
  if (event.isComposing) return
  if (event.key === 'Escape') {
    event.preventDefault()
    close()
  } else if (event.key === 'Tab') {
    trapFocus(event)
  } else if (event.target === inputRef.value && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
    event.preventDefault()
    move(event.key === 'ArrowDown' ? 1 : -1)
  } else if (event.target === inputRef.value && event.key === 'Enter') {
    event.preventDefault()
    openResult(results.value[activeIndex.value])
  }
}

function trapFocus(event: KeyboardEvent): void {
  const controls = [...(dialogRef.value?.querySelectorAll<HTMLElement>('input, button') ?? [])]
    .filter((element) => element.tabIndex >= 0)
  const first = controls[0]
  const last = controls[controls.length - 1]
  if (!first || !last) return
  const edge = event.shiftKey ? first : last
  if (document.activeElement === edge) {
    event.preventDefault()
    ;(event.shiftKey ? last : first).focus()
  }
}

onMounted(() => inputRef.value?.focus())
onBeforeUnmount(() => {
  stopEpochListener()
  latest.cancel()
})
</script>

<template>
  <div
    class="fixed inset-0 z-40 flex items-start justify-center bg-black/40 sm:px-4 sm:pt-20"
    data-testid="note-search-backdrop"
    @keydown="onKeydown"
    @click.self="close"
  >
    <div
      ref="dialogRef"
      role="dialog"
      aria-modal="true"
      aria-labelledby="note-search-title"
      data-testid="note-search-overlay"
      class="flex max-h-full w-full max-w-xl flex-col gap-3 bg-white p-4 text-slate-900 shadow-xl sm:max-h-[70vh] sm:rounded-xl sm:border sm:border-slate-200"
    >
      <div class="flex items-center justify-between gap-2">
        <h2 id="note-search-title" class="text-base font-semibold">Tìm ghi chú</h2>
        <button
          type="button"
          data-testid="note-search-close"
          class="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-indigo-600"
          @click="close"
        >
          Đóng
        </button>
      </div>

      <label for="note-search-input" class="text-xs font-medium text-slate-700">Tìm trong tất cả ghi chú đã lưu</label>
      <input
        id="note-search-input"
        ref="inputRef"
        v-model="query"
        type="text"
        role="combobox"
        autocomplete="off"
        aria-autocomplete="list"
        aria-controls="note-search-results"
        :aria-expanded="results.length > 0"
        :aria-activedescendant="activeId"
        :maxlength="NOTE_SEARCH_MAX_QUERY_LENGTH"
        data-testid="note-search-input"
        class="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
      />

      <div role="status" aria-live="polite" class="text-sm text-slate-500">
        <p v-if="trimmed === ''" data-testid="note-search-prompt">Nhập từ khóa để tìm trong tất cả ghi chú.</p>
        <p v-else-if="state === 'loading'" data-testid="note-search-loading">Đang tìm…</p>
        <p v-else-if="state === 'done' && results.length === 0" data-testid="note-search-empty">
          Không tìm thấy ghi chú phù hợp.
        </p>
        <p v-else-if="state === 'done'" class="sr-only">{{ results.length }} kết quả.</p>
        <div v-else-if="state === 'error'" data-testid="note-search-error" class="text-rose-800">
          <p>Không tìm được lúc này.</p>
          <button
            type="button"
            data-testid="note-search-retry"
            class="mt-1 font-semibold text-indigo-700 underline hover:text-indigo-900"
            @click="run(trimmed)"
          >
            Thử lại
          </button>
        </div>
      </div>

      <ul
        id="note-search-results"
        role="listbox"
        aria-label="Kết quả tìm kiếm"
        class="min-h-0 space-y-1 overflow-y-auto"
      >
        <li
          v-for="(result, index) in results"
          :id="`note-search-option-${index}`"
          :key="result.id"
          role="option"
          :aria-selected="index === activeIndex"
          data-testid="note-search-result"
          class="cursor-pointer rounded-lg border p-2.5 [overflow-wrap:anywhere]"
          :class="index === activeIndex ? 'border-indigo-400 bg-indigo-50' : 'border-transparent hover:bg-slate-50'"
          @mousemove="activeIndex = index"
          @click="openResult(result)"
        >
          <div class="flex items-center justify-between gap-2">
            <span data-testid="note-search-label" class="truncate text-sm font-semibold">{{ result.label }}</span>
            <span data-testid="note-search-notebook" class="shrink-0 text-xs text-slate-600">{{ result.notebook_name }}</span>
          </div>
          <p v-if="result.snippet" data-testid="note-search-snippet" class="mt-1 text-xs text-slate-600 line-clamp-2">
            {{ result.snippet }}
          </p>
        </li>
      </ul>
    </div>
  </div>
</template>
