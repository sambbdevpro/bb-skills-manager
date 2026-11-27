import { promises as fs } from 'node:fs'
import path from 'node:path'
import { populateSkillDependencies } from './dependencies'
import { parseFrontmatter, type SkillFrontmatter } from './frontmatter'
import {
  isInsideAnyRoot,
  relativePosixFromRoots,
  resolveCandidateRoots,
  resolveLinkTarget
} from './path-utils'
import type { BotInfo, BotSkillEntry, Catalog, ResourceEntry, SkillEntry } from './types'

const FALLBACK_CATEGORIES = ['design', 'video', 'marketing', 'devops-security', 'research']

async function listSubdirectories(dir: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true })
    const result: string[] = []
    for (const entry of entries) {
      if (entry.isDirectory()) {
        result.push(entry.name)
      } else if (entry.isSymbolicLink()) {
        try {
          const st = await fs.stat(path.join(dir, entry.name))
          if (st.isDirectory()) result.push(entry.name)
        } catch {
          // Ignore broken symlinks when enumerating category subdirs.
        }
      }
    }
    return result.sort((a, b) => a.localeCompare(b))
  } catch {
    return []
  }
}

async function classifyBotSkillEntry(
  entryPath: string,
  name: string,
  bbskillsRoots: readonly string[]
): Promise<BotSkillEntry | null> {
  let st
  try {
    st = await fs.lstat(entryPath)
  } catch {
    return { name, path: entryPath, kind: 'broken-junction' }
  }

  if (st.isSymbolicLink()) {
    const link = await resolveLinkTarget(entryPath)
    if (link.broken) {
      const skillId =
        link.rawTarget && bbskillsRoots.length > 0
          ? relativePosixFromRoots(link.rawTarget, bbskillsRoots)
          : undefined
      return {
        name,
        path: entryPath,
        kind: 'broken-junction',
        ...(link.rawTarget ? { target: link.rawTarget } : {}),
        ...(skillId ? { skillId } : {})
      }
    }

    const target = link.realTarget ?? link.rawTarget
    const isManaged =
      Boolean(target) && bbskillsRoots.length > 0 && isInsideAnyRoot(target!, bbskillsRoots)
    const skillId = isManaged && target ? relativePosixFromRoots(target, bbskillsRoots) : undefined
    return {
      name,
      path: entryPath,
      kind: isManaged ? 'managed-junction' : 'external-junction',
      ...(target ? { target } : {}),
      ...(skillId ? { skillId } : {})
    }
  }

  if (st.isDirectory()) {
    return {
      name,
      path: entryPath,
      kind: 'local-folder'
    }
  }

  return null
}

async function scanBotSkillsDir(
  skillsDir: string,
  bbskillsRoots: readonly string[]
): Promise<BotSkillEntry[]> {
  let names: string[]
  try {
    const entries = await fs.readdir(skillsDir, { withFileTypes: true })
    names = entries
      .filter((entry) => !entry.name.startsWith('.') && (entry.isDirectory() || entry.isSymbolicLink()))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b))
  } catch {
    return []
  }

  const results: BotSkillEntry[] = []
  for (const name of names) {
    const classified = await classifyBotSkillEntry(path.join(skillsDir, name), name, bbskillsRoots)
    if (classified) results.push(classified)
  }
  return results
}

export async function scanBots(
  botsRoot: string,
  bbskillsPath = ''
): Promise<{ bots: BotInfo[]; warnings: string[]; missing: boolean }> {
  const warnings: string[] = []
  const bots: BotInfo[] = []

  if (!botsRoot || !botsRoot.trim()) {
    return { bots, warnings: ['Chưa cấu hình thư mục Orca bots.'], missing: true }
  }

  try {
    const rootStat = await fs.stat(botsRoot)
    if (!rootStat.isDirectory()) {
      return {
        bots,
        warnings: [`Đường dẫn botsRoot không phải thư mục: ${botsRoot}`],
        missing: true
      }
    }
  } catch {
    return {
      bots,
      warnings: [`Không tìm thấy thư mục Orca bots: ${botsRoot}`],
      missing: true
    }
  }

  const bbskillsRoots = await resolveCandidateRoots(bbskillsPath)
  const subdirs = await listSubdirectories(botsRoot)

  for (const folderName of subdirs) {
    if (folderName.startsWith('group-') || folderName.startsWith('.')) continue

    const botDir = path.join(botsRoot, folderName)
    const botJsonPath = path.join(botDir, 'bot.json')

    let rawContent: string
    try {
      rawContent = await fs.readFile(botJsonPath, 'utf8')
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code
      if (code !== 'ENOENT') {
        warnings.push(`Không thể đọc bot.json trong thư mục "${folderName}".`)
      }
      continue
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(rawContent)
    } catch {
      warnings.push(`Bỏ qua "${folderName}": bot.json sai cú pháp JSON.`)
      continue
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      warnings.push(`Bỏ qua "${folderName}": bot.json không phải JSON object hợp lệ.`)
      continue
    }

    const record = parsed as Record<string, unknown>
    const id = typeof record.id === 'string' ? record.id.trim() : ''
    const name = typeof record.name === 'string' ? record.name.trim() : ''
    const agent = typeof record.agent === 'string' ? record.agent.trim() : ''

    if (!id || !name || !agent) {
      warnings.push(`Bỏ qua "${folderName}": bot.json thiếu trường bắt buộc (id, name, agent).`)
      continue
    }

    const skillsDir = path.join(botDir, 'skills')
    const skills = await scanBotSkillsDir(skillsDir, bbskillsRoots)
    bots.push({ id, name, agent, botDir, skillsDir, skills })
  }

  bots.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
  return { bots, warnings, missing: false }
}

function isSafeCategoryName(value: string): boolean {
  if (!value || value.startsWith('.') || value === '_template') return false
  if (value.includes('..') || value.includes('/') || value.includes('\\')) return false
  return true
}

export async function scanBBSkills(bbskillsPath: string): Promise<{
  skills: SkillEntry[]
  resources: ResourceEntry[]
  categories: string[]
  warnings: string[]
  collisions: string[]
  missing: boolean
}> {
  const warnings: string[] = []
  const rawSkills: SkillEntry[] = []
  const resources: ResourceEntry[] = []

  if (!bbskillsPath || !bbskillsPath.trim()) {
    return {
      skills: [],
      resources: [],
      categories: [],
      warnings: ['Chưa cấu hình đường dẫn thư viện BBSkills.'],
      collisions: [],
      missing: true
    }
  }

  try {
    const rootStat = await fs.stat(bbskillsPath)
    if (!rootStat.isDirectory()) {
      return {
        skills: [],
        resources: [],
        categories: [],
        warnings: [`Đường dẫn BBSkills không phải thư mục: ${bbskillsPath}`],
        collisions: [],
        missing: true
      }
    }
  } catch {
    return {
      skills: [],
      resources: [],
      categories: [],
      warnings: [`Không tìm thấy thư mục thư viện BBSkills: ${bbskillsPath}`],
      collisions: [],
      missing: true
    }
  }

  const categorySet = new Set<string>()
  try {
    const manifestPath = path.join(bbskillsPath, '.agents', 'skills.json')
    const parsed = JSON.parse(await fs.readFile(manifestPath, 'utf8')) as {
      entries?: Array<{ path?: unknown }>
    }
    if (Array.isArray(parsed?.entries)) {
      for (const entry of parsed.entries) {
        if (typeof entry?.path === 'string' && isSafeCategoryName(entry.path.trim())) {
          categorySet.add(entry.path.trim())
        }
      }
    }
  } catch {
    // Fallback to default category list.
  }

  if (categorySet.size === 0) {
    for (const fallback of FALLBACK_CATEGORIES) {
      categorySet.add(fallback)
    }
  }

  const categories = [...categorySet]

  for (const category of categories) {
    const categoryDir = path.join(bbskillsPath, category)
    const folders = await listSubdirectories(categoryDir)

    for (const folderName of folders) {
      if (folderName.startsWith('.') || folderName === '_template') continue

      const folderPath = path.join(categoryDir, folderName)
      const skillMdPath = path.join(folderPath, 'SKILL.md')
      let hasSkillMd = false
      try {
        hasSkillMd = (await fs.stat(skillMdPath)).isFile()
      } catch {
        hasSkillMd = false
      }

      if (!hasSkillMd) {
        resources.push({
          id: `${category}/${folderName}`,
          category,
          folderName,
          path: folderPath,
          selectable: false
        })
        continue
      }

      let fm: SkillFrontmatter = {}
      try {
        fm = parseFrontmatter(await fs.readFile(skillMdPath, 'utf8'))
      } catch {
        warnings.push(`Không đọc được SKILL.md của ${category}/${folderName}.`)
      }

      const license = fm.license?.trim()
      rawSkills.push({
        id: `${category}/${folderName}`,
        category,
        folderName,
        path: folderPath,
        name: fm.name?.trim() || folderName,
        description: fm.description?.trim() || '',
        ...(license ? { license } : {}),
        commercial: category === 'video',
        selectable: true,
        dependencyIds: []
      })
    }
  }

  const skills = await populateSkillDependencies(rawSkills, resources, bbskillsPath)
  skills.sort((a, b) => a.category.localeCompare(b.category) || a.folderName.localeCompare(b.folderName))
  resources.sort((a, b) => a.category.localeCompare(b.category) || a.folderName.localeCompare(b.folderName))

  const byFolder = new Map<string, SkillEntry[]>()
  for (const skill of skills) {
    const key = process.platform === 'win32' ? skill.folderName.toLowerCase() : skill.folderName
    byFolder.set(key, [...(byFolder.get(key) ?? []), skill])
  }
  const collisions = [...byFolder.values()]
    .filter((group) => group.length > 1)
    .map((group) => group[0].folderName)
    .sort()

  if (collisions.length > 0) {
    warnings.push(`Phát hiện trùng tên thư mục skill giữa các danh mục: ${collisions.join(', ')}.`)
  }

  return { skills, resources, categories, warnings, collisions, missing: false }
}

export async function scanCatalog(
  bbskillsPath: string,
  botsRoot: string,
  showIncompleteFolders = false
): Promise<Catalog> {
  const [botResult, skillResult] = await Promise.all([
    scanBots(botsRoot, bbskillsPath),
    scanBBSkills(bbskillsPath)
  ])

  return {
    bots: botResult.bots,
    skills: skillResult.skills,
    resources: skillResult.resources,
    categories: skillResult.categories,
    collisions: skillResult.collisions,
    warnings: [...skillResult.warnings, ...botResult.warnings],
    bbskillsPath,
    botsRoot,
    bbskillsMissing: skillResult.missing,
    botsRootMissing: botResult.missing,
    showIncompleteFolders
  }
}
