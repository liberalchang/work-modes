#!/usr/bin/env node
/**
 * Cross-platform zero-dependency sync script for the bundled 5-command `/work*` skill suite:
 *   work, work-op, work-take, work-multi, work-return
 *
 * Usage:
 *   node scripts/install-skill.mjs --target agents
 *   node scripts/install-skill.mjs --target claude
 *   node scripts/install-skill.mjs --target bot:<botFolderName>
 *   node scripts/install-skill.mjs --target all-global
 *   node scripts/install-skill.mjs --all-bots
 *   node scripts/install-skill.mjs --dest <skillsRootDir>
 *   Add --check | --uninstall | --dry-run | --json
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const DEFAULT_SOURCE_DIR = path.resolve(__dirname, '..', 'skills')

export const BUNDLED_SKILL_NAMES = Object.freeze([
  'work',
  'work-op',
  'work-take',
  'work-multi',
  'work-return'
])

/**
 * Recursively collect relative POSIX-style file paths inside a directory, sorted lexicographically.
 * @param {string} rootDir
 * @param {string} [prefix]
 * @returns {string[]}
 */
export function listFilesSorted(rootDir, prefix = '') {
  if (!fs.existsSync(rootDir)) return []
  const stat = fs.statSync(rootDir)
  if (!stat.isDirectory()) return []
  const entries = fs.readdirSync(rootDir, { withFileTypes: true })
  const results = []
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    const full = path.join(rootDir, entry.name)
    if (entry.isDirectory()) {
      results.push(...listFilesSorted(full, rel))
    } else if (entry.isFile()) {
      results.push(rel)
    }
  }
  results.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  return results
}

/**
 * Compute deterministic SHA-256 hash over sorted relative paths and file contents of a single directory.
 * Returns null if directory does not exist or has no files.
 * @param {string} dir
 * @returns {{ hash: string | null, files: string[] }}
 */
export function hashDirectory(dir) {
  const files = listFilesSorted(dir)
  if (files.length === 0) {
    return { hash: null, files: [] }
  }
  const hash = crypto.createHash('sha256')
  for (const rel of files) {
    hash.update(rel, 'utf8')
    hash.update('\0', 'utf8')
    const data = fs.readFileSync(path.join(dir, ...rel.split('/')))
    hash.update(data)
    hash.update('\0', 'utf8')
  }
  return { hash: hash.digest('hex'), files }
}

/**
 * Compute combined deterministic SHA-256 across ONLY the 5 managed bundled skill subdirectories
 * (`work`, `work-op`, `work-take`, `work-multi`, `work-return`) under `skillsRoot`.
 * Unmanaged sibling directories are strictly ignored.
 * @param {string} skillsRoot
 * @returns {{ hash: string | null, files: string[], presentSkills: string[], missingSkills: string[] }}
 */
export function hashBundle(skillsRoot) {
  const sortedNames = [...BUNDLED_SKILL_NAMES].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const files = []
  const presentSet = new Set()

  for (const skillName of sortedNames) {
    const skillDir = path.join(skillsRoot, skillName)
    const subFiles = listFilesSorted(skillDir)
    if (subFiles.length > 0) {
      presentSet.add(skillName)
      for (const rel of subFiles) {
        files.push(`${skillName}/${rel}`)
      }
    }
  }

  files.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))

  const presentSkills = BUNDLED_SKILL_NAMES.filter((name) => presentSet.has(name))
  const missingSkills = BUNDLED_SKILL_NAMES.filter((name) => !presentSet.has(name))

  if (files.length === 0) {
    return { hash: null, files: [], presentSkills, missingSkills }
  }

  const hash = crypto.createHash('sha256')
  for (const rel of files) {
    hash.update(rel, 'utf8')
    hash.update('\0', 'utf8')
    const data = fs.readFileSync(path.join(skillsRoot, ...rel.split('/')))
    hash.update(data)
    hash.update('\0', 'utf8')
  }

  return {
    hash: hash.digest('hex'),
    files,
    presentSkills,
    missingSkills
  }
}

/**
 * Discover Bot folder names under `<homeDir>/.orca/bots`.
 * @param {string} homeDir
 * @returns {string[]}
 */
export function discoverBotFoldersOnDisk(homeDir) {
  const botsRoot = path.join(homeDir, '.orca', 'bots')
  if (!fs.existsSync(botsRoot)) return []
  try {
    return fs
      .readdirSync(botsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
      .sort()
  } catch {
    return []
  }
}

/**
 * Resolve target descriptors into `{ id, label, dest }` skills-root entries.
 * @param {string[]} targets
 * @param {string[]} customDests
 * @param {string} [homeDir]
 * @param {{ allBots?: boolean }} [options]
 */
export function resolveTargets(targets, customDests, homeDir = os.homedir(), options = {}) {
  const resolved = []
  const seen = new Set()
  let expandBots = Boolean(options.allBots)

  const add = (id, label, dest) => {
    const normalized = path.resolve(dest)
    if (seen.has(normalized)) return
    seen.add(normalized)
    resolved.push({ id, label, dest: normalized })
  }

  for (const raw of targets) {
    const target = raw.trim()
    if (!target) continue
    if (target === 'agents') {
      add('agents', '~/.agents/skills (work* 5 技能)', path.join(homeDir, '.agents', 'skills'))
    } else if (target === 'claude') {
      add('claude', '~/.claude/skills (work* 5 技能)', path.join(homeDir, '.claude', 'skills'))
    } else if (target === 'all-global') {
      add('agents', '~/.agents/skills (work* 5 技能)', path.join(homeDir, '.agents', 'skills'))
      add('claude', '~/.claude/skills (work* 5 技能)', path.join(homeDir, '.claude', 'skills'))
    } else if (target === 'all-bots') {
      expandBots = true
    } else if (target.startsWith('bot:')) {
      const folder = target.slice(4).trim()
      if (!folder || folder.includes('..') || folder.includes('/') || folder.includes('\\')) {
        throw new Error(`Invalid bot folder name in target "${target}".`)
      }
      add(
        `bot:${folder}`,
        `~/.orca/bots/${folder}/skills (work* 5 技能)`,
        path.join(homeDir, '.orca', 'bots', folder, 'skills')
      )
    } else {
      throw new Error(
        `Unknown target "${target}". Expected: agents, claude, all-global, all-bots, or bot:<folder>.`
      )
    }
  }

  if (expandBots) {
    for (const folder of discoverBotFoldersOnDisk(homeDir)) {
      if (!folder || folder.includes('..') || folder.includes('/') || folder.includes('\\')) {
        continue
      }
      add(
        `bot:${folder}`,
        `~/.orca/bots/${folder}/skills (work* 5 技能)`,
        path.join(homeDir, '.orca', 'bots', folder, 'skills')
      )
    }
  }

  for (const dest of customDests) {
    const trimmed = dest.trim()
    if (!trimmed) continue
    const normalized = path.resolve(trimmed)
    add(`dest:${normalized}`, `${trimmed} (work* 5 技能)`, normalized)
  }

  return resolved
}

/**
 * Inspect sync status of one skills root destination against sourceDir (the 5-skill bundle root).
 * @param {string} sourceDir
 * @param {{ id: string, label: string, dest: string }} target
 */
export function checkTarget(sourceDir, target) {
  const source = hashBundle(sourceDir)
  const destExists = fs.existsSync(target.dest)
  const current = destExists
    ? hashBundle(target.dest)
    : {
        hash: null,
        files: [],
        presentSkills: [],
        missingSkills: [...BUNDLED_SKILL_NAMES]
      }

  let status = 'missing'
  if (current.files.length > 0 && current.hash !== null) {
    const allPresent = current.missingSkills.length === 0 && source.missingSkills.length === 0
    status = allPresent && source.hash !== null && current.hash === source.hash ? 'installed' : 'outdated'
  }

  return {
    id: target.id,
    label: target.label,
    dest: target.dest,
    skills: [...BUNDLED_SKILL_NAMES],
    presentSkills: current.presentSkills,
    missingSkills: current.missingSkills,
    status,
    sourceHash: source.hash,
    targetHash: current.hash,
    fileCount: current.files.length,
    sourceFiles: source.files,
    targetFiles: current.files
  }
}

/**
 * Remove empty directories bottom-up inside `rootDir` (never removes `rootDir` itself).
 * @param {string} rootDir
 */
function pruneEmptySubdirs(rootDir) {
  if (!fs.existsSync(rootDir)) return
  const entries = fs.readdirSync(rootDir, { withFileTypes: true })
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const full = path.join(rootDir, entry.name)
    pruneEmptySubdirs(full)
    if (fs.readdirSync(full).length === 0) {
      fs.rmdirSync(full)
    }
  }
}

/**
 * Sync the 5 bundled skill directories from sourceDir into target.dest, removing stale files
 * ONLY inside each managed `<dest>/<skillName>` folder. Never modifies sibling skills.
 * @param {string} sourceDir
 * @param {{ id: string, label: string, dest: string }} target
 * @param {{ dryRun?: boolean }} [options]
 */
export function syncTarget(sourceDir, target, options = {}) {
  const dryRun = Boolean(options.dryRun)
  const source = hashBundle(sourceDir)
  if (!source.hash || source.missingSkills.length > 0) {
    throw new Error(
      `Bundled /work* skills source is missing or incomplete at ${sourceDir}${
        source.missingSkills.length > 0 ? ` (missing: ${source.missingSkills.join(', ')})` : ''
      }`
    )
  }

  const operations = []

  for (const skillName of BUNDLED_SKILL_NAMES) {
    const srcSkillDir = path.join(sourceDir, skillName)
    const dstSkillDir = path.join(target.dest, skillName)
    const srcFiles = listFilesSorted(srcSkillDir)
    const existingFiles = listFilesSorted(dstSkillDir)
    const srcSet = new Set(srcFiles)
    const staleFiles = existingFiles.filter((rel) => !srcSet.has(rel))

    for (const rel of srcFiles) {
      const srcFile = path.join(srcSkillDir, ...rel.split('/'))
      const dstFile = path.join(dstSkillDir, ...rel.split('/'))
      operations.push({
        action: 'copy',
        skill: skillName,
        from: srcFile,
        to: dstFile,
        relativePath: `${skillName}/${rel}`
      })
      if (!dryRun) {
        fs.mkdirSync(path.dirname(dstFile), { recursive: true })
        fs.copyFileSync(srcFile, dstFile)
      }
    }

    for (const rel of staleFiles) {
      const dstFile = path.join(dstSkillDir, ...rel.split('/'))
      operations.push({
        action: 'delete',
        skill: skillName,
        path: dstFile,
        relativePath: `${skillName}/${rel}`
      })
      if (!dryRun && fs.existsSync(dstFile)) {
        fs.rmSync(dstFile, { force: true })
      }
    }

    if (!dryRun && fs.existsSync(dstSkillDir)) {
      pruneEmptySubdirs(dstSkillDir)
    }
  }

  const after = checkTarget(sourceDir, target)
  return {
    ...after,
    dryRun,
    operations
  }
}

/**
 * Safely uninstall ONLY the 5 managed `work*` skill subdirectories under target.dest.
 * NEVER deletes sibling skills or target.dest itself.
 * @param {{ id: string, label: string, dest: string }} target
 * @param {{ dryRun?: boolean }} [options]
 */
export function uninstallTarget(target, options = {}) {
  const dryRun = Boolean(options.dryRun)
  const removedSkills = []
  const removedFiles = []

  for (const skillName of BUNDLED_SKILL_NAMES) {
    const dstSkillDir = path.join(target.dest, skillName)
    if (!fs.existsSync(dstSkillDir)) continue
    removedSkills.push(skillName)
    for (const rel of listFilesSorted(dstSkillDir)) {
      removedFiles.push(`${skillName}/${rel}`)
    }
    if (!dryRun) {
      fs.rmSync(dstSkillDir, { recursive: true, force: true })
    }
  }

  const existed = removedSkills.length > 0
  return {
    id: target.id,
    label: target.label,
    dest: target.dest,
    skills: [...BUNDLED_SKILL_NAMES],
    existed,
    removed: existed && !dryRun,
    dryRun,
    removedSkills,
    removedFiles
  }
}

function parseArgs(argv) {
  const parsed = {
    targets: [],
    dests: [],
    allBots: false,
    check: false,
    uninstall: false,
    dryRun: false,
    json: true,
    sourceDir: DEFAULT_SOURCE_DIR,
    help: false
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') {
      parsed.help = true
    } else if (arg === '--check') {
      parsed.check = true
    } else if (arg === '--uninstall') {
      parsed.uninstall = true
    } else if (arg === '--dry-run') {
      parsed.dryRun = true
    } else if (arg === '--all-bots') {
      parsed.allBots = true
    } else if (arg === '--json') {
      parsed.json = true
    } else if (arg === '--target' || arg === '-t') {
      const next = argv[++i]
      if (!next) throw new Error('--target requires a value')
      parsed.targets.push(...next.split(',').map((s) => s.trim()).filter(Boolean))
    } else if (arg === '--dest' || arg === '-d') {
      const next = argv[++i]
      if (!next) throw new Error('--dest requires a value')
      parsed.dests.push(next)
    } else if (arg === '--source') {
      const next = argv[++i]
      if (!next) throw new Error('--source requires a value')
      parsed.sourceDir = path.resolve(next)
    } else {
      throw new Error(`Unknown argument: ${arg}`)
    }
  }
  return parsed
}

function printUsage() {
  console.log(
    [
      'Usage: node scripts/install-skill.mjs [options]',
      '',
      `Managed skill bundle (${BUNDLED_SKILL_NAMES.length} skills): ${BUNDLED_SKILL_NAMES.join(', ')}`,
      '',
      'Options:',
      '  --target <name>   Target root: agents | claude | all-global | all-bots | bot:<folder> (repeatable or comma-separated)',
      '  --all-bots        Include all discovered Bot skill roots (~/.orca/bots/*/skills)',
      '  --dest <dir>      Install/check/uninstall the 5 work* skill folders inside a custom skills root',
      '  --check           Inspect status (installed | outdated | missing) as JSON without modifying files',
      '  --uninstall       Safely remove ONLY the 5 managed work* folders inside each target root (keeps sibling skills)',
      '  --dry-run         Show planned operations without writing or deleting files',
      '  --json            Emit machine-readable JSON output (default)',
      '  --source <dir>    Override bundled skills root directory (default: skills/)',
      '  -h, --help        Show this help'
    ].join('\n')
  )
}

function main() {
  try {
    const args = parseArgs(process.argv.slice(2))
    if (args.help) {
      printUsage()
      process.exit(0)
    }
    if (args.check && args.uninstall) {
      throw new Error('Cannot combine --check and --uninstall.')
    }
    if (args.targets.length === 0 && args.dests.length === 0 && !args.allBots) {
      args.targets.push('all-global')
    }

    const targets = resolveTargets(args.targets, args.dests, os.homedir(), {
      allBots: args.allBots
    })
    const sourceInfo = hashBundle(args.sourceDir)

    if (args.check) {
      const results = targets.map((t) => checkTarget(args.sourceDir, t))
      console.log(
        JSON.stringify(
          {
            ok: true,
            action: 'check',
            skills: [...BUNDLED_SKILL_NAMES],
            sourceDir: args.sourceDir,
            sourceHash: sourceInfo.hash,
            sourceFiles: sourceInfo.files,
            targets: results
          },
          null,
          2
        )
      )
      return
    }

    if (args.uninstall) {
      const results = targets.map((t) => uninstallTarget(t, { dryRun: args.dryRun }))
      console.log(
        JSON.stringify(
          {
            ok: true,
            action: 'uninstall',
            skills: [...BUNDLED_SKILL_NAMES],
            dryRun: args.dryRun,
            targets: results
          },
          null,
          2
        )
      )
      return
    }

    const results = targets.map((t) => syncTarget(args.sourceDir, t, { dryRun: args.dryRun }))
    console.log(
      JSON.stringify(
        {
          ok: true,
          action: 'sync',
          skills: [...BUNDLED_SKILL_NAMES],
          dryRun: args.dryRun,
          sourceDir: args.sourceDir,
          sourceHash: sourceInfo.hash,
          targets: results
        },
        null,
        2
      )
    )
  } catch (err) {
    console.error(
      JSON.stringify(
        {
          ok: false,
          error: err instanceof Error ? err.message : String(err)
        },
        null,
        2
      )
    )
    process.exit(1)
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename
if (isMain) {
  main()
}
