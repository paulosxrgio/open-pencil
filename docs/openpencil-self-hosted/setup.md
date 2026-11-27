# Ativação da instalação (uma vez)

Tudo o que envolve contas, cobrança ou segredos é feito por você nos painéis dos serviços. Nenhum
segredo passa pelo chat nem fica no repositório: segredos vão em **GitHub → Settings → Secrets and
variables → Actions → Secrets**, configurações não secretas em **Variables** (mesma página).

Página de segredos e variáveis do fork:
https://github.com/paulosxrgio/open-pencil/settings/secrets/actions

## 0. Decisões

- **Cloudflare Workers Paid (US$ 5/mês)**: recomendado. O plano gratuito limita 10 ms de CPU por
  requisição, e o login e a colaboração passam disso.
  https://dash.cloudflare.com/?to=/:account/workers/plans
- **Vercel Hobby** proíbe uso comercial. Para uso pela empresa: Vercel Pro, ou um domínio na
  Cloudflare apontado direto ao Worker.
- **Login**: com um domínio na Cloudflare, e-mail+senha com envio de e-mail pela própria
  Cloudflare (grátis). Sem domínio, login pelo GitHub (grátis, passo 5).

## 1. Cloudflare R2 (armazenamento)

1. Ative o R2: https://dash.cloudflare.com/?to=/:account/r2/overview. É gratuito até 10 GB, mas a
   Cloudflare pede um cartão cadastrado.
2. Os buckets `openpencil` e `openpencil-backups` são criados pelo agente depois da ativação (ou
   por você, no mesmo painel, com esses nomes).
3. Crie **dois** tokens R2 em https://dash.cloudflare.com/?to=/:account/r2/api-tokens → *Create
   Account API token*:
   - `openpencil-worker`: *Object Read & Write*, somente o bucket `openpencil`.
     Access Key ID → segredo `S3_ACCESS_KEY_ID`; Secret Access Key → segredo `S3_SECRET_ACCESS_KEY`.
   - `openpencil-backup`: *Object Read & Write* nos buckets `openpencil` e `openpencil-backups`.
     → segredos `BACKUP_S3_ACCESS_KEY_ID` e `BACKUP_S3_SECRET_ACCESS_KEY`.
   Assim, se o Worker for comprometido, ele não consegue apagar os backups.

## 2. Token de implantação da Cloudflare

https://dash.cloudflare.com/profile/api-tokens → *Create Token* → modelo **Edit Cloudflare
Workers** → adicione as permissões de conta **Workers R2 Storage: Edit** e **Hyperdrive: Edit** →
limite à sua conta.

- O token → segredo `CLOUDFLARE_API_TOKEN`.
- O Account ID (coluna da direita em *Workers & Pages*) → segredo `CLOUDFLARE_ACCOUNT_ID`.

## 3. Neon (PostgreSQL)

1. Crie uma conta (plano Free): https://console.neon.tech/signup
2. Novo projeto `openpencil`, PostgreSQL 17, região **AWS São Paulo (sa-east-1)**.
3. Em *Connect*, desligue *Connection pooling* e copie a string de conexão **direta**
   (`postgresql://…@ep-….sa-east-1.aws.neon.tech/neondb?sslmode=require`) → segredo
   `SELF_DATABASE_URL`. Ela é usada nas migrações, no backup e na CLI de admin.

## 4. Hyperdrive (Worker → Neon)

https://dash.cloudflare.com/?to=/:account/workers/hyperdrive → *Create configuration*:

- nome `openpencil`, a mesma string de conexão direta do Neon;
- **Caching: desligado** (uma leitura em cache poderia perder a escrita anterior).

O ID da configuração → variável `SELF_HYPERDRIVE_ID`.

## 5. Login pelo GitHub (se não houver domínio na Cloudflare)

https://github.com/settings/apps/new

- **GitHub App name**: `OpenPencil Studio (privado)`
- **Homepage URL**: `https://openpencil-studio.vercel.app`
- **Callback URL**: `https://openpencil-studio.vercel.app/api/auth/callback/github`
- **Webhook**: desmarque *Active*
- **Account permissions → Email addresses**: *Read-only*
- **Where can this GitHub App be installed?**: *Only on this account*

Depois de criar:

- *Client ID* → variável `SELF_GITHUB_OAUTH_CLIENT_ID`;
- *Generate a new client secret* → segredo `OAUTH_GITHUB_CLIENT_SECRET`.

Com domínio na Cloudflare, use e-mail no lugar do GitHub:

1. Ative o *Email Routing* do domínio.
2. Verifique o seu e-mail como destino.
3. Defina a variável `SELF_EMAIL_FROM`, por exemplo `OpenPencil <design@seudominio.com>`.

## 6. Segredo de sessão

Segredo `BETTER_AUTH_SECRET`: 64 caracteres hexadecimais aleatórios. Gere num terminal
(`openssl rand -hex 32`) ou num gerenciador de senhas. Nunca reutilize.

## 7. Variáveis

| Variável | Valor |
| --- | --- |
| `SELF_PUBLIC_URL` | `https://openpencil-studio.vercel.app` |
| `SELF_HYPERDRIVE_ID` | ID do passo 4 |
| `SELF_ENROLLMENT_MODE` | `approval` (troque para `closed` no passo 11) |
| `SELF_GITHUB_OAUTH_CLIENT_ID` ou `SELF_EMAIL_FROM` | passo 5 |
| `SELF_R2_BUCKET` | opcional; padrão `openpencil` |
| `SELF_BACKUP_BUCKET` | opcional; padrão `openpencil-backups` |
| `SELF_BACKUP_RETENTION_DAYS` | opcional; padrão `30` |
| `SELF_WORKER_NAME` | opcional; padrão `openpencil-cloud` |

## 8. Ativar o GitHub Actions do fork

Em https://github.com/paulosxrgio/open-pencil/actions, clique em *I understand my workflows, go
ahead and enable them*.

Os workflows `self-cloud-*` precisam estar no branch padrão (`master`) para rodar manualmente e por
agendamento. Os demais workflows herdados do projeto original não são necessários; desative-os na
mesma página se não quiser gastar minutos.

## 9. Primeira implantação

*Actions → Deploy self-hosted Cloud → Run workflow*. O workflow:

1. gera a configuração;
2. configura o CORS do R2;
3. compila o editor;
4. migra o banco;
5. implanta o Worker;
6. testa o endereço público.

Em seguida, a Vercel passa a encaminhar para o Worker. O agente faz isso com um `vercel.json` de
um único *rewrite* (`/(.*)` → `https://openpencil-cloud.<subdomínio>.workers.dev/$1`).

## 10. Conta administrativa

1. Abra `https://openpencil-studio.vercel.app` e clique em *Sign in* (GitHub ou e-mail). A conta
   fica aguardando aprovação.
2. *Actions → Administer self-hosted Cloud*: rode com `approve` e o seu e-mail.
3. Entre de novo, ative a verificação em duas etapas em *Conta → Segurança* (TOTP ou passkey) e
   rode o mesmo workflow com `grant`.

## 11. Fechar o cadastro

Variável `SELF_ENROLLMENT_MODE` = `closed` e rode o *Deploy* de novo. A partir daí o servidor recusa
qualquer conta nova (`enrollment_closed`), mesmo pelo GitHub.

## 12. Token para o MCP

Em *Conta → Tokens de acesso* (`/account`), crie um token **write** com nome
`claude-code-<máquina>` e validade de até um ano. Ele aparece uma única vez; guarde-o como
descrito em [mcp.md](mcp.md). Use um token por máquina ou agente, para revogar um sem afetar os
outros.
