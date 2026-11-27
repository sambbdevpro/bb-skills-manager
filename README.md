# BBSkills Manager (Orca Plugin)

Sidebar plugin (`worker-panel`, `ui: "components"`) for managing and mounting skills from a local **BBSkills** library into **Orca bots** safely via Windows NTFS Directory Junctions.

## Capabilities (Least Privilege)
- `settings:own` — read/write plugin settings (`bbskillsPath`, `botsRoot`, `showIncompleteFolders`)
- `storage:own` — persist user-created skill presets
- `notifications:show` — show desktop notification after syncing skills

No hooks, no terminal/agent/workspace-write capabilities, and zero external npm runtime dependencies.

## Safety Guarantees
- **Read-only BBSkills source**: never modifies `D:\BoCao\DevUp\BBSkills`; removes junctions safely via `fs.promises.rmdir` (never recursive `rm`) so source files stay 100% untouched.
- **Local folder protection**: `local-folder` and `external-junction` entries inside `<bot>/skills/` are strictly read-only and never deleted or overwritten.
- **Auto-dependency resolution**: automatically detects sibling resource links (e.g., `../secure-agent-playbook/` in OWASP skills) and optional `skill-dependencies.json`, adding required resources on mount and cleaning unused managed resource junctions when no longer needed.
- **Conflict detection**: blocks sync on cross-category folder name collisions or collisions with existing local folders / external junctions.

## Verification Commands
```sh
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
orca plugin dev load . --json
```

## Package and Install

Version `0.1.0` runs directly from its TypeScript sources; no npm install or build step is required.

Create the release archive on Windows with PowerShell:

```powershell
New-Item -ItemType Directory -Force dist | Out-Null
Compress-Archive -Path orca-plugin.json, README.md, src, tsconfig.json -DestinationPath dist/bb-skills-manager-v0.1.0.zip
```

Extract the ZIP into a dedicated folder, then install that folder:

```sh
orca plugin install ./bb-skills-manager --json
```

Review the requested trusted-worker access before running the approval command returned by Orca. Set **BBSkills Library Path** to your local library; **Orca Bots Directory** defaults to `~/.orca/bots`.
