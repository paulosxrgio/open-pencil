# @open-pencil/cloud-mcp

A private MCP server, over stdio, that works on OpenPencil Cloud documents with **no editor open**.
It downloads a document's current revision through the Cloud API, brings it up to the document's
live room as an editor tab does, runs Core's design tools on it headlessly (the same tools the
official MCP server and the CLI run), and saves it back as a new revision.

- Authentication: a Cloud personal access token (`opc_…`), read from `OPENPENCIL_CLOUD_TOKEN_FILE`
  or `OPENPENCIL_CLOUD_TOKEN`, sent only over HTTPS (or plain HTTP to `127.0.0.1`).
- Saves name the revision they build on: a newer revision on the server, or edits made live in a
  browser since the agent opened the document, refuse the save with a conflict instead of
  overwriting (`on_conflict: "copy" | "overwrite"` to choose otherwise).
- A save restarts the document's live room on the saved file (named version + restore, the Cloud's
  own mechanism), so tabs that have it open show the agent's work without reloading.
- `eval` and the web/stock-photo search tools are not exposed; files are written only inside
  `OPENPENCIL_CLOUD_MCP_EXPORT_DIR`, never through links that lead out.
- Every call is logged as a JSON line on stderr (and to `OPENPENCIL_CLOUD_MCP_LOG`), without
  arguments or the token.

```sh
bun install && bun run build:packages     # once per checkout
packages/cloud-mcp/bin/openpencil-cloud-mcp --help
```

Tests: `bun test packages/cloud-mcp/tests` (unit) and `bun packages/cloud-mcp/scripts/scenario.ts run`
(end-to-end against a real Cloud server; see the script's header).

Setup for Claude Code, the tool list, and the agent workflow are in
[`docs/openpencil-self-hosted/`](../../docs/openpencil-self-hosted/).
