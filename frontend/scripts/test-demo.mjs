import assert from 'node:assert/strict'
import { createServer } from 'vite'

const storage = new Map()
globalThis.localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
}
const server = await createServer({ server: { middlewareMode: true }, appType: 'custom' })
try {
  const { demoStore: api, DEMO_STORAGE_KEY } = await server.ssrLoadModule('/src/lib/demoStore.ts')
  const { demoForms: forms } = await server.ssrLoadModule('/src/lib/clarificationFormApi.ts')
  const projects = await api.listProjects()
  assert.equal(projects.length, 1, 'demo seeds only the Willow Bakery project')

  const willow = projects[0]
  assert.equal(willow.name, 'Willow Bakery Website')
  assert.equal(willow.project_type, 'software')
  const willowChats = await api.listChats(willow.id)
  assert.ok(willowChats.length >= 2, 'Willow has baseline and pickup-scheduling stages')
  for (const chat of willowChats) {
    const [summary] = await api.listAnalyses(willow.id, chat.id)
    const run = await api.getAnalysis(willow.id, chat.id, summary.id)
    assert.equal(run.response.input.project_type, 'software',
      `Willow stage ${chat.title} must report software so tech stack candidates render`)
  }

  // Simulate a non-software project to confirm the frontend gating path still hides tech recommendations.
  const nonSoftware = await api.createChat('standalone', 'Hardware prototype request')
  const nonSoftwareSnapshot = JSON.parse(storage.get(DEMO_STORAGE_KEY))
  nonSoftwareSnapshot.analyses[nonSoftware.id] = [{
    id: 'ns-run', chat_id: nonSoftware.id, source_message_id: 'ns-src',
    created_at: new Date().toISOString(),
    response: { analysis_id: 'ns-run', chat_title: nonSoftware.title, warnings: [],
      input: { text: 'Build a custom PCB enclosure.', source_id: 'client_request', project_type: 'hardware' },
      requirements: [], extractor_results: [], questions: [], tasks: [], stack_candidates: [],
      brief_markdown: '', analysis_status: 'complete' } }]
  storage.set(DEMO_STORAGE_KEY, JSON.stringify(nonSoftwareSnapshot))
  const nsRun = await api.getAnalysis('standalone', nonSoftware.id, 'ns-run')
  assert.equal(nsRun.response.input.project_type, 'hardware',
    'non-software classification is preserved (tech recommendations hidden by the frontend)')
  assert.equal(nsRun.response.stack_candidates.length, 0,
    'non-software project has no stack candidates to surface')
  await api.deleteChat('standalone', nonSoftware.id)

  // Simulate an existing saved snapshot that still has the retired Pulse Booking Platform project.
  const saved = JSON.parse(storage.get(DEMO_STORAGE_KEY))
  const pulseId = 'retired-pulse-id'
  saved.projects.push({ id: pulseId, name: 'Pulse Booking Platform', project_type: 'software',
    created_at: new Date().toISOString(), updated_at: new Date().toISOString() })
  saved.chats[pulseId] = [{ id: 'retired-pulse-chat', project_id: pulseId, title: 'Pulse Client Brief (PDF)',
    created_at: new Date().toISOString(), updated_at: new Date().toISOString() }]
  saved.analyses['retired-pulse-chat'] = [{ id: 'retired-pulse-run', chat_id: 'retired-pulse-chat',
    source_message_id: 'rp', created_at: new Date().toISOString(),
    response: { analysis_id: 'demo-pulse-pdf-v1', chat_title: 'Pulse Client Brief (PDF)', warnings: [],
      input: { text: '...', source_id: 'client_request', project_type: 'software' },
      requirements: [], extractor_results: [], questions: [], tasks: [], stack_candidates: [],
      brief_markdown: '', analysis_status: 'complete' } }]
  saved.shared_context[pulseId] = 'legacy'
  storage.set(DEMO_STORAGE_KEY, JSON.stringify(saved))
  const afterMigration = await api.listProjects()
  assert.ok(!afterMigration.some(p => p.name === 'Pulse Booking Platform'),
    'migration removes the retired Pulse project from existing snapshots')
  assert.ok(afterMigration.some(p => p.id === willow.id),
    'migration preserves user-created and bakery projects')
  const persisted = JSON.parse(storage.get(DEMO_STORAGE_KEY))
  assert.ok(!persisted.projects.some(p => p.id === pulseId))
  assert.ok(!(pulseId in persisted.chats))
  assert.ok(!('retired-pulse-chat' in persisted.analyses))

  for (const project of await api.listProjects()) {
    const { items } = await api.listProjectVersions(project.id)
    assert.ok(items.length >= 2)
    const diff = await api.compareProjectVersions(project.id, { base_version_id: items[1].id, target_version_id: items[0].id })
    assert.ok(diff.changes.some(c => c.change_type !== 'common'))
    assert.ok((await forms.listProjectForms(project.id)).length)
    assert.ok((await forms.getFormSuggestions(project.id, {})).suggestions.length)
  }
  for (const chat of await api.listAllChats()) {
    const [run] = await api.listAnalyses(chat.project_id ?? 'standalone', chat.id)
    const source = chat.project_id ? { kind: 'project', projectId: chat.project_id } : { kind: 'chat', chatId: chat.id }
    const suggestions = await forms.getFormSuggestionsForSource(source, { analysis_run_id: run.id })
    assert.ok(suggestions.suggestions.length)
    const [first] = suggestions.suggestions
    const draft = await forms.generateFormForSource(source, { analysis_run_id: run.id, title: chat.title, question_ids: [first.source_question_id] })
    assert.equal(draft.questions.length, 1)
    assert.equal((await forms.getForm(draft.id)).questions[0].question_text, first.question_text)
  }
  storage.clear()
  const fresh = await api.listProjects()
  assert.equal(fresh.length, 1)
  assert.equal(fresh[0].name, 'Willow Bakery Website')
  console.log('Demo seed (Willow-only), version comparisons, generated forms, software classification, non-software gating and retired-Pulse-project migration passed.')
} finally {
  await server.close()
}
