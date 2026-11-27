import { defineCheck } from 'orca/testing'
import type { BotInfo, Catalog, ResourceEntry, SkillEntry, SkillPreset, SyncPlan } from './core/types'

const PLAYBOOK_RESOURCE: ResourceEntry = {
  id: 'devops-security/secure-agent-playbook',
  category: 'devops-security',
  folderName: 'secure-agent-playbook',
  path: 'D:\\BoCao\\DevUp\\BBSkills\\devops-security\\secure-agent-playbook',
  selectable: false
}

const SAMPLE_SKILLS: SkillEntry[] = [
  {
    id: 'devops-security/owasp-code-review-security',
    category: 'devops-security',
    folderName: 'owasp-code-review-security',
    path: 'D:\\BoCao\\DevUp\\BBSkills\\devops-security\\owasp-code-review-security',
    name: 'owasp-code-review-security',
    description:
      'Security-focused code review mapped to OWASP Top 10 and ASVS for PRs and pre-merge checks.',
    license: 'CC-BY-4.0',
    commercial: false,
    selectable: true,
    dependencyIds: ['devops-security/secure-agent-playbook']
  },
  {
    id: 'devops-security/owasp-api-security-review',
    category: 'devops-security',
    folderName: 'owasp-api-security-review',
    path: 'D:\\BoCao\\DevUp\\BBSkills\\devops-security\\owasp-api-security-review',
    name: 'owasp-api-security-review',
    description:
      'Review REST and GraphQL APIs against OWASP API Security Top 10 (BOLA, auth, rate limits).',
    license: 'CC-BY-4.0',
    commercial: false,
    selectable: true,
    dependencyIds: ['devops-security/secure-agent-playbook']
  },
  {
    id: 'devops-security/owasp-agent-security-audit',
    category: 'devops-security',
    folderName: 'owasp-agent-security-audit',
    path: 'D:\\BoCao\\DevUp\\BBSkills\\devops-security\\owasp-agent-security-audit',
    name: 'owasp-agent-security-audit',
    description:
      'Audit AI agent architectures, tool boundaries, and prompt injection resilience.',
    license: 'CC-BY-4.0',
    commercial: false,
    selectable: true,
    dependencyIds: ['devops-security/secure-agent-playbook']
  },
  {
    id: 'devops-security/owasp-secrets-scan',
    category: 'devops-security',
    folderName: 'owasp-secrets-scan',
    path: 'D:\\BoCao\\DevUp\\BBSkills\\devops-security\\owasp-secrets-scan',
    name: 'owasp-secrets-scan',
    description:
      'Detect hardcoded credentials, tokens, private keys, and secret leaks across repositories.',
    license: 'CC-BY-4.0',
    commercial: false,
    selectable: true,
    dependencyIds: ['devops-security/secure-agent-playbook']
  },
  {
    id: 'video/bbm-promo-kit',
    category: 'video',
    folderName: 'bbm-promo-kit',
    path: 'D:\\BoCao\\DevUp\\BBSkills\\video\\bbm-promo-kit',
    name: 'bbm-promo-kit',
    description: 'Commercial motion video storyboard and render workflow for product launches.',
    commercial: true,
    selectable: true,
    dependencyIds: []
  }
]

const SAMPLE_BOTS: BotInfo[] = [
  {
    id: 'bot-bbguard',
    name: 'BBGuard',
    agent: 'omp',
    botDir: 'C:\\Users\\Admin\\.orca\\bots\\bbguard',
    skillsDir: 'C:\\Users\\Admin\\.orca\\bots\\bbguard\\skills',
    skills: [
      {
        name: 'security-checklist',
        path: 'C:\\Users\\Admin\\.orca\\bots\\bbguard\\skills\\security-checklist',
        kind: 'local-folder'
      },
      {
        name: 'owasp-secrets-scan',
        path: 'C:\\Users\\Admin\\.orca\\bots\\bbguard\\skills\\owasp-secrets-scan',
        kind: 'managed-junction',
        target: SAMPLE_SKILLS[3].path,
        skillId: SAMPLE_SKILLS[3].id
      }
    ]
  },
  {
    id: 'bot-frontdev',
    name: 'FrontDev',
    agent: 'antigravity',
    botDir: 'C:\\Users\\Admin\\.orca\\bots\\frontdev',
    skillsDir: 'C:\\Users\\Admin\\.orca\\bots\\frontdev\\skills',
    skills: []
  },
  {
    id: 'bot-vidpro',
    name: 'VidPro',
    agent: 'grok',
    botDir: 'C:\\Users\\Admin\\.orca\\bots\\vidpro',
    skillsDir: 'C:\\Users\\Admin\\.orca\\bots\\vidpro\\skills',
    skills: []
  }
]

const BASE_CATALOG: Catalog = {
  bots: SAMPLE_BOTS,
  skills: SAMPLE_SKILLS,
  resources: [PLAYBOOK_RESOURCE],
  categories: ['devops-security', 'video', 'design', 'marketing', 'research'],
  collisions: [],
  warnings: [],
  bbskillsPath: 'D:\\BoCao\\DevUp\\BBSkills',
  botsRoot: 'C:\\Users\\Admin\\.orca\\bots',
  bbskillsMissing: false,
  botsRootMissing: false,
  showIncompleteFolders: false
}

const SAMPLE_PRESETS: SkillPreset[] = [
  {
    id: 'builtin:owasp-code-audit',
    name: 'OWASP Code Audit',
    description: 'Kiểm tra bảo mật mã nguồn, API và secrets.',
    skillIds: [
      'devops-security/owasp-code-review-security',
      'devops-security/owasp-api-security-review',
      'devops-security/owasp-secrets-scan'
    ],
    builtIn: true
  },
  {
    id: 'builtin:owasp-ai-audit',
    name: 'OWASP AI Audit',
    description: 'Đánh giá rủi ro AI Agent & Prompt Injection.',
    skillIds: ['devops-security/owasp-agent-security-audit'],
    builtIn: true
  }
]

const DIFF_PLAN: SyncPlan = {
  bot: SAMPLE_BOTS[0],
  desiredSkillIds: [
    'devops-security/owasp-code-review-security',
    'devops-security/owasp-api-security-review'
  ],
  desiredFolders: [
    'owasp-code-review-security',
    'owasp-api-security-review',
    'secure-agent-playbook'
  ],
  addSkills: [SAMPLE_SKILLS[0], SAMPLE_SKILLS[1]],
  removeSkills: [SAMPLE_BOTS[0].skills[1]],
  addDeps: [PLAYBOOK_RESOURCE],
  removeDeps: [],
  repairBroken: [],
  conflicts: []
}

const CONFLICT_BOT: BotInfo = {
  ...SAMPLE_BOTS[0],
  skills: [
    ...SAMPLE_BOTS[0].skills,
    {
      name: 'owasp-code-review-security',
      path: 'C:\\Users\\Admin\\.orca\\bots\\bbguard\\skills\\owasp-code-review-security',
      kind: 'local-folder'
    }
  ]
}

const CONFLICT_CATALOG: Catalog = {
  ...BASE_CATALOG,
  bots: [CONFLICT_BOT, SAMPLE_BOTS[1], SAMPLE_BOTS[2]]
}

const CONFLICT_PLAN: SyncPlan = {
  bot: CONFLICT_BOT,
  desiredSkillIds: ['devops-security/owasp-code-review-security'],
  desiredFolders: ['owasp-code-review-security', 'secure-agent-playbook'],
  addSkills: [SAMPLE_SKILLS[0]],
  removeSkills: [],
  addDeps: [PLAYBOOK_RESOURCE],
  removeDeps: [],
  repairBroken: [],
  conflicts: [
    {
      skillId: 'devops-security/owasp-code-review-security',
      folderName: 'owasp-code-review-security',
      reason: 'Đã tồn tại thư mục cục bộ "owasp-code-review-security" trên bot (được bảo vệ chỉ đọc)'
    }
  ]
}

const MISSING_CATALOG: Catalog = {
  bots: [],
  skills: [],
  resources: [],
  categories: [],
  collisions: [],
  warnings: ['Không tìm thấy thư mục thư viện BBSkills: D:\\KhongTonTai\\BBSkills'],
  bbskillsPath: 'D:\\KhongTonTai\\BBSkills',
  botsRoot: 'C:\\Users\\Admin\\.orca\\bots',
  bbskillsMissing: true,
  botsRootMissing: false,
  showIncompleteFolders: false
}

const MANY_CATEGORIES = [
  'devops-security',
  'design',
  'video',
  'marketing',
  'research',
  'cloud-infra',
  'mobile-flutter',
  'data-analytics'
] as const

const MANY_CATEGORY_SKILLS: SkillEntry[] = [
  ...SAMPLE_SKILLS,
  {
    id: 'design/ui-ux-system-audit',
    category: 'design',
    folderName: 'ui-ux-system-audit',
    path: 'D:\\BoCao\\DevUp\\BBSkills\\design\\ui-ux-system-audit',
    name: 'ui-ux-system-audit',
    description: 'Audit design tokens, WCAG contrast ratios, and component spacing consistency.',
    commercial: false,
    selectable: true,
    dependencyIds: []
  },
  {
    id: 'marketing/seo-landing-copy',
    category: 'marketing',
    folderName: 'seo-landing-copy',
    path: 'D:\\BoCao\\DevUp\\BBSkills\\marketing\\seo-landing-copy',
    name: 'seo-landing-copy',
    description: 'Craft high-converting landing page copy and structured SEO metadata.',
    commercial: false,
    selectable: true,
    dependencyIds: []
  },
  {
    id: 'research/deep-paper-synthesis',
    category: 'research',
    folderName: 'deep-paper-synthesis',
    path: 'D:\\BoCao\\DevUp\\BBSkills\\research\\deep-paper-synthesis',
    name: 'deep-paper-synthesis',
    description: 'Synthesize academic papers and benchmark matrices with source citations.',
    commercial: false,
    selectable: true,
    dependencyIds: []
  },
  {
    id: 'cloud-infra/terraform-drift-check',
    category: 'cloud-infra',
    folderName: 'terraform-drift-check',
    path: 'D:\\BoCao\\DevUp\\BBSkills\\cloud-infra\\terraform-drift-check',
    name: 'terraform-drift-check',
    description: 'Inspect Terraform state plans for unintended IAM or VPC drift.',
    commercial: false,
    selectable: true,
    dependencyIds: []
  },
  {
    id: 'mobile-flutter/flutter-a11y-check',
    category: 'mobile-flutter',
    folderName: 'flutter-a11y-check',
    path: 'D:\\BoCao\\DevUp\\BBSkills\\mobile-flutter\\flutter-a11y-check',
    name: 'flutter-a11y-check',
    description: 'Verify Semantics widgets, screen reader order, and tap target dimensions in Flutter.',
    commercial: false,
    selectable: true,
    dependencyIds: []
  },
  {
    id: 'data-analytics/bigquery-cost-guard',
    category: 'data-analytics',
    folderName: 'bigquery-cost-guard',
    path: 'D:\\BoCao\\DevUp\\BBSkills\\data-analytics\\bigquery-cost-guard',
    name: 'bigquery-cost-guard',
    description: 'Review BigQuery SQL partitioning, clustering, and slot usage before production runs.',
    commercial: false,
    selectable: true,
    dependencyIds: []
  }
]

const MANY_CATEGORIES_CATALOG: Catalog = {
  ...BASE_CATALOG,
  skills: MANY_CATEGORY_SKILLS,
  categories: [...MANY_CATEGORIES]
}

export default defineCheck({
  default: {
    requests: {
      'catalog.load': BASE_CATALOG,
      'presets.list': SAMPLE_PRESETS
    },
    persisted: {
      plugin: {
        selectedBotId: 'bot-bbguard'
      }
    }
  },
  diffPreview: {
    requests: {
      'catalog.load': BASE_CATALOG,
      'presets.list': SAMPLE_PRESETS,
      'sync.plan': DIFF_PLAN
    },
    persisted: {
      plugin: {
        selectedBotId: 'bot-bbguard',
        draftSelection: {
          botId: 'bot-bbguard',
          skillIds: [
            'devops-security/owasp-code-review-security',
            'devops-security/owasp-api-security-review'
          ]
        }
      }
    }
  },
  conflict: {
    requests: {
      'catalog.load': CONFLICT_CATALOG,
      'presets.list': SAMPLE_PRESETS,
      'sync.plan': CONFLICT_PLAN
    },
    persisted: {
      plugin: {
        selectedBotId: 'bot-bbguard',
        draftSelection: {
          botId: 'bot-bbguard',
          skillIds: ['devops-security/owasp-code-review-security']
        }
      }
    }
  },
  manyCategories: {
    requests: {
      'catalog.load': MANY_CATEGORIES_CATALOG,
      'presets.list': SAMPLE_PRESETS
    },
    persisted: {
      plugin: {
        selectedBotId: 'bot-bbguard'
      }
    }
  },
  emptyError: {
    requests: {
      'catalog.load': MISSING_CATALOG,
      'presets.list': []
    }
  }
})
