# Plano de Resposta a Incidentes · Art. 48 LGPD

**Versão 1.0** · 15/05/2026 · Menova Tecnologia Ltda.

Este documento descreve o procedimento operacional padrão para
identificação, contenção, notificação e remediação de incidentes de
segurança envolvendo dados pessoais, conforme Art. 48 da LGPD.

---

## 1. Definição de incidente

Considera-se **incidente de segurança** qualquer evento que cause:
- Acesso não autorizado a dados pessoais
- Vazamento, alteração ou destruição não autorizada
- Indisponibilidade prolongada (> 4h em janela útil)
- Falha de controle de acesso (RLS bypass, CORS exposure)
- Comprometimento de credenciais de admin
- Detecção de malware ou ransomware
- Engenharia social bem-sucedida

---

## 2. Severidade

| Nível | Critério | Exemplos |
|---|---|---|
| **P0** | Risco crítico, dados sensíveis ou volumetria alta | Dump completo de banco vazou; chave de service role no GitHub público |
| **P1** | Risco alto, dados pessoais | Acesso não-autorizado a folio de hóspede; bypass de RLS |
| **P2** | Risco médio, dados operacionais | Logs com PII expostos para usuário sem permissão |
| **P3** | Risco baixo, evento isolado | Erro genérico que revela path de sistema (não DB) |

---

## 3. Time de resposta (CSIRT)

| Papel | Pessoa | Contato |
|---|---|---|
| Incident Commander | Lucas Lacerda | `dpo@menova.tech` |
| Backup IC | [a definir] | — |
| Tech lead | Lucas Lacerda | — |
| Comms / Legal | [a contratar] | — |

---

## 4. Procedimento (P0/P1 — primeiras 48h)

### Hora 0 — Detecção
- Qualquer pessoa do time pode reportar a `dpo@menova.tech` ou via
  Slack #incident
- IC declara incidente e inicia o war room
- Cria issue privada `INCIDENT-YYYYMMDD-NNN` com timeline

### Hora 0-2 — Contenção
- Revogar credenciais comprometidas (Supabase dashboard → Rotate keys)
- Isolar serviço afetado (mod_security, IP block, kill switch via env)
- Snapshot do estado do banco (já temos backup diário; tirar PITR adicional)
- Preservar evidências (logs, screenshots, headers)

### Hora 2-6 — Investigação
- Análise de logs (Supabase + Vercel + Sentry)
- Identificar:
  - Vetor de ataque (XSS, SQL injection, credential stuffing, etc.)
  - Volume de dados afetados (linhas, titulares únicos)
  - Janela temporal do comprometimento
  - Dados sensíveis envolvidos (Art. 11)

### Hora 6-24 — Avaliação de risco
Determinar se incidente acarreta **risco aos titulares** (Art. 48 §1):
- Dados sensíveis envolvidos? → SIM = obrigatório notificar
- Risco de fraude financeira? → SIM = obrigatório
- Risco de discriminação? → SIM = obrigatório
- Mero acesso técnico sem PII? → opcional documentar

### Hora 24-48 — Notificação ANPD (se aplicável)
Se há risco, **notificar a ANPD** em até 48h via formulário oficial em
`https://www.gov.br/anpd/pt-br/canais_atendimento/incidente-de-seguranca`.

Conteúdo mínimo da notificação (Art. 48 §1):
1. Descrição da natureza do incidente
2. Categorias de titulares afetados (operadores, hóspedes, etc.)
3. Categorias de dados afetados (identificação, financeiros, sensíveis)
4. Número aproximado de titulares
5. Medidas técnicas e administrativas adotadas
6. Riscos relacionados
7. Motivos de eventual demora (se for o caso)

### Hora 24-48 — Notificação aos titulares (se aplicável)
Quando o risco for **alto** (dados sensíveis, financeiros), notificar
titulares afetados diretamente:
- Email com linguagem clara e direta
- Recomendações específicas (trocar senha, monitorar conta, etc.)
- Canal de contato (`dpo@menova.tech`)

---

## 5. Procedimento (P2/P3)

- Documentar em `docs/LGPD/INCIDENT_LOG.md` (criar se não existir)
- Triagem em 24h pelo IC
- Remediação em até 7 dias
- Revisão trimestral consolidada

---

## 6. Pós-incidente (D+7 a D+30)

### Postmortem
- Análise de causa raiz (RCA — 5 Whys, fishbone)
- Documentar em `docs/LGPD/INCIDENT_LOG.md`
- Identificar:
  - O que deu certo na resposta
  - O que falhou
  - Ações preventivas (ex: novo lint rule, novo test, mudança de processo)

### Comunicação interna
- All-hands em até 14 dias com timeline + lições aprendidas

### Ações corretivas
- Tracker no GitHub com `incident-followup` label
- Revisão de:
  - Patches de segurança
  - Treinamento adicional do time
  - Mudanças em processo (deploy, code review)
  - Atualização desta política

---

## 7. Comunicação externa

### Imprensa / clientes em geral
- Apenas após autorização do IC + revisão jurídica
- Template em `docs/LGPD/COMMS_TEMPLATES/`

### Reguladores
- ANPD: via formulário oficial
- Procon (se hóspede consumidor afetado)
- BACEN (se houver vetor financeiro)

---

## 8. Auditoria periódica

- **Tabletop exercise:** simulação trimestral (P0 fictício)
- **Pen test:** anual, por empresa contratada
- **Revisão de logs:** semanal pelo IC
- **Atualização de inventário de assets:** mensal

---

## 9. Recursos e contatos

- **ANPD:** https://www.gov.br/anpd/ · canal de incidentes
- **Receita Federal (fraude fiscal):** 0800-978-2339
- **CERT.br (incidente técnico):** https://cert.br/
- **DPO Menova:** `dpo@menova.tech`
- **Backup IC:** [a definir]

---

## 10. Histórico de incidentes

Atualizar tabela a cada incidente declarado:

| ID | Data | Severidade | Categoria | Notificou ANPD? | Status | Lições |
|----|------|-----------|-----------|-----------------|--------|--------|
| — | — | — | — | — | — | — |

(Nenhum incidente registrado até 15/05/2026.)
