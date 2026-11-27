export type SkillFrontmatter = {
  name?: string
  description?: string
  license?: string
}

function unquoteScalar(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed
      .slice(1, -1)
      .replace(/\\n/g, '\n')
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\')
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'")
  }
  return trimmed
}

export function parseFrontmatter(text: string): SkillFrontmatter {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const startMatch = /^---[ \t]*\n/.exec(normalized)
  if (!startMatch) return {}

  const rest = normalized.slice(startMatch[0].length)
  const endMatch = /\n---[ \t]*(?:\n|$)/.exec(rest)
  if (!endMatch) return {}

  const lines = rest.slice(0, endMatch.index).split('\n')
  const result: SkillFrontmatter = {}

  for (let i = 0; i < lines.length; i++) {
    const match = /^(name|description|license):[ \t]*(.*)$/.exec(lines[i])
    if (!match) continue

    const key = match[1] as keyof SkillFrontmatter
    const raw = match[2].trim()

    if (/^[|>][+-]?$/.test(raw)) {
      const folded = raw.startsWith('>')
      const parts: string[] = []
      while (i + 1 < lines.length && (/^[ \t]+/.test(lines[i + 1]) || lines[i + 1].trim() === '')) {
        i++
        parts.push(lines[i].trim())
      }
      const joined = folded
        ? parts
            .join('\n')
            .replace(/\n{2,}/g, '\n\n')
            .replace(/(?<!\n)\n(?!\n)/g, ' ')
        : parts.join('\n')
      result[key] = joined.trim()
    } else if (raw === '') {
      const parts: string[] = []
      while (i + 1 < lines.length && /^[ \t]+\S/.test(lines[i + 1])) {
        i++
        parts.push(lines[i].trim())
      }
      if (parts.length > 0) {
        result[key] = unquoteScalar(parts.join(' '))
      }
    } else {
      const parts = [raw]
      if (!raw.startsWith('"') && !raw.startsWith("'")) {
        while (i + 1 < lines.length && /^[ \t]+\S/.test(lines[i + 1])) {
          i++
          parts.push(lines[i].trim())
        }
      }
      result[key] = unquoteScalar(parts.join(' '))
    }
  }

  return result
}
