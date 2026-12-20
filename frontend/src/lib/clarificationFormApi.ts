import { demoStore } from './demoStore'
import { isAnswered, isChoiceAnswer } from './clarificationValidation'
import { ApiHttpError } from './api'
import { withWakeUp } from './wakeUp'
import type {
  ApplicationStatusResponse,
  ApplyPreviewRequest,
  ApplyPreviewResponse,
  ApplySubmissionRequest,
  ApplySubmissionResponse,
  ClarificationFormSource,
  DeveloperSubmissionResponse,
  FormCreate,
  FormResponse,
  FormSuggestionsRequest,
  FormSuggestionsResponse,
  FormSummary,
  FormUpdate,
  GenerateFormRequest,
  PublicFormResponse,
  PublishResponse,
  QuestionCreate,
  QuestionResponse,
  QuestionUpdate,
  ReviewUpdate,
  SubmissionRequest,
  SubmissionResponse,
} from '../types/clarificationForm'

const baseUrl = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000'
const FORM_BASE = '/api/v1/clarification-form'

function parseErrorBody(body: unknown, status: number): { message: string; code?: string } {
  if (body && typeof body === 'object') {
    const obj = body as {
      error?: { code?: string; message?: string }
      detail?: string | Array<{ msg?: string }>
      message?: string
    }
    if (obj.error?.message) {
      return { message: obj.error.message, code: obj.error.code }
    }
    if (typeof obj.detail === 'string') {
      return { message: obj.detail }
    }
    if (Array.isArray(obj.detail) && obj.detail[0]?.msg) {
      return { message: obj.detail[0].msg }
    }
    if (typeof obj.message === 'string') {
      return { message: obj.message }
    }
  }
  return { message: `Request failed (${status})` }
}

async function doPrivateRequest<T>(
  routePath: string,
  init: RequestInit | undefined,
  onUnauthorized: (() => void) | undefined,
): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${baseUrl}${routePath}`, {
      ...init,
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...init?.headers },
    })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    throw new Error('Cannot reach the BriefReady API. Check that the backend is running.', { cause: err })
  }
  if (!response.ok) {
    if (response.status === 401 && onUnauthorized) {
      onUnauthorized()
    }
    const body = await response.json().catch(() => null)
    const { message, code } = parseErrorBody(body, response.status)
    throw new ApiHttpError(message, response.status, code)
  }
  if (response.status === 204) {
    return undefined as T
  }
  return response.json() as Promise<T>
}

function privateRequest<T>(
  routePath: string,
  init?: RequestInit,
  onUnauthorized?: () => void,
): Promise<T> {
  return withWakeUp(() => doPrivateRequest<T>(routePath, init, onUnauthorized))
}

async function doPublicRequest<T>(
  routePath: string,
  init: RequestInit | undefined,
): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${baseUrl}${routePath}`, {
      ...init,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json', ...init?.headers },
    })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    throw new Error('Unable to connect. Please check your internet connection and try again.', { cause: err })
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    const { message, code } = parseErrorBody(body, response.status)
    throw new ApiHttpError(message, response.status, code)
  }
  if (response.status === 204) {
    return undefined as T
  }
  return response.json() as Promise<T>
}

function publicRequest<T>(
  routePath: string,
  init?: RequestInit,
): Promise<T> {
  return withWakeUp(() => doPublicRequest<T>(routePath, init))
}

export interface ClarificationFormApi {
  createForm(input: FormCreate): Promise<FormResponse>
  getFormSuggestions(projectId: string, input: FormSuggestionsRequest): Promise<FormSuggestionsResponse>
  getChatFormSuggestions(chatId: string, input: FormSuggestionsRequest): Promise<FormSuggestionsResponse>
  generateForm(projectId: string, input: GenerateFormRequest): Promise<FormResponse>
  generateChatForm(chatId: string, input: GenerateFormRequest): Promise<FormResponse>
  generateAndPublishProjectForm(projectId: string, input: GenerateFormRequest): Promise<PublishResponse>
  generateAndPublishChatForm(chatId: string, input: GenerateFormRequest): Promise<PublishResponse>
  getFormSuggestionsForSource(source: ClarificationFormSource, input: FormSuggestionsRequest): Promise<FormSuggestionsResponse>
  generateFormForSource(source: ClarificationFormSource, input: GenerateFormRequest): Promise<FormResponse>
  generateAndPublishFormForSource(source: ClarificationFormSource, input: GenerateFormRequest): Promise<PublishResponse>
  getForm(formId: string): Promise<FormResponse>
  updateForm(formId: string, input: FormUpdate): Promise<FormResponse>
  deleteForm(formId: string): Promise<void>
  duplicateForm(formId: string): Promise<FormResponse>
  listProjectForms(projectId: string): Promise<FormSummary[]>
  listChatForms(chatId: string): Promise<FormSummary[]>
  listFormsForSource(source: ClarificationFormSource): Promise<FormSummary[]>
  addQuestion(formId: string, input: QuestionCreate): Promise<QuestionResponse>
  updateQuestion(formId: string, questionId: string, input: QuestionUpdate): Promise<QuestionResponse>
  confirmQuestionLinkage(formId: string, questionId: string): Promise<QuestionResponse>
  reorderQuestions(formId: string, questionIds: string[]): Promise<FormResponse>
  deleteQuestion(formId: string, questionId: string): Promise<void>
  publishForm(formId: string): Promise<PublishResponse>
  rotateToken(formId: string): Promise<PublishResponse>
  closeForm(formId: string): Promise<FormResponse>
  revokeForm(formId: string): Promise<FormResponse>
  listSubmissions(formId: string): Promise<DeveloperSubmissionResponse[]>
  getSubmission(formId: string, submissionId: string): Promise<DeveloperSubmissionResponse>
  reviewSubmission(formId: string, submissionId: string, input: ReviewUpdate): Promise<DeveloperSubmissionResponse>
  applyPreview(formId: string, submissionId: string, input: ApplyPreviewRequest): Promise<ApplyPreviewResponse>
  applySubmission(formId: string, submissionId: string, input: ApplySubmissionRequest): Promise<ApplySubmissionResponse>
  getApplicationStatus(formId: string, submissionId: string): Promise<ApplicationStatusResponse>
}

export interface PublicClarificationFormApi {
  getPublicForm(token: string, signal?: AbortSignal): Promise<PublicFormResponse>
  submitPublicForm(token: string, input: SubmissionRequest, signal?: AbortSignal): Promise<SubmissionResponse>
}

export function createClarificationFormApi(onUnauthorized?: () => void): ClarificationFormApi {
  const req = <T>(path: string, init?: RequestInit) => privateRequest<T>(path, init, onUnauthorized)

  const api: ClarificationFormApi = {
    createForm: (input) => req(FORM_BASE, { method: 'POST', body: JSON.stringify(input) }),
    getFormSuggestions: (projectId, input) =>
      req(`${FORM_BASE}/projects/${encodeURIComponent(projectId)}/suggestions`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    getChatFormSuggestions: (chatId, input) =>
      req(`${FORM_BASE}/chats/${encodeURIComponent(chatId)}/suggestions`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    generateForm: (projectId, input) =>
      req(`${FORM_BASE}/projects/${encodeURIComponent(projectId)}/generate`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    generateChatForm: (chatId, input) =>
      req(`${FORM_BASE}/chats/${encodeURIComponent(chatId)}/generate`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    generateAndPublishProjectForm: (projectId, input) =>
      req(`${FORM_BASE}/projects/${encodeURIComponent(projectId)}/generate-and-publish`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    generateAndPublishChatForm: (chatId, input) =>
      req(`${FORM_BASE}/chats/${encodeURIComponent(chatId)}/generate-and-publish`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    getFormSuggestionsForSource: (source, input) =>
      source.kind === 'project'
        ? api.getFormSuggestions(source.projectId, input)
        : api.getChatFormSuggestions(source.chatId, input),
    generateFormForSource: (source, input) =>
      source.kind === 'project'
        ? api.generateForm(source.projectId, input)
        : api.generateChatForm(source.chatId, input),
    generateAndPublishFormForSource: (source, input) =>
      source.kind === 'project'
        ? api.generateAndPublishProjectForm(source.projectId, input)
        : api.generateAndPublishChatForm(source.chatId, input),
    getForm: (formId) => req(`${FORM_BASE}/manage/${encodeURIComponent(formId)}`),
    updateForm: (formId, input) =>
      req(`${FORM_BASE}/manage/${encodeURIComponent(formId)}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    deleteForm: (formId) =>
      req(`${FORM_BASE}/manage/${encodeURIComponent(formId)}`, { method: 'DELETE' }),
    duplicateForm: (formId) =>
      req(`${FORM_BASE}/manage/${encodeURIComponent(formId)}/duplicate`, { method: 'POST' }),
    listProjectForms: (projectId) =>
      req(`${FORM_BASE}/projects/${encodeURIComponent(projectId)}`),
    listChatForms: (chatId) =>
      req(`${FORM_BASE}/chats/${encodeURIComponent(chatId)}`),
    listFormsForSource: (source) =>
      source.kind === 'project'
        ? api.listProjectForms(source.projectId)
        : api.listChatForms(source.chatId),
    addQuestion: (formId, input) =>
      req(`${FORM_BASE}/manage/${encodeURIComponent(formId)}/questions`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    updateQuestion: (formId, questionId, input) =>
      req(`${FORM_BASE}/manage/${encodeURIComponent(formId)}/questions/${encodeURIComponent(questionId)}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    confirmQuestionLinkage: (formId, questionId) =>
      req(`${FORM_BASE}/manage/${encodeURIComponent(formId)}/questions/${encodeURIComponent(questionId)}/confirm-linkage`, {
        method: 'POST',
      }),
    reorderQuestions: (formId, questionIds) =>
      req(`${FORM_BASE}/manage/${encodeURIComponent(formId)}/questions/order`, {
        method: 'POST',
        body: JSON.stringify({ question_ids: questionIds }),
      }),
    deleteQuestion: (formId, questionId) =>
      req(`${FORM_BASE}/manage/${encodeURIComponent(formId)}/questions/${encodeURIComponent(questionId)}`, {
        method: 'DELETE',
      }),
    publishForm: (formId) =>
      req(`${FORM_BASE}/manage/${encodeURIComponent(formId)}/publish`, { method: 'POST' }),
    rotateToken: (formId) =>
      req(`${FORM_BASE}/manage/${encodeURIComponent(formId)}/rotate-token`, { method: 'POST' }),
    closeForm: (formId) =>
      req(`${FORM_BASE}/manage/${encodeURIComponent(formId)}/close`, { method: 'POST' }),
    revokeForm: (formId) =>
      req(`${FORM_BASE}/manage/${encodeURIComponent(formId)}/revoke`, { method: 'POST' }),
    listSubmissions: (formId) =>
      req(`${FORM_BASE}/manage/${encodeURIComponent(formId)}/submissions`),
    getSubmission: (formId, submissionId) =>
      req(`${FORM_BASE}/manage/${encodeURIComponent(formId)}/submissions/${encodeURIComponent(submissionId)}`),
    reviewSubmission: (formId, submissionId, input) =>
      req(`${FORM_BASE}/manage/${encodeURIComponent(formId)}/submissions/${encodeURIComponent(submissionId)}/review`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    applyPreview: (formId, submissionId, input) =>
      req(`${FORM_BASE}/manage/${encodeURIComponent(formId)}/submissions/${encodeURIComponent(submissionId)}/apply-preview`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    applySubmission: (formId, submissionId, input) =>
      req(`${FORM_BASE}/manage/${encodeURIComponent(formId)}/submissions/${encodeURIComponent(submissionId)}/apply`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    getApplicationStatus: (formId, submissionId) =>
      req(`${FORM_BASE}/manage/${encodeURIComponent(formId)}/submissions/${encodeURIComponent(submissionId)}/application`),
  }
  return api
}

export const publicClarificationFormApi: PublicClarificationFormApi = {
  getPublicForm: (token, signal) =>
    publicRequest(`${FORM_BASE}/${encodeURIComponent(token)}`, { signal }),
  submitPublicForm: (token, input, signal) =>
    publicRequest(`${FORM_BASE}/${encodeURIComponent(token)}/submit`, {
      method: 'POST',
      body: JSON.stringify(input),
      signal,
    }),
}

class SavedMap<T> {
  constructor(private readonly key: string) {}
  private read(): Map<string, T> {
    return new Map(JSON.parse(localStorage.getItem(this.key) ?? '[]'))
  }
  get(id: string) { return this.read().get(id) }
  entries() { return this.read().entries() }
  values() { return this.read().values() }
  set(id: string, value: T) {
    const map = this.read()
    map.set(id, value)
    localStorage.setItem(this.key, JSON.stringify([...map]))
  }
  delete(id: string) {
    const map = this.read()
    map.delete(id)
    localStorage.setItem(this.key, JSON.stringify([...map]))
  }
}
const savedForms = new SavedMap<FormResponse>('briefready:demo:forms')
const savedSubmissions = new SavedMap<DeveloperSubmissionResponse[]>('briefready:demo:responses')

interface Publication {
  credential: string
  remoteId?: string
  questions?: Record<string, string>
}
const publications = new SavedMap<Publication>('briefready:demo:publications')
const applications = new SavedMap<ApplicationStatusResponse>('briefready:demo:applications')

async function publicationRequest<T>(formId: string, action: string, method = 'POST') {
  const publication = publications.get(formId)
  if (!publication?.remoteId) throw new Error('Publish the form first.')
  return publicRequest<T>(`${FORM_BASE}/manage/${publication.remoteId}/${action}`, {
    method, headers: { Authorization: `Bearer ${publication.credential}` },
  })
}

async function suggestions(projectId: string | null, chatId: string | null, input: FormSuggestionsRequest): Promise<FormSuggestionsResponse> {
  const scope = projectId ?? 'standalone'
  const chats = chatId ? [{ id: chatId }] : await demoStore.listChats(scope)
  const ledger = projectId ? await demoStore.getProjectRequirementLedger!(projectId) : null
  let questions = ledger?.questions ?? []
  let summary = ledger?.brief_markdown ?? ''
  let requirements = ledger?.requirements ?? []
  if (input.analysis_run_id || chatId) {
    for (const chat of chats) {
      const runs = await demoStore.listAnalyses(scope, chat.id)
      const match = input.analysis_run_id ? runs.find(r => r.id === input.analysis_run_id) : runs[0]
      if (!match) continue
      const { response } = await demoStore.getAnalysis(scope, chat.id, match.id)
      questions = response.questions
      summary = response.brief_markdown
      requirements = response.requirements
      break
    }
  }
  const source_type = input.source_type ?? (chatId ? 'analysis_run' : 'project_ledger')
  const project_id = projectId ?? `standalone:${chatId}`
  return { project_id, source_type, analysis_run_id: input.analysis_run_id, proposed_brief_summary: summary, warnings: [],
    ledger_fingerprint: ledger?.records.map(r => r.stable_id + r.history.length).join('|') ?? '',
    suggestions: questions.filter(q => (!input.question_ids || input.question_ids.includes(q.id)) && (!input.blocking_only || q.blocking))
      .slice(0, input.max_questions ?? 20).map((q, i) => {
        const linked = requirements.filter(req => q.requirement_ids.includes(req.id)).map(req => req.stable_id || req.statement.toLowerCase().trim())
        return { source_question_id: q.id, question_text: q.question, question_type: q.answer_spec?.question_type ?? 'long_text',
          options: q.answer_spec?.options ?? [], validation_config: q.answer_spec?.validation_config ?? {}, description: q.reason, display_order: i + 1,
          required: q.blocking, priority: q.priority, blocking: q.blocking, ambiguity: q.ambiguity, reason: q.reason, warnings: [],
          provenance: { schema_version: 1, source_type, project_id, analysis_run_id: input.analysis_run_id, source_question_id: q.id,
            stable_requirement_ids: linked, requirement_revisions: [], ambiguity: q.ambiguity, blocking: q.blocking,
            linkage_status: linked.length ? 'verified' : 'unlinked', warnings: [], original_snapshot: {} } }
      }) }
}

function editableForm(formId: string) {
  const form = savedForms.get(formId)
  if (!form) throw new ApiHttpError('Form not found', 404)
  if (form.status !== 'draft') throw new ApiHttpError('Published forms cannot be edited.', 409)
  return form
}

function nowIso(): string {
  return new Date().toISOString()
}

function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`
}

function createSuggestedForm(source: Pick<FormCreate, 'chat_id' | 'project_id'>, input: GenerateFormRequest, result: FormSuggestionsResponse) {
  if (!result.suggestions.length) throw new Error('No eligible clarification questions were found.')
  return demoForms.createForm({ ...source, ...input, brief_summary: input.brief_summary ?? '',
    questions: result.suggestions.map(q => ({ ...q, source_metadata: q.provenance as unknown as Record<string, unknown> })) })
}

export const demoForms: ClarificationFormApi = {
  async createForm(input) {
    const id = makeId('form')
    const now = nowIso()
    const form: FormResponse = {
      id,
      project_id: input.project_id ?? null,
      chat_id: input.chat_id ?? null,
      title: input.title,
      description: input.description ?? '',
      brief_summary: input.brief_summary ?? '',
      status: 'draft',
      expires_at: input.expires_at ?? null,
      published_at: null,
      closed_at: null,
      revoked_at: null,
      created_at: now,
      updated_at: now,
      max_submissions: input.max_submissions ?? 1,
      questions: (input.questions ?? []).map((q, idx) => ({
        ...q,
        id: makeId('q'),
        display_order: q.display_order ?? idx + 1,
        created_at: now,
        updated_at: now,
      })),
    }
    savedForms.set(id, form)
    return structuredClone(form)
  },
  getFormSuggestions: (projectId, input) => suggestions(projectId, null, input),
  getChatFormSuggestions: (chatId, input) => suggestions(null, chatId, input),
  async generateForm(projectId, input) {
    const result = await suggestions(projectId, null, input)
    return createSuggestedForm({ project_id: projectId }, input, result)
  },
  async generateChatForm(chatId, input) {
    const result = await suggestions(null, chatId, input)
    return createSuggestedForm({ chat_id: chatId }, input, result)
  },
  async generateAndPublishProjectForm(projectId, input) {
    const draft = await demoForms.generateForm(projectId, input)
    return demoForms.publishForm(draft.id)
  },
  async generateAndPublishChatForm(chatId, input) {
    const draft = await demoForms.generateChatForm(chatId, input)
    return demoForms.publishForm(draft.id)
  },
  async getFormSuggestionsForSource(source, input) {
    return source.kind === 'project'
      ? demoForms.getFormSuggestions(source.projectId, input)
      : demoForms.getChatFormSuggestions(source.chatId, input)
  },
  async generateFormForSource(source, input) {
    return source.kind === 'project'
      ? demoForms.generateForm(source.projectId, input)
      : demoForms.generateChatForm(source.chatId, input)
  },
  async generateAndPublishFormForSource(source, input) {
    return source.kind === 'project'
      ? demoForms.generateAndPublishProjectForm(source.projectId, input)
      : demoForms.generateAndPublishChatForm(source.chatId, input)
  },
  async getForm(formId) {
    const form = savedForms.get(formId)
    if (!form) throw new ApiHttpError('Form not found', 404)
    return structuredClone(form)
  },
  async updateForm(formId, input) {
    const form = editableForm(formId)
    Object.assign(form, input, { updated_at: nowIso() })
    savedForms.set(formId, form)
    return structuredClone(form)
  },
  async deleteForm(formId) {
    editableForm(formId)
    savedForms.delete(formId)
  },
  async duplicateForm(formId) {
    const form = savedForms.get(formId)
    if (!form) throw new ApiHttpError('Form not found', 404)
    return demoForms.createForm({
      project_id: form.project_id,
      chat_id: form.chat_id,
      title: `${form.title} (Copy)`,
      description: form.description,
      brief_summary: form.brief_summary,
      expires_at: form.expires_at,
      max_submissions: form.max_submissions,
      questions: form.questions.map((q) => ({
        question_text: q.question_text,
        question_type: q.question_type,
        description: q.description,
        required: q.required,
        display_order: q.display_order,
        options: q.options,
        validation_config: q.validation_config,
      })),
    })
  },
  async listProjectForms(projectId) {
    return Array.from(savedForms.values())
      .filter((f) => f.project_id === projectId)
      .map((f) => ({
        id: f.id,
        project_id: f.project_id,
        chat_id: f.chat_id,
        title: f.title,
        status: f.status,
        expires_at: f.expires_at,
        published_at: f.published_at,
        submission_count: (savedSubmissions.get(f.id) ?? []).length,
      }))
  },
  async listChatForms(chatId) {
    return Array.from(savedForms.values())
      .filter((f) => f.project_id === null && f.chat_id === chatId)
      .map((f) => ({
        id: f.id,
        project_id: f.project_id,
        chat_id: f.chat_id,
        title: f.title,
        status: f.status,
        expires_at: f.expires_at,
        published_at: f.published_at,
        submission_count: (savedSubmissions.get(f.id) ?? []).length,
      }))
  },
  async listFormsForSource(source) {
    return source.kind === 'project'
      ? demoForms.listProjectForms(source.projectId)
      : demoForms.listChatForms(source.chatId)
  },
  async addQuestion(formId, input) {
    const form = editableForm(formId)
    const now = nowIso()
    const q: QuestionResponse = {
      ...input,
      id: makeId('q'),
      created_at: now,
      updated_at: now,
    }
    form.questions.push(q)
    form.updated_at = now
    savedForms.set(formId, form)
    return structuredClone(q)
  },
  async updateQuestion(formId, questionId, input) {
    const form = editableForm(formId)
    const q = form.questions.find((item) => item.id === questionId)
    if (!q) throw new ApiHttpError('Question not found', 404)
    Object.assign(q, input, { updated_at: nowIso() })
    savedForms.set(formId, form)
    return structuredClone(q)
  },
  async confirmQuestionLinkage(formId, questionId) {
    const form = editableForm(formId)
    const q = form.questions.find((item) => item.id === questionId)
    if (!q) throw new ApiHttpError('Question not found', 404)
    savedForms.set(formId, form)
    return structuredClone(q)
  },
  async reorderQuestions(formId, questionIds) {
    const form = editableForm(formId)
    const byId = new Map(form.questions.map((q) => [q.id, q]))
    if (new Set(questionIds).size !== byId.size || questionIds.length !== byId.size || questionIds.some(id => !byId.has(id))) throw new Error('Include each question once.')
    form.questions = questionIds
      .map((id, idx) => {
        const q = byId.get(id)
        if (!q) return null
        return { ...q, display_order: idx + 1 }
      })
      .filter((q): q is QuestionResponse => q !== null)
    savedForms.set(formId, form)
    return structuredClone(form)
  },
  async deleteQuestion(formId, questionId) {
    const form = editableForm(formId)
    form.questions = form.questions.filter((q) => q.id !== questionId)
    savedForms.set(formId, form)
  },
  async publishForm(formId) {
    const form = editableForm(formId)
    const publication = publications.get(formId) ?? { credential: crypto.randomUUID() }
    publications.set(formId, publication)
    const { title, description, brief_summary, expires_at, max_submissions } = form
    const questions = form.questions.map(({ question_text, description, question_type, required, display_order, options, validation_config }) =>
      ({ question_text, description, question_type, required, display_order, options, validation_config }))
    const shared = await publicRequest<PublishResponse>(`${FORM_BASE}/shared/publish`, {
      method: 'POST', headers: { Authorization: `Bearer ${publication.credential}` },
      body: JSON.stringify({ title, description, brief_summary, expires_at, max_submissions, questions }),
    })
    publications.set(formId, { ...publication, remoteId: shared.id, questions: Object.fromEntries(shared.questions.map(q =>
      [q.id, form.questions.find(local => local.display_order === q.display_order)!.id])) })
    form.status = shared.status
    form.published_at = shared.published_at
    savedForms.set(formId, form)
    return { ...form, public_token: shared.public_token, share_url: shared.share_url ?? `${window.location.origin}/clarification/${shared.public_token}` }
  },
  async rotateToken(formId) {
    const shared = await publicationRequest<PublishResponse>(formId, 'rotate-token')
    return { ...await demoForms.getForm(formId), public_token: shared.public_token, share_url: shared.share_url ?? `${window.location.origin}/clarification/${shared.public_token}` }
  },
  async closeForm(formId) {
    const shared = await publicationRequest<FormResponse>(formId, 'close')
    const form = { ...await demoForms.getForm(formId), status: shared.status, closed_at: shared.closed_at }
    savedForms.set(formId, form)
    return form
  },
  async revokeForm(formId) {
    const shared = await publicationRequest<FormResponse>(formId, 'revoke')
    const form = { ...await demoForms.getForm(formId), status: shared.status, revoked_at: shared.revoked_at }
    savedForms.set(formId, form)
    return form
  },
  async listSubmissions(formId) {
    const publication = publications.get(formId)
    if (!publication?.remoteId) return []
    const rows = await publicationRequest<DeveloperSubmissionResponse[]>(formId, 'submissions?limit=100', 'GET')
    const previous = savedSubmissions.get(formId) ?? []
    const result = rows.map(row => {
      const review = previous.find(s => s.id === row.id)
      return { ...row, form_id: formId, review_status: review?.review_status ?? row.review_status,
        reviewed_at: review?.reviewed_at ?? null, developer_note: review?.developer_note ?? null,
        answers: Object.fromEntries(Object.entries(row.answers).map(([id, value]) => [publication.questions?.[id] ?? id, value])) }
    })
    savedSubmissions.set(formId, result)
    return result
  },
  async getSubmission(formId, submissionId) {
    const sub = (savedSubmissions.get(formId) ?? []).find((s) => s.id === submissionId)
    if (!sub) throw new ApiHttpError('Submission not found', 404)
    return structuredClone(sub)
  },
  async reviewSubmission(formId, submissionId, input) {
    const subs = savedSubmissions.get(formId) ?? []
    const sub = subs.find((s) => s.id === submissionId)
    if (!sub) throw new ApiHttpError('Submission not found', 404)
    sub.review_status = input.review_status
    sub.developer_note = input.developer_note ?? sub.developer_note
    sub.reviewed_at = input.review_status === 'reviewed' ? nowIso() : null
    savedSubmissions.set(formId, subs)
    return structuredClone(sub)
  },
  async applyPreview(formId, submissionId) {
    const form = await demoForms.getForm(formId)
    const submission = await demoForms.getSubmission(formId, submissionId)
    const ledger = form.project_id ? await demoStore.getProjectRequirementLedger!(form.project_id) : null
    const items = form.questions.map(q => {
      const answer = submission.answers[q.id]
      const value = isChoiceAnswer(answer) ? [...answer.selected.map(id => q.options.find(o => o.id === id)?.label ?? id), answer.other_text].filter(Boolean).join(', ') : String(answer ?? '')
      const refs = q.source_metadata?.stable_requirement_ids
      return { question_id: q.id, question_text: q.question_text, question_type: q.question_type, rendered_response: value,
        meaningful: isAnswered(q, answer), stable_requirement_ids: Array.isArray(refs) ? refs.map(String) : [],
        requirement_states: [], linkage_status: String(q.source_metadata?.linkage_status ?? 'unlinked'), warnings: [] }
    })
    const eligible = submission.review_status === 'reviewed' && items.some(i => i.meaningful)
    return { form_id: formId, submission_id: submissionId, project_id: form.project_id ?? `standalone:${form.chat_id}`,
      review_status: submission.review_status, eligible, eligibility_reasons: eligible ? [] : ['Review the response before applying answers.'],
      ledger_fingerprint: JSON.stringify(ledger?.records.map(r => [r.stable_id, r.history.length]) ?? []), items, warnings: [] }
  },
  async applySubmission(formId, submissionId, input) {
    const key = formId + ':' + submissionId
    const previous = applications.get(key)
    if (previous) return { ...previous.result_summary as unknown as ApplySubmissionResponse, replayed: true }
    const form = await demoForms.getForm(formId)
    const preview = await demoForms.applyPreview(formId, submissionId, input)
    if (!preview.eligible || (input.expected_ledger_fingerprint && input.expected_ledger_fingerprint !== preview.ledger_fingerprint))
      throw new Error('Refresh and review the response before applying answers.')
    const selected = preview.items.filter(i => i.meaningful && input.question_ids.includes(i.question_id))
    if (!selected.length) throw new Error('Select at least one answer.')
    const text = selected.map(i => `${i.question_text}\nClient answer: ${i.rendered_response}`).join('\n\n')
    const { run } = await demoStore.quickAnalysis({ project_id: form.project_id, chat_id: form.chat_id ?? input.chat_id,
      request_token: key, input: { text, project_type: 'unknown', source_id: 'client_clarification' } })
    const result: ApplySubmissionResponse = { application_id: crypto.randomUUID(), status: 'completed', analysis_run_id: run.id, replayed: false,
      applied_question_ids: selected.map(i => i.question_id), skipped_question_ids: [], requirements_resolved: [],
      requirements_remaining_unresolved: [], new_requirements: run.response.requirements.map(r => r.id), requirements_needing_review: [], warnings: [], project_outputs: {} }
    applications.set(key, { application_id: result.application_id, submission_id: submissionId, form_id: formId, project_id: preview.project_id,
      status: 'completed', selected_question_ids: result.applied_question_ids, resulting_analysis_run_id: run.id, result_summary: { ...result },
      failure_code: null, created_at: nowIso(), completed_at: nowIso() })
    return result
  },
  async getApplicationStatus(formId, submissionId) {
    const application = applications.get(formId + ':' + submissionId)
    if (!application) throw new ApiHttpError('Application not found', 404)
    return application
  },
}

export const clarificationFormApi = createClarificationFormApi()
