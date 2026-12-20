import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Server, X } from 'lucide-react'
import { closeWakeUp, retryWakeUp, subscribeWakeUp, type WakeUpState } from '../lib/wakeUp'
import './wake-up-overlay.css'

function statusLine(status: WakeUpState['status']): string {
  switch (status) {
    case 'waking':
      return 'Connecting to the service…'
    case 'slow':
      return 'Still connecting. This is taking longer than usual.'
    case 'offline':
      return 'You appear to be offline. We’ll retry once you reconnect.'
    case 'failed':
      return 'We couldn’t reach the service. You can try again.'
    default:
      return 'Connecting to the service…'
  }
}

function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const mins = Math.floor(seconds / 60)
  const secs = seconds % 60
  return mins > 0 ? `${mins}m ${secs.toString().padStart(2, '0')}s` : `${secs}s`
}

export function WakeUpOverlay() {
  const [state, setState] = useState<WakeUpState>({
    visible: false, status: 'idle', startedAt: null, attempts: 0,
  })
  const [elapsed, setElapsed] = useState(0)
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => subscribeWakeUp(setState), [])

  useEffect(() => {
    if (!state.visible || state.startedAt == null) return
    const id = setInterval(() => {
      setElapsed(performance.now() - (state.startedAt ?? performance.now()))
    }, 500)
    setElapsed(performance.now() - state.startedAt)
    return () => clearInterval(id)
  }, [state.visible, state.startedAt])

  useEffect(() => {
    if (!state.visible) return
    const previousHtml = document.documentElement.style.overflow
    const previousBody = document.body.style.overflow
    document.documentElement.style.overflow = 'hidden'
    document.body.style.overflow = 'hidden'
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        closeWakeUp()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.documentElement.style.overflow = previousHtml
      document.body.style.overflow = previousBody
      window.removeEventListener('keydown', onKey)
    }
  }, [state.visible])

  if (!state.visible) return null

  const canRetry = state.status === 'failed' || state.status === 'offline'

  return createPortal(
    <div className="wakeup-overlay" role="dialog" aria-modal="true" aria-labelledby="wakeup-title" aria-describedby="wakeup-desc">
      <div className="wakeup-backdrop" aria-hidden="true" />
      <div className="wakeup-card">
        <button
          ref={closeRef}
          type="button"
          className="wakeup-close"
          aria-label="Close and keep browsing"
          onClick={closeWakeUp}
        >
          <X size={18} />
        </button>
        <div className="wakeup-illustration" aria-hidden="true">
          <div className="wakeup-illo-pulse" />
          <div className="wakeup-illo-icon">
            <Server size={32} />
          </div>
        </div>
        <h2 id="wakeup-title" className="wakeup-title">Getting BriefReady ready</h2>
        <p id="wakeup-desc" className="wakeup-body">
          Render is starting our service again after a quiet period. This usually takes about 50 seconds. We’ll continue as soon as it responds.
        </p>
        <div className="wakeup-track" aria-hidden="true">
          <div className="wakeup-track-fill" />
        </div>
        <div className="wakeup-status" role="status" aria-live="polite">
          <span className="wakeup-status-dot" aria-hidden="true" />
          <span>{statusLine(state.status)}</span>
          {state.startedAt != null && (
            <span className="wakeup-elapsed"> · {formatElapsed(elapsed)}</span>
          )}
        </div>
        <div className="wakeup-actions">
          {canRetry && (
            <button type="button" className="wakeup-retry" onClick={retryWakeUp}>
              Try again
            </button>
          )}
          <button type="button" className="wakeup-dismiss" onClick={closeWakeUp}>
            Close and keep browsing
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
