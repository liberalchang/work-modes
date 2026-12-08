#!/usr/bin/env node
/**
 * Cross-platform zero-dependency sync script for the bundled `/work` skill.
 *
 * Usage:
 *   node scripts/install-skill.mjs --target agents
 *   node scripts/install-skill.mjs --target claude
 *   node scripts/install-skill.mjs --target bot:<botFolderName>
 *   node scripts/install-skill.mjs --target all-global
 *   node scripts/install-skill.mjs --dest <customDir>
 *   Add --check | --uninstall | --dry-run
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const DEFAULT_SOURCE_DIR = path.resolve(__dirname, '..', 'skills', 'work')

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
 * Compute deterministic SHA-256 hash over sorted relative paths and file contents.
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
 * Resolve target descriptors into `{ id, label, dest }` entries.
 * @param {string[]} targets
 * @param {string[]} customDests
 * @param {string} [homeDir]
 */
export function resolveTargets(targets, customDests, homeDir = os.homedir()) {
  const resolved = []
  const seen = new Set()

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
      add('agents', '~/.agents/skills/work', path.join(homeDir, '.agents', 'skills', 'work'))
    } else if (target === 'claude') {
      add('claude', '~/.claude/skills/work', path.join(homeDir, '.claude', 'skills', 'work'))
    } else if (target === 'all-global') {
      add('agents', '~/.agents/skills/work', path.join(homeDir, '.agents', 'skills', 'work'))
      add('claude', '~/.claude/skills/work', path.join(homeDir, '.claude', 'skills', 'work'))
    } else if (target.startsWith('bot:')) {
      const folder = target.slice(4).trim()
      if (!folder || folder.includes('..') || folder.includes('/') || folder.includes('\\')) {
        throw new Error(`Invalid bot folder name in target "${target}".`)
      }
      add(
        `bot:${folder}`,
        `~/.orca/bots/${folder}/skills/work`,
        path.join(homeDir, '.orca', 'bots', folder, 'skills', 'work')
      )
    } else {
      throw new Error(
        `Unknown target "${target}". Expected: agents, claude, all-global, or bot:<folder>.`
      )
    }
  }

  for (const dest of customDests) {
    const trimmed = dest.trim()
    if (!trimmed) continue
    add(`dest:${path.resolve(trimmed)}`, trimmed, trimmed)
  }

  return resolved
}

/**
 * Inspect sync status of one destination directory against sourceDir.
 * @param {string} sourceDir
 * @param {{ id: string, label: string, dest: string }} target
 */
export function checkTarget(sourceDir, target) {
  const source = hashDirectory(sourceDir)
  const destExists = fs.existsSync(target.dest)
  const current = destExists ? hashDirectory(target.dest) : { hash: null, files: [] }

  let status = 'missing'
  if (current.hash !== null) {
    status = current.hash === source.hash ? 'installed' : 'outdated'
  }

  return {
    id: target.id,
    label: target.label,
    dest: target.dest,
    status,
    sourceHash: source.hash,
    targetHash: current.hash,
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
 * Sync sourceDir into target.dest, removing stale files inside target.dest only.
 * @param {string} sourceDir
 * @param {{ id: string, label: string, dest: string }} target
 * @param {{ dryRun?: boolean }} [options]
 */
export function syncTarget(sourceDir, target, options = {}) {
  const dryRun = Boolean(options.dryRun)
  const source = hashDirectory(sourceDir)
  if (!source.hash) {
    throw new Error(`Bundled skill source is missing or empty: ${sourceDir}`)
  }

  const existingFiles = listFilesSorted(target.dest)
  const sourceSet = new Set(source.files)
  const staleFiles = existingFiles.filter((rel) => !sourceSet.has(rel))
  const operations = []

  for (const rel of source.files) {
    const srcFile = path.join(sourceDir, ...rel.split('/'))
    const dstFile = path.join(target.dest, ...rel.split('/'))
    operations.push({ action: 'copy', from: srcFile, to: dstFile, relativePath: rel })
    if (!dryRun) {
      fs.mkdirSync(path.dirname(dstFile), { recursive: true })
      fs.copyFileSync(srcFile, dstFile)
    }
  }

  for (const rel of staleFiles) {
    const dstFile = path.join(target.dest, ...rel.split('/'))
    operations.push({ action: 'delete', path: dstFile, relativePath: rel })
    if (!dryRun && fs.existsSync(dstFile)) {
      fs.rmSync(dstFile, { force: true })
    }
  }

  if (!dryRun && fs.existsSync(target.dest)) {
    pruneEmptySubdirs(target.dest)
  }

  const after = dryRun ? checkTarget(sourceDir, target) : checkTarget(sourceDir, target)
  return {
    ...after,
    dryRun,
    operations
  }
}

/**
 * Uninstall target.dest directory cleanly.
 * @param {{ id: string, label: string, dest: string }} target
 * @param {{ dryRun?: boolean }} [options]
 */
export function uninstallTarget(target, options = {}) {
  const dryRun = Boolean(options.dryRun)
  const existed = fs.existsSync(target.dest)
  const removedFiles = existed ? listFilesSorted(target.dest) : []
  if (existed && !dryRun) {
    fs.rmSync(target.dest, { recursive: true, force: true })
  }
  return {
    id: target.id,
    label: target.label,
    dest: target.dest,
    existed,
    removed: existed && !dryRun,
    dryRun,
    removedFiles
  }
}

function parseArgs(argv) {
  const parsed = {
    targets: [],
    dests: [],
    check: false,
    uninstall: false,
    dryRun: false,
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
      'Options:',
      '  --target <name>   Target: agents | claude | all-global | bot:<folder> (repeatable or comma-separated)',
      '  --dest <dir>      Install/check/uninstall directly at a custom directory',
      '  --check           Inspect status (installed | outdated | missing) as JSON without modifying files',
      '  --uninstall       Remove the synced /work skill directory at each target',
      '  --dry-run         Show planned operations without writing or deleting files',
      '  --source <dir>    Override bundled skill source directory (default: skills/work)',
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
    if (args.targets.length === 0 && args.dests.length === 0) {
      args.targets.push('all-global')
    }

    const targets = resolveTargets(args.targets, args.dests)
    const sourceInfo = hashDirectory(args.sourceDir)

    if (args.check) {
      const results = targets.map((t) => checkTarget(args.sourceDir, t))
      console.log(
        JSON.stringify(
          {
            ok: true,
            action: 'check',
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
