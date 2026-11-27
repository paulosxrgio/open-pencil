import { lstat, mkdir, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'

function inside(root: string, path: string): boolean {
  const rel = relative(root, path)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** The nearest folder at or above `path` that exists, with its links resolved. */
async function existingAncestor(path: string): Promise<string> {
  for (let current = path; ; current = dirname(current)) {
    const real = await realpath(current).catch(() => null)
    if (real) return real
    if (dirname(current) === current) throw new Error('No folder of the export path exists')
  }
}

/**
 * Where an export named `name` goes: inside `exportDir` only. `..`, absolute paths, and links that
 * lead out are refused before any folder is made, and an existing link is never written through.
 * Null `exportDir` means writing files is off.
 */
export async function exportPath(exportDir: string | null, name: string): Promise<string> {
  if (!exportDir) {
    throw new Error('Writing files is off; set OPENPENCIL_CLOUD_MCP_EXPORT_DIR to allow it')
  }
  if (isAbsolute(name)) throw new Error(`"${name}" must be relative to the export folder`)
  await mkdir(exportDir, { recursive: true })
  const root = await realpath(exportDir)
  const lexical = resolve(root, name)
  if (lexical === root || !inside(root, lexical)) {
    throw new Error(`"${name}" is outside the export folder`)
  }
  if (!inside(root, await existingAncestor(dirname(lexical)))) {
    throw new Error(`"${name}" is outside the export folder`)
  }
  await mkdir(dirname(lexical), { recursive: true })
  const target = join(await realpath(dirname(lexical)), basename(lexical))
  if (!inside(root, target)) throw new Error(`"${name}" is outside the export folder`)
  const existing = await lstat(target).catch(() => null)
  if (existing?.isSymbolicLink())
    throw new Error(`"${name}" is a link; refusing to write through it`)
  if (existing?.isDirectory()) throw new Error(`"${name}" is a folder`)
  return target
}
