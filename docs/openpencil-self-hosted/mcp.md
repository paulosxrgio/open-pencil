# Servidor MCP `openpencil-cloud` para o Claude Code

Servidor MCP local (stdio) que trabalha nos documentos do OpenPencil Cloud **sem nenhum editor
aberto**. Código em `packages/cloud-mcp/`.

## Como funciona, e diferenças para o MCP oficial

| | MCP oficial `@open-pencil/mcp` | Ponte `openpencil-cloud` |
| --- | --- | --- |
| Transporte | stdio, ou Streamable HTTP local | stdio |
| Onde edita | o app aberto (desktop ou aba) por socket/HTTP local | documentos do Cloud, numa cópia headless |
| Precisa de editor aberto | sim | **não** |
| Acesso ao Cloud | só o que está aberto no app | API do Cloud com token pessoal |
| Ferramentas de design | as do Core | as mesmas do Core (mesmos nomes e argumentos) |
| Persistência | `save_document` grava `.fig` local | `cloud_save_document` grava revisão no Cloud |

O MCP oficial não alcança a instalação online por si só: ele fala com um app aberto na mesma
máquina. A ponte reutiliza o que já existe:

- o cliente oficial do Cloud (`@open-pencil/cloud/client`): download, upload e controle de revisão;
- a sala de colaboração oficial (`@open-pencil/collab`): leitura do estado ao vivo, como faz um
  embed;
- as ferramentas do Core, executadas headless como no CLI.

Ciclo de um documento:

1. **Abrir**: baixa a revisão atual e lê a sala ao vivo, só leitura e sem presença. Se alguém
   editou no navegador e a edição ainda não virou revisão, o agente já recebe essa edição.
2. **Editar**: as ferramentas mudam a cópia local; nada vai ao servidor ainda.
3. **Salvar**: o servidor recusa com conflito se outra pessoa salvou uma revisão nova ou editou
   ao vivo desde a abertura. Sem conflito, grava a revisão e reinicia a sala do documento (versão
   nomeada + restauração, o mecanismo do próprio Cloud). Abas abertas mostram o resultado sem
   recarregar.

## Instalação na sua máquina (todas as sessões e projetos)

Pré-requisitos: Git e Bun (https://bun.sh).

```bash
git clone https://github.com/paulosxrgio/open-pencil ~/open-pencil
```

```bash
cd ~/open-pencil && bun install && bun run build:packages
```

Guarde o token do passo 12 de [setup.md](setup.md) num arquivo legível só por você, sem colá-lo
em configurações:

```bash
mkdir -p ~/.config/openpencil && chmod 700 ~/.config/openpencil
```

```bash
read -rs TOKEN && printf %s "$TOKEN" > ~/.config/openpencil/cloud-token && chmod 600 ~/.config/openpencil/cloud-token && unset TOKEN
```

Registre o servidor com escopo **user**. Isso adiciona só esta entrada e não altera nem remove os
outros servidores MCP:

```bash
claude mcp add --scope user openpencil-cloud \
  --env OPENPENCIL_CLOUD_URL=https://openpencil-cloud.<SUBDOMINIO>.workers.dev \
  --env OPENPENCIL_CLOUD_PUBLIC_URL=https://openpencil-studio.vercel.app \
  --env OPENPENCIL_CLOUD_TOKEN_FILE=$HOME/.config/openpencil/cloud-token \
  --env OPENPENCIL_CLOUD_MCP_EXPORT_DIR=$HOME/OpenPencil/exports \
  --env OPENPENCIL_CLOUD_MCP_LOG=$HOME/.config/openpencil/mcp.log \
  -- $HOME/open-pencil/packages/cloud-mcp/bin/openpencil-cloud-mcp
```

```bash
claude mcp list
```

`OPENPENCIL_CLOUD_URL` é o endereço do Worker: a ponte fala direto com ele, sem passar pela
Vercel. `OPENPENCIL_CLOUD_PUBLIC_URL` é usado só nos links entregues a você.

Para o Claude Code não pedir confirmação a cada ferramenta desse servidor, adicione em
`~/.claude/settings.json` (mesclando com o que já existe):

```json
{ "permissions": { "allow": ["mcp__openpencil-cloud__*"] } }
```

### Skill oficial

```bash
npx skills add open-pencil/open-pencil
```

A skill ensina o JSX de design do OpenPencil (`render`) e o fluxo das ferramentas. As instruções
dela sobre abrir arquivos `.fig` locais valem para o MCP oficial; com a ponte, use as ferramentas
`cloud_*` para abrir e salvar.

## Sessões na nuvem (claude.ai/code)

1. Adicione o repositório `paulosxrgio/open-pencil` ao ambiente.
2. Coloque no script de setup do ambiente: `cd open-pencil && bun install && bun run build:packages`.
3. Libere na rede do ambiente os hosts `openpencil-cloud.<SUBDOMINIO>.workers.dev` e
   `<ACCOUNT_ID>.r2.cloudflarestorage.com`.
4. Cadastre o token como credencial de rede desse host do Worker, no cabeçalho `Authorization:
   Bearer`. O proxy da sessão injeta o token, que nunca fica em arquivo.
5. Use `OPENPENCIL_CLOUD_TOKEN=opc_proxy` como valor fictício.

## Autenticação e segurança

- Token pessoal do Cloud (`opc_…`), com escopo `documents:read/write` da sua conta. Ele vale só
  para os workspaces e documentos que a conta alcança e não abre administração nem a página da
  conta.
- Enviado só por HTTPS. A ponte se recusa a iniciar com `http://`, exceto para `127.0.0.1`.
- Um token por máquina/agente; revogue em *Conta → Tokens de acesso*.
- Fora da ponte: `eval` (execução arbitrária) e as buscas em serviços de terceiros.
- Arquivos só dentro de `OPENPENCIL_CLOUD_MCP_EXPORT_DIR`. `..`, caminhos absolutos e links
  simbólicos que saem da pasta são recusados. Sem essa variável, nada é gravado em disco.
- Cada chamada gera uma linha JSON (ferramenta, documento, resultado, duração), sem argumentos e
  sem token.

## Reconectar

| Sintoma | O que fazer |
| --- | --- |
| `The access token was refused` | Token expirado ou revogado: crie outro e regrave `~/.config/openpencil/cloud-token`. |
| Ferramentas `openpencil-cloud` sumiram | `claude mcp list`; depois de atualizar o fork, rode `bun install && bun run build:packages`. |
| `Cannot find module '@open-pencil/…'` | Falta `bun run build:packages` no checkout. |
| Conflito ao salvar | Esperado quando alguém mudou o documento: `cloud_open_document` com `reload: true`, reaplicar, salvar. |
| Servidor fora do ar | Abra o endereço da Vercel; veja *Actions → Check self-hosted Cloud* e os logs do Worker. |

## Exemplos de uso

```text
Use o servidor openpencil-cloud: crie no workspace "Clientes" um documento "Padaria Sol — logo",
desenhe três conceitos em pranchas claras e escuras, me mostre uma renderização e salve.
```

```text
Abra o documento <id> no openpencil-cloud, troque o azul da marca por #1E40AF em todas as
pranchas, exporte o SVG final da prancha "Conceito B — Claro" para logos/padaria-sol.svg e me dê
o link.
```

## Validação

Executado contra um Cloud real (Node + PostgreSQL 16 + S3), atrás de um proxy que imita a Vercel:

- `scripts/scenario.ts run`: 26/26 verificações.
  - workspace, documento, três conceitos em seis pranchas (claro/escuro), paths editáveis,
    booleana, importação SVG, transformação de path, mudança de cor, componente, fontes;
  - renderização PNG, exportação SVG e PDF, gravação com versão nomeada;
  - fechar/reabrir preservando tudo, conflito de revisão recusado e salvo como cópia, recarga,
    histórico de versões, cópia `.fig` independente.
- `scenario.ts verify` depois de reiniciar o Cloud e o PostgreSQL: 4/4.
- Depois de restaurar do backup (banco descartado, bucket vazio): 4/4.
- No navegador, ao vivo:
  - a gravação do agente apareceu na aba aberta sem recarregar;
  - uma exclusão feita no navegador e ainda sem revisão foi vista pelo agente;
  - uma edição ao vivo feita depois da abertura pelo agente bloqueou a gravação dele (conflito
    `live`) e, depois da recarga, as duas mudanças ficaram preservadas.
- Testes unitários: `bun test packages/cloud-mcp/tests` (configuração, pasta de exportação,
  detecção de edições ao vivo).

Para repetir contra a produção (cria só o workspace "Logo Architect" e os documentos dele):

```bash
OPENPENCIL_CLOUD_URL=https://openpencil-cloud.<SUBDOMINIO>.workers.dev \
OPENPENCIL_CLOUD_PUBLIC_URL=https://openpencil-studio.vercel.app \
OPENPENCIL_CLOUD_TOKEN_FILE=$HOME/.config/openpencil/cloud-token \
SCENARIO_OUT=$HOME/OpenPencil/scenario \
bun packages/cloud-mcp/scripts/scenario.ts run
```

## Ferramentas (115)

As 12 `cloud_*` são da ponte. As demais são as ferramentas de design do Core, com os mesmos
argumentos do MCP oficial, mais `document_id` (obrigatório) e `page_id` (opcional).
`export_svg`, `export_image` e `export_pdf` aceitam `path`, relativo à pasta de exportação.

| Ferramenta | Efeito | Descrição |
| --- | --- | --- |
| `cloud_whoami` | leitura | The Cloud account this server works as, and the server it reaches. |
| `cloud_list_workspaces` | leitura | List the workspaces the account belongs to. |
| `cloud_create_workspace` | escrita | Create a workspace, for example one per client or brand project. |
| `cloud_list_documents` | leitura | List the documents in a workspace, with links to open them in a browser. |
| `cloud_create_document` | escrita | Create a design document in a workspace, save its first (empty) revision, and open it here. |
| `cloud_open_document` | leitura | Download a Cloud document's current revision and open it for editing here. |
| `cloud_list_open_documents` | leitura | List the documents open in this server, with unsaved edit counts. |
| `cloud_save_document` | escrita | Upload the open document as a new revision. |
| `cloud_close_document` | leitura | Close a document open here. |
| `cloud_document_link` | leitura | The address that opens a document in the browser editor. |
| `cloud_list_versions` | leitura | List a document's version history, newest first. |
| `cloud_export_document` | leitura | Write the open document as a .fig file (with unsaved edits) into the export folder, for an independent copy. |
| `get_selection` | leitura | Get the selected nodes: the place to start when the user points at layers. |
| `get_node` | leitura | Get detailed properties of a node by ID. |
| `find_nodes` | leitura | Find nodes by name pattern and/or type. |
| `get_jsx` | leitura | Get JSX representation of a node and its children. |
| `render` | escrita | Render JSX to design nodes. |
| `update_node` | escrita | Update properties of an existing node: position, size, rotation, opacity, corner radius, visibility, lock, name, text, font. |
| `set_layout` | escrita | Set auto-layout (flexbox) on a frame. |
| `set_layout_child` | escrita | Configure auto-layout child: sizing (FIXED/HUG/FILL), grow, alignment, absolute positioning. |
| `set_radius` | escrita | Set corner radius. |
| `set_fill` | escrita | Set fill on a node. |
| `set_stroke` | escrita | Set the stroke (border) of a node. |
| `set_text` | escrita | Set text content of a text node. |
| `set_text_properties` | escrita | Set text layout properties: alignment, auto-resize, text case, decoration, truncation. |
| `delete_nodes` | escrita | Delete nodes by ID. |
| `reparent_node` | escrita | Move a node into a different parent. |
| `batch_update` | escrita | Execute multiple modifications in one call, all or nothing: if any operation names a missing node or an invalid prop, nothing changes. |
| `describe` | leitura | Semantic description of one or more nodes. |
| `diff_nodes` | leitura | Patch that turns one node tree into another, as JSX attribute changes per node plus moved, added, and removed children. |
| `diff_pixels` | leitura | Pixel diff between two rendered nodes. |
| `zoom_to_fit` | leitura | Scroll and zoom the view so the given layers fit in it, zooming in no further than 100%. |
| `get_page_tree` | leitura | Get the node tree of the current page. |
| `get_current_page` | leitura | Get the current page name and ID. |
| `list_pages` | leitura | List all pages in the document. |
| `set_selection` | leitura | Select one or more nodes by ID. |
| `query_nodes` | leitura | Query nodes using XPath selectors. |
| `list_components` | leitura | List reusable components from the document and enabled component libraries, optionally filtered by name. |
| `list_libraries` | leitura | List available published component libraries. |
| `insert_library_component` | escrita | Insert a reusable component from an enabled library by stable library and asset identity. |
| `switch_page` | leitura | Switch to a different page by name or ID. |
| `get_bounds` | leitura | Get a node's absolute bounding box, or without an ID the box around everything on the current page. |
| `list_comments` | leitura | Read the comments people left on the canvas, oldest first: each thread with its text, author, page, the layer it is pinned to, its position, replies, and whether it is resolved. |
| `add_comment` | escrita | Leave a comment on the canvas, as a person does with the Comment tool: pinned on a layer by ID, which it then follows, or at x, y on a page. |
| `reply_to_comment` | escrita | Answer a comment thread by ID from list_comments, for example to say what you changed. |
| `resolve_comment` | escrita | Mark a comment thread by ID as resolved once its feedback is addressed, which hides it from the canvas and the open list; pass resolved: false to reopen it. |
| `list_statuses` | leitura | Read the document’s statuses, such as Draft, In review or Ready for dev, and the layers that show one: sections, frames, components and instances, with their page. |
| `set_status` | escrita | Give a section, frame, component or instance one of the document’s statuses by name, as list_statuses lists them, or clear its status with null. |
| `get_font_status` | leitura | Report whether fonts used on the current page are faithfully available. |
| `list_available_fonts` | leitura | List font families the host can render: installed, bundled, and online families. |
| `create_shape` | escrita | Create a shape on the canvas. |
| `search_icons` | leitura | Search Iconify for icons by keyword. |
| `insert_icon` | escrita | Insert one or more vector icons onto the canvas. |
| `get_icons` | leitura | Pre-fetch icons from Iconify into cache. |
| `combine_as_variants` | escrita | Combine components sharing a parent into a component set (variant set). |
| `create_instance` | escrita | Create an instance of a component. |
| `expose_instance_swap` | escrita | Expose nested instances as an instance-swap slot on their component. |
| `create_slot` | escrita | Make a frame inside a main component a slot, as Create slot does: instances can then hold their own content in it, and a behaviour can bind it as a part. |
| `get_behaviour` | leitura | Read the behaviour of a main component, component set, or variant by property and slot names, with the required values and parts still missing. |
| `set_behaviour` | escrita | Make a main component or set behave as a Reka UI control in preview and code, by its own property and slot names: e.g. |
| `create_page` | escrita | Create a new page. |
| `create_vector` | escrita | Create a vector node from SVG path data or a VectorNetwork. |
| `create_slice` | escrita | Create a slice (export region) on the canvas. |
| `create_connector` | escrita | Create a FigJam-style connector between two layers, or from or to a point on the page; it follows the layers it joins and is deleted with them. |
| `import_svg` | escrita | Import SVG markup as editable layers, as pasting it into Figma does: a frame (a group without width, height, or viewBox) with a group per <g>, a vector per shape, a text per <text>, named by id, and mask groups for clipping. |
| `import_mermaid` | escrita | Import a Mermaid flowchart (`flowchart` or `graph`) as FigJam layers laid out without overlaps: nodes as shapes with text, subgraphs as sections, edges as elbowed connectors with their arrowheads, line style, and label. |
| `set_effects` | escrita | Set effects on a node (drop shadow, inner shadow, blur). |
| `set_font` | escrita | Set font properties of a text node. |
| `set_constraints` | escrita | Set resize constraints for a node within its parent. |
| `set_size_limits` | escrita | Set min/max width and height constraints on a node. |
| `set_text_range` | escrita | Set font properties for a text range. |
| `set_blend_mode` | escrita | Set blend mode of a node. |
| `set_image_fill` | escrita | Set an image fill on a node from Base64-encoded image data or a data URL. |
| `clone_nodes` | escrita | Clone (duplicate) nodes, each beside its original. |
| `group_nodes` | escrita | Group selected nodes. |
| `ungroup_nodes` | escrita | Ungroup groups, keeping their children in place. |
| `flatten_nodes` | escrita | Flatten nodes into a single vector. |
| `convert_to_components` | escrita | Convert one or more frames/groups into components. |
| `get_ancestors` | leitura | Get the ancestor chain from a node to the page root. |
| `get_bindings` | leitura | Get variable bindings for a node. |
| `replace_node` | escrita | Replace a node with JSX content. |
| `arrange` | escrita | Arrange layers so they stop overlapping or follow a structure. |
| `list_variables` | leitura | List design variables (colors, numbers, strings, booleans, easings, timings), optionally by name. |
| `list_collections` | leitura | List all variable collections. |
| `get_variable` | leitura | Get a variable by ID. |
| `create_variable` | escrita | Create a new variable in a collection. |
| `set_variable` | escrita | Set the value of a variable for a specific mode. |
| `delete_variable` | escrita | Delete a variable. |
| `bind_variable` | escrita | Bind a variable to a node property, or unbind it with a null variable_id. |
| `set_variable_mode` | escrita | Show layers in a mode of a variable collection, such as a frame in the Dark mode of a "Theme" collection, as the Appearance panel does. |
| `get_variable_modes` | leitura | Get the mode a layer shows for each variable collection, such as its theme: its own, or inherited from its parent or the page when inherited is true. |
| `get_collection` | leitura | Get a variable collection by ID. |
| `create_collection` | escrita | Create a new variable collection. |
| `delete_collection` | escrita | Delete a variable collection and all its variables. |
| `boolean` | escrita | Combine two or more nodes into a boolean group: union, subtract (the first minus the rest), intersect, or exclude. |
| `get_path` | leitura | Get vector path data of a node. |
| `set_path` | escrita | Set vector path data on a node. |
| `transform_path` | escrita | Scale, flip, or move a vector node's path points, in that order, without changing the node's box. |
| `get_viewport` | leitura | Get current viewport position and zoom level. |
| `set_viewport` | leitura | Set viewport position and zoom. |
| `export_svg` | leitura | Export nodes as SVG markup. |
| `export_pdf` | leitura | Export nodes as a vector PDF document, with selectable text and sharp paths. |
| `export_image` | leitura | Export nodes as a raster image (PNG, JPG, or WEBP). |
| `analyze_colors` | leitura | Analyze color palette usage across the current page. |
| `analyze_typography` | leitura | Analyze typography usage across the current page. |
| `lint` | leitura | Check the design for accessibility and consistency issues: low text contrast, small touch targets and text, off-scale spacing and radius, colors that match a variable but are not bound, and structure hygiene. |
| `lint_fix` | escrita | Apply lint fixes: bind colors to the variable they match and round geometry to whole pixels. |
| `analyze_spacing` | leitura | Analyze spacing values (gap, padding) across the current page. |
| `analyze_clusters` | leitura | Find repeated design patterns (potential components). |
| `analyze_overlaps` | leitura | Detect visual overlaps and layout overflows on the current page, such as content covering a footer, text bleeding out of its frame, or siblings overlapping by accident. |
| `preview_patch` | leitura | Preview setting JSX attributes on a node, without changing it. |
| `apply_patch` | escrita | Apply a patch from diff_nodes, preview_patch, or diff_changes. |
| `export_design_tokens` | leitura | Write the document variables as CSS custom properties: defaults in :root, other modes under their selector or @media query, aliases as var(). |
| `import_design_tokens` | escrita | Import W3C design token (DTCG) files as variables, and typography and shadow tokens as text and effect styles. |
| `export_component_map` | leitura | Analyze the document and return a structured component decomposition: components (with variants, props, instance counts), screens, and a dependency overview. |
