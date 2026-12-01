# Política de Privacidade · Mobius Hotel

**Versão 1.0** · Vigente a partir de 15/05/2026 · Última revisão: 15/05/2026

A Menova Tecnologia Ltda. ("Menova", "nós") opera o Mobius Hotel,
plataforma de gestão hoteleira (hospitality OS) destinada a boutique
hotels. Esta Política descreve o tratamento de dados pessoais que
realizamos enquanto **controladora** (do colaborador que opera o
sistema) e **operadora** (dos hóspedes cadastrados pelos hotéis
contratantes), nos termos da Lei nº 13.709/2018 (LGPD).

---

## 1. Identificação do controlador

- **Razão social:** Menova Tecnologia Ltda.
- **CNPJ:** [a preencher antes do go-live]
- **Endereço:** São Paulo, SP
- **Encarregado (DPO):** Lucas Lacerda · `dpo@menova.tech`

Para o tratamento de dados de hóspedes inseridos pelos hotéis na
plataforma, o **hotel contratante é o controlador** e a Menova atua
como **operadora** (Art. 5 VII LGPD).

---

## 2. Dados pessoais que tratamos

### 2.1 Do usuário operador (colaborador do hotel)
- Identificação: nome completo, email, telefone, foto de perfil, número
  de documento
- Vínculo: hotel(s) em que atua, função, datas de admissão/desligamento
- Operacionais: log de ações no sistema, IP de acesso, geolocalização
  aproximada, dispositivo, idioma preferido
- Contas vinculadas: tokens de SSO (Google, Apple), preferências de MFA

### 2.2 Do hóspede cadastrado pelo hotel
- Identificação: nome, email, telefone, documento (CPF/passaporte),
  data de nascimento, nacionalidade
- Reserva: datas, quarto, valor, canal, requisitos especiais
- Pagamento: status do folio (NÃO armazenamos cartão — gateway é
  PCI-compliant externo)
- Histórico: estadias anteriores, preferências, restrições alimentares,
  alergias

### 2.3 Dados sensíveis (Art. 11 LGPD)
- **Saúde:** alergias e restrições registradas em "preferências do
  hóspede" — base legal: consentimento explícito (formulário de
  pré-check-in)
- **Wellness (spa):** sessões, biometria, sinais vitais — quando
  aplicável, com consentimento específico

---

## 3. Finalidades do tratamento

1. **Execução do contrato** entre Menova e o hotel (Art. 7 V)
2. **Cumprimento de obrigação legal** (registros fiscais, hospedagem
   art. 23 Lei 11.771/08)
3. **Exercício regular de direitos** (cobrança, defesa em ação)
4. **Legítimo interesse** (Art. 7 IX) para:
   - Segurança da informação (logs de auditoria)
   - Melhoria do produto (estatísticas agregadas)
5. **Consentimento específico** (Art. 7 I) para:
   - Marketing direto (campanhas, email opt-in)
   - Cookies não essenciais (analytics, funcionais)
   - Tratamento de dados de saúde (alergias, wellness)

---

## 4. Bases legais por categoria

| Categoria | Base legal | Artigo |
|---|---|---|
| Cadastro de usuário | Execução de contrato | Art. 7 V |
| Login + sessão | Execução de contrato | Art. 7 V |
| Dados do hóspede | Operadora — base do hotel | Art. 39 |
| Folio + pagamento | Cumprimento legal | Art. 7 II |
| Logs de auditoria | Legítimo interesse | Art. 7 IX |
| Wellness / saúde | Consentimento específico | Art. 11 II a |
| Marketing | Consentimento | Art. 7 I |
| Cookies essenciais | Necessidade técnica | Art. 7 V |
| Cookies analytics | Consentimento | Art. 7 I |

---

## 5. Compartilhamento (subprocessadores)

| Subprocessador | Finalidade | Localização | Salvaguardas |
|---|---|---|---|
| Supabase Inc. | Banco de dados + auth | EUA (us-east-1) ou SP (sa-east-1) | SCC, ISO 27001, SOC 2 |
| Vercel Inc. | Hospedagem da aplicação | Global edge | DPA, SOC 2 |
| Anthropic PBC | OCR de notas fiscais | EUA | DPA, sem retenção de dados de cliente |
| Sentry (Functional) | Monitoramento de erros | EUA / UE | DPA, PII scrubbing |
| Stripe / Pagar.me | Pagamentos (gateway) | BR/EUA | PCI-DSS, dados de cartão NÃO armazenados pela Menova |
| AWS SES / Resend | Envio de email | EUA / UE | DPA |

Lista atualizada disponível em `docs/LGPD/SUBPROCESSADORES.md`.

---

## 6. Transferência internacional

Alguns subprocessadores operam fora do Brasil (EUA, UE). Adotamos
salvaguardas previstas no Art. 33 LGPD:
- Cláusulas Contratuais Padrão (SCC) com cada subprocessador
- Verificação de adequação do país (UE — adequada por decisão ANPD;
  EUA — DPA com cláusulas equivalentes)

---

## 7. Direitos do titular (Art. 18)

Você pode exercer a qualquer tempo:

| Direito | Como exercer | Prazo de resposta |
|---|---|---|
| I — Confirmação | Email `dpo@menova.tech` | 15 dias |
| II — Acesso / portabilidade | `/settings/account` → "Baixar meus dados" | imediato (JSON) |
| III — Correção | `/settings/profile` | imediato |
| IV — Anonimização / eliminação | `/settings/account` → "Excluir minha conta" | até 15 dias |
| V — Portabilidade | mesmo que II | imediato |
| VI — Eliminação de dados consentidos | `/settings/account` ou email | até 15 dias |
| VII — Informação sobre compartilhamento | esta política, seção 5 | — |
| VIII — Informação sobre consequência de não consentir | esta política | — |
| IX — Revogação do consentimento | `/settings/account` ou cookie banner | imediato |

---

## 8. Retenção e eliminação

| Categoria | Retenção | Justificativa |
|---|---|---|
| Dados de cadastro de usuário | Enquanto contrato vigente | Art. 16 I |
| Dados de hóspede | 5 anos após último check-out | Art. 23 Lei 11.771/08 |
| Folio + nota fiscal | 5 anos | Receita Federal |
| Logs de auditoria | 6 meses (rotativo) | Legítimo interesse + segurança |
| Wellness / saúde | Eliminado imediatamente após sessão (sem retenção) | Art. 11 + minimização |
| Email marketing | Até revogação do opt-in | — |

Após o prazo, os dados são **anonimizados** (Art. 18 IV — manutenção
apenas estatística agregada) ou **eliminados** (em campos sensíveis).

---

## 9. Segurança da informação

Aplicamos medidas técnicas e administrativas:
- TLS 1.3 em todas as comunicações
- Criptografia at-rest no banco (AES-256, gerenciado por Supabase)
- Senhas armazenadas com hash bcrypt (12 rounds)
- MFA (TOTP) obrigatório para roles administrativas
- Row Level Security (RLS) — cada usuário só vê dados do seu hotel
- Logs de auditoria imutáveis (event_log append-only)
- Backup diário com retenção de 30 dias
- Treinamento periódico de segurança para o time

---

## 10. Cookies e tecnologias similares

| Tipo | Finalidade | Necessita consentimento? |
|---|---|---|
| Essencial | Sessão de login, idioma | Não (Art. 7 V) |
| Funcional | Preferências (tema, layout) | Sim — opt-in |
| Analytics | Estatísticas anônimas de uso | Sim — opt-in |
| Marketing | Não usamos | — |

O banner de cookies aparece na primeira visita. Você pode revogar a
qualquer momento em `/settings/account` → "Cookies".

---

## 11. Incidente de segurança (Art. 48)

Em caso de incidente que possa acarretar risco aos titulares,
notificaremos a ANPD e os titulares afetados em até **48 horas** após
a ciência. O procedimento completo está em `docs/LGPD/INCIDENT_RESPONSE.md`.

---

## 12. Contato com o Encarregado (DPO)

- **Email:** `dpo@menova.tech`
- **Resposta em até:** 15 dias úteis
- **Formulário web:** [a implementar — `/dpo`]

Caso a resposta não seja satisfatória, você pode acionar a ANPD em
`gov.br/anpd` ou pela ouvidoria.

---

## 13. Atualizações desta política

Esta política pode ser atualizada periodicamente. Mudanças materiais
serão comunicadas com 30 dias de antecedência via email e banner no
sistema. A versão vigente fica sempre em `/privacy`. Versões
anteriores ficam arquivadas em `docs/LGPD/HISTORICO/`.

---

## 14. Hierarquia jurisdicional

Esta política é regida pela legislação brasileira. Foro: comarca de
São Paulo/SP. Disputas serão tratadas em conformidade com a LGPD
(Lei 13.709/18), Marco Civil da Internet (Lei 12.965/14) e Código de
Defesa do Consumidor (Lei 8.078/90) quando aplicável.

---

## 15. Glossário

- **Titular:** pessoa natural a quem se referem os dados (Art. 5 V)
- **Controlador:** quem decide sobre o tratamento (Art. 5 VI)
- **Operador:** quem executa o tratamento em nome do controlador
  (Art. 5 VII)
- **DPO / Encarregado:** ponto focal pra comunicação com ANPD e
  titulares (Art. 41)
- **ANPD:** Autoridade Nacional de Proteção de Dados
- **Tratamento:** qualquer operação com dado pessoal (Art. 5 X)
