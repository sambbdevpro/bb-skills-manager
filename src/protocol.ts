export {}

import type { Catalog, SkillPreset, SyncPlan, SyncResult } from './core/types'

declare module 'orca' {
  interface PluginRequests {
    'catalog.load': { output: Catalog }
    'sync.plan': { input: { botId: string; desiredSkillIds: string[] }; output: SyncPlan }
    'sync.apply': { input: { plan: SyncPlan }; output: SyncResult }
    'presets.list': { output: SkillPreset[] }
    'presets.save': { input: { preset: SkillPreset }; output: SkillPreset[] }
    'presets.delete': { input: { id: string }; output: SkillPreset[] }
  }
  interface PluginPanelEvents {
    'catalog.stale': { reason: string }
  }
}
