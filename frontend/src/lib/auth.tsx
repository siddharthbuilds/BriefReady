/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { UserOut } from '../types/auth'
import { ApiHttpError, authApi, createHttpApi, type BriefReadyApi } from './api'
import { clarificationFormApi, demoForms } from './clarificationFormApi'
import { demoStore } from './demoStore'

type AuthState = { kind: 'loading' | 'signedOut' } | { kind: 'user'; user: UserOut }
const sessionKey = 'briefready:account'
const demoUser = (): UserOut => {
  let id = localStorage.getItem('briefready:demo-id')
  if (!id) {
    id = crypto.randomUUID()
    localStorage.setItem('briefready:demo-id', id)
  }
  return { id, email: 'demo@briefready.app', display_name: 'Demo User', is_demo: true }
}

export interface AuthContext {
  state: AuthState
  enterDemo: () => void
  signup: (email: string, password: string, displayName?: string) => Promise<void>
  login: (email: string, password: string) => Promise<void>
  logout: () => Promise<void>
}

const AuthReactContext = createContext<AuthContext | null>(null)
const ApiAdapterReactContext = createContext<BriefReadyApi | null>(null)

function initialState(): AuthState {
  const mode = localStorage.getItem(sessionKey)
  if (mode === 'demo') return { kind: 'user', user: demoUser() }
  if (mode === 'signedOut') return { kind: 'signedOut' }
  if (mode?.startsWith('user:')) return { kind: 'loading' }
  return { kind: 'user', user: demoUser() }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(initialState)
  const [sessionError, setSessionError] = useState('')
  function setAccount(user: UserOut) {
    localStorage.setItem(sessionKey, user.is_demo ? 'demo' : `user:${user.id}`)
    setState({ kind: 'user', user: user.is_demo ? demoUser() : user })
  }
  const enterDemo = () => setAccount(demoUser())
  function signedOut() {
    localStorage.setItem(sessionKey, 'signedOut')
    setState({ kind: 'signedOut' })
  }
  const [http] = useState(() => createHttpApi(signedOut))
  useEffect(() => {
    let active = true
    if (state.kind === 'loading') {
      authApi.me().then(({ user }) => {
        if (active) setAccount(user)
      }).catch((error: unknown) => {
        if (!active) return
        if (localStorage.getItem(sessionKey)?.startsWith('user')) {
          if (error instanceof ApiHttpError && error.status === 401) signedOut()
          else setSessionError('Unable to load your account. Please try again.')
        }
      })
    }
    return () => { active = false }
  }, [state.kind])
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === sessionKey || event.key === null) setState(initialState())
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])
  const value: AuthContext = {
    state, enterDemo,
    async signup(email, password, displayName) {
      setAccount((await authApi.signup({ email, password, display_name: displayName?.trim() || null })).user)
    },
    async login(email, password) { setAccount((await authApi.login({ email, password })).user) },
    async logout() {
      if (state.kind === 'user' && !state.user.is_demo) await authApi.logout()
      signedOut()
    },
  }
  if (state.kind === 'loading' && sessionError) return <main role="alert">{sessionError} <button onClick={() => window.location.reload()}>Retry</button></main>
  return <AuthReactContext.Provider value={value}>
    <ApiAdapterReactContext.Provider value={state.kind === 'user' && state.user.is_demo ? demoStore : http}>
      {children}
    </ApiAdapterReactContext.Provider>
  </AuthReactContext.Provider>
}

export function useAuth(): AuthContext {
  const ctx = useContext(AuthReactContext)
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return ctx
}

export function useApi(): BriefReadyApi {
  const adapter = useContext(ApiAdapterReactContext)
  if (!adapter) {
    throw new Error('useApi must be used within an AuthProvider')
  }
  return adapter
}

export function useWorkspaceForms() {
  const { state } = useAuth()
  return state.kind === 'user' && state.user.is_demo ? demoForms : clarificationFormApi
}
