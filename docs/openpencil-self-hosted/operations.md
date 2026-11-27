# Operação: backup, restauração, atualização, monitoramento

## O que guarda os dados

| Dado | Onde | Persistência |
| --- | --- | --- |
| Contas, workspaces, documentos, revisões, versões, salas | Neon (PostgreSQL 17) | permanente, com histórico de restauração do Neon |
| Arquivos `.fig` de cada revisão, imagens, snapshots das salas | R2 `openpencil` | imutáveis, uma chave por objeto |
| Estado ao vivo das salas | Durable Objects | gravado no banco e no R2 enquanto a sala está aberta |
| Backups | R2 `openpencil-backups` | dumps diários + cópia de todos os objetos |

Reiniciar ou atualizar o Worker não perde nada: o Worker não guarda estado próprio.

## Backup automático

O workflow **Back up self-hosted Cloud** (`.github/workflows/self-cloud-backup.yml`) roda todo dia
às 06:17 UTC e também sob demanda. Script: `packages/cloud/deploy/self/backup.sh`.

- `pg_dump` (formato custom) do Neon vai para `openpencil-backups/db/<data>.dump`.
- Todos os objetos do bucket são copiados para `openpencil-backups/objects/`. A cópia só acrescenta,
  porque os objetos são imutáveis.
- **Retenção**: dumps com mais de `SELF_BACKUP_RETENTION_DAYS` dias (padrão 30) são apagados.
- Se o backup falhar, o GitHub envia e-mail ao dono do repositório.

## Restauração

Script: `packages/cloud/deploy/self/restore.sh`. Ele devolve os objetos que faltam e depois
restaura o dump dentro de uma única transação. Testado localmente: o banco foi descartado e o
bucket esvaziado; depois da restauração, o projeto de teste voltou com todas as alterações e o
token pessoal continuou valendo.

1. Coloque o servidor fora do ar: *Actions → Deploy self-hosted Cloud* com **maintenance**
   marcado. Toda requisição passa a receber 503 e a limpeza para.
2. Escolha o destino:
   - restauração no próprio banco: use a string de `SELF_DATABASE_URL`;
   - ensaio sem risco: crie um *branch* no Neon e use a string dele.
3. Numa máquina com `aws` CLI, `pg_restore` 17 e o fork:

   ```bash
   export S3_ENDPOINT=https://<ACCOUNT_ID>.r2.cloudflarestorage.com
   export AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=…   # token openpencil-backup
   export SOURCE_BUCKET=openpencil BACKUP_BUCKET=openpencil-backups
   export TARGET_DATABASE_URL='postgresql://…'
   packages/cloud/deploy/self/restore.sh latest          # ou um carimbo: 2026-11-27T061700Z
   ```

4. Rode o *Deploy* de novo **sem** maintenance.

Para um erro recente, a forma mais rápida é o **restore por ponto no tempo do Neon**
(*Branches → Restore*), dentro da janela do plano. Os arquivos continuam no R2, porque a limpeza
apenas move o que apaga para `deleted/` (`deleted_prefix`).

Para restaurar **um documento só**, sem mexer no servidor, use o histórico de versões do próprio
editor (*File → Show version history → Restore*). Cada gravação do agente cria uma versão nomeada.

## Exportação independente

- Pelo editor: *File → Save as…* gera `.fig`; também há exportação SVG, PNG e PDF.
- Pelo MCP: `cloud_export_document` grava `.fig` na pasta de exportação, e `export_svg`,
  `export_pdf` e `export_image` com `path` gravam os arquivos finais.
- Os dumps em `openpencil-backups` podem ser baixados para fora da Cloudflare a qualquer momento
  (`aws s3 sync s3://openpencil-backups ./backup --endpoint-url …`).

## Atualização (nova versão do OpenPencil)

1. Traga o upstream para o fork: botão *Sync fork* no GitHub, ou
   `git fetch upstream && git merge upstream/master`. Resolva conflitos em `packages/cloud-mcp`,
   se houver.
2. Leia o `CHANGELOG.md`, procurando mudanças de configuração em `packages/cloud/deploy/cloudflare`.
   Os templates em `deploy/self` são cópias preenchidas dele.
3. Rode o *Back up* manualmente.
4. Rode o *Deploy*. As migrações só acrescentam (`packages/cloud/AGENTS.md`), então a versão
   anterior continua funcionando durante a migração.
5. Rode o teste ponta a ponta do MCP (ver [mcp.md](mcp.md)).

## Rollback

- **Só código**: em *Workers & Pages → openpencil-cloud → Deployments*, escolha a versão anterior e
  clique em *Rollback*. Isso é seguro porque as migrações nunca removem colunas que a versão
  anterior usa.
- **Código e dados**: faça a restauração acima com o dump anterior à atualização e implante o
  commit antigo (*Run workflow* a partir do commit ou tag anterior).

## Monitoramento

- **Check self-hosted Cloud** (`self-cloud-health.yml`) roda a cada hora. Ele chama `/health`,
  `/ready`, a descoberta e as páginas pelo endereço da Vercel; uma falha gera e-mail do GitHub.
- Logs do Worker: *Workers & Pages → openpencil-cloud → Logs* (observability ligada). Cada
  requisição tem `X-Request-Id`.
- Uso e cotas: painéis do Neon (armazenamento, horas de computação) e do R2.
- Ponte MCP: cada chamada gera uma linha JSON no stderr (logs do Claude Code) e, opcionalmente, em
  `OPENPENCIL_CLOUD_MCP_LOG`.

## Revogar acesso

- Um token MCP: *Conta → Tokens de acesso → Revoke*. Efeito imediato.
- Uma sessão de navegador: *Conta → Sessões*.
- Tudo de uma vez: troque o segredo `BETTER_AUTH_SECRET` e rode o *Deploy*. Isso invalida todas
  as sessões.
