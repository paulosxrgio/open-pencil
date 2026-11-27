import { Awareness } from 'y-protocols/awareness'
import * as Y from 'yjs'

import {
  cloudRoomImages,
  cloudTicketRelayJoin,
  type CloudAPIClient
} from '@open-pencil/cloud/client'
import {
  connectCollabRoom,
  openCollabRoom,
  RELAY_SERVER_PEER,
  trackRoomSaves,
  type CollabRoomConnection,
  type EditCounts,
  type RoomEditor
} from '@open-pencil/collab'
import type { FigmaAPI } from '@open-pencil/core/figma-api'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { DEADLINE_MS, SECOND_MS, untilAborted } from '@open-pencil/std/timing'

type RoomClient = Pick<
  CloudAPIClient,
  'getCollaborationTicket' | 'requestImageUploads' | 'commitImageUploads' | 'getImageLinks'
>

/** What a document's live room holds beyond its stored revisions. */
export type RoomState = {
  /** Edits each client of the room made to the document, as the room counts them. */
  edits: EditCounts
  /** Whether the room holds edits no stored revision has yet. */
  unsavedEdits: boolean
  /** Editor tabs in the room now, not counting the relay. */
  peers: number
}

/**
 * How often a peer asks the relay for the room again until it answers: the relay may still be
 * loading the room when the first request arrives right after its welcome.
 */
const SYNC_RETRY_MS = SECOND_MS

/** Resolves once the relay sent the room, asking again until it does, within the deadline. */
async function syncedWithRelay(connection: CollabRoomConnection, ydoc: Y.Doc): Promise<void> {
  let retry: ReturnType<typeof setInterval> | undefined
  try {
    await untilAborted(
      new Promise<void>((resolve) => {
        connection.onSynced((peer) => {
          if (peer === RELAY_SERVER_PEER) resolve()
        })
        retry = setInterval(
          () => connection.sendSyncStep1(Y.encodeStateVector(ydoc), RELAY_SERVER_PEER),
          SYNC_RETRY_MS
        )
      }),
      AbortSignal.timeout(DEADLINE_MS.request)
    )
  } finally {
    clearInterval(retry)
  }
}

async function relayJoin(cloud: RoomClient, documentId: string) {
  const ticket = await cloud.getCollaborationTicket(documentId)
  if (ticket.provider !== 'relay' || !ticket.serverURL) return null
  return {
    ticket,
    join: cloudTicketRelayJoin(ticket.serverURL, ticket, () =>
      cloud.getCollaborationTicket(documentId)
    )
  }
}

/**
 * Reads the document's live room without joining it: no presence and nothing written, only the
 * relay's copy. The room records the edits each client made and those a stored revision holds
 * (`trackRoomSaves`), which tells edits that live only in the room from saved ones. Null when the
 * deployment has no relay or it did not answer in time.
 */
export async function readRoomState(
  cloud: RoomClient,
  documentId: string
): Promise<RoomState | null> {
  const relay = await relayJoin(cloud, documentId)
  if (!relay) return null
  const ydoc = new Y.Doc()
  const awareness = new Awareness(ydoc)
  awareness.setLocalState(null)
  const peers = new Set<string>()
  const connection = connectCollabRoom({
    roomId: relay.ticket.roomId,
    ydoc,
    awareness,
    updatePeersList: () => undefined,
    joinRoom: relay.join
  })
  connection.room.onPeerJoin((peer) => peers.add(peer))
  connection.onPeerLeave((peer) => peers.delete(peer))
  try {
    await syncedWithRelay(connection, ydoc)
    const saves = trackRoomSaves(ydoc, [])
    peers.delete(RELAY_SERVER_PEER)
    return { edits: saves.counts(), unsavedEdits: saves.unsaved(), peers: peers.size }
  } catch {
    return null
  } finally {
    awareness.destroy()
    await connection.room.leave()
    ydoc.destroy()
  }
}

/** Whether `after` counts an edit `before` did not: someone edited the room in between. */
export function editedSince(before: EditCounts, after: EditCounts): boolean {
  return [...after].some(([client, count]) => count > (before.get(client) ?? 0))
}

/**
 * A headless graph as a room sees an editor: read-only, so it takes the room's changes and sends
 * none, as the app's embeds do (`src/app/embed/editor.ts`).
 */
function headlessRoomEditor(graph: SceneGraph, figma: FigmaAPI, name: string): RoomEditor {
  return {
    graph,
    isReadOnly: () => true,
    onEditorEvent: () => () => undefined,
    requestRender: () => undefined,
    refreshVariables: () => undefined,
    refreshDocumentSettings: () => undefined,
    adoptChanges: (apply) => apply(),
    get currentPageId() {
      return figma.currentPageId
    },
    switchPage: async (pageId) => {
      figma.currentPage = figma.wrapNode(pageId)
    },
    documentName: name,
    setDocumentName: () => undefined,
    onDocumentRenamed: () => () => undefined
  }
}

/**
 * Brings a graph loaded from the stored revision up to the document's live room, as a tab that
 * opens a Cloud document does: when the room holds the document, the graph takes the room's copy,
 * including edits a tab made that no revision holds yet. Returns the room's edit counts, which a
 * later save compares against, or null without a relay room.
 */
export async function followLiveRoom(
  cloud: RoomClient,
  documentId: string,
  graph: SceneGraph,
  figma: FigmaAPI,
  name: string
): Promise<RoomState | null> {
  const relay = await relayJoin(cloud, documentId)
  if (!relay) return null
  const room = openCollabRoom({
    roomId: relay.ticket.roomId,
    editor: headlessRoomEditor(graph, figma, name),
    joinRoom: relay.join,
    holdsDocument: true,
    images: {
      store: cloudRoomImages({
        client: cloud,
        documentId,
        canStore: false,
        objectFetch: (input, init) => fetch(input, init)
      }),
      owner: graph
    },
    commentsOnServer: true,
    presence: false,
    report: () => undefined
  })
  const peers = new Set<string>()
  room.connection.room.onPeerJoin((peer) => peers.add(peer))
  room.connection.onPeerLeave((peer) => peers.delete(peer))
  try {
    await syncedWithRelay(room.connection, room.ydoc)
    peers.delete(RELAY_SERVER_PEER)
    return { edits: room.saves.counts(), unsavedEdits: room.saves.unsaved(), peers: peers.size }
  } catch {
    return null
  } finally {
    room.dispose()
  }
}
