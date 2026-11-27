import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { ResourceEntry, SkillEntry } from './types'

type DependencyConfig = Record<string, string[]>

export async function loadDependencyConfig(bbskillsPath: string): Promise<DependencyConfig> {
  if (!bbskillsPath) return {}
  try {
    const raw = JSON.parse(
      await fs.readFile(path.join(bbskillsPath, 'skill-dependencies.json'), 'utf8')
    ) as unknown
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const obj = raw as Record<string, unknown>
    const source =
      obj.dependencies && typeof obj.dependencies === 'object' && !Array.isArray(obj.dependencies)
        ? (obj.dependencies as Record<string, unknown>)
        : obj

    const result: DependencyConfig = {}
    for (const [skillId, value] of Object.entries(source)) {
      if (Array.isArray(value)) {
        result[skillId] = value.filter((item): item is string => typeof item === 'string')
      }
    }
    return result
  } catch {
    return {}
  }
}

/**
 * Extracts relative sibling directory references (`../<sibling>/`) from SKILL.md
 * that correspond to non-skill ResourceEntry directories in the same category.
 */
export function extractRelativeSiblingDeps(
  markdown: string,
  category: string,
  resourceById: ReadonlyMap<string, ResourceEntry>
): string[] {
  const found = new Set<string>()
  const re = /\.\.\/([^/\s)"'<>`]+)\//g
  let match: RegExpExecArray | null
  while ((match = re.exec(markdown))) {
    const siblingFolder = match[1]
    if (!siblingFolder || siblingFolder === '.' || siblingFolder === '..') continue
    const candidateId = `${category}/${siblingFolder}`
    if (resourceById.has(candidateId)) {
      found.add(candidateId)
    }
  }
  return [...found].sort()
}

export async function detectSkillDependencyIds(
  skill: Pick<SkillEntry, 'id' | 'category' | 'path'>,
  resourceById: ReadonlyMap<string, ResourceEntry>,
  config: DependencyConfig
): Promise<string[]> {
  const ids = new Set<string>()

  for (const configuredId of config[skill.id] ?? []) {
    if (resourceById.has(configuredId)) {
      ids.add(configuredId)
    }
  }

  try {
    const markdown = await fs.readFile(path.join(skill.path, 'SKILL.md'), 'utf8')
    for (const detectedId of extractRelativeSiblingDeps(markdown, skill.category, resourceById)) {
      ids.add(detectedId)
    }
  } catch {
    // Missing/unreadable SKILL.md is reported by scanner.
  }

  return [...ids].sort()
}

export async function populateSkillDependencies(
  skills: readonly SkillEntry[],
  resources: readonly ResourceEntry[],
  bbskillsPath: string
): Promise<SkillEntry[]> {
  if (skills.length === 0 || resources.length === 0) {
    return skills.map((s) => ({ ...s, dependencyIds: [] }))
  }
  const resourceById = new Map(resources.map((r) => [r.id, r]))
  const config = await loadDependencyConfig(bbskillsPath)
  return Promise.all(
    skills.map(async (skill) => ({
      ...skill,
      dependencyIds: await detectSkillDependencyIds(skill, resourceById, config)
    }))
  )
}

export async function resolveDependencies(
  selected: readonly SkillEntry[],
  resources: readonly ResourceEntry[],
  bbskillsPath: string
): Promise<ResourceEntry[]> {
  if (selected.length === 0 || resources.length === 0) return []
  const resourceById = new Map(resources.map((r) => [r.id, r]))
  const config = await loadDependencyConfig(bbskillsPath)
  const resolved = new Map<string, ResourceEntry>()

  for (const skill of selected) {
    for (const precomputedId of skill.dependencyIds ?? []) {
      const resource = resourceById.get(precomputedId)
      if (resource) resolved.set(resource.id, resource)
    }

    const detected = await detectSkillDependencyIds(skill, resourceById, config)
    for (const depId of detected) {
      const resource = resourceById.get(depId)
      if (resource) resolved.set(resource.id, resource)
    }
  }

  return [...resolved.values()].sort((a, b) => a.id.localeCompare(b.id))
}

export function findUnusedManagedResources(
  currentNames: readonly string[],
  required: readonly ResourceEntry[]
): string[] {
  const requiredNames = new Set(required.map((r) => r.folderName))
  return currentNames.filter((name) => !requiredNames.has(name))
}
