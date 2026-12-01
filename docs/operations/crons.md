# Rotinas agendadas (crons)

Todas as rotas de cron exigem `Authorization: Bearer <CRON_SECRET>` e
recusam (503) sem a variável configurada. A Vercel envia esse header
automaticamente quando `CRON_SECRET` existe no projeto.

## Vercel (`vercel.json`)

O arquivo está com **frequência diária** em todas as rotas, para o deploy
funcionar no plano Hobby (que só aceita crons diários). Em plano Pro,
troque pela frequência recomendada:

| Rota | Hobby (atual) | Pro (recomendado) | O que faz |
|---|---|---|---|
| `/api/cron/daily-pulse` | `0 9 * * *` | igual | Pulso diário por e-mail/push |
| `/api/cron/night-audit` | `20 6 * * *` (03:20 BRT) | `*/15 * * * *` | Fecha o dia de cada hotel no horário local configurado |
| `/api/cron/revenue-daily` | `41 8 * * *` | igual | Coleta comp set, gera RMS (autopilot) e resumo diário |
| `/api/cron/channels-ari` | `10 4 * * *` | `*/5 * * * *` | Envia disponibilidade/tarifa/restrição ao channel manager |
| `/api/cron/channels-reconcile` | `17 5 * * *` | `17 * * * *` | Puxa reservas do feed do channel manager (rede de segurança do webhook) |
| `/api/cron/direct-booking` | `40 4 * * *` | `*/10 * * * *` | Expira holds e reservas sem pagamento, cancela Pix pendentes, envia mensagens |
| `/api/cron/webhooks-dispatch` | `45 4 * * *` | `* * * * *` | Entrega webhooks da API pública com retentativa |
| `/api/payments/cron/sync` | `25 5 * * *` | `*/10 * * * *` | Reconcilia cobranças com o PSP |
| `/api/fiscal/cron/sync` | `35 5 * * *` | `*/15 * * * *` | Consulta notas pendentes na prefeitura/SEFAZ |
| `/api/cron/rdstation-sync` | `17 6 * * *` | igual | Envia ao RD Station hóspedes com consentimento e tags de segmento |
| `/api/integrations/omie/cron` | `23 7 * * *` | `17 * * * *` | Processa a fila de sincronização com o Omie (só hotéis com envio automático ligado) |
| `/api/kiosk/cron/purge` | `55 3 * * *` | igual | Apaga fotos/dados temporários do quiosque |

`/api/cron/myallocator-sync` é legado (substituído por `channels-ari` e
`channels-reconcile`) e não está agendado.

**Atenção no Hobby:** com frequência diária, holds do motor direto, ARI
dos canais e webhooks atrasam até 24 h. Para operação real, use Pro ou um
agendador externo (ex.: GitHub Actions, cron-job.org) chamando as rotas
com o header acima.

## Postgres (`pg_cron`)

Rotinas que rodam só no banco ficam em migrations (`mobius-*`):

- `mobius-monthly-digest`, `mobius-deviation-detect`, `mobius-preventive-due` (010/105)
- Expiração de pontos de fidelidade, varredura de retenção LGPD e purga
  de fotos de documento do check-in online (migration 120)
