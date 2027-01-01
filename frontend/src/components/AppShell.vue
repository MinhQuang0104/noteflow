<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router'

import type { NoteSearchResult } from '../api/notes'
import RestoreStatusBanner from './RestoreStatusBanner.vue'
import NoteSearchOverlay,{ SEARCH_OPEN_REQUEST, type SearchOpenRequest } from './NoteSearchOverlay.vue'
import { useAccountStore } from '../stores/account'
import { useAuthStore } from '../stores/auth'
import { useJournalDraftsStore } from '../stores/journalDrafts'
import { useNoteDraftsStore } from '../stores/noteDrafts'
import { useSyncStore } from '../stores/sync'

const auth = useAuthStore()
const account = useAccountStore()
const journalDrafts = useJournalDraftsStore()
const sync = useSyncStore()
const noteDrafts = useNoteDraftsStore()
const router = useRouter()
const route = useRoute()
const navigationOpen = ref(false)
const loggingOut = ref(false)
const logoutError = ref<string | null>(null)
const isPrivateRoute = computed(() => route.meta.public !== true)

const navigation = [
  { to: '/today', label: 'Hôm nay' },
  { to: '/challenges', label: 'Challenge' },
  { to: '/notes', label: 'Ghi chú' },
  { to: '/calendar', label: 'Lịch' },
]

const searchOpen = ref(false)
const searchAvailable = computed(() => auth.sessionOpen && isPrivateRoute.value)
const searchOpenRequest = ref<SearchOpenRequest | null>(null)
provide(SEARCH_OPEN_REQUEST, searchOpenRequest)

// Search results are private: they go with the session.
watch(searchAvailable, (available) => {
  if (!available) searchOpen.value = false
})

/** Ctrl/Cmd+K; the header button is the alternative where the browser keeps the shortcut. */
function onShortcut(event: KeyboardEvent): void {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.isComposing) return
  if (event.key.toLowerCase() !== 'k' || !searchAvailable.value) return
  if (searchOpen.value) {
    // Ignored, but not handed to the browser's own search field either.
    event.preventDefault()
    return
  }
  // No background shortcut while a dialog is up.
  if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]:not(dialog), [role="alertdialog"]:not(dialog)')) return
  event.preventDefault()
  searchOpen.value = true
}

function openSearchResult(result: NoteSearchResult): void {
  searchOpen.value = false
  searchOpenRequest.value = { notebookId: result.notebook_id, noteId: result.id }
  void router.push({ path: '/notes', query: { notebook: result.notebook_id, note: result.id } }).catch(() => {})
}

function hasUnsaved(): boolean {
  return journalDrafts.hasUnsavedDrafts() || noteDrafts.hasUnsavedNotes()
}

// Note saves are not retried on a timer: coming back online or a reopened write state sends them.
watch(
  () => sync.isOnline && account.context?.write_state === 'open',
  (canWrite, couldWrite) => {
    if (canWrite && !couldWrite) noteDrafts.flushAll()
  },
)

// A sync that works again after it was paused or failed sends them too, once. The status passes
// through syncing on the way, so the interruption is remembered until then; a session that is
// still being checked would refuse the saves, so it keeps the interruption as well.
let syncInterrupted = false
watch(
  () => sync.syncStatus,
  (status) => {
    if (status === 'paused' || status === 'error') {
      syncInterrupted = true
    } else if (status === 'synced' && syncInterrupted && auth.status === 'authenticated') {
      syncInterrupted = false
      noteDrafts.flushAll()
    }
  },
  { immediate: true, flush: 'sync' },
)

/**
 * What a screen reader hears about the sync: only the changes to and from offline and error. The
 * status passes through syncing and synced on every poll, which would otherwise be read each time.
 */
const syncAnnouncement = ref('')
let announcedSync: 'offline' | 'error' | 'synced' = 'synced'
const SYNC_ANNOUNCEMENTS = { offline: 'Đang ngoại tuyến.', error: 'Đồng bộ bị lỗi.', synced: 'Đã đồng bộ lại.' }
watch(
  () => {
    if (auth.status === 'guest') return 'signed-out'
    if (auth.status !== 'authenticated') return null
    if (!sync.isOnline) return 'offline'
    return sync.syncStatus === 'error' || sync.syncStatus === 'synced' ? sync.syncStatus : null
  },
  (state) => {
    if (state === 'signed-out') {
      announcedSync = 'synced'
      syncAnnouncement.value = ''
      return
    }
    if (state === null || state === announcedSync) return
    announcedSync = state
    syncAnnouncement.value = SYNC_ANNOUNCEMENTS[state]
  },
  { immediate: true },
)

/** The section of the current route, also on a detail page inside it. */
function isOpenSection(path: string): boolean {
  return route.path === path || route.path.startsWith(`${path}/`)
}

/** After the session ended, whether its drafts are still only in this tab; nothing more is told about them. */
const hasRetained = computed(() => journalDrafts.hasRetainedDrafts() || noteDrafts.hasRetainedNotes())

function warnBeforeUnload(event: BeforeUnloadEvent): void {
  if (!hasUnsaved() && !hasRetained.value) return
  event.preventDefault()
  event.returnValue = ''
}

onMounted(() => {
  window.addEventListener('beforeunload', warnBeforeUnload)
  window.addEventListener('keydown', onShortcut)
  void sync.start()
})

onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', warnBeforeUnload)
  window.removeEventListener('keydown', onShortcut)
})

async function logOut(): Promise<void> {
  if (hasUnsaved() && !window.confirm('Bạn có bản nháp chưa lưu. Đăng xuất sẽ xóa bản nháp trong phiên này. Tiếp tục?')) {
    return
  }

  loggingOut.value = true
  logoutError.value = null
  try {
    await auth.logOut()
    sync.stop()
    navigationOpen.value = false
    await router.replace('/sign-in')
  } catch {
    logoutError.value = 'Không thể đăng xuất. Phiên làm việc và bản nháp vẫn được giữ.'
    // A 401 during the logout stops the coordinator; it has to poll again to find out whether the session ended.
    void sync.start()
  } finally {
    loggingOut.value = false
  }
}
</script>

<template>
  <a
    class="fixed left-4 top-4 z-50 -translate-y-24 rounded-lg bg-slate-950 px-4 py-2 text-white transition focus:translate-y-0"
    href="#main-content"
  >
    Bỏ qua điều hướng
  </a>

  <div class="min-h-screen min-w-0 bg-slate-50 text-slate-950">
    <header class="border-b border-slate-200 bg-white">
      <div class="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-4 px-4 py-4 sm:px-6">
        <RouterLink
          class="shrink-0 rounded-md focus-visible:outline-2 focus-visible:outline-offset-4"
          :to="auth.sessionOpen ? '/today' : '/sign-in'"
        >
          <h1 class="text-xl font-semibold tracking-tight">NoteFlow</h1>
        </RouterLink>

        <!-- Always present, so that a later change is announced; the indicator below is only shown. -->
        <p class="sr-only" role="status" aria-live="polite" data-testid="sync-announcement">{{ syncAnnouncement }}</p>

        <!-- Sync Status Indicator -->
        <div
          v-if="auth.sessionOpen"
          id="sync-status"
          data-testid="sync-status"
          class="flex items-center gap-2 text-xs"
        >
          <span
            v-if="!sync.isOnline"
            class="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-0.5 font-medium text-amber-800"
          >
            <span class="h-1.5 w-1.5 rounded-full bg-amber-500" />
            Ngoại tuyến
          </span>
          <span
            v-else-if="sync.syncStatus === 'error'"
            class="inline-flex items-center gap-1.5 rounded-full bg-rose-100 px-2.5 py-0.5 font-medium text-rose-800"
          >
            <span class="h-1.5 w-1.5 rounded-full bg-rose-500" />
            Lỗi đồng bộ
            <button
              type="button"
              class="ml-1 font-semibold text-indigo-700 underline hover:text-indigo-900"
              @click="sync.reconcile(true)"
            >
              Thử lại
            </button>
          </span>
          <span
            v-else-if="sync.syncStatus === 'syncing'"
            class="inline-flex items-center gap-1.5 text-slate-500"
          >
            <span class="h-1.5 w-1.5 animate-pulse rounded-full motion-reduce:animate-none bg-indigo-500" />
            Đang đồng bộ...
          </span>
          <span
            v-else-if="sync.syncStatus === 'synced'"
            class="inline-flex items-center gap-1.5 text-slate-500"
          >
            <span class="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            Đã đồng bộ
          </span>
        </div>

        <button
          v-if="searchAvailable"
          type="button"
          data-testid="search-button"
          aria-haspopup="dialog"
          aria-keyshortcuts="Control+K Meta+K"
          class="ml-auto rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-4"
          @click="searchOpen = true"
        >
          Tìm ghi chú
        </button>

        <button
          v-if="auth.sessionOpen"
          aria-controls="primary-navigation"
          :aria-expanded="navigationOpen"
          class="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium md:hidden"
          type="button"
          @click="navigationOpen = !navigationOpen"
        >
          Mở điều hướng
        </button>

        <nav
          v-if="auth.sessionOpen"
          id="primary-navigation"
          aria-label="Điều hướng chính"
          class="w-full items-center gap-1 md:flex md:w-auto"
          :class="navigationOpen ? 'block' : 'hidden md:flex'"
        >
          <RouterLink
            v-for="item in navigation"
            :key="item.to"
            class="block rounded-lg px-3 py-2 text-sm font-medium hover:bg-slate-100 aria-[current=page]:bg-indigo-50 aria-[current=page]:text-indigo-800"
            :to="item.to"
            :aria-current="isOpenSection(item.to) ? 'page' : undefined"
            @click="navigationOpen = false"
          >
            {{ item.label }}
          </RouterLink>
          <RouterLink
            class="block rounded-lg px-3 py-2 text-sm font-medium hover:bg-slate-100 md:ml-3 aria-[current=page]:bg-indigo-50 aria-[current=page]:text-indigo-800"
            to="/settings"
            :aria-current="isOpenSection('/settings') ? 'page' : undefined"
            @click="navigationOpen = false"
          >
            Cài đặt
          </RouterLink>
          <button
            class="mt-2 rounded-lg px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50 md:mt-0"
            :disabled="loggingOut"
            type="button"
            @click="logOut"
          >
            Đăng xuất
          </button>
        </nav>
      </div>
    </header>

    <div
      v-if="logoutError"
      role="alert"
      class="border-b border-rose-300 bg-rose-50 px-4 py-2.5 text-center text-sm font-medium text-rose-900 sm:px-6"
    >
      {{ logoutError }}
    </div>

    <!-- App-wide restore lock: every route, every device, while writes are paused. -->
    <RestoreStatusBanner />

    <main
      id="main-content"
      class="mx-auto w-full min-w-0 max-w-6xl px-4 py-10 sm:px-6"
      tabindex="-1"
      :data-write-locked="auth.status === 'authenticated' && sync.writeFenceHeld ? 'true' : 'false'"
    >
      <RouterView v-if="!isPrivateRoute || auth.sessionOpen" />
      <section
        v-else-if="auth.status === 'guest'"
        id="session-expired-gate"
        role="status"
        aria-live="polite"
        class="mx-auto max-w-xl rounded-2xl border border-amber-300 bg-amber-50 p-6 text-center shadow-sm"
      >
        <h2 class="text-lg font-semibold text-amber-950">Phiên làm việc đã hết hạn</h2>
        <p class="mt-2 text-sm text-amber-900">
          Nội dung riêng tư đã được ẩn. Đăng nhập lại để tiếp tục phiên làm việc của bạn.
        </p>
        <p v-if="hasRetained" data-testid="session-expired-unsaved" class="mt-2 text-sm font-medium text-amber-950">
          Còn thay đổi chưa lưu trong tab này. Hãy đăng nhập lại ở đây, đừng tải lại hoặc đóng trang.
        </p>
        <RouterLink
          class="mt-4 inline-flex rounded-lg bg-indigo-700 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-800"
          :to="{ path: '/sign-in', query: { redirect: route.fullPath } }"
        >
          Đăng nhập lại
        </RouterLink>
      </section>
      <p v-else role="status" class="text-sm text-slate-600">Đang kiểm tra phiên đăng nhập…</p>
    </main>
  </div>

  <NoteSearchOverlay
    v-if="searchOpen && searchAvailable"
    @close="searchOpen = false"
    @open-result="openSearchResult"
  />
</template>
