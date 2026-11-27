import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import * as v from 'valibot'

import { sendsTokenSafely } from '@open-pencil/cloud/contract'

/** What the server needs to reach one Cloud deployment as one account. */
export type CloudMCPConfig = {
  /** The Cloud server's address, whose API is under `/api`. */
  serverURL: string
  /** Where people open documents in a browser; the editor's address when it differs. */
  publicURL: string
  /** A personal access token of the account the agent works as. */
  token: string
  /** The only folder exports may be written to; null keeps exports in the tool results. */
  exportDir: string | null
  /** A file to append the operation log to, besides stderr. */
  logFile: string | null
  /** Whether a save also restarts the document's live rooms, so open tabs show it. */
  publishToRooms: boolean
}

const urlSchema = v.pipe(v.string(), v.trim(), v.url())

function trimSlash(url: string): string {
  return url.replace(/\/+$/, '')
}

/**
 * Reads the configuration from the environment. The token comes from `OPENPENCIL_CLOUD_TOKEN`,
 * or from the file `OPENPENCIL_CLOUD_TOKEN_FILE` names, so it can stay out of MCP client
 * configuration files; it is never printed.
 */
export function readConfig(env: NodeJS.ProcessEnv = process.env): CloudMCPConfig {
  const server = v.safeParse(urlSchema, env.OPENPENCIL_CLOUD_URL ?? '')
  if (!server.success) {
    throw new Error(
      'Set OPENPENCIL_CLOUD_URL to the OpenPencil Cloud server, e.g. https://cloud.example.com'
    )
  }
  const serverURL = trimSlash(server.output)
  const publicInput = env.OPENPENCIL_CLOUD_PUBLIC_URL?.trim()
  const publicURL = publicInput ? trimSlash(v.parse(urlSchema, publicInput)) : serverURL

  const tokenFile = env.OPENPENCIL_CLOUD_TOKEN_FILE?.trim()
  const token = (
    tokenFile ? readFileSync(tokenFile, 'utf8') : (env.OPENPENCIL_CLOUD_TOKEN ?? '')
  ).trim()
  if (!token) {
    throw new Error(
      'Set OPENPENCIL_CLOUD_TOKEN_FILE (preferred) or OPENPENCIL_CLOUD_TOKEN to a personal access token'
    )
  }
  if (!sendsTokenSafely(`${serverURL}/api`)) {
    throw new Error(
      'OPENPENCIL_CLOUD_URL must use HTTPS; plain HTTP is accepted only for 127.0.0.1'
    )
  }

  const exportDir = env.OPENPENCIL_CLOUD_MCP_EXPORT_DIR?.trim()
  const logFile = env.OPENPENCIL_CLOUD_MCP_LOG?.trim()
  return {
    serverURL,
    publicURL,
    token,
    exportDir: exportDir ? resolve(exportDir) : null,
    logFile: logFile ? resolve(logFile) : null,
    publishToRooms: env.OPENPENCIL_CLOUD_MCP_PUBLISH_TO_ROOMS !== '0'
  }
}
