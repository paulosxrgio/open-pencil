/* oxlint-disable typescript/no-explicit-any, no-console -- an end-to-end driver reads loose tool JSON and reports to the terminal */
// A small MCP client over stdio for driving the server from scripts: `call(name, args)` returns
// the parsed JSON of a text result, or the image content of an image result.
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'

export type Called = {
  json?: any
  image?: { data: string; mimeType: string }
  isError: boolean
  raw: unknown
}

export async function connect(env: Record<string, string>) {
  const transport = new StdioClientTransport({
    command: 'bun',
    args: [new URL('../src/stdio.ts', import.meta.url).pathname],
    env: { ...process.env, ...env } as Record<string, string>,
    stderr: 'pipe'
  })
  const client = new Client({ name: 'cloud-mcp-scenario', version: '1' })
  await client.connect(transport)
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<Called> => {
    const result = (await client.callTool({ name, arguments: args })) as any
    const first = result.content?.[0]
    const out: Called = { isError: Boolean(result.isError), raw: result }
    if (first?.type === 'text') {
      try {
        out.json = JSON.parse(first.text)
      } catch {
        out.json = first.text
      }
    } else if (first?.type === 'image') out.image = { data: first.data, mimeType: first.mimeType }
    return out
  }
  return { client, call, close: () => client.close() }
}
