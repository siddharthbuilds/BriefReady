import type { ProjectVersionDetail, SnapshotRequirement, VersionComparison, VersionRequirementChange, VersionGraphEdge, VersionComparisonSummary } from '../types/projectVersions'

export function compareVersions(base: ProjectVersionDetail, target: ProjectVersionDetail, projectId: string): VersionComparison {
  const before = (base.snapshot.requirements ?? []) as SnapshotRequirement[]
  const after = (target.snapshot.requirements ?? []) as SnapshotRequirement[]
  const beforeMap = new Map(before.map((item) => [item.stable_id, item]))
  const afterMap = new Map(after.map((item) => [item.stable_id, item]))
  const changes: VersionRequirementChange[] = []
  for (const item of [...before, ...after.filter((item) => !beforeMap.has(item.stable_id))]) {
    const old = beforeMap.get(item.stable_id) ?? null
    const current = afterMap.get(item.stable_id) ?? null
    let change_type: VersionRequirementChange['change_type'] = 'common'
    const flags = old && current ? (['statement', 'status', 'lifecycle', 'modality', 'polarity'] as const).filter(key => old[key] !== current[key]) : []
    if (!old) change_type = 'added'
    else if (!current) change_type = 'removed'
    else if (flags.length) {
      if (current.lifecycle === 'rejected' || current.lifecycle === 'superseded') change_type = current.lifecycle
      else if (current.last_event?.change === 'clarified' || (current.status === 'confirmed' && old.status !== current.status)) change_type = 'clarified'
      else change_type = 'modified'
    }
    const explanations: Record<typeof change_type, string> = {
      common: 'Requirement is unchanged.', added: 'Requirement added in the target version.', removed: 'Requirement is absent from the target version.',
      modified: 'Requirement changed in the target version.', clarified: 'Requirement was clarified.', rejected: 'Requirement was rejected.', superseded: 'Requirement was superseded.',
    }
    changes.push({ change_type, match_method: old && current ? 'stable_id' : 'unresolved', base: old, target: current,
      flags, explanation: explanations[change_type], similarity_score: null })
  }
  const unresolved = after.filter((item) => item.conflicts_with?.length).flatMap((item) => item.conflicts_with!.map((related) => ({
    id: `conflict-${item.stable_id}-${related}`, base_requirement_id: related, target_requirement_id: item.stable_id, related_requirement_id: related,
    source: 'ledger' as const, classification: 'unresolved' as const, explanation: 'The target requirement may conflict with an earlier requirement.', review_recommended: true,
    evidence: [...(beforeMap.get(related)?.evidence ?? []), ...(item.evidence ?? [])],
  })))
  const summary: VersionComparisonSummary = { common: 0, added: 0, removed: 0, modified: 0, clarified: 0, superseded: 0, rejected: 0, uncertain: 0, unresolved_conflicts: unresolved.length }
  changes.forEach((item) => { summary[item.change_type] += 1 })
  const nodes = changes.flatMap((item) => [item.base && { id: `${base.id}:${item.base.stable_id}`, version_id: base.id, stable_requirement_id: item.base.stable_id, label: item.base.statement, status: item.base.status, lifecycle: item.base.lifecycle, change_type: item.change_type }, item.target && { id: `${target.id}:${item.target.stable_id}`, version_id: target.id, stable_requirement_id: item.target.stable_id, label: item.target.statement, status: item.target.status, lifecycle: item.target.lifecycle, change_type: item.change_type }].filter((node) => node !== null))
  const edges: VersionGraphEdge[] = changes.filter((item) => item.base && item.target).map((item) => ({ id: `edge-${item.base!.stable_id}`, source: `${base.id}:${item.base!.stable_id}`, target: `${target.id}:${item.target!.stable_id}`, relationship: item.change_type === 'clarified' ? 'clarified' : item.change_type === 'modified' ? 'modified' : 'common', explanation: item.explanation }))
  unresolved.forEach((conflict) => edges.push({ id: conflict.id, source: `${base.id}:${conflict.related_requirement_id}`, target: `${target.id}:${conflict.target_requirement_id}`, relationship: 'contradicts', explanation: conflict.explanation }))
  return { project_id: projectId, base_version_id: base.id, target_version_id: target.id, snapshot_format: 'project_requirement_ledger', schema_version: 1, comparison_status: 'complete', semantic_status: 'off', changes, conflicts: unresolved, summary, warnings: [], graph: { nodes, edges, summary } }
}
