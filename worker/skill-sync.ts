import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { SkillSyncTargetStatus } from '../src/types'

export const BUNDLED_SKILL_NAMES = [
  'work',
  'work-op',
  'work-take',
  'work-multi',
  'work-return'
] as const

export type BundledSkillName = (typeof BUNDLED_SKILL_NAMES)[number]

export type ResolvedSkillTarget = {
  id: string
  label: string
  dest: string
}

export type ResolveTargetsOptions = {
  includeDiscoveredBots?: boolean
}

export type BundleHashResult = {
  hash: string | null
  files: string[]
  presentSkills: BundledSkillName[]
  missingSkills: BundledSkillName[]
}

export type SkillSyncService = {
  getSourceHash(): string
  resolveTargets(
    targetSpecs: readonly string[],
    extraBotFolders?: readonly string[],
    options?: ResolveTargetsOptions
  ): ResolvedSkillTarget[]
  inspectTargets(targetSpecs: readonly string[], extraBotFolders?: readonly string[]): {
    sourceHash: string
    targets: SkillSyncTargetStatus[]
  }
  syncTargets(targetSpecs: readonly string[], extraBotFolders?: readonly string[]): {
    sourceHash: string
    synced: SkillSyncTargetStatus[]
  }
}

export function resolveDefaultSkillSourceDir(): string {
  const currentFile = fileURLToPath(import.meta.url)
  return path.resolve(path.dirname(currentFile), '..', 'skills')
}

function listFilesSorted(rootDir: string, prefix = ''): string[] {
  if (!fs.existsSync(rootDir)) return []
  const stat = fs.statSync(rootDir)
  if (!stat.isDirectory()) return []
  const entries = fs.readdirSync(rootDir, { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    const full = path.join(rootDir, entry.name)
    if (entry.isDirectory()) {
      files.push(...listFilesSorted(full, rel))
    } else if (entry.isFile()) {
      files.push(rel)
    }
  }
  files.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  return files
}

export function computeDirectoryHash(dir: string): { hash: string | null; files: string[] } {
  const files = listFilesSorted(dir)
  if (files.length === 0) {
    return { hash: null, files: [] }
  }
  const hasher = crypto.createHash('sha256')
  for (const rel of files) {
    hasher.update(rel, 'utf8')
    hasher.update('\0', 'utf8')
    hasher.update(fs.readFileSync(path.join(dir, ...rel.split('/'))))
    hasher.update('\0', 'utf8')
  }
  return { hash: hasher.digest('hex'), files }
}

/**
 * Compute a deterministic combined SHA-256 across ONLY the 5 managed bundled skill
 * subdirectories (`work`, `work-op`, `work-take`, `work-multi`, `work-return`)
 * inside `skillsRoot`. Unmanaged sibling directories are never read or hashed.
 */
export function computeBundleHash(skillsRoot: string): BundleHashResult {
  const sortedNames = [...BUNDLED_SKILL_NAMES].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const files: string[] = []
  const presentSet = new Set<BundledSkillName>()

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

  const hasher = crypto.createHash('sha256')
  for (const rel of files) {
    hasher.update(rel, 'utf8')
    hasher.update('\0', 'utf8')
    hasher.update(fs.readFileSync(path.join(skillsRoot, ...rel.split('/'))))
    hasher.update('\0', 'utf8')
  }

  return {
    hash: hasher.digest('hex'),
    files,
    presentSkills,
    missingSkills
  }
}

function pruneEmptySubdirs(rootDir: string): void {
  if (!fs.existsSync(rootDir)) return
  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const full = path.join(rootDir, entry.name)
    pruneEmptySubdirs(full)
    if (fs.readdirSync(full).length === 0) {
      fs.rmdirSync(full)
    }
  }
}

export function discoverBotFoldersOnDisk(homeDir: string): string[] {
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

export function createSkillSyncService(options?: {
  sourceDir?: string
  homeDir?: string
  includeDiskBots?: boolean
}): SkillSyncService {
  const sourceDir = options?.sourceDir ?? resolveDefaultSkillSourceDir()
  const homeDir = options?.homeDir ?? os.homedir()
  const includeDiskBots = options?.includeDiskBots ?? true

  function resolveTargets(
    targetSpecs: readonly string[],
    extraBotFolders: readonly string[] = [],
    resolveOptions?: ResolveTargetsOptions
  ): ResolvedSkillTarget[] {
    const resolved: ResolvedSkillTarget[] = []
    const seen = new Set<string>()
    let expandBots = resolveOptions?.includeDiscoveredBots === true

    const add = (id: string, label: string, dest: string) => {
      const normalized = path.resolve(dest)
      if (seen.has(normalized)) return
      seen.add(normalized)
      resolved.push({ id, label, dest: normalized })
    }

    for (const raw of targetSpecs) {
      const spec = raw.trim()
      if (!spec) continue
      if (spec === 'agents') {
        add('agents', '~/.agents/skills (work* 5 技能)', path.join(homeDir, '.agents', 'skills'))
      } else if (spec === 'claude') {
        add('claude', '~/.claude/skills (work* 5 技能)', path.join(homeDir, '.claude', 'skills'))
      } else if (spec === 'all-global') {
        add('agents', '~/.agents/skills (work* 5 技能)', path.join(homeDir, '.agents', 'skills'))
        add('claude', '~/.claude/skills (work* 5 技能)', path.join(homeDir, '.claude', 'skills'))
      } else if (spec === 'all-bots') {
        expandBots = true
      } else if (spec.startsWith('bot:')) {
        const folder = spec.slice(4).trim()
        if (!folder || folder.includes('..') || folder.includes('/') || folder.includes('\\')) {
          throw new Error(`Invalid bot skill target: "${spec}"`)
        }
        add(
          `bot:${folder}`,
          `~/.orca/bots/${folder}/skills (work* 5 技能)`,
          path.join(homeDir, '.orca', 'bots', folder, 'skills')
        )
      } else if (spec.startsWith('dest:')) {
        const customDest = spec.slice(5).trim()
        if (!customDest) {
          throw new Error('dest: target requires a non-empty path')
        }
        const normalized = path.resolve(customDest)
        add(`dest:${normalized}`, `${customDest} (work* 5 技能)`, normalized)
      } else {
        throw new Error(`Unsupported skill sync target: "${spec}"`)
      }
    }

    if (expandBots) {
      const botFolders = new Set<string>(extraBotFolders)
      if (includeDiskBots) {
        for (const folder of discoverBotFoldersOnDisk(homeDir)) {
          botFolders.add(folder)
        }
      }

      for (const folder of Array.from(botFolders).sort()) {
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

    return resolved
  }

  function inspectOne(
    source: BundleHashResult,
    target: ResolvedSkillTarget
  ): SkillSyncTargetStatus {
    const current = fs.existsSync(target.dest)
      ? computeBundleHash(target.dest)
      : {
          hash: null,
          files: [],
          presentSkills: [] as BundledSkillName[],
          missingSkills: [...BUNDLED_SKILL_NAMES]
        }

    let status: SkillSyncTargetStatus['status'] = 'missing'
    if (current.files.length > 0 && current.hash !== null) {
      const allPresent =
        current.missingSkills.length === 0 && source.missingSkills.length === 0
      status =
        allPresent && source.hash !== null && current.hash === source.hash
          ? 'installed'
          : 'outdated'
    }

    return {
      id: target.id,
      label: target.label,
      dest: target.dest,
      status,
      sourceHash: source.hash,
      targetHash: current.hash,
      fileCount: current.files.length
    }
  }

  return {
    getSourceHash(): string {
      return computeBundleHash(sourceDir).hash ?? ''
    },

    resolveTargets,

    inspectTargets(targetSpecs, extraBotFolders = []) {
      const source = computeBundleHash(sourceDir)
      const targets = resolveTargets(targetSpecs, extraBotFolders, {
        includeDiscoveredBots: true
      })
      return {
        sourceHash: source.hash ?? '',
        targets: targets.map((t) => inspectOne(source, t))
      }
    },

    syncTargets(targetSpecs, extraBotFolders = []) {
      const source = computeBundleHash(sourceDir)
      if (!source.hash || source.missingSkills.length > 0) {
        throw new Error(
          `Bundled /work* skills source incomplete at ${sourceDir}${
            source.missingSkills.length > 0
              ? ` (missing: ${source.missingSkills.join(', ')})`
              : ''
          }`
        )
      }
      const includesAllBots = targetSpecs.some((spec) => spec.trim() === 'all-bots')
      const targets = resolveTargets(
        targetSpecs,
        includesAllBots ? extraBotFolders : [],
        { includeDiscoveredBots: false }
      )
      const synced: SkillSyncTargetStatus[] = []

      for (const target of targets) {
        for (const skillName of BUNDLED_SKILL_NAMES) {
          const srcSkillDir = path.join(sourceDir, skillName)
          const dstSkillDir = path.join(target.dest, skillName)
          const srcFiles = listFilesSorted(srcSkillDir)
          const srcSet = new Set(srcFiles)
          const existingFiles = listFilesSorted(dstSkillDir)

          for (const rel of srcFiles) {
            const srcFile = path.join(srcSkillDir, ...rel.split('/'))
            const dstFile = path.join(dstSkillDir, ...rel.split('/'))
            fs.mkdirSync(path.dirname(dstFile), { recursive: true })
            fs.copyFileSync(srcFile, dstFile)
          }
          for (const rel of existingFiles) {
            if (!srcSet.has(rel)) {
              const dstFile = path.join(dstSkillDir, ...rel.split('/'))
              fs.rmSync(dstFile, { force: true })
            }
          }
          if (fs.existsSync(dstSkillDir)) {
            pruneEmptySubdirs(dstSkillDir)
          }
        }
        synced.push(inspectOne(source, target))
      }

      return {
        sourceHash: source.hash,
        synced
      }
    }
  }
}
