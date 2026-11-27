import { describe, expect, test } from 'bun:test'
import { mkdtempSync, mkdirSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { exportPath } from '#cloud-mcp/exports'

function folders() {
  const base = mkdtempSync(join(tmpdir(), 'cloud-mcp-exports-'))
  const root = join(base, 'exports')
  const outside = join(base, 'outside')
  mkdirSync(root)
  mkdirSync(outside)
  return { root, outside }
}

describe('exportPath', () => {
  test('writing is off without an export folder', async () => {
    await expect(exportPath(null, 'a.svg')).rejects.toThrow('Writing files is off')
  })

  test('keeps names and subfolders inside the folder', async () => {
    const { root } = folders()
    expect(await exportPath(root, 'brand/logo.svg')).toBe(join(root, 'brand', 'logo.svg'))
  })

  test('refuses parent segments and absolute paths', async () => {
    const { root } = folders()
    await expect(exportPath(root, '../escape.svg')).rejects.toThrow('outside')
    await expect(exportPath(root, 'a/../../escape.svg')).rejects.toThrow('outside')
    await expect(exportPath(root, '/etc/passwd')).rejects.toThrow('relative')
  })

  test('refuses links that lead out, without making folders there', async () => {
    const { root, outside } = folders()
    symlinkSync(outside, join(root, 'link'))
    await expect(exportPath(root, 'link/new/escape.svg')).rejects.toThrow('outside')
    expect(await Bun.file(join(outside, 'new')).exists()).toBe(false)
  })

  test('never writes through an existing link', async () => {
    const { root, outside } = folders()
    symlinkSync(join(outside, 'target.svg'), join(root, 'logo.svg'))
    await expect(exportPath(root, 'logo.svg')).rejects.toThrow('link')
  })
})
