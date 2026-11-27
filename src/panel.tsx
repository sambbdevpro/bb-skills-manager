import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  Card,
  Checkbox,
  Code,
  Collapsible,
  EmptyState,
  Heading,
  IconButton,
  Input,
  plugin,
  read,
  Row,
  Select,
  Separator,
  set,
  Spinner,
  Stack,
  Text,
  type PanelContext
} from 'orca'
import './protocol'
import type {
  BotInfo,
  BotSkillEntry,
  Catalog,
  ResourceEntry,
  SkillEntry,
  SkillPreset,
  SyncPlan,
  SyncResult
} from './core/types'

type DraftSelection = {
  botId: string
  skillIds: string[]
}

const catalogAtom = atom<Catalog | null>(null)
const presetsAtom = atom<SkillPreset[]>([])
const loadingAtom = atom<boolean>(true)
const errorAtom = atom<string | null>(null)

const selectedBotIdAtom = atom<string>('selectedBotId', '', { persist: 'plugin' })
const draftSelectionAtom = atom<DraftSelection | null>('draftSelection', null, { persist: 'plugin' })

const activeCategoryAtom = atom<string>('all')
const searchQueryAtom = atom<string>('')
const newPresetNameAtom = atom<string>('')
const presetFeedbackAtom = atom<string | null>(null)

const currentPlanAtom = atom<SyncPlan | null>(null)
const planningAtom = atom<boolean>(false)
const applyingAtom = atom<boolean>(false)
const lastApplyNoticeAtom = atom<{
  botName: string
  result: SyncResult
} | null>(null)

let planRequestSeq = 0

function currentMountedSkillIds(bot: BotInfo, catalog: Catalog): string[] {
  const skillIds = new Set(catalog.skills.map((s) => s.id))
  const byFolder = new Map<string, SkillEntry[]>()
  for (const skill of catalog.skills) {
    const key = skill.folderName.toLowerCase()
    byFolder.set(key, [...(byFolder.get(key) ?? []), skill])
  }

  const mounted = new Set<string>()
  for (const entry of bot.skills) {
    if (entry.kind !== 'managed-junction') continue
    if (entry.skillId && skillIds.has(entry.skillId)) {
      mounted.add(entry.skillId)
      continue
    }
    const candidates = byFolder.get(entry.name.toLowerCase()) ?? []
    if (candidates.length === 1) {
      mounted.add(candidates[0].id)
    }
  }
  return [...mounted].sort()
}

function getEffectiveSelection(bot: BotInfo, catalog: Catalog): string[] {
  const draft = read(draftSelectionAtom)
  if (draft && draft.botId === bot.id) {
    return draft.skillIds
  }
  return currentMountedSkillIds(bot, catalog)
}

function sameStringSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  const setB = new Set(b)
  return a.every((item) => setB.has(item))
}

function hasPlanChanges(plan: SyncPlan | null): boolean {
  if (!plan) return false
  return (
    plan.addSkills.length > 0 ||
    plan.removeSkills.length > 0 ||
    plan.addDeps.length > 0 ||
    plan.removeDeps.length > 0 ||
    plan.repairBroken.length > 0 ||
    plan.conflicts.length > 0
  )
}

function truncateText(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= maxLen) return clean
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`
}

async function computePlan(botId: string, desiredSkillIds: string[]): Promise<void> {
  const seq = ++planRequestSeq
  set(planningAtom, true)
  try {
    const plan = await plugin.request('sync.plan', { botId, desiredSkillIds })
    if (seq !== planRequestSeq) return
    set(currentPlanAtom, plan)
    set(errorAtom, null)
  } catch (err) {
    if (seq !== planRequestSeq) return
    set(errorAtom, err instanceof Error ? err.message : 'Không thể tính toán thay đổi đồng bộ.')
  } finally {
    if (seq === planRequestSeq) {
      set(planningAtom, false)
    }
  }
}

async function loadAll(options?: { preserveNotice?: boolean }): Promise<void> {
  set(loadingAtom, true)
  set(errorAtom, null)
  if (!options?.preserveNotice) {
    set(lastApplyNoticeAtom, null)
  }

  try {
    const [catalog, presets] = await Promise.all([
      plugin.request('catalog.load'),
      plugin.request('presets.list')
    ])

    set(catalogAtom, catalog)
    set(presetsAtom, presets)

    const savedBotId = read(selectedBotIdAtom)
    const activeBot = catalog.bots.find((b) => b.id === savedBotId) ?? catalog.bots[0] ?? null
    set(selectedBotIdAtom, activeBot ? activeBot.id : '')

    if (activeBot) {
      const draft = read(draftSelectionAtom)
      const mounted = currentMountedSkillIds(activeBot, catalog)
      const hasBroken = activeBot.skills.some((e) => e.kind === 'broken-junction')

      if (draft && draft.botId === activeBot.id) {
        await computePlan(activeBot.id, draft.skillIds)
      } else if (hasBroken) {
        await computePlan(activeBot.id, mounted)
      } else {
        set(currentPlanAtom, null)
      }
    } else {
      set(currentPlanAtom, null)
    }
  } catch (err) {
    set(errorAtom, err instanceof Error ? err.message : 'Không thể tải dữ liệu từ BBSkills Manager.')
  } finally {
    set(loadingAtom, false)
  }
}

async function handleSelectBot(botId: string): Promise<void> {
  set(selectedBotIdAtom, botId)
  set(draftSelectionAtom, null)
  set(currentPlanAtom, null)
  set(lastApplyNoticeAtom, null)
  set(presetFeedbackAtom, null)

  const catalog = read(catalogAtom)
  const bot = catalog?.bots.find((b) => b.id === botId)
  if (bot && catalog && bot.skills.some((e) => e.kind === 'broken-junction')) {
    await computePlan(bot.id, currentMountedSkillIds(bot, catalog))
  }
}

async function updateSelection(bot: BotInfo, catalog: Catalog, nextIds: string[]): Promise<void> {
  const uniqueSorted = [...new Set(nextIds)].sort()
  const mounted = currentMountedSkillIds(bot, catalog)
  set(lastApplyNoticeAtom, null)

  if (sameStringSet(uniqueSorted, mounted)) {
    set(draftSelectionAtom, null)
    if (bot.skills.some((e) => e.kind === 'broken-junction')) {
      await computePlan(bot.id, mounted)
    } else {
      planRequestSeq++
      set(currentPlanAtom, null)
    }
    return
  }

  set(draftSelectionAtom, { botId: bot.id, skillIds: uniqueSorted })
  await computePlan(bot.id, uniqueSorted)
}

async function handleToggleSkill(
  bot: BotInfo,
  catalog: Catalog,
  skillId: string,
  checked: boolean
): Promise<void> {
  const current = new Set(getEffectiveSelection(bot, catalog))
  if (checked) current.add(skillId)
  else current.delete(skillId)
  await updateSelection(bot, catalog, [...current])
}

async function handleToggleGroupSkills(
  bot: BotInfo,
  catalog: Catalog,
  groupSkills: readonly SkillEntry[],
  protectedFolderKeys: ReadonlySet<string>,
  nextChecked: boolean
): Promise<void> {
  const nextSet = new Set(getEffectiveSelection(bot, catalog))
  if (nextChecked) {
    for (const skill of groupSkills) {
      if (!protectedFolderKeys.has(skill.folderName.toLowerCase())) {
        nextSet.add(skill.id)
      }
    }
  } else {
    for (const skill of groupSkills) {
      nextSet.delete(skill.id)
    }
  }
  await updateSelection(bot, catalog, [...nextSet])
}

async function handleApplyPreset(
  bot: BotInfo,
  catalog: Catalog,
  preset: SkillPreset
): Promise<void> {
  const available = new Set(catalog.skills.map((s) => s.id))
  const validIds = preset.skillIds.filter((id) => available.has(id))
  const merged = [...new Set([...getEffectiveSelection(bot, catalog), ...validIds])]
  set(presetFeedbackAtom, `Đã chọn thêm ${validIds.length} skill từ "${preset.name}".`)
  await updateSelection(bot, catalog, merged)
}

async function handleSavePreset(bot: BotInfo, catalog: Catalog): Promise<void> {
  const name = read(newPresetNameAtom).trim()
  const selectedIds = getEffectiveSelection(bot, catalog)
  if (!name) {
    set(presetFeedbackAtom, 'Vui lòng nhập tên bộ kỹ năng trước khi lưu.')
    return
  }
  if (selectedIds.length === 0) {
    set(presetFeedbackAtom, 'Hãy chọn ít nhất 1 skill trước khi lưu preset.')
    return
  }

  try {
    const nextPresets = await plugin.request('presets.save', {
      preset: { id: '', name, skillIds: selectedIds }
    })
    set(presetsAtom, nextPresets)
    set(newPresetNameAtom, '')
    set(presetFeedbackAtom, `Đã lưu preset "${name}" (${selectedIds.length} skill).`)
  } catch (err) {
    set(presetFeedbackAtom, err instanceof Error ? err.message : 'Không thể lưu preset.')
  }
}

async function handleDeletePreset(id: string, name: string): Promise<void> {
  try {
    const nextPresets = await plugin.request('presets.delete', { id })
    set(presetsAtom, nextPresets)
    set(presetFeedbackAtom, `Đã xóa preset "${name}".`)
  } catch (err) {
    set(presetFeedbackAtom, err instanceof Error ? err.message : 'Không thể xóa preset.')
  }
}

async function handleCancelDraft(bot: BotInfo, catalog: Catalog): Promise<void> {
  set(draftSelectionAtom, null)
  set(presetFeedbackAtom, null)
  if (bot.skills.some((e) => e.kind === 'broken-junction')) {
    await computePlan(bot.id, currentMountedSkillIds(bot, catalog))
  } else {
    planRequestSeq++
    set(currentPlanAtom, null)
  }
}

async function handleApplySync(): Promise<void> {
  const plan = read(currentPlanAtom)
  if (!plan || plan.conflicts.length > 0 || read(applyingAtom)) return

  set(applyingAtom, true)
  set(errorAtom, null)
  try {
    const result = await plugin.request('sync.apply', { plan })
    set(draftSelectionAtom, null)
    set(currentPlanAtom, null)
    set(lastApplyNoticeAtom, { botName: plan.bot.name, result })
    await loadAll({ preserveNotice: true })
  } catch (err) {
    set(errorAtom, err instanceof Error ? err.message : 'Không thể áp dụng thay đổi skill.')
  } finally {
    set(applyingAtom, false)
  }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    plugin.on('catalog.stale', () => {
      if (!read(applyingAtom)) {
        void loadAll({ preserveNotice: true })
      }
    })
  )
  void loadAll()
}

function renderDiffCard(
  plan: SyncPlan,
  bot: BotInfo,
  catalog: Catalog,
  planning: boolean,
  applying: boolean
) {
  const blocked = plan.conflicts.length > 0
  return (
    <Card
      title="Xem trước thay đổi (Diff Preview)"
      description={`Áp dụng cho bot ${bot.name} (${bot.agent})`}
    >
      <Stack gap="sm">
        {plan.conflicts.length > 0 && (
          <Callout tone="danger" title="Phát hiện xung đột — Đã chặn áp dụng" icon="warning">
            <Stack gap="xs">
              {plan.conflicts.map((conflict, idx) => (
                <Text key={`conflict-${idx}-${conflict.folderName}`} size="xs" tone="danger">
                  • {conflict.folderName}: {conflict.reason}
                </Text>
              ))}
            </Stack>
          </Callout>
        )}

        {plan.addSkills.length > 0 && (
          <Stack gap="xs">
            <Row gap="xs" align="center" wrap>
              <Badge tone="success">+ Gắn ({plan.addSkills.length})</Badge>
              <Text size="xs" muted>
                Tạo NTFS Junction từ BBSkills
              </Text>
            </Row>
            <Row gap="xs" wrap>
              {plan.addSkills.map((s) => (
                <Badge key={`add-${s.id}`} tone="success">
                  + {s.folderName}
                </Badge>
              ))}
            </Row>
          </Stack>
        )}

        {plan.removeSkills.length > 0 && (
          <Stack gap="xs">
            <Row gap="xs" align="center" wrap>
              <Badge tone="danger">- Gỡ ({plan.removeSkills.length})</Badge>
              <Text size="xs" muted>
                Chỉ gỡ junction, không xóa file gốc
              </Text>
            </Row>
            <Row gap="xs" wrap>
              {plan.removeSkills.map((s) => (
                <Badge key={`rem-${s.name}`} tone="danger">
                  - {s.name}
                </Badge>
              ))}
            </Row>
          </Stack>
        )}

        {plan.addDeps.length > 0 && (
          <Stack gap="xs">
            <Row gap="xs" align="center" wrap>
              <Badge tone="accent">+ Tài nguyên kèm ({plan.addDeps.length})</Badge>
              <Text size="xs" muted>
                Tự động gắn theo phụ thuộc skill
              </Text>
            </Row>
            <Row gap="xs" wrap>
              {plan.addDeps.map((d) => (
                <Badge key={`add-dep-${d.id}`} tone="accent">
                  + {d.folderName}
                </Badge>
              ))}
            </Row>
          </Stack>
        )}

        {plan.removeDeps.length > 0 && (
          <Stack gap="xs">
            <Row gap="xs" align="center" wrap>
              <Badge tone="warning">- Dọn tài nguyên ({plan.removeDeps.length})</Badge>
              <Text size="xs" muted>
                Không còn skill nào sử dụng
              </Text>
            </Row>
            <Row gap="xs" wrap>
              {plan.removeDeps.map((d) => (
                <Badge key={`rem-dep-${d.name}`} tone="warning">
                  - {d.name}
                </Badge>
              ))}
            </Row>
          </Stack>
        )}

        {plan.repairBroken.length > 0 && (
          <Stack gap="xs">
            <Row gap="xs" align="center" wrap>
              <Badge tone="warning">Sửa junction lỗi ({plan.repairBroken.length})</Badge>
            </Row>
            <Row gap="xs" wrap>
              {plan.repairBroken.map((b) => (
                <Badge key={`fix-${b.name}`} tone="warning">
                  ↻ {b.name}
                </Badge>
              ))}
            </Row>
          </Stack>
        )}

        <Separator />

        <Row gap="xs" wrap>
          <Button
            variant="solid"
            tone="accent"
            size="sm"
            icon="check"
            disabled={blocked || applying || planning}
            onPress={() => void handleApplySync()}
          >
            {applying ? 'Đang áp dụng...' : 'Áp dụng thay đổi'}
          </Button>
          <Button
            variant="outline"
            size="sm"
            icon="close"
            disabled={applying}
            onPress={() => void handleCancelDraft(bot, catalog)}
          >
            Hủy nháp
          </Button>
        </Row>
      </Stack>
    </Card>
  )
}

function renderGroupBulkHeader(
  cat: string,
  groupSkills: readonly SkillEntry[],
  effectiveSet: ReadonlySet<string>,
  protectedFolderKeys: ReadonlySet<string>,
  query: string,
  applying: boolean,
  activeBot: BotInfo,
  catalog: Catalog
) {
  const eligibleSkills = groupSkills.filter(
    (skill) => !protectedFolderKeys.has(skill.folderName.toLowerCase())
  )
  const eligibleCount = eligibleSkills.length
  const skippedLocalCount = groupSkills.length - eligibleCount
  const selectedEligibleCount = eligibleSkills.filter((skill) => effectiveSet.has(skill.id)).length

  const label = query
    ? `Chọn tất cả kết quả lọc (${selectedEligibleCount}/${eligibleCount})`
    : `Chọn tất cả trong "${cat}" (${selectedEligibleCount}/${eligibleCount})`

  const description =
    skippedLocalCount > 0
      ? `Bỏ qua ${skippedLocalCount} skill trùng thư mục cục bộ`
      : 'Tick 1 lần để chọn hoặc bỏ chọn toàn bộ nhóm này'

  return (
    <Box padding="xs" border radius="sm" background="muted">
      <Checkbox
        label={label}
        description={description}
        checked={eligibleCount > 0 && selectedEligibleCount === eligibleCount}
        disabled={applying || eligibleCount === 0}
        onChange={(nextChecked) =>
          void handleToggleGroupSkills(
            activeBot,
            catalog,
            groupSkills,
            protectedFolderKeys,
            nextChecked
          )
        }
      />
    </Box>
  )
}

function renderSkillCard(
  skill: SkillEntry,
  effectiveSet: ReadonlySet<string>,
  protectedFolderKeys: ReadonlySet<string>,
  collisionKeys: ReadonlySet<string>,
  applying: boolean,
  activeBot: BotInfo,
  catalog: Catalog
) {
  const isChecked = effectiveSet.has(skill.id)
  const hasLocalConflict = protectedFolderKeys.has(skill.folderName.toLowerCase())
  const hasCrossCategoryCollision = collisionKeys.has(skill.folderName.toLowerCase())
  const showBadges =
    skill.commercial ||
    skill.dependencyIds.length > 0 ||
    hasLocalConflict ||
    hasCrossCategoryCollision

  return (
    <Box
      key={skill.id}
      padding="xs"
      border={hasLocalConflict && isChecked ? 'danger' : true}
      radius="sm"
      background={isChecked ? 'card' : 'none'}
    >
      <Stack gap="xs">
        <Checkbox
          label={skill.name}
          description={skill.description ? truncateText(skill.description, 110) : skill.id}
          checked={isChecked}
          disabled={applying}
          onChange={(nextChecked) =>
            void handleToggleSkill(activeBot, catalog, skill.id, nextChecked)
          }
        />
        {showBadges && (
          <Row gap="xs" wrap>
            {skill.commercial && <Badge tone="warning">Thương mại</Badge>}
            {skill.dependencyIds.length > 0 && (
              <Badge tone="accent">Auto dep ({skill.dependencyIds.length})</Badge>
            )}
            {hasLocalConflict && <Badge tone="danger">Xung đột Local</Badge>}
            {hasCrossCategoryCollision && <Badge tone="danger">Trùng tên</Badge>}
          </Row>
        )}
      </Stack>
    </Box>
  )
}

function renderIncompleteResourcesBox(resources: readonly ResourceEntry[]) {
  if (resources.length === 0) return null
  return (
    <Box padding="xs" border radius="sm" background="muted">
      <Stack gap="xs">
        <Text size="xs" weight="semibold" muted>
          Thư mục tài nguyên / chưa có SKILL.md ({resources.length})
        </Text>
        <Row gap="xs" wrap>
          {resources.map((res) => (
            <Badge key={res.id} tone="neutral">
              {res.id}
            </Badge>
          ))}
        </Row>
      </Stack>
    </Box>
  )
}

function renderLocalSkillsSection(entries: readonly BotSkillEntry[]) {
  const localAndExternal = entries.filter(
    (e) => e.kind === 'local-folder' || e.kind === 'external-junction'
  )

  return (
    <Collapsible
      title={`Skill cục bộ của Bot (Chỉ đọc) · ${localAndExternal.length}`}
      description="Được bảo vệ tuyệt đối, plugin không bao giờ xóa hoặc ghi đè"
    >
      {localAndExternal.length === 0 ? (
        <Text size="xs" muted>
          Bot này chưa có thư mục skill cục bộ hoặc junction bên ngoài nào.
        </Text>
      ) : (
        <Stack gap="xs">
          {localAndExternal.map((entry) => (
            <Box
              key={`local-${entry.name}`}
              padding="xs"
              border
              radius="sm"
              background="muted"
            >
              <Row justify="between" align="center" gap="xs" wrap>
                <Text size="xs" weight="medium">
                  {entry.name}
                </Text>
                <Badge tone={entry.kind === 'local-folder' ? 'neutral' : 'warning'}>
                  {entry.kind === 'local-folder' ? 'Thư mục cục bộ' : 'Junction ngoài'}
                </Badge>
              </Row>
            </Box>
          ))}
        </Stack>
      )}
    </Collapsible>
  )
}

export default function Panel() {
  const catalog = read(catalogAtom)
  const presets = read(presetsAtom)
  const loading = read(loadingAtom)
  const error = read(errorAtom)
  const selectedBotId = read(selectedBotIdAtom)
  const activeCategory = read(activeCategoryAtom)
  const searchQuery = read(searchQueryAtom)
  const newPresetName = read(newPresetNameAtom)
  const presetFeedback = read(presetFeedbackAtom)
  const plan = read(currentPlanAtom)
  const planning = read(planningAtom)
  const applying = read(applyingAtom)
  const lastApplyNotice = read(lastApplyNoticeAtom)

  const header = (
    <Row justify="between" align="center" gap="xs" wrap>
      <Row gap="xs" align="center">
        <Heading level={2}>BBSkills Manager</Heading>
      </Row>
      <Row gap="xs" align="center">
        {catalog && !catalog.bbskillsMissing && (
          <Badge tone="neutral">{catalog.skills.length} skills</Badge>
        )}
        {catalog && <Badge tone="accent">{catalog.bots.length} bots</Badge>}
        <IconButton
          icon="refresh"
          label="Làm mới dữ liệu"
          tooltip="Quét lại thư viện BBSkills và danh sách Bot"
          variant="ghost"
          size="sm"
          disabled={loading || applying}
          onPress={() => void loadAll()}
        />
      </Row>
    </Row>
  )

  if (loading && !catalog) {
    return (
      <Stack gap="md">
        {header}
        <Box padding="md" border radius="md" background="card">
          <Row gap="sm" align="center">
            <Spinner label="Đang quét thư viện BBSkills và Orca bots..." />
            <Text size="sm" muted>
              Đang tải thư viện BBSkills và danh sách Bot...
            </Text>
          </Row>
        </Box>
      </Stack>
    )
  }

  if (error && !catalog) {
    return (
      <Stack gap="md">
        {header}
        <EmptyState
          icon="error"
          title="Không thể tải BBSkills Manager"
          description={error}
        >
          <Button variant="solid" tone="accent" size="sm" icon="refresh" onPress={() => void loadAll()}>
            Thử lại
          </Button>
        </EmptyState>
      </Stack>
    )
  }

  if (!catalog || catalog.bbskillsMissing) {
    return (
      <Stack gap="md">
        {header}
        <EmptyState
          icon="folder"
          title="Không tìm thấy thư viện BBSkills"
          description={`Đường dẫn hiện tại không hợp lệ hoặc chưa tồn tại: ${catalog?.bbskillsPath ?? '(chưa cấu hình)'}. Hãy kiểm tra mục Settings của plugin.`}
        >
          <Stack gap="xs" align="center">
            {catalog?.bbskillsPath && <Code>{catalog.bbskillsPath}</Code>}
            <Button variant="solid" tone="accent" size="sm" icon="refresh" onPress={() => void loadAll()}>
              Thử lại
            </Button>
          </Stack>
        </EmptyState>
      </Stack>
    )
  }

  if (catalog.bots.length === 0) {
    return (
      <Stack gap="md">
        {header}
        <EmptyState
          icon="bot"
          title="Chưa tìm thấy Bot Orca nào"
          description={`Không tìm thấy thư mục bot hợp lệ (có bot.json) trong: ${catalog.botsRoot}`}
        >
          <Button variant="solid" tone="accent" size="sm" icon="refresh" onPress={() => void loadAll()}>
            Quét lại
          </Button>
        </EmptyState>
      </Stack>
    )
  }

  const activeBot = catalog.bots.find((b) => b.id === selectedBotId) ?? catalog.bots[0]
  const mountedIds = currentMountedSkillIds(activeBot, catalog)
  const effectiveIds = getEffectiveSelection(activeBot, catalog)
  const effectiveSet = new Set(effectiveIds)
  const hasDraftDiff = !sameStringSet(effectiveIds, mountedIds)

  const managedCount = activeBot.skills.filter((e) => e.kind === 'managed-junction').length
  const localCount = activeBot.skills.filter(
    (e) => e.kind === 'local-folder' || e.kind === 'external-junction'
  ).length
  const brokenCount = activeBot.skills.filter((e) => e.kind === 'broken-junction').length

  const protectedFolderKeys = new Set(
    activeBot.skills
      .filter((e) => e.kind === 'local-folder' || e.kind === 'external-junction')
      .map((e) => e.name.toLowerCase())
  )
  const collisionKeys = new Set(catalog.collisions.map((c) => c.toLowerCase()))

  const categoryOrder = [
    ...new Set([
      ...catalog.categories.filter((c) => catalog.skills.some((s) => s.category === c)),
      ...catalog.categories,
      ...catalog.skills.map((s) => s.category)
    ])
  ]
  const validCategoryValues = new Set(['all', ...categoryOrder])
  const currentTab = validCategoryValues.has(activeCategory) ? activeCategory : 'all'

  const query = searchQuery.trim().toLowerCase()
  const matchesSkillQuery = (skill: SkillEntry): boolean => {
    if (!query) return true
    return (
      skill.name.toLowerCase().includes(query) ||
      skill.folderName.toLowerCase().includes(query) ||
      skill.description.toLowerCase().includes(query) ||
      skill.category.toLowerCase().includes(query)
    )
  }
  const matchesResourceQuery = (res: ResourceEntry): boolean => {
    if (!query) return true
    return res.folderName.toLowerCase().includes(query) || res.category.toLowerCase().includes(query)
  }

  const botOptions = catalog.bots.map((bot) => ({
    value: bot.id,
    label: `${bot.name} (${bot.agent})`
  }))

  const categoryOptions = [
    { value: 'all', label: `Tất cả nhóm (${catalog.skills.length} skill)` },
    ...categoryOrder.map((cat) => {
      const catAllSkills = catalog.skills.filter((s) => s.category === cat)
      const selectedInCat = catAllSkills.filter((s) => effectiveSet.has(s.id)).length
      return {
        value: cat,
        label: `${cat} (${selectedInCat}/${catAllSkills.length})`
      }
    })
  ]

  const visibleCategories = categoryOrder.filter((cat) => {
    if (!query) return true
    const hasMatchingSkill = catalog.skills.some(
      (s) => s.category === cat && matchesSkillQuery(s)
    )
    const hasMatchingResource =
      catalog.showIncompleteFolders &&
      catalog.resources.some((r) => r.category === cat && matchesResourceQuery(r))
    return hasMatchingSkill || hasMatchingResource
  })

  const singleCategorySkills =
    currentTab === 'all'
      ? []
      : catalog.skills.filter((s) => s.category === currentTab && matchesSkillQuery(s))
  const singleCategoryResources =
    currentTab === 'all'
      ? []
      : catalog.resources.filter((r) => r.category === currentTab && matchesResourceQuery(r))

  return (
    <Stack gap="sm">
      {header}

      {error && (
        <Callout tone="danger" title="Đã xảy ra lỗi" icon="error">
          <Text size="xs">{error}</Text>
        </Callout>
      )}

      {lastApplyNotice && (
        <Callout tone="success" title={`Đã đồng bộ cho ${lastApplyNotice.botName}`} icon="check">
          <Stack gap="xs">
            <Text size="xs">
              +{lastApplyNotice.result.added.length} gắn · -{lastApplyNotice.result.removed.length} gỡ
              {lastApplyNotice.result.repaired.length > 0
                ? ` · ${lastApplyNotice.result.repaired.length} sửa lỗi`
                : ''}
              {lastApplyNotice.result.skipped.length > 0
                ? ` · ${lastApplyNotice.result.skipped.length} bỏ qua`
                : ''}
            </Text>
            <Text size="xs" muted>
              Mở phiên chat mới hoặc khởi động lại phiên làm việc để bot nhận danh sách skill mới.
            </Text>
          </Stack>
        </Callout>
      )}

      <Box padding="sm" border radius="md" background="card">
        <Stack gap="xs">
          <Select
            label="Chọn Bot"
            value={activeBot.id}
            options={botOptions}
            disabled={applying}
            onChange={(val) => void handleSelectBot(val)}
          />
          <Row gap="xs" wrap align="center">
            <Badge tone="accent">{managedCount} BBSkills</Badge>
            <Badge tone="neutral">{localCount} Cục bộ</Badge>
            {brokenCount > 0 && <Badge tone="warning">{brokenCount} Junction lỗi</Badge>}
            {hasDraftDiff && <Badge tone="warning">Nháp: {effectiveIds.length} skill</Badge>}
          </Row>
        </Stack>
      </Box>

      {hasPlanChanges(plan) && plan && renderDiffCard(plan, activeBot, catalog, planning, applying)}

      <Collapsible
        title={`Bộ kỹ năng nhanh (Presets) · ${presets.length}`}
        description="Áp dụng nhanh nhóm skill hoặc lưu cấu hình hiện tại"
      >
        <Stack gap="sm">
          {presets.length === 0 ? (
            <Text size="xs" muted>
              Chưa có preset nào.
            </Text>
          ) : (
            <Stack gap="xs">
              {presets.map((preset) => (
                <Box key={preset.id} padding="xs" border radius="sm" background="muted">
                  <Row justify="between" align="center" gap="xs" wrap>
                    <Stack gap="none">
                      <Row gap="xs" align="center" wrap>
                        <Text size="xs" weight="semibold">
                          {preset.name}
                        </Text>
                        <Badge tone={preset.builtIn ? 'accent' : 'neutral'}>
                          {preset.skillIds.length} skill
                        </Badge>
                      </Row>
                      {preset.description && (
                        <Text size="xs" muted>
                          {preset.description}
                        </Text>
                      )}
                    </Stack>
                    <Row gap="xs" align="center">
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={applying}
                        onPress={() => void handleApplyPreset(activeBot, catalog, preset)}
                      >
                        Áp dụng
                      </Button>
                      {!preset.builtIn && (
                        <IconButton
                          icon="delete"
                          label={`Xóa preset ${preset.name}`}
                          variant="ghost"
                          tone="danger"
                          size="xs"
                          disabled={applying}
                          onPress={() => void handleDeletePreset(preset.id, preset.name)}
                        />
                      )}
                    </Row>
                  </Row>
                </Box>
              ))}
            </Stack>
          )}

          <Separator />

          <Stack gap="xs">
            <Input
              label="Lưu lựa chọn hiện tại thành Preset"
              placeholder="Nhập tên preset (VD: DevSecOps Core)"
              value={newPresetName}
              maxLength={60}
              disabled={applying}
              onChange={(val) => set(newPresetNameAtom, val)}
              onSubmit={() => void handleSavePreset(activeBot, catalog)}
            />
            <Row justify="between" align="center" gap="xs" wrap>
              <Button
                size="xs"
                variant="outline"
                icon="add"
                disabled={applying || !newPresetName.trim()}
                onPress={() => void handleSavePreset(activeBot, catalog)}
              >
                Lưu preset ({effectiveIds.length} skill)
              </Button>
              {presetFeedback && (
                <Text size="xs" muted>
                  {presetFeedback}
                </Text>
              )}
            </Row>
          </Stack>
        </Stack>
      </Collapsible>

      <Stack gap="xs">
        <Input
          label="Tìm kiếm skill"
          labelHidden
          type="search"
          placeholder="Tìm theo tên hoặc mô tả skill..."
          value={searchQuery}
          onChange={(val) => set(searchQueryAtom, val)}
        />

        <Select
          label="Nhóm kỹ năng"
          value={currentTab}
          options={categoryOptions}
          onChange={(val) => set(activeCategoryAtom, val)}
        />

        {currentTab !== 'all' ? (
          <Stack gap="xs">
            {singleCategorySkills.length === 0 ? (
              <EmptyState
                icon="search"
                title="Không có skill phù hợp"
                description={
                  query
                    ? `Không tìm thấy skill khớp "${searchQuery}" trong mục này.`
                    : 'Danh mục này chưa có skill nào có tệp SKILL.md.'
                }
              />
            ) : (
              <Stack gap="xs">
                {renderGroupBulkHeader(
                  currentTab,
                  singleCategorySkills,
                  effectiveSet,
                  protectedFolderKeys,
                  query,
                  applying,
                  activeBot,
                  catalog
                )}
                {singleCategorySkills.map((skill) =>
                  renderSkillCard(
                    skill,
                    effectiveSet,
                    protectedFolderKeys,
                    collisionKeys,
                    applying,
                    activeBot,
                    catalog
                  )
                )}
              </Stack>
            )}

            {catalog.showIncompleteFolders && renderIncompleteResourcesBox(singleCategoryResources)}
          </Stack>
        ) : visibleCategories.length === 0 ? (
          <EmptyState
            icon="search"
            title="Không có skill phù hợp"
            description={
              query
                ? `Không tìm thấy skill khớp "${searchQuery}" trong thư viện.`
                : 'Thư viện BBSkills chưa có danh mục kỹ năng nào.'
            }
          />
        ) : (
          <Stack gap="xs">
            {visibleCategories.map((cat, idx) => {
              const catAllSkills = catalog.skills.filter((s) => s.category === cat)
              const totalSkillsInCat = catAllSkills.length
              const selectedInCat = catAllSkills.filter((s) => effectiveSet.has(s.id)).length
              const catSkills = query ? catAllSkills.filter(matchesSkillQuery) : catAllSkills
              const catResources = catalog.resources.filter(
                (r) => r.category === cat && matchesResourceQuery(r)
              )
              const collapsibleDescription = query
                ? `Khớp ${catSkills.length} skill`
                : totalSkillsInCat === 0
                  ? 'Chưa có SKILL.md'
                  : `Có ${totalSkillsInCat} skill sẵn sàng`

              return (
                <Collapsible
                  key={`${activeBot.id}:${cat}:${query ? 'search' : 'browse'}`}
                  title={`${cat} · ${selectedInCat}/${totalSkillsInCat}`}
                  description={collapsibleDescription}
                  defaultOpen={idx === 0 || Boolean(query) || selectedInCat > 0}
                >
                  <Stack gap="xs">
                    {catSkills.length > 0 ? (
                      <Stack gap="xs">
                        {renderGroupBulkHeader(
                          cat,
                          catSkills,
                          effectiveSet,
                          protectedFolderKeys,
                          query,
                          applying,
                          activeBot,
                          catalog
                        )}
                        {catSkills.map((skill) =>
                          renderSkillCard(
                            skill,
                            effectiveSet,
                            protectedFolderKeys,
                            collisionKeys,
                            applying,
                            activeBot,
                            catalog
                          )
                        )}
                      </Stack>
                    ) : (
                      !query && (
                        <Text size="xs" muted>
                          Danh mục này chưa có skill nào có tệp SKILL.md.
                        </Text>
                      )
                    )}

                    {catalog.showIncompleteFolders && renderIncompleteResourcesBox(catResources)}
                  </Stack>
                </Collapsible>
              )
            })}
          </Stack>
        )}
      </Stack>

      {renderLocalSkillsSection(activeBot.skills)}

      {catalog.warnings.length > 0 && (
        <Collapsible
          title={`Cảnh báo quét thư viện (${catalog.warnings.length})`}
          description="Các thư mục không hợp lệ đã được bỏ qua an toàn"
        >
          <Stack gap="xs">
            {catalog.warnings.map((w, idx) => (
              <Text key={`warn-${idx}`} size="xs" tone="warning">
                • {w}
              </Text>
            ))}
          </Stack>
        </Collapsible>
      )}
    </Stack>
  )
}
