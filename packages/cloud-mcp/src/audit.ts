import { appendFileSync } from 'node:fs'

/** One line of the operation log: what was asked, on what, and how it ended. Never arguments. */
export type AuditEntry = {
  tool: string
  documentId?: string
  outcome: 'ok' | 'error' | 'conflict'
  detail?: string
  ms?: number
}

/**
 * Writes JSON lines to stderr, which MCP clients keep in their logs, and to `file` when given.
 * Tool arguments are left out: they carry document content, and nothing here may carry the token.
 */
export function createAuditLog(file: string | null) {
  return (entry: AuditEntry) => {
    const line = JSON.stringify({
      at: new Date().toISOString(),
      source: 'openpencil-cloud-mcp',
      ...entry
    })
    process.stderr.write(`${line}\n`)
    if (file) {
      try {
        appendFileSync(file, `${line}\n`, { mode: 0o600 })
      } catch (error) {
        // The log must never stop a tool; stderr still has the line.
        process.stderr.write(
          `openpencil-cloud-mcp: could not append to ${file}: ${String(error)}\n`
        )
      }
    }
  }
}

export type AuditLog = ReturnType<typeof createAuditLog>
