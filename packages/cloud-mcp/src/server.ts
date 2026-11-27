import { writeFile } from 'node:fs/promises'

import type { AuditLog } from '#cloud-mcp/audit'
import type { CloudMCPConfig } from '#cloud-mcp/config'
import { RevisionConflictError, type DocumentStore, type OpenDocument } from '#cloud-mcp/documents'
import { exportPath } from '#cloud-mcp/exports'
import { editDocument, writeFigDocument } from '#cloud-mcp/headless'
import { McpServer, type CallToolResult } from '@modelcontextprotocol/server'
import { fromUint8Array, toUint8Array } from 'js-base64'
import * as v from 'valibot'

import {
  ALL_TOOLS,
  isToolExposed,
  toolChangesDocument,
  toolInputFor,
  toolStandardJSONSchema,
  type ToolDef
} from '@open-pencil/core/tools'
import { errorMessage } from '@open-pencil/std/errors'
import { isRecord } from '@open-pencil/std/records'

export const CLOUD_MCP_VERSION = '0.17.0'

/**
 * Core tools left out: `eval` runs arbitrary code, and the search tools call third-party services
 * with keys this server does not hold. Everything else runs on the headless document.
 */
const EXCLUDED_TOOLS = new Set(['eval', 'search_web', 'search_stock_photos'])

/** Tools whose `path` argument means "write the export here", handled by this server. */
const EXPORT_TOOLS = new Set(['export_svg', 'export_image', 'export_pdf'])

const MAX_RESULT_BYTES = 900_000

const uuidSchema = v.pipe(v.string(), v.uuid())

/** A design tool's arguments with the document, page, and export file this server adds. */
type DesignToolArgs = Record<string, unknown> & {
  document_id: string
  page_id?: string
  path?: string
}

export const CLOUD_MCP_INSTRUCTIONS = `
OpenPencil Cloud, edited headlessly: no browser or desktop app needs to be open.

Workflow: cloud_list_workspaces → cloud_list_documents or cloud_create_document → cloud_open_document →
read (get_page_tree, find_nodes, get_node) → edit with the design tools, each taking the document_id →
check visually with export_image → cloud_save_document → give the person the link it returns.

Edits stay in this process until cloud_save_document uploads them as a new revision. A save is refused
when someone saved the document since it was opened; reopen with reload=true and apply the edits again.
A save restarts the document's live rooms so tabs that have it open show the saved file; anyone editing
it in the browser at that moment loses changes not yet saved there, so avoid editing the same document
in the browser and through this server at once.
`.trim()

function text(data: unknown): CallToolResult {
  const body = typeof data === 'string' ? data : JSON.stringify(data, null, 2)
  if (Buffer.byteLength(body, 'utf8') > MAX_RESULT_BYTES) {
    return fail(
      new Error('Result is too large; narrow it with root_id, depth, or ids, or export to a file')
    )
  }
  return { content: [{ type: 'text', text: body }] }
}

function fail(error: unknown): CallToolResult {
  const body: Record<string, unknown> = { error: errorMessage(error) }
  if (error instanceof RevisionConflictError) {
    body.conflict = {
      document_id: error.documentId,
      kind: error.kind,
      opened_revision: error.baseRevisionId,
      current_revision: error.currentRevisionId
    }
  }
  return { content: [{ type: 'text', text: JSON.stringify(body) }], isError: true }
}

type ExportResult = { base64?: string; mimeType?: string; svg?: string } & Record<string, unknown>

function exportBytes(result: ExportResult): Uint8Array | null {
  if (typeof result.svg === 'string') return new TextEncoder().encode(result.svg)
  if (typeof result.base64 === 'string') return toUint8Array(result.base64)
  return null
}

/** An image result as MCP image content, so the agent sees it. */
function imageResult(result: ExportResult): CallToolResult | null {
  if (typeof result.base64 !== 'string' || !result.mimeType?.startsWith('image/')) return null
  if (result.base64.length > MAX_RESULT_BYTES) {
    return fail(new Error('Image is too large to return; lower scale or maxEdge, or pass a path'))
  }
  return { content: [{ type: 'image', data: result.base64, mimeType: result.mimeType }] }
}

export function createCloudMCPServer(options: {
  config: CloudMCPConfig
  store: DocumentStore
  audit: AuditLog
}): McpServer {
  const { config, store, audit } = options
  const server = new McpServer(
    { name: 'openpencil-cloud', version: CLOUD_MCP_VERSION },
    { instructions: CLOUD_MCP_INSTRUCTIONS }
  )

  /** Registers a tool whose every call is logged with its outcome and timing. */
  const tool = <
    S extends
      | v.ObjectSchema<v.ObjectEntries, undefined>
      | v.StrictObjectSchema<v.ObjectEntries, undefined>
  >(
    name: string,
    description: string,
    input: S,
    effect: 'read' | 'write',
    run: (args: v.InferOutput<S>) => Promise<CallToolResult>
  ) => {
    server.registerTool(
      name,
      {
        description,
        inputSchema: toolStandardJSONSchema(input),
        annotations: { readOnlyHint: effect === 'read', destructiveHint: effect === 'write' }
      },
      async (args: v.InferOutput<S>) => {
        const started = performance.now()
        const documentId =
          isRecord(args) && typeof args.document_id === 'string' ? args.document_id : undefined
        try {
          const result = await run(args)
          audit({
            tool: name,
            documentId,
            outcome: result.isError ? 'error' : 'ok',
            ms: Math.round(performance.now() - started)
          })
          return result
        } catch (error) {
          audit({
            tool: name,
            documentId,
            outcome: error instanceof RevisionConflictError ? 'conflict' : 'error',
            detail: errorMessage(error).slice(0, 300),
            ms: Math.round(performance.now() - started)
          })
          return fail(error)
        }
      }
    )
  }

  const describeOpen = (document: OpenDocument) => ({
    document_id: document.id,
    workspace_id: document.workspaceId,
    name: document.name,
    revision_id: document.baseRevisionId,
    unsaved_edits: document.unsavedEdits,
    live_room: document.liveRoom,
    link: store.link(document.id),
    pages: document.graph.getPages().map((page) => ({ id: page.id, name: page.name })),
    current_page_id: document.figma.currentPageId
  })

  // ── Cloud: account, workspaces, documents ────────────────────────────────────────────────

  tool(
    'cloud_whoami',
    'The Cloud account this server works as, and the server it reaches.',
    v.strictObject({}),
    'read',
    async () => {
      const session = await store.cloud.getSession()
      if (!session) throw new Error('The access token was refused; create a new one and reconnect')
      return text({ server: config.serverURL, editor: config.publicURL, user: session.user })
    }
  )

  tool(
    'cloud_list_workspaces',
    'List the workspaces the account belongs to.',
    v.strictObject({}),
    'read',
    async () => text(await store.cloud.listWorkspaces())
  )

  tool(
    'cloud_create_workspace',
    'Create a workspace, for example one per client or brand project.',
    v.strictObject({ name: v.pipe(v.string(), v.minLength(1), v.maxLength(100)) }),
    'write',
    async ({ name }) => text(await store.cloud.createWorkspace(name))
  )

  tool(
    'cloud_list_documents',
    'List the documents in a workspace, with links to open them in a browser.',
    v.strictObject({ workspace_id: uuidSchema }),
    'read',
    async ({ workspace_id }) => {
      const documents = await store.cloud.listDocuments(workspace_id)
      return text(documents.map((document) => ({ ...document, link: store.link(document.id) })))
    }
  )

  tool(
    'cloud_create_document',
    'Create a design document in a workspace, save its first (empty) revision, and open it here.',
    v.strictObject({
      workspace_id: uuidSchema,
      name: v.pipe(v.string(), v.minLength(1), v.maxLength(255))
    }),
    'write',
    async ({ workspace_id, name }) => text(describeOpen(await store.create(workspace_id, name)))
  )

  tool(
    'cloud_open_document',
    "Download a Cloud document's current revision and open it for editing here. reload=true discards unsaved edits here and takes the server's newest revision.",
    v.strictObject({ document_id: uuidSchema, reload: v.optional(v.boolean(), false) }),
    'read',
    async ({ document_id, reload }) => {
      const current = store.listOpen().find((document) => document.id === document_id)
      if (reload && current && current.unsavedEdits > 0) {
        audit({
          tool: 'cloud_open_document',
          documentId: document_id,
          outcome: 'ok',
          detail: `discarded ${current.unsavedEdits} unsaved edits`
        })
      }
      return text(describeOpen(await store.open(document_id, reload)))
    }
  )

  tool(
    'cloud_list_open_documents',
    'List the documents open in this server, with unsaved edit counts.',
    v.strictObject({}),
    'read',
    async () => text(store.listOpen().map(describeOpen))
  )

  tool(
    'cloud_save_document',
    'Upload the open document as a new revision. Fails with a conflict when the server has a newer revision, unless on_conflict is "copy" (save as a new document) or "overwrite" (replace it; the newer revision stays in version history). version_name names the save in version history.',
    v.strictObject({
      document_id: uuidSchema,
      version_name: v.optional(v.pipe(v.string(), v.minLength(1), v.maxLength(100))),
      on_conflict: v.optional(v.picklist(['fail', 'copy', 'overwrite']), 'fail'),
      publish_to_open_tabs: v.optional(v.boolean())
    }),
    'write',
    async ({ document_id, version_name, on_conflict, publish_to_open_tabs }) => {
      const outcome = await store.save(document_id, {
        versionName: version_name,
        onConflict: on_conflict,
        publish: publish_to_open_tabs
      })
      return text({
        document_id: outcome.document.id,
        name: outcome.document.name,
        revision_id: outcome.revisionId,
        uploaded: outcome.uploaded,
        published_to_open_tabs: outcome.publishedToRooms,
        version_id: outcome.versionId,
        link: outcome.link
      })
    }
  )

  tool(
    'cloud_close_document',
    'Close a document open here. Fails while it has unsaved edits unless unsaved is "discard".',
    v.strictObject({
      document_id: uuidSchema,
      unsaved: v.optional(v.picklist(['fail', 'discard']), 'fail')
    }),
    'read',
    async ({ document_id, unsaved }) => {
      store.close(document_id, unsaved)
      return text({ closed: document_id })
    }
  )

  tool(
    'cloud_document_link',
    'The address that opens a document in the browser editor.',
    v.strictObject({ document_id: uuidSchema }),
    'read',
    async ({ document_id }) => text({ document_id, link: store.link(document_id) })
  )

  tool(
    'cloud_list_versions',
    "List a document's version history, newest first.",
    v.strictObject({
      document_id: uuidSchema,
      limit: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(100)), 20)
    }),
    'read',
    async ({ document_id, limit }) =>
      text(await store.cloud.listDocumentVersions(document_id, { limit }))
  )

  tool(
    'cloud_export_document',
    'Write the open document as a .fig file (with unsaved edits) into the export folder, for an independent copy.',
    v.strictObject({
      document_id: uuidSchema,
      path: v.pipe(v.string(), v.minLength(1), v.maxLength(500))
    }),
    'read',
    async ({ document_id, path }) => {
      const target = await exportPath(config.exportDir, path)
      const bytes = await writeFigDocument(store.get(document_id).graph)
      await writeFile(target, bytes, { mode: 0o600 })
      return text({ written: target, bytes: bytes.byteLength })
    }
  )

  // ── Core design tools on the open document ───────────────────────────────────────────────

  const target = {
    document_id: v.pipe(v.string(), v.uuid()),
    page_id: v.optional(v.string())
  }

  for (const def of ALL_TOOLS as readonly ToolDef[]) {
    if (!isToolExposed(def, 'mcp') || EXCLUDED_TOOLS.has(def.name)) continue
    const input = toolInputFor(def, 'mcp')
    const entries = EXPORT_TOOLS.has(def.name)
      ? { ...input.entries, path: v.optional(v.pipe(v.string(), v.minLength(1), v.maxLength(500))) }
      : input.entries
    const effect = toolChangesDocument(def) ? 'write' : 'read'
    const description = EXPORT_TOOLS.has(def.name)
      ? `${def.description} With path, writes the file into the export folder instead of returning it.`
      : def.description
    tool(def.name, description, v.strictObject({ ...entries, ...target }), effect, async (args) => {
      const { document_id, page_id, path, ...rest } = args as DesignToolArgs
      // Exports write their own files here; any other tool keeps a `path` it takes.
      const keepsPath = !EXPORT_TOOLS.has(def.name) && path !== undefined
      const toolArgs = keepsPath ? { ...rest, path } : rest
      const document = store.get(document_id)
      if (page_id) {
        const page = document.graph.getNode(page_id)
        if (page?.type !== 'CANVAS')
          throw new Error(`Page ${page_id} is not in document ${document_id}`)
        document.figma.currentPage = document.figma.wrapNode(page_id)
      }
      await def.loadFonts(document.figma, toolArgs)
      const result: unknown = await editDocument(document.graph, () =>
        def.execute(document.figma, toolArgs)
      )
      if (effect === 'write') document.unsavedEdits++
      if (EXPORT_TOOLS.has(def.name) && result && typeof result === 'object') {
        const exported = result as ExportResult
        if (typeof path === 'string') {
          const bytes = exportBytes(exported)
          if (!bytes) throw new Error(`${def.name} returned nothing to write`)
          const file = await exportPath(config.exportDir, path)
          await writeFile(file, bytes, { mode: 0o600 })
          return text({ written: file, bytes: bytes.byteLength, warnings: exported.warnings })
        }
        const image = imageResult(exported)
        if (image) return image
      }
      return text(result ?? { ok: true })
    })
  }

  return server
}

/** Base64 of bytes, for tests that compare exports. */
export const toBase64 = fromUint8Array
