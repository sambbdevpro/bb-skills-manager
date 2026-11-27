import { assert, describe, mockHost, mount, test } from 'orca/testing'
import type { BotInfo, Catalog, ResourceEntry, SkillEntry, SkillPreset, SyncPlan } from './core/types'
import * as panel from './panel'

const PLAYBOOK: ResourceEntry = {
  id: 'devops-security/secure-agent-playbook',
  category: 'devops-security',
  folderName: 'secure-agent-playbook',
  path: 'D:\\Mock\\BBSkills\\devops-security\\secure-agent-playbook',
  selectable: false
}

const SKILLS: SkillEntry[] = [
  {
    id: 'devops-security/owasp-code-review-security',
    category: 'devops-security',
    folderName: 'owasp-code-review-security',
    path: 'D:\\Mock\\BBSkills\\devops-security\\owasp-code-review-security',
    name: 'owasp-code-review-security',
    description: 'Security-focused code review mapped to OWASP Top 10.',
    commercial: false,
    selectable: true,
    dependencyIds: ['devops-security/secure-agent-playbook']
  },
  {
    id: 'video/bbm-promo',
    category: 'video',
    folderName: 'bbm-promo',
    path: 'D:\\Mock\\BBSkills\\video\\bbm-promo',
    name: 'bbm-promo',
    description: 'Commercial motion video skill.',
    commercial: true,
    selectable: true,
    dependencyIds: []
  }
]

function makeBots(): BotInfo[] {
  return [
    {
      id: 'bot-bbguard',
      name: 'BBGuard',
      agent: 'omp',
      botDir: 'C:\\Mock\\bots\\bbguard',
      skillsDir: 'C:\\Mock\\bots\\bbguard\\skills',
      skills: [
        {
          name: 'security-checklist',
          path: 'C:\\Mock\\bots\\bbguard\\skills\\security-checklist',
          kind: 'local-folder'
        }
      ]
    },
    {
      id: 'bot-frontdev',
      name: 'FrontDev',
      agent: 'antigravity',
      botDir: 'C:\\Mock\\bots\\frontdev',
      skillsDir: 'C:\\Mock\\bots\\frontdev\\skills',
      skills: []
    }
  ]
}

const PRESETS: SkillPreset[] = [
  {
    id: 'builtin:owasp-code-audit',
    name: 'OWASP Code Audit',
    skillIds: ['devops-security/owasp-code-review-security'],
    builtIn: true
  }
]

describe('BBSkills Manager panel UI', () => {
  test('selects bot, toggles skill checkbox, previews diff, and applies changes cleanly', async () => {
    const bots = makeBots()
    let applied = false

    const makeCatalog = (): Catalog => ({
      bots: bots.map((b) =>
        b.id === 'bot-frontdev' && applied
          ? {
              ...b,
              skills: [
                {
                  name: 'owasp-code-review-security',
                  path: 'C:\\Mock\\bots\\frontdev\\skills\\owasp-code-review-security',
                  kind: 'managed-junction',
                  target: SKILLS[0].path,
                  skillId: SKILLS[0].id
                },
                {
                  name: 'secure-agent-playbook',
                  path: 'C:\\Mock\\bots\\frontdev\\skills\\secure-agent-playbook',
                  kind: 'managed-junction',
                  target: PLAYBOOK.path,
                  skillId: PLAYBOOK.id
                }
              ]
            }
          : b
      ),
      skills: SKILLS,
      resources: [PLAYBOOK],
      categories: ['devops-security', 'video'],
      collisions: [],
      warnings: [],
      bbskillsPath: 'D:\\Mock\\BBSkills',
      botsRoot: 'C:\\Mock\\bots',
      bbskillsMissing: false,
      botsRootMissing: false,
      showIncompleteFolders: false
    })

    const host = mockHost({
      requests: {
        'catalog.load': () => makeCatalog(),
        'presets.list': () => PRESETS,
        'sync.plan': ({ botId, desiredSkillIds }) => {
          const catalog = makeCatalog()
          const bot = catalog.bots.find((b) => b.id === botId)!
          const wantsOwasp = desiredSkillIds.includes('devops-security/owasp-code-review-security')
          const plan: SyncPlan = {
            bot,
            desiredSkillIds,
            desiredFolders: wantsOwasp
              ? ['owasp-code-review-security', 'secure-agent-playbook']
              : [],
            addSkills: wantsOwasp ? [SKILLS[0]] : [],
            removeSkills: [],
            addDeps: wantsOwasp ? [PLAYBOOK] : [],
            removeDeps: [],
            repairBroken: [],
            conflicts: []
          }
          return plan
        },
        'sync.apply': () => {
          applied = true
          return {
            added: [
              'devops-security/owasp-code-review-security',
              'devops-security/secure-agent-playbook'
            ],
            removed: [],
            repaired: [],
            skipped: []
          }
        }
      }
    })

    const view = await mount(panel, { host })

    assert.ok(view.find({ text: 'BBSkills Manager' }))

    // Switch to FrontDev bot
    await view.select({ label: 'Chọn Bot' }, 'bot-frontdev')
    assert.equal(view.valueOf({ label: 'Chọn Bot' }), 'bot-frontdev')

    // Toggle OWASP skill checkbox
    await view.toggle({ label: 'owasp-code-review-security' })
    assert.ok(view.find({ text: /Xem trước thay đổi/ }))
    assert.ok(view.find({ text: /\+ Tài nguyên kèm/ }))

    // Click Apply button
    await view.press({ text: 'Áp dụng thay đổi' })
    assert.equal(applied, true)
    assert.ok(view.find({ text: /Đã đồng bộ cho FrontDev/ }))
    assert.ok(view.find({ text: /Mở phiên chat mới/ }))

    assert.deepEqual(view.errors, [])
    assert.deepEqual(view.warnings, [])
    assert.deepEqual(view.refusals, [])
    await view.unmount()
  })

  test('disables Apply button and shows blocking Callout when local folder conflict exists', async () => {
    const bots = makeBots()
    bots[0].skills.push({
      name: 'owasp-code-review-security',
      path: 'C:\\Mock\\bots\\bbguard\\skills\\owasp-code-review-security',
      kind: 'local-folder'
    })

    const catalog: Catalog = {
      bots,
      skills: SKILLS,
      resources: [PLAYBOOK],
      categories: ['devops-security', 'video'],
      collisions: [],
      warnings: [],
      bbskillsPath: 'D:\\Mock\\BBSkills',
      botsRoot: 'C:\\Mock\\bots',
      bbskillsMissing: false,
      botsRootMissing: false,
      showIncompleteFolders: false
    }

    const host = mockHost({
      requests: {
        'catalog.load': () => catalog,
        'presets.list': () => PRESETS,
        'sync.plan': ({ desiredSkillIds }) => ({
          bot: bots[0],
          desiredSkillIds,
          desiredFolders: ['owasp-code-review-security'],
          addSkills: [SKILLS[0]],
          removeSkills: [],
          addDeps: [PLAYBOOK],
          removeDeps: [],
          repairBroken: [],
          conflicts: [
            {
              skillId: SKILLS[0].id,
              folderName: 'owasp-code-review-security',
              reason: 'Đã tồn tại thư mục cục bộ'
            }
          ]
        })
      }
    })

    const view = await mount(panel, { host })
    await view.toggle({ label: 'owasp-code-review-security' })

    assert.ok(view.find({ text: /Phát hiện xung đột/ }))
    const applyBtn = view.find({ role: 'button', text: 'Áp dụng thay đổi' })
    assert.ok(applyBtn)
    assert.equal(applyBtn?.disabled, true)

    assert.deepEqual(view.errors, [])
    assert.deepEqual(view.warnings, [])
    assert.deepEqual(view.refusals, [])
    await view.unmount()
  })

  test('renders EmptyState when BBSkills library path is missing', async () => {
    const host = mockHost({
      requests: {
        'catalog.load': () => ({
          bots: [],
          skills: [],
          resources: [],
          categories: [],
          collisions: [],
          warnings: ['Missing'],
          bbskillsPath: 'D:\\Invalid\\BBSkills',
          botsRoot: 'C:\\Mock\\bots',
          bbskillsMissing: true,
          botsRootMissing: false,
          showIncompleteFolders: false
        }),
        'presets.list': () => []
      }
    })

    const view = await mount(panel, { host })
    assert.ok(view.find({ text: /Không tìm thấy thư viện BBSkills/ }))
    assert.ok(view.find({ role: 'button', text: 'Thử lại' }))

    assert.deepEqual(view.errors, [])
    assert.deepEqual(view.warnings, [])
    assert.deepEqual(view.refusals, [])
    await view.unmount()
  })

  test('shows draft badge when replacing one mounted skill with a different skill of equal count', async () => {
    const bots = makeBots()
    bots[1].skills.push({
      name: 'bbm-promo',
      path: 'C:\\Mock\\bots\\frontdev\\skills\\bbm-promo',
      kind: 'managed-junction',
      target: SKILLS[1].path,
      skillId: SKILLS[1].id
    })

    const catalog: Catalog = {
      bots,
      skills: SKILLS,
      resources: [PLAYBOOK],
      categories: ['devops-security', 'video'],
      collisions: [],
      warnings: [],
      bbskillsPath: 'D:\\Mock\\BBSkills',
      botsRoot: 'C:\\Mock\\bots',
      bbskillsMissing: false,
      botsRootMissing: false,
      showIncompleteFolders: false
    }

    const host = mockHost({
      requests: {
        'catalog.load': () => catalog,
        'presets.list': () => PRESETS,
        'sync.plan': ({ desiredSkillIds }) => ({
          bot: bots[1],
          desiredSkillIds,
          desiredFolders: ['owasp-code-review-security', 'secure-agent-playbook'],
          addSkills: [SKILLS[0]],
          removeSkills: [bots[1].skills[0]],
          addDeps: [PLAYBOOK],
          removeDeps: [],
          repairBroken: [],
          conflicts: []
        })
      }
    })

    const view = await mount(panel, {
      host,
      persisted: {
        plugin: {
          selectedBotId: 'bot-frontdev',
          draftSelection: {
            botId: 'bot-frontdev',
            skillIds: ['devops-security/owasp-code-review-security']
          }
        }
      }
    })

    assert.ok(view.find({ text: 'Nháp: 1 skill' }))
    assert.deepEqual(view.errors, [])
    assert.deepEqual(view.warnings, [])
    assert.deepEqual(view.refusals, [])
    await view.unmount()
  })

  test('filters cleanly when selecting a single category via Nhóm kỹ năng Select', async () => {
    const bots = makeBots()
    const multiSkills: SkillEntry[] = [
      SKILLS[0],
      {
        id: 'devops-security/owasp-secrets-scan',
        category: 'devops-security',
        folderName: 'owasp-secrets-scan',
        path: 'D:\\Mock\\BBSkills\\devops-security\\owasp-secrets-scan',
        name: 'owasp-secrets-scan',
        description: 'Detect hardcoded credentials and leaked secrets.',
        commercial: false,
        selectable: true,
        dependencyIds: ['devops-security/secure-agent-playbook']
      },
      SKILLS[1]
    ]

    const catalog: Catalog = {
      bots,
      skills: multiSkills,
      resources: [PLAYBOOK],
      categories: ['devops-security', 'video'],
      collisions: [],
      warnings: [],
      bbskillsPath: 'D:\\Mock\\BBSkills',
      botsRoot: 'C:\\Mock\\bots',
      bbskillsMissing: false,
      botsRootMissing: false,
      showIncompleteFolders: false
    }

    const host = mockHost({
      requests: {
        'catalog.load': () => catalog,
        'presets.list': () => PRESETS
      }
    })

    const view = await mount(panel, { host })

    assert.equal(view.valueOf({ label: 'Nhóm kỹ năng' }), 'all')
    await view.select({ label: 'Nhóm kỹ năng' }, 'devops-security')
    assert.equal(view.valueOf({ label: 'Nhóm kỹ năng' }), 'devops-security')

    assert.ok(view.find({ label: 'Chọn tất cả trong "devops-security" (0/2)' }))
    assert.ok(view.find({ label: 'owasp-code-review-security' }))
    assert.ok(view.find({ label: 'owasp-secrets-scan' }))
    assert.equal(view.find({ label: 'bbm-promo' }), null)

    assert.deepEqual(view.errors, [])
    assert.deepEqual(view.warnings, [])
    assert.deepEqual(view.refusals, [])
    await view.unmount()
  })

  test('toggles Tick All for devops-security while preserving selected skills in video', async () => {
    const bots = makeBots()
    bots[1].skills.push({
      name: 'bbm-promo',
      path: 'C:\\Mock\\bots\\frontdev\\skills\\bbm-promo',
      kind: 'managed-junction',
      target: SKILLS[1].path,
      skillId: SKILLS[1].id
    })

    const multiSkills: SkillEntry[] = [
      SKILLS[0],
      {
        id: 'devops-security/owasp-secrets-scan',
        category: 'devops-security',
        folderName: 'owasp-secrets-scan',
        path: 'D:\\Mock\\BBSkills\\devops-security\\owasp-secrets-scan',
        name: 'owasp-secrets-scan',
        description: 'Detect hardcoded credentials and leaked secrets.',
        commercial: false,
        selectable: true,
        dependencyIds: ['devops-security/secure-agent-playbook']
      },
      SKILLS[1]
    ]

    const catalog: Catalog = {
      bots,
      skills: multiSkills,
      resources: [PLAYBOOK],
      categories: ['devops-security', 'video'],
      collisions: [],
      warnings: [],
      bbskillsPath: 'D:\\Mock\\BBSkills',
      botsRoot: 'C:\\Mock\\bots',
      bbskillsMissing: false,
      botsRootMissing: false,
      showIncompleteFolders: false
    }

    const planDesiredHistory: string[][] = []
    const host = mockHost({
      requests: {
        'catalog.load': () => catalog,
        'presets.list': () => PRESETS,
        'sync.plan': ({ desiredSkillIds }) => {
          planDesiredHistory.push([...desiredSkillIds])
          const desiredSet = new Set(desiredSkillIds)
          return {
            bot: bots[1],
            desiredSkillIds,
            desiredFolders: multiSkills.filter((s) => desiredSet.has(s.id)).map((s) => s.folderName),
            addSkills: multiSkills.filter(
              (s) => desiredSet.has(s.id) && s.id !== 'video/bbm-promo'
            ),
            removeSkills: [],
            addDeps: desiredSet.has(SKILLS[0].id) ? [PLAYBOOK] : [],
            removeDeps: [],
            repairBroken: [],
            conflicts: []
          }
        }
      }
    })

    const view = await mount(panel, {
      host,
      persisted: {
        plugin: {
          selectedBotId: 'bot-frontdev'
        }
      }
    })

    // Check Tick All for devops-security -> selects both devops-security skills and preserves video/bbm-promo
    await view.toggle({ label: 'Chọn tất cả trong "devops-security" (0/2)' })

    assert.equal(planDesiredHistory.length, 1)
    assert.deepEqual(planDesiredHistory[0], [
      'devops-security/owasp-code-review-security',
      'devops-security/owasp-secrets-scan',
      'video/bbm-promo'
    ])
    assert.equal(view.valueOf({ label: 'Chọn tất cả trong "devops-security" (2/2)' }), true)
    assert.equal(view.valueOf({ label: 'bbm-promo' }), true)

    // Uncheck Tick All for devops-security -> removes only devops-security and keeps video/bbm-promo
    await view.toggle({ label: 'Chọn tất cả trong "devops-security" (2/2)' })

    assert.equal(view.valueOf({ label: 'Chọn tất cả trong "devops-security" (0/2)' }), false)
    assert.equal(view.valueOf({ label: 'owasp-code-review-security' }), false)
    assert.equal(view.valueOf({ label: 'owasp-secrets-scan' }), false)
    assert.equal(view.valueOf({ label: 'bbm-promo' }), true)
    assert.equal(view.find({ text: /Xem trước thay đổi/ }), null)

    assert.deepEqual(view.errors, [])
    assert.deepEqual(view.warnings, [])
    assert.deepEqual(view.refusals, [])
    await view.unmount()
  })

  test('skips colliding local-folder skill on Tick All without conflict and keeps Apply enabled', async () => {
    const bots = makeBots()
    bots[0].skills.push({
      name: 'owasp-code-review-security',
      path: 'C:\\Mock\\bots\\bbguard\\skills\\owasp-code-review-security',
      kind: 'local-folder'
    })

    const secretsSkill: SkillEntry = {
      id: 'devops-security/owasp-secrets-scan',
      category: 'devops-security',
      folderName: 'owasp-secrets-scan',
      path: 'D:\\Mock\\BBSkills\\devops-security\\owasp-secrets-scan',
      name: 'owasp-secrets-scan',
      description: 'Detect hardcoded credentials and leaked secrets.',
      commercial: false,
      selectable: true,
      dependencyIds: ['devops-security/secure-agent-playbook']
    }

    const catalog: Catalog = {
      bots,
      skills: [SKILLS[0], secretsSkill, SKILLS[1]],
      resources: [PLAYBOOK],
      categories: ['devops-security', 'video'],
      collisions: [],
      warnings: [],
      bbskillsPath: 'D:\\Mock\\BBSkills',
      botsRoot: 'C:\\Mock\\bots',
      bbskillsMissing: false,
      botsRootMissing: false,
      showIncompleteFolders: false
    }

    let lastDesired: string[] = []
    const host = mockHost({
      requests: {
        'catalog.load': () => catalog,
        'presets.list': () => PRESETS,
        'sync.plan': ({ desiredSkillIds }) => {
          lastDesired = [...desiredSkillIds]
          const conflicts = desiredSkillIds.includes('devops-security/owasp-code-review-security')
            ? [
                {
                  skillId: SKILLS[0].id,
                  folderName: 'owasp-code-review-security',
                  reason: 'Đã tồn tại thư mục cục bộ'
                }
              ]
            : []
          return {
            bot: bots[0],
            desiredSkillIds,
            desiredFolders: desiredSkillIds.includes(secretsSkill.id)
              ? ['owasp-secrets-scan', 'secure-agent-playbook']
              : [],
            addSkills: desiredSkillIds.includes(secretsSkill.id) ? [secretsSkill] : [],
            removeSkills: [],
            addDeps: desiredSkillIds.includes(secretsSkill.id) ? [PLAYBOOK] : [],
            removeDeps: [],
            repairBroken: [],
            conflicts
          }
        }
      }
    })

    const view = await mount(panel, { host })

    assert.ok(view.find({ label: 'Chọn tất cả trong "devops-security" (0/1)' }))
    assert.ok(view.find({ text: /Bỏ qua 1 skill trùng thư mục cục bộ/ }))

    await view.toggle({ label: 'Chọn tất cả trong "devops-security" (0/1)' })

    assert.deepEqual(lastDesired, ['devops-security/owasp-secrets-scan'])
    assert.equal(view.valueOf({ label: 'Chọn tất cả trong "devops-security" (1/1)' }), true)
    assert.equal(view.valueOf({ label: 'owasp-secrets-scan' }), true)
    assert.equal(view.valueOf({ label: 'owasp-code-review-security' }), false)
    assert.equal(view.find({ text: /Phát hiện xung đột/ }), null)

    const applyBtn = view.find({ role: 'button', text: 'Áp dụng thay đổi' })
    assert.ok(applyBtn)
    assert.equal(applyBtn?.disabled, false)

    assert.deepEqual(view.errors, [])
    assert.deepEqual(view.warnings, [])
    assert.deepEqual(view.refusals, [])
    await view.unmount()
  })

  test('switches Tick All label on search filter and toggles only matching skills in category', async () => {
    const bots = makeBots()
    const secretsSkill: SkillEntry = {
      id: 'devops-security/owasp-secrets-scan',
      category: 'devops-security',
      folderName: 'owasp-secrets-scan',
      path: 'D:\\Mock\\BBSkills\\devops-security\\owasp-secrets-scan',
      name: 'owasp-secrets-scan',
      description: 'Detect hardcoded credentials and leaked secrets.',
      commercial: false,
      selectable: true,
      dependencyIds: ['devops-security/secure-agent-playbook']
    }

    // FrontDev already has owasp-secrets-scan mounted
    bots[1].skills.push({
      name: 'owasp-secrets-scan',
      path: 'C:\\Mock\\bots\\frontdev\\skills\\owasp-secrets-scan',
      kind: 'managed-junction',
      target: secretsSkill.path,
      skillId: secretsSkill.id
    })

    const catalog: Catalog = {
      bots,
      skills: [SKILLS[0], secretsSkill, SKILLS[1]],
      resources: [PLAYBOOK],
      categories: ['devops-security', 'video'],
      collisions: [],
      warnings: [],
      bbskillsPath: 'D:\\Mock\\BBSkills',
      botsRoot: 'C:\\Mock\\bots',
      bbskillsMissing: false,
      botsRootMissing: false,
      showIncompleteFolders: false
    }

    const planDesiredHistory: string[][] = []
    const host = mockHost({
      requests: {
        'catalog.load': () => catalog,
        'presets.list': () => PRESETS,
        'sync.plan': ({ desiredSkillIds }) => {
          planDesiredHistory.push([...desiredSkillIds])
          return {
            bot: bots[1],
            desiredSkillIds,
            desiredFolders: ['owasp-code-review-security', 'owasp-secrets-scan', 'secure-agent-playbook'],
            addSkills: desiredSkillIds.includes(SKILLS[0].id) ? [SKILLS[0]] : [],
            removeSkills: [],
            addDeps: [],
            removeDeps: [],
            repairBroken: [],
            conflicts: []
          }
        }
      }
    })

    const view = await mount(panel, {
      host,
      persisted: {
        plugin: {
          selectedBotId: 'bot-frontdev'
        }
      }
    })

    // Search for only owasp-code-review-security
    await view.type({ label: 'Tìm kiếm skill' }, 'code-review', { replace: true })

    assert.ok(view.find({ label: 'Chọn tất cả kết quả lọc (0/1)' }))
    assert.ok(view.find({ label: 'owasp-code-review-security' }))
    assert.equal(view.find({ label: 'owasp-secrets-scan' }), null)

    // Toggle Tick All on filtered results -> adds owasp-code-review-security while preserving owasp-secrets-scan
    await view.toggle({ label: 'Chọn tất cả kết quả lọc (0/1)' })
    assert.equal(planDesiredHistory.length, 1)
    assert.deepEqual(planDesiredHistory[0], [
      'devops-security/owasp-code-review-security',
      'devops-security/owasp-secrets-scan'
    ])
    assert.equal(view.valueOf({ label: 'Chọn tất cả kết quả lọc (1/1)' }), true)

    // Uncheck Tick All on filtered results -> removes only owasp-code-review-security, leaving owasp-secrets-scan untouched
    await view.toggle({ label: 'Chọn tất cả kết quả lọc (1/1)' })
    assert.equal(view.valueOf({ label: 'Chọn tất cả kết quả lọc (0/1)' }), false)

    // Clear search -> owasp-secrets-scan is still selected, owasp-code-review-security is unchecked
    await view.type({ label: 'Tìm kiếm skill' }, '', { replace: true })
    assert.ok(view.find({ label: 'Chọn tất cả trong "devops-security" (1/2)' }))
    assert.equal(view.valueOf({ label: 'owasp-secrets-scan' }), true)
    assert.equal(view.valueOf({ label: 'owasp-code-review-security' }), false)

    assert.deepEqual(view.errors, [])
    assert.deepEqual(view.warnings, [])
    assert.deepEqual(view.refusals, [])
    await view.unmount()
  })
})
