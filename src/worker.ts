import os from 'node:os'
import path from 'node:path'
import type { Disposable, OrcaWorkerApi } from 'orca/worker'
import './protocol'
import { isInsideAnyRoot, resolveCandidateRoots } from './core/path-utils'
import { applySync, planSync } from './core/reconciler'
import { scanCatalog } from './core/scanner'
import type { Catalog, SkillPreset, SyncPlan } from './core/types'

const DEFAULT_BBSKILLS_PATH = 'D:\\BoCao\\DevUp\\BBSkills'
const USER_PRESETS_KEY = 'userPresets'

type BuiltInPresetDef = {
  id: string
  name: string
  description: string
  skillIds: string[]
}

const BUILT_IN_PRESET_DEFS: readonly BuiltInPresetDef[] = [
  {
    id: 'builtin:owasp-code-audit',
    name: 'OWASP Code Audit',
    description: 'Kiểm tra bảo mật mã nguồn, API, Web, IaC, SCA và secrets.',
    skillIds: [
      'devops-security/owasp-code-review-security',
      'devops-security/owasp-api-security-review',
      'devops-security/owasp-web-security-review',
      'devops-security/owasp-iac-security-review',
      'devops-security/owasp-sca-audit',
      'devops-security/owasp-secrets-scan'
    ]
  },
  {
    id: 'builtin:owasp-ai-audit',
    name: 'OWASP AI Audit',
    description: 'Đánh giá rủi ro LLM, Agent, MCP Server và Prompt Injection.',
    skillIds: [
      'devops-security/owasp-agent-security-audit',
      'devops-security/owasp-agentic-ai-risk-assess',
      'devops-security/owasp-ai-security-verification',
      'devops-security/owasp-llm-risk-assess',
      'devops-security/owasp-mcp-server-review',
      'devops-security/owasp-multi-agentic-threat-model',
      'devops-security/owasp-prompt-injection-test'
    ]
  }
]

let disposables: Disposable[] = []

function makeError(code: string, message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code })
}

/**
 * Recursively strips keys with `undefined` values so every IPC response and panel post
 * strictly satisfies Orca's runtime `JsonValue` validator.
 */
export function toStrictJson<T>(value: T): T {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return value
  }
  if (typeof value === 'number') {
    return (Number.isFinite(value) ? value : null) as unknown as T
  }
  if (Array.isArray(value)) {
    return value.map((item) => (item === undefined ? null : toStrictJson(item))) as unknown as T
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (entry === undefined) continue
      out[key] = toStrictJson(entry)
    }
    return out as T
  }
  return null as unknown as T
}

async function readConfig(orca: OrcaWorkerApi): Promise<{
  bbskillsPath: string
  botsRoot: string
  showIncompleteFolders: boolean
}> {
  const [rawSkillsPath, rawBotsRoot, rawShowIncomplete] = await Promise.all([
    orca.settings.get('bbskillsPath'),
    orca.settings.get('botsRoot'),
    orca.settings.get('showIncompleteFolders')
  ])

  const bbskillsPath =
    typeof rawSkillsPath === 'string' && rawSkillsPath.trim()
      ? rawSkillsPath.trim()
      : DEFAULT_BBSKILLS_PATH

  const botsRoot =
    typeof rawBotsRoot === 'string' && rawBotsRoot.trim()
      ? rawBotsRoot.trim()
      : path.join(os.homedir(), '.orca', 'bots')

  const showIncompleteFolders = rawShowIncomplete === true

  return { bbskillsPath, botsRoot, showIncompleteFolders }
}

async function loadCatalog(orca: OrcaWorkerApi): Promise<Catalog> {
  const cfg = await readConfig(orca)
  return scanCatalog(cfg.bbskillsPath, cfg.botsRoot, cfg.showIncompleteFolders)
}

function buildDynamicBuiltInPresets(catalog: Catalog): SkillPreset[] {
  const availableIds = new Set(catalog.skills.map((s) => s.id))
  const presets: SkillPreset[] = []

  for (const def of BUILT_IN_PRESET_DEFS) {
    const matched =
      availableIds.size > 0 ? def.skillIds.filter((id) => availableIds.has(id)) : def.skillIds
    if (matched.length > 0) {
      presets.push({
        id: def.id,
        name: def.name,
        description: def.description,
        skillIds: matched,
        builtIn: true
      })
    }
  }

  const allOwasp = catalog.skills
    .filter((s) => s.category === 'devops-security' && s.folderName.startsWith('owasp-'))
    .map((s) => s.id)
  if (allOwasp.length > 0) {
    presets.push({
      id: 'builtin:owasp-full',
      name: 'OWASP Full Suite',
      description: `Toàn bộ ${allOwasp.length} OWASP security skills.`,
      skillIds: allOwasp,
      builtIn: true
    })
  }

  return presets
}

async function readUserPresets(orca: OrcaWorkerApi): Promise<SkillPreset[]> {
  const stored = await orca.storage.get(USER_PRESETS_KEY)
  if (!Array.isArray(stored)) return []

  const valid: SkillPreset[] = []
  for (const item of stored) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as Record<string, unknown>
    if (typeof rec.id !== 'string' || !rec.id.trim() || rec.id.startsWith('builtin:')) continue
    if (typeof rec.name !== 'string' || !rec.name.trim()) continue
    if (!Array.isArray(rec.skillIds)) continue
    const skillIds = rec.skillIds.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    const description = typeof rec.description === 'string' ? rec.description.trim() : ''
    valid.push({
      id: rec.id.trim(),
      name: rec.name.trim(),
      ...(description ? { description } : {}),
      skillIds: [...new Set(skillIds)],
      builtIn: false
    })
  }
  return valid
}

async function writeUserPresets(orca: OrcaWorkerApi, presets: SkillPreset[]): Promise<void> {
  const payload = presets.map((p) => ({
    id: p.id,
    name: p.name,
    ...(p.description ? { description: p.description } : {}),
    skillIds: [...new Set(p.skillIds)],
    builtIn: false
  }))
  await orca.storage.set(USER_PRESETS_KEY, payload)
}

function slugify(value: string): string {
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return cleaned || 'preset'
}

export default function activate(orca: OrcaWorkerApi): void {
  disposables = []

  disposables.push(
    orca.panels.handle('catalog.load', async () => {
      const catalog = await loadCatalog(orca)
      orca.log(
        `Loaded catalog: ${catalog.bots.length} bots, ${catalog.skills.length} skills, ${catalog.resources.length} resources`
      )
      return toStrictJson(catalog)
    })
  )

  disposables.push(
    orca.panels.handle('sync.plan', async (input) => {
      if (!input || typeof input.botId !== 'string' || !input.botId.trim()) {
        throw makeError('invalid_params', 'Thiếu botId hợp lệ để lập kế hoạch đồng bộ.')
      }
      if (!Array.isArray(input.desiredSkillIds)) {
        throw makeError('invalid_params', 'Danh sách desiredSkillIds không hợp lệ.')
      }

      const catalog = await loadCatalog(orca)
      const bot = catalog.bots.find((b) => b.id === input.botId)
      if (!bot) {
        throw makeError('invalid_params', `Không tìm thấy bot với id "${input.botId}".`)
      }

      const plan = await planSync(bot, input.desiredSkillIds, catalog)
      orca.log(
        `Planned sync for ${bot.name}: +${plan.addSkills.length} skills, -${plan.removeSkills.length} skills, +${plan.addDeps.length} deps, -${plan.removeDeps.length} deps, ${plan.conflicts.length} conflicts`
      )
      return toStrictJson(plan)
    })
  )

  disposables.push(
    orca.panels.handle('sync.apply', async (input) => {
      const plan = input?.plan as SyncPlan | undefined
      if (
        !plan ||
        !plan.bot ||
        typeof plan.bot.id !== 'string' ||
        !plan.bot.id.trim() ||
        !Array.isArray(plan.desiredSkillIds)
      ) {
        throw makeError('invalid_params', 'Kế hoạch đồng bộ (SyncPlan) không hợp lệ.')
      }

      const desiredSkillIds = plan.desiredSkillIds.filter(
        (id): id is string => typeof id === 'string' && id.trim().length > 0
      )

      const cfg = await readConfig(orca)
      const catalog = await scanCatalog(cfg.bbskillsPath, cfg.botsRoot, cfg.showIncompleteFolders)
      const bot = catalog.bots.find((b) => b.id === plan.bot.id)
      if (!bot) {
        throw makeError('invalid_params', `Không tìm thấy bot hợp lệ với id "${plan.bot.id}".`)
      }

      const botsRoots = await resolveCandidateRoots(cfg.botsRoot)
      if (botsRoots.length === 0 || !isInsideAnyRoot(bot.skillsDir, botsRoots)) {
        throw makeError('invalid_params', 'Thư mục skills của bot nằm ngoài botsRoot hợp lệ.')
      }

      const freshPlan = await planSync(bot, desiredSkillIds, catalog)
      const result = await applySync(freshPlan, cfg.bbskillsPath)
      orca.log(
        `Applied sync for ${bot.name}: added=${result.added.length}, removed=${result.removed.length}, repaired=${result.repaired.length}, skipped=${result.skipped.length}`
      )

      const summaryParts: string[] = []
      if (result.added.length > 0) summaryParts.push(`+${result.added.length} gắn`)
      if (result.removed.length > 0) summaryParts.push(`-${result.removed.length} gỡ`)
      if (result.repaired.length > 0) summaryParts.push(`${result.repaired.length} sửa lỗi`)
      const detail = summaryParts.length > 0 ? summaryParts.join(', ') : 'Không có thay đổi mới'

      try {
        await orca.host.call('notifications.show', {
          title: `BBSkills Manager — ${bot.name}`,
          body: `Đã cập nhật skills (${detail}). Hãy mở phiên chat mới để bot nạp skill mới.`
        })
      } catch {
        // Host may decline or suppress desktop notifications; never fail sync because of it.
      }

      orca.panels.post('catalog.stale', toStrictJson({ reason: 'sync.applied' }))
      return toStrictJson(result)
    })
  )

  disposables.push(
    orca.panels.handle('presets.list', async () => {
      const [catalog, userPresets] = await Promise.all([loadCatalog(orca), readUserPresets(orca)])
      return toStrictJson([...buildDynamicBuiltInPresets(catalog), ...userPresets])
    })
  )

  disposables.push(
    orca.panels.handle('presets.save', async (input) => {
      const incoming = input?.preset
      if (!incoming || typeof incoming.name !== 'string' || !incoming.name.trim()) {
        throw makeError('invalid_params', 'Tên preset không được để trống.')
      }
      if (!Array.isArray(incoming.skillIds) || incoming.skillIds.length === 0) {
        throw makeError('invalid_params', 'Preset cần ít nhất một skill.')
      }
      if (typeof incoming.id === 'string' && incoming.id.startsWith('builtin:')) {
        throw makeError('invalid_params', 'Không thể ghi đè preset mặc định của hệ thống.')
      }

      const name = incoming.name.trim()
      const skillIds = [...new Set(incoming.skillIds.filter((s) => typeof s === 'string' && s.trim()))]
      if (skillIds.length === 0) {
        throw makeError('invalid_params', 'Preset cần ít nhất một skill hợp lệ.')
      }

      const userPresets = await readUserPresets(orca)
      const id =
        typeof incoming.id === 'string' && incoming.id.trim()
          ? incoming.id.trim()
          : `user:${slugify(name)}-${Date.now()}`

      const description = incoming.description?.trim()
      const nextPreset: SkillPreset = {
        id,
        name,
        ...(description ? { description } : {}),
        skillIds,
        builtIn: false
      }

      const existingIdx = userPresets.findIndex((p) => p.id === id)
      const updated =
        existingIdx >= 0
          ? userPresets.map((p, idx) => (idx === existingIdx ? nextPreset : p))
          : [...userPresets, nextPreset]

      await writeUserPresets(orca, updated)
      orca.log(`Saved user preset "${name}" (${skillIds.length} skills)`)

      const catalog = await loadCatalog(orca)
      return toStrictJson([...buildDynamicBuiltInPresets(catalog), ...updated])
    })
  )

  disposables.push(
    orca.panels.handle('presets.delete', async (input) => {
      const id = input?.id
      if (typeof id !== 'string' || !id.trim()) {
        throw makeError('invalid_params', 'Thiếu id preset cần xóa.')
      }
      if (id.startsWith('builtin:')) {
        throw makeError('invalid_params', 'Không thể xóa preset mặc định của hệ thống.')
      }

      const userPresets = await readUserPresets(orca)
      const updated = userPresets.filter((p) => p.id !== id)
      await writeUserPresets(orca, updated)
      orca.log(`Deleted user preset "${id}"`)

      const catalog = await loadCatalog(orca)
      return toStrictJson([...buildDynamicBuiltInPresets(catalog), ...updated])
    })
  )

  disposables.push(
    orca.settings.onDidChange(({ key }) => {
      orca.log(`Setting changed: ${key}`)
      orca.panels.post('catalog.stale', toStrictJson({ reason: `setting:${key}` }))
    })
  )
}

export function deactivate(): void {
  for (const d of disposables) {
    try {
      d.dispose()
    } catch {
      // ignore cleanup failures
    }
  }
  disposables = []
}
