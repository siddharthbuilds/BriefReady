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
  const projects = await api.listProjects()
  assert.ok(projects.length >= 2)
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
  console.log('Demo seed, version comparisons, generated forms, edits, deletion and fresh workspaces passed.')
} finally {
  await server.close()
}
