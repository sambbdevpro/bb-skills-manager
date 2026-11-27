import { promises as fs } from 'node:fs'
import path from 'node:path'
import { resolveDependencies } from './dependencies'
import {
  isInsideAnyRoot,
  normalizePath,
  resolveCandidateRoots,
  resolveLinkTarget
} from './path-utils'
import type {
  BotInfo,
  BotSkillEntry,
  Catalog,
  ResourceEntry,
  SkillConflict,
  SkillEntry,
  SyncPlan,
  SyncResult
} from './types'

const IS_WIN = process.platform === 'win32'
const botLocks = new Map<string, Promise<void>>()

function folderKey(name: string): string {
  return IS_WIN ? name.toLowerCase() : name
}

function withBotLock<T>(botId: string, fn: () => Promise<T>): Promise<T> {
  const previous = botLocks.get(botId) ?? Promise.resolve()
  const current = previous.then(fn, fn)
  botLocks.set(
    botId,
    current.then(
      () => undefined,
      () => undefined
    )
  )
  return current
}

function isManagedBroken(entry: BotSkillEntry, bbskillsRoots: readonly string[]): boolean {
  if (entry.kind !== 'broken-junction') return false
  if (entry.skillId) return true
  if (entry.target && bbskillsRoots.length > 0) {
    return isInsideAnyRoot(entry.target, bbskillsRoots)
  }
  return false
}

function entryMatchesItem(
  entry: BotSkillEntry,
  item: Pick<SkillEntry | ResourceEntry, 'id' | 'folderName' | 'path'>
): boolean {
  if (entry.kind !== 'managed-junction') return false
  if (folderKey(entry.name) !== folderKey(item.folderName)) return false
  if (entry.skillId && entry.skillId === item.id) return true
  if (entry.target && normalizePath(entry.target) === normalizePath(item.path)) return true
  return false
}

export async function planSync(
  bot: BotInfo,
  desiredSkillIds: readonly string[],
  catalog: Catalog
): Promise<SyncPlan> {
  const uniqueIds = new Set(desiredSkillIds)
  const desired = catalog.skills.filter((s) => uniqueIds.has(s.id))
  const deps = await resolveDependencies(desired, catalog.resources, catalog.bbskillsPath)
  const bbskillsRoots = await resolveCandidateRoots(catalog.bbskillsPath)

  const conflicts: SkillConflict[] = []
  const claimedFolders = new Map<string, { id: string; folderName: string }>()

  for (const skill of desired) {
    const key = folderKey(skill.folderName)
    const prior = claimedFolders.get(key)
    if (prior) {
      conflicts.push({
        skillId: skill.id,
        folderName: skill.folderName,
        reason: `Trùng tên thư mục "${skill.folderName}" giữa ${prior.id} và ${skill.id}`
      })
    } else {
      claimedFolders.set(key, { id: skill.id, folderName: skill.folderName })
    }
  }

  for (const dep of deps) {
    const key = folderKey(dep.folderName)
    const prior = claimedFolders.get(key)
    if (prior) {
      conflicts.push({
        skillId: dep.id,
        folderName: dep.folderName,
        reason: `Tài nguyên kèm "${dep.id}" trùng tên thư mục với ${prior.id}`
      })
    } else {
      claimedFolders.set(key, { id: dep.id, folderName: dep.folderName })
    }
  }

  for (const entry of bot.skills) {
    const key = folderKey(entry.name)
    const claimed = claimedFolders.get(key)
    if (!claimed) continue

    if (entry.kind === 'local-folder') {
      conflicts.push({
        skillId: claimed.id,
        folderName: entry.name,
        reason: `Đã tồn tại thư mục cục bộ "${entry.name}" trên bot (được bảo vệ chỉ đọc)`
      })
    } else if (entry.kind === 'external-junction') {
      conflicts.push({
        skillId: claimed.id,
        folderName: entry.name,
        reason: `Đã tồn tại junction ngoài thư viện BBSkills "${entry.name}"`
      })
    } else if (entry.kind === 'broken-junction' && !isManagedBroken(entry, bbskillsRoots)) {
      conflicts.push({
        skillId: claimed.id,
        folderName: entry.name,
        reason: `Junction lỗi "${entry.name}" không thuộc thư viện BBSkills (không tự ý xóa)`
      })
    }
  }

  const skillById = new Map(catalog.skills.map((s) => [s.id, s]))
  const resourceById = new Map(catalog.resources.map((r) => [r.id, r]))
  const skillFolderKeys = new Set(catalog.skills.map((s) => folderKey(s.folderName)))
  const resourceFolderKeys = new Set(catalog.resources.map((r) => folderKey(r.folderName)))

  const desiredSkillByFolder = new Map(desired.map((s) => [folderKey(s.folderName), s]))
  const desiredDepByFolder = new Map(deps.map((d) => [folderKey(d.folderName), d]))

  const addSkills: SkillEntry[] = []
  for (const skill of desired) {
    const alreadyMounted = bot.skills.some((entry) => entryMatchesItem(entry, skill))
    if (!alreadyMounted) addSkills.push(skill)
  }

  const addDeps: ResourceEntry[] = []
  for (const dep of deps) {
    const alreadyMounted = bot.skills.some((entry) => entryMatchesItem(entry, dep))
    if (!alreadyMounted) addDeps.push(dep)
  }

  const removeSkills: BotSkillEntry[] = []
  const removeDeps: BotSkillEntry[] = []
  const repairBroken: BotSkillEntry[] = []

  for (const entry of bot.skills) {
    const key = folderKey(entry.name)

    if (entry.kind === 'broken-junction') {
      if (!isManagedBroken(entry, bbskillsRoots)) continue
      if (claimedFolders.has(key)) {
        repairBroken.push(entry)
      } else if (
        (entry.skillId && resourceById.has(entry.skillId)) ||
        (!entry.skillId && resourceFolderKeys.has(key) && !skillFolderKeys.has(key))
      ) {
        removeDeps.push(entry)
      } else {
        removeSkills.push(entry)
      }
      continue
    }

    if (entry.kind !== 'managed-junction') continue

    const wantedSkill = desiredSkillByFolder.get(key)
    const wantedDep = desiredDepByFolder.get(key)
    const stillValid =
      (wantedSkill && entryMatchesItem(entry, wantedSkill)) ||
      (wantedDep && entryMatchesItem(entry, wantedDep))

    if (stillValid) continue

    const isResource =
      (entry.skillId && resourceById.has(entry.skillId)) ||
      (!entry.skillId && resourceFolderKeys.has(key) && !skillFolderKeys.has(key)) ||
      (entry.skillId && !skillById.has(entry.skillId) && resourceFolderKeys.has(key))

    if (isResource) {
      removeDeps.push(entry)
    } else {
      removeSkills.push(entry)
    }
  }

  return {
    bot,
    desiredSkillIds: [...uniqueIds],
    desiredFolders: [...claimedFolders.values()].map((c) => c.folderName),
    addSkills,
    removeSkills,
    addDeps,
    removeDeps,
    repairBroken,
    conflicts
  }
}

async function safeRemoveManagedJunction(
  entryPath: string,
  bbskillsRoots: readonly string[]
): Promise<boolean> {
  let st
  try {
    st = await fs.lstat(entryPath)
  } catch {
    return false
  }

  // NEVER remove non-symlink / real local directories!
  if (!st.isSymbolicLink()) return false

  const link = await resolveLinkTarget(entryPath)
  const targetToVerify = link.broken ? link.rawTarget : link.realTarget ?? link.rawTarget

  // NEVER remove any junction whose target cannot be verified strictly inside bbskillsPath!
  if (!targetToVerify || !isInsideAnyRoot(targetToVerify, bbskillsRoots)) {
    return false
  }

  // Windows NTFS directory junctions are removed safely with rmdir (never recursive rm!).
  if (IS_WIN) {
    await fs.rmdir(entryPath)
  } else {
    await fs.unlink(entryPath)
  }
  return true
}

export async function applySync(plan: SyncPlan, bbskillsPath: string): Promise<SyncResult> {
  return withBotLock(plan.bot.id, async () => {
    if (plan.conflicts.length > 0) {
      throw Object.assign(new Error('Không thể áp dụng đồng bộ vì còn xung đột cần xử lý.'), {
        code: 'conflict'
      })
    }

    const bbskillsRoots = await resolveCandidateRoots(bbskillsPath)
    if (bbskillsRoots.length === 0) {
      throw Object.assign(new Error('Đường dẫn thư viện BBSkills không hợp lệ.'), {
        code: 'invalid_params'
      })
    }

    await fs.mkdir(plan.bot.skillsDir, { recursive: true })

    const added: string[] = []
    const removed: string[] = []
    const repaired: string[] = []
    const skipped: string[] = []

    const repairSet = new Set(plan.repairBroken.map((e) => e.path))
    const entriesToRemove = [...plan.removeSkills, ...plan.removeDeps, ...plan.repairBroken]

    for (const entry of entriesToRemove) {
      try {
        const ok = await safeRemoveManagedJunction(entry.path, bbskillsRoots)
        if (!ok) {
          skipped.push(entry.name)
        } else if (repairSet.has(entry.path)) {
          repaired.push(entry.name)
        } else {
          removed.push(entry.name)
        }
      } catch {
        skipped.push(entry.name)
      }
    }

    const itemsToCreate: Array<{ id: string; folderName: string; sourcePath: string }> = [
      ...plan.addSkills.map((s) => ({ id: s.id, folderName: s.folderName, sourcePath: s.path })),
      ...plan.addDeps.map((d) => ({ id: d.id, folderName: d.folderName, sourcePath: d.path }))
    ]

    for (const item of itemsToCreate) {
      if (!isInsideAnyRoot(item.sourcePath, bbskillsRoots)) {
        skipped.push(item.id)
        continue
      }

      const dest = path.join(plan.bot.skillsDir, item.folderName)
      let exists = false
      try {
        await fs.lstat(dest)
        exists = true
      } catch {
        exists = false
      }

      if (exists) {
        skipped.push(item.id)
        continue
      }

      await fs.symlink(path.resolve(item.sourcePath), dest, 'junction')
      added.push(item.id)
    }

    return { added, removed, repaired, skipped }
  })
}
