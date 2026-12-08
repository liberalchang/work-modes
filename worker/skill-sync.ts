import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { SkillSyncTargetStatus } from '../src/types'

export type ResolvedSkillTarget = {
  id: string
  label: string
  dest: string
}

export type ResolveTargetsOptions = {
  includeDiscoveredBots?: boolean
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
  return path.resolve(path.dirname(currentFile), '..', 'skills', 'work')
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
        add('agents', '~/.agents/skills/work', path.join(homeDir, '.agents', 'skills', 'work'))
      } else if (spec === 'claude') {
        add('claude', '~/.claude/skills/work', path.join(homeDir, '.claude', 'skills', 'work'))
      } else if (spec === 'all-global') {
        add('agents', '~/.agents/skills/work', path.join(homeDir, '.agents', 'skills', 'work'))
        add('claude', '~/.claude/skills/work', path.join(homeDir, '.claude', 'skills', 'work'))
      } else if (spec === 'all-bots') {
        expandBots = true
      } else if (spec.startsWith('bot:')) {
        const folder = spec.slice(4).trim()
        if (!folder || folder.includes('..') || folder.includes('/') || folder.includes('\\')) {
          throw new Error(`Invalid bot skill target: "${spec}"`)
        }
        add(
          `bot:${folder}`,
          `~/.orca/bots/${folder}/skills/work`,
          path.join(homeDir, '.orca', 'bots', folder, 'skills', 'work')
        )
      } else if (spec.startsWith('dest:')) {
        const customDest = spec.slice(5).trim()
        if (!customDest) {
          throw new Error('dest: target requires a non-empty path')
        }
        add(spec, customDest, customDest)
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
          `~/.orca/bots/${folder}/skills/work`,
          path.join(homeDir, '.orca', 'bots', folder, 'skills', 'work')
        )
      }
    }

    return resolved
  }

  function inspectOne(
    source: { hash: string | null; files: string[] },
    target: ResolvedSkillTarget
  ): SkillSyncTargetStatus {
    const current = fs.existsSync(target.dest)
      ? computeDirectoryHash(target.dest)
      : { hash: null, files: [] }

    let status: SkillSyncTargetStatus['status'] = 'missing'
    if (current.hash !== null) {
      status = source.hash !== null && current.hash === source.hash ? 'installed' : 'outdated'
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
      return computeDirectoryHash(sourceDir).hash ?? ''
    },

    resolveTargets,

    inspectTargets(targetSpecs, extraBotFolders = []) {
      const source = computeDirectoryHash(sourceDir)
      const targets = resolveTargets(targetSpecs, extraBotFolders, {
        includeDiscoveredBots: true
      })
      return {
        sourceHash: source.hash ?? '',
        targets: targets.map((t) => inspectOne(source, t))
      }
    },

    syncTargets(targetSpecs, extraBotFolders = []) {
      const source = computeDirectoryHash(sourceDir)
      if (!source.hash) {
        throw new Error(`Bundled /work skill source missing or empty at ${sourceDir}`)
      }
      const includesAllBots = targetSpecs.some((spec) => spec.trim() === 'all-bots')
      const targets = resolveTargets(
        targetSpecs,
        includesAllBots ? extraBotFolders : [],
        { includeDiscoveredBots: false }
      )
      const sourceSet = new Set(source.files)
      const synced: SkillSyncTargetStatus[] = []

      for (const target of targets) {
        const existingFiles = listFilesSorted(target.dest)
        for (const rel of source.files) {
          const srcFile = path.join(sourceDir, ...rel.split('/'))
          const dstFile = path.join(target.dest, ...rel.split('/'))
          fs.mkdirSync(path.dirname(dstFile), { recursive: true })
          fs.copyFileSync(srcFile, dstFile)
        }
        for (const rel of existingFiles) {
          if (!sourceSet.has(rel)) {
            const dstFile = path.join(target.dest, ...rel.split('/'))
            fs.rmSync(dstFile, { force: true })
          }
        }
        if (fs.existsSync(target.dest)) {
          pruneEmptySubdirs(target.dest)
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
