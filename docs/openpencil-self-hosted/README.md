# Veyra: OpenPencil privado em Vercel + Cloudflare + Neon + MCP

**Veyra** é a instalação privada do OpenPencil (fork `paulosxrgio/open-pencil`, versão 0.17.0) para trabalho
profissional de design vetorial e identidade visual, com acesso pelo navegador e agentes do Claude
Code trabalhando nos mesmos documentos por MCP, inclusive com o navegador fechado.

| Documento | Para quê |
| --- | --- |
| [setup.md](setup.md) | Ativar a instalação pela primeira vez (contas, chaves, primeira implantação, administrador) |
| [operations.md](operations.md) | Backup, restauração, atualização, rollback, monitoramento |
| [mcp.md](mcp.md) | Conectar o Claude Code ao servidor MCP `veyra` |
| [../../OPENPENCIL_INTEGRATION.md](../../OPENPENCIL_INTEGRATION.md) | Guia para o agente Logo Architect |

## Nome, marca e atribuição

- O nome vem da variável de build `VITE_OPENPENCIL_PRODUCT_NAME` (padrão "OpenPencil"; `SELF_PRODUCT_NAME=Veyra` no deploy). Ela vale para o título das abas, o app instalável (PWA), o logo, a barra lateral, a boas-vindas e o console. As páginas do servidor usam `[deployment.branding]`.
- O logo Veyra fica em `assets/brand/mark.svg` e `mark-micro.svg`; o gerador oficial (`bun run generate:icons`) deriva os favicons e os ícones.
- Textos secundários que descrevem componentes técnicos ("servidor MCP do OpenPencil", "OpenPencil Cloud" em mensagens de erro) continuam com o nome do projeto de origem, que é o que eles são.
- Atribuição preservada: `LICENSE` (MIT), `LICENSES/`, `REUSE.toml` e os avisos de terceiros (`THIRD-PARTY-NOTICES.md` no site gerado) não mudam, e o rodapé das páginas públicas mantém "Powered by OpenPencil".

## Arquitetura

```
Navegador ──HTTPS──► Vercel  veyra-axion.vercel.app   (endereço público; encaminha tudo)
                        │ rewrite de toda rota
                        ▼
                 Cloudflare Worker  veyra.<conta>.workers.dev
                 ├─ editor + portal (assets estáticos do build oficial)
                 ├─ API, autenticação (Better Auth), páginas de administração
                 ├─ Durable Object por documento: sala de colaboração (relay WebSocket)
                 └─ Cron a cada 5 min: limpeza e reenvio de e-mails
                        │ Hyperdrive                     │ S3 API (URLs pré-assinadas)
                        ▼                                 ▼
                 Neon PostgreSQL 17               Cloudflare R2  bucket "openpencil"
                                                  (o navegador envia e baixa direto daqui)

Claude Code ──stdio──► openpencil-cloud-mcp (roda na máquina/sessão do Claude Code)
                        ├─ API do Cloud com token pessoal (Bearer, HTTPS)
                        ├─ sala ao vivo do documento (só leitura, sem presença)
                        └─ R2 por URLs pré-assinadas
```

- **Por que a Vercel só encaminha**: o editor trata a própria origem como o seu servidor Cloud
  (`src/app/cloud/servers/store.ts`). Então a API precisa responder no mesmo endereço do editor,
  e o login por cookie só funciona em primeira parte. Um *rewrite* de todas as rotas para o Worker
  mantém tudo isso com o roteamento, os cabeçalhos de segurança (CSP) e as páginas oficiais
  intactos, sem replicar lógica na Vercel.
- **Por que o WebSocket vai direto ao Worker**: a Vercel não encaminha WebSockets. O relay
  autentica por ticket JWT de curta duração dentro do socket e não depende de origem nem de cookie;
  por isso `[collaboration] relay_url` aponta para o `workers.dev`. Validado com um proxy local que
  imita a Vercel: login, edição, colaboração e persistência funcionaram.
- **Mesma pilha da produção oficial**: o `cloud.openpencil.dev` roda em Workers + Durable Objects +
  Hyperdrive/Neon + R2 (`packages/cloud/deploy/openpencil/`). Nada aqui é reconstruído; a
  configuração `packages/cloud/deploy/self/` é uma cópia preenchida de `deploy/cloudflare`.

## Onde fica cada coisa

| Item | Local |
| --- | --- |
| Configuração do Worker (templates) | `packages/cloud/deploy/self/wrangler.template.jsonc`, `openpencil-cloud.template.toml` |
| Gerador da configuração | `packages/cloud/deploy/self/render.ts` (lê as variáveis `SELF_*`) |
| Backup / restauração | `packages/cloud/deploy/self/backup.sh`, `restore.sh` |
| Workflows | `.github/workflows/self-cloud-deploy.yml`, `self-cloud-backup.yml`, `self-cloud-health.yml` |
| Ponte MCP | `packages/cloud-mcp/` |
| Segredos | GitHub → Settings → Secrets and variables → Actions (nunca no repositório) |
| Proxy da Vercel | projeto `veyra` (time `cerebrows-projects`), `vercel.json` com um rewrite |

## Segurança, em resumo

- Cadastro público desligado: `local_editor = false`, inscrição `approval` só durante a criação do
  administrador e depois `closed` (o servidor recusa qualquer conta nova).
- Links de compartilhamento nunca abrem sem login (`guest_view/edit/presence = false`).
- Administradores precisam de segundo fator (`required_for_admins = true`; TOTP ou passkey).
- Nenhuma porta interna exposta: só o Worker (HTTPS) e o R2 por URLs pré-assinadas que expiram.
- MCP: token pessoal por cliente, revogável na página da conta; só HTTPS; sem `eval`; arquivos só
  numa pasta de exportação, sem seguir links simbólicos; log de cada operação sem conteúdo nem token.
- Isolamento testado: outra conta recebe 404 nos documentos alheios; token só-leitura recebe 403 ao
  gravar; sem token, 401.

## Custos recorrentes

Meta: custo mensal zero. Todos os recursos que o Cloud usa existem no plano gratuito da Cloudflare: Workers, Durable Objects com SQLite (o único tipo disponível no gratuito, e o que o Cloud usa), Hyperdrive (100 mil consultas/dia), R2 (10 GB), Cron Triggers e assets estáticos (ilimitados). Nenhum recurso exige pagamento por si só.

O único risco técnico é o limite de **10 ms de CPU por requisição** do Workers Free (no pago, 30 s). Ele vale também para cada mensagem dos Durable Objects e para o cron. A Cloudflare tolera estouros ocasionais, mas um estouro constante vira o erro 1102. Medição local, com o servidor oficial em Bun, mediana de 10 chamadas:

| Operação | CPU |
| --- | --- |
| página do editor, listar documentos, versões | 1 a 9 ms |
| abrir documento, ticket de colaboração | cerca de 12 a 13 ms |
| iniciar upload, confirmar revisão, restaurar | cerca de 17 a 22 ms |

O runtime da Cloudflare (V8) difere do Bun, então só um teste em produção decide. Plano:

1. Implantar no **Workers Free** e rodar o teste completo do MCP e do navegador.
2. Em *Workers & Pages → veyra → Metrics → Errors*, conferir *Exceeded CPU Time Limits*.
3. Se houver erros recorrentes ao salvar, as opções são:
   - **Workers Paid**, US$ 5/mês;
   - **custo zero alternativo**: rodar a imagem oficial `ghcr.io/open-pencil/cloud` (servidor Node, sem limite de CPU por requisição) numa VM *Always Free* (por exemplo, Oracle Cloud), mantendo Neon, R2 e Vercel. Exige cadastro com cartão para verificação, sem cobrança, e manutenção da VM.

| Serviço | Plano | Custo |
| --- | --- | --- |
| Cloudflare Workers, Durable Objects, Hyperdrive, R2 | Free | US$ 0 (R2 até 10 GB) |
| Neon | Free | US$ 0 (0,5 GB) |
| Vercel | plano atual (Hobby, sem cobranças na conta) | US$ 0; o Hobby não permite uso comercial |
| GitHub Actions | gratuito | US$ 0 |

## Limitações conhecidas

- O agente edita uma cópia do documento e grava revisões; ele não aparece "ao vivo" no cursor dos
  outros. Cada gravação do agente reinicia a sala do documento: abas abertas recarregam o arquivo
  salvo (o que ainda não tinha sido gravado nelas é detectado antes e vira conflito, não perda).
- Pelo navegador, as edições viram revisão a cada 60 s numa sala ao vivo. O agente lê a sala ao
  abrir, então vê também o que ainda não virou revisão.
- Sem domínio na Cloudflare não há envio de e-mail; o login então é por GitHub ou Google.
- `search_web`, `search_stock_photos` e `eval` não estão na ponte MCP.
- Fontes: as embutidas e as que o editor baixa; a ponte usa as mesmas regras do CLI headless.
