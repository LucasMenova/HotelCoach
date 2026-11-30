# ROPA · Registro de Operações de Tratamento de Dados Pessoais

**Art. 37 LGPD** · Versão 1.0 · 15/05/2026

Controlador: Menova Tecnologia Ltda. · DPO: Lucas Lacerda
(`dpo@menova.tech`)

---

## Sumário

Este registro lista todas as operações de tratamento de dados pessoais
realizadas pelo Mobius Hotel, organizadas por grupo funcional. Para
cada operação documenta-se: finalidade, base legal, categorias de
dados, categorias de titulares, retenção, e medidas de segurança.

---

## Grupo 1 — Identidade e acesso

### 1.1 Cadastro de colaborador (operador)
- **Finalidade:** habilitar acesso à plataforma para gestão hoteleira
- **Base legal:** Art. 7 V — execução de contrato (Menova ↔ hotel)
- **Dados:** nome, email, telefone, foto, cargo, vínculo com hotel
- **Titulares:** colaboradores autorizados pelo hotel
- **Retenção:** vigência do contrato + 5 anos
- **Segurança:** TLS 1.3, hash bcrypt (senha), RLS

### 1.2 Login e sessão
- **Finalidade:** autenticar usuário, manter sessão segura
- **Base legal:** Art. 7 V
- **Dados:** email, hash de senha, JWT de sessão, IP, user agent
- **Retenção:** logs de sessão 90 dias rotativos
- **Segurança:** Supabase Auth, MFA opcional/obrigatório por role

### 1.3 MFA (TOTP)
- **Finalidade:** segunda camada de autenticação
- **Base legal:** Art. 7 V + medida de segurança (Art. 46)
- **Dados:** secret TOTP (criptografado), backup codes
- **Retenção:** vigência da conta
- **Segurança:** secret armazenado criptografado, AAL2 gate server-side

### 1.4 Recuperação de senha
- **Finalidade:** permitir recuperação em caso de esquecimento
- **Base legal:** Art. 7 V
- **Dados:** email, token de reset (expira em 1h)
- **Retenção:** token deletado após uso ou expiração

---

## Grupo 2 — Hóspedes (Menova atua como OPERADORA)

### 2.1 Cadastro de hóspede
- **Controlador:** hotel contratante · **Operador:** Menova
- **Finalidade:** registro de hospedagem (Art. 23 Lei 11.771/08)
- **Base legal:** Art. 7 II (obrigação legal) + Art. 7 V (contrato)
- **Dados:** nome, documento (CPF/passaporte), nacionalidade, data
  nasc., email, telefone, endereço
- **Retenção:** 5 anos após último check-out (exigência fiscal)
- **Segurança:** RLS por property_id, RGPD compliant para hóspedes UE

### 2.2 Reserva e folio
- **Finalidade:** gerenciar estadia + cobrança
- **Base legal:** Art. 7 V
- **Dados:** datas, quarto, valor, status, canal, requisitos
- **Retenção:** 5 anos
- **Sub-operador:** gateway de pagamento (não armazenamos cartão)

### 2.3 Preferências e restrições (Art. 11 — dados sensíveis)
- **Finalidade:** atender alergias, restrições alimentares, acessibilidade
- **Base legal:** Art. 11 II a — consentimento específico (no pré-check-in)
- **Dados:** alergias, condições médicas declaradas, preferências
- **Retenção:** mesma da reserva (5 anos) OU revogação do consentimento
- **Segurança:** flag de sensibilidade no schema, audit log de acesso

### 2.4 Histórico de estadias (CRM)
- **Finalidade:** personalização, retenção, VIP
- **Base legal:** Art. 7 IX — legítimo interesse + Art. 7 V
- **Dados:** estadias anteriores, gastos, preferências observadas
- **Retenção:** 5 anos

### 2.5 Pré-check-in (link público assinado)
- **Finalidade:** captura prévia de dados pelo próprio hóspede
- **Base legal:** Art. 7 I — consentimento ao preencher formulário
- **Dados:** preenchidos voluntariamente pelo hóspede
- **Segurança:** link com JWT assinado, expira em 24h

---

## Grupo 3 — Operações hoteleiras

### 3.1 Housekeeping (limpeza)
- **Finalidade:** organizar tarefas de limpeza + status de quartos
- **Base legal:** Art. 7 V
- **Dados:** quem fez, quando, observações sobre quarto
- **Retenção:** 90 dias

### 3.2 Manutenção (tickets)
- **Finalidade:** registrar e priorizar problemas
- **Dados:** reportado_por, atribuído_a, foto, descrição
- **Retenção:** 1 ano após resolução

### 3.3 F&B (restaurante + bar)
- **Finalidade:** comandas, consumo, integração com folio
- **Dados:** itens consumidos, mesa, garçom, valor
- **Retenção:** 5 anos (fiscal)

### 3.4 Spa / wellness (Art. 11 — DADOS SENSÍVEIS)
- **Finalidade:** agendamento + execução de sessões
- **Base legal:** Art. 11 II a — consentimento específico
- **Dados:** tratamento, terapeuta, observações de saúde
- **Retenção:** ELIMINADO imediatamente após sessão (minimização)
- **Segurança:** consentimento explícito no agendamento, anonimização
  em wellness_sessions via função `anonymize_profile`

### 3.5 Eventos e MICE
- **Finalidade:** organizar eventos com listas de convidados
- **Dados:** rooming list, requisitos especiais
- **Retenção:** 1 ano após evento

---

## Grupo 4 — Financeiro

### 4.1 Folio e cobrança
- **Finalidade:** registrar charges + payments
- **Base legal:** Art. 7 II (obrigação legal — Receita)
- **Retenção:** 5 anos

### 4.2 Nota fiscal
- **Finalidade:** emissão fiscal de hospedagem
- **Base legal:** Art. 7 II
- **Dados:** CPF/CNPJ do tomador, valor, descrição
- **Retenção:** 5 anos
- **Sub-operador:** emissor SEFAZ municipal

### 4.3 OCR de notas (despesas)
- **Finalidade:** extrair dados de NF de fornecedor
- **Base legal:** Art. 7 V
- **Sub-operador:** Anthropic Claude (sem retenção)
- **Dados:** imagem da nota, dados extraídos
- **Retenção:** imagem deletada após processamento

### 4.4 Aprovações e CAPEX
- **Dados:** quem solicitou, quem aprovou, comentários
- **Retenção:** 5 anos

---

## Grupo 5 — Comunicação

### 5.1 Chat interno (equipe)
- **Finalidade:** comunicação operacional
- **Base legal:** Art. 7 V
- **Dados:** mensagens, anexos, leituras
- **Retenção:** 1 ano + opt-in de exportação pelo titular

### 5.2 Notificações push
- **Finalidade:** alertas operacionais
- **Base legal:** Art. 7 V
- **Dados:** endpoint do push, keys p256dh/auth
- **Retenção:** até desinstalação ou revogação

### 5.3 Email transacional
- **Finalidade:** confirmação de reserva, password reset, etc.
- **Base legal:** Art. 7 V
- **Sub-operador:** AWS SES / Resend
- **Retenção:** logs 30 dias

### 5.4 Email marketing
- **Finalidade:** campanhas para hóspedes (opt-in)
- **Base legal:** Art. 7 I — consentimento
- **Retenção:** até revogação do opt-in

---

## Grupo 6 — Reviews e reputação

### 6.1 Reviews e NPS
- **Finalidade:** captura de feedback + análise de sentimento
- **Base legal:** Art. 7 I (consentimento ao responder pesquisa)
- **Dados:** stars, comment, sentiment, autor
- **Retenção:** 3 anos para análise agregada
- **Anonimização:** comentários anonimizados após 3 anos

---

## Grupo 7 — Logs e auditoria

### 7.1 Event log (mutations)
- **Finalidade:** trilha de auditoria de cada ação
- **Base legal:** Art. 7 IX — legítimo interesse
- **Dados:** ator, ação, entidade afetada, payload sanitizado
- **Retenção:** 6 meses rotativos
- **Segurança:** append-only (sem UPDATE/DELETE permitido pelas RLS)

### 7.2 Audit log de login
- **Finalidade:** detectar acessos suspeitos
- **Dados:** user_id, IP, user agent, sucesso/falha, timestamp
- **Retenção:** 90 dias

### 7.3 Push subscriptions
- **Finalidade:** entregar notificações
- **Retenção:** até revogação

---

## Grupo 8 — Direitos do titular

### 8.1 Export de dados (Art. 18 II)
- **Finalidade:** atender direito de portabilidade
- **Implementação:** RPC `export_user_data(uuid)` + endpoint
  `POST /api/account/export`
- **Formato:** JSON estruturado
- **Disponível em:** `/settings/account`

### 8.2 Anonimização (Art. 18 IV)
- **Finalidade:** atender direito de eliminação
- **Implementação:** RPC `anonymize_profile(uuid)` + endpoint
  `POST /api/account/delete`
- **Efeito:** profile + messages + notifications anonimizados;
  wellness HARD-DELETED (Art. 11 minimização)
- **Bloqueio:** sole owner de propriedade não pode anonimizar (transferir
  ownership primeiro)
- **Disponível em:** `/settings/account`

### 8.3 Revogação de consentimento (cookies)
- **Implementação:** banner + `/settings/account`
- **Efeito:** cookies não essenciais removidos em tempo real

---

## Notas finais

- Este ROPA é revisado a cada 6 meses ou quando há nova feature que
  trata dados pessoais.
- Mudanças materiais geram nova versão (1.x, 2.x).
- DPO mantém cópia controlada deste documento em
  `/etc/menova/lgpd/ROPA-vN.pdf` (acesso restrito).
- Em caso de incidente, consulta a este registro é obrigatória para
  notificação à ANPD (`INCIDENT_RESPONSE.md`).
