// Render wake-up coordinator.
// Shows a single overlay when the FastAPI backend is cold starting.
// Wraps backend-dependent operations so that when a request fails with a
// cold-start-shaped error, we poll /api/v1/health until the service is
// available and then run the queued action once.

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

const SLOW_THRESHOLD_MS = 60_000
const POLL_INTERVAL_MS = 3_000
const HEALTH_TIMEOUT_MS = 8_000
const FAILED_AFTER_ATTEMPTS = 60 // ~3 minutes before offering manual retry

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
let slowTimer: ReturnType<typeof setTimeout> | null = null
let knownHealthy = false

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

function clearTimers() {
  if (poller) {
    clearTimeout(poller)
    poller = null
  }
  if (slowTimer) {
    clearTimeout(slowTimer)
    slowTimer = null
  }
}

async function healthCheck(): Promise<boolean> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS)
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
  if (state.status !== 'waking' && state.status !== 'slow' && state.status !== 'failed') return
  const online = typeof navigator === 'undefined' ? true : navigator.onLine
  if (!online) {
    setState({ status: 'offline', attempts: state.attempts + 1 })
    poller = setTimeout(pollLoop, POLL_INTERVAL_MS)
    return
  }
  const ok = await healthCheck()
  if (ok) {
    knownHealthy = true
    clearTimers()
    setState({ visible: false, status: 'idle', startedAt: null, attempts: 0 })
    resolveWaiters()
    return
  }
  const attempts = state.attempts + 1
  let nextStatus: WakeUpStatus = state.status
  if (attempts >= FAILED_AFTER_ATTEMPTS) nextStatus = 'failed'
  else if (state.startedAt && performance.now() - state.startedAt >= SLOW_THRESHOLD_MS) nextStatus = 'slow'
  else nextStatus = 'waking'
  setState({ attempts, status: nextStatus })
  if (nextStatus !== 'failed') {
    poller = setTimeout(pollLoop, POLL_INTERVAL_MS)
  }
}

function startWaking() {
  knownHealthy = false
  if (state.visible && state.status !== 'idle') return
  clearTimers()
  setState({ visible: true, status: 'waking', startedAt: performance.now(), attempts: 0 })
  slowTimer = setTimeout(() => {
    if (state.status === 'waking') setState({ status: 'slow' })
  }, SLOW_THRESHOLD_MS)
  poller = setTimeout(pollLoop, 0)
}

// User dismissed. Cancel pending queued actions; don't mark backend healthy.
export function closeWakeUp() {
  clearTimers()
  const err = new Error('Wake-up dismissed by user')
  ;(err as Error & { code?: string }).code = 'WAKE_UP_DISMISSED'
  setState({ visible: false, status: 'idle', startedAt: null, attempts: 0 })
  rejectWaiters(err)
  // force the next backend call to probe again
  knownHealthy = false
}

// User clicked "Try again" from failed state.
export function retryWakeUp() {
  if (state.status !== 'failed' && state.status !== 'offline') return
  clearTimers()
  setState({ status: 'waking', attempts: 0, startedAt: performance.now() })
  slowTimer = setTimeout(() => {
    if (state.status === 'waking') setState({ status: 'slow' })
  }, SLOW_THRESHOLD_MS)
  poller = setTimeout(pollLoop, 0)
}

function waitForReady(): Promise<void> {
  return new Promise((resolve, reject) => {
    waiters.push(resolve)
    rejecters.push(reject)
  })
}

export function isColdStartError(err: unknown): boolean {
  if (!err) return false
  if (err instanceof TypeError) return true // network failure in fetch
  const anyErr = err as { name?: string; status?: number; message?: string }
  if (anyErr.name === 'AbortError') return false
  if (typeof anyErr.status === 'number') {
    if (anyErr.status === 502 || anyErr.status === 503 || anyErr.status === 504) return true
    return false
  }
  if (typeof anyErr.message === 'string') {
    const m = anyErr.message.toLowerCase()
    if (m.includes('cannot reach') || m.includes('unable to connect') || m.includes('failed to fetch') || m.includes('networkerror'))
      return true
  }
  return false
}

// Wraps an async operation. If it throws a cold-start error, show the
// overlay, poll health, then retry once. If the backend is already known to
// be cold-starting, wait for health before running at all.
export async function withWakeUp<T>(op: () => Promise<T>): Promise<T> {
  if (state.visible && state.status !== 'idle') {
    await waitForReady()
    return op()
  }
  try {
    const result = await op()
    knownHealthy = true
    return result
  } catch (err) {
    if (!isColdStartError(err)) throw err
    startWaking()
    await waitForReady()
    return op()
  }
}

export function isBackendKnownHealthy(): boolean {
  return knownHealthy
}
