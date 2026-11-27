import type { CloudMCPConfig } from '#cloud-mcp/config'
import {
  createHeadlessFigma,
  emptyDocument,
  readFigDocument,
  relayoutDocument,
  writeFigDocument
} from '#cloud-mcp/headless'
import { editedSince, followLiveRoom, readRoomState } from '#cloud-mcp/rooms'

import {
  CloudAPIError,
  createCloudAPIClient,
  downloadCloudDocument,
  prepareCloudDocument,
  saveCloudDocument,
  type CloudAPIClient
} from '@open-pencil/cloud/client'
import type { DocumentSummary } from '@open-pencil/cloud/contract'
import type { EditCounts } from '@open-pencil/collab'
import type { FigmaAPI } from '@open-pencil/core/figma-api'
import type { SceneGraph } from '@open-pencil/scene-graph'

/** A Cloud document loaded in this process: what the agent edits and what its saves build on. */
export type OpenDocument = {
  id: string
  workspaceId: string
  name: string
  kind: DocumentSummary['kind']
  graph: SceneGraph
  figma: FigmaAPI
  /** The revision the loaded file came from; a save on top of any other is a conflict. */
  baseRevisionId: string | null
  /** Edits since the file was opened or last saved. */
  unsavedEdits: number
  /**
   * The edits the live room had counted when the document was opened or saved here; a save
   * refuses when the room counts more, since someone edited it in a browser meanwhile.
   */
  roomEdits: EditCounts | null
  /** What the live room held when it was opened: tabs in it, and edits no revision had yet. */
  liveRoom: { peers: number; unsavedEdits: boolean } | null
}

const CONFLICT_ADVICE =
  'Nothing was saved. Reopen it with cloud_open_document reload=true and apply the edits again, ' +
  'or save with on_conflict="copy" to keep these edits as a new document.'

/**
 * Someone changed the document since the agent opened it: a newer revision on the server
 * (`revision`), or edits made live in a browser that no revision holds yet (`live`).
 */
export class RevisionConflictError extends Error {
  override readonly name = 'RevisionConflictError'
  constructor(
    readonly documentId: string,
    readonly baseRevisionId: string | null,
    readonly currentRevisionId: string | null,
    readonly kind: 'revision' | 'live' = 'revision'
  ) {
    super(
      kind === 'live'
        ? `Document ${documentId} was edited live in the editor since it was opened here. ${CONFLICT_ADVICE}`
        : `Document ${documentId} changed on the server since it was opened (opened at revision ` +
            `${baseRevisionId ?? 'none'}, now ${currentRevisionId ?? 'none'}). ${CONFLICT_ADVICE}`
    )
  }
}

export type SaveOutcome = {
  document: DocumentSummary
  revisionId: string | null
  /** Whether a file was uploaded; an unchanged file uploads nothing. */
  uploaded: boolean
  /** Whether open editor tabs were restarted on the saved file. */
  publishedToRooms: boolean
  /** The version the save was named in history, when it was. */
  versionId: string | null
  link: string
}

/** The account's Cloud documents as this process opens, edits and saves them. */
export function createDocumentStore(config: CloudMCPConfig) {
  const cloud: CloudAPIClient = createCloudAPIClient(`${config.serverURL}/api`, {
    accessToken: config.token
  })
  const open = new Map<string, OpenDocument>()

  const link = (documentId: string) => `${config.publicURL}/documents/${documentId}`

  async function load(summary: DocumentSummary): Promise<OpenDocument> {
    let graph: SceneGraph
    let baseRevisionId: string | null = null
    if (summary.currentRevisionId) {
      const download = await cloud.getDocument(summary.id)
      const bytes = await downloadCloudDocument(download, fetch)
      graph = await readFigDocument(bytes, summary.name)
      baseRevisionId = download.revisionId
    } else {
      graph = emptyDocument()
    }
    const figma = await createHeadlessFigma(graph)
    // The live room may hold edits a browser tab made that no revision has yet; take them, as a
    // tab opening the document does.
    const room = await followLiveRoom(cloud, summary.id, graph, figma, summary.name)
    if (room) await relayoutDocument(graph)
    const document: OpenDocument = {
      id: summary.id,
      workspaceId: summary.workspaceId,
      name: summary.name,
      kind: summary.kind,
      graph,
      figma,
      baseRevisionId,
      unsavedEdits: 0,
      roomEdits: room?.edits ?? null,
      liveRoom: room ? { peers: room.peers, unsavedEdits: room.unsavedEdits } : null
    }
    open.set(summary.id, document)
    return document
  }

  /** Refuses a save over edits made live in the room since `document` was opened here. */
  async function checkLiveEdits(document: OpenDocument): Promise<void> {
    if (!document.roomEdits) return
    const room = await readRoomState(cloud, document.id)
    if (room && editedSince(document.roomEdits, room.edits)) {
      throw new RevisionConflictError(document.id, document.baseRevisionId, null, 'live')
    }
  }

  async function summary(documentId: string): Promise<DocumentSummary> {
    return (await cloud.getDocument(documentId)).document
  }

  /**
   * Uploads the graph as a new revision on top of `baseRevisionId`. A stale base fails with
   * `RevisionConflictError` before anything replaces the server's revision.
   */
  async function upload(
    document: OpenDocument,
    target: { id: string; name: string; baseRevisionId: string | null }
  ): Promise<DocumentSummary> {
    const prepared = await prepareCloudDocument(await writeFigDocument(document.graph))
    try {
      return await saveCloudDocument({
        cloud,
        documentId: target.id,
        document: prepared,
        name: target.name,
        kind: document.kind,
        baseRevision: target.baseRevisionId,
        objectFetch: fetch
      })
    } catch (error) {
      if (error instanceof CloudAPIError && error.code === 'revision_conflict') {
        const current = await summary(target.id).catch(() => null)
        throw new RevisionConflictError(
          target.id,
          target.baseRevisionId,
          current?.currentRevisionId ?? null
        )
      }
      throw error
    }
  }

  /**
   * Names the saved revision in the version history and restores it, which is how Cloud moves a
   * document's live rooms onto a file: open tabs drop their room and load the saved file, and a
   * room saved earlier is not replayed over it.
   */
  async function publish(documentId: string, label: string) {
    const version = await cloud.saveDocumentVersion(documentId, { name: label, description: '' })
    const restored = await cloud.restoreDocumentVersion(documentId, version.id)
    return { document: restored.document, versionId: version.id }
  }

  return {
    cloud,
    link,
    listOpen: () => [...open.values()],

    get(documentId: string): OpenDocument {
      const document = open.get(documentId)
      if (!document) {
        throw new Error(`Document ${documentId} is not open; call cloud_open_document first`)
      }
      return document
    },

    async open(documentId: string, reload = false): Promise<OpenDocument> {
      const current = open.get(documentId)
      if (current && !reload) return current
      return load(await summary(documentId))
    },

    async create(workspaceId: string, name: string): Promise<OpenDocument> {
      const created = await cloud.createDocument(workspaceId, { name, kind: 'design' })
      const document = await load(created)
      // The first revision makes the document open in the browser right away.
      const saved = await upload(document, { id: created.id, name, baseRevisionId: null })
      document.baseRevisionId = saved.currentRevisionId
      return document
    },

    async save(
      documentId: string,
      options: {
        versionName?: string
        onConflict: 'fail' | 'copy' | 'overwrite'
        publish?: boolean
      }
    ): Promise<SaveOutcome> {
      const document = this.get(documentId)
      let target = { id: document.id, name: document.name, baseRevisionId: document.baseRevisionId }
      let saved: DocumentSummary
      try {
        await checkLiveEdits(document)
        saved = await upload(document, target)
      } catch (error) {
        if (!(error instanceof RevisionConflictError) || options.onConflict === 'fail') throw error
        if (options.onConflict === 'overwrite') {
          // Explicitly asked for: the newer revision stays in history as a checkpoint.
          const latest = error.currentRevisionId ?? (await summary(document.id)).currentRevisionId
          target = { ...target, baseRevisionId: latest }
        } else {
          const copy = await cloud.createDocument(document.workspaceId, {
            name: `${document.name} (agent copy)`,
            kind: document.kind
          })
          target = { id: copy.id, name: copy.name, baseRevisionId: null }
        }
        saved = await upload(document, target)
      }
      const uploaded = saved.currentRevisionId !== target.baseRevisionId
      let versionId: string | null = null
      let publishedToRooms = false
      if ((options.publish ?? config.publishToRooms) && (uploaded || options.versionName)) {
        const published = await publish(
          saved.id,
          options.versionName ?? `Agent save ${new Date().toISOString()}`
        )
        saved = published.document
        versionId = published.versionId
        publishedToRooms = true
      } else if (options.versionName) {
        versionId = (
          await cloud.saveDocumentVersion(saved.id, { name: options.versionName, description: '' })
        ).id
      }
      if (saved.id !== document.id) {
        // The edits now live in the copy; the agent goes on there.
        open.delete(document.id)
        document.id = saved.id
        document.name = saved.name
        open.set(saved.id, document)
      }
      document.baseRevisionId = saved.currentRevisionId
      document.unsavedEdits = 0
      // A published save starts the document's room over, empty of anyone's edits.
      document.roomEdits = publishedToRooms
        ? new Map()
        : ((await readRoomState(cloud, saved.id))?.edits ?? document.roomEdits)
      return {
        document: saved,
        revisionId: saved.currentRevisionId,
        uploaded,
        publishedToRooms,
        versionId,
        link: link(saved.id)
      }
    },

    close(documentId: string, unsaved: 'fail' | 'discard'): void {
      const document = this.get(documentId)
      if (document.unsavedEdits > 0 && unsaved === 'fail') {
        throw new Error(
          `Document ${documentId} has ${document.unsavedEdits} unsaved edits; save it or close with unsaved="discard"`
        )
      }
      open.delete(documentId)
    }
  }
}

export type DocumentStore = ReturnType<typeof createDocumentStore>
