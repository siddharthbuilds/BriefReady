// Render wake-up coordinator.
// Shows a single overlay when a backend call is slow (Render typically
// holds the request open while the service cold-starts) or when a call
// fails with a cold-start-shaped error. In the error case we poll
// /api/v1/health and retry the queued action once it recovers.

export const WAKE_UP_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000'

export type WakeUpStatus =
  | 'idle'
  | 'waking'
  | 'slow'
  | 'offline'
  | 'failed'

export interface WakeUpState {
  visible: boolean
  status: WakeUpStatus
  startedAt: number | null
  attempts: number
}

type Listener = (state: WakeUpState) => void

const SLOW_RESPONSE_THRESHOLD_MS = 2_500  // show overlay if a call hasn't replied this fast
const SLOW_COPY_THRESHOLD_MS = 60_000     // switch to "taking longer than usual" copy
const POLL_INTERVAL_MS = 3_000
const HEALTH_TIMEOUT_MS = 8_000
const FAILED_AFTER_ATTEMPTS = 60          // ~3 min before offering manual retry

let state: WakeUpState = {
  visible: false,
  status: 'idle',
  startedAt: null,
  attempts: 0,
}
const listeners = new Set<Listener>()
let waiters: Array<() => void> = []
let rejecters: Array<(reason: unknown) => void> = []
let poller: ReturnType<typeof setTimeout> | null = null
let slowCopyTimer: ReturnType<typeof setTimeout> | null = null
let inflight = 0
let knownHealthy = false
let pollingHealth = false

function emit() {
  for (const l of listeners) l(state)
}

function setState(patch: Partial<WakeUpState>) {
  state = { ...state, ...patch }
  emit()
}

export function subscribeWakeUp(listener: Listener): () => void {
  listeners.add(listener)
  listener(state)
  return () => {
    listeners.delete(listener)
  }
}

export function getWakeUpState(): WakeUpState {
  return state
}

function clearPollers() {
  if (poller) {
    clearTimeout(poller)
    poller = null
  }
  if (slowCopyTimer) {
    clearTimeout(slowCopyTimer)
    slowCopyTimer = null
  }
  pollingHealth = false
}

async function healthCheck(timeoutMs = HEALTH_TIMEOUT_MS): Promise<boolean> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(`${WAKE_UP_BASE_URL}/api/v1/health`, {
      method: 'GET',
      cache: 'no-store',
      credentials: 'omit',
      signal: controller.signal,
    })
    if (!response.ok) return false
    const body = (await response.json().catch(() => null)) as { status?: string } | null
    return body?.status === 'ok'
  } catch {
    return false
  } finally {
    clearTimeout(timeout)
  }
}

function resolveWaiters() {
  const toResolve = waiters
  waiters = []
  rejecters = []
  for (const w of toResolve) w()
}

function rejectWaiters(reason: unknown) {
  const toReject = rejecters
  waiters = []
  rejecters = []
  for (const r of toReject) r(reason)
}

async function pollLoop() {
  if (!pollingHealth) return
  const online = typeof navigator === 'undefined' ? true : navigator.onLine
  if (!online) {
    setState({ status: 'offline', attempts: state.attempts + 1 })
    poller = setTimeout(pollLoop, POLL_INTERVAL_MS)
    return
  }
  const ok = await healthCheck()
  if (!pollingHealth) return
  if (ok) {
    knownHealthy = true
    clearPollers()
    setState({ visible: false, status: 'idle', startedAt: null, attempts: 0 })
    resolveWaiters()
    return
  }
  const attempts = state.attempts + 1
  let nextStatus: WakeUpStatus = state.status
  if (attempts >= FAILED_AFTER_ATTEMPTS) nextStatus = 'failed'
  else if (state.startedAt && performance.now() - state.startedAt >= SLOW_COPY_THRESHOLD_MS) nextStatus = 'slow'
  else nextStatus = 'waking'
  setState({ attempts, status: nextStatus })
  if (nextStatus !== 'failed') {
    poller = setTimeout(pollLoop, POLL_INTERVAL_MS)
  }
}

function ensureOverlayVisible() {
  if (state.visible) return
  setState({ visible: true, status: 'waking', startedAt: performance.now(), attempts: 0 })
  if (slowCopyTimer) clearTimeout(slowCopyTimer)
  slowCopyTimer = setTimeout(() => {
    if (state.visible && (state.status === 'waking' || state.status === 'slow')) {
      setState({ status: 'slow' })
    }
  }, SLOW_COPY_THRESHOLD_MS)
}

function hideOverlayIfQuiet() {
  if (inflight > 0 || pollingHealth) return
  if (!state.visible) return
  clearPollers()
  setState({ visible: false, status: 'idle', startedAt: null, attempts: 0 })
}

function startHealthPolling() {
  if (pollingHealth) return
  pollingHealth = true
  ensureOverlayVisible()
  poller = setTimeout(pollLoop, 0)
}

export function closeWakeUp() {
  const err = new Error('Wake-up dismissed by user')
  ;(err as Error & { code?: string }).code = 'WAKE_UP_DISMISSED'
  clearPollers()
  setState({ visible: false, status: 'idle', startedAt: null, attempts: 0 })
  rejectWaiters(err)
  knownHealthy = false
}

export function retryWakeUp() {
  if (state.status !== 'failed' && state.status !== 'offline') return
  clearPollers()
  setState({ status: 'waking', attempts: 0, startedAt: performance.now() })
  slowCopyTimer = setTimeout(() => {
    if (state.visible && state.status === 'waking') setState({ status: 'slow' })
  }, SLOW_COPY_THRESHOLD_MS)
  startHealthPolling()
}

export async function waitForAnalysisBackend(): Promise<void> {
  if (!pollingHealth && await healthCheck(SLOW_RESPONSE_THRESHOLD_MS)) return
  startHealthPolling()
  await waitForReady()
}

function waitForReady(): Promise<void> {
  return new Promise((resolve, reject) => {
    waiters.push(resolve)
    rejecters.push(reject)
  })
}

export function isColdStartError(err: unknown): boolean {
  if (!err) return false
  if (err instanceof TypeError) return true
  const anyErr = err as { name?: string; status?: number; message?: string }
  if (anyErr.name === 'AbortError') return false
  if (typeof anyErr.status === 'number') {
    if (anyErr.status === 502 || anyErr.status === 503 || anyErr.status === 504) return true
    return false
  }
  if (typeof anyErr.message === 'string') {
    const m = anyErr.message.toLowerCase()
    if (
      m.includes('cannot reach') ||
      m.includes('unable to connect') ||
      m.includes('failed to fetch') ||
      m.includes('networkerror') ||
      m.includes('load failed')
    ) return true
  }
  return false
}

// Wraps an async backend operation. The overlay appears when the call is
// slow to respond, and also when it fails with a cold-start error (then we
// poll /api/v1/health and retry the call once service recovers).
export async function withWakeUp<T>(
  op: () => Promise<T>,
  { showOnDelay = true } = {},
): Promise<T> {
  // If a cold-start recovery is already in flight, wait for it first.
  if (pollingHealth) {
    await waitForReady()
  }

  inflight += 1
  const slowTimer = showOnDelay
    ? setTimeout(ensureOverlayVisible, SLOW_RESPONSE_THRESHOLD_MS)
    : undefined

  try {
    const result = await op()
    knownHealthy = true
    clearTimeout(slowTimer)
    inflight -= 1
    hideOverlayIfQuiet()
    return result
  } catch (err) {
    clearTimeout(slowTimer)
    inflight -= 1
    if (isColdStartError(err)) {
      startHealthPolling()
      await waitForReady()
      return op()
    }
    hideOverlayIfQuiet()
    throw err
  }
}

export function isBackendKnownHealthy(): boolean {
  return knownHealthy
}
