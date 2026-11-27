import { describe, expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { readConfig } from '#cloud-mcp/config'

describe('readConfig', () => {
  test('needs the server address and a token', () => {
    expect(() => readConfig({})).toThrow('OPENPENCIL_CLOUD_URL')
    expect(() => readConfig({ OPENPENCIL_CLOUD_URL: 'https://cloud.example.com' })).toThrow(
      'personal access token'
    )
  })

  test('sends the token only over HTTPS, or plain HTTP to this machine', () => {
    expect(() =>
      readConfig({
        OPENPENCIL_CLOUD_URL: 'http://cloud.example.com',
        OPENPENCIL_CLOUD_TOKEN: 'opc_x'
      })
    ).toThrow('HTTPS')
    expect(
      readConfig({ OPENPENCIL_CLOUD_URL: 'http://127.0.0.1:8787', OPENPENCIL_CLOUD_TOKEN: 'opc_x' })
        .serverURL
    ).toBe('http://127.0.0.1:8787')
  })

  test('reads the token from a file and links documents at the editor address', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'cloud-mcp-config-')), 'token')
    writeFileSync(file, 'opc_from_file\n')
    const config = readConfig({
      OPENPENCIL_CLOUD_URL: 'https://api.example.com/',
      OPENPENCIL_CLOUD_PUBLIC_URL: 'https://design.example.com',
      OPENPENCIL_CLOUD_TOKEN_FILE: file
    })
    expect(config.token).toBe('opc_from_file')
    expect(config.serverURL).toBe('https://api.example.com')
    expect(config.publicURL).toBe('https://design.example.com')
    expect(config.exportDir).toBeNull()
    expect(config.publishToRooms).toBe(true)
  })
})
