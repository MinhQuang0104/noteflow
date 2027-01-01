<script setup lang="ts">
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import {
  createChallenge,
  getChallenges,
  getArchivedChallenges,
  updateChallengeMetadata,
  ChallengeApiError,
  type Challenge,
  type ChallengeListItem,
  type ChallengeSnapshot,
  type ChallengeMutationResult,
  type CreateChallengeRequest,
  type UpdateChallengeMetadataRequest,
} from '../api/challenges'
import {
  apiErrorMessage,
  CHALLENGE_ERROR_TEXTS,
  fieldErrorMessage,
  isUnknownOutcome,
  unknownEarlierTry,
} from '../api/errorMessage'
import ChallengeArchiveDialog from '../components/ChallengeArchiveDialog.vue'
import ChallengeJournalEditor from '../components/ChallengeJournalEditor.vue'
import ChallengeProgressSummary from '../components/ChallengeProgressSummary.vue'
import ChallengeTargetEditor from '../components/ChallengeTargetEditor.vue'
import ChallengeWeekHistory from '../components/ChallengeWeekHistory.vue'
import QuarantinedDraftNotice from '../components/QuarantinedDraftNotice.vue'
import { useAccountStore } from '../stores/account'
import { useAuthStore } from '../stores/auth'
import { useCompletionConflictsStore } from '../stores/completionConflicts'
import { useJournalDraftsStore, type QuarantinedJournal } from '../stores/journalDrafts'
import { EPOCH_CHANGED_MESSAGE, EPOCH_RESULT_DROPPED_MESSAGE, useSyncStore } from '../stores/sync'
import { commandKeys, useUnknownCommandsStore } from '../stores/unknownCommands'

const route = useRoute()
const router = useRouter()
const queryClient = useQueryClient()
const account = useAccountStore()
const auth = useAuthStore()
const sync = useSyncStore()
const completionConflicts = useCompletionConflictsStore()
const journalDrafts = useJournalDraftsStore()
const unknownCommands = useUnknownCommandsStore()

// State
const mode = ref<'list' | 'detail' | 'create' | 'edit'>('list')
const selectedId = ref<string | null>(null)
const epochChangeBlocked = ref<boolean>(false)

const CREATE_UNKNOWN_MESSAGE = 'Chưa xác định được challenge đã được tạo hay chưa.'
const EDIT_UNKNOWN_MESSAGE = 'Chưa xác định được thay đổi đã được lưu hay chưa.'
/** The key of the lost create that the open form continues, whatever is typed since; the store holds its request. */
let lostCreateKey: string | null = null
/**
 * An earlier save of the open form has no known outcome. The text outlives the request, which is
 * never sent into another data epoch: the earlier try may have been applied all the same.
 */
let createOutcomeUnknown = false
const editOutcomeUnknown = ref(false)
/** The challenge a repeated create returned, shown until a list has it. */
const createdChallenge = ref<Challenge | null>(null)
/** The challenge was created with another target than the form shows by now; the owner decides about it. */
const createdTargetNotice = ref<{ challengeId: string; text: string } | null>(null)
const editSubmitInFlight = ref(false)
/** The challenge the edit form was opened for; the route may name another one meanwhile. */
const editTargetId = ref<string | null>(null)
/** Every opening or leaving of a form starts a new attempt, so an earlier submit can no longer write or answer in it. */
let createAttempt = 0
let editAttempt = 0
const createSubmitInFlight = ref(false)
/** The request itself was sent: a cancel can no longer stop it, so the form waits for the result. */
const createRequestSent = ref(false)
const editRequestSent = ref(false)

// Form states
const createForm = ref({
  name: '',
  description: '',
  target_days: 1 as number | null,
})
const createErrors = ref<Record<string, string>>({})
const createGeneralError = ref<string | null>(null)

const editForm = ref({
  name: '',
  description: '',
})
const editErrors = ref<Record<string, string>>({})
const editGeneralError = ref<string | null>(null)
const editConflictSnapshot = ref<ChallengeSnapshot | null>(null)
const editBaseVersion = ref<number>(1)
/** The create key of the content the open edit form started from; null once the create of the challenge is known. */
let editCreateKey: string | null = null

// Account context readiness & write state (Finding 5)
const isMutationBlocked = computed(() => {
  if (account.status !== 'ready' || !account.context) return true
  if (account.context.write_state !== 'open') return true
  return sync.writeFenceHeld
})

const mutationBlockedReason = computed(() => {
  if (account.status !== 'ready' || !account.context) {
    return 'Chưa thể ghi nhận dữ liệu: Ngữ cảnh tài khoản chưa sẵn sàng.'
  }
  if (account.context.write_state !== 'open') {
    return 'Tài khoản đang trong trạng thái tạm khóa ghi. Vui lòng chờ hoàn tất.'
  }
  if (sync.writeFenceHeld) return sync.writeFenceReason
  return null
})

const listFilter = ref<'active' | 'archived'>('active')
/** The challenge as the owner saw it when the archive dialog opened; null while the dialog is closed. */
const archiveTarget = ref<{ id: string; name: string; rowVersion: number } | null>(null)
const archiveDialog = ref<InstanceType<typeof ChallengeArchiveDialog> | null>(null)
/** An archive failure belongs to the challenge it happened on, however the selection changes afterwards. */
const archiveFailure = ref<{ challengeId: string; message: string } | null>(null)
const archiveGeneralError = computed(() =>
  archiveFailure.value?.challengeId === selectedId.value ? (archiveFailure.value?.message ?? null) : null,
)
/** The archive error shown is a lost answer, not a refusal: the server may have archived the challenge. */
let archiveOutcomeUnknown = false
const lastArchivedChallenge = ref<ChallengeListItem | ChallengeSnapshot | Challenge | null>(null)

// Queries
const {
  data: challengesData,
  isLoading,
  isFetching,
  isPaused,
  isError,
  refetch,
} = useQuery({
  queryKey: ['challenges'],
  queryFn: getChallenges,
})

const {
  data: archivedData,
  isLoading: isArchivedLoading,
  isFetching: isArchivedFetching,
  isPaused: isArchivedPaused,
  isError: isArchivedError,
  refetch: refetchArchived,
} = useQuery({
  queryKey: ['archived-challenges'],
  queryFn: getArchivedChallenges,
  enabled: computed(() => listFilter.value === 'archived' || (Boolean(selectedId.value) && !challenges.value.some((c) => c.id === selectedId.value))),
})

watch(
  challengesData,
  (data) => {
    if (data) completionConflicts.observeChallengeList(data)
  },
  { immediate: true },
)

const challenges = computed<ChallengeListItem[]>(() => challengesData.value?.challenges ?? [])
const archivedChallenges = computed<ChallengeListItem[]>(() => archivedData.value?.challenges ?? [])

const selectedChallenge = computed<ChallengeListItem | ChallengeSnapshot | Challenge | null>(() => {
  if (!selectedId.value) return null
  const active = challenges.value.find((c) => c.id === selectedId.value)
  if (active) return active
  const archived = archivedChallenges.value.find((c) => c.id === selectedId.value)
  if (archived) return archived
  if (lastArchivedChallenge.value?.id === selectedId.value) {
    return lastArchivedChallenge.value
  }
  return createdChallenge.value?.id === selectedId.value ? createdChallenge.value : null
})

/** Why the selected challenge is not shown. Only two loaded lists without it prove that it does not exist. */
const missingDetail = computed<'loading' | 'offline' | 'error' | 'not-found' | null>(() => {
  if (!selectedId.value || selectedChallenge.value) return null
  if (isFetching.value || isArchivedFetching.value) return 'loading'
  if (isPaused.value || isArchivedPaused.value) return 'offline'
  if (isError.value || isArchivedError.value) return 'error'
  return challengesData.value && archivedData.value ? 'not-found' : 'loading'
})

function retryDetail() {
  if (isError.value) void handleSyncRetry()
  if (isArchivedError.value) void refetchArchived()
}

/** Below the breakpoint where the list and the detail stand side by side, the detail is under the whole list. */
const NARROW_MEDIA = '(max-width: 1023px)'
const detailSection = ref<HTMLElement | null>(null)

/** After the owner opened a challenge or the create form: brings its heading into view and gives it the focus. */
async function revealDetail(): Promise<void> {
  if (typeof window.matchMedia !== 'function' || !window.matchMedia(NARROW_MEDIA).matches) return
  await nextTick()
  detailSection.value?.scrollIntoView({ block: 'start' })
  detailSection.value?.querySelector<HTMLElement>('h3')?.focus({ preventScroll: true })
}

/** After a refused submit: the first field with an error, in the order of the form, takes the focus. */
async function focusFirstInvalid(form: 'create' | 'edit', errors: Record<string, string>): Promise<void> {
  const fields = [['name', 'name'], ['description', 'description'], ['target_days', 'target']] as const
  const first = fields.find(([field]) => errors[field])
  if (!first) return
  await nextTick()
  detailSection.value?.querySelector<HTMLElement>(`#${form}-${first[1]}`)?.focus()
}

const weekHistory = ref<InstanceType<typeof ChallengeWeekHistory> | null>(null)
/** Journals of the data a restore replaced, also of challenges it no longer has. The open day shows its own in the editor. */
const oldJournals = computed<QuarantinedJournal[]>(() => journalDrafts.quarantinedJournals().filter((record) =>
  !(weekHistory.value && record.challengeId === selectedId.value && record.localDate === weekHistory.value.journalDate),
))
function oldJournalLabel(record: QuarantinedJournal): string {
  const challenge = [...challenges.value, ...archivedChallenges.value].find((c) => c.id === record.challengeId)
  return challenge ? `${challenge.name} · ngày ${record.localDate}` : `ngày ${record.localDate}`
}

// Sync with route param
watch(
  () => route.params.id,
  (newId) => {
    // Back or a link left the screen the create form was opened on: the create ends here.
    if (mode.value === 'create') {
      resetCreateForm()
      mode.value = selectedChallenge.value ? 'detail' : 'list'
    }
    if (createdTargetNotice.value?.challengeId !== newId) createdTargetNotice.value = null
    if (typeof newId === 'string' && newId) {
      // An archive failure is not shown again after its challenge was left.
      if (selectedId.value !== newId) archiveFailure.value = null
      selectedId.value = newId
      // The route names another challenge: an edit or an archive of the earlier one ends here.
      if (mode.value === 'edit' && editTargetId.value !== newId) leaveEdit()
      if (archiveTarget.value && archiveTarget.value.id !== newId) archiveDialog.value?.requestClose()
      if (mode.value === 'list') {
        mode.value = 'detail'
      }
    }
  },
  { immediate: true },
)

// The "Tạo challenge" action of Today asks for the create form; the location drops it, so a reload does not repeat it.
watch(
  () => route.query.new,
  (wanted) => {
    if (wanted !== '1') return
    startCreate()
    const query = { ...route.query }
    delete query.new
    router.replace({ path: route.path, query }).catch(() => {})
  },
  { immediate: true },
)

// If challenges load and we have an id in route, ensure detail mode
watch(
  [challenges, archivedChallenges, selectedId],
  ([list, archivedList, id]) => {
    if (id && (list.some((c) => c.id === id) || archivedList.some((c) => c.id === id)) && mode.value === 'list') {
      mode.value = 'detail'
      if (archivedList.some((c) => c.id === id) && !list.some((c) => c.id === id)) {
        listFilter.value = 'archived'
      }
    }
  },
)

// Watch data_epoch changes to clear stale drafts/commands and prevent old retries (S14-F03)
watch(
  () => account.context?.data_epoch,
  (newEpoch, oldEpoch) => {
    if (oldEpoch !== undefined && newEpoch !== oldEpoch) {
      // The restored data may not have it; the refetched lists show it again when they do.
      lastArchivedChallenge.value = null
      // The dialog shows a challenge of the replaced data; a request already sent still brings its result.
      if (archiveTarget.value) {
        const challengeId = archiveTarget.value.id
        // A lost answer stays unknown: the archive may have been applied before the data was replaced.
        const outcome = archiveDialog.value?.hasUnknownOutcome()
          ? 'Chưa xác định được challenge đã được lưu trữ hay chưa.'
          : 'Challenge chưa được lưu trữ.'
        archiveDialog.value?.requestClose()
        if (!archiveTarget.value) {
          archiveFailure.value = { challengeId, message: `${outcome} ${EPOCH_CHANGED_MESSAGE}` }
        }
      }
      createdChallenge.value = null
      createdTargetNotice.value = null
      editConflictSnapshot.value = null

      const isCreateDirty = createForm.value.name.trim() !== '' || (createForm.value.description?.trim() ?? '') !== ''
      const isEditDirty = mode.value === 'edit'
      if (isCreateDirty || isEditDirty) {
        epochChangeBlocked.value = true
      }
    }
  },
)

async function rebaseOnEpochChange() {
  await queryClient.refetchQueries({ queryKey: ['challenges'] })
  if (mode.value === 'edit' && selectedChallenge.value) {
    editBaseVersion.value = selectedChallenge.value.row_version
    editCreateKey = commandKeys.challengeCreate(selectedChallenge.value)
  }
  epochChangeBlocked.value = false
}

async function handleSyncRetry() {
  await Promise.allSettled([
    refetch(),
    sync.reconcile(true),
  ])
}

// Mutations
type ChallengeMetadata = Pick<UpdateChallengeMetadataRequest, 'name'> & { description: string | null }

/** Sends name and description of one challenge; an earlier edit without an answer goes first. */
function sendEdit(
  id: string,
  values: ChallengeMetadata,
  baseVersion: number,
  createKey: string | null = null,
  onAcknowledged?: (result: ChallengeMutationResult) => void,
) {
  return unknownCommands.send<UpdateChallengeMetadataRequest, ChallengeMutationResult>({
    key: commandKeys.challengeUpdate(id),
    createKey,
    content: { ...values, base_version: baseVersion },
    submit: (request) => updateChallengeMetadata(id, request),
    versionOf: (result) => result.challenge.row_version,
    onAcknowledged,
  })
}

/** The limit of the server, in Unicode code points of the trimmed text. */
const DESCRIPTION_MAX_LENGTH = 5000

function descriptionError(description: string | null): string | null {
  return description !== null && [...description].length > DESCRIPTION_MAX_LENGTH
    ? `Mô tả tối đa ${DESCRIPTION_MAX_LENGTH} ký tự.`
    : null
}

// Handlers
function endCreateAttempt() {
  createAttempt += 1
  createSubmitInFlight.value = false
  createRequestSent.value = false
}

function endEditAttempt() {
  editAttempt += 1
  editSubmitInFlight.value = false
  editRequestSent.value = false
}

onBeforeUnmount(() => {
  endCreateAttempt()
  endEditAttempt()
})

function resetCreateForm() {
  endCreateAttempt()
  createForm.value = {
    name: '',
    description: '',
    target_days: 1,
  }
  createErrors.value = {}
  createGeneralError.value = null
  lostCreateKey = null
  createOutcomeUnknown = false
  epochChangeBlocked.value = false
}

function startCreate() {
  if (createRequestSent.value) return
  leaveEdit()
  resetCreateForm()
  mode.value = 'create'
  void revealDetail()
}

function cancelCreate() {
  if (createRequestSent.value) return
  resetCreateForm()
  mode.value = selectedChallenge.value ? 'detail' : 'list'
}

function selectChallenge(challenge: Challenge | ChallengeListItem | ChallengeSnapshot) {
  endCreateAttempt()
  endEditAttempt()
  selectedId.value = challenge.id
  mode.value = 'detail'
  editConflictSnapshot.value = null
  epochChangeBlocked.value = false
  archiveFailure.value = null
  router.replace({ path: `/challenges/${challenge.id}` }).catch(() => {})
  void revealDetail()
}

function challengePath(id: string): string {
  return `/challenges/${encodeURIComponent(id)}`
}

function openArchiveDialog() {
  const challenge = selectedChallenge.value
  if (!challenge) return
  archiveFailure.value = null
  archiveTarget.value = { id: challenge.id, name: challenge.name, rowVersion: challenge.row_version }
}

function closeArchiveDialog() {
  archiveTarget.value = null
}

function handleArchiveSuccess(result: ChallengeMutationResult) {
  closeArchiveDialog()
  archiveFailure.value = null
  // An archive of the replaced data must not appear in the restored lists.
  if (result.data_epoch !== account.context?.data_epoch) return
  const archived = result.challenge
  lastArchivedChallenge.value = archived
  // The challenge was there, so a lost create with its content was applied: that content is a new challenge from now on.
  unknownCommands.settleCreateOf(commandKeys.challengeUpdate(archived.id), commandKeys.challengeCreate(archived))

  // Remove from active list at once
  queryClient.setQueryData<{ challenges: ChallengeListItem[] }>(['challenges'], (old) => {
    if (!old) return old
    return {
      ...old,
      challenges: old.challenges.filter((c) => c.id !== archived.id),
    }
  })

  // Add to archived list
  const oldActive = challenges.value.find((c) => c.id === archived.id)
  const item: ChallengeListItem = {
    ...archived,
    week_progress: oldActive?.week_progress ?? {
      start_date: account.context?.week?.start_date || '',
      end_date: account.context?.week?.end_date || '',
      done_days: 0,
      target_days: archived.target_days,
    },
    today: oldActive?.today ?? {
      local_date: account.context?.account_date || '',
      is_done: false,
      completion_version: 0,
    },
  }

  queryClient.setQueryData<{ challenges: ChallengeListItem[] }>(['archived-challenges'], (old) => {
    if (!old) return { challenges: [item] }
    return {
      ...old,
      challenges: [item, ...old.challenges.filter((c) => c.id !== archived.id)],
    }
  })

  // The route may name another challenge since the request was sent; that one stays open.
  if (selectedId.value === archived.id) mode.value = 'detail'

  void queryClient.invalidateQueries({ queryKey: ['challenges'] })
  void queryClient.invalidateQueries({ queryKey: ['archived-challenges'] })
}

function handleArchiveError(msg: string, error?: unknown) {
  archiveOutcomeUnknown = archiveDialog.value?.hasUnknownOutcome() ?? false
  const challengeId = archiveTarget.value?.id
  if (challengeId && selectedId.value === challengeId) {
    // A lost answer is no failure when the list already shows the challenge archived.
    archiveFailure.value =
      archiveOutcomeUnknown && selectedChallenge.value?.archived_on ? null : { challengeId, message: msg }
  }

  const isConflictOrArchived =
    (error instanceof ChallengeApiError && (error.status === 409 || error.problem?.code === 'version_conflict' || error.problem?.code === 'challenge_archived')) ||
    (error && typeof error === 'object' && 'status' in error && (error as { status?: number }).status === 409) ||
    (error && typeof error === 'object' && 'statusCode' in error && (error as { statusCode?: number }).statusCode === 409) ||
    (error && typeof error === 'object' && 'problem' in error && (error as { problem?: { code?: string } }).problem?.code === 'version_conflict') ||
    (error && typeof error === 'object' && 'problem' in error && (error as { problem?: { code?: string } }).problem?.code === 'challenge_archived') ||
    (typeof msg === 'string' && (msg.includes('409') || msg.toLowerCase().includes('xung đột') || msg.includes('version_conflict') || msg.includes('challenge_archived')))

  if (isConflictOrArchived) {
    void queryClient.invalidateQueries({ queryKey: ['challenges'] })
    void queryClient.invalidateQueries({ queryKey: ['archived-challenges'] })
  }
}

watch(
  () => selectedChallenge.value?.archived_on,
  (archivedOn) => {
    if (!archivedOn) return
    if (archiveOutcomeUnknown) archiveFailure.value = null
    // Archived on another device. A dialog that sent its command stays: its result or its retry tells the outcome.
    if (archiveTarget.value?.id === selectedId.value && !archiveDialog.value?.hasUnknownOutcome()) {
      archiveDialog.value?.requestClose()
    }
  },
)

function startEdit() {
  if (!selectedChallenge.value || selectedChallenge.value.archived_on) return
  const { id, row_version: rowVersion } = selectedChallenge.value
  // A lost edit is shown with the version it was based on, so that saving the form as it opens is exactly its retry.
  const lost = unknownCommands.requestOf<UpdateChallengeMetadataRequest>(commandKeys.challengeUpdate(id))
  openEdit(id, lost ?? selectedChallenge.value, lost?.base_version ?? rowVersion, commandKeys.challengeCreate(selectedChallenge.value))
  if (lost) {
    editOutcomeUnknown.value = true
    editGeneralError.value = `${EDIT_UNKNOWN_MESSAGE} Lần lưu trước không nhận được phản hồi; nội dung của lần đó được điền sẵn và sẽ được gửi lại đúng như cũ trước.`
  }
}

function openEdit(
  id: string,
  values: { name: string; description?: string | null },
  baseVersion: number,
  createKey: string | null = null,
) {
  endEditAttempt()
  editCreateKey = createKey
  editTargetId.value = id
  editForm.value = { name: values.name, description: values.description ?? '' }
  editBaseVersion.value = baseVersion
  editErrors.value = {}
  editGeneralError.value = null
  editConflictSnapshot.value = null
  editOutcomeUnknown.value = false
  epochChangeBlocked.value = false
  mode.value = 'edit'
}

function cancelEdit() {
  if (editRequestSent.value) return
  leaveEdit()
}

function leaveEdit() {
  endEditAttempt()
  editTargetId.value = null
  mode.value = 'detail'
  editErrors.value = {}
  editGeneralError.value = null
  editConflictSnapshot.value = null
  editOutcomeUnknown.value = false
  epochChangeBlocked.value = false
}

async function submitCreate(): Promise<void> {
  if (createSubmitInFlight.value) return
  createSubmitInFlight.value = true
  const attempt = createAttempt

  try {
    await submitCreateInternal(attempt)
  } finally {
    if (attempt === createAttempt) {
      createSubmitInFlight.value = false
      createRequestSent.value = false
    }
  }
}

async function submitCreateInternal(attempt: number): Promise<void> {
  createErrors.value = {}
  createGeneralError.value = null
  // What the owner submitted: typing during the preflight belongs to a later submit.
  const trimmedName = createForm.value.name.trim()
  const normalizedDescription = createForm.value.description.trim() || null
  const target = Number(createForm.value.target_days)
  const values = { name: trimmedName, description: normalizedDescription, target_days: target }
  const key = commandKeys.challengeCreate(values)
  // Asked before the write check, which can bring a new data epoch.
  const wasUnknown = createOutcomeUnknown || unknownCommands.isUnknown(key)
  /** Why nothing is created now; an earlier try without an answer may have created the challenge all the same. */
  const notCreated = (reason: string, refused = reason) =>
    wasUnknown ? unknownEarlierTry(CREATE_UNKNOWN_MESSAGE, reason) : refused

  // S14-F03: Block submit if epoch changed on dirty draft until rebase
  if (epochChangeBlocked.value) {
    createGeneralError.value = notCreated('Dữ liệu máy chủ đã chuyển chu kỳ mới (epoch). Vui lòng bấm Tải lại dữ liệu mới nhất trước khi tiếp tục.')
    return
  }

  if (!trimmedName) {
    createErrors.value.name = 'Tên challenge không được để trống.'
  }

  if (!Number.isInteger(target) || target < 1 || target > 7) {
    createErrors.value.target_days = 'Mục tiêu số ngày phải là số nguyên từ 1 đến 7.'
  }

  const descriptionProblem = descriptionError(normalizedDescription)
  if (descriptionProblem) {
    createErrors.value.description = descriptionProblem
  }

  if (Object.keys(createErrors.value).length > 0) {
    void focusFirstInvalid('create', createErrors.value)
    return
  }

  const submittedEpoch = account.context?.data_epoch

  // Reconcile account revision, epoch, and write_state before write (AC3, AD-8)
  const writeCheck = await sync.reconcileBeforeWrite()
  // Cancelled or left during the preflight: nothing is sent.
  if (attempt !== createAttempt) return
  if (!writeCheck.allowed) {
    createGeneralError.value = notCreated(writeCheck.reason ?? 'Chưa thể tạo challenge: Ngữ cảnh tài khoản chưa sẵn sàng. Vui lòng thử lại sau.')
    return
  }

  if (account.status !== 'ready' || !account.context) {
    createGeneralError.value = notCreated('Chưa thể tạo challenge: Ngữ cảnh tài khoản chưa sẵn sàng. Vui lòng thử lại sau.')
    return
  }
  if (account.context.write_state !== 'open') {
    createGeneralError.value = notCreated('Chưa thể tạo challenge: Tài khoản đang tạm khóa ghi.')
    return
  }
  if (submittedEpoch !== undefined && account.context.data_epoch !== submittedEpoch) {
    createGeneralError.value = notCreated(EPOCH_CHANGED_MESSAGE, `Challenge chưa được tạo. ${EPOCH_CHANGED_MESSAGE}`)
    return
  }

  const authGeneration = auth.generation
  createRequestSent.value = true

  /** The answer belongs to replaced data or to another session; only the form of this session says so. */
  const dropAnswer = () => {
    if (attempt !== createAttempt || auth.generation !== authGeneration) return
    lostCreateKey = null
    createOutcomeUnknown = false
    createGeneralError.value = EPOCH_RESULT_DROPPED_MESSAGE
  }

  let saved: Challenge
  let createdTarget: number
  /** The create was repeated with its own content; what was typed since then follows as one edit. */
  let edited: boolean
  try {
    const { request, result, accepted } = await unknownCommands.send<CreateChallengeRequest, ChallengeMutationResult>({
      key,
      continues: lostCreateKey,
      content: values,
      submit: createChallenge,
    })
    if (!accepted) {
      dropAnswer()
      return
    }
    saved = result.challenge
    createdTarget = request.target_days
    edited = request.name !== trimmedName || (request.description ?? null) !== normalizedDescription
  } catch (error) {
    if (attempt !== createAttempt) return
    // A lost create that stays unknown is still the one to repeat, whatever is typed since then.
    lostCreateKey = [lostCreateKey, key].find((candidate) => candidate !== null && unknownCommands.isUnknown(candidate)) ?? null
    const refused = !isUnknownOutcome(error)
    createOutcomeUnknown = !refused || lostCreateKey !== null
    createErrors.value = refusedFields(error, ['name', 'description', 'target_days'])
    void focusFirstInvalid('create', createErrors.value)
    if (Object.keys(createErrors.value).length === 0) {
      const reason = apiErrorMessage(error, CHALLENGE_ERROR_TEXTS)
      createGeneralError.value = refused && createOutcomeUnknown ? unknownEarlierTry(CREATE_UNKNOWN_MESSAGE, reason) : reason
    }
    return
  }

  let editFailure: { error: unknown } | null = null
  if (edited) {
    try {
      const update = await sendEdit(saved.id, { name: trimmedName, description: normalizedDescription }, saved.row_version)
      if (!update.accepted) {
        dropAnswer()
        return
      }
      saved = update.result.challenge
    } catch (error) {
      editFailure = { error }
    }
  }

  // The form was left: the new challenge appears in the list, but the screen shown now stays.
  if (attempt !== createAttempt) return
  createdChallenge.value = edited ? saved : null
  createdTargetNotice.value = createdTarget === target ? null : {
    challengeId: saved.id,
    text: `Challenge được tạo với mục tiêu ${createdTarget} ngày/tuần, không phải ${target} ngày/tuần như bạn sửa sau đó. ` +
      'Bạn có thể đặt mục tiêu khác cho tuần sau ở phần “Đổi mục tiêu”.',
  }
  selectedId.value = saved.id
  resetCreateForm()
  if (editFailure) {
    openEdit(saved.id, { name: trimmedName, description: normalizedDescription }, saved.row_version)
    showEditFailure(editFailure.error, 'Challenge đã được tạo')
  } else {
    mode.value = 'detail'
  }
  router.replace({ path: `/challenges/${saved.id}` }).catch(() => {})
}

const FIELD_FALLBACKS = {
  name: 'Tên challenge không hợp lệ: tên phải có từ 1 đến 255 ký tự.',
  description: 'Mô tả không hợp lệ.',
  target_days: 'Mục tiêu số ngày phải là số nguyên từ 1 đến 7.',
} as const

/** The reasons of the refused fields that the form shows; empty when the form has no place for the refusal. */
function refusedFields(error: unknown, fields: ReadonlyArray<keyof typeof FIELD_FALLBACKS>): Record<string, string> {
  const refused: Record<string, string> = {}
  if (!(error instanceof ChallengeApiError) || error.status !== 422) return refused
  for (const field of fields) {
    const messages = error.validation?.errors?.[field]
    if (messages) refused[field] = fieldErrorMessage(messages, FIELD_FALLBACKS[field])
  }
  return refused
}

async function submitEdit(): Promise<void> {
  if (editSubmitInFlight.value) return
  editSubmitInFlight.value = true
  const attempt = editAttempt

  try {
    await submitEditInternal(attempt)
  } finally {
    if (attempt === editAttempt) {
      editSubmitInFlight.value = false
      editRequestSent.value = false
    }
  }
}

async function submitEditInternal(attempt: number): Promise<void> {
  // The edit belongs to the challenge it was started for, whatever the route names now.
  const targetId = editTargetId.value
  if (!targetId || selectedId.value !== targetId) return
  editErrors.value = {}
  editGeneralError.value = null
  /** Why nothing is saved now; an earlier try without an answer may have been saved all the same. */
  const notSaved = (reason: string) =>
    editOutcomeUnknown.value ? unknownEarlierTry(EDIT_UNKNOWN_MESSAGE, reason) : reason

  // S14-F03: Block submit if epoch changed on dirty draft until rebase
  if (epochChangeBlocked.value) {
    editGeneralError.value = notSaved('Dữ liệu máy chủ đã chuyển chu kỳ mới (epoch). Vui lòng bấm Tải lại dữ liệu mới nhất trước khi tiếp tục.')
    return
  }

  // Finding 4: If a conflict was already detected, do not blindly resubmit
  if (editConflictSnapshot.value) {
    editGeneralError.value = 'Dữ liệu đã có xung đột phiên bản. Vui lòng làm mới trang hoặc tải lại dữ liệu mới nhất.'
    return
  }

  const trimmedName = editForm.value.name.trim()
  if (!trimmedName) {
    editErrors.value.name = 'Tên challenge không được để trống.'
  }
  const normalizedDescription = editForm.value.description.trim() || null
  const descriptionProblem = descriptionError(normalizedDescription)
  if (descriptionProblem) {
    editErrors.value.description = descriptionProblem
  }
  if (Object.keys(editErrors.value).length > 0) {
    void focusFirstInvalid('edit', editErrors.value)
    return
  }

  const baseVersion = editBaseVersion.value
  const context = account.context
  if (account.status !== 'ready' || !context) {
    editGeneralError.value = notSaved('Chưa thể lưu thay đổi: Ngữ cảnh tài khoản chưa sẵn sàng. Vui lòng thử lại sau.')
    return
  }
  if (context.write_state !== 'open') {
    editGeneralError.value = notSaved('Chưa thể lưu thay đổi: Tài khoản đang tạm khóa ghi.')
    return
  }

  const authGeneration = auth.generation
  const dataEpoch = context.data_epoch

  // Reconcile account revision, epoch, and write_state before write (AC3, AD-8)
  const writeCheck = await sync.reconcileBeforeWrite()
  // Cancelled or left during the preflight: nothing is sent.
  if (attempt !== editAttempt) return
  if (!writeCheck.allowed) {
    editGeneralError.value = notSaved(writeCheck.reason ?? 'Chưa thể lưu thay đổi: Ngữ cảnh tài khoản chưa sẵn sàng. Vui lòng thử lại sau.')
    return
  }

  const targetStillCurrent =
    auth.sessionOpen &&
    auth.generation === authGeneration &&
    account.status === 'ready' &&
    account.context?.data_epoch === dataEpoch &&
    selectedId.value === targetId &&
    mode.value === 'edit' &&
    editBaseVersion.value === baseVersion &&
    selectedChallenge.value?.id === targetId

  if (!targetStillCurrent) {
    editGeneralError.value = notSaved('Dữ liệu challenge đã thay đổi trong lúc chuẩn bị lưu. Vui lòng mở lại rồi thử lại.')
    return
  }

  editRequestSent.value = true
  let earlierSaved = false
  /** An acknowledged edit is what the next save of this form is based on. */
  const onAcknowledged = ({ challenge }: ChallengeMutationResult) => {
    if (createdChallenge.value?.id === targetId) createdChallenge.value = challenge
    if (attempt !== editAttempt) return
    editCreateKey = null
    earlierSaved = true
    editOutcomeUnknown.value = false
    editBaseVersion.value = challenge.row_version
  }
  try {
    const { accepted } = await sendEdit(
      targetId,
      { name: trimmedName, description: normalizedDescription },
      baseVersion,
      editCreateKey,
      onAcknowledged,
    )
    if (attempt !== editAttempt || auth.generation !== authGeneration) return
    if (accepted) {
      leaveEdit()
    } else {
      editOutcomeUnknown.value = false
      editGeneralError.value = EPOCH_RESULT_DROPPED_MESSAGE
    }
  } catch (error) {
    if (attempt !== editAttempt) return
    showEditFailure(error, earlierSaved ? 'Lần lưu trước đã được ghi nhận' : null)
  }
}

/** Shows why the edit form was not saved. `earlierResult` tells what an earlier request did reach. */
function showEditFailure(error: unknown, earlierResult: string | null): void {
  const refused = !isUnknownOutcome(error)
  const savedBefore = earlierResult && `${earlierResult}, nhưng phần sửa sau đó chưa được lưu.`
  editOutcomeUnknown.value = !refused ||
    (editTargetId.value !== null && unknownCommands.isUnknown(commandKeys.challengeUpdate(editTargetId.value)))
  if (error instanceof ChallengeApiError && error.status === 409 && error.problem?.code === 'version_conflict') {
    // Finding 4: Preserve dirty inputs, do NOT advance editBaseVersion automatically!
    editConflictSnapshot.value = error.problem.current_snapshot ?? null
    // Invalidate in background so challenge list reflects latest server data
    queryClient.invalidateQueries({ queryKey: ['challenges'] })
    return
  }
  editErrors.value = refusedFields(error, ['name', 'description'])
  void focusFirstInvalid('edit', editErrors.value)
  if (Object.keys(editErrors.value).length > 0) {
    editGeneralError.value = savedBefore
    return
  }
  const reason = apiErrorMessage(error, CHALLENGE_ERROR_TEXTS)
  if (!editOutcomeUnknown.value) editGeneralError.value = savedBefore ? `${savedBefore} ${reason}` : reason
  else if (refused) editGeneralError.value = unknownEarlierTry(EDIT_UNKNOWN_MESSAGE, reason)
  else editGeneralError.value = earlierResult ? `${earlierResult}. ${EDIT_UNKNOWN_MESSAGE} Hãy kiểm tra kết nối rồi lưu lại.` : reason
}
</script>

<template>
  <div class="space-y-6">
    <div class="flex flex-wrap items-center justify-between gap-4">
      <div>
        <h2 class="text-2xl font-bold tracking-tight text-slate-900">Quản lý Challenge</h2>
        <p class="text-sm text-slate-600">Theo dõi mục tiêu thói quen linh hoạt N ngày mỗi tuần.</p>
      </div>
      <button
        type="button"
        id="create-challenge-btn"
        class="inline-flex items-center gap-1.5 rounded-lg bg-indigo-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-700"
        @click="startCreate"
      >
        <span>+ Tạo challenge</span>
      </button>
    </div>

    <!-- Global mutation blocked alert if context is not ready or write_state is not open -->
    <div
      v-if="mutationBlockedReason"
      role="alert"
      id="account-status-alert"
      class="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"
    >
      <div class="font-semibold">⚠️ Cảnh báo ngữ cảnh tài khoản</div>
      <p class="mt-1 text-xs leading-relaxed text-amber-800">
        {{ mutationBlockedReason }}
      </p>
    </div>

    <QuarantinedDraftNotice
      v-for="record in oldJournals"
      :key="record.quarantineId"
      kind="journal"
      :label="oldJournalLabel(record)"
      :text="record.text"
      @discard="journalDrafts.discardQuarantined(record.quarantineId)"
    />

    <div class="grid grid-cols-1 gap-6 lg:grid-cols-3">
      <!-- Challenge List Section -->
      <section
        aria-label="Danh sách Challenge"
        class="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-1"
      >
        <div class="flex items-center justify-between border-b border-slate-100 pb-3">
          <div class="flex items-center gap-3">
            <button
              type="button"
              id="active-challenges-tab"
              data-testid="active-challenges-tab"
              :aria-pressed="listFilter === 'active'"
              class="text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-indigo-600"
              :class="listFilter === 'active' ? 'text-indigo-700 font-bold border-b-2 border-indigo-700 pb-0.5' : 'text-slate-500 hover:text-slate-800'"
              @click="listFilter = 'active'"
            >
              Đang theo dõi
            </button>
            <button
              type="button"
              id="archived-challenges-tab"
              data-testid="archived-challenges-tab"
              :aria-pressed="listFilter === 'archived'"
              class="text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-indigo-600"
              :class="listFilter === 'archived' ? 'text-indigo-700 font-bold border-b-2 border-indigo-700 pb-0.5' : 'text-slate-500 hover:text-slate-800'"
              @click="listFilter = 'archived'"
            >
              Đã lưu trữ
            </button>
          </div>
          <span v-if="listFilter === 'active' ? challengesData : archivedData" class="text-xs font-medium text-slate-500">
            {{ listFilter === 'active' ? `${challenges.length} challenge` : `${archivedChallenges.length} challenge` }}
          </span>
        </div>

        <!-- ACTIVE CHALLENGES VIEW -->
        <div v-if="listFilter === 'active'">
          <div v-if="isLoading" class="py-8 text-center text-sm text-slate-500" role="status">
            Đang tải danh sách challenge…
          </div>

          <div v-else-if="(isError || sync.syncStatus === 'error') && challenges.length === 0" class="py-8 text-center text-sm text-rose-700" role="alert">
            <p>Không thể tải danh sách challenge.</p>
            <p v-if="sync.syncError" class="mt-1 text-xs text-rose-600">{{ sync.syncError }}</p>
            <button
              type="button"
              class="mt-2 text-xs font-semibold text-indigo-700 underline hover:text-indigo-900"
              @click="handleSyncRetry"
            >
              Thử lại
            </button>
          </div>

          <div v-else-if="!challengesData" class="py-8 text-center text-sm text-slate-500" role="status">
            {{ isPaused ? 'Đang mất mạng. Danh sách challenge sẽ được tải khi có mạng lại.' : 'Đang tải danh sách challenge…' }}
          </div>

          <div v-else-if="challenges.length === 0" class="py-8 text-center text-sm text-slate-500">
            Chưa có challenge nào. Hãy tạo challenge đầu tiên!
          </div>

          <div v-else>
            <!-- Actionable error banner when background refetch fails but existing data is preserved (AC4) -->
            <div
              v-if="isError || sync.syncStatus === 'error' || sync.syncError"
              role="alert"
              class="mt-2 mb-3 flex items-center justify-between rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800"
            >
              <div>
                <span>Không thể đồng bộ danh sách mới nhất. Dữ liệu hiển thị có thể chưa cập nhật.</span>
                <p v-if="sync.syncError" class="mt-0.5 text-[11px] text-rose-700">{{ sync.syncError }}</p>
              </div>
              <button
                type="button"
                class="ml-2 shrink-0 font-semibold text-rose-900 underline hover:text-rose-950"
                @click="handleSyncRetry"
              >
                Thử lại
              </button>
            </div>

            <ul class="mt-3 divide-y divide-slate-100" role="list">
              <li
                v-for="challenge in challenges"
                :key="challenge.id"
                class="rounded-xl"
              >
                <a
                  :href="challengePath(challenge.id)"
                  :aria-label="`Mở challenge ${challenge.name}`"
                  :aria-current="selectedId === challenge.id && mode !== 'create' ? 'page' : undefined"
                  class="group block rounded-xl p-3 transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-700"
                  :class="{
                    'bg-indigo-50/80 ring-1 ring-indigo-200': selectedId === challenge.id && mode !== 'create',
                  }"
                  @click.exact.prevent="selectChallenge(challenge)"
                  @keydown.enter.exact.prevent="selectChallenge(challenge)"
                >
                  <div class="flex items-start justify-between gap-2">
                    <span class="font-medium text-slate-900 group-hover:text-indigo-700">
                      {{ challenge.name }}
                    </span>
                    <span
                      class="inline-flex shrink-0 items-center rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20"
                    >
                      Đang theo dõi
                    </span>
                  </div>
                  <div class="mt-1 flex items-center justify-between text-xs text-slate-600">
                    <span>Mục tiêu: {{ challenge.target_days }} ngày/tuần</span>
                    <span>Từ {{ challenge.start_date }}</span>
                  </div>
                  <p
                    v-if="challenge.week_progress"
                    class="mt-1 text-xs font-medium text-slate-700"
                    data-testid="challenge-list-progress"
                  >
                    {{ challenge.week_progress.done_days }}/{{ challenge.week_progress.target_days }} ngày tuần này
                  </p>
                </a>
              </li>
            </ul>

            <div class="mt-4 border-t border-slate-100 pt-3">
              <button
                type="button"
                id="archived-challenges-entry-btn"
                data-testid="archived-challenges-entry"
                class="flex w-full items-center justify-between rounded-lg p-2 text-xs font-medium text-slate-600 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-indigo-600"
                @click="listFilter = 'archived'"
              >
                <span>📁 Đã lưu trữ</span>
                <span class="text-slate-400">→</span>
              </button>
            </div>
          </div>
        </div>

        <!-- ARCHIVED CHALLENGES VIEW -->
        <div v-else-if="listFilter === 'archived'">
          <div v-if="isArchivedLoading" class="py-8 text-center text-sm text-slate-500" role="status">
            Đang tải danh sách challenge đã lưu trữ…
          </div>

          <div v-else-if="isArchivedError && archivedChallenges.length === 0" class="py-8 text-center text-sm text-rose-700" role="alert">
            <p>Không thể tải danh sách challenge đã lưu trữ.</p>
            <button
              type="button"
              class="mt-2 text-xs font-semibold text-indigo-700 underline hover:text-indigo-900"
              @click="refetchArchived()"
            >
              Thử lại
            </button>
          </div>

          <div v-else-if="!archivedData" class="py-8 text-center text-sm text-slate-500" role="status">
            {{ isArchivedPaused ? 'Đang mất mạng. Danh sách challenge đã lưu trữ sẽ được tải khi có mạng lại.' : 'Đang tải danh sách challenge đã lưu trữ…' }}
          </div>

          <div v-else-if="archivedChallenges.length === 0" class="py-8 text-center text-sm text-slate-500" data-testid="archived-empty-state">
            <p id="archived-empty-message">Chưa có challenge đã lưu trữ.</p>
            <button
              type="button"
              id="back-to-active-btn"
              class="mt-2 text-xs font-semibold text-indigo-700 underline hover:text-indigo-900"
              @click="listFilter = 'active'"
            >
              Quay lại đang hoạt động
            </button>
          </div>

          <div v-else>
            <div
              v-if="isArchivedError"
              role="alert"
              data-testid="archived-stale-alert"
              class="mt-2 mb-3 flex items-center justify-between rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800"
            >
              <span>Không thể đồng bộ danh sách đã lưu trữ mới nhất. Dữ liệu hiển thị có thể chưa cập nhật.</span>
              <button
                type="button"
                class="ml-2 shrink-0 font-semibold text-rose-900 underline hover:text-rose-950"
                @click="refetchArchived()"
              >
                Thử lại
              </button>
            </div>

            <ul class="mt-3 divide-y divide-slate-100" role="list" data-testid="archived-challenge-list">
              <li
                v-for="challenge in archivedChallenges"
                :key="challenge.id"
                class="rounded-xl"
              >
                <a
                  :href="challengePath(challenge.id)"
                  :aria-label="`Mở challenge ${challenge.name}`"
                  :aria-current="selectedId === challenge.id && mode !== 'create' ? 'page' : undefined"
                  class="group block rounded-xl p-3 transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-700"
                  :class="{
                    'bg-indigo-50/80 ring-1 ring-indigo-200': selectedId === challenge.id && mode !== 'create',
                  }"
                  @click.exact.prevent="selectChallenge(challenge)"
                  @keydown.enter.exact.prevent="selectChallenge(challenge)"
                >
                  <div class="flex items-start justify-between gap-2">
                    <span class="font-medium text-slate-900 group-hover:text-indigo-700">
                      {{ challenge.name }}
                    </span>
                    <span
                      class="inline-flex shrink-0 items-center rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600 ring-1 ring-inset ring-slate-500/20"
                    >
                      Đã lưu trữ
                    </span>
                  </div>
                  <div class="mt-1 flex items-center justify-between text-xs text-slate-600">
                    <span>Mục tiêu: {{ challenge.target_days }} ngày/tuần</span>
                    <span>Từ {{ challenge.start_date }}</span>
                  </div>
                  <div class="mt-0.5 text-[11px] text-slate-600">
                    Lưu trữ ngày {{ challenge.archived_on }}
                  </div>
                </a>
              </li>
            </ul>

            <div class="mt-4 border-t border-slate-100 pt-3">
              <button
                type="button"
                class="text-xs font-medium text-indigo-700 hover:text-indigo-900 underline"
                @click="listFilter = 'active'"
              >
                ← Quay lại đang hoạt động
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- Detail / Form Pane -->
      <section
        ref="detailSection"
        aria-label="Chi tiết hoặc chỉnh sửa Challenge"
        class="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-2"
      >
        <p
          v-if="mode !== 'create' && createdTargetNotice && createdTargetNotice.challengeId === selectedId"
          id="created-target-notice"
          role="status"
          class="mb-5 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
        >
          {{ createdTargetNotice.text }}
        </p>

        <!-- CREATE FORM -->
        <div v-if="mode === 'create'" class="space-y-5">
          <div class="border-b border-slate-100 pb-3">
            <h3 tabindex="-1" class="text-lg font-semibold text-slate-900 focus:outline-none">Tạo challenge mới</h3>
            <p class="text-sm text-slate-500">
              Thiết lập mục tiêu thực hiện N ngày mỗi tuần. Ngày bắt đầu là ngày tài khoản hôm nay.
            </p>
          </div>

          <div
            v-if="createGeneralError"
            role="alert"
            class="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"
          >
            {{ createGeneralError }}
          </div>

          <!-- Epoch change warning banner (S14-F03) -->
          <div
            v-if="epochChangeBlocked"
            role="alert"
            id="create-epoch-alert"
            class="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"
          >
            <div class="font-semibold">⚠️ Chu kỳ dữ liệu đã được cập nhật từ máy chủ (Epoch mới)</div>
            <p class="mt-1 text-xs leading-relaxed text-amber-800">
              Nội dung bạn đang soạn thảo vẫn được giữ nguyên. Để bảo đảm tính nhất quán dữ liệu, vui lòng bấm Tải lại dữ liệu mới nhất trước khi tiếp tục.
            </p>
            <div class="mt-3">
              <button
                type="button"
                id="create-epoch-rebase-btn"
                class="rounded-lg border border-amber-400 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                @click="rebaseOnEpochChange"
              >
                Tải lại dữ liệu mới nhất
              </button>
            </div>
          </div>

          <form novalidate class="space-y-4" @submit.prevent="submitCreate">
            <div>
              <label for="create-name" class="block text-sm font-medium text-slate-700">
                Tên challenge <span class="text-rose-600">*</span>
              </label>
              <input
                id="create-name"
                v-model="createForm.name"
                type="text"
                name="name"
                required
                :aria-invalid="createErrors.name ? 'true' : 'false'"
                :aria-describedby="createErrors.name ? 'create-name-error' : undefined"
                class="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                :class="{ 'border-rose-500 focus:border-rose-500 focus:ring-rose-500': createErrors.name }"
                placeholder="Ví dụ: Chạy bộ, Học tiếng Anh, Đọc sách..."
              />
              <p
                v-if="createErrors.name"
                id="create-name-error"
                role="alert"
                class="mt-1 text-xs font-medium text-rose-600"
              >
                {{ createErrors.name }}
              </p>
            </div>

            <div>
              <label for="create-description" class="block text-sm font-medium text-slate-700">
                Mô tả <span class="text-xs text-slate-600">(tùy chọn)</span>
              </label>
              <textarea
                id="create-description"
                v-model="createForm.description"
                name="description"
                rows="3"
                :aria-invalid="createErrors.description ? 'true' : 'false'"
                :aria-describedby="createErrors.description ? 'create-description-error' : undefined"
                class="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                :class="{ 'border-rose-500 focus:border-rose-500 focus:ring-rose-500': createErrors.description }"
                placeholder="Ghi chú thêm về mục tiêu, thời gian hoặc lưu ý..."
              ></textarea>
              <p
                v-if="createErrors.description"
                id="create-description-error"
                role="alert"
                class="mt-1 text-xs font-medium text-rose-600"
              >
                {{ createErrors.description }}
              </p>
            </div>

            <div>
              <label for="create-target" class="block text-sm font-medium text-slate-700">
                Mục tiêu số ngày mỗi tuần <span class="text-rose-600">*</span>
              </label>
              <input
                id="create-target"
                v-model.number="createForm.target_days"
                type="number"
                name="target_days"
                min="1"
                max="7"
                step="1"
                required
                :aria-invalid="createErrors.target_days ? 'true' : 'false'"
                :aria-describedby="createErrors.target_days ? 'create-target-error' : undefined"
                class="mt-1 block w-36 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                :class="{ 'border-rose-500 focus:border-rose-500 focus:ring-rose-500': createErrors.target_days }"
              />
              <p class="mt-1 text-xs text-slate-500">Chọn số ngày nguyên từ 1 đến 7 ngày/tuần.</p>
              <p
                v-if="createErrors.target_days"
                id="create-target-error"
                role="alert"
                class="mt-1 text-xs font-medium text-rose-600"
              >
                {{ createErrors.target_days }}
              </p>
            </div>

            <div class="rounded-lg bg-slate-50 p-3">
              <span class="block text-xs font-semibold text-slate-600 uppercase tracking-wider">
                Ngày bắt đầu
              </span>
              <p class="mt-0.5 text-sm font-medium text-slate-900" id="create-start-date-display">
                {{ account.context?.account_date || 'Hôm nay theo tài khoản' }}
              </p>
              <p class="mt-1 text-xs text-slate-500">
                Ngày bắt đầu được cố định theo ngày hôm nay của tài khoản. Bạn không cần chọn thứ cố định trong tuần.
              </p>
            </div>

            <div class="flex items-center justify-end gap-3 pt-3">
              <button
                type="button"
                id="create-cancel-btn"
                :disabled="createRequestSent"
                class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-indigo-600"
                @click="cancelCreate"
              >
                Hủy
              </button>
              <button
                type="submit"
                id="create-submit-btn"
                :disabled="createSubmitInFlight || isMutationBlocked || epochChangeBlocked"
                class="inline-flex items-center rounded-lg bg-indigo-700 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-800 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-indigo-600"
              >
                {{ createRequestSent ? 'Đang tạo…' : 'Tạo challenge' }}
              </button>
            </div>
          </form>
        </div>

        <!-- EDIT FORM -->
        <div v-else-if="mode === 'edit' && selectedChallenge" class="space-y-5">
          <div class="border-b border-slate-100 pb-3">
            <h3 class="text-lg font-semibold text-slate-900">Chỉnh sửa thông tin challenge</h3>
            <p class="text-sm text-slate-500">
              Bạn có thể sửa tên và mô tả. Ngày bắt đầu không thể thay đổi; mục tiêu được đổi ở trang chi tiết.
            </p>
          </div>

          <!-- Epoch change warning banner (S14-F03) -->
          <div
            v-if="epochChangeBlocked"
            role="alert"
            id="edit-epoch-alert"
            class="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"
          >
            <div class="font-semibold">⚠️ Chu kỳ dữ liệu đã được cập nhật từ máy chủ (Epoch mới)</div>
            <p class="mt-1 text-xs leading-relaxed text-amber-800">
              Nội dung bạn đang soạn thảo vẫn được giữ nguyên. Để tránh xung đột phiên bản, vui lòng bấm Tải lại dữ liệu mới nhất để cập nhật phiên bản cơ sở.
            </p>
            <div class="mt-3">
              <button
                type="button"
                id="edit-epoch-rebase-btn"
                class="rounded-lg border border-amber-400 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                @click="rebaseOnEpochChange"
              >
                Tải lại dữ liệu mới nhất
              </button>
            </div>
          </div>

          <!-- Conflict Warning Banner (Finding 4: Preserves dirty inputs, does not invite blind resubmit) -->
          <div
            v-if="editConflictSnapshot"
            role="alert"
            id="conflict-alert"
            class="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"
          >
            <div class="font-semibold">⚠️ Dữ liệu đã được cập nhật từ thiết bị khác</div>
            <p class="mt-1 text-xs leading-relaxed text-amber-800">
              Bản lưu mới nhất trên máy chủ: Tên: “<strong>{{ editConflictSnapshot.name }}</strong
              >”{{ editConflictSnapshot.description ? `, Mô tả: “${editConflictSnapshot.description}”` : '' }} (Phiên bản {{ editConflictSnapshot.row_version }}).
              Dữ liệu bạn vừa nhập vẫn được giữ nguyên để bạn tham khảo. Để tránh ghi đè dữ liệu mới hơn, vui lòng hủy để xem và chỉnh sửa từ bản mới nhất.
            </p>
            <div class="mt-3 flex gap-2">
              <button
                type="button"
                id="conflict-cancel-btn"
                class="rounded-lg border border-amber-400 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                @click="cancelEdit"
              >
                Hủy và xem bản mới nhất
              </button>
            </div>
          </div>

          <!-- Non-destructive remote update notice: preserves dirty draft while informing user -->
          <div
            v-if="selectedChallenge && selectedChallenge.row_version > editBaseVersion && !editConflictSnapshot && !editOutcomeUnknown"
            role="status"
            class="rounded-xl border border-sky-300 bg-sky-50 p-3 text-xs text-sky-900"
          >
            Thông báo: Dữ liệu của challenge này vừa được cập nhật ở thiết bị khác (phiên bản {{ selectedChallenge.row_version }}). Nội dung bạn đang soạn thảo vẫn được giữ nguyên.
          </div>

          <div
            v-if="editGeneralError"
            role="alert"
            class="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"
          >
            {{ editGeneralError }}
          </div>

          <form novalidate class="space-y-4" @submit.prevent="submitEdit">
            <div>
              <label for="edit-name" class="block text-sm font-medium text-slate-700">
                Tên challenge <span class="text-rose-600">*</span>
              </label>
              <input
                id="edit-name"
                v-model="editForm.name"
                type="text"
                name="name"
                required
                :aria-invalid="editErrors.name ? 'true' : 'false'"
                :aria-describedby="editErrors.name ? 'edit-name-error' : undefined"
                class="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                :class="{ 'border-rose-500 focus:border-rose-500 focus:ring-rose-500': editErrors.name }"
              />
              <p
                v-if="editErrors.name"
                id="edit-name-error"
                role="alert"
                class="mt-1 text-xs font-medium text-rose-600"
              >
                {{ editErrors.name }}
              </p>
            </div>

            <div>
              <label for="edit-description" class="block text-sm font-medium text-slate-700">
                Mô tả <span class="text-xs text-slate-600">(tùy chọn)</span>
              </label>
              <textarea
                id="edit-description"
                v-model="editForm.description"
                name="description"
                rows="3"
                :aria-invalid="editErrors.description ? 'true' : 'false'"
                :aria-describedby="editErrors.description ? 'edit-description-error' : undefined"
                class="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                :class="{ 'border-rose-500 focus:border-rose-500 focus:ring-rose-500': editErrors.description }"
              ></textarea>
              <p
                v-if="editErrors.description"
                id="edit-description-error"
                role="alert"
                class="mt-1 text-xs font-medium text-rose-600"
              >
                {{ editErrors.description }}
              </p>
            </div>

            <!-- Read-only invariant attributes -->
            <div class="grid grid-cols-2 gap-4 rounded-lg bg-slate-50 p-3">
              <div>
                <span class="block text-xs font-medium text-slate-500">Mục tiêu hiện tại</span>
                <p class="mt-0.5 text-sm font-semibold text-slate-800">
                  {{ selectedChallenge.target_days }} ngày/tuần
                </p>
              </div>
              <div>
                <span class="block text-xs font-medium text-slate-500">Ngày bắt đầu</span>
                <p class="mt-0.5 text-sm font-semibold text-slate-800">
                  {{ selectedChallenge.start_date }}
                </p>
              </div>
              <p class="col-span-2 text-xs text-slate-500">
                Ngày bắt đầu được bảo toàn; mục tiêu tuần không thể chỉnh sửa tại đây.
              </p>
            </div>

            <div class="flex items-center justify-end gap-3 pt-3">
              <button
                type="button"
                id="edit-cancel-btn"
                :disabled="editRequestSent"
                class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-indigo-600"
                @click="cancelEdit"
              >
                Hủy
              </button>
              <button
                type="submit"
                id="edit-submit-btn"
                :disabled="editSubmitInFlight || isMutationBlocked || !!editConflictSnapshot || epochChangeBlocked"
                class="inline-flex items-center rounded-lg bg-indigo-700 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-800 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-indigo-600"
              >
                {{ editRequestSent ? 'Đang lưu…' : 'Lưu thay đổi' }}
              </button>
            </div>
          </form>
        </div>

        <!-- DETAIL VIEW -->
        <div v-else-if="mode === 'detail' && selectedChallenge" class="space-y-6">
          <div class="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <div class="flex items-center gap-2.5">
                <h3 tabindex="-1" class="text-xl font-bold text-slate-900 focus:outline-none" id="challenge-detail-name">
                  {{ selectedChallenge.name }}
                </h3>
                <span
                  v-if="selectedChallenge.archived_on"
                  id="challenge-detail-archived-label"
                  data-testid="challenge-archived-label"
                  class="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 ring-1 ring-inset ring-slate-600/20"
                >
                  Đã lưu trữ ngày {{ selectedChallenge.archived_on }}
                </span>
                <span
                  v-else
                  class="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20"
                >
                  Đang theo dõi
                </span>
              </div>
              <p class="mt-1 text-sm text-slate-500">Mã định danh: {{ selectedChallenge.id }}</p>
            </div>
            <div v-if="!selectedChallenge.archived_on" class="flex items-center gap-2">
              <button
                type="button"
                id="edit-challenge-btn"
                class="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-indigo-600"
                @click="startEdit"
              >
                Chỉnh sửa
              </button>
              <button
                type="button"
                id="archive-challenge-btn"
                data-testid="archive-challenge-btn"
                class="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-rose-700 shadow-sm hover:bg-rose-50 focus-visible:outline-2 focus-visible:outline-rose-600"
                @click="openArchiveDialog"
              >
                Lưu trữ
              </button>
            </div>
          </div>

          <!-- Archive error alert if any -->
          <div
            v-if="archiveGeneralError"
            role="alert"
            id="archive-general-error"
            data-testid="archive-general-error"
            class="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"
          >
            {{ archiveGeneralError }}
          </div>

          <dl class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div class="rounded-xl border border-slate-100 bg-slate-50/50 p-4">
              <dt class="text-xs font-semibold text-slate-500 uppercase tracking-wider">Mục tiêu số ngày</dt>
              <dd class="mt-1 text-lg font-bold text-indigo-700" id="challenge-detail-target">
                {{ selectedChallenge.target_days }} ngày / tuần
              </dd>
            </div>

            <div class="rounded-xl border border-slate-100 bg-slate-50/50 p-4">
              <dt class="text-xs font-semibold text-slate-500 uppercase tracking-wider">Ngày bắt đầu</dt>
              <dd class="mt-1 text-lg font-bold text-slate-900" id="challenge-detail-start-date">
                {{ selectedChallenge.start_date }}
              </dd>
            </div>

            <div class="col-span-full rounded-xl border border-slate-100 bg-slate-50/50 p-4">
              <dt class="text-xs font-semibold text-slate-500 uppercase tracking-wider">Mô tả</dt>
              <dd class="mt-1 text-sm text-slate-700 whitespace-pre-line" id="challenge-detail-description">
                {{ selectedChallenge.description || 'Không có mô tả.' }}
              </dd>
            </div>
          </dl>

          <ChallengeTargetEditor
            v-if="account.context && !selectedChallenge.archived_on"
            :key="`target-${selectedChallenge.id}`"
            :challenge-id="selectedChallenge.id"
            :base-version="selectedChallenge.row_version"
          />

          <ChallengeProgressSummary
            v-if="account.context"
            :key="`summary-${selectedChallenge.id}`"
            :challenge-id="selectedChallenge.id"
          />

          <ChallengeWeekHistory
            v-if="account.context"
            ref="weekHistory"
            :key="selectedChallenge.id"
            :challenge-id="selectedChallenge.id"
            :challenge-name="selectedChallenge.name"
            :account-date="account.context.account_date"
            :initial-week-start="account.context.week.start_date"
          >
            <template #journal="{ date }">
              <ChallengeJournalEditor :challenge-id="selectedChallenge.id" :local-date="date" />
            </template>
          </ChallengeWeekHistory>
        </div>

        <!-- SELECTED, BUT NOT AVAILABLE -->
        <div v-else-if="missingDetail === 'error'" class="py-16 text-center text-sm text-rose-700" role="alert">
          <p>Không thể tải challenge này.</p>
          <button
            type="button"
            data-testid="challenge-detail-retry"
            class="mt-2 font-semibold text-indigo-700 underline hover:text-indigo-900"
            @click="retryDetail"
          >
            Thử lại
          </button>
        </div>
        <p v-else-if="missingDetail" class="py-16 text-center text-sm text-slate-500" role="status">
          <template v-if="missingDetail === 'loading'">Đang tải challenge…</template>
          <template v-else-if="missingDetail === 'offline'">Đang mất mạng. Challenge sẽ được tải khi có mạng lại.</template>
          <template v-else>Không tìm thấy challenge này.</template>
        </p>

        <!-- EMPTY STATE (Nothing selected) -->
        <div v-else class="flex flex-col items-center justify-center py-16 text-center">
          <div class="rounded-full bg-slate-100 p-3 text-slate-400">
            <svg class="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"
              />
            </svg>
          </div>
          <h4 class="mt-3 text-sm font-semibold text-slate-900">Chưa chọn challenge</h4>
          <p class="mt-1 text-xs text-slate-500">
            Chọn một challenge từ danh sách bên trái hoặc tạo challenge mới.
          </p>
        </div>
      </section>
    </div>

    <!-- Archive Confirmation Dialog -->
    <ChallengeArchiveDialog
      v-if="archiveTarget"
      ref="archiveDialog"
      :open="true"
      :challenge-id="archiveTarget.id"
      :challenge-name="archiveTarget.name"
      :account-date="account.context?.account_date || ''"
      :base-version="archiveTarget.rowVersion"
      @close="closeArchiveDialog"
      @success="handleArchiveSuccess"
      @error="handleArchiveError"
    />
  </div>
</template>
