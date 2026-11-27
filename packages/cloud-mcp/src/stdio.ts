#!/usr/bin/env bun
import { createAuditLog } from '#cloud-mcp/audit'
import { readConfig } from '#cloud-mcp/config'
import { createDocumentStore } from '#cloud-mcp/documents'
import { CLOUD_MCP_VERSION, createCloudMCPServer } from '#cloud-mcp/server'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'

import { errorMessage } from '@open-pencil/std/errors'

const HELP = `openpencil-cloud-mcp ${CLOUD_MCP_VERSION}

MCP server over stdio that opens, edits, renders, exports and saves OpenPencil Cloud documents
headlessly, with no editor open.

Environment:
  OPENPENCIL_CLOUD_URL               Cloud server, e.g. https://openpencil-cloud.example.workers.dev
  OPENPENCIL_CLOUD_PUBLIC_URL        Editor address for links, when it differs (e.g. the Vercel URL)
  OPENPENCIL_CLOUD_TOKEN_FILE        File holding a personal access token (preferred)
  OPENPENCIL_CLOUD_TOKEN             The token itself, when no file is used
  OPENPENCIL_CLOUD_MCP_EXPORT_DIR    The only folder exports may be written to (off when unset)
  OPENPENCIL_CLOUD_MCP_LOG           Append the operation log to this file too
  OPENPENCIL_CLOUD_MCP_PUBLISH_TO_ROOMS  0 to stop saves from restarting open tabs on the saved file
`

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  process.stdout.write(HELP)
  process.exit(0)
}
if (process.argv.includes('--version')) {
  process.stdout.write(`${CLOUD_MCP_VERSION}\n`)
  process.exit(0)
}

try {
  const config = readConfig()
  const audit = createAuditLog(config.logFile)
  const server = createCloudMCPServer({ config, store: createDocumentStore(config), audit })
  await server.connect(new StdioServerTransport())
  audit({ tool: 'startup', outcome: 'ok', detail: config.serverURL })
} catch (error) {
  process.stderr.write(`openpencil-cloud-mcp: ${errorMessage(error)}\n`)
  process.exit(1)
}
