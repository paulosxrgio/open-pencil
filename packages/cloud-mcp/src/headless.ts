import type { SkiaRenderer } from '@open-pencil/core/canvas'
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import { FigmaAPI, flushPendingComponentSync } from '@open-pencil/core/figma-api'
import { BUILTIN_IO_FORMATS, IORegistry } from '@open-pencil/core/io'
import {
  figThumbnailPageId,
  pendingFigPageOfNode,
  populateAllFigPages,
  populateFigPage
} from '@open-pencil/core/io/formats/fig'
import {
  createCanvasKitRasterCodec,
  headlessRenderNodes,
  headlessRenderer
} from '@open-pencil/core/io/formats/raster'
import {
  computeAllLayouts,
  installTextMeasurer,
  sizeAutoResizingText
} from '@open-pencil/core/layout'
import { installTextInkMeasurer, prepareGraphFonts } from '@open-pencil/core/text'
import { SceneGraph } from '@open-pencil/scene-graph'
import { collectSceneMutation } from '@open-pencil/scene-graph/mutation-impact'

// The same document I/O the CLI runs headlessly; a Cloud revision is a `.fig`.
const io = new IORegistry([...BUILTIN_IO_FORMATS])

let measurer: Promise<SkiaRenderer> | null = null

/** CanvasKit text and ink measurement, installed once per process, as the CLI does. */
function textMeasurer(): Promise<SkiaRenderer> {
  measurer ??= (async () => {
    const renderer = await headlessRenderer()
    installTextMeasurer((node, maxWidth) => renderer.measureTextNode(node, maxWidth))
    installTextInkMeasurer((node) => renderer.measureTextInk(node))
    return renderer
  })().catch((error: unknown) => {
    measurer = null
    throw error
  })
  return measurer
}

/** A Cloud revision's file as a graph with every page loaded and laid out. */
export async function readFigDocument(bytes: Uint8Array, name: string): Promise<SceneGraph> {
  const { graph } = await io.readDocument({ name: `${name}.fig`, data: bytes })
  populateAllFigPages(graph)
  graph.applyDerivedLayoutDuring(() => computeAllLayouts(graph))
  await textMeasurer()
  await prepareGraphFonts(
    graph,
    graph.getPages().map((page) => page.id)
  )
  return graph
}

/** Lays out every page again and loads the fonts its text uses, after the graph took a room's copy. */
export async function relayoutDocument(graph: SceneGraph): Promise<void> {
  graph.applyDerivedLayoutDuring(() => computeAllLayouts(graph))
  await prepareGraphFonts(
    graph,
    graph.getPages().map((page) => page.id)
  )
}

/** A new document: one empty page, as the editor creates. */
export function emptyDocument(): SceneGraph {
  return new SceneGraph()
}

/** The graph as a `.fig`, with the thumbnail the editor's saves carry. */
export async function writeFigDocument(graph: SceneGraph): Promise<Uint8Array> {
  const cover = figThumbnailPageId(graph.getPages())
  if (cover && populateFigPage(graph, cover)) await prepareGraphFonts(graph, [cover])
  const result = await io.writeDocument('fig', graph, { renderThumbnail: true })
  // `.fig` is binary; a text format would come back as a string.
  if (typeof result.data === 'string') throw new Error('The .fig writer returned text')
  return result.data
}

/** A Figma API over the graph with CanvasKit export, as tools expect from the editor. */
export async function createHeadlessFigma(graph: SceneGraph): Promise<FigmaAPI> {
  const figma = new FigmaAPI(graph, {
    loadPage: async (id) => {
      if (populateFigPage(graph, id)) await prepareGraphFonts(graph, [id])
    },
    pageOfNode: (id) => pendingFigPageOfNode(graph, id)
  })
  const renderer = await textMeasurer()
  // The process's one renderer caches paths by layer id, which another document's layers share.
  renderer.nodePaths.clear()
  renderer.invalidateAllPictures()
  figma.setRenderer(renderer)
  figma.exportImage = (nodeIds, options) =>
    headlessRenderNodes(graph, options.pageId ?? figma.currentPageId, nodeIds, options)
  figma.rasterCodec = createCanvasKitRasterCodec(await getCanvasKit())
  return figma
}

/**
 * Runs an edit as the editor commits one: instances follow the components it changed, and text it
 * touched is measured in its fonts.
 */
export async function editDocument<T>(graph: SceneGraph, edit: () => T | Promise<T>): Promise<T> {
  const { result, impact } = await collectSceneMutation(graph, async () => {
    const value = await edit()
    flushPendingComponentSync(graph)
    return value
  })
  const textIds = [...impact.changedNodeIds].filter((id) => graph.getNode(id)?.type === 'TEXT')
  if (textIds.length > 0) {
    await prepareGraphFonts(graph, textIds)
    for (const id of textIds) sizeAutoResizingText(graph, id)
  }
  return result
}
