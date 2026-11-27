import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assert, describe, mockHost, mountWorker, test } from 'orca/testing'
import * as workerMain from './worker'

function assertStrictJsonValue(value: unknown, pathLabel = '$'): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return
  if (typeof value === 'number') {
    assert.ok(Number.isFinite(value), `Non-finite number at ${pathLabel}: ${String(value)}`)
    return
  }
  if (value === undefined) {
    assert.fail(`Undefined value at ${pathLabel}`)
  }
  if (typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint') {
    assert.fail(`Non-JSON type "${typeof value}" at ${pathLabel}`)
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertStrictJsonValue(item, `${pathLabel}[${index}]`))
    return
  }
  if (typeof value === 'object') {
    const proto = Object.getPrototypeOf(value)
    assert.ok(
      proto === Object.prototype || proto === null,
      `Non-plain object prototype at ${pathLabel}`
    )
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      assert.notEqual(v, undefined, `Object key "${k}" has undefined value at ${pathLabel}.${k}`)
      assertStrictJsonValue(v, `${pathLabel}.${k}`)
    }
    return
  }
  assert.fail(`Unsupported value at ${pathLabel}`)
}

async function createWorkerFixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'bbskills-mgr-worker-'))
  const bbskillsPath = path.join(root, 'BBSkills')
  const botsRoot = path.join(root, 'bots')
  const externalSkillDir = path.join(root, 'external-lib', 'ext-skill')

  await fs.mkdir(path.join(bbskillsPath, '.agents'), { recursive: true })
  await fs.writeFile(
    path.join(bbskillsPath, '.agents', 'skills.json'),
    JSON.stringify({ entries: [{ path: 'devops-security' }, { path: 'design' }] }),
    'utf8'
  )

  const playbookDir = path.join(bbskillsPath, 'devops-security', 'secure-agent-playbook')
  await fs.mkdir(playbookDir, { recursive: true })
  await fs.writeFile(path.join(playbookDir, 'README.md'), 'Playbook content', 'utf8')

  // Skill intentionally without `license` frontmatter field to test strict JsonValue serialization
  const owaspDir = path.join(bbskillsPath, 'devops-security', 'owasp-code-review-security')
  await fs.mkdir(owaspDir, { recursive: true })
  await fs.writeFile(
    path.join(owaspDir, 'SKILL.md'),
    '---\nname: owasp-code-review-security\ndescription: Code review\n---\nSee [pb](../secure-agent-playbook/).\n',
    'utf8'
  )

  await fs.mkdir(externalSkillDir, { recursive: true })
  await fs.writeFile(path.join(externalSkillDir, 'SKILL.md'), '---\nname: ext-skill\n---\n', 'utf8')

  const botDir = path.join(botsRoot, 'bbguard')
  await fs.mkdir(path.join(botDir, 'skills', 'local-only'), { recursive: true })
  await fs.symlink(externalSkillDir, path.join(botDir, 'skills', 'ext-skill'), 'junction')
  await fs.writeFile(
    path.join(botDir, 'bot.json'),
    JSON.stringify({ id: 'bot-1', name: 'BBGuard', agent: 'omp' }),
    'utf8'
  )

  return { root, bbskillsPath, botsRoot, botDir }
}

describe('BBSkills Manager worker RPC', () => {
  test('loads catalog, plans & applies sync, notifies host, and manages presets in storage:own', async () => {
    const fx = await createWorkerFixture()
    const host = mockHost({
      settings: {
        bbskillsPath: fx.bbskillsPath,
        botsRoot: fx.botsRoot,
        showIncompleteFolders: false
      },
      results: {
        'notifications.show': { delivered: true }
      }
    })
    const worker = await mountWorker(workerMain, { host })

    try {
      // 1. catalog.load
      const catalog = await worker.request('catalog.load')
      assertStrictJsonValue(catalog, 'catalog.load')
      assert.equal(catalog.bots.length, 1)
      assert.equal(catalog.skills.length, 1)
      assert.equal(catalog.skills[0].id, 'devops-security/owasp-code-review-security')
      assert.deepEqual(catalog.skills[0].dependencyIds, ['devops-security/secure-agent-playbook'])

      // 2. sync.plan
      const plan = await worker.request('sync.plan', {
        botId: 'bot-1',
        desiredSkillIds: ['devops-security/owasp-code-review-security']
      })
      assertStrictJsonValue(plan, 'sync.plan')
      assert.equal(plan.addSkills.length, 1)
      assert.equal(plan.addDeps.length, 1)
      assert.equal(plan.conflicts.length, 0)

      // 3. sync.apply
      const applyRes = await worker.request('sync.apply', { plan })
      assertStrictJsonValue(applyRes, 'sync.apply')
      assert.deepEqual(applyRes.added, [
        'devops-security/owasp-code-review-security',
        'devops-security/secure-agent-playbook'
      ])
      assert.ok(host.callsOf('notifications.show').length >= 1)
      assert.ok(worker.posts.some((p) => p.event === 'catalog.stale'))
      for (const post of worker.posts) {
        assertStrictJsonValue(post.payload, `post.${post.event}`)
      }

      // Verify junctions actually created on disk in isolated temp dir
      const skillStat = await fs.lstat(path.join(fx.botDir, 'skills', 'owasp-code-review-security'))
      const depStat = await fs.lstat(path.join(fx.botDir, 'skills', 'secure-agent-playbook'))
      assert.equal(skillStat.isSymbolicLink(), true)
      assert.equal(depStat.isSymbolicLink(), true)

      // 4. presets CRUD
      const initialPresets = await worker.request('presets.list')
      assertStrictJsonValue(initialPresets, 'presets.list')
      assert.ok(initialPresets.some((p) => p.id === 'builtin:owasp-code-audit' && p.builtIn))

      const afterSave = await worker.request('presets.save', {
        preset: {
          id: 'user:my-audit',
          name: 'My Audit',
          skillIds: ['devops-security/owasp-code-review-security']
        }
      })
      assertStrictJsonValue(afterSave, 'presets.save')
      assert.ok(afterSave.some((p) => p.id === 'user:my-audit' && p.name === 'My Audit'))
      assert.ok(Array.isArray(host.data().storage.userPresets))

      // Cannot delete built-in preset
      await assert.rejects(
        () => worker.request('presets.delete', { id: 'builtin:owasp-code-audit' }),
        (err: unknown) => (err as { code?: string })?.code === 'invalid_params'
      )

      const afterDelete = await worker.request('presets.delete', { id: 'user:my-audit' })
      assertStrictJsonValue(afterDelete, 'presets.delete')
      assert.ok(!afterDelete.some((p) => p.id === 'user:my-audit'))

      assert.deepEqual(worker.refusals, [])
    } finally {
      await worker.deactivate()
      await fs.rm(fx.root, { recursive: true, force: true })
    }
  })

  test('ignores forged skillsDir outside botsRoot, rejects unknown botId, and catches TOCTOU local-folder conflicts', async () => {
    const fx = await createWorkerFixture()
    const forgedOutsideDir = path.join(fx.root, 'outside-forged-skills')
    const host = mockHost({
      settings: {
        bbskillsPath: fx.bbskillsPath,
        botsRoot: fx.botsRoot,
        showIncompleteFolders: false
      },
      results: {
        'notifications.show': { delivered: true }
      }
    })
    const worker = await mountWorker(workerMain, { host })

    try {
      const plan = await worker.request('sync.plan', {
        botId: 'bot-1',
        desiredSkillIds: ['devops-security/owasp-code-review-security']
      })

      // 1. Forged plan with unknown botId pointing outside botsRoot MUST be rejected
      await assert.rejects(
        () =>
          worker.request('sync.apply', {
            plan: {
              ...plan,
              bot: {
                ...plan.bot,
                id: 'forged-unknown-bot',
                skillsDir: forgedOutsideDir
              }
            }
          }),
        (err: unknown) => (err as { code?: string })?.code === 'invalid_params'
      )

      let forgedExists = true
      try {
        await fs.lstat(forgedOutsideDir)
      } catch {
        forgedExists = false
      }
      assert.equal(forgedExists, false)

      // 2. Forged plan with valid botId but spoofed skillsDir outside botsRoot MUST ignore spoofed path
      const applyRes = await worker.request('sync.apply', {
        plan: {
          ...plan,
          bot: {
            ...plan.bot,
            skillsDir: forgedOutsideDir
          }
        }
      })
      assert.deepEqual(applyRes.added, [
        'devops-security/owasp-code-review-security',
        'devops-security/secure-agent-playbook'
      ])

      // Spoofed directory MUST NOT exist; authoritative bot skillsDir MUST have the junctions
      let forgedCreated = true
      try {
        await fs.lstat(forgedOutsideDir)
      } catch {
        forgedCreated = false
      }
      assert.equal(forgedCreated, false)
      assert.equal(
        (await fs.lstat(path.join(fx.botDir, 'skills', 'owasp-code-review-security'))).isSymbolicLink(),
        true
      )

      // 3. TOCTOU defense: unmount first, plan cleanly, then create a local folder before apply
      const emptyPlan = await worker.request('sync.plan', {
        botId: 'bot-1',
        desiredSkillIds: []
      })
      await worker.request('sync.apply', { plan: emptyPlan })

      const stalePlan = await worker.request('sync.plan', {
        botId: 'bot-1',
        desiredSkillIds: ['devops-security/owasp-code-review-security']
      })
      assert.equal(stalePlan.conflicts.length, 0)

      // Simulate a local folder appearing on disk between sync.plan and sync.apply
      const lateLocalDir = path.join(fx.botDir, 'skills', 'owasp-code-review-security')
      await fs.mkdir(lateLocalDir, { recursive: true })
      await fs.writeFile(path.join(lateLocalDir, 'KEEP.txt'), 'LATE LOCAL', 'utf8')

      await assert.rejects(
        () => worker.request('sync.apply', { plan: stalePlan }),
        (err: unknown) => (err as { code?: string })?.code === 'conflict'
      )
      assert.equal(await fs.readFile(path.join(lateLocalDir, 'KEEP.txt'), 'utf8'), 'LATE LOCAL')
      assert.deepEqual(worker.refusals, [])
    } finally {
      await worker.deactivate()
      await fs.rm(fx.root, { recursive: true, force: true })
    }
  })
})
