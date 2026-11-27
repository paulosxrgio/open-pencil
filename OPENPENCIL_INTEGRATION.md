# OpenPencil × Logo Architect: guia de integração

Para o agente que desenvolve o **Logo Architect**. Este documento explica como trabalhar
diretamente no OpenPencil privado do estúdio pelo MCP `openpencil-cloud`: criar projetos de
identidade visual, importar os SVGs do Logo Engine, organizar conceitos em pranchas, manipular
vetores, revisar renderizações, salvar, exportar e entregar links.

Não é preciso navegador aberto. Configuração do cliente MCP, autenticação e reconexão:
`docs/openpencil-self-hosted/mcp.md`. Nunca escreva tokens neste repositório, no Obsidian ou em
logs.

## 1. Conectar

O servidor aparece no Claude Code como `openpencil-cloud`, com ferramentas
`mcp__openpencil-cloud__<nome>`. Confira a conexão:

```json
cloud_whoami {}
→ { "server": "https://openpencil-cloud.….workers.dev", "editor": "https://openpencil-studio.vercel.app",
    "user": { "email": "…", "scopes": ["documents:read", "documents:write"] } }
```

Se a resposta for `The access token was refused`, pare e peça ao humano um token novo (*Conta →
Tokens de acesso*). Não tente outro caminho.

## 2. Modelo de organização

| OpenPencil | Uso no Logo Architect |
| --- | --- |
| **Workspace** | um cliente ou marca (`Padaria Sol`); um workspace `Logo Architect` para testes |
| **Documento** | um projeto de identidade (`Padaria Sol — Identidade 2026`) |
| **Página** | uma etapa: `Conceitos`, `Refinamento`, `Final`, `Aplicações` |
| **Frame (prancha)** | um conceito em uma variante: `Conceito A — Claro`, `Conceito A — Escuro` |
| **Versão nomeada** | um marco entregável: `R1 conceitos`, `R2 refinamento`, `Final aprovado` |

Nomeie as camadas com sentido (`Símbolo`, `Logotipo`, `Tagline`). A busca (`find_nodes`), a
exportação e a revisão humana dependem desses nomes.

## 3. Criar um projeto

```json
cloud_list_workspaces {}
cloud_create_workspace { "name": "Padaria Sol" }                  // só se não existir
cloud_create_document  { "workspace_id": "<ws>", "name": "Padaria Sol — Identidade 2026" }
→ { "document_id": "<doc>", "link": "https://openpencil-studio.vercel.app/documents/<doc>",
    "pages": [{ "id": "<page1>", "name": "Page 1" }], … }
create_page { "document_id": "<doc>", "name": "Conceitos" }
```

`cloud_create_document` já grava a primeira revisão; o link funciona imediatamente. Todas as
ferramentas de design exigem `document_id` e aceitam `page_id`. Passe sempre os dois.

Para continuar um projeto existente:

1. `cloud_list_documents { "workspace_id": "<ws>" }` para achar o documento.
2. `cloud_open_document { "document_id": "<doc>" }` para abri-lo.
3. Leia a estrutura com `get_page_tree`.

## 4. Pranchas (frames) para os conceitos

Crie as pranchas com `render` (JSX do OpenPencil; referência completa na skill
`open-pencil`, `references/design-authoring.md`). Uma chamada pode criar todas:

```json
render {
  "document_id": "<doc>", "page_id": "<conceitos>",
  "jsx": "<Frame name=\"Conceito A — Claro\" x={0} y={0} w={800} h={600} flex=\"col\" items=\"center\" justify=\"center\" gap={32} bg=\"#FFFFFF\" />"
}
```

Convenções que funcionam bem:

- **Grade**: pranchas de 800×600 (ou 1080×1080), com espaçamento de 80. Claro na linha de cima,
  escuro na de baixo, um conceito por coluna.
- **Fundo escuro**: `#111318` com elementos em `#F5F5F0`. Fundo claro: `#FFFFFF` com elementos em
  `#111318`.
- `arrange { ids, mode: "grid", gap, cols }` organiza pranchas soltas em grade; `get_bounds` lê as posições.

## 5. Importar os SVGs do Logo Engine

```json
import_svg {
  "document_id": "<doc>", "page_id": "<conceitos>",
  "parent_id": "<id da prancha>",
  "name": "Conceito A — Símbolo",
  "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 512 512\">…</svg>"
}
→ { "id": "…", "name": "Conceito A — Símbolo", "type": "FRAME" }
```

O que vira camada editável:

- cada `<g>` vira um grupo; cada forma (`path`, `circle`, `rect`, `polygon`) vira um vetor com
  path editável;
- os `id` do SVG viram os nomes das camadas, então mande SVGs com `id` significativos;
- máscaras e clipping viram grupos de máscara;
- `<text>` vira texto editável, mas o Logo Engine deve mandar a tipografia de logotipo já
  convertida em contornos (paths), para preservar o desenho exato.

Regras:

- Use `viewBox`. `x`/`y` posicionam o resultado dentro da prancha, e `color` substitui
  `currentColor`.
- Para um path único que você vai estilizar ou ligar a variáveis, prefira o JSX:
  `<Vector name="Símbolo" w={240} h={240} d="M…Z" fillRule="evenodd" bg="#111318" />`.
- Para a versão escura, importe o mesmo SVG na prancha escura e recolora com `set_fill`. Ou
  transforme o símbolo em componente (`convert_to_components`) e use instâncias
  (`create_instance { component_id, x, y }`, depois `reparent_node` para a prancha escura), para que uma mudança de forma valha nas duas.

## 6. Manipular vetores

| Objetivo | Ferramenta |
| --- | --- |
| Ler a geometria de um vetor | `get_path { id }` (rede de vértices e segmentos) |
| Substituir o path | `set_path { id, path }` (dados de path SVG, ex.: `"M0 0 L10 0 Z"`) |
| Escalar, espelhar ou mover pontos sem mudar a caixa | `transform_path { id, scale, flip, move }` |
| União, subtração, interseção, exclusão | `boolean { op: "union" \| "subtract" \| "intersect" \| "exclude", ids }` (a ordem importa em `subtract`) |
| Achatar em um vetor só | `flatten_nodes { ids }` |
| Cor, gradiente | `set_fill { id, color, color_end?, gradient? }` |
| Traço | `set_stroke` |
| Tamanho, posição, rotação, nome | `update_node`, `batch_update` (várias camadas de uma vez) |
| Hierarquia | `group_nodes`, `ungroup_nodes`, `reparent_node`, `clone_nodes`, `delete_nodes` |
| Tipografia | `set_text`, `set_font`, `set_text_properties`, `set_text_range`, `list_available_fonts`, `get_font_status` |
| Análise | `analyze_colors`, `analyze_typography`, `analyze_spacing`, `get_bounds`, `diff_nodes`, `diff_pixels` |

Antes de editar, leia: `find_nodes { name }`, `get_node { id }`, `get_page_tree { root_id, depth }`.
Os IDs de camada só valem dentro do documento aberto. Depois de `cloud_open_document` com
`reload: true`, procure as camadas de novo pelo nome.

`get_font_status` informa se cada fonte está disponível. Se `faithful` for `false`, alguma fonte
foi substituída. Nesse caso, avise o humano ou converta o texto em contornos antes da entrega.

## 7. Renderizar para revisão

```json
export_image { "document_id": "<doc>", "ids": ["<prancha A claro>", "<prancha A escuro>"], "scale": 1 }
```

A resposta é uma **imagem** (PNG) que o agente vê diretamente: use-a no controle de qualidade
visual.

- Para comparar antes e depois, use `diff_pixels`.
- Imagens grandes demais são recusadas; reduza `scale` ou use `maxEdge`.

Para guardar a imagem em disco, passe `path` (relativo à pasta de exportação):

```json
export_image { "document_id": "<doc>", "ids": ["…"], "scale": 2, "path": "padaria-sol/r1/conceito-a.png" }
```

## 8. Salvar

```json
cloud_save_document { "document_id": "<doc>", "version_name": "R1 conceitos" }
→ { "document_id": "<doc>", "revision_id": "…", "uploaded": true,
    "published_to_open_tabs": true, "version_id": "…",
    "link": "https://openpencil-studio.vercel.app/documents/<doc>" }
```

- **Até salvar, nada chega ao servidor.** Salve ao fim de cada etapa e sempre antes de entregar
  um link.
- `version_name` cria um marco no histórico (*File → Show version history*). Sem ele, o histórico
  guarda pontos automáticos.
- Abas abertas no navegador passam a mostrar o arquivo salvo sem recarregar.
- **Conflito**: se a resposta trouxer `"conflict": { "kind": "revision" | "live" }`, alguém mudou o
  documento desde a abertura (outra revisão ou edição ao vivo no navegador). Nada foi gravado.
  Faça assim:
  1. `cloud_open_document { "document_id": "<doc>", "reload": true }`;
  2. encontre as camadas pelo nome;
  3. reaplique as mudanças;
  4. salve de novo.

  Use `"on_conflict": "copy"` só para preservar o trabalho como documento separado. Use
  `"overwrite"` somente com autorização explícita do humano.
- `cloud_list_open_documents` mostra `unsaved_edits` por documento. Feche com
  `cloud_close_document` (com mudanças não salvas, ele recusa, a menos que receba
  `unsaved: "discard"`).

## 9. Exportar as versões finais

Com `path`, os arquivos vão para a pasta de exportação configurada (`OPENPENCIL_CLOUD_MCP_EXPORT_DIR`).
Sem `path`, o conteúdo volta na resposta.

```json
export_svg   { "document_id": "<doc>", "ids": ["<símbolo final>"], "path": "padaria-sol/final/simbolo.svg" }
export_pdf   { "document_id": "<doc>", "ids": ["<prancha final>"], "path": "padaria-sol/final/marca.pdf" }
export_image { "document_id": "<doc>", "ids": ["<prancha final>"], "format": "PNG", "scale": 4, "path": "padaria-sol/final/marca@4x.png" }
cloud_export_document { "document_id": "<doc>", "path": "padaria-sol/padaria-sol.fig" }
```

- `export_svg` lista em `warnings` os efeitos que o SVG não reproduz.
- O PDF é vetorial, com texto selecionável e fontes embutidas.
- O `.fig` é a cópia independente do projeto inteiro.

Exporte a partir da camada ou grupo do logo, não da prancha, quando o fundo não deve entrar.

## 10. Entregar o link

O link de cada documento está em `cloud_create_document`, `cloud_open_document`,
`cloud_save_document`, `cloud_list_documents` e `cloud_document_link`:

```
https://openpencil-studio.vercel.app/documents/<document_id>
```

- Entregue o link **depois** de `cloud_save_document`.
- O link só abre para quem está logado no servidor privado; não funciona como link público.

## Fluxo completo de referência

1. `cloud_whoami`
2. `cloud_list_workspaces`, depois `cloud_create_workspace` (se necessário)
3. `cloud_create_document`, depois `create_page "Conceitos"`
4. `render`: pranchas `Conceito A/B/C — Claro/Escuro`
5. `import_svg` do Logo Engine em cada prancha (`parent_id`)
6. Recolorir as escuras com `set_fill`; componentes com `convert_to_components` e
   `create_instance`
7. `export_image` das pranchas, depois revisão visual e QA do Logo Architect
8. Ajustes com `transform_path`, `boolean`, `set_path` e `update_node`, até passar no QA
9. `cloud_save_document { version_name: "R1 conceitos" }`, depois entregar o `link`
10. Depois da escolha do humano: página `Final`, `export_svg`, `export_pdf`, `export_image`,
    `cloud_export_document`, depois `cloud_save_document { version_name: "Final aprovado" }`,
    depois o link

## Limites

- Edições do agente só aparecem para os outros quando ele salva. O agente não tem cursor ao vivo
  na sala.
- Evite editar o mesmo documento no navegador e pelo agente ao mesmo tempo. A ponte detecta e
  recusa sobrescrever, mas o retrabalho é do agente.
- Fora da ponte: `eval`, `search_web`, `search_stock_photos`. Imagens raster só entram por
  `set_image_fill`, com dados fornecidos pelo agente.
- Um documento pode ter até 1 GB, e uma sala ao vivo até 24 MB codificados no Cloudflare. Logos
  ficam muito abaixo disso.
