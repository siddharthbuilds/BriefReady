import { Suspense } from 'react'
import { Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom'
import { Dashboard } from './routes/Dashboard'
import { ProjectOverview } from './routes/ProjectOverview'
import { ProjectVersions } from './routes/ProjectVersions'
import { Conversation } from './routes/Conversation'
import { WorkspaceOverview } from './routes/WorkspaceOverview'
import { PublicClarificationPage } from './routes/PublicClarificationPage'
import { LoginPage } from './routes/auth/LoginPage'
import { SignupPage } from './routes/auth/SignupPage'
import { SettingsPage } from './routes/auth/SettingsPage'
import { AppLayout } from './layout/AppLayout'
import { AboutPage } from './routes/AboutPage'
import { UnderTheHoodPage } from './routes/UnderTheHoodPage'
import { NewChatPage } from './routes/NewChatPage'
import { LibraryPage } from './routes/LibraryPage'
import { AnalysisLoadingProvider } from './components/AnalysisLoading'
import { WakeUpOverlay } from './components/WakeUpOverlay'
import { useAuth } from './lib/auth'

function RouteFallback() {
  return <div className="route-fallback"><span className="button-spinner" /> Loading…</div>
}

function Workspace() {
  const { state } = useAuth()
  if (state.kind === 'loading') return <RouteFallback />
  if (state.kind !== 'user') return <Navigate to="/login" replace />
  return <AppLayout key={state.user.id} />
}

function LegacyAnalysisRedirect() {
  const { projectId, chatId, runId } = useParams()
  const location = useLocation()
  if (!chatId || !runId) return <Navigate to="/" replace />
  const canonical = projectId
    ? `/app/p/${projectId}/c/${chatId}/r/${runId}`
    : `/app/c/${chatId}/r/${runId}`
  return <Navigate to={`${canonical}${location.search}`} replace />
}

function App() {
  return (
    <AnalysisLoadingProvider>
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/signup" element={<SignupPage />} />
          <Route path="/clarification/:token" element={<PublicClarificationPage />} />
          <Route path="/" element={<Workspace />}>
            <Route index element={<Dashboard />} />
            <Route path="about" element={<AboutPage />} />
            <Route path="under-the-hood" element={<UnderTheHoodPage />} />
            <Route path="app" element={<Navigate to="/" replace />} />
            <Route path="app/new" element={<NewChatPage />} />
            <Route path="app/projects" element={<LibraryPage key="projects" kind="projects" />} />
            <Route path="app/chats" element={<LibraryPage key="chats" kind="chats" />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="app/settings" element={<SettingsPage />} />
            <Route path="app/p/:projectId" element={<ProjectOverview />} />
            <Route path="app/p/:projectId/versions" element={<ProjectVersions />} />
            <Route path="app/p/:projectId/c/:chatId" element={<Conversation />} />
            <Route path="app/c/:chatId" element={<Conversation />} />
            <Route path="app/p/:projectId/c/:chatId/r/:runId" element={<WorkspaceOverview />} />
            <Route path="app/c/:chatId/r/:runId" element={<WorkspaceOverview />} />
            <Route path="app/p/:projectId/c/:chatId/r/:runId/:tab" element={<LegacyAnalysisRedirect />} />
            <Route path="app/p/:projectId/c/:chatId/r/:runId/:tab/*" element={<LegacyAnalysisRedirect />} />
            <Route path="app/c/:chatId/r/:runId/:tab" element={<LegacyAnalysisRedirect />} />
            <Route path="app/c/:chatId/r/:runId/:tab/*" element={<LegacyAnalysisRedirect />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
      <WakeUpOverlay />
    </AnalysisLoadingProvider>
  )
}

export default App
