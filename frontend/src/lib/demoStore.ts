import bakery from '../../../shared/fixtures/gmail/analysis-response.json'
import inbox from '../../../shared/fixtures/gmail/inbox-listing.json'
import mail from '../../../shared/fixtures/gmail/email-detail.json'
import thread from '../../../shared/fixtures/gmail/thread-detail.json'
import importedMail from '../../../shared/fixtures/gmail/email-import-success.json'
import type { GmailReplyPreview, GmailImportResponse } from '../types/gmail'
import type { FormResponse } from '../types/clarificationForm'
import fixture from '../../../shared/fixtures/analysis-full-pipeline.json'
import type {
  ActionTask,
  AnalysisResponse,
  AnalysisRunSummary,
  BriefVersion,
  Chat,
  ClarificationQuestion,
  ClientInput,
  StatelessAnalysisRequest,
  ExtractedRequirement,
  Project,
  ProjectKnowledge,
} from '../types/api'
import pulse from '../../../shared/fixtures/demo-pulse.json'
import type { AnalysisRun, ProjectRequirementLedger } from '../types/api'
import { compareVersions } from './compareVersions'
import type {
  ActionBriefResult,
  BlockedTask,
  ClarificationRankingResult,
  ClarificationWeights,
  GraphEdge,
  GraphNode,
  RankedClarification,
  TechnologyRecommendationResult,
  TechnologyWeights,
} from '../types/engines'
import type { BriefReadyApi } from './api'
import type { ProjectVersionDetail } from '../types/projectVersions'
import { readAnalysisStream } from './analysisStream'

export const DEMO_STORAGE_KEY = 'briefready:demo:v1'
const baseUrl = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000'

const now = () => new Date().toISOString()
const newId = () => crypto.randomUUID()

interface DemoSnapshot {
  requestTokens: Record<string, { chatId: string; runId: string }>
  projects: Project[]
  chats: Record<string, Chat[]>
  analyses: Record<string, AnalysisRun[]>
  briefs: Record<string, BriefVersion[]>
  knowledge: Record<string, ProjectKnowledge>
  shared_context: Record<string, string>
  versions: Record<string, ProjectVersionDetail[]>
  ledgers: Record<string, ProjectRequirementLedger>
}

function capture(snapshot: DemoSnapshot, projectId: string, run: AnalysisRun, title: string) {
  const response = run.response
  const previous = snapshot.ledgers[projectId]
  const records = new Map(previous?.records.map(record => [record.stable_id, record]))
  for (const req of response.requirements) {
    const stableId = req.stable_id || req.statement.toLowerCase().trim()
    const existing = records.get(stableId)
    records.set(stableId, {
      stable_id: stableId, requirement: req, lifecycle: req.change_type === 'possible_change' ? 'review' : 'active',
      review_reason: req.change_type === 'possible_change' ? 'Review the revised scope.' : '',
      history: [...(existing?.history ?? []), { analysis_id: run.id, requirement_id: req.id, statement: req.statement, change: req.change_type || 'new' }],
    })
  }
  const ledger = { project_id: projectId, records: [...records.values()], requirements: [...records.values()].map(r => r.requirement),
    questions: response.questions, tasks: response.tasks, stack_candidates: response.stack_candidates, brief_markdown: response.brief_markdown }
  snapshot.ledgers[projectId] = ledger
  captureVersion(snapshot, ledger, title, run.created_at, { analysis_run_id: run.id, chat_id: run.chat_id })
}

function captureVersion(snapshot: DemoSnapshot, ledger: ProjectRequirementLedger, title: string, createdAt: string, source: Record<string, unknown>) {
  const versions = snapshot.versions[ledger.project_id] ??= []
  const id = newId()
  versions.push({ id, project_id: ledger.project_id, created_by_user_id: localStorage.getItem('briefready:demo-id') || '', version_number: versions.length + 1,
    title, description: title, created_at: createdAt, content_digest: id, schema_version: 1, snapshot_format: 'project_requirement_ledger',
    source_metadata: source, snapshot: { project_id: ledger.project_id, requirements: ledger.records.map(r => ({
      ...r.requirement, stable_id: r.stable_id, lifecycle: r.lifecycle, review_reason: r.review_reason, last_event: r.history.at(-1),
    })) } })
}

function seedWorkspace(): DemoSnapshot {
  const snapshot: DemoSnapshot = { requestTokens: {}, projects: [], chats: {}, analyses: {}, briefs: {}, knowledge: {}, shared_context: {}, versions: {}, ledgers: {} }
  const timestamp = new Date(Date.now() - 7200000).toISOString()
  const project: Project = { id: newId(), name: pulse.name, description: pulse.description, shared_context: pulse.context, client_name: pulse.client,
    context_files: pulse.files, project_type: 'software', created_at: timestamp, updated_at: now() }
  snapshot.projects.push(project)
  snapshot.shared_context[project.id] = pulse.context
  function addChat(projectId: string | null, title: string, response: AnalysisResponse, created: string) {
    const chat = { id: newId(), project_id: projectId, title, created_at: created, updated_at: created }
    const id = newId()
    const run = { id, chat_id: chat.id, source_message_id: newId(), created_at: created, response: { ...response, analysis_id: id } }
    ;(snapshot.chats[projectId ?? 'standalone'] ??= []).push(chat)
    snapshot.analyses[chat.id] = [run]
    snapshot.briefs[id] = [{ id: newId(), analysis_run_id: id, version: 1, content: response.brief_markdown, created_at: created }]
    return run
  }
  for (const [index, stage] of pulse.stages.entries()) {
    const response = structuredClone(stage.response) as unknown as AnalysisResponse
    if (index === 1) {
      const requirement = { id: 'reminder-timing', stable_id: 'reminder-timing', status: 'unclear' as const, category: 'feature' as const,
        statement: 'The reminder schedule for bookings made less than 24 hours ahead needs confirmation.', confidence: 1, evidence: [] }
      response.requirements.push(requirement)
      response.questions.push({ id: 'late-booking-reminder', question: 'When a booking starts in less than 24 hours, should the customer receive a separate reminder?',
        priority: 1, requirement_ids: [requirement.id], reason: 'The standard reminder would fall before the booking was created.',
        ambiguity: 'unclear', blocking: true, suggested_format: 'Specify the cutoff and the message to send.' })
    }
    const run = addChat(project.id, stage.title, response, index ? now() : timestamp)
    capture(snapshot, project.id, run, stage.version)
  }
  const bakeryProject: Project = { id: newId(), name: 'Willow Bakery Website', description: 'Online ordering for Willow Bakery.',
    client_name: 'Willow Bakery', project_type: 'software', created_at: timestamp, updated_at: now(), shared_context: 'Four-page storefront for a neighborhood bakery.' }
  snapshot.projects.push(bakeryProject)
  snapshot.shared_context[bakeryProject.id] = bakeryProject.shared_context!
  const bakeryBrief = structuredClone(bakery) as AnalysisResponse
  const initial = addChat(bakeryProject.id, 'Bakery website request', bakeryBrief, timestamp)
  capture(snapshot, bakeryProject.id, initial, 'Website and ordering brief')
  const revision: AnalysisResponse = structuredClone(bakeryBrief)
  const request = 'Add pickup time selection at checkout. How many orders can the bakery prepare per pickup window?'
  const quote = 'Add pickup time selection at checkout.'
  revision.input = { ...revision.input, text: request, source_id: 'client_request' }
  revision.chat_title = 'Pickup scheduling'
  revision.extractor_results = []
  revision.requirements = [{ id: 'pickup', stable_id: 'pickup', category: 'feature', status: 'confirmed', confidence: 1,
    statement: quote, evidence: [{ source_id: 'client_request', quote, start: 0, end: quote.length }] },
    { id: 'pickup-capacity', stable_id: 'pickup-capacity', category: 'constraint', status: 'missing', confidence: 1,
      statement: 'The maximum number of orders per pickup window needs confirmation.', evidence: [] }]
  revision.questions = [{ id: 'capacity', question: 'How many orders can the bakery prepare per pickup window?', priority: 1,
    requirement_ids: ['pickup-capacity'], blocking: true, ambiguity: 'missing', reason: 'Capacity determines when checkout should stop offering a pickup window.', suggested_format: 'Orders per 30-minute window.' }]
  revision.tasks = [{ id: 'pickup-checkout', title: 'Add pickup scheduling to checkout', description: quote, category: 'build',
    priority: 1, depends_on: [], requirement_ids: ['pickup'], blocking_clarification_ids: ['capacity'], explanation: 'Reserve a pickup window within bakery capacity.' }]
  revision.brief_markdown = '# Pickup scheduling\n\n' + request
  revision.action_draft_markdown = revision.brief_markdown
  delete revision.verification
  const revised = addChat(bakeryProject.id, revision.chat_title, revision, now())
  capture(snapshot, bakeryProject.id, revised, 'Pickup scheduling added')
  const standalone = addChat(null, fixture.chat_title, structuredClone(fixture) as AnalysisResponse, timestamp)

  const forms = [snapshot.analyses[snapshot.chats[project.id][0].id][0], initial, standalone].map(run => {
    const chat = Object.values(snapshot.chats).flat().find(c => c.id === run.chat_id)!
    const form: FormResponse = { id: newId(), project_id: chat.project_id, chat_id: chat.project_id ? null : chat.id,
      title: chat.title + ' clarifications', description: '', brief_summary: '', status: 'draft', expires_at: null, published_at: null,
      closed_at: null, revoked_at: null, created_at: timestamp, updated_at: timestamp, max_submissions: 5,
      questions: run.response.questions.map((q, index) => ({ id: newId(), created_at: timestamp, updated_at: timestamp, question_text: q.question,
        description: q.reason, question_type: q.answer_spec?.question_type ?? 'long_text', options: q.answer_spec?.options ?? [],
        validation_config: q.answer_spec?.validation_config ?? {}, required: q.blocking, display_order: index + 1 })) }
    return [form.id, form]
  })
  localStorage.setItem('briefready:demo:forms', JSON.stringify(forms))
  saveSnapshot(snapshot)
  return snapshot
}

const PULSE_SEEDED_ANALYSIS_IDS = new Set(['demo-pulse-pdf-v1', 'demo-pulse-simulated-v2'])

function migratePulseProjectType(snapshot: DemoSnapshot): boolean {
  let changed = false
  for (const runs of Object.values(snapshot.analyses)) {
    for (const run of runs) {
      const source = (run.response.input?.source_id ?? '')
      const isSeededPulse = PULSE_SEEDED_ANALYSIS_IDS.has(run.response.analysis_id)
        || (source === 'client_request' && typeof run.response.chat_title === 'string'
            && run.response.chat_title.startsWith('Pulse Client Brief'))
      if (isSeededPulse && run.response.input.project_type !== 'software') {
        run.response.input = { ...run.response.input, project_type: 'software' }
        changed = true
      }
    }
  }
  return changed
}

function loadSnapshot(): DemoSnapshot {
  const raw = localStorage.getItem(DEMO_STORAGE_KEY)
  if (!raw) return seedWorkspace()
  const snapshot = JSON.parse(raw) as DemoSnapshot
  if (migratePulseProjectType(snapshot)) saveSnapshot(snapshot)
  return snapshot
}

function saveSnapshot(snapshot: DemoSnapshot): void {
  localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(snapshot))
}

function requireItem<T>(item: T | undefined, label: string): T {
  if (!item) throw new Error(`${label} not found`)
  return item
}

function computeKnowledge(snapshot: DemoSnapshot, projectId: string, chatId?: string): ProjectKnowledge {
  const projectChats = (snapshot.chats[projectId] ?? []).filter((chat) => !chatId || chat.id === chatId)
  const runs = projectChats.flatMap((chat) => snapshot.analyses[chat.id] ?? [])
  runs.sort((a, b) => a.created_at.localeCompare(b.created_at))
  const latestRun = runs.at(-1)
  const latestBrief = latestRun
    ? [...(snapshot.briefs[latestRun.id] ?? [])].sort((a, b) => b.version - a.version)[0]?.content ??
      latestRun.response.brief_markdown
    : ''

  const confirmed = new Map<string, ExtractedRequirement>()
  const unresolved = new Map<string, ExtractedRequirement>()
  const questions = new Map<string, ClarificationQuestion>()

  for (const run of runs) {
    for (const req of run.response.requirements) {
      const key = req.statement.toLowerCase().trim().replace(/\.$/, '')
      if (req.status === 'confirmed') {
        confirmed.set(key, req)
        unresolved.delete(key)
      } else if (!confirmed.has(key)) {
        unresolved.set(key, req)
      }
    }
    for (const question of run.response.questions) {
      questions.set(question.question.toLowerCase().trim(), question)
    }
  }

  return {
    project_id: projectId,
    shared_context: snapshot.shared_context[projectId] ?? '',
    confirmed_requirements: [...confirmed.values()],
    unresolved_requirements: [...unresolved.values()],
    open_questions: [...questions.values()],
    latest_brief_markdown: latestBrief,
  }
}

async function runStatelessAnalysis(input: ClientInput, runId: string, projectContext = '',
                                    onProgress?: (stage: string) => void): Promise<AnalysisResponse> {
  for (const sample of [fixture, bakery]) {
    if (input.text === sample.input.text && input.project_type === sample.input.project_type)
      return { ...structuredClone(sample) as AnalysisResponse, analysis_id: runId, input }
  }
  let response: Response
  try {
    response = await fetch(`${baseUrl}/api/v1/analyze/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(projectContext ? { input, project_context: projectContext } satisfies StatelessAnalysisRequest : input),
    })
  } catch {
    throw new Error('Cannot reach the BriefReady API. Check that the backend is running.')
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null
    throw new Error(body?.error?.message || `Analysis failed (${response.status})`)
  }
  const parsed = await readAnalysisStream(response, onProgress)
  return { ...parsed, analysis_id: runId }
}

function mergeCarriedKnowledge(current: AnalysisResponse, knowledge: ProjectKnowledge): AnalysisResponse {
  if (knowledge.confirmed_requirements.length === 0) return current
  const existingKeys = new Set(
    current.requirements.map((req) => req.statement.toLowerCase().trim().replace(/\.$/, '')),
  )
  const carried: ExtractedRequirement[] = []
  for (const prev of knowledge.confirmed_requirements) {
    const normalized = prev.statement.toLowerCase().trim().replace(/\.$/, '')
    if (existingKeys.has(normalized)) continue
    carried.push({
      id: `carry-${prev.id}`,
      category: prev.category,
      statement: prev.statement.startsWith('Previously confirmed:')
        ? prev.statement
        : `Previously confirmed: ${prev.statement}`,
      status: 'missing',
      confidence: prev.confidence,
      evidence: [],
    })
  }
  if (carried.length === 0) return current
  return {
    ...current,
    warnings: [
      ...current.warnings,
      `Carried ${carried.length} confirmed requirement${carried.length === 1 ? '' : 's'} from earlier analyses for review.`,
    ],
    requirements: [...current.requirements, ...carried],
  }
}

function rankQuestionsLocally(
  questions: ClarificationQuestion[],
  requirements: ExtractedRequirement[],
  weights: ClarificationWeights,
): ClarificationRankingResult {
  if (questions.length === 0) return { ranked: [], warnings: [] }
  const reqById = new Map(requirements.map((item) => [item.id, item]))
  const criteria = ['business_impact', 'dependency_blocking', 'urgency', 'scope_ambiguity', 'rework_risk'] as const
  const totalWeight = criteria.reduce((sum, key) => sum + Math.max(0, weights[key]), 0) || 1
  const normalizedWeights: Record<string, number> = {}
  for (const key of criteria) {
    normalizedWeights[key] = Math.max(0, weights[key]) / totalWeight
  }

  const rawScores = questions.map((q) => {
    const linked = q.requirement_ids.map((id) => reqById.get(id)).filter((r): r is ExtractedRequirement => !!r)
    const hasDeliverable = linked.some((r) => r.category === 'deliverable' || r.category === 'constraint')
    const hasDeadline = linked.some((r) => r.category === 'deadline')
    const priorityFactor = q.priority === 1 ? 1.0 : q.priority === 2 ? 0.65 : 0.35
    const scores: Record<string, number> = {
      business_impact: Math.min(1, priorityFactor * 0.7 + (hasDeliverable ? 0.3 : 0.1)),
      dependency_blocking: q.blocking ? 1.0 : 0.25,
      urgency: Math.min(1, (hasDeadline ? 0.5 : 0.15) + priorityFactor * 0.5),
      scope_ambiguity: q.ambiguity === 'conflict' ? 1.0 : q.ambiguity === 'missing' ? 0.8 : 0.6,
      rework_risk: Math.min(1, (q.blocking ? 0.45 : 0.15) + (q.ambiguity === 'conflict' ? 0.45 : 0.25)),
    }
    const weighted = criteria.reduce((sum, key) => sum + scores[key] * normalizedWeights[key], 0)
    return { q, scores, weighted }
  })

  rawScores.sort((a, b) => b.weighted - a.weighted || a.q.priority - b.q.priority)
  const ranked: RankedClarification[] = rawScores.map((entry, idx) => {
    const priority_category = entry.weighted >= 0.7 ? 'high' : entry.weighted >= 0.45 ? 'medium' : 'low'
    return {
      question_id: entry.q.id,
      question: entry.q.question,
      rank: idx + 1,
      score: Number(entry.weighted.toFixed(4)),
      criterion_scores: entry.scores,
      weights: normalizedWeights,
      priority_category,
      explanation: entry.q.blocking
        ? 'Blocks downstream implementation until clarified.'
        : 'Clarifies open scope before finalising the brief.',
    }
  })

  return { ranked, warnings: [] }
}

function buildActionBriefLocally(
  tasks: ActionTask[],
  requirements: ExtractedRequirement[],
  questions: ClarificationQuestion[],
): ActionBriefResult {
  if (tasks.length === 0) {
    return {
      tasks: [],
      ordered_tasks: [],
      nodes: [],
      edges: [],
      dependency_levels: [],
      parallel_groups: [],
      blocked_tasks: [],
      cycle_task_ids: [],
      validation_errors: [],
    }
  }
  const taskById = new Map(tasks.map((t) => [t.id, t]))
  const validationErrors: string[] = []
  const inDegree = new Map<string, number>()
  const dependents = new Map<string, string[]>()
  const edges: GraphEdge[] = []

  for (const task of tasks) {
    inDegree.set(task.id, 0)
    dependents.set(task.id, [])
  }

  for (const task of tasks) {
    const seen = new Set<string>()
    for (const dep of task.depends_on) {
      if (dep === task.id || !taskById.has(dep) || seen.has(dep)) {
        validationErrors.push(`Skipped invalid dependency ${dep} on task ${task.id}`)
        continue
      }
      seen.add(dep)
      edges.push({ source: dep, target: task.id })
      inDegree.set(task.id, (inDegree.get(task.id) ?? 0) + 1)
      dependents.get(dep)!.push(task.id)
    }
  }

  const levels: string[][] = []
  let frontier = tasks.filter((t) => (inDegree.get(t.id) ?? 0) === 0).map((t) => t.id)
  const orderedIds: string[] = []
  const levelOf = new Map<string, number>()

  while (frontier.length > 0) {
    const levelIndex = levels.length
    levels.push(frontier)
    const nextFrontier: string[] = []
    for (const id of frontier) {
      orderedIds.push(id)
      levelOf.set(id, levelIndex)
      for (const child of dependents.get(id) ?? []) {
        const nextDeg = (inDegree.get(child) ?? 1) - 1
        inDegree.set(child, nextDeg)
        if (nextDeg === 0) nextFrontier.push(child)
      }
    }
    frontier = nextFrontier
  }

  const cycleTaskIds = tasks.filter((t) => !levelOf.has(t.id)).map((t) => t.id)
  const unresolvedReqIds = new Set(
    requirements.filter((r) => r.status !== 'confirmed').map((r) => r.id),
  )
  const blockingQuestionIds = new Set(questions.filter((q) => q.blocking).map((q) => q.id))

  const blockedTasks: BlockedTask[] = []
  const blockedIdSet = new Set<string>()
  for (const id of [...orderedIds, ...cycleTaskIds]) {
    const task = taskById.get(id)!
    const blockingClars = task.blocking_clarification_ids.filter((id) => blockingQuestionIds.has(id) || questions.some((q) => q.id === id))
    const blockingReqs = task.requirement_ids.filter((id) => unresolvedReqIds.has(id))
    const blockingDeps = task.depends_on.filter((id) => blockedIdSet.has(id))
    if (blockingClars.length || blockingReqs.length || blockingDeps.length || cycleTaskIds.includes(id)) {
      blockedIdSet.add(task.id)
      blockedTasks.push({
        task,
        blocking_requirement_ids: blockingReqs,
        blocking_clarification_ids: blockingClars,
        blocking_task_ids: blockingDeps,
        reason: blockingClars.length > 0
          ? 'Waiting on blocking client clarification.'
          : blockingReqs.length ? 'Waiting on an unresolved requirement.'
          : cycleTaskIds.includes(id) ? 'Cyclic dependency.' : 'Depends on an earlier blocked task.',
      })
    }
  }

  const orderedTasks = cycleTaskIds.length > 0 ? tasks : orderedIds.map((id) => taskById.get(id)!)
  const nodes: GraphNode[] = tasks.map((task) => ({
    id: task.id,
    title: task.title,
    level: levelOf.get(task.id) ?? 0,
    category: task.category,
    blocked: blockedIdSet.has(task.id),
  }))

  return {
    tasks,
    ordered_tasks: orderedTasks,
    nodes,
    edges,
    dependency_levels: cycleTaskIds.length > 0 ? [] : levels,
    parallel_groups: levels.filter((group) => group.length > 1),
    blocked_tasks: blockedTasks,
    cycle_task_ids: cycleTaskIds,
    validation_errors: validationErrors,
  }
}

function rerankTechnologyLocally(
  run: AnalysisRun,
  weights: TechnologyWeights,
): TechnologyRecommendationResult {
  const candidates = run.response.stack_candidates
  if (candidates.length === 0 || run.response.input.project_type !== 'software') {
    return { ranked_candidates: [], warnings: [] }
  }
  const keys = [
    'dev_speed',
    'deployment_simplicity',
    'scalability',
    'cost_efficiency',
    'maintainability',
    'team_familiarity',
  ] as const
  const total = keys.reduce((sum, key) => sum + Math.max(0, weights[key]), 0) || 1
  const ranked = candidates
    .map((candidate) => {
      const score01 = keys.reduce((sum, key) => {
        const criterion = candidate.criterion_scores[key] ?? 0.5
        return sum + criterion * (Math.max(0, weights[key]) / total)
      }, 0)
      return {
        ...candidate,
        score: Number((score01 * 100).toFixed(1)),
      }
    })
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))

  return { ranked_candidates: ranked, warnings: [] }
}

export const demoStore: BriefReadyApi = {
  async listProjectVersions(projectId, limit = 20, before) {
    const versions = [...(loadSnapshot().versions[projectId] ?? [])].reverse().filter(v => before === undefined || v.version_number < before)
    const items = versions.slice(0, limit)
    return { items, next_before_version: versions.length > limit ? items.at(-1)!.version_number : null }
  },
  async getProjectVersion(projectId, versionId) {
    return requireItem(loadSnapshot().versions[projectId]?.find(v => v.id === versionId), 'Project version')
  },
  async compareProjectVersions(projectId, input) {
    const base = await this.getProjectVersion(projectId, input.base_version_id)
    const target = await this.getProjectVersion(projectId, input.target_version_id)
    return compareVersions(base, target, projectId)
  },
  async getProjectRequirementLedger(projectId) {
    return loadSnapshot().ledgers[projectId] ?? { project_id: projectId, records: [], requirements: [], questions: [], tasks: [], stack_candidates: [], brief_markdown: '' }
  },
  async resolveProjectRequirement(projectId, stableId, decision, expectedLength) {
    const snapshot = loadSnapshot()
    const ledger = snapshot.ledgers[projectId]
    const record = requireItem(ledger?.records.find(r => r.stable_id === stableId), 'Requirement')
    if (record.history.length !== expectedLength) throw new Error('This requirement has changed. Refresh before reviewing.')
    record.lifecycle = decision === 'accept' ? 'active' : 'rejected'
    record.review_reason = ''
    record.history.push({ change: decision })
    captureVersion(snapshot, ledger, 'Requirement reviewed', now(), { stable_id: stableId })
    saveSnapshot(snapshot)
    return ledger
  },
  async listProjects() {
    const snapshot = loadSnapshot()
    return [...snapshot.projects].sort((a, b) => b.created_at.localeCompare(a.created_at))
  },

  async createProject(input) {
    const trimmed = input.name.trim()
    if (!trimmed) throw new Error('Project name is required')
    const snapshot = loadSnapshot()
    if ((input.shared_context ?? '').length > 20000) throw new Error('Project context must be at most 20,000 characters')
    const timestamp = now()
    const project: Project = {
      id: newId(),
      name: trimmed,
      description: '',
      shared_context: input.shared_context ?? '',
      client_name: input.client_name ?? null,
      project_type: input.project_type ?? 'unknown',
      deadline: input.deadline ?? null,
      context_files: input.context_files ?? [],
      created_at: timestamp,
      updated_at: timestamp,
    }
    snapshot.projects.push(project)
    snapshot.shared_context[project.id] = input.shared_context ?? ''
    snapshot.chats[project.id] = []
    saveSnapshot(snapshot)
    return project
  },
  async renameProject(projectId, name) {
    const snapshot = loadSnapshot()
    const project = requireItem(snapshot.projects.find((item) => item.id === projectId), 'Project')
    if (!name.trim()) throw new Error('Project name is required')
    project.name = name.trim(); project.updated_at = now(); saveSnapshot(snapshot)
    return project
  },
  async updateProject(projectId, input) {
    const snapshot = loadSnapshot()
    const project = requireItem(snapshot.projects.find((item) => item.id === projectId), 'Project')
    if (input.name !== undefined && !input.name.trim()) throw new Error('Project name is required')
    if (input.shared_context !== undefined && input.shared_context.length > 20000) throw new Error('Project context must be at most 20,000 characters')
    Object.assign(project, input, { updated_at: now() })
    if (input.shared_context !== undefined) snapshot.shared_context[projectId] = input.shared_context
    saveSnapshot(snapshot)
    return project
  },
  async deleteProject(projectId) {
    const snapshot = loadSnapshot()
    requireItem(snapshot.projects.find((item) => item.id === projectId), 'Project')
    for (const chat of snapshot.chats[projectId] ?? []) {
      for (const run of snapshot.analyses[chat.id] ?? []) delete snapshot.briefs[run.id]
      delete snapshot.analyses[chat.id]
    }
    snapshot.projects = snapshot.projects.filter((item) => item.id !== projectId)
    delete snapshot.versions[projectId]; delete snapshot.ledgers[projectId]; delete snapshot.chats[projectId]; delete snapshot.knowledge[projectId]; delete snapshot.shared_context[projectId]
    saveSnapshot(snapshot)
  },

  async getProjectContext(projectId) {
    const snapshot = loadSnapshot()
    requireItem(snapshot.projects.find((item) => item.id === projectId), 'Project')
    return {
      project_id: projectId,
      shared_context: snapshot.shared_context[projectId] ?? '',
    }
  },

  async saveProjectContext(projectId, sharedContext) {
    const snapshot = loadSnapshot()
    const project = requireItem(snapshot.projects.find((item) => item.id === projectId), 'Project')
    if (sharedContext.length > 20000) {
      throw new Error('Project context must be at most 20,000 characters')
    }
    snapshot.shared_context[projectId] = sharedContext
    project.shared_context = sharedContext
    project.updated_at = now()
    if (projectId !== 'standalone') snapshot.knowledge[projectId] = computeKnowledge(snapshot, projectId)
    saveSnapshot(snapshot)
    return { project_id: projectId, shared_context: sharedContext }
  },

  async getProjectKnowledge(projectId) {
    const snapshot = loadSnapshot()
    requireItem(snapshot.projects.find((item) => item.id === projectId), 'Project')
    return computeKnowledge(snapshot, projectId)
  },

  async listChats(projectId) {
    const snapshot = loadSnapshot()
    if (projectId !== 'standalone') requireItem(snapshot.projects.find((item) => item.id === projectId), 'Project')
    return [...(snapshot.chats[projectId] ?? [])].sort((a, b) => b.created_at.localeCompare(a.created_at))
  },

  async listAllChats() {
    return Object.values(loadSnapshot().chats).flat().sort((a, b) => b.updated_at.localeCompare(a.updated_at))
  },

  async createChat(projectId, title) {
    const trimmed = title.trim()
    if (!trimmed) throw new Error('Chat title is required')
    const snapshot = loadSnapshot()
    if (projectId !== 'standalone') requireItem(snapshot.projects.find((item) => item.id === projectId), 'Project')
    const timestamp = now()
    const chat: Chat = {
      id: newId(),
      project_id: projectId === 'standalone' ? null : projectId,
      title: trimmed,
      created_at: timestamp,
      updated_at: timestamp,
    }
    snapshot.chats[projectId] = [...(snapshot.chats[projectId] ?? []), chat]
    snapshot.analyses[chat.id] = []
    saveSnapshot(snapshot)
    return chat
  },
  async renameChat(projectId, chatId, title) {
    const snapshot = loadSnapshot()
    const chat = requireItem((snapshot.chats[projectId] ?? []).find((item) => item.id === chatId), 'Chat')
    if (!title.trim()) throw new Error('Chat title is required')
    chat.title = title.trim(); chat.updated_at = now(); saveSnapshot(snapshot)
    return chat
  },
  async deleteChat(projectId, chatId) {
    const snapshot = loadSnapshot()
    requireItem((snapshot.chats[projectId] ?? []).find((item) => item.id === chatId), 'Chat')
    for (const run of snapshot.analyses[chatId] ?? []) delete snapshot.briefs[run.id]
    snapshot.chats[projectId] = (snapshot.chats[projectId] ?? []).filter((item) => item.id !== chatId)
    delete snapshot.analyses[chatId]
    if (projectId !== 'standalone') snapshot.knowledge[projectId] = computeKnowledge(snapshot, projectId)
    saveSnapshot(snapshot)
  },

  async listAnalyses(projectId, chatId) {
    const snapshot = loadSnapshot()
    const chats = snapshot.chats[projectId] ?? []
    requireItem(chats.find((item) => item.id === chatId), 'Chat')
    const runs = snapshot.analyses[chatId] ?? []
    return [...runs]
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((run): AnalysisRunSummary => ({
        id: run.id,
        chat_id: chatId,
        source_message_id: run.source_message_id,
        created_at: run.created_at,
        input_preview: run.response.input.text.slice(0, 160),
      }))
  },

  async createAnalysis(projectId, chatId, input, onProgress) {
    const result = await this.quickAnalysis({ project_id: projectId === 'standalone' ? null : projectId, chat_id: chatId, input, request_token: newId() }, onProgress)
    return result.run
  },

  async getAnalysis(projectId, chatId, runId) {
    const snapshot = loadSnapshot()
    const chats = snapshot.chats[projectId] ?? []
    requireItem(chats.find((item) => item.id === chatId), 'Chat')
    const runs = snapshot.analyses[chatId] ?? []
    return requireItem(runs.find((item) => item.id === runId), 'Analysis')
  },

  async quickAnalysis({ project_id, chat_id, input, request_token }, onProgress) {
    if (!input.text.trim()) throw new Error('Client request is required')
    const scope = project_id ?? 'standalone'
    function validatedProject(snapshot: DemoSnapshot) {
      if (chat_id) requireItem(snapshot.chats[scope]?.find(c => c.id === chat_id), 'Chat')
      return project_id ? requireItem(snapshot.projects.find(p => p.id === project_id), 'Project') : null
    }
    function replay(snapshot: DemoSnapshot) {
      const saved = snapshot.requestTokens[request_token]
      const run = saved && snapshot.analyses[saved.chatId]?.find(r => r.id === saved.runId)
      return run && { project_id: project_id ?? null, chat_id: saved.chatId, created_project: false, created_chat: false, run }
    }
    const initial = loadSnapshot()
    const project = validatedProject(initial)
    const existing = replay(initial)
    if (existing) return existing
    const context = project ? JSON.stringify({ shared_context: initial.shared_context[scope], client_name: project.client_name,
      project_type: project.project_type, deadline: project.deadline }) : ''
    const id = newId()
    const response = await runStatelessAnalysis(input, id, context, onProgress)

    // Commit the chat, analysis, snapshot and retry token together after analysis succeeds.
    const snapshot = loadSnapshot()
    validatedProject(snapshot)
    const concurrent = replay(snapshot)
    if (concurrent) return concurrent
    const timestamp = now()
    const chats = snapshot.chats[scope] ??= []
    const chat = chat_id ? requireItem(chats.find(c => c.id === chat_id), 'Chat') :
      { id: newId(), project_id: project_id ?? null, title: response.chat_title, created_at: timestamp, updated_at: timestamp }
    if (!chat_id) chats.push(chat)
    const knowledge = computeKnowledge(snapshot, scope, project_id ? undefined : chat.id)
    const run: AnalysisRun = { id, chat_id: chat.id, source_message_id: newId(), created_at: timestamp, response: mergeCarriedKnowledge(response, knowledge) }
    const runs = snapshot.analyses[chat.id] ??= []
    if (!runs.length && chat.title === 'New chat') chat.title = response.chat_title
    runs.push(run)
    chat.updated_at = timestamp
    snapshot.briefs[id] = [{ id: newId(), analysis_run_id: id, version: 1, content: run.response.brief_markdown, created_at: timestamp }]
    if (project_id) {
      capture(snapshot, project_id, run, response.chat_title)
      snapshot.knowledge[project_id] = computeKnowledge(snapshot, project_id)
    }
    snapshot.requestTokens[request_token] = { chatId: chat.id, runId: id }
    saveSnapshot(snapshot)
    return { project_id: project_id ?? null, chat_id: chat.id, created_project: false, created_chat: !chat_id, run }
  },

  async listBriefVersions(projectId, chatId, runId) {
    await this.getAnalysis(projectId, chatId, runId)
    const snapshot = loadSnapshot()
    return [...(snapshot.briefs[runId] ?? [])].sort((a, b) => b.version - a.version)
  },

  async saveBriefVersion(projectId, chatId, runId, content, baseVersion) {
    await this.getAnalysis(projectId, chatId, runId)
    if (!content.trim()) throw new Error('Brief cannot be blank')
    const snapshot = loadSnapshot()
    const existing = snapshot.briefs[runId] ?? []
    const latest = existing.length > 0 ? Math.max(...existing.map((item) => item.version)) : 0
    if (baseVersion !== latest) {
      throw new Error('Brief has a newer version; reload before saving')
    }
    const version: BriefVersion = {
      id: newId(),
      analysis_run_id: runId,
      version: latest + 1,
      content,
      created_at: now(),
    }
    snapshot.briefs[runId] = [...existing, version]
    snapshot.knowledge[projectId] = computeKnowledge(snapshot, projectId)
    saveSnapshot(snapshot)
    return version
  },

  async rerankClarifications(projectId, chatId, runId, weights) {
    const run = await this.getAnalysis(projectId, chatId, runId)
    return rankQuestionsLocally(run.response.questions, run.response.requirements, weights)
  },

  async buildClarificationMessage(questions) {
    if (questions.length === 0) {
      return 'No clarification questions. The brief covers everything that was asked.'
    }
    const lines = [
      'Hi,',
      '',
      'To finalise the brief we need a few clarifications. Where possible, please reply in the suggested format next to each question.',
      '',
    ]
    questions.forEach((question, index) => {
      lines.push(`${index + 1}. ${question.question}${question.blocking ? ' (blocks implementation)' : ''}`)
      if (question.reason) lines.push(`   Why we ask: ${question.reason}`)
      if (question.suggested_format) lines.push(`   Suggested format: ${question.suggested_format}`)
    })
    return [...lines, '', 'Thanks.'].join('\n') + '\n'
  },

  async getActionBrief(projectId, chatId, runId) {
    const run = await this.getAnalysis(projectId, chatId, runId)
    return buildActionBriefLocally(
      run.response.tasks,
      run.response.requirements,
      run.response.questions,
    )
  },

  async rerankTechnology(projectId, chatId, runId, weights) {
    const run = (await this.getAnalysis(projectId, chatId, runId)) as AnalysisRun
    return rerankTechnologyLocally(run, weights)
  },

  async gmailStatus() {
    const connected = localStorage.getItem('briefready:demo:mail-connected') !== 'no'
    return { connected, email: connected ? 'studio@example.com' : null, scopes: [] }
  },
  async gmailConnect() {
    localStorage.setItem('briefready:demo:mail-connected', 'yes')
    return window.location.href
  },
  async gmailDisconnect() {
    localStorage.setItem('briefready:demo:mail-connected', 'no')
    return this.gmailStatus()
  },
  async gmailMessages(query) {
    const messages = inbox.messages.filter(message => [message.subject, message.sender_email, message.snippet].join(' ').toLowerCase().includes(query.toLowerCase()))
    return { messages, result_size_estimate: messages.length, next_page_token: null }
  },
  async gmailMessage(id) { return requireItem(id === mail.id ? mail : undefined, 'Message') },
  async gmailThread(id) { return requireItem(id === thread.id ? thread : undefined, 'Thread') },
  async gmailImport(input) {
    if (input.source_type === 'thread') await this.gmailThread(input.source_id)
    else await this.gmailMessage(input.source_id)
    const sourceKey = `${input.source_type}:${input.source_id}`
    const token = [input.chat_id, sourceKey, input.reanalyze ? newId() : 'import'].join(':')
    const prior = Boolean(loadSnapshot().requestTokens[token])
    const { run } = await this.quickAnalysis({ project_id: input.project_id, chat_id: input.chat_id, input: bakery.input as ClientInput, request_token: token })
    return { imported: !prior, source_key: sourceKey, source_metadata: { ...importedMail.source_metadata, selection: input.source_type, source_type: 'gmail' }, analysis: run } satisfies GmailImportResponse
  },
  async gmailReplyPreview(projectId, chatId, runId) {
    const run = await this.getAnalysis(projectId, chatId, runId)
    return { recipient: mail.sender_email, subject: 'Re: ' + mail.subject, body: await this.buildClarificationMessage(run.response.questions),
      original_message_id: mail.id, thread_id: mail.thread_id, project_id: projectId, analysis_id: runId, question_ids: run.response.questions.map(q => q.id) }
  },
  async gmailCreateDraft(preview, key) {
    const storageKey = 'briefready:demo:mail-draft:' + key
    const existing = localStorage.getItem(storageKey)
    if (!existing) localStorage.setItem(storageKey, JSON.stringify(preview))
    return { draft_id: key, created: !existing }
  },
  async gmailUpdateDraft(id, preview: GmailReplyPreview) {
    const key = 'briefready:demo:mail-draft:' + id
    if (!localStorage.getItem(key)) throw new Error('Draft not found.')
    localStorage.setItem(key, JSON.stringify(preview))
    return { draft_id: id, created: false }
  },
}
