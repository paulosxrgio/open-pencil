/* oxlint-disable typescript/no-explicit-any, no-console -- an end-to-end driver reads loose tool JSON and reports to the terminal */
// The end-to-end check of the Cloud MCP server against a real Cloud deployment, through real MCP
// clients over stdio. It only creates its own workspace and documents; it never touches others.
//
//   bun packages/cloud-mcp/scripts/scenario.ts run              # create, edit, render, export, save,
//                                                               # reopen, verify, and test conflicts
//   bun packages/cloud-mcp/scripts/scenario.ts verify <doc-id>  # after restarting services
//
// Environment: OPENPENCIL_CLOUD_URL, OPENPENCIL_CLOUD_TOKEN_FILE, optional OPENPENCIL_CLOUD_PUBLIC_URL,
// and SCENARIO_OUT, the folder that receives renders, the exported SVG, and report.json.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { toUint8Array } from 'js-base64'

import { connect, type Called } from './client'

const out = resolve(process.env.SCENARIO_OUT ?? 'scratch/scenario')
mkdirSync(out, { recursive: true })
const env = {
  OPENPENCIL_CLOUD_URL: process.env.OPENPENCIL_CLOUD_URL ?? '',
  OPENPENCIL_CLOUD_TOKEN_FILE: process.env.OPENPENCIL_CLOUD_TOKEN_FILE ?? '',
  ...(process.env.OPENPENCIL_CLOUD_PUBLIC_URL
    ? { OPENPENCIL_CLOUD_PUBLIC_URL: process.env.OPENPENCIL_CLOUD_PUBLIC_URL }
    : {}),
  OPENPENCIL_CLOUD_MCP_EXPORT_DIR: out
}

const WORKSPACE = 'Logo Architect'
const DOCUMENT = 'Logo Architect Test'
const checks: { step: string; ok: boolean; detail?: unknown }[] = []

function check(step: string, ok: boolean, detail?: unknown) {
  checks.push({ step, ok, detail })
  console.log(
    `${ok ? 'PASS' : 'FAIL'}  ${step}${detail === undefined ? '' : `  ${JSON.stringify(detail).slice(0, 300)}`}`
  )
}

function must(result: Called, step: string): any {
  if (result.isError) {
    check(step, false, result.json)
    throw new Error(`${step} failed: ${JSON.stringify(result.json)}`)
  }
  return result.json
}

/** Three concepts, each on a light and a dark board, drawn with editable vector paths. */
function conceptBoards(): string {
  const concepts = [
    {
      key: 'A',
      title: 'Monogram',
      // A geometric "A" monogram: two strokes and a crossbar as one closed path.
      mark: `<Vector name="Mark A" w={120} h={120} d="M60 8 L112 112 L88 112 L77 88 L43 88 L32 112 L8 112 Z M51 68 L69 68 L60 46 Z" fillRule="evenodd" bg={ink} />`
    },
    {
      key: 'B',
      title: 'Orbit',
      mark: `<Frame name="Mark B" w={120} h={120}><Ellipse name="Orbit outer" x={0} y={20} w={120} h={80} bg={ink} /><Ellipse name="Orbit inner" x={30} y={35} w={60} h={50} bg={accent} /></Frame>`
    },
    {
      key: 'C',
      title: 'Leaf',
      mark: `<Vector name="Mark C" w={120} h={120} d="M60 6 C100 30 112 70 60 114 C8 70 20 30 60 6 Z M60 26 L60 100" bg={accent} />`
    }
  ]
  const board = (
    concept: (typeof concepts)[number],
    theme: 'Light' | 'Dark',
    index: number,
    row: number
  ) => `
    <Frame name="Concept ${concept.key} — ${theme}" x={${index * 360}} y={${row * 360}} w={320} h={320} flex="col" items="center" justify="center" gap={20} bg="${theme === 'Light' ? '#FFFFFF' : '#111318'}" rounded={16}>
      {(() => { const ink = "${theme === 'Light' ? '#111318' : '#F5F5F0'}"; const accent = "${theme === 'Light' ? '#2F6BFF' : '#7FA6FF'}"; return ${concept.mark} })()}
      <Text name="Wordmark ${concept.key}" size={28} weight="bold" color="${theme === 'Light' ? '#111318' : '#F5F5F0'}">${concept.title}</Text>
    </Frame>`
  return `<Frame name="Boards" w={1080} h={720}>${concepts
    .map((concept, index) => board(concept, 'Light', index, 0) + board(concept, 'Dark', index, 1))
    .join('')}</Frame>`
}

const SVG_FROM_ENGINE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100"><g id="engine-mark"><circle id="dot" cx="30" cy="50" r="18" fill="#FF5A36"/><path id="wave" d="M50 70 Q65 30 80 50 T95 40" fill="none" stroke="#111318" stroke-width="8" stroke-linecap="round"/></g></svg>`

async function findOne(
  call: (n: string, a?: any) => Promise<Called>,
  document_id: string,
  name: string
) {
  const found = must(await call('find_nodes', { document_id, name }), `find "${name}"`)
  const list = Array.isArray(found) ? found : (found.nodes ?? found.results ?? [])
  return list.find((node: any) => node.name === name) ?? list[0]
}

async function run() {
  const a = await connect(env)
  const tools = await a.client.listTools()
  check('MCP server lists tools', tools.tools.length > 100, { count: tools.tools.length })
  check('eval is not exposed', !tools.tools.some((t) => t.name === 'eval'))
  must(await a.call('cloud_whoami'), 'whoami')

  const workspaces = must(await a.call('cloud_list_workspaces'), 'list workspaces')
  let workspace = (workspaces.workspaces ?? workspaces).find((w: any) => w.name === WORKSPACE)
  workspace ??= must(
    await a.call('cloud_create_workspace', { name: WORKSPACE }),
    'create workspace'
  )
  check('workspace ready', Boolean(workspace.id), { id: workspace.id })

  const created = must(
    await a.call('cloud_create_document', { workspace_id: workspace.id, name: DOCUMENT }),
    'create document'
  )
  const document_id: string = created.document_id
  check('document created with a first revision', Boolean(created.revision_id), {
    document_id,
    link: created.link
  })

  const listed = must(
    await a.call('cloud_list_documents', { workspace_id: workspace.id }),
    'list documents'
  )
  check(
    'document listed in workspace',
    listed.some((d: any) => d.id === document_id)
  )

  must(await a.call('render', { document_id, jsx: conceptBoards() }), 'render concept boards')
  const frames = must(
    await a.call('find_nodes', { document_id, type: 'FRAME', name: 'Concept' }),
    'find boards'
  )
  const boards = (Array.isArray(frames) ? frames : (frames.nodes ?? [])).filter((n: any) =>
    /^Concept [ABC] — (Light|Dark)$/.test(n.name)
  )
  check(
    'six boards (3 concepts × light/dark)',
    boards.length === 6,
    boards.map((n: any) => n.name)
  )

  // Boolean: unite the two orbit ellipses of the light board into one shape.
  const outer = await findOne(a.call, document_id, 'Orbit outer')
  const inner = await findOne(a.call, document_id, 'Orbit inner')
  const unite = await a.call('boolean', { document_id, op: 'subtract', ids: [outer.id, inner.id] })
  check('boolean subtract on orbit mark', !unite.isError, unite.json)

  // SVG from the Logo Engine, imported as editable layers on the Concept C light board.
  const boardC = boards.find((n: any) => n.name === 'Concept C — Light')
  const imported = await a.call('import_svg', {
    document_id,
    svg: SVG_FROM_ENGINE,
    name: 'Engine SVG',
    parent_id: boardC.id
  })
  check('import SVG as layers', !imported.isError, imported.json)

  // Path editing: read the monogram path and move its apex.
  const markA = await findOne(a.call, document_id, 'Mark A')
  const path = must(await a.call('get_path', { document_id, id: markA.id }), 'get path')
  check('read vector path', Boolean(path), JSON.stringify(path).slice(0, 120))
  const transformed = await a.call('transform_path', { document_id, id: markA.id, scale: 0.9 })
  check('transform vector path', !transformed.isError, transformed.json)

  // The modification the test asks for: recolour Concept A's dark board.
  const darkA = boards.find((n: any) => n.name === 'Concept A — Dark')
  must(await a.call('set_fill', { document_id, id: darkA.id, color: '#1B2A4A' }), 'modify a fill')
  check('modified Concept A — Dark fill to #1B2A4A', true)

  const component = await a.call('convert_to_components', { document_id, ids: [markA.id] })
  check('turn Mark A into a component', !component.isError, component.json)

  const font = await a.call('get_font_status', { document_id })
  check('font status readable', !font.isError, font.json)

  const render = await a.call('export_image', {
    document_id,
    ids: boards.map((n: any) => n.id),
    scale: 1
  })
  if (render.image) writeFileSync(join(out, 'boards.png'), toUint8Array(render.image.data))
  check('render boards for inspection (PNG returned as image)', Boolean(render.image), {
    bytes: render.image?.data.length
  })

  const svg = await a.call('export_svg', {
    document_id,
    ids: [boardC.id],
    path: 'concept-c-light.svg'
  })
  check('export SVG to the export folder', !svg.isError, svg.json)
  const pdf = await a.call('export_pdf', {
    document_id,
    ids: [darkA.id],
    path: 'concept-a-dark.pdf'
  })
  check('export PDF to the export folder', !pdf.isError, pdf.json)

  const saved = must(
    await a.call('cloud_save_document', {
      document_id,
      version_name: 'Logo Architect Test: three concepts'
    }),
    'save'
  )
  check(
    'saved as a new revision and published to open tabs',
    saved.uploaded && saved.published_to_open_tabs,
    saved
  )

  must(await a.call('cloud_close_document', { document_id }), 'close')
  const reopened = must(await a.call('cloud_open_document', { document_id }), 'reopen')
  check(
    'reopened at the saved revision',
    reopened.revision_id === saved.revision_id,
    reopened.revision_id
  )
  await verifyContent(a.call, document_id, 'after close/reopen')

  // Conflicts: a second client opens the same revision; the first saves; the second must not overwrite.
  const b = await connect(env)
  must(await b.call('cloud_open_document', { document_id }), 'second client opens')
  must(await a.call('set_fill', { document_id, id: boardC.id, color: '#FFF8EC' }), 'client A edits')
  const saveA = must(await a.call('cloud_save_document', { document_id }), 'client A saves')
  const boardCinB = await findOne(b.call, document_id, 'Concept C — Light')
  must(
    await b.call('set_fill', { document_id, id: boardCinB.id, color: '#00FF00' }),
    'client B edits'
  )
  const saveB = await b.call('cloud_save_document', { document_id })
  check(
    'stale save is refused with a conflict',
    saveB.isError && Boolean(saveB.json?.conflict),
    saveB.json
  )
  const copy = await b.call('cloud_save_document', { document_id, on_conflict: 'copy' })
  check(
    'conflicting edits kept as a copy',
    !copy.isError && copy.json.document_id !== document_id,
    copy.json
  )
  const reloaded = must(
    await b.call('cloud_open_document', { document_id, reload: true }),
    'client B reloads'
  )
  check('reload takes the newest revision', reloaded.revision_id === saveA.revision_id)
  await b.close()

  const versions = must(await a.call('cloud_list_versions', { document_id }), 'versions')
  check(
    'version history has the named save',
    JSON.stringify(versions).includes('Logo Architect Test: three concepts')
  )
  must(
    await a.call('cloud_export_document', { document_id, path: 'logo-architect-test.fig' }),
    'export .fig copy'
  )
  check('independent .fig copy written', true)
  await a.close()

  writeFileSync(
    join(out, 'document.json'),
    JSON.stringify({ document_id, link: created.link, copy: copy.json?.document_id }, null, 2)
  )
  return document_id
}

async function verifyContent(
  call: (n: string, a?: any) => Promise<Called>,
  document_id: string,
  when: string
) {
  const darkA = await findOne(call, document_id, 'Concept A — Dark')
  const node = must(await call('get_node', { document_id, id: darkA.id }), 'get node')
  const color = node.fills?.[0]?.color
  const hex = color
    ? '#' +
      [color.r, color.g, color.b]
        .map((c: number) =>
          Math.round(c * 255)
            .toString(16)
            .padStart(2, '0')
        )
        .join('')
        .toUpperCase()
    : null
  check(`fill change preserved ${when}`, hex === '#1B2A4A', hex)
  const engine = await findOne(call, document_id, 'Engine SVG')
  check(`imported SVG preserved ${when}`, Boolean(engine))
  const components = must(await call('list_components', { document_id }), 'list components')
  check(`component preserved ${when}`, JSON.stringify(components).includes('Mark A'))
}

async function verify(document_id: string) {
  const a = await connect(env)
  must(await a.call('cloud_open_document', { document_id }), 'open after restart')
  await verifyContent(a.call, document_id, 'after service restart')
  const render = await a.call('export_image', {
    document_id,
    ids: [(await findOne(a.call, document_id, 'Boards')).id],
    scale: 0.5
  })
  if (render.image) writeFileSync(join(out, 'after-restart.png'), toUint8Array(render.image.data))
  check('renders after restart', Boolean(render.image))
  await a.close()
}

const [mode, id] = process.argv.slice(2)
try {
  if (mode === 'verify' && id) await verify(id)
  else await run()
} finally {
  writeFileSync(join(out, `report-${mode ?? 'run'}.json`), JSON.stringify(checks, null, 2))
  const failed = checks.filter((c) => !c.ok)
  console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`)
  if (failed.length) process.exitCode = 1
}
