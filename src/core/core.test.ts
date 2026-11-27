import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assert, describe, test } from 'orca/testing'
import { parseFrontmatter } from './frontmatter'
import { applySync, planSync } from './reconciler'
import { scanBBSkills, scanBots, scanCatalog } from './scanner'

async function mkTempWorkspace(prefix: string): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix))
}

async function writeText(filePath: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, content, 'utf8')
}

async function createBotFixture(
  botsRoot: string,
  folder: string,
  botJson: Record<string, unknown> | string | null
): Promise<string> {
  const botDir = path.join(botsRoot, folder)
  await fs.mkdir(botDir, { recursive: true })
  if (typeof botJson === 'string') {
    await writeText(path.join(botDir, 'bot.json'), botJson)
  } else if (botJson) {
    await writeText(path.join(botDir, 'bot.json'), JSON.stringify(botJson, null, 2))
  }
  return botDir
}

async function createSkillFixture(
  bbskillsPath: string,
  category: string,
  folder: string,
  skillMdContent: string
): Promise<string> {
  const skillDir = path.join(bbskillsPath, category, folder)
  await writeText(path.join(skillDir, 'SKILL.md'), skillMdContent)
  return skillDir
}

async function createSyntheticFixture() {
  const root = await mkTempWorkspace('bbskills-mgr-core-')
  const bbskillsPath = path.join(root, 'BBSkills')
  const botsRoot = path.join(root, 'bots')
  const externalDir = path.join(root, 'external-skill-lib', 'ext-tool')

  await writeText(
    path.join(bbskillsPath, '.agents', 'skills.json'),
    JSON.stringify({
      entries: [
        { path: 'design' },
        { path: 'video' },
        { path: 'marketing' },
        { path: 'devops-security' },
        { path: 'research' },
        { path: '_template' }
      ]
    })
  )

  // _template should be excluded
  await createSkillFixture(
    bbskillsPath,
    '_template',
    'sample-template',
    '---\nname: sample-template\ndescription: template\n---\n'
  )

  // Playbook resource (no SKILL.md) with important marker file
  const playbookDir = path.join(bbskillsPath, 'devops-security', 'secure-agent-playbook')
  const playbookSentinel = path.join(playbookDir, 'IMPORTANT_DATA.txt')
  await writeText(playbookSentinel, 'DO NOT DELETE PLAYBOOK CONTENT')

  // Skeleton folders without SKILL.md
  await fs.mkdir(path.join(bbskillsPath, 'devops-security', 'skill-scanner'), { recursive: true })
  await fs.mkdir(path.join(bbskillsPath, 'video', 'bbm-core'), { recursive: true })

  // Two OWASP skills referencing ../secure-agent-playbook/
  const owasp1Dir = await createSkillFixture(
    bbskillsPath,
    'devops-security',
    'owasp-code-review-security',
    [
      '---',
      'name: owasp-code-review-security',
      'description: "Code security review"',
      'license: CC-BY-4.0',
      '---',
      '',
      'Read [playbook](../secure-agent-playbook/plugins/code/SKILL.md).'
    ].join('\r\n')
  )
  const owasp1Sentinel = path.join(owasp1Dir, 'SOURCE_FILE.txt')
  await writeText(owasp1Sentinel, 'ORIGINAL SKILL CONTENT')

  await createSkillFixture(
    bbskillsPath,
    'devops-security',
    'owasp-api-security-review',
    [
      '---',
      'name: owasp-api-security-review',
      'description: >-',
      '  API security review',
      '  for REST and GraphQL.',
      '---',
      '',
      'See [root](../secure-agent-playbook/).'
    ].join('\n')
  )

  // Cross-category duplicate folder name collision ("shared-audit" in design & marketing)
  await createSkillFixture(
    bbskillsPath,
    'design',
    'shared-audit',
    '---\nname: shared-audit\ndescription: Design audit\n---\n'
  )
  await createSkillFixture(
    bbskillsPath,
    'marketing',
    'shared-audit',
    '---\nname: shared-audit\ndescription: Marketing audit\n---\n'
  )

  // Optional skill-dependencies.json resource test
  await writeText(
    path.join(bbskillsPath, 'video', 'shared-lut', 'lut.cube'),
    'LUT DATA'
  )
  await createSkillFixture(
    bbskillsPath,
    'video',
    'bbm-commercial-pro',
    '---\nname: bbm-commercial-pro\ndescription: Commercial video skill\n---\n'
  )
  await writeText(
    path.join(bbskillsPath, 'skill-dependencies.json'),
    JSON.stringify({
      'video/bbm-commercial-pro': ['video/shared-lut']
    })
  )

  // External target outside BBSkills
  await writeText(path.join(externalDir, 'SKILL.md'), '---\nname: ext-tool\n---\n')

  // Bots
  const bot1Dir = await createBotFixture(botsRoot, 'bot-alpha', {
    id: 'bot-alpha-id',
    name: 'AlphaBot',
    agent: 'omp'
  })
  // Local protected folder inside bot-alpha/skills/
  const localFolder = path.join(bot1Dir, 'skills', 'local-secret')
  const localSentinel = path.join(localFolder, 'KEEP_ME.txt')
  await writeText(localSentinel, 'LOCAL BOT DATA')
  // External junction inside bot-alpha/skills/
  await fs.symlink(externalDir, path.join(bot1Dir, 'skills', 'ext-tool'), 'junction')

  // Ignored bot entries: group-*, empty folder, invalid JSON, incomplete bot.json
  await createBotFixture(botsRoot, 'group-ops', { id: 'g1', name: 'Group', agent: 'omp' })
  await createBotFixture(botsRoot, 'empty-dir', null)
  await createBotFixture(botsRoot, 'broken-json', '{ not valid json')
  await createBotFixture(botsRoot, 'missing-fields', { id: 'x1', name: 'NoAgent' })

  return {
    root,
    bbskillsPath,
    botsRoot,
    bot1Dir,
    owasp1Sentinel,
    playbookSentinel,
    localSentinel,
    externalDir
  }
}

describe('BBSkills Manager core engine', () => {
  test('parses YAML frontmatter with CRLF, BOM, quotes, and block scalars', () => {
    const fm = parseFrontmatter(
      '\uFEFF---\r\nname: "owasp-test"\r\ndescription: >-\r\n  Line one\r\n  line two\r\nlicense: \'CC-BY-4.0\'\r\n---\r\n# Body'
    )
    assert.equal(fm.name, 'owasp-test')
    assert.equal(fm.description, 'Line one line two')
    assert.equal(fm.license, 'CC-BY-4.0')
  })

  test('scans BBSkills & bots accurately, skips group-*, malformed bot.json, _template, and non-SKILL.md folders', async () => {
    const fx = await createSyntheticFixture()
    try {
      const catalog = await scanCatalog(fx.bbskillsPath, fx.botsRoot)
      assert.equal(catalog.bbskillsMissing, false)
      assert.equal(catalog.botsRootMissing, false)

      // Only valid AlphaBot is returned
      assert.equal(catalog.bots.length, 1)
      assert.equal(catalog.bots[0].id, 'bot-alpha-id')
      assert.equal(catalog.bots[0].name, 'AlphaBot')

      // Warnings recorded for malformed & incomplete bot.json
      assert.ok(catalog.warnings.some((w) => w.includes('broken-json')))
      assert.ok(catalog.warnings.some((w) => w.includes('missing-fields')))

      // Bot skills classified accurately
      const localEntry = catalog.bots[0].skills.find((s) => s.name === 'local-secret')
      const extEntry = catalog.bots[0].skills.find((s) => s.name === 'ext-tool')
      assert.equal(localEntry?.kind, 'local-folder')
      assert.equal(extEntry?.kind, 'external-junction')

      // _template and non-SKILL.md folders excluded from selectable skills
      const skillIds = catalog.skills.map((s) => s.id)
      assert.ok(!skillIds.some((id) => id.includes('_template')))
      assert.ok(!skillIds.includes('devops-security/secure-agent-playbook'))
      assert.ok(!skillIds.includes('devops-security/skill-scanner'))
      assert.ok(!skillIds.includes('video/bbm-core'))

      // Resources tracked separately
      const resourceIds = catalog.resources.map((r) => r.id)
      assert.ok(resourceIds.includes('devops-security/secure-agent-playbook'))
      assert.ok(resourceIds.includes('devops-security/skill-scanner'))
      assert.ok(resourceIds.includes('video/bbm-core'))
      assert.ok(resourceIds.includes('video/shared-lut'))

      // Commercial flag & auto-detected dependencies populated
      const videoSkill = catalog.skills.find((s) => s.id === 'video/bbm-commercial-pro')
      assert.equal(videoSkill?.commercial, true)
      assert.deepEqual(videoSkill?.dependencyIds, ['video/shared-lut'])

      const owasp1 = catalog.skills.find((s) => s.id === 'devops-security/owasp-code-review-security')
      assert.deepEqual(owasp1?.dependencyIds, ['devops-security/secure-agent-playbook'])

      // Cross-category collision detected
      assert.deepEqual(catalog.collisions, ['shared-audit'])
    } finally {
      await fs.rm(fx.root, { recursive: true, force: true })
    }
  })

  test('junction create/remove lifecycle preserves source files 100% and auto-manages OWASP playbook dependency', async () => {
    const fx = await createSyntheticFixture()
    try {
      // 1. Mount first OWASP skill -> auto-adds secure-agent-playbook
      let catalog = await scanCatalog(fx.bbskillsPath, fx.botsRoot)
      let plan = await planSync(
        catalog.bots[0],
        ['devops-security/owasp-code-review-security'],
        catalog
      )
      assert.equal(plan.conflicts.length, 0)
      assert.deepEqual(plan.addSkills.map((s) => s.folderName), ['owasp-code-review-security'])
      assert.deepEqual(plan.addDeps.map((d) => d.folderName), ['secure-agent-playbook'])

      let result = await applySync(plan, fx.bbskillsPath)
      assert.deepEqual(result.added, [
        'devops-security/owasp-code-review-security',
        'devops-security/secure-agent-playbook'
      ])

      // Verify both junctions exist and are recognized as managed-junction
      catalog = await scanCatalog(fx.bbskillsPath, fx.botsRoot)
      const kinds = new Map(catalog.bots[0].skills.map((e) => [e.name, e.kind]))
      assert.equal(kinds.get('owasp-code-review-security'), 'managed-junction')
      assert.equal(kinds.get('secure-agent-playbook'), 'managed-junction')
      assert.equal(kinds.get('local-secret'), 'local-folder')
      assert.equal(kinds.get('ext-tool'), 'external-junction')

      // 2. Add second OWASP skill while removing first -> playbook MUST be preserved!
      plan = await planSync(
        catalog.bots[0],
        ['devops-security/owasp-api-security-review'],
        catalog
      )
      assert.deepEqual(plan.addSkills.map((s) => s.folderName), ['owasp-api-security-review'])
      assert.deepEqual(plan.removeSkills.map((s) => s.name), ['owasp-code-review-security'])
      assert.deepEqual(plan.addDeps, [])
      assert.deepEqual(plan.removeDeps, [])

      result = await applySync(plan, fx.bbskillsPath)
      assert.deepEqual(result.removed, ['owasp-code-review-security'])
      // CRITICAL: Source file inside removed junction target is 100% untouched!
      assert.equal(await fs.readFile(fx.owasp1Sentinel, 'utf8'), 'ORIGINAL SKILL CONTENT')

      // 3. Remove the last OWASP skill -> auto-removes secure-agent-playbook junction!
      catalog = await scanCatalog(fx.bbskillsPath, fx.botsRoot)
      plan = await planSync(catalog.bots[0], [], catalog)
      assert.deepEqual(plan.removeSkills.map((s) => s.name), ['owasp-api-security-review'])
      assert.deepEqual(plan.removeDeps.map((d) => d.name), ['secure-agent-playbook'])

      result = await applySync(plan, fx.bbskillsPath)
      assert.deepEqual(result.removed.sort(), ['owasp-api-security-review', 'secure-agent-playbook'])

      // CRITICAL: Source files in secure-agent-playbook AND local-secret remain 100% untouched!
      assert.equal(await fs.readFile(fx.playbookSentinel, 'utf8'), 'DO NOT DELETE PLAYBOOK CONTENT')
      assert.equal(await fs.readFile(fx.localSentinel, 'utf8'), 'LOCAL BOT DATA')
      const extStat = await fs.lstat(path.join(fx.bot1Dir, 'skills', 'ext-tool'))
      assert.equal(extStat.isSymbolicLink(), true)
    } finally {
      await fs.rm(fx.root, { recursive: true, force: true })
    }
  })

  test('blocks cross-category duplicate folder names and local-folder / external-junction collisions', async () => {
    const fx = await createSyntheticFixture()
    try {
      // Create colliding skill matching local-secret & ext-tool
      await createSkillFixture(
        fx.bbskillsPath,
        'research',
        'local-secret',
        '---\nname: local-secret\ndescription: Collides with local folder\n---\n'
      )
      await createSkillFixture(
        fx.bbskillsPath,
        'research',
        'ext-tool',
        '---\nname: ext-tool\ndescription: Collides with external junction\n---\n'
      )

      const catalog = await scanCatalog(fx.bbskillsPath, fx.botsRoot)
      const bot = catalog.bots[0]

      // 1. Cross-category duplicate folder collision blocks apply
      const dupPlan = await planSync(bot, ['design/shared-audit', 'marketing/shared-audit'], catalog)
      assert.equal(dupPlan.conflicts.length, 1)
      assert.equal(dupPlan.conflicts[0].folderName, 'shared-audit')
      await assert.rejects(
        () => applySync(dupPlan, fx.bbskillsPath),
        (err: unknown) => (err as { code?: string })?.code === 'conflict'
      )

      // 2. Local folder and external junction collision blocks apply
      const localPlan = await planSync(bot, ['research/local-secret', 'research/ext-tool'], catalog)
      assert.equal(localPlan.conflicts.length, 2)
      assert.ok(localPlan.conflicts.some((c) => c.folderName === 'local-secret'))
      assert.ok(localPlan.conflicts.some((c) => c.folderName === 'ext-tool'))
      await assert.rejects(
        () => applySync(localPlan, fx.bbskillsPath),
        (err: unknown) => (err as { code?: string })?.code === 'conflict'
      )

      // 3. Defense-in-depth: even a forged plan trying to delete local-folder or external-junction skips them!
      const forgedPlan = {
        ...localPlan,
        conflicts: [],
        addSkills: [],
        addDeps: [],
        removeDeps: [],
        repairBroken: [],
        removeSkills: bot.skills // contains local-folder and external-junction!
      }
      const forgedResult = await applySync(forgedPlan, fx.bbskillsPath)
      assert.deepEqual(forgedResult.removed, [])
      assert.deepEqual(forgedResult.skipped.sort(), ['ext-tool', 'local-secret'])
      assert.equal(await fs.readFile(fx.localSentinel, 'utf8'), 'LOCAL BOT DATA')
    } finally {
      await fs.rm(fx.root, { recursive: true, force: true })
    }
  })

  test('repairs broken managed junction pointing inside BBSkills while leaving external broken junction untouched', async () => {
    const fx = await createSyntheticFixture()
    try {
      // Create a managed junction then delete a temp target inside BBSkills to make it dangling
      const ghostSkillDir = path.join(fx.bbskillsPath, 'devops-security', 'ghost-temp')
      await fs.mkdir(ghostSkillDir, { recursive: true })
      const brokenManagedPath = path.join(fx.bot1Dir, 'skills', 'owasp-code-review-security')
      await fs.symlink(ghostSkillDir, brokenManagedPath, 'junction')
      await fs.rmdir(ghostSkillDir)

      const catalog = await scanCatalog(fx.bbskillsPath, fx.botsRoot)
      const brokenEntry = catalog.bots[0].skills.find((s) => s.name === 'owasp-code-review-security')
      assert.equal(brokenEntry?.kind, 'broken-junction')

      const plan = await planSync(
        catalog.bots[0],
        ['devops-security/owasp-code-review-security'],
        catalog
      )
      assert.equal(plan.conflicts.length, 0)
      assert.equal(plan.repairBroken.length, 1)
      assert.equal(plan.addSkills.length, 1)

      const res = await applySync(plan, fx.bbskillsPath)
      assert.deepEqual(res.repaired, ['owasp-code-review-security'])
      assert.ok(res.added.includes('devops-security/owasp-code-review-security'))

      const after = await scanCatalog(fx.bbskillsPath, fx.botsRoot)
      const fixed = after.bots[0].skills.find((s) => s.name === 'owasp-code-review-security')
      assert.equal(fixed?.kind, 'managed-junction')
    } finally {
      await fs.rm(fx.root, { recursive: true, force: true })
    }
  })

  test('real-data read-only smoke test on D:\\BoCao\\DevUp\\BBSkills and C:\\Users\\Admin\\.orca\\bots', async () => {
    const realBBSkills = 'D:\\BoCao\\DevUp\\BBSkills'
    const realBotsRoot = 'C:\\Users\\Admin\\.orca\\bots'

    const lib = await scanBBSkills(realBBSkills)
    assert.equal(lib.missing, false)

    const owaspSkills = lib.skills.filter(
      (s) => s.category === 'devops-security' && s.folderName.startsWith('owasp-')
    )
    assert.equal(owaspSkills.length, 18)

    for (const skill of owaspSkills) {
      assert.ok(
        skill.dependencyIds.includes('devops-security/secure-agent-playbook'),
        `Expected ${skill.id} to auto-detect devops-security/secure-agent-playbook`
      )
    }

    assert.ok(!lib.skills.some((s) => s.category === '_template'))
    assert.ok(!lib.skills.some((s) => s.category === 'video' && s.folderName.startsWith('bbm-')))
    assert.ok(lib.resources.some((r) => r.id === 'devops-security/secure-agent-playbook'))

    const botsRes = await scanBots(realBotsRoot, realBBSkills)
    assert.equal(botsRes.missing, false)
    assert.ok(botsRes.bots.length >= 1)
    assert.ok(!botsRes.bots.some((b) => path.basename(b.botDir).startsWith('group-')))
    assert.ok(botsRes.bots.some((b) => b.name === 'BBGuard'))
  })
})
