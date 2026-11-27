# OpenPencil privado: Vercel + Cloudflare + Neon + MCP

Instalação privada do OpenPencil (fork `paulosxrgio/open-pencil`, versão 0.17.0) para trabalho
profissional de design vetorial e identidade visual, com acesso pelo navegador e agentes do Claude
Code trabalhando nos mesmos documentos por MCP, inclusive com o navegador fechado.

| Documento | Para quê |
| --- | --- |
| [setup.md](setup.md) | Ativar a instalação pela primeira vez (contas, chaves, primeira implantação, administrador) |
| [operations.md](operations.md) | Backup, restauração, atualização, rollback, monitoramento |
| [mcp.md](mcp.md) | Conectar o Claude Code ao servidor MCP `openpencil-cloud` |
| [../../OPENPENCIL_INTEGRATION.md](../../OPENPENCIL_INTEGRATION.md) | Guia para o agente Logo Architect |

## Arquitetura

```
Navegador ──HTTPS──► Vercel  openpencil-studio.vercel.app   (endereço público; encaminha tudo)
                        │ rewrite de toda rota
                        ▼
                 Cloudflare Worker  openpencil-cloud.<conta>.workers.dev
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
| Proxy da Vercel | projeto `openpencil-studio` (time `cerebrows-projects`), `vercel.json` com um rewrite |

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

| Serviço | Plano | Custo | Observação |
| --- | --- | --- | --- |
| Cloudflare Workers | **Paid** (recomendado) | US$ 5/mês | O gratuito limita 10 ms de CPU por requisição; o login e a compactação de salas passam disso. |
| Durable Objects, Hyperdrive | incluídos | US$ 0 | Uso de um estúdio cabe nas cotas. |
| Cloudflare R2 | gratuito | US$ 0 até 10 GB | Exige ativar o R2 (cartão cadastrado). |
| Neon | Free | US$ 0 | 0,5 GB; histórico de restauração curto, por isso o backup diário próprio. |
| Vercel | Hobby | US$ 0 | Os termos do Hobby proíbem uso comercial; para uso da empresa, Pro (US$ 20/mês) ou domínio próprio na Cloudflare sem Vercel. |
| GitHub Actions | gratuito | US$ 0 | Implantação, backup diário, checagem horária. |

## Limitações conhecidas

- O agente edita uma cópia do documento e grava revisões; ele não aparece "ao vivo" no cursor dos
  outros. Cada gravação do agente reinicia a sala do documento: abas abertas recarregam o arquivo
  salvo (o que ainda não tinha sido gravado nelas é detectado antes e vira conflito, não perda).
- Pelo navegador, as edições viram revisão a cada 60 s numa sala ao vivo. O agente lê a sala ao
  abrir, então vê também o que ainda não virou revisão.
- Sem domínio na Cloudflare não há envio de e-mail; o login então é por GitHub ou Google.
- `search_web`, `search_stock_photos` e `eval` não estão na ponte MCP.
- Fontes: as embutidas e as que o editor baixa; a ponte usa as mesmas regras do CLI headless.
