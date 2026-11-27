export type BotSkillKind =
  | 'managed-junction'
  | 'broken-junction'
  | 'external-junction'
  | 'local-folder'

export type BotSkillEntry = {
  name: string
  path: string
  kind: BotSkillKind
  target?: string
  skillId?: string
}

export type BotInfo = {
  id: string
  name: string
  agent: string
  botDir: string
  skillsDir: string
  skills: BotSkillEntry[]
}

export type SkillEntry = {
  id: string
  category: string
  folderName: string
  path: string
  name: string
  description: string
  license?: string
  commercial: boolean
  selectable: true
  dependencyIds: string[]
}

export type ResourceEntry = {
  id: string
  category: string
  folderName: string
  path: string
  selectable: false
}

export type SkillConflict = {
  skillId?: string
  folderName: string
  reason: string
}

export type SyncPlan = {
  bot: BotInfo
  desiredSkillIds: string[]
  desiredFolders: string[]
  addSkills: SkillEntry[]
  removeSkills: BotSkillEntry[]
  addDeps: ResourceEntry[]
  removeDeps: BotSkillEntry[]
  repairBroken: BotSkillEntry[]
  conflicts: SkillConflict[]
}

export type SyncResult = {
  added: string[]
  removed: string[]
  repaired: string[]
  skipped: string[]
}

export type SkillPreset = {
  id: string
  name: string
  description?: string
  skillIds: string[]
  builtIn?: boolean
}

export type WorkspaceSnapshot = {
  bots: BotInfo[]
  skills: SkillEntry[]
  resources: ResourceEntry[]
  categories: string[]
  collisions: string[]
  warnings: string[]
  bbskillsPath: string
  botsRoot: string
  bbskillsMissing: boolean
  botsRootMissing: boolean
  showIncompleteFolders: boolean
}

export type Catalog = WorkspaceSnapshot
