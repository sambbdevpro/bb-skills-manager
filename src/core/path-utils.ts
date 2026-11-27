import { promises as fs } from 'node:fs'
import path from 'node:path'

const IS_WIN = process.platform === 'win32'

/** Strips Windows extended-length path prefixes (`\\?\`, `\??\`, `\\?\UNC\`). */
export function stripWinExtendedPrefix(p: string): string {
  if (!IS_WIN) return p
  if (p.startsWith('\\\\?\\UNC\\')) return `\\\\${p.slice(8)}`
  if (p.startsWith('\\\\?\\') || p.startsWith('\\??\\')) return p.slice(4)
  return p
}

export function normalizePath(p: string): string {
  const cleaned = stripWinExtendedPrefix(p)
  const resolved = path.resolve(cleaned)
  return IS_WIN ? resolved.toLowerCase() : resolved
}

/** True only when `target` is strictly inside `root` (never equal to `root` itself). */
export function isStrictlyInside(target: string, root: string): boolean {
  if (!target || !root) return false
  const t = normalizePath(target)
  const r = normalizePath(root)
  const prefix = r.endsWith(path.sep) ? r : r + path.sep
  return t.length > prefix.length && t.startsWith(prefix)
}

/** Collects resolved + realpath forms of a root directory so symlinked temp dirs still match. */
export async function resolveCandidateRoots(root: string): Promise<string[]> {
  if (!root || !root.trim()) return []
  const roots = new Set<string>()
  const resolved = path.resolve(stripWinExtendedPrefix(root))
  roots.add(resolved)
  try {
    const real = stripWinExtendedPrefix(await fs.realpath(resolved))
    roots.add(path.resolve(real))
  } catch {
    // Root may not exist yet; keep resolved form.
  }
  return [...roots]
}

export function isInsideAnyRoot(target: string, roots: readonly string[]): boolean {
  return roots.some((root) => isStrictlyInside(target, root))
}

export function relativePosixFromRoots(target: string, roots: readonly string[]): string | undefined {
  const cleanedTarget = path.resolve(stripWinExtendedPrefix(target))
  for (const root of roots) {
    if (isStrictlyInside(cleanedTarget, root)) {
      const rel = path.relative(path.resolve(stripWinExtendedPrefix(root)), cleanedTarget)
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
        return rel.split(path.sep).join('/')
      }
    }
  }
  return undefined
}

export type ResolvedLink = {
  realTarget?: string
  rawTarget?: string
  broken: boolean
}

/** Inspects a symlink/junction target safely without modifying anything. */
export async function resolveLinkTarget(linkPath: string): Promise<ResolvedLink> {
  let rawTarget: string | undefined
  try {
    const raw = await fs.readlink(linkPath)
    const stripped = stripWinExtendedPrefix(raw)
    rawTarget = path.isAbsolute(stripped)
      ? path.resolve(stripped)
      : path.resolve(path.dirname(linkPath), stripped)
  } catch {
    rawTarget = undefined
  }

  try {
    const real = stripWinExtendedPrefix(await fs.realpath(linkPath))
    await fs.stat(real)
    return {
      realTarget: path.resolve(real),
      rawTarget,
      broken: false
    }
  } catch {
    return {
      rawTarget,
      broken: true
    }
  }
}
