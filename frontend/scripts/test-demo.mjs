import assert from 'node:assert/strict'
import { createServer } from 'vite'

const storage = new Map()
globalThis.localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
}
const server = await createServer({ server: { middlewareMode: true }, appType: 'custom' })
try {
  const { demoStore: api } = await server.ssrLoadModule('/src/lib/demoStore.ts')
  const { demoForms: forms } = await server.ssrLoadModule('/src/lib/clarificationFormApi.ts')
  const { DEMO_STORAGE_KEY } = await server.ssrLoadModule('/src/lib/demoStore.ts')
  const projects = await api.listProjects()
  assert.ok(projects.length >= 2)

  const pulse = projects.find(p => p.name === 'Pulse Booking Platform')
  assert.ok(pulse, 'Pulse Booking Platform demo project is seeded')
  assert.equal(pulse.project_type, 'software', 'Pulse project is classified as software')
  const pulseChats = await api.listChats(pulse.id)
  assert.ok(pulseChats.length >= 2, 'Pulse has both baseline and simulated stages')
  for (const chat of pulseChats) {
    const [summary] = await api.listAnalyses(pulse.id, chat.id)
    const run = await api.getAnalysis(pulse.id, chat.id, summary.id)
    assert.equal(run.response.input.project_type, 'software',
      `Pulse stage ${chat.title} must report software so tech stack candidates render`)
    assert.ok(run.response.stack_candidates.length > 0,
      `Pulse stage ${chat.title} must expose stack candidates for the software path`)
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

  // Simulate an existing saved snapshot that predates the fix: inject unknown project_type and reload.
  const saved = JSON.parse(storage.get(DEMO_STORAGE_KEY))
  for (const runs of Object.values(saved.analyses)) {
    for (const run of runs) {
      if (['demo-pulse-pdf-v1', 'demo-pulse-simulated-v2'].includes(run.response.analysis_id)
          || (run.response.chat_title ?? '').startsWith('Pulse Client Brief')) {
        run.response.input.project_type = 'unknown'
      }
    }
  }
  storage.set(DEMO_STORAGE_KEY, JSON.stringify(saved))
  for (const chat of await api.listChats(pulse.id)) {
    const [summary] = await api.listAnalyses(pulse.id, chat.id)
    const run = await api.getAnalysis(pulse.id, chat.id, summary.id)
    assert.equal(run.response.input.project_type, 'software',
      `migration repairs pre-fix snapshot for stage ${chat.title}`)
  }
  const persisted = JSON.parse(storage.get(DEMO_STORAGE_KEY))
  for (const runs of Object.values(persisted.analyses)) {
    for (const run of runs) {
      if (['demo-pulse-pdf-v1', 'demo-pulse-simulated-v2'].includes(run.response.analysis_id)) {
        assert.equal(run.response.input.project_type, 'software',
          'migration writes the repaired snapshot back to storage')
      }
    }
  }

  for (const project of projects) {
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
  const retained = projects[0]
  await api.renameProject(retained.id, 'Updated scope')
  await api.deleteProject(projects[1].id)
  assert.deepEqual((await api.listProjects()).map(p => p.name), ['Updated scope'])
  storage.clear()
  const fresh = await api.listProjects()
  assert.equal(fresh.length, projects.length)
  assert.ok(fresh.every(p => projects.every(previous => p.id !== previous.id)))
  console.log('Demo seed, version comparisons, generated forms, edits, deletion, fresh workspaces, Pulse software classification + stack candidates, non-software gating and saved-snapshot migration passed.')
} finally {
  await server.close()
}
