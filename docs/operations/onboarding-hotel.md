# Runbook: implantação de um hotel novo

Passo a passo para colocar um hotel boutique (5 a 30 quartos) no Mobius
Hotel, do contrato ao go-live. Meta: hotel operando em até 10 dias úteis.

Responsáveis: **CS** (implantação Mobius), **gerente** do hotel, **dono**.
Cada etapa termina com um critério de saída. Não pule etapa: a importação
de reservas depende de quartos e tarifas corretos.

---

## Linha do tempo sugerida

| Dia | Etapa | Quem |
|---|---|---|
| D-10 | 1. Kickoff e coleta de dados | CS + dono |
| D-9 | 2. Cadastro da propriedade e usuários | CS |
| D-8 | 3. Quartos, tipos e planos tarifários | CS + gerente |
| D-7 | 4. Fiscal, pagamentos e políticas | CS + contador do hotel |
| D-6 | 5. Integrações (canais, motor, fechaduras, marketing) | CS |
| D-5 | 6. Importação: hóspedes, tarifas, reservas futuras | CS + gerente |
| D-4 a D-2 | 7. Treinamento por função | CS |
| D-1 | 8. Ensaio geral e congelamento do sistema antigo | gerente |
| D0 | 9. Go-live | todos |
| D+1 a D+14 | 10. Acompanhamento | CS |

---

## 1. Kickoff e coleta de dados

Pedir ao hotel, em uma pasta compartilhada:

- Razão social, CNPJ, inscrição municipal, endereço, fuso horário.
- Lista de quartos: número, andar, tipo, capacidade.
- Tipos de quarto (código curto, ex.: STD, DLX, STE) e planos tarifários
  (BAR, não reembolsável, com café etc.).
- Exportações do sistema atual (ou planilhas), em CSV ou XLSX:
  - **Hóspedes**: nome, CPF ou documento, e-mail, telefone, nascimento,
    nacionalidade, cidade/UF, se aceita marketing.
  - **Tarifas**: tipo de quarto, plano, data ou período, valor da diária.
  - **Reservas futuras**: localizador (código externo), hóspede, CPF,
    e-mail, entrada, saída, tipo de quarto, valor total, valor já pago,
    canal, status.
- Acessos: channel manager/OTAs, gateway de pagamento, emissor fiscal
  (Focus NFe ou PlugNotas), WhatsApp, e-mail, fechaduras, RD Station.
- Quem é quem: dono, gerente, recepção, governança, manutenção.

Modelos CSV de cada importação: baixar em **Integrações → Importar dados**
(`/manager/settings/import`, botão "Baixar modelo CSV").

**Consentimento de marketing (LGPD):** só marque "aceita marketing" para
quem o hotel tem prova de consentimento (ficha, formulário, opt-in do site).
O Mobius registra a origem como `import` com o lote como evidência.

Saída: pasta completa e data de go-live acordada.

## 2. Cadastro da propriedade e usuários

1. Criar a propriedade (`/setup/new-property` ou app admin) com CNPJ, fuso
   e moeda BRL.
2. Criar os usuários no app admin (não há auto-cadastro) e vincular com o
   papel certo: `owner`, `manager`, `staff`.
3. Ativar MFA para dono e gerente (`/settings/security`).
4. Conferir `/manager/preferences` (horários de check-in/out, regras).

Saída: dono e gerente entram, veem só o próprio hotel e têm MFA.

## 3. Quartos, tipos e planos tarifários

1. Tipos de quarto com **o mesmo código** usado nas planilhas
   (`/manager/rooms`). O importador casa tipo por código, nome ou id.
2. Quartos com número igual ao do sistema antigo (o importador de reservas
   usa o número para manter a atribuição).
3. Planos tarifários (`/manager/rates`): códigos iguais aos da planilha.
   O primeiro plano ativo é o padrão.
4. Políticas de cancelamento, pacotes e códigos promo, se houver.

Saída: inventário bate com o sistema antigo (contagem por tipo).

## 4. Fiscal, pagamentos e políticas

1. `/manager/fiscal`: regime, alíquota de ISS, taxa de serviço, NFS-e/NFC-e
   em homologação primeiro.
2. `/manager/integrations`: gateway de pagamento (sandbox → live).
3. Check-in online (`/manager/settings/checkin-online`): documento,
   assinatura, pagamento.
4. Templates de mensagens (`/manager/settings/templates`).

Saída: uma nota de teste emitida em homologação e um pagamento de teste no
sandbox.

## 5. Integrações

Em `/manager/integrations`, cadastrar e clicar em **Testar conexão**:

- Channel manager (Channex ou MyAllocator) e mapeamento de tipos/planos.
  Manter o kill switch fechado até o D0.
- Motor de reservas (`/manager/direct-booking`): slug, fotos, política.
- WhatsApp / e-mail.
- Fechaduras (TTLock), se houver.
- **RD Station Marketing** (tipo "Marketing"): chave de API ou app OAuth
  (client_id, client_secret, refresh_token). O envio só inclui hóspedes com
  consentimento de marketing por e-mail; segmentos e tags do CRM viram tags
  `mobius-*`. Sincronização manual por `POST /api/integrations/rdstation/sync`
  ou pelo cron diário.

Saída: todas as integrações com status "conectado" (ou "pendente" quando o
provedor não tem teste automático).

## 6. Importação de dados

Tela: `/manager/settings/import`. Ordem obrigatória:
**hóspedes → tarifas → reservas futuras.**

Para cada arquivo:

1. Escolher o tipo, informar o sistema de origem e soltar o CSV/XLSX
   (até 15 MB; 5.000 linhas, ou 2.000 para reservas; divida se passar).
2. **Colunas**: conferir o mapeamento sugerido. Campos com `*` são
   obrigatórios.
3. **Conferir**: checagem rápida no navegador (datas, CPF, valores).
4. **Simular**: o servidor valida linha a linha sem gravar nada no hotel:
   - CPF com dígito verificador, e-mail, datas (DD/MM/AAAA, AAAA-MM-DD ou
     data do Excel).
   - Duplicados no arquivo (CPF, e-mail, código externo, mesma tarifa).
   - Já existentes no Mobius: hóspede por CPF e depois e-mail (só preenche
     campos vazios); reserva pelo código externo (ignorada); tarifa por
     plano, tipo e data (preço substituído).
   - Reservas: tipo de quarto, entrada a partir de hoje, até 90 noites e
     **disponibilidade acumulada** na ordem do arquivo. Conflito vira erro
     na linha; nunca há overbooking silencioso.
5. Corrigir: "Baixar linhas com problema" gera um CSV com o motivo de cada
   linha. Corrija na origem e importe só essas linhas em um novo lote, ou
   ajuste o cadastro (ex.: criar o tipo de quarto) e use "Simular de novo".
6. **Importar**: aplica as linhas prontas em blocos, revalidando com o
   inventário travado. Linhas com erro ficam de fora.
7. Conferir amostras: abrir 3 reservas importadas (código MH, folio aberto,
   valor igual ao do sistema antigo) e 3 hóspedes.

Pagamentos já recebidos no sistema antigo **não** viram lançamento
automático: ficam em observação interna na reserva ("Pago no sistema
anterior: R$ …"). Lance cada sinal no folio na conciliação (etapa 8).

**Desfazer:** "Desfazer importação" remove reservas sem lançamento,
hóspedes sem vínculo e devolve tarifas ao valor anterior. O que já foi
usado (check-in, pagamento, tarifa alterada depois) fica, marcado como
"mantida" com o motivo. Reimportar o mesmo arquivo depois do desfazer é
seguro.

Saída: contagem de reservas futuras por mês bate com o sistema antigo;
nenhuma linha com erro sem explicação.

## 7. Treinamento por função

| Público | Duração | Conteúdo |
|---|---|---|
| Recepção | 2 × 1h30 | Hoje, reservas, walk-in, check-in/out, folio, pagamentos, pré-check-in, quiosque, inbox |
| Governança | 1h | Governança, status de quartos, achados e perdidos, lavanderia |
| Manutenção | 45 min | Chamados, preventiva, equipamentos |
| Gerente | 2h | Tarifas, canais, receita, auditoria noturna, fechamento de caixa, relatórios, importação, LGPD |
| Dono | 1h | Painel do dono, prontidão, resumos, aprovações, financeiro, Pergunte ao Mobius |

Material: roteiro por tela com o hotel de demonstração (`hc-demo-01`).
Atalhos de teclado: Ctrl+N, F2, Esc, Ctrl+Enter.

Saída: cada pessoa fez um check-in e um check-out de teste sozinha.

## 8. Ensaio geral e congelamento (D-1)

1. Congelar o sistema antigo para novas reservas às 18h (ou fechar a venda
   nos canais).
2. Exportar de novo as reservas criadas desde a importação e importar só as
   novas (o código externo evita duplicar).
3. Conciliação: lançar no folio os sinais/pré-pagamentos das reservas
   importadas; conferir saldo dos hóspedes na casa.
4. Hóspedes na casa: entram por walk-in no Mobius (o importador aceita só
   entrada a partir de hoje).
5. Ensaio da auditoria noturna em `/manager/night-audit` (prévia).

Saída: lista de chegadas do D0 idêntica nos dois sistemas.

## 9. Go-live (D0)

- [ ] Kill switch de canais aberto; ARI enviado e conferido em uma OTA.
- [ ] Motor de reservas publicado no site do hotel.
- [ ] Fiscal em produção (primeira nota real emitida e conferida).
- [ ] Gateway em produção.
- [ ] Primeiro check-in real feito pela recepção.
- [ ] Auditoria noturna rodada no fim do dia.
- [ ] Sistema antigo em modo somente leitura (guardar acesso por 90 dias).

## 10. Acompanhamento (D+1 a D+14)

- D+1, D+3, D+7, D+14: chamada de 20 min com o gerente.
- Conferir diariamente: overbooking em `/manager/channels`, erros de
  integração em `/manager/integrations`, lotes de importação "mantidos".
- Coletar pedidos e problemas no canal de suporte com SLA combinado.

---

## Checklist de implantação

- [ ] Propriedade criada, CNPJ e fuso corretos
- [ ] Usuários criados com papel certo; MFA de dono e gerente
- [ ] Tipos de quarto e quartos batem com o sistema antigo
- [ ] Planos tarifários com os mesmos códigos da planilha
- [ ] Fiscal em homologação testado; depois produção
- [ ] Pagamentos em sandbox testados; depois produção
- [ ] Channel manager conectado e mapeado
- [ ] Motor de reservas configurado
- [ ] Mensageria (WhatsApp/e-mail) testada
- [ ] RD Station conectado (se o hotel usa) e primeira sincronização feita
- [ ] Hóspedes importados (lote sem erros pendentes)
- [ ] Tarifas importadas para pelo menos 12 meses
- [ ] Reservas futuras importadas e conferidas por mês
- [ ] Sinais conciliados no folio
- [ ] Hóspedes na casa lançados por walk-in
- [ ] Treinamento concluído por função
- [ ] Go-live feito e auditoria noturna do D0 rodada

## Problemas comuns

| Sintoma | Causa | Ação |
|---|---|---|
| "Tipo de quarto não existe" | código diferente na planilha | criar/ajustar o tipo e "Simular de novo" |
| "Sem disponibilidade" | inventário menor que o do sistema antigo, bloqueios ou reservas duplicadas | conferir quartos fora de serviço e duplicidade no sistema antigo |
| "CPF inválido" | CPF digitado errado na origem | corrigir na origem; sem CPF, use e-mail |
| "Entrada no passado" | hóspede já na casa | lançar por walk-in |
| Acentos trocados | CSV em Windows-1252 | o importador detecta; se persistir, salve como "CSV UTF-8" |
| .xls antigo | formato binário | salvar como .xlsx ou CSV |
