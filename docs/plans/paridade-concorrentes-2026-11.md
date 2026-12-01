# Domus / Mobius Hotel: paridade competitiva e roadmap de produto

**Data:** 30/11/2026. **Autor:** Head de Produto.

**Base de evidência.** Este documento se apoia em quatro pesquisas de concorrentes (enterprise, boutique, Brasil, jornada do hóspede e revenue), no inventário funcional do repositório e em duas auditorias, uma de UX/UI/marca e outra de backend. As auditorias foram feitas sobre o HEAD `42f6e42` (rebrand Domus → Mobius Hotel + DS v3 Liquid Glass). Desde então entraram os commits `0c25032` (núcleo de integrações por hotel; a migration `106_integrations_core.sql` agora está commitada), `98b03c5` e `15816bf` (checkpoints de outros agentes), e há mudanças não commitadas no working tree. Por isso, as contagens podem variar alguns pontos percentuais.

**Princípio.** "Copiar funções" significa replicar **capacidades**. Não se copia código, UI, marca, textos ou assets de terceiros.

---

## 1. Resumo executivo

1. O núcleo PMS do Domus é real e amplo. Reserva, folio, night audit, tarifas com restrições, governança, F&B, spa, MICE, DRE, forecast e rede já gravam no banco, com RLS por hotel e trilha de auditoria.
2. O que impede vender hoje é a conectividade, não a profundidade. Nenhuma integração externa funciona de ponta a ponta (OTAs, pagamentos, NFS-e, FNRH, mensagens), e o motor direto não reserva.
3. Há bugs bloqueantes comprovados:
   - o webhook do MyAllocator falha em 100% das chamadas;
   - há overbooking entre canais;
   - reserva e folio são gravados pelo browser;
   - o pagamento confirmado não chega ao folio;
   - há credenciais de owner versionadas no git.
4. O compliance brasileiro é obrigação e também oportunidade. A FNRH Digital é obrigatória desde 20/04/2026 e a NFS-e nacional desde 01/2026. A NFS-e com IBS/CBS vale desde 01/10/2026, sem rejeição até 31/12/2026. Os players globais dependem de parceiros para isso.
5. Diferenciais reais: a camada do proprietário (aprovações, CAPEX, desvios, digest com IA), o back-office com DRE dentro do PMS, SOPs e operação da casa, e outlets próprios (F&B, spa e MICE).
6. O rebrand atual troca a paleta e aplica vidro sobre 6.521 classes cruas. Ainda não tem tokens semânticos nem componentes adotados, falha em contraste AA e ignora reduced-motion.
7. A Onda 0 consolida o design system e, em paralelo, resolve a higiene de segurança e CI. A Onda 1 fecha os gaps de venda: canais, Pix/cartão, FNRH, NFS-e, mensageria, motor direto, check-in online e integridade de dados.
8. A Onda 2 leva à paridade com Cloudbeds e RoomRaccoon: inbox, upsell, portal do hóspede, revenue com comp set, governança v2 e API. A Onda 3 diferencia com IA em português: agente no WhatsApp, copiloto, MCP e automações.
9. O dono precisa decidir: o nome (colide com o módulo Möbius), a estratégia de canais, o PSP, o emissor fiscal, o provedor de WhatsApp e onde vive o backend de integrações.
10. O prazo regulatório mais próximo é 31/12/2026, fim da janela sem rejeição da NFS-e com IBS/CBS. A especificação oficial vigente precisa ser validada agora.

---

## 2. Matriz de paridade por categoria

**Siglas dos concorrentes.**

| Grupo | Siglas |
|---|---|
| Enterprise | MW Mews, AP Apaleo, OP Oracle OPERA Cloud |
| Boutique | CB Cloudbeds, LH Little Hotelier, RR RoomRaccoon |
| Brasil | OB Omnibees, HS HSystem, DB Desbravador, TV TOTVS CMNet, HO Hospedin, SB Silbeck |
| Jornada do hóspede e revenue | DV Duve, CN Canary, OK Oaky, RV Revinate, ID IDeaS, DT Duetto, AT Atomize/Mews RMS |

**Convenções.**
- **Relevância:** a maior nota atribuída entre as pesquisas. "—" indica um item que só o Domus tem, sem nota na pesquisa.
- **Domus hoje:**
  - *real*: funciona de ponta a ponta no banco;
  - *parcial*: existe uma parte real, mas não fecha o fluxo;
  - *mock*: a tela ou rota existe, mas o resultado é simulado ou stub;
  - *ausente*: não há evidência no código.
- **Onda:** 0 a 3; "—" já atende (manter); "Backlog" fica fora das ondas por relevância baixa ou por decisão.
- **†** marca um item que a pesquisa não verificou na web.

### 2.1 Reservas & Front Desk

| Funcionalidade | Quem tem | Rel. | Domus hoje | Onda |
|---|---|---|---|---|
| Mapa/tape chart por quarto com drag-and-drop, trava de quarto e sync multiusuário | MW, AP, OP, CB, RR, LH, HO, DB, SB, TV | 5 | parcial: vista lista/timeline e `RoomCalendar` só de leitura | 1 |
| Criação atômica de reserva (multi-quarto, walk-in, cotação no servidor) | todos os PMS pesquisados | 5 | parcial: fluxo real, mas com 3–4 inserts no browser e sem transação | 1 |
| Ciclo da reserva: check-in/out, no-show, cancelamento com taxa, troca de quarto, reverter | todos os PMS pesquisados | 5 | real (RPCs 030–033, 052) | — |
| Painel do dia (chegadas, saídas, in-house, pendências) | RR, LH, OP | 5 | real (`/manager/today`, `manager_dashboard_v2`) | — |
| Pré-chegadas com ETA/ETD e lembretes datados por departamento | OP | 4 | parcial: painel de pré-check-ins real, sem ETA e sem lembretes | 2 |
| Night audit automático agendado + regras que impedem reabrir estadia passada | OP, AP, CB, RR | 5 | parcial: `run_night_audit` real, porém manual, sem PDF e sem regras | 1 |
| Grupos/allotments com pickup, cutoff e release automático | AP, OP, MW, CB, RR, HO, TV, DB, OB | 4 | parcial: blocos com pickup reais, sem release no cutoff | 2 |
| Rooming list: geração, importação CSV, importação por IA | CB, RR, HO, MW (IA) | 4 | parcial: geração real, sem importação | 2 (IA: 3) |
| Lista de espera e hold de quartos | OP | 2 | parcial: `waitlist_promote` sem consumidor, sem hold | 1 (religar) |
| Day use e espaços que não são quartos, vendidos por hora | MW, CB, HO | 3 | parcial: salões MICE com grade, sem day use | 2 |
| Check-out em lote das saídas com saldo zero | OP | 3 | ausente | 2 |
| Atribuição automática de quartos (regras / IA) | RR, OP (IA) | 3 | ausente | 2 (IA: 3) |
| Ficha de registro impressa ou assinada em tablet | CB, RR, CN | 4 | ausente | 1 (com 1.8) |
| Cadastro de hóspede e acompanhantes com histórico e CEP automático | HO, DB, SB, TV | 5 | parcial: CRM real e acompanhantes no pré-check-in; CEP automático sem evidência | 1 |
| Check-in expresso no balcão com pré-check-in recuperado por CPF/passaporte/gov.br | TV, HO, SB | 5 | parcial: aprova o pré-check-in próprio, sem gov.br | 1 |
| Empresas/agências com tarifa acordo aplicada sozinha na reserva | DB, HO, HS, OB | 4 | parcial: contratos reais, sem aplicação automática | 1 (religar) |
| App móvel de recepção (check-in rápido, edição) | OP, MW | 4 | parcial: o PWA `/staff` cobre governança, não recepção; faltam 20 módulos no drawer mobile | 0 (nav) / 2 |
| Contratos de long stay com assinatura eletrônica | MW, OB | 2 | ausente | Backlog |

### 2.2 Distribuição & Channel

| Funcionalidade | Quem tem | Rel. | Domus hoje | Onda |
|---|---|---|---|---|
| Channel manager bidirecional (ARI, reservas, modificações, cancelamentos) | MW, CB, LH, RR, HS, OB, HO, DB, SB, TV | 5 | parcial: cliente MyAllocator real, mas webhook falha em 100%, ARI não agendado e `channel_sync_now` simulado com `random()` | 1 |
| Disponibilidade por tipo de quarto sem overbooking entre canais | pré-requisito de todos | 5 | parcial: `public_availability` ignora reservas sem quarto (overbooking reproduzido) | 1 |
| Kill switch: fechar venda em todos os canais com um clique | RR | 4 | ausente (o stop-sell por data existe) | 1 |
| Tarifas e restrições por canal (markup/markdown) e edição em massa | RR, CB, LH, OB, HS | 5 | parcial: `bulk_update_rates` real, sem a dimensão canal | 2 |
| Mapeamento por canal e produção/comissão por canal | OB, HS | 4 | parcial: receita por canal real nos analíticos; mapeamento limitado | 2 |
| Google Hotel Ads / Free Booking Links e metabuscadores | CB, LH, RR, OB, DB | 5 | ausente | 2 |
| Reconquistar hóspede de OTA para o canal direto | OK, RV | 5 | ausente | 2 |
| Distribuição para assistentes de IA (MCP/plugins) | LH, AP; tendência (Mirai, Lighthouse) | 4 | ausente | 3 |
| Webhooks de ARI para canais e metabuscadores | AP, OP | 3 | ausente | 2 (com API v1) |
| Promoções nativas de OTA geridas no PMS | CB | 3 | ausente | Backlog |
| B2B: operadoras, agências, TMCs, wholesalers | HS, OB, LH | 3 | ausente | Backlog (via parceiro) |
| GDS (Sabre/Amadeus) | OB | 2 | ausente | Backlog |
| Conteúdo de distribuição centralizado | OP | 2 | ausente | Backlog |
| Comissões de agente de viagem no perfil da agência | OP | 2 | ausente | Backlog |

### 2.3 Motor de Reservas Direto

| Funcionalidade | Quem tem | Rel. | Domus hoje | Onda |
|---|---|---|---|---|
| Motor transacional (busca, cotação, pagamento, confirmação) | MW, CB, LH, RR, OB, HS, HO, DB, SB | 5 | parcial: `/book/[slug]` só mostra disponibilidade, sem botão de reservar | 1 |
| Embutido no site do hotel (widget/imersivo) com tracking de conversão | CB, MW | 5 | ausente | 1 |
| Extras, pacotes e códigos promocionais no checkout | MW, LH, RR, CB, OB, HS, HO, DB, SB | 5 | ausente no motor (promo e pacotes existem só no back-office) | 1 |
| Motor mobile-first + botão de reserva no Instagram/Facebook | LH | 4 | ausente (a grade força scroll horizontal no celular) | 1 |
| Multi-idioma e multimoeda | MW, LH, CB, RR, DB, OB | 4 | ausente (pt-BR fixo) | 1 (i18n) / 2 (moeda) |
| Cotação com fechamento em um clique e link de pagamento Pix/cartão | HS, OB | 5 | ausente | 1 |
| Recuperação de reserva abandonada | OB, HS, RV | 5 | ausente | 2 |
| Central de reservas para venda assistida + leads de ligações não convertidas | OB, RV | 4 | parcial: criação manual real, sem cotação nem leads | 2 |
| Vale-presente | RR | 4 | ausente | 2 |
| Desconto exclusivo mobile/direto e upgrade automático no canal direto | HS, OB | 4 | ausente | 2 |
| Booking API headless | AP, OP | 3 | ausente | 2 (API v1) |
| Webchat com IA no site que leva ao motor | CN, RV | 5 | ausente | 3 |
| Website builder hoteleiro (inclusive gerado por IA) | CB, LH, RR, HS, OB | 5 | ausente | Backlog (decisão D10) |
| Motor de long stay 30/60/90/180 dias | OB | 2 | ausente | Backlog |

### 2.4 Revenue & Pricing

| Funcionalidade | Quem tem | Rel. | Domus hoje | Onda |
|---|---|---|---|---|
| Rate plans, tarifas e restrições (CTA/CTD, LOS, stop-sell) com edição em massa | todos os PMS pesquisados | 5 | real; `validate_los_for_rate_plan` sem consumidor | 1 (religar) |
| Políticas de cancelamento com cálculo de multa | todos os PMS pesquisados | 5 | real (cálculo e snapshot); a multa não é cobrada (gateway stub) | 1 (cobrança) |
| Pacotes | MW, OB, HS, LH, RR | 5 | parcial: CRUD real; `auto_apply_package_discount` sem consumidor | 1 (religar) |
| Grade única de disponibilidade, tarifa e restrição com log de alterações | OP | 4 | parcial: grade real, sem histórico filtrável | 2 |
| Tarifas derivadas (pai/filho), corporativas, por ocupação | AP, OP, MW | 4 | parcial: promo e contratos reais, sem derivação | 2 |
| Preço dinâmico por regras (ocupação, antecedência, ritmo) com piso e teto | RR, OB, HO, DB, SB | 5 | parcial: yield heurístico real (ocupação + pickup de 7 dias), aplicação manual, sem piso/teto | 2 |
| Rate shopper / comp set com regras reativas | LH, RR, CB, HS, OB, MW, ID, AT | 5 | ausente | 2 |
| Paridade tarifária entre OTAs e site | LH, OB, HO | 4 | ausente | 2 |
| Eventos locais e feriados no preço (Carnaval, réveillon, feriadões) | DT, AT, LH | 5 | ausente | 2 (calendário BR) / 3 (dados externos) |
| RMS com recomendação explicada e Autopilot dentro de limites | AT, CB, RR, DT, ID, HS, TV | 5 | ausente (o yield não explica nem automatiza) | 3 |
| Forecast de demanda e orçamento | AT, ID, DT | 4 | real (180 dias + orçamento vs. realizado) | — (IA de 24 meses: 3) |
| Alertas de mercado e de pickup no celular | LH, ID, AT | 4 | ausente | 3 |
| Restrições sugeridas e preço por duração da estadia | AT, ID | 4 | ausente | 3 |
| Revenue pelo celular | AT, LH | 5 | parcial: telas responsivas, mas yield e tarifas ficam fora do drawer mobile | 0 (nav) |
| Descrições de tarifa geradas por IA | OP | 3 | ausente | 3 |
| Cotação de grupo com cálculo de deslocamento | DT, ID, AT | 3 | ausente | Backlog |
| Preço dinâmico de auxiliares e espaços de evento | MW, DT, ID | 3 | ausente | Backlog |
| Inteligência de demanda de mercado; Open Pricing; preço por simulação/RL | OB, DT | 3 | ausente | Backlog |

### 2.5 Pagamentos & Faturamento

| Funcionalidade | Quem tem | Rel. | Domus hoje | Onda |
|---|---|---|---|---|
| Gateway integrado com tokenização, 3DS/antifraude e carteiras digitais | MW, AP, OP, CB, LH, RR, OB | 5 | mock: adapters Asaas/Stripe/MP retornam `not_configured` | 1 |
| Pix com QR dinâmico e confirmação automática por webhook | OB, HS, SB | 5 | mock: campos de Pix em `payments`; o webhook não lança no folio | 1 |
| Link de pagamento com baixa automática no folio | OP, AP, CB, RR, LH, SB, OB, CN | 5 | mock: `payment_queue_from_folio` só enfileira | 1 |
| Pré-autorização/caução, verificação de cartão sem valor, pré-autorização no D-1 | MW, AP, CB, LH, RR, DV, DB, SB, TV | 5 | ausente | 1 |
| Cobrança automática ligada à política de cancelamento | LH, RR, CB | 5 | ausente (a multa é calculada e não cobrada) | 1 |
| Folio com várias janelas, split, transferência, estorno, pró-forma e PDF | OP, AP e os demais | 4 | real; o lançamento manual não usa RPC atômica e grava `tax_amount = 0` | 1 (atomicidade) |
| Pró-forma que vira fatura final imutável, recibo, nota de crédito | RR, CB | 5 | parcial: pró-forma e PDF reais, sem travamento imutável | 1 (com NFS-e) |
| Caixa por operador e fechamento do dia | HO, SB, DB, TV | 5 | real (`/manager/cash-close`) | — |
| City ledger / contas a receber B2B com régua de cobrança | CB, RR, MW, OP | 4 | parcial: fatura corporativa real; `city_ledger_post_charge/transfer` sem UI; sem régua | 1 (religar) / 2 (régua) |
| Contas a pagar/receber, conciliação bancária, DRE | HO, SB, DB, TV | 5 | parcial: despesas, aprovações e DRE reais; sem conciliação e sem contas a pagar com vencimento | 2 |
| Pagamento misto Pix + cartão e desconto para Pix | OB | 4 | ausente | 2 |
| Cartão virtual de OTA (VCC) cobrado automaticamente | MW, LH, RR, OB | 4 | ausente | 2 |
| TEF/maquininha integrada e Tap to Pay | CB, RR, LH, DB, SB, OB, TV | 5 | ausente | 2 |
| Roteamento automático de cobranças entre folios/pagadores | AP, MW, OP, CB | 4 | parcial: split e transferência manuais, sem regras | 2 |
| Conciliação automática de pagamentos e repasses | MW, AP, CB, RR, LH | 4 | ausente | 2 |
| Boleto registrado (CNAB/API) | DB | 4 | ausente | 2 |
| Chargebacks com dossiê automático | MW, CB, RR | 4 | ausente | 2 |
| Business day configurável e balancete diário | MW, OP | 3 | parcial: o night audit fecha o dia, sem balancete | 2 |
| Ledger de depósitos de grupo | CB | 3 | ausente | 2 (com MICE) |
| Pagamentos recorrentes / Pix Automático | MW (recorrente); Pix Automático: nenhum documenta | 3 | ausente | 3 |
| Autorização digital de cartão de terceiros | CN | 3 | ausente | Backlog |
| Split hotel/operadora/agência; pagamento na moeda do hóspede (DCC); financiamento | OB, MW | 1–3 | ausente | Backlog |

### 2.6 Fiscal & Compliance BR

| Funcionalidade | Quem tem | Rel. | Domus hoje | Onda |
|---|---|---|---|---|
| FNRH Digital via API v2 do MTur/Serpro (envio automático, importação de pré-check-in gov.br, status e reenvio) | TV, HO, SB, DB, CB; MW e OP com equivalentes estrangeiros† | 5 | parcial: colunas e `fnrh_export_period` com valores fixos; sem consumidor nem envio | 1 |
| NFS-e padrão nacional da hospedagem no checkout | SB, TV, DB, HO, CB (parceiro); AP/OP via parceiro fiscal | 5 | parcial: fila real; emissores stub; webhook não faz nada | 1 |
| Reforma tributária: IBS/CBS no regime específico de hotelaria | TV, SB | 5 | ausente | 1 |
| Impostos e taxas municipais por diária configuráveis (ISS, taxa de turismo) | OP, CB, RR | 4 | parcial: `post_taxes_on_folio_item` existe e nunca é chamada | 1 |
| LGPD do hóspede: base legal, consentimento granular, direitos, retenção | OB, HO, TV, OP, RV | 5 | parcial: cobre só a equipe (`profiles`), nada em `hotel_guests` | 1 |
| Hospedagem de menores (ECA art. 82) com responsável vinculado | nenhum documenta | 4 | ausente | 1 (com 1.4) |
| Cadastur regular e checklist de conformidade | TV, HO | 4 | ausente | 1 |
| NFC-e para A&B e frigobar (o SAT foi extinto em SP em 01/01/2026) | SB, DB, TV, CB | 5 | ausente | 2 |
| SPED / integração contábil | SB, TV, RR, CB, LH | 4 | ausente | 2 |
| Arquivo de folios e relatórios de fechamento | OP | 3 | parcial: `night_audits` guarda histórico, sem arquivo/download | 2 |
| ECAD e taxas municipais de turismo | nenhum documenta† | 2 | ausente | Backlog |

### 2.7 Housekeeping & Manutenção

| Funcionalidade | Quem tem | Rel. | Domus hoje | Onda |
|---|---|---|---|---|
| Governança mobile pelo navegador com status em tempo real | MW, OP, RR, CB, LH, SB, TV, HO | 5 | real: gera, atribui, inicia e conclui tarefas; PWA `/staff` | — |
| Sujo automático e "pular limpeza" (opt-out do hóspede) | CB, LH, OP, MW | 5 | parcial: geração diária real; regra de sujo/opt-out sem evidência | 2 |
| Checkout digital avisa a governança na hora | CN | 5 | ausente | 2 |
| Pedido do hóspede no chat vira tarefa | CN, DV, CB, RR | 5 | ausente | 2 |
| Task sheets por créditos e regras de limpeza | OP, MW, RR | 4 | ausente | 2 |
| Fila de quartos prioritários | OP, MW | 4 | ausente | 2 |
| OOO/OOS que tira a UH do inventário dos canais | SB, HO, DB, TV† | 4 | parcial: `block_room` real, sem propagação aos canais | 1 (com 1.2) |
| Chamados com foto/voz, preventiva e terceiros | MW, OP, RR, CB | 4 | parcial: chamados com fornecedor reais; preventiva só via cron, sem CRUD | 2 |
| Estoque com entrada por XML de NF-e | DB, SB, HO | 4 | parcial: estoque e compras reais, sem XML | 2 |
| Entrega de upsell vendido roteada como tarefa | OK | 4 | ausente | 2 (com 2.3) |
| Enxoval, frigobar, amenities, achados e perdidos | MW | 3 | parcial: lavanderia, achados e perdidos e estoque reais; frigobar não lança no folio | 2 |

### 2.8 Hóspede & CRM

| Funcionalidade | Quem tem | Rel. | Domus hoje | Onda |
|---|---|---|---|---|
| Perfil único (OTA + direto + conversas + documentos) | CB, RR, RV | 5 | parcial: estadias, LTV e segmentos reais; sem conversas/documentos; escopo por propriedade | 2 |
| Contexto do hóspede em tempo real para a equipe (preferências, alergias) | RV | 5 | parcial: detalhe do CRM, sem preferências estruturadas | 2 |
| Jornadas automáticas por evento (antes, durante e depois da estadia) | RV, OB, CB | 5 | parcial: fila D-3/D-1/D+1, nada enviado | 1 (envio) / 2 (jornadas) |
| Pesquisa pós-estadia e durante a estadia, com convite para avaliar online | CB, RR, LH, DB, SB, CN | 5 | parcial: NPS pós-estadia real; sem pesquisa durante a estadia e sem convite | 2 |
| Reputação: agregação de reviews, sentimento por tópico, resposta por IA | CB, RV, CN | 5 | ausente | 2 (agregação) / 3 (IA) |
| Match & merge de duplicados (inclusive com dados da FNRH) | MW, OP, TV, RV | 4 | ausente | 2 |
| LTV e conexões entre hóspedes | MW | 4 | parcial: LTV real, sem conexões | 2 |
| Segmentação e campanhas com envio real e atribuição de receita | CB, RR, OB, SB, TV, RV | 4 | parcial: `campaign_send` marca 'sent' e não dispara nada | 2 |
| E-mail marketing com editor visual | RV | 4 | parcial: templates em texto puro | 2 |
| Resumo do hóspede por IA (Smart Tips) e etiquetas comportamentais | MW, RV | 5 | ausente | 3 |
| IA que encontra baixa ocupação e propõe campanha | RV, ID | 5 | ausente | 3 |
| Agente de CRM / briefing diário | AP | 3 | ausente | 3 |
| Fidelidade com pontos, cashback e indicação | OP, OB, HS, SB | 3 | parcial: só `loyalty_tier` | Backlog |
| Integração com RD Station | SB, OB | 3 | ausente | Backlog (via webhooks da 2.11) |

### 2.9 Comunicação & Mensageria

| Funcionalidade | Quem tem | Rel. | Domus hoje | Onda |
|---|---|---|---|---|
| Envio real de e-mail/WhatsApp transacional (confirmação, voucher, recibo) | HO, DB e os demais | 5 | ausente: nenhum provedor (o voucher em PDF existe) | 1 |
| Automação por agenda/evento com templates | CB, LH, RR, DV, OK, CN, RV | 5 | parcial: fila e templates reais; o cron ignora os templates e manda o hóspede para `/manager` | 1 |
| Link de pré-check-in/FNRH enviado sozinho, com opção de ocultar valores | HO, TV, SB | 5 | parcial: token real, envio manual via `wa.me` | 1 |
| WhatsApp integrado: conversa → cotação → link de pagamento | OB, SB, HS | 5 | parcial: só deeplink manual | 2 |
| Inbox unificada omnicanal ligada à reserva | MW, CB, LH, RR, DV, CN, RV | 5 | ausente | 2 |
| Mensagem em massa para as chegadas/saídas do dia | MW | 4 | ausente | 2 |
| E-mails pré-chegada dinâmicos por segmento | MW | 4 | ausente | 2 |
| Agente de IA 24/7 com contexto do PMS e passagem para humano | MW, CB, LH, RR, CN, DV, RV, HS, OB | 5 | ausente | 3 |
| Tradução em tempo real; resumo e sentimento de conversas | DV, CN, OK, RV | 4 | ausente | 3 |
| Agente de e-mail que cria e altera reservas | AP | 3 | ausente | 3 |
| Atendente de voz com IA | CN | 3 | ausente | Backlog |
| Chat interno da equipe com web push | RR | 4 | real | — |

### 2.10 Upsell & Experiências

| Funcionalidade | Quem tem | Rel. | Domus hoje | Onda |
|---|---|---|---|---|
| Upsell por ponto de contato (motor, check-in, portal) com exclusão de conflitos e tarefa automática | MW, RR, CB, LH, OK, DV, CN, RV | 5 | ausente | 2 |
| Upgrade pago com preço a partir da tarifa ao vivo | MW, OP, OK, DV, OB | 5 | ausente | 2 (regra) / 3 (ML) |
| Early check-in / late checkout com taxa por horário e modo de chegada | MW, DV, CN | 5 | ausente | 2 |
| Catálogo de experiências e extras na reserva e durante a estadia | OB, HS, DB | 5 | parcial: spa, passeios e transfers existem no back-office, mas não são vendáveis ao hóspede | 2 |
| Upsell durante a estadia por QR e mensagem; upsell por solicitação com aprovação | OK, DV, RV | 4 | ausente | 2 |
| Sugestões de upsell no balcão + comissão/ranking da recepção | OK | 4 | ausente | 3 |
| Comércio conversacional (comprar dentro do WhatsApp) | CB | 4 | ausente | 3 |
| Spa com agenda de terapeutas, comissão e lançamento no folio | nenhum dos pesquisados documenta | — | real (`spa_check_availability` sem consumidor) | 1 (religar) |
| Transfers e passeios (módulo Möbius) | nenhum dos pesquisados documenta | — | parcial: sem RPC para criar/despachar corrida; dados só do seed | Decisão D9 |

### 2.11 F&B & POS

| Funcionalidade | Quem tem | Rel. | Domus hoje | Onda |
|---|---|---|---|---|
| POS integrado com lançamento no quarto | MW, CB, RR, HO, SB, TV, DB | 4 | real: comandas, estações, transferência de mesa, vínculo com reserva, CMV, desempenho por garçom | — |
| Comanda eletrônica e monitor de cozinha (KDS) | SB, DB | 4 | parcial: envio por estação real, sem tela KDS nem impressora | 2 |
| Cardápio digital / pedido por QR com restrições, pago ou lançado na conta | MW, SB, DB, CN, DV | 4 | ausente | 2 |
| Eventos e banquetes: diário de espaços e BEO | OP, CB | 3 | parcial: MICE real (salões, proposta, contrato, bloqueio); sem BEO; `mice_sign_contract` sem UI | 2 |
| Terminal tudo-em-um (POS + pagamento) | MW | 3 | ausente | Backlog |

### 2.12 Relatórios & BI

| Funcionalidade | Quem tem | Rel. | Domus hoje | Onda |
|---|---|---|---|---|
| Dashboard diário em tempo real | RR, LH | 5 | real | — |
| KPIs (ocupação, ADR, RevPAR, canais, cancelamentos) exportáveis | RR, CB, LH, HO, DB, SB, TV | 5 | real, sem envio agendado | 2 (agendamento) |
| DRE/P&L, forecast e orçamento vs. realizado | ID, DT, SB, DB, TV | 4 | real (083, 084) | — |
| Painéis contra orçamento, ano anterior e concorrentes | DT, AT, ID | 5 | parcial: orçamento sim; ano anterior e comp set sem evidência | 2 |
| Perguntas em linguagem natural aos dados | AP, CB, DT, ID | 5 | ausente | 3 |
| BI com resumo de anomalias por IA | MW, OP | 4 | parcial: narrativa por IA só no digest mensal | 3 |
| Alertas de ritmo de reservas e de preço | ID, AT | 4 | ausente (a detecção de desvio é só financeira) | 3 |
| Painel de upsell por oferta/colaborador; receita atribuída por campanha | OK, RV | 4 | ausente | 2 |
| Report builder + Data API | CB, MW | 3 | parcial: só exportação Excel/PDF | Backlog |
| Origem geográfica dos hóspedes; P&L contra mercado; adoção digital | DB, SB, DT, MW | 2–3 | ausente | Backlog |

### 2.13 Integrações & API

| Funcionalidade | Quem tem | Rel. | Domus hoje | Onda |
|---|---|---|---|---|
| API aberta (chaves/OAuth, escopos, versionamento) | AP, MW, OP, CB, OB, TV | 4 | ausente | 2 |
| Webhooks de saída / streaming de eventos | AP, OP, MW | 4 | ausente (o `event_log` append-only serve de outbox) | 2 |
| Integração contábil (no Brasil: contador/ERP) | RR, CB, LH, SB, TV | 4 | ausente | 2 |
| Servidor MCP / llms.txt | AP, CB | 4 | ausente | 3 |
| Fechaduras, chave digital (NFC/Bluetooth/PIN) e Wi-Fi | MW, OP, CN, DV, CB, RR, SB, TV | 4 | ausente (o tipo `locks` já está no enum da 106) | 3 |
| Marketplace de apps; 150+ conectores prontos | AP, MW, OP, CB, RR, LH, DV, CN | 4 | ausente | Backlog |
| Extensões de UI embutidas; central telefônica/tarifador | AP, DB, SB, HO | 2 | ausente | Backlog |

### 2.14 Mobile & Self-service

| Funcionalidade | Quem tem | Rel. | Domus hoje | Onda |
|---|---|---|---|---|
| Check-in online com documento (MRZ/OCR), selfie, assinatura e pagamento | MW, OP, CB, RR, LH, DV, CN | 5 | parcial: formulário por token real, mas em duas rotas duplicadas; sem documento, assinatura nem pagamento | 1 |
| Coleta estruturada pré-chegada (horário, acompanhantes, preferências, cartão) | DV, CN | 5 | parcial: viagem e acompanhantes; sem preferências nem cartão | 1 |
| Web app/portal do hóspede por QR (guia, pedidos, extrato, avaliação) | MW, CB, LH, RR, DB, SB, TV, DV, CN, OK | 5 | ausente | 2 |
| Check-out online com pagamento e fatura automática | MW, OP, RR, CB, CN, DV | 5 | ausente | 2 |
| App/PWA do gestor com push (nova reserva, check-in, KPIs) | LH, CB, RR | 5 | parcial: PWA com push só de chat; drawer e dock incompletos | 0 (nav) / 2 (push) |
| Onboarding self-service e go-live rápido | LH, CB, RR | 5 | parcial: assistente de nova propriedade, sem importação de outro PMS | 2 |
| Kiosk/totem de self check-in | MW, OP, CB, RR, CN, TV | 3 | ausente | Backlog |
| Modo offline com contingência de internet | DB | 4 | ausente (service worker sem sincronização) | Backlog (Electron fase C) |

### 2.15 IA & Automação

| Funcionalidade | Quem tem | Rel. | Domus hoje | Onda |
|---|---|---|---|---|
| Construtor no-code de automações ("quando X, faça Y"), inclusive descrito em linguagem natural | MW, CB | 5 | ausente (`wellness_automations` é legado residencial) | 3 |
| Base de conhecimento única alimentada por upload de documentos | RV, CN | 5 | ausente | 3 |
| Copiloto do staff ("como faço"), baseado nos SOPs, multi-idioma | OP, AP, RR, CB | 4 | ausente | 3 |
| Controle da IA (liga/desliga por recurso, aprovação humana, auditoria de agentes) | RV; tendência HITEC 2026 | 4 | ausente | 3 (pré-requisito) |
| Agente de conciliação financeira com supervisão | TV | 4 | ausente | 3 |
| Upgrades automáticos para liberar categorias de entrada | MW, AP | 3 | ausente | 3 |
| Migração de outro PMS assistida por IA | AP | 3 | ausente | 3 (CSV guiado na 2.12) |
| Narrativa mensal por IA para o proprietário | nenhum dos pesquisados documenta | — | real (`/api/ai/digest-narrative`) | — |
| OCR de recibo virando despesa | não pesquisado | — | parcial: `/api/ocr` existe, nenhuma tela chama | 2 |
| Operações em massa por chat; voz para tarefa; agentes de vendas de grupo; estúdio de agentes; RMS pré-configurado por IA; marketing com IA | AP, MW, RR, CN, ID, CB | 3 | ausente | Backlog |

### 2.16 Multi-propriedade

| Funcionalidade | Quem tem | Rel. | Domus hoje | Onda |
|---|---|---|---|---|
| Painel consolidado de rede com drill-down | CB, RR, OK, RV, ID, DT, AT | 3 | real (`network_dashboard/compare`); sem papel `group_manager` e sem drill-down | Backlog (já no backlog do CLAUDE.md) |
| Hóspede único e campanhas de portfólio | CB, RR | 3 | ausente | Backlog |
| Central/HUB com templates e reservas centrais | OP, AP, TV, DB, OB | 2 | ausente | Backlog |
| Lançamentos entre propriedades; multipropriedade fractional | OP, DB | 1–2 | ausente | Backlog |

### 2.17 Segurança & Acesso

| Funcionalidade | Quem tem | Rel. | Domus hoje | Onda |
|---|---|---|---|---|
| Trilha de auditoria completa, inclusive por reserva | OP, AP, CB, RR, HO | 5 | real (`event_log`, `/manager/audit`, aba Histórico) | — |
| Papéis granulares por função e SSO | OP, AP, CB, LH, RR, HO, DB | 5 | parcial: 4 papéis fixos; RLS por propriedade real | 2 |
| Conformidade PCI DSS / SOC 2, criptografia de segredos | MW, AP, CB, RR | 4 | ausente; há achados abertos (credenciais no git, RLS de `payments`, webhook público, PIN em texto puro) | 0-S (higiene) / 1 (PCI via PSP) |
| Rate limiting e anti-abuso nas superfícies públicas | pré-requisito | — | ausente | 1 |
| MFA utilizável / passkeys | MW (passkey) | 3 | parcial: AAL2 só é exigido se o fator já existir; não há tela de cadastro | 2 |
| Verificação de identidade por selfie (liveness) | DV | 3 | ausente | Backlog |

### 2.18 Staff & RH

| Funcionalidade | Quem tem | Rel. | Domus hoje | Onda |
|---|---|---|---|---|
| Escala de turnos, distribuição automática de tarefas, mensagens internas | RR | 4 | parcial: escala real mas sem link no menu; chat real; sem distribuição automática | 0 (nav) / 2 |
| Taxa de serviço com rateio (Lei 13.419/2017) | nenhum documenta | 4 | ausente | 2 |
| Comissão por funcionário e por canal | HO | 3 | parcial: comissão do terapeuta (spa) e desempenho do garçom (F&B) | 2 |
| Previsão de escala e produtividade da governança | MW | 3 | ausente | 3 |
| Ponto eletrônico (Portaria 671) | não pesquisado | — | parcial: a tabela `time_clock_entries` existe, sem tela | Backlog (decisão) |
| Gorjeta digital; pausa/ajuda da camareira; integração com RH; pontuação de ligações | CN, OP, TV, RV | 2–3 | ausente | Backlog |

---

## 3. Onde o Domus já ganha ou empata

**Ganha** (nenhum dos 19 concorrentes pesquisados documenta algo equivalente):

1. **Camada do proprietário.**
   - O que existe: aprovação de compras (`/owner/approvals`), projetos CAPEX e orçamento anual (`/manager/financial`), detecção diária de desvios financeiros, digest mensal e narrativa do mês gerada por IA.
   - Evidência: `supabase/functions/finance-intel` (deviations/detect, digest), crons pg_cron em 010/037, `src/app/api/ai/digest-narrative/route.ts`.
   - Ressalvas: `/owner/financial` cai em mocks para IDs legados, e o link `/owner/schedule` está quebrado.
2. **SOPs executáveis.**
   - O que existe: o runner de protocolos registra passo, horário e responsável, além de finalizar e abandonar (migration 082, `/manager/protocols/*`).
   - Ressalvas: a rota não aparece no menu e não há editor de protocolos.
3. **Spa como módulo de primeira classe.**
   - O que existe: agenda de terapeutas, comissão e lançamento no folio (migration 092). Na pesquisa, a Cloudbeds só cita POS para spa.
   - Ressalva: `spa_check_availability` não é chamada, o que deixa risco de conflito de agenda.

**Empata com os líderes boutique e brasileiros (e ganha dos globais de entrada):**

4. **Back-office financeiro dentro do PMS.**
   - O que existe: DRE/P&L (083), forecast de 180 dias e orçamento vs. realizado (084), caixa por operador e fechamento do dia (035/050).
   - Comparação: empata com Silbeck, Desbravador, TOTVS e o módulo Financeiro da Hospedin. Na pesquisa, Cloudbeds, Little Hotelier e RoomRaccoon não documentam DRE nativa.
5. **Operação da casa.**
   - O que existe: timeline operacional (081/101), checklists, detecção de discrepância entre recepção e governança (`housekeeping_discrepancy`), lavanderia, achados e perdidos, estoque, compras, fornecedores e encomendas, além de chamados com fornecedor.
   - Comparação: em achados e perdidos e enxoval empata com a Mews; em amplitude supera os PMS de entrada.
6. **Outlets.**
   - O que existe: POS de F&B (087–090) com estações de cozinha, CMV, desempenho por garçom e vínculo ao folio.
   - Comparação: empata com o POS de Cloudbeds/RoomRaccoon e o PDV de Hospedin/Silbeck/Desbravador. O MICE (091), com salões, propostas, contrato e bloqueio, empata com Groups & Events da Cloudbeds e fica abaixo da OPERA, porque não tem BEO.

**Empata no básico:**

7. **Núcleo PMS em SQL.**
   - O que existe: proteção de overbooking por quarto (`EXCLUDE USING gist`, 030); RPCs de check-in/out, cancelamento com multa, split, transferência e estorno (030–032, 052); night audit real (053); tarifas com CTA/CTD/LOS/stop-sell em massa (038, 057).
   - Ressalva: a criação de reserva e o lançamento no folio ainda acontecem no browser.
8. **Isolamento e auditoria.**
   - O que existe: RLS em 100% das tabelas via `user_property_ids()` (007), `event_log` append-only, aba Histórico na reserva e `/manager/audit` com exportação.
   - Comparação: empata com o changes log de OPERA/Apaleo e supera o histórico de 10 a 30 dias da Hospedin.
   - Ressalva: os achados de segurança da seção 4 anulam esse ganho até serem corrigidos.
9. **Outros pontos de empate:**
   - rede multi-hotel com agregação SQL (085/086), como os relatórios consolidados de Cloudbeds e RoomRaccoon;
   - governança pelo navegador e PWA instalável (`public/manifest.webmanifest`, `public/sw.js`), no modelo "sem app" de RoomRaccoon e Cloudbeds;
   - chat interno com web push, como as mensagens internas da RoomRaccoon;
   - CRM com LTV e segmentos automáticos (VIP, frequente, dormente, aniversariante) mais NPS próprio por token (067, 074), um empate parcial com o LTV da Mews e as pesquisas de CB/RR/LH.

**Ainda não é ganho, mas é a maior oportunidade:** compliance brasileiro nativo. Os globais entregam FNRH e NF via parceiro ou piloto. Nenhum concorrente documenta Pix Automático, trava de ECA para menores ou rateio da Lei 13.419. Hoje o Domus tem só a modelagem parcial (FNRH e NFS-e), e o diferencial só existe depois da Onda 1.

---

## 4. Gaps críticos para um hotel boutique brasileiro

### P0: impedem assinar contrato hoje

| # | Gap | Evidência | Por que bloqueia | Item |
|---|---|---|---|---|
| 1 | Distribuição por OTA não funciona | O webhook chama `import_external_reservation` com service role e a RPC barra porque `auth.uid()` é NULL (039:75 + 030:74; reproduzido). O ARI não está agendado (`vercel.json` só tem daily-pulse). `channel_sync_now` grava um sync falso. `public_availability` ignora reservas sem quarto (3 reservas aceitas para 2 quartos). | Para um hotel de 5 a 30 quartos, Booking/Airbnb/Expedia são o canal principal. Ligar hoje significa perder reservas e vender acima da capacidade. | 1.1, 1.2 |
| 2 | Não há cobrança | Os adapters de pagamento são stubs. Nenhuma tela chama `/api/payments/charge`. O webhook não lança no folio. Não há caução. | Sem Pix, link e caução, não há garantia contra no-show e o caixa diverge do folio. | 1.3 |
| 3 | FNRH Digital | `fnrh_export_period` usa valores fixos ('OUTROS', 'TURISMO') e o "enviado" é simbólico. Nenhuma tela chama as RPCs. | É obrigatória desde 20/04/2026. Hoje há risco de **falsa conformidade**. | 1.4 |
| 4 | NFS-e | Os emissores (NFE.io, PlugNotas, Focus) são stubs. O webhook tem 17 linhas e não faz nada. Faltam LC 116, DPS, intermediário e IBS/CBS. | É obrigatória, e a janela sem rejeição de IBS/CBS fecha em 31/12/2026 (a validar). | 1.5 |
| 5 | Nada é enviado ao hóspede | Não há provedor de e-mail, SMS ou WhatsApp. A mensagem D-3 manda o hóspede para `/manager` (`daily-pulse/route.ts:113`). | Sem confirmação, pré-chegada e recibo, a operação fica manual e amadora. | 1.6 |
| 6 | O motor direto não reserva | `/book/[slug]` é só leitura (comentário l.11-13) e não existe RPC anon de criação. | Venda direta sem comissão é o argumento central para boutique. | 1.7 |
| 7 | Integridade de dados | `reservations/page.tsx:315-434` faz inserts sem transação. O folio é recalculado no cliente (`[id]/page.tsx:1195-1220`). `tax_amount` é sempre 0. | Já houve divergência de totais (migration 100 e script realign-folios). Isso compromete night audit e fiscal. | 1.1 |
| 8 | Segurança | Senhas de owner no git (`scripts/bootstrap-fresh-env.ts:183,190,242-243`). Webhook Technogym público. Push entre hotéis. RLS de `payments` sem checagem de papel. PIN do MyAllocator legível por staff. Grants de anon a verificar. Itens #4–#11 e #15 do audit de 07/06 seguem abertos. | Qualquer due diligence de cliente ou investidor reprova. Há exposição sob a LGPD. | 0-S |

### P1: perdem a venda na demo ou no primeiro mês

| # | Gap | Evidência | Item |
|---|---|---|---|
| 9 | Check-in online incompleto e duplicado | `/checkin/[token]` e `/book/checkin/[token]` têm o mesmo fluxo com visuais diferentes; não há documento, assinatura nem pagamento | 1.8 |
| 10 | LGPD do hóspede | 103/104 cobrem só `profiles` | 1.9 |
| 11 | Mapa de reservas não editável | `RoomCalendar` só de leitura | 1.11 |
| 12 | Night audit manual | sem agendamento e sem PDF | 1.10 |
| 13 | Navegação mobile quebrada | faltam 20 módulos no drawer; o dock não tem Hoje nem Reservas; `/owner/schedule` não existe | 0.6 |
| 14 | Funções pela metade | 12 RPCs sem consumidor e 9 rotas órfãs, o que viola a regra "nunca pela metade" | 1.12 |
| 15 | Mocks visíveis em demo | `/owner/readiness` com nomes fictícios fixos, selo "D" do Domus no motor e no banner do PWA, senha demo com fallback no bundle | 0.9, 0.11 |
| 16 | NFC-e para quem tem restaurante | o POS fecha conta sem documento fiscal; o SAT foi extinto em SP | 2.8 (é P0 para hotéis com A&B relevante) |
| 17 | Migração de outro PMS | não há importação | 2.12 (assistida pela implantação nos primeiros clientes) |

---

## 5. Roadmap em ondas

### 5.1 Premissas e definição de pronto

**Esforço:**
- P até 3 dias, M de 1 a 2 semanas, G de 3 semanas ou mais.
- A conta é para 1 dev full-stack sênior que já conhece o repositório, com todas as superfícies, seeds e diag gate incluídos.
- É uma estimativa de escopo, não de calendário. Também é uma premissa: o tamanho do time não está nos dados.

**Definição de pronto, aplicada a todos os itens (regras do repo):**
1. **Backend.** RPC ou edge function com checagem de papel. Toda mutação emite evento no `event_log`. Nada de lógica crítica gravada direto do browser.
2. **Superfícies.** Todas as superfícies listadas no item: lista, detalhe, dashboard, drawer/dock mobile, PDF/e-mail quando couber. A página global não substitui o detalhe contextual.
3. **Seed.** Migration de seed com 5 a 10 registros realistas: nomes brasileiros, valores em BRL, datas relativas a `CURRENT_DATE`, idempotência com `ON CONFLICT (id) DO NOTHING`. Integrações usam dados de sandbox.
4. **Diag gate.** `scripts/diagnostics/sprint-N-check.ts` verde (migrations, RPCs, colunas, build, rotas) mais teste de RLS no CI (depende de 0-S.4).
5. **Front.** `usePageBootstrap(load, setLoading)` com try/finally. Atalhos Ctrl+N, F2 e Esc onde houver criação ou edição. Componentes e tokens da Onda 0, sem hex novo. i18n PT/EN/ES nas superfícies públicas.
6. **Desktop-ready.** Páginas `'use client'`. Nada Node-only no client. URLs via `appUrl()`.

**Caminho crítico:** 0-S.4 → 1.1 → (1.2, 1.3, 1.10, 1.11) → 1.7. Em paralelo, 1.9 → 1.6 → (1.4, 1.8). A 1.5 depende de 1.1 e 1.6. As superfícies públicas (1.7, 1.8) só vão a produção depois de 0.2, 0.5 e 0.8.

**Ao fim das entregas 1.1 a 1.9**, um hotel de 5 a 30 quartos consegue operar: canal OTA via um channel manager, venda direta com Pix, FNRH, NFS-e e mensagens.

### 5.2 Onda 0: fundação do rebrand

A tarefa chama esta onda de "design system v2". No repositório, o commit `42f6e42` já se chama "DS v3 Liquid Glass", mas na prática ele remapeia a paleta (bone→Marfim, ink→Petróleo, sage→Verdigris, clay→Ember) e aplica vidro, sem tokens semânticos e sem componentes adotados. A Onda 0 transforma isso num design system de verdade.

**0.1 Decisão de marca e arquitetura.** Esforço P. Depende de: dono (D1).
- **UX/marca:**
  - confirmar o nome "Mobius Hotel" ou trocar, já que colide com o módulo de transfers "Möbius" (`/manager/mobius`, `mob_*`);
  - definir a regra de marca-mãe e submarca (ex.: "Mobius Hotel · Drive");
  - consolidar as 4 implementações de logo em um único `<Logo>` com variantes.
- **Back:** nenhum (só decisão).
- **Front:** nenhum até a decisão.

**0.2 Tokens semânticos, codemod e lint.** Esforço G. Depende de: 0.1.
- **Front:**
  - camada semântica no `globals.css` e no `tailwind.config.ts` (`surface`, `surface-raised`, `ink-primary/secondary/muted`, `rule`, `brand`, `action`, `status-*-bg/fg`, `text-on-glass`);
  - codemod das 50 classes mais usadas, que cobrem 93% dos 5.478 usos em TSX;
  - corrigir as 249 classes de tons inexistentes;
  - migrar os 307 hex literais de 39 arquivos, incluindo `useChartColors` com paleta categórica e sequencial da marca;
  - unificar as três escalas de fonte e de motion (`mh`, `domus`, `cc`);
  - renomear as famílias enganosas (sage→verdigris, clay→ember), mantendo aliases;
  - lint no husky bloqueando hex e paleta crua em código novo.
- **UX:** escala tipográfica com mínimo de 12px em dados operacionais (hoje há 957 textos de 10–11px). Um único raio de card além da pílula (hoje convivem 14px e 20px).
- **Diag:** script conta hex novos = 0, classes desconhecidas = 0 e cobertura de tokens semânticos ≥ 90%.

**0.3 Acessibilidade de base.** Esforço P.
- **Front:**
  - escurecer `--color-action` (o CTA claro dá 4,497:1, o escuro 4,05 e o hover 3,49), `--color-ink-muted` e `status-attention`;
  - script de contraste no CI;
  - `<MotionConfig reducedMotion="user">` e `reducedMotion` exposto no `FxProvider`;
  - `@media (forced-colors: active)`;
  - `<html lang>` dinâmico;
  - corrigir o `tabIndex=-1` do botão de senha.
- **UX:** nenhum texto abaixo de 4,5:1 sobre vidro.

**0.4 Política de vidro e performance de render.** Esforço M. Depende de: 0.2.
- **Front:**
  - aurora estática nas rotas `(app)`; animada só em login e demo;
  - inputs e botões secundários opacos;
  - entrada `mhRise` com blur vira opt-in (hoje o conteúdo só fica legível em ~860ms);
  - `template.tsx` sem `filter: blur` e sem transição nas rotas operacionais;
  - script inline no `<head>` que aplica tema e `data-fx` antes do primeiro paint;
  - classificação de GPU por `WEBGL_debug_renderer_info` + `failIfMajorPerformanceCaveat` + amostra de frame-time;
  - `LazyMotion` + `m`;
  - fontes via `next/font`, removendo a mono redundante.
- **UX:** a política de vidro fica documentada no CLAUDE.md (seção 6).

**0.5 Kit de componentes (Radix + tokens).** Esforço G. Depende de: 0.2.
- **Front:**
  - adotar `Button`, `Card` e `Badge`, que hoje têm 0 imports contra 665 `<button>` crus;
  - criar `Field` (Input/Select/Textarea com `htmlFor` e erro), `Table` (densidade, cabeçalho sticky, ordenação, vazio/loading), `Tabs`, `Drawer`, `Tooltip`, `Skeleton` e `PageHeader`;
  - `Modal` com focus trap e devolução de foco;
  - `ConfirmDialog` com portal, `role="dialog"` e Esc;
  - migrar os 55 modais inline e os 30 `confirm()` + 3 `prompt()`, e depois remover as regras `:has(.fixed)`;
  - lint contra `cc-btn-*` e inputs crus em código novo.
- **UX:** padrão único de formulário e de tabela. Hoje há 98 estilos de input e 41 de `<th>`.

**0.6 Shell, navegação e teclado.** Esforço M. Depende de: 0.5.
- **Front:**
  - `useNavItems` como fonte única, eliminando o array duplicado em `Header.tsx`;
  - 6 seções colapsáveis: Frente, Receita & Canais, Operação, Financeiro, Hóspede & Marketing, Configurações;
  - dock com Hoje, Reservas, Quartos, Governança e Mais;
  - resolver `/owner/schedule` e as 9 rotas órfãs (linkar ou remover);
  - `PageHeader` único, eliminando o título duplicado de 78 páginas (~150px a menos em 1366×768);
  - 3 larguras de container no lugar de 8;
  - modo compacto/confortável;
  - hook `useHotkeys` com escopo por página e overlay "?";
  - Ctrl+N, F2, Esc, "/" e sequências "G R", aplicados primeiro em reservas, quartos, governança, caixa e night audit.
- **UX:** rótulos padronizados e traduzidos ("Night Audit" vs. "Auditoria noturna"); Esc e clique-fora no drawer e no seletor de idioma.

**0.7 Estados globais.** Esforço M. Depende de: 0.5.
- **Front:**
  - criar `error.tsx`, `loading.tsx`, `not-found.tsx` e `global-error.tsx` (hoje não existe nenhum);
  - `<EmptyState>` no lugar das 49 strings "Nenhum…";
  - skeletons por layout no lugar dos 63 "Carregando…";
  - erro no formato mensagem + código mono;
  - adotar `dToast`;
  - trocar o jogo `BellhopDash` do layout por um loader com o monograma.

**0.8 Marca fora do app.** Esforço M. Depende de: 0.1, 0.2.
- **Front/Back:**
  - pacote `packages/brand-tokens` consumido pelo app, admin, PDFs, e-mails, manifest e ícones;
  - módulo `pdf-brand` com logo, fontes embutidas sob demanda e rodapé com os dados do hotel (hoje `folio-pdf.ts` usa RGB do Domus e não tem logo);
  - layout de e-mail em tabelas com CSS inline, white-label;
  - templates do Supabase Auth versionados em `supabase/templates` + `config.toml`;
  - admin migrado para os tokens (hoje tem 121 cores do Domus).

**0.9 Backend do rebrand e resíduos visíveis.** Esforço M. Depende de: 0.1.
- **Back:**
  - configuração central de marca (servidor + `app_config`);
  - domínio novo com `domus-nu-three.vercel.app` e `domus.menova.tech` mantidos como alias e redirect 308 até recadastrar os webhooks de terceiros;
  - `NEXT_PUBLIC_MOBIUS_URL` canônica via `appUrl()`, inclusive no convite do admin e no CI;
  - `JobsTable.tsx` conhecendo os jobs `mobius-*`;
  - scripts `dev:admin` e `build:admin` corrigidos;
  - nomes dos arquivos exportados;
  - `VAPID_SUBJECT`;
  - comentários de coluna que a 105 não cobriu.
- **Front:**
  - selo "D" no `book/[slug]:164` e no `PWAInstallBanner:223`;
  - senha demo vinda de env, sem fallback;
  - chaves de localStorage migradas com leitura da chave antiga.
- **Fica para depois (Backlog):** renomear `domus_room_type_id`, `hc-demo-*` etc. com views de compatibilidade.

**0.10 Regressão visual, axe e orçamento de JS.** Esforço M. Depende de: 0.3, 0.4.
- **Front/CI:** Playwright (já instalado) com ~15 rotas em claro, escuro e `data-fx=lite`, mais axe-core. Orçamento de JS para `/login` (hoje 219 KB gzip) e `/book` (163 KB), com o chunk 3D de 228 KB carregado sob demanda.

**0.11 Limpeza de herança e mocks.** Esforço M.
- **Back:** desativar o webhook Technogym e a edge function `wellness`. Remover `gym_equipment`, `resident_preferences` e as colunas residenciais depois de confirmar que não têm uso.
- **Front:**
  - remover os fallbacks `mock-*` do `DataContext`;
  - remover as tarefas fixas de `/owner/readiness` e decidir se a página fica;
  - `/demo` com seed real em vez de `mock-data.ts`;
  - `glass-canvas` inerte em 61 arquivos;
  - pacotes Radix que não forem adotados.

**0-S: trilho técnico paralelo, obrigatório antes de qualquer venda**

Não é design. Entra na Onda 0 porque nada da Onda 1 pode ir a produção sem ele.

| Item | Escopo | Esforço |
|---|---|---|
| 0-S.1 | Rotacionar e remover as credenciais versionadas (`bootstrap-fresh-env.ts`, `seed-hotel-coach.ts:36`, senha demo) e tratá-las como comprometidas | P |
| 0-S.2 | N2: HMAC no webhook Technogym ou desligá-lo. N3: push só para membros da mesma propriedade, com validação de URL. N4: `REVOKE EXECUTE` de anon/authenticated em `channel_log_sync` e `call_platform_cron`, conferindo grants em produção com `has_function_privilege`. N5: tirar o SELECT de `channel_connections.credentials`. Exigir `CRON_SECRET`. Rate limiting básico | M |
| 0-S.3 | Itens abertos do audit de 07/06: #4 IDOR no `platform/audit`, #5 RLS de `payments`/`fiscal_invoices`/`cash_*` por papel, #6 CORS com allowlist, #7 LGPD fail-closed, #8 path do upload prefixado pela propriedade, #9 `propertyId` vindo do ctx, #10 reenvio do pré-check-in, #15 erros genéricos com código de correlação | M |
| 0-S.4 | CI com Postgres: migration de baseline e seeds SQL idempotentes (hoje só passa com FKs desligadas), `check-migrations.sh` sem replica mode, pgTAP de RLS (isolamento por hotel e por papel) e das RPCs críticas, gate de deploy para migrations e edge functions | M + M |
| 0-S.5 | Processo multiagente: faixa de numeração de migrations por agente, branch por agente, proibição de commits "wip checkpoint" na main | P |

### 5.3 Onda 1: gaps críticos de venda

**1.1 Integridade do núcleo PMS.** Esforço M. Depende de: 0-S.4.
- **Back:**
  - `create_reservation` com cotação no servidor, validação de LOS/CTA/stop-sell (reaproveitando `validate_los_for_rate_plan`), folio e evento na mesma transação;
  - `post_folio_item` com `pms_recompute_folio_totals`;
  - contador de confirmação por propriedade com lock e prefixo configurável no lugar de HC/DM;
  - `inventory_availability(property, range)` por tipo de quarto, contando itens com ou sem quarto e descontando `room_blocks`, quartos fora de serviço e allotment;
  - `post_taxes_on_folio_item` ligado a uma configuração de ISS e taxa municipal por hotel;
  - escrita em `reservations` e `folio_items` só via RPC.
- **Front:**
  - `/manager/reservations` (criação, walk-in, multi-quarto) e `reservations/[id]` (lançamentos) passam a usar as RPCs;
  - nova tela `settings/impostos`;
  - aviso de overbooking em `/today` e no dashboard.
- **UX:** erro padronizado; Ctrl+N para nova reserva e F2 para editar.
- **Seeds:** reservas multi-quarto, de OTA sem quarto, walk-in; alíquotas de 2 municípios.
- **Diag:**
  - duas reservas concorrentes no último quarto;
  - disponibilidade descontando reserva sem quarto;
  - total do folio igual à soma dos itens.

**1.2 Channel manager funcional.** Esforço G. Depende de: 1.1, D2, certificação de vendor do MyAllocator (externa).
- **Back:**
  - RPC de import só para o sistema (REVOKE de anon/authenticated) recebendo o `room_type_id` do mapeamento;
  - tratar `modified` e `cancelled`;
  - corrigir a leitura de `reservationId`;
  - assinatura obrigatória em produção;
  - índice único em `(vendor, ota_property_id)`;
  - ARI agendado (pg_cron → edge function) com CTA/CTD/LOS e vários rate plans, no timezone do hotel;
  - unificar `performSync` e `syncOne`;
  - remover `channel_sync_now`;
  - kill switch com push imediato;
  - OOO propagando para os canais;
  - reconciliação via `bookingList`;
  - credenciais no Vault;
  - validação no sandbox oficial.
- **Front:**
  - `/manager/channels` com saúde real e kill switch;
  - `/channels/[id]` com mapeamento de quarto e rate plan e log real;
  - detalhe da reserva com canal e referência externa;
  - alerta de falha de sync no dashboard;
  - `/manager/rooms` avisando quando o bloqueio afeta canais.
- **UX:** o kill switch usa a variante `attention` com confirmação dupla, não o laranja de CTA.
- **Diag:** payload assinado cria a reserva, modificação altera, cancelamento cancela, job agendado presente, ARI desconta reserva sem quarto.

**1.3 Pagamentos Pix e cartão por hotel.** Esforço G. Depende de: 1.1, 0-S.3 (#5), D3.
- **Back:**
  - adapter em edge function (Asaas como primeira opção, a confirmar em D3);
  - credenciais por hotel em `property_integrations` (106), cifradas;
  - webhook por integração com assinatura e tabela `webhook_events` para idempotência;
  - RPC de confirmação que lança `folio_item` de pagamento, recalcula e emite evento;
  - link de pagamento (QR Pix + cartão);
  - tokenização hospedada pelo PSP, para manter escopo PCI mínimo (SAQ-A, sem número de cartão no app);
  - caução com captura e liberação;
  - cobrança automática ligada à política de cancelamento (job no timezone do hotel);
  - estorno;
  - conciliação diária básica de repasses vs. pagamentos.
- **Front:**
  - `reservations/[id]` com Cobrar (Pix, cartão, link), caução e estorno;
  - aba Pagamentos em `/manager/billing` com status real;
  - formas eletrônicas no `/cash-close`;
  - pendência de pagamento nas chegadas de `/today`;
  - `settings/integrações` (sandbox e produção);
  - recebimentos na home do owner.
- **UX:** QR com copia-e-cola, expiração visível e status ao vivo.
- **Seeds:** Pix pago, cartão autorizado, caução liberada, estorno, link expirado.
- **Diag:** webhook duplicado não duplica o item; saldo do folio correto; RLS de `payments` só para owner e manager.

**1.4 FNRH Digital e travas de compliance do check-in.** Esforço M. Depende de: 1.6, 1.8, validação da especificação v2 vigente.
- **Back:**
  - cliente da API v2 (Basic Auth com chave por hotel e header `cpf_solicitante`, o que exige o CPF em `profiles`);
  - envio em check-in, check-out, no-show e cancelamento via evento e fila;
  - importação dos pré-check-ins feitos no gov.br;
  - tabelas dos domínios oficiais (transporte, motivo, gênero, raça, deficiência);
  - `government_submissions` com protocolo, status e retry;
  - `fnrh_export_period` sem valores fixos;
  - trava de ECA: `responsavel_id` obrigatório para menores de 18 e bloqueio sem autorização anexada;
  - Cadastur com número, validade e alerta.
- **Front:**
  - `settings/compliance` (chave, Cadastur, CPF dos usuários);
  - status FNRH por hóspede, com reenvio, em `reservations/[id]`;
  - pendências em `/today`;
  - importados em `/pre-checkins`;
  - alerta no dashboard;
  - relatório de envios.
- **UX:** status com cor, texto e ícone.
- **Seeds:** hóspede enviado, pendente e rejeitado; menor com responsável; estrangeiro com passaporte.
- **Diag:** payload validado no ambiente oficial de homologação; reenvio idempotente.

**1.5 NFS-e nacional com IBS/CBS.** Esforço G. Depende de: 1.1, 1.6, D4, validação do layout oficial vigente.
- **Back:**
  - adapter do emissor escolhido;
  - certificado A1 por hotel guardado no cofre;
  - `fiscal_invoices` ampliado: LC 116 item 9.01, CNAE, alíquota e retenção de ISS, DPS, chave nacional, tomador CPF/CNPJ com endereço, intermediário OTA, NBS e classificação IBS/CBS;
  - fila com retry e webhook assinado;
  - cancelamento e substituição;
  - emissão automática opcional no checkout;
  - hospedagem separada do consumo;
  - documento imutável depois de emitido;
  - PDF e XML por e-mail.
- **Front:**
  - `/manager/billing` com notas reais;
  - emitir no `reservations/[id]` e no check-out em `/today`;
  - `settings/fiscal` (município, regime, certificado, série, homologação);
  - nota para CNPJ em `/manager/corporate`.
- **Seeds:** notas de homologação autorizada, cancelada e rejeitada com motivo.
- **Diag:** emissão, cancelamento e atualização de status por webhook em homologação.

**1.6 Mensageria transacional.** Esforço M. Depende de: 0.8, 1.9, D5.
- **Back:**
  - worker (edge function + pg_cron) que consome `reservation_communications`;
  - renderização com `communication_templates` e variáveis validadas;
  - e-mail transacional + WhatsApp (Cloud API ou BSP, com templates aprovados);
  - callbacks de entrega e leitura;
  - respeito ao opt-out e à base legal;
  - correção do link D-3 para o pré-check-in público;
  - timezone do hotel.
- **Front:**
  - preview por canal em `settings/templates`;
  - timeline de mensagens com status em `reservations/[id]`;
  - campanhas passam a enviar de verdade, com limites.
- **UX:** e-mail white-label com o layout da 0.8.
- **Diag:** fila → envio em sandbox; opt-out bloqueia o envio.

**1.7 Motor de reservas direto.** Esforço G. Depende de: 1.1, 1.3, 1.6, 0.2, 0.5.
- **Back:**
  - `booking_quote`, `booking_hold` (com TTL) e `booking_confirm` (anon, com rate limit e Turnstile) sobre `inventory_availability` e `create_reservation`;
  - preço no servidor (rate plans, promo, `auto_apply_package_discount`, impostos);
  - colunas de marca em `properties` (`slug`, logo, cor de destaque, capa);
  - eventos de conversão.
- **Front:**
  - `/book/[slug]` reescrito mobile-first: datas → quartos com fotos (`photo_urls` já existe) → extras → dados → pagamento → confirmação;
  - i18n PT/EN/ES;
  - widget embutível;
  - página de gestão da reserva pelo hóspede;
  - `settings/motor`;
  - painel de reservas diretas e conversão.
- **UX:** sem 3D e sem aurora; contraste garantido sobre a cor do hotel; meta proposta de LCP abaixo de 2,5s em 4G.
- **Seeds:** 2 hotéis com marca própria e 5 reservas diretas com promo/pacote.
- **Diag:** o hold expira; não há overbooking concorrente; anon não lê dados de hóspedes.

**1.8 Check-in online unificado.** Esforço M. Depende de: 1.3, 1.4, 1.9, 0.5.
- **Back:**
  - fluxo único;
  - leitura de documento (reaproveitando `/api/ocr` ou MRZ local), sem guardar a imagem por padrão (decisão de LGPD);
  - aceite eletrônico com hash, IP e timestamp;
  - campos da FNRH;
  - acompanhantes e menores;
  - caução;
  - bloqueio de reenvio (#10).
- **Front:**
  - `/checkin/[token]` único, com redirect da outra rota;
  - etapas, i18n e white-label;
  - documento e assinatura em `/pre-checkins`;
  - aba de pré-check-in na reserva;
  - ficha de registro assinada em PDF.
- **Seeds:** 6 pré-check-ins em estados diferentes.

**1.9 LGPD do hóspede.** Esforço M.
- **Back:**
  - base legal por finalidade em `hotel_guests` (FNRH como obrigação legal, marketing como consentimento);
  - consentimentos por canal com histórico;
  - RPCs de acesso, exportação, correção e anonimização, respeitando a guarda fiscal e a da FNRH;
  - job de retenção;
  - registro de tratamento.
- **Front:**
  - consentimentos e ações em `guests/[id]`;
  - página pública de solicitação do titular;
  - `settings/privacidade`;
  - consentimento separado no motor e no check-in.

**1.10 Night audit agendado.** Esforço P a M. Depende de: 1.1.
- **Back:** job no timezone do hotel; PDF do fechamento arquivado no storage; regras configuráveis de bloqueio de reabertura; balancete diário simples.
- **Front:** agendamento, histórico e PDF em `/night-audit`; transições indisponíveis com o motivo em `reservations/[id]`.

**1.11 Mapa de reservas com drag-and-drop.** Esforço M. Depende de: 1.1, 0.5.
- **Back:**
  - `move_reservation` (datas e quarto) com validação e recálculo de tarifa mediante confirmação;
  - flag de quarto travado;
  - Supabase Realtime para vários usuários.
- **Front:**
  - `RoomCalendar` editável: mover, estender, criar arrastando;
  - atalhos de teclado;
  - versão tablet;
  - presente em `/rooms`, na vista timeline de `/reservations` e em `/today`.
- **UX:** superfície opaca, densidade compacta, sem animação de entrada.

**1.12 Fechar o que está pela metade.** Esforço M. Depende de: 0.6.
- Para cada item, religar na UI ou remover como código morto:
  - `waitlist_promote`;
  - `city_ledger_post_charge/transfer`;
  - `auto_apply_package_discount`;
  - `validate_los_for_rate_plan`;
  - `spa_check_availability`;
  - `fb_close_order`;
  - `mice_sign_contract`;
  - `housekeeping_kanban_view`;
  - tarifa de contrato aplicada sozinha;
  - CRUD de preventiva;
  - `analytics_meal_plan_breakdown`;
  - `/owner/schedule`.
- **Diag:** nenhuma RPC sem consumidor fora de uma allowlist documentada.

### 5.4 Onda 2: paridade com os líderes

| Item | Front | Back | UX | Esforço | Depende de |
|---|---|---|---|---|---|
| 2.1 Governança v2 | Kanban, fila prioritária, frigobar pelo PWA, task sheets | Regras de sujo e opt-out, créditos por quarto, gatilho de checkout digital, OOO propagando | Mobile-first, superfície opaca | M | 1.1, 1.2 |
| 2.2 Portal do hóspede + check-out online | Web app por QR (guia, pedidos, extrato, avaliação durante a estadia), check-out pago | Pedido vira tarefa, pagamento do saldo, NFS-e automática, alerta à governança | White-label, i18n, sem download | G | 1.3, 1.5, 1.6 |
| 2.3 Motor de upsell | Catálogo por ponto de contato (motor, check-in, portal), painel de performance | Ofertas, exclusão de conflitos, upgrade pela diferença da tarifa ao vivo, early/late por horário, lançamento no folio e tarefa automática | Ofertas contextuais, nunca catálogo genérico | G | 1.7, 1.8, 2.2 |
| 2.4 Inbox unificada + WhatsApp conversacional | Inbox ligada à reserva; conversa → cotação → link; mensagem em massa para chegadas/saídas | Webhooks de entrada, threads por hóspede, mensagens de OTA via channel manager | Contexto da reserva ao lado | G | 1.6, 1.2 |
| 2.5 Revenue v2 | Grade com log de alterações, comp set, paridade, regras com piso e teto | Rate plans derivados, markup e restrições por canal, provedor de rate shopping (D7), calendário de eventos e feriados BR | Recomendação sempre explicada | G | 1.2 |
| 2.6 CRM e reputação | Merge de duplicados, preferências e alergias, pesquisa durante a estadia, convite para avaliar | Dedup por CPF/FNRH, agregação de reviews, envio real de campanhas com atribuição, carrinho abandonado | Convite para avaliar enviado a todos os hóspedes, sem filtrar só os satisfeitos (políticas de Google e TripAdvisor) | G | 1.6, 1.9 |
| 2.7 Financeiro BR completo | City ledger com régua, conciliação, contas a pagar com vencimento, chargebacks | Boleto/Pix para empresas, OFX/API bancária, VCC de OTA, exportação contábil configurável, TEF (D8) | Conciliação em um clique | G | 1.3 |
| 2.8 F&B fiscal e taxa de serviço | NFC-e no fechamento, cardápio por QR, tela KDS | Emissor de NFC-e, rateio da Lei 13.419 por convenção, baixa de estoque por ficha técnica | Opaco e denso | G | 1.5 |
| 2.9 Grupos, MICE e day use | Importação de rooming list, BEO, assinatura de contrato, day use | Release no cutoff, ledger de depósitos de grupo, venda por hora | — | M | 1.3 |
| 2.10 Acesso | Papéis por função (recepção, governança, A&B), cadastro de TOTP | Permissões granulares nas RPCs e na RLS | — | M | 0-S |
| 2.11 API pública v1 + webhooks de saída | Tela de chaves e logs de entrega | `api_keys` (hash, escopos), gateway `/v1` em edge function, OpenAPI, dispatcher HMAC sobre o `event_log` com retry e fila de falhas | — | G | 1.1 |
| 2.12 Importação e onboarding | Importação CSV guiada (quartos, tarifas, hóspedes, reservas futuras) | Validação e dry-run | Go-live em 1 dia como meta comercial | M | 1.1 |
| 2.13 PWA do gestor e do staff | Push de nova reserva, check-in e pagamento; QR por quarto | Respeitar `notification_preferences`; fila offline leve para a governança | — | M | 0.6 |
| 2.14 Metabuscadores / Google Free Booking Links | Configuração e painel | Feed de tarifas via parceiro de conectividade (D2) | — | M | 1.7, 1.2 |
| 2.15 Relatórios v2 | Envio agendado, ano anterior, OCR de despesa | Jobs de envio, `/api/ocr` ligado ao financeiro | — | M | 1.6 |

### 5.5 Onda 3: diferenciação e IA

| Item | Front | Back | UX | Esforço | Depende de |
|---|---|---|---|---|---|
| 3.0 Governança de IA | Liga/desliga por recurso, fila de aprovação, custos | Auditoria de cada ação de agente no `event_log`; dados do cliente não treinam modelos | Transparência visível | P–M | — |
| 3.1 Agente no WhatsApp e no site (PT-BR) | Configuração e handoff na inbox | Contexto do PMS, cotação em tempo real, pré-reserva com link, tarefas, base de conhecimento por upload de PDF | Tom do hotel; sempre identifica que é IA | G | 2.4, 1.7, 3.0 |
| 3.2 Copiloto do staff + analytics conversacional | Painel de chat ("por que a ocupação caiu?") | Ferramentas sobre as RPCs `analytics_*` e `forecast_*`, com citação dos números | Respostas com fonte | G | 3.0 |
| 3.3 Servidor MCP + distribuição para assistentes de IA | — | MCP com permissões do usuário e auditoria; disponibilidade e reserva direta | — | M | 2.11, 3.0 |
| 3.4 Resumo do hóspede por IA e briefing diário | No perfil, na reserva e no mapa | Resumo de estadias, notas e NPS | Curto, factual | M | 2.6 |
| 3.5 Automações no-code | Editor "quando X, faça Y" com templates e texto livre | Motor de regras sobre o `event_log` | — | G | 2.11, 3.0 |
| 3.6 Revenue copilot e Autopilot | Estratégias conservadora, moderada e arrojada; aprovar ou rejeitar com feedback | Receita incremental atribuída por regra; Autopilot opt-in dentro de piso e teto | Sempre explicável | G | 2.5 |
| 3.7 Agente de conciliação | Fila de conferência | Pix, adquirente e extrato | Supervisão humana | M | 2.7 |
| 3.8 Inteligência do owner v2 | Anomalias no topo dos relatórios, alertas de pickup | Extensão do digest e de `finance-intel` | — | M | 3.0 |
| 3.9 Pix Automático | Contrato recorrente | Long stay e sinal parcelado via PSP | — | M | 1.3 |
| 3.10 Fechaduras e chave digital | Chave no portal e no check-in | Adapter sobre `property_integrations` (`locks`) | — | G | 1.8, 2.2 |
| 3.11 Upsell no balcão | Sugestões na recepção, ranking e comissão | Preço de upgrade por ML | — | M | 2.3 |

**Esforço indicativo por onda:**

| Onda | P | M | G |
|---|---|---|---|
| Onda 0 (com 0-S) | 4 | 11 | 2 |
| Onda 1 | 1 | 7 | 4 |
| Onda 2 | 0 | 7 | 8 |
| Onda 3 | 1 | 6 | 5 |

---

## 6. Direção de rebrand

### 6.1 Princípios

1. **Vitrine em vidro, operação em papel.** O "liquid glass" e o 3D comunicam marca onde o usuário contempla (login, demo, KPIs do owner). Onde ele trabalha por horas (recepção, governança, caixa), a superfície é opaca, densa e de alto contraste.
2. **O hotel é o protagonista nas superfícies do hóspede.** Motor, check-in, portal, e-mails e PDFs usam o logo, a cor e a capa do hotel. O produto aparece só no rodapé ("Reservas por Mobius Hotel" ou o nome decidido em D1).
3. **Calma é especificação, não adjetivo.** Movimento de 160 a 280ms, sem overshoot em controles, sem entrada encenada de cards a cada navegação. A voz continua a mesma: calma, precisa, pessoal e disciplinada, sem "!", sem emoji, primeiro nome.
4. **Token antes de cor.** Nenhuma decisão visual em call-site. A próxima troca de identidade deve custar cerca de 1 dia (nível "a" da auditoria), e não as semanas atuais (nível "c", ~6.500 call-sites).
5. **Acessível por padrão.** AA garantido, reduced-motion, reduced-transparency e forced-colors tratados, teclado completo.

### 6.2 O que muda na identidade

| Elemento | Hoje (HEAD) | Direção |
|---|---|---|
| Nome | "Mobius Hotel" no código; colide com o módulo "Möbius" de transfers | Decisão D1. Se mantido: submarca para transfers ("Mobius Hotel · Drive") e um único monograma |
| Paleta | Marfim, Petróleo, Verdigris e Ember remapeados sobre bone/ink/sage/clay | Mantém os valores, mas expostos como tokens semânticos (`surface`, `ink-*`, `brand`, `action`, `status-*`, `text-on-glass`). Famílias renomeadas, com aliases. Action, ink-muted e attention escurecidos até passar em AA |
| Tipografia | 4 famílias via `<link>` do Google Fonts; 3 escalas paralelas; 1.129 tamanhos arbitrários | 3 famílias self-hosted (Fraunces display/wordmark, Inter UI e uma única mono; a auditoria sugere remover a IBM Plex Mono redundante). Escala única de 6 a 7 tamanhos, mínimo de 12px em dados |
| Forma | Pílula + `rounded-lg` ×214, `rounded` ×102, `[14px]`, `[20px]` | Pílula para controles e um único raio de card (decidir entre 14 e 20px) |
| Motion | 3 escalas (mh, domus, cc); spring com overshoot em botões | Uma escala (fast ~180ms, base ~260ms); spring só na vitrine |
| Logo | 4 implementações | Um `<Logo>` com variantes; monograma em PDF, favicon, manifest e e-mail |
| Densidade | Única | Modos compacto e confortável; compacto como padrão nas telas de recepção |
| Admin, PDFs, e-mails | Paleta Domus, Helvetica, sem logo; não há e-mail HTML | Mesmo pacote de tokens; e-mail em tabelas sem vidro |

### 6.3 Onde usar vidro, 3D e motion, e onde não usar

| Superfície | Liquid glass | 3D | Motion |
|---|---|---|---|
| Login (desktop ≥ lg) | Card do formulário | Sim: hero com `frameloop="demand"`, pausa após ~8s ocioso, `PerformanceMonitor`/`AdaptiveDpr`, `powerPreference: "default"` | Uma entrada ≤ 280ms |
| Login (mobile) | Leve | Não (SVG estático; hoje o hero de 42vh esconde o formulário) | Mínimo |
| `/demo` e marketing | Sim | Sim, sob demanda (228 KB gzip) | Sim |
| Shell (sidebar, topbar, dock) | Sim, sobre fundo **estático** | Não | `layoutId` na pílula, sem overshoot |
| Modais, popovers, drawers | `glass-strong` (0,84) | Não | `AnimatePresence` ~200ms |
| Dashboards do owner: KPIs de topo | Sim | Não | CountUp só nos KPIs de topo, nunca em tabela financeira |
| Telas operacionais densas: mapa de reservas, `rates`, `yearly-map`, `housekeeping`, `night-audit`, `cash-close`, POS (`fb/[outletId]/order`) | **Não**: superfície opaca | **Não** | Só feedback de estado e reordenação do quadro de governança; sem entrada de cards nem blur de página |
| Tabelas e formulários | **Não**: inputs opacos | Não | Crossfade de skeleton para conteúdo |
| Semáforos e status | **Não**: o blur suja a cor semântica | Não | Não |
| Motor, check-in, survey, portal (hóspede, mobile) | Só header ou barra de resumo fixa; conteúdo opaco com a marca do hotel | **Não** (LCP e conversão) | Mínimo, respeitando reduced-motion |
| PDFs, e-mails, admin | Não | Não | Não |

### 6.4 Impacto em performance, Electron e acessibilidade

**Performance.** Medido pela auditoria; as metas são propostas.
- **Aurora animada:** hoje obriga todas as camadas de `backdrop-filter` a recompor a cada frame, mesmo com o app ocioso. Um formulário de 15 campos passa de 20 camadas de blur. Meta: zero animação atrás de vidro nas rotas `(app)`.
- **Conteúdo legível:** hoje ~860ms após a navegação. Meta: ≤ 300ms nas rotas operacionais.
- **Orçamento de JS (gzip):** `/login` hoje 219 KB, meta ≤ 180 KB sem o 3D. `/book` hoje 163 KB, meta ≤ 130 KB. O chunk 3D (~228 KB) carrega só em ≥ lg, depois do idle.
- **Detecção de capacidade:** hoje um i5-8250U com UHD integrada se apresenta com 8 threads e 8 GB e cai no modo "full". A classificação por GPU e frame-time entra na 0.4.
- **Hardware de referência para testes:** notebook com GPU integrada da classe i5-8250U/UHD 620 no Chromium, com meta de INP p75 abaixo de 200ms nas telas de recepção.

**Electron** (wrapper carregando da Vercel):
- Com a GPU na blocklist, o WebGL cai no SwiftShader e fica lentíssimo. Por isso: `failIfMajorPerformanceCaveat` no `hasWebGL()`, `app.getGPUFeatureStatus()` no preload e modo lite por padrão em GPU fraca.
- A tela de login pode ficar horas aberta na recepção. `frameloop="always"` a 60fps não é aceitável ali.
- Fontes self-hosted (sem Google Fonts) são pré-requisito do offline da fase C e reduzem o envio de IP a terceiros (ponto de LGPD).
- Atalhos de teclado (0.6) e boot sem flash de tema (0.4) são parte da experiência de desktop.
- Como o Electron carrega da Vercel, as API routes do Next continuam acessíveis. A regra "lógica crítica em edge functions" serve ao offline e à consistência, não à viabilidade (ver D6).

**Acessibilidade:**
- Contraste AA. Hoje falham `ink-300/ink-muted`, `bone-500`, clay como texto, `status-attention`, o CTA claro (4,497) e o escuro (4,05; hover 3,49).
- Reduced-motion no Framer. Hoje é ignorado; o CLAUDE.md afirma o contrário.
- `forced-colors`.
- Focus trap e `role="dialog"` nos 55 modais inline.
- Rótulos associados aos campos: hoje são 7 `htmlFor` para 224 `<label>`.
- 4 ações que só aparecem no hover (inacessíveis em tablet).
- Alvos de toque de pelo menos 44px.
- `<html lang>` dinâmico e i18n nas 5 rotas públicas.
- O vidro precisa de `text-on-glass` com contraste verificado sobre o pior ponto da aurora. `prefers-reduced-transparency` já é tratado e deve continuar.

---

## 7. Riscos e decisões que dependem do dono

### 7.1 Decisões

| # | Decisão | Opções | Recomendação | Até quando |
|---|---|---|---|---|
| D1 | Nome e arquitetura de marca | Manter "Mobius Hotel" (já está no código, migration 105, CLAUDE.md) ou escolher outro nome; o que fazer com o módulo "Möbius" de transfers | Antes de produzir qualquer asset: verificar disponibilidade de marca no INPI e de domínio (não verificado nesta análise). Se mantido, transformar transfers em submarca | Antes de 0.2/0.8 |
| D2 | Estratégia de canais | (a) certificar o MyAllocator como vendor; (b) integrar com Omnibees/HSystem (Grupo Hive, controle comprado pela Zucchetti em 2026, Cade pendente nas fontes); (c) SiteMinder ou outro | A pesquisa BR sugere integrar e não competir em distribuição. Escolher um parceiro principal e manter o adapter genérico | Antes de 1.2 |
| D3 | PSP de Pix e cartão | Asaas (sugestão da auditoria de backend), Mercado Pago, Stripe, Pagar.me ou outro | Escolher pela cobertura de Pix + cartão tokenizado + pré-autorização + split + Pix Automático, e pela possibilidade de receita sobre pagamentos (modelo Mews) | Antes de 1.3 |
| D4 | Emissor fiscal | NFE.io, PlugNotas ou Focus NFe (já há adapters stub) ou outro | Escolher pela cobertura municipal da NFS-e nacional + NFC-e + IBS/CBS e pelo custo por nota | Antes de 1.5 |
| D5 | Provedor de WhatsApp e e-mail | Cloud API direta vs. BSP; provedor de e-mail transacional | Custo por conversa, aprovação de templates, SLA | Antes de 1.6 |
| D6 | Onde vive o backend de integrações | Edge functions + pg_cron (regra do CLAUDE.md) vs. Next API routes (onde estão hoje) | Webhooks, crons e adapters em edge functions, com um único agendador | Antes de 1.2/1.3 |
| D7 | Fonte de dados de comp set | Comprar dados de um rate shopper vs. não oferecer | Comprar via parceiro; não construir scraping próprio (risco jurídico e de manutenção) | Antes de 2.5 |
| D8 | TEF / maquininha | Integrar TEF ou só link + Tap to Pay via PSP | Começar pelo PSP; TEF sob demanda de cliente | Onda 2 |
| D9 | Escopo de módulos herdados | Manter transfers/passeios (sem despacho), wellness, ponto eletrônico | Remover wellness; congelar transfers até haver cliente; ponto eletrônico tem implicação na Portaria 671, então fica fora até decisão | Onda 0 |
| D10 | Website builder | Construir, integrar ou não oferecer | Não construir agora; widget embutível (1.7) cobre o essencial | Onda 2 |
| D11 | Preço e empacotamento | Referências da pesquisa: Hospedin R$ 59,90–129,90/mês até 30 UHs + módulos; Little Hotelier ~US$ 39–179/mês; RoomRaccoon ~US$ 188/mês; Apaleo ~€8/quarto/mês; Mews €8–15/quarto/mês (estimativa não verificada) | Preço transparente por faixa de UH, à maneira da Hospedin, como contraponto ao "sob consulta" de TOTVS, Desbravador e Omnibees | Antes da primeira venda |
| D12 | Política de IA | Modelos, custo por hotel, IA ligada ou desligada por padrão, retenção de dados | Desligada por padrão, com aprovação humana e trilha (3.0) | Antes da Onda 3 |
| D13 | Timing do Electron (fase B) | Depois do primeiro hotel pagante, conforme o CLAUDE.md | Manter; a Onda 0 já deixa o terreno pronto | — |
| D14 | Residência de dados e PCI | Região do Supabase no Brasil; escopo PCI mínimo via tokenização do PSP | Confirmar a região do projeto em produção; nunca trafegar o número do cartão pelo app | Antes de 1.3 |

### 7.2 Riscos

| Risco | Impacto | Mitigação |
|---|---|---|
| Ligar o channel manager antes de 1.1/1.2 | Perda de reservas de OTA e overbooking | Manter desligado em produção até o diag de 1.2 ficar verde |
| Falsa conformidade na FNRH (marcar "enviado" sem envio) | Exposição legal do hotel cliente | Remover ou rotular o export atual já na Onda 0; integração real na 1.4 |
| Prazos da reforma tributária (fim da janela sem rejeição de IBS/CBS em 31/12/2026; Simples Nacional em 01/01/2027) | NFS-e rejeitada, hotel sem faturar | Validar a especificação oficial vigente agora; priorizar a 1.5 |
| Credenciais versionadas no git | Comprometimento de contas | 0-S.1 imediato; tratar como vazadas |
| Rebrand sem tokens | Cada nova mudança de identidade custa semanas | 0.2 antes de qualquer tela nova |
| Vidro e aurora no hardware da recepção | Lentidão, aquecimento, rejeição pelo usuário | Política de vidro (0.4) e testes no hardware de referência |
| Vários agentes no mesmo working tree | Colisão de migrations, commits "wip" na main | 0-S.5 |
| Regra "nunca pela metade" inflando o escopo | Atraso percebido | Já considerada nas estimativas; cortar escopo por item, nunca por superfície |
| Dependência de parceiros em consolidação (Zucchetti/Hive) | Mudança de termos ou de API | Adapter genérico; segundo parceiro avaliado na Onda 2 |
| Troca de domínio | Webhooks de terceiros quebrados | Alias com redirect 308 e recadastro coordenado (0.9) |
| Payload e assinatura do MyAllocator presumidos, não validados | Integração falha em produção | Validação no sandbox oficial como critério de pronto da 1.2 |
| Documentação desatualizada (`docs/ENDPOINTS.md`, `TECHNICAL_DOCS.md`, `docs/integrations/myallocator.md`, contagem de mutações e afirmação sobre reduced-motion no CLAUDE.md) | Decisões tomadas sobre premissas falsas | Atualizar junto com 0.3, 1.2 e 0-S.4; gerar o catálogo de endpoints a partir do código |


---

## Revisão crítica (adversarial)

**Veredito:** A base de evidência se sustenta, mas o roadmap e parte da matriz precisam ser revisados antes de ir ao dono. Reproduzi no código os principais P0: o webhook do MyAllocator falha porque import_external_reservation chama pms_assert_property_member, que exige auth.uid() (039 + 030:74); public_availability ignora reservas sem quarto (040 l.109); reserva e folio são gravados no browser com tax_amount 0; há credenciais em scripts/bootstrap-fresh-env.ts l.183, 190 e 242-243; o push não checa a propriedade; o webhook Technogym não tem autenticação; o vercel.json só agenda o daily-pulse; a mensagem D-3 aponta para /manager; a FNRH usa valores fixos; os stubs de pagamento e fiscal continuam. As datas regulatórias centrais também conferem: FNRH obrigatória em 20/04/2026; NFS-e sem rejeição por ausência de IBS/CBS até 31/12/2026. Os problemas que derrubam o documento: (1) há uma dependência circular entre 1.4 e 1.8; (2) o rebrand (D1 → 0.2 → 0.8) bloqueia mensageria, motor e check-in, contra o próprio princípio de white-label; (3) com 1 dev, são cerca de 48 semanas até vender, e não há fatia piloto; (4) a 1.2 depende do MyAllocator, que pertence à Cloudbeds; (5) a síntese ignora o trabalho em andamento (inbox na 107, pagamento→folio na 109, vidro já aplicado em ~100 telas por diretriz do CLAUDE.md); (6) faltam dois achados de segurança graves: o staff consegue aprovar compras via RLS, e o console SQL do admin lê dados de todos os hotéis; (7) a matriz superestima auditoria, folio, spa e push, e subestima sujo automático e taxa de serviço; (8) faltam obrigações brasileiras (CNPJ alfanumérico, que o código novo já quebra; CDC/e-commerce; LBI; transferência internacional na LGPD). A política de vidro está na direção certa, mas ainda deixa blur no shell sobre conteúdo rolando, em modais e nas superfícies mobile do hóspede.

- **[alta] 5.3 Onda 1 (1.4 e 1.8): dependências** — Há uma dependência circular. A 1.4 (FNRH) 'Depende de: 1.6, 1.8' e a 1.8 (check-in online) 'Depende de: 1.3, 1.4, 1.9, 0.5'. Do jeito que está escrito, nenhuma das duas pode começar. Além disso, a FNRH não depende de check-in online nem de mensageria. O envio ao MTur parte do check-in no balcão, que já é real (RPC check_in_reservation). → *Correção:* Inverter a relação: 1.4 depende só de 1.1, de 1.9 (base legal) e da especificação v2. A 1.8 passa a depender da 1.4, reaproveitando os campos e domínios oficiais. Tirar a 1.6 das dependências da 1.4, já que o envio do link de pré-check-in é melhoria, não pré-requisito.
- **[alta] 5.1 Caminho crítico / 5.2 Onda 0 / 6.1 princípio 2** — O rebrand bloqueia a venda, o que contradiz o item 1.2 do resumo ('o que impede vender é a conectividade'). A cadeia é D1 → 0.2 (G) → 0.8 (M) → 1.6 → 1.4/1.5/1.7/1.8. Além disso, 1.7 e 1.8 só vão a produção depois de 0.2, 0.5 e 0.8. Isso é incoerente com o princípio 6.1.2: as superfícies do hóspede (e-mail, motor, check-in) levam a marca do HOTEL, então não precisam do pacote de tokens do produto. O caminho crítico declarado omite que o trilho 'paralelo' 1.9 → 1.6 passa pela 0.2, que é G. → *Correção:* Desacoplar. As superfícies do hóspede usam um layout white-label mínimo (logo, cor e rodapé do hotel), sem depender de 0.2, 0.5 ou 0.8. Entre os itens de rebrand, a Onda 1 só deve esperar pela 0.3 (contraste AA) e pela 0.7 (estados de erro). Redesenhar o caminho crítico com todas as arestas e marcar D1 como fora dele.
- **[alta] 5.1 Premissas / tabela de esforço** — A premissa é '1 dev full-stack', mas o texto diz que 0-S roda 'em paralelo' e que há trilhos paralelos na Onda 1. Pela própria régua (P = 3 dias, M = 1,5 semana, G ≥ 3 semanas), a Onda 0 soma ~25 semanas e a Onda 1 ~23 semanas. Isso dá cerca de 48 semanas até o 'hotel consegue operar', ou seja, nov/2027. O documento não oferece nenhuma fatia mínima para um hotel piloto. → *Correção:* Incluir uma 'Onda 1-piloto' de 6 a 8 semanas para o primeiro hotel: 0-S.1/0-S.2, 1.1, correção do webhook e da disponibilidade, link Pix via checkout hospedado do PSP e mensageria transacional simples. FNRH e NFS-e ficam pelos portais oficiais enquanto a integração não existe. Explicitar quantos devs a tabela assume e quanto tempo o calendário leva com 1, 2 e 3 devs.
- **[alta] 7.1 D2 / 5.3 item 1.2 (channel manager)** — Não é mencionado que o MyAllocator pertence à Cloudbeds, concorrente direto listado na matriz. Também não é mencionado que há relato de descontinuação do MyAllocator como produto standalone para novas integrações de PMS (relato de terceiro, sem confirmação da Cloudbeds: hostelsnap.com/i/161-a-bug; cloudbeds.com/myallocator). A 1.2 inteira foi escrita em cima do MyAllocator (certificação de vendor, bookingList, correção de reservationId) antes da decisão D2. Se a D2 escolher Omnibees/HSystem/SiteMinder, a maior parte do back da 1.2 se perde. → *Correção:* Fazer a D2 antes da 1.1 e escrever a 1.2 em cima de um adapter genérico (ARI push, reserva/modificação/cancelamento, reconciliação), com o MyAllocator como uma implementação entre outras. Registrar o risco 'dependência de concorrente' na 7.2 e validar com a Cloudbeds se ainda aceitam novos vendors.
- **[alta] 0-S / 4 P0 #8 (segurança): achados omitidos** — O RLS de 007 dá INSERT, UPDATE e DELETE a QUALQUER membro da propriedade, staff incluído, em purchase_approvals, expenses, capex_projects, monthly_budgets e annual_budgets (supabase/migrations/007_real_rls.sql l.22-55; o comentário diz que o endurecimento por papel fica 'no service layer'). Nenhuma migration posterior corrige isso. Na prática, uma camareira pode aprovar a própria compra via PostgREST, o que anula o diferencial 'camada do proprietário' da seção 3. O 0-S.3 #5 só cita payments, fiscal_invoices e cash_*. → *Correção:* Acrescentar ao 0-S.3: RLS por papel (user_role_for) nas tabelas financeiras e de aprovação. Aprovar e rejeitar vira RPC exclusiva de owner, com teste pgTAP. Até isso entrar, rebaixar o 'Ganha #1' para 'Ganha com ressalva'.
- **[alta] 0-S / 2.17 Segurança & Acesso: console SQL do admin** — O console SQL do admin (admin_run_query, supabase/migrations/020_admin_run_query_limit_fix.sql) roda com SECURITY DEFINER e usa uma denylist de palavras-chave. Dois problemas: (a) lê dados de todos os hotéis, inclusive property_integrations.secrets, channel_connections.credentials e CPF de hóspedes, o que esvazia a promessa da 106 de que 'secrets nunca é legível'; (b) um SELECT pode chamar funções que fazem mutação (ex.: SELECT cancel_reservation(...)), o que passa pela denylist. A síntese apresenta o console como funcionalidade e não como risco de LGPD/PCI. → *Correção:* Na 0-S: executar o console com um papel read-only dedicado (SET ROLE), com revogação de colunas sensíveis e sem EXECUTE em funções de mutação. Registrar cada query no event_log e exigir MFA no admin. Citar esse ponto na D14 e na due diligence.
- **[alta] 1 Resumo #10 / 4 P0 #4 / 7.2 (prazo da NFS-e)** — O prazo de 31/12/2026 está enquadrado de forma errada. Faltam 31 dias, a 1.5 é G e, pelo roadmap, fica a meses de distância, então o prazo é inalcançável e não muda o plano. Como o produto não tem hotel em produção, o efeito real é outro: a 1.5 precisa nascer já cumprindo a regra cheia, com rejeição, de 2027. A data de início '01/10/2026' também diverge entre as fontes (03/08/2026 para o regime regular, segundo PBH/CGIBS; escalonamento pelo Ato Conjunto RFB/CGIBS nº 4/2026; Simples a partir de 01/01/2027: legisweb.com.br/noticia/?id=34670). A 1.5 depender da 1.6 (só para mandar o PDF por e-mail) atrasa o fiscal sem necessidade. → *Correção:* Reescrever: 'Meta: a 1.5 nasce conforme o leiaute vigente em 2027 (NT 008/009), via emissor parceiro (D4), que absorve as mudanças de layout'. Tirar a 1.6 das dependências da 1.5 (o PDF e o XML ficam para download até haver mensageria). Tratar o Simples Nacional como caminho principal, porque a maioria dos boutiques de 5 a 30 UHs está nele.
- **[alta] Base de evidência / 2.9, 2.5, 5.4 item 2.4, 5.3 item 1.3** — A síntese está desatualizada em relação ao trabalho que já está em andamento. Depois dos commits citados entraram 973bb70…37da9dd. A migration 107_messaging_inbox.sql (1.361 linhas) cria inbox_conversations/inbox_messages com RPCs. A 109_payments_per_property.sql (1.236 linhas) cria payment_events, _payment_post_folio (pagamento lança no folio) e REVOKE de escrita em payments. Também há adapters de WhatsApp Cloud e Resend em src/lib/integrations/messaging/adapters.server.ts e uma rota /manager/integrations. Mesmo assim, a matriz diz 'Inbox ausente' (e a joga para a Onda 2), 'pagamento não chega ao folio' e propõe criar 'settings/integrações' e 'webhook_events', que duplicam o que já existe. A lacuna na numeração (falta a 108) mostra a colisão de migrations acontecendo agora. → *Correção:* Acrescentar a seção 'Em andamento' com 107, 109 e 106 e reclassificar a Inbox e o pagamento→folio como 'parcial, em construção'. Reordenar: ou a Inbox sai da Onda 2 porque já está sendo feita, ou os agentes param. Na 1.3, reaproveitar payment_events e /manager/integrations. Tornar a 0-S.5 imediata.
- **[alta] 6.3 / 5.2 item 0.4: conflito com a diretriz do dono** — O CLAUDE.md atual (DS v3) manda 'vidro + motion em todas as telas', e a tarefa de aplicar vidro e motion nas ~100 telas já foi concluída pelos agentes. A política da síntese (operação opaca) reverte uma diretriz explícita do dono, mas não aparece como decisão na 7.1 e não tem o custo do retrabalho estimado. Sem isso, os agentes seguem o CLAUDE.md e continuam aplicando vidro nas telas densas. → *Correção:* Criar a D15, 'Política de vidro: todas as telas vs. só vitrine', com custo do rollback e dados de performance (INP, frame-time no UHD 620). Só depois de decidida, atualizar o CLAUDE.md, e no mesmo commit.
- **[media] 7.1 D1 / 6.2 Nome** — A síntese trata 'Möbius' como colisão acidental com o módulo de transfers. Mas o CLAUDE.md diz que a identidade foi 'herdada do Mobius Drive (Brandbook Möbius v2.0)', ou seja, há uma família de marca deliberada. A recomendação 'Mobius Hotel · Drive' inverte a hierarquia (o Drive é a marca de origem). Na D9, 'congelar transfers' pode bater de frente com a estratégia do dono para o Mobius Drive. → *Correção:* Reformular a D1 como 'arquitetura da família Möbius (Hotel, Drive)': marca-mãe, submarcas, módulo dentro do PMS ou produto separado. Manter a verificação no INPI ('Mobius' é termo comum) e tirar da D9 a recomendação de congelar até o dono decidir a D1.
- **[media] 2.17 / seção 3 #8 (trilha de auditoria 'real')** — A trilha de auditoria não é completa nem à prova de bypass. Não há triggers de auditoria nas tabelas de negócio (só event_log_no_update/no_delete em 006). Os eventos das escritas diretas dependem do cliente chamar emitClientEvent (reservations/page.tsx l.289-452). Qualquer usuário autenticado pode inserir em reservations ou folio_items via PostgREST sem gerar evento. Dizer que isso 'empata com o changes log de OPERA/Apaleo' é exagero. → *Correção:* Rebaixar para 'parcial'. Na 1.1, além de mover as escritas para RPC, acrescentar um trigger genérico de auditoria (INSERT/UPDATE/DELETE → event_log) nas tabelas de reserva, folio, tarifa e pagamento, com teste no diag.
- **[media] 2.1, 2.5, 2.10, 2.9: itens marcados 'real' que são parciais** — Quatro itens estão marcados como 'real' sem ser. Folio: o lançamento é insert no cliente com tax_amount 0, e a própria P0 #7 diz que isso compromete o night audit. Spa: sem spa_check_availability, um terapeuta pode ser agendado duas vezes. Chat com push: /api/push/send não checa a propriedade (o comentário l.13 admite) e ignora notification_preferences. 'Ciclo da reserva real' convive com criação não atômica. A seção 3 vende o spa como 'Ganha' com esse bug aberto. → *Correção:* Marcar Folio, Spa e Chat/push como 'parcial'. Tirar spa_check_availability da 1.12 (que espera a 0.6) e tratá-la como bug P1 na 1.1. Só citar o spa como diferencial depois disso.
- **[media] 2.7 / 2.18: itens marcados 'sem evidência' que existem** — Dois itens estão subestimados. 'Sujo automático sem evidência' está errado: check-out e night audit já marcam housekeeping_status = 'dirty' (030 l.394 e l.710, 049 l.510, 053 l.154), e só o opt-out falta. 'Taxa de serviço' aparece como ausente, mas o POS calcula 10% configurável por outlet (087 l.21, 152, 240-244); falta só o rateio da Lei 13.419. Isso infla o escopo das 2.1 e 2.8. → *Correção:* Corrigir para 'parcial: sujo automático real; opt-out ausente' e 'parcial: taxa calculada no POS; sem rateio nem eSocial'. Reduzir o escopo das 2.1 e 2.8 de acordo.
- **[media] 5.3 item 1.3 / 106 (credenciais 'cifradas')** — A síntese diz 'credenciais por hotel em property_integrations (106), cifradas', mas a 106 guarda secrets em jsonb puro, só com privilégio de coluna revogado, sem Vault nem pgsodium. Elas ficam legíveis por service role, backups e pelo console do admin. A 1.2 fala em 'Vault' para canais, o que dá dois cofres diferentes. Além disso, UNIQUE (property_id, kind) impede dois provedores do mesmo tipo: emissor NFS-e (municipal) e NFC-e (SEFAZ) diferentes, ou PSP para Pix e adquirente/TEF. O enum também não tem um tipo para a chave da FNRH, que a 1.4 exige. → *Correção:* Na 1.3 ou na 0-S: migrar secrets para o Supabase Vault (um único cofre para todas as integrações). Trocar a unicidade para (property_id, kind, provider) ou acrescentar 'purpose'. Incluir 'government_fnrh' no enum.
- **[media] Faltante BR: CNPJ alfanumérico (código novo já quebra)** — O CNPJ alfanumérico está em produção desde jul/2026 (opovo.com.br/noticias/economia/2026/07/31; serpro.gov.br). O código de pagamentos em construção normaliza documento com replace(/\D/g,'') e testa length === 14 (src/lib/integrations/payments/http.server.ts l.90-99). Isso descarta as letras e rejeita ou corrompe CNPJs novos de empresas tomadoras, agências e fornecedores. A síntese não cita a obrigação. → *Correção:* Acrescentar à 1.1 e à 1.5 a validação e o armazenamento de CNPJ alfanumérico (DV pela rotina da Receita) em hotel_guests, corporate_accounts, suppliers e fiscal_invoices, com teste no diag. Corrigir brDocument antes de fazer merge da 109.
- **[media] 4 P0 #2, #3, #4 (classificação de bloqueio)** — A classificação superestima o que 'impede assinar contrato'. A FNRH Digital tem plataforma oficial com gov.br e Cadastur que o hotel pode usar sem PMS integrado (obrigatória desde 20/04/2026, confirmado: panrotas.com.br/hotelaria/mercado/2026/04/…_227816.html). A NFS-e tem o Emissor Nacional web gratuito. Muitos boutiques de 5 a 30 UHs operam com Pix do banco e maquininha. Esses itens geram atrito e dupla digitação, mas não bloqueiam um piloto. A 'falsa conformidade' também está inflada: nenhuma tela chama fnrh_export_period nem marca 'enviado' (o rótulo existe só no mapa de eventos do audit). → *Correção:* Rebaixar FNRH, NFS-e e pagamentos para 'P1: atrito/perda na demo', mantendo como P0 só canais, overbooking, integridade e segurança. Isso libera a fatia piloto. Manter a recomendação de remover ou rotular o export de FNRH.
- **[media] 1 Resumo #8 / 5.5 Onda 3 (IA em português como diferencial)** — A própria matriz 2.9 lista HS e OB com agente de IA 24/7. A pesquisa também omite a Asksuite, brasileira, que diz atender mais de 3.000 propriedades com agente de reservas por IA no WhatsApp integrado a PMS e motor (asksuite.com; hoteltechreport.com). 'IA em PT-BR' não é diferencial, é paridade no Brasil. A D5 fala em 'custo por conversa', mas a Meta cobra por mensagem de template desde 01/07/2025 (developers.facebook.com/docs/whatsapp/pricing). → *Correção:* Reposicionar a Onda 3: diferencial = IA com contexto do back-office e do owner (DRE, desvios, SOPs), não agente de WhatsApp genérico. Avaliar integrar a Asksuite em vez de construir a 3.1. Corrigir a D5 para preço por mensagem e incluir Asksuite, Stays e outros PMS/RMS brasileiros (ex.: Erbon, Niara, a confirmar) na pesquisa.
- **[media] 3 'Ganha' (spa e camada do proprietário)** — As afirmações de exclusividade se apoiam em 'nenhum dos 19 documenta'. A OPERA Cloud agenda spa e golfe via 'Scheduled Activities' integradas (docs.oracle.com/…/t_managing_reservations_scheduled_activities.htm). A Mews oferece bookable services para spa e integra Book4Time, Trybe e Saoma (community.mews.com/…/3166). Ou seja, os líderes resolvem isso por marketplace. Quanto à camada do proprietário: em hotéis de 5 a 30 UHs o dono costuma ser o operador, e o RLS atual permite que o staff burle as aprovações. → *Correção:* Trocar 'Ganha' por 'nativo no PMS (os líderes resolvem via parceiro)' e validar a dor do 'owner separado do gerente' com 3 a 5 hotéis-alvo antes de usar isso como argumento de venda.
- **[media] 6.3: vidro no shell e em modais** — O texto diz 'Shell em vidro sobre fundo estático', mas o fundo da topbar sticky é o conteúdo que rola embaixo dela, e o blur é recalculado a cada frame de scroll em tabelas longas no UHD 620. Os modais em glass-strong sobre um scrim de 55% somam um blur de viewport inteiro na animação de abertura sem ganho visual. Os headers em vidro no mobile do hóspede, sobre foto e cor arbitrária do hotel, pioram INP/LCP e o contraste em Android de entrada. → *Correção:* Nas rotas operacionais: topbar e dock opacos (tinta sólida com régua) e vidro só na sidebar fixa, que não se sobrepõe ao conteúdo. Modais com painel opaco sobre o scrim. Superfícies do hóspede 100% opacas. Medir antes e depois no hardware de referência.
- **[media] 6.4 / 0.4: detecção de capacidade e 3D no login** — Classificar a GPU por WEBGL_debug_renderer_info exige criar um contexto WebGL a cada boot do app operacional, e a extensão é mascarada ou depreciada em alguns navegadores. Hoje o MobiusRibbon3D usa powerPreference 'high-performance' e frameloop 'always' quando ativo (src/components/fx/MobiusRibbon3D.tsx l.121-122), o que força a GPU dedicada e gasta bateria. O 3D no login da equipe, que é tela de uso diário, não traz ganho operacional. → *Correção:* Usar lite por padrão no Electron e em capacidade desconhecida, com o vidro opt-in pelo toggle (que já existe) e resultado da detecção em cache. 3D só em /demo e no site de marketing; no login do app, SVG estático.
- **[baixa] 6.3: reflexo especular nas telas operacionais** — O FxProvider escuta pointermove globalmente e chama getBoundingClientRect e setProperty em cada frame no modo full (src/components/fx/FxProvider.tsx l.74-99), inclusive em grades densas. A política de vidro não trata esse ponto. → *Correção:* Desligar o reflexo fora da vitrine (login, demo, KPIs do owner) por atributo de rota, não só no modo lite.
- **[baixa] 6.1 / 6.2 / 6.4: inconsistências de especificação** — Há inconsistências internas. O motion aparece como '160 a 280ms', depois como 'fast ~180ms', contra 200-300ms no brand book anterior. A paleta 'mantém os valores', mas também 'escurece action/ink-muted/attention'. As contagens (665 botões, 7 htmlFor/224 labels, reduced-motion 'ignorado') já mudaram: hoje são 687 botões e 64 htmlFor para 262 labels, e o commit a130ed0 fez Motion, Modal e CommandPalette usarem useReducedMotion, mas ainda sem MotionConfig global. Falta tratar prefers-contrast: more. O CountUp precisa expor o valor final para tecnologia assistiva. → *Correção:* Fixar uma escala única de motion e declarar quais hex mudam. Gerar as contagens por script versionado na data da decisão. Incluir prefers-contrast e aria-label com o valor final no CountUp na 0.3.
- **[baixa] 5.1 Caminho crítico (0-S.4 bloqueando 1.1)** — Exigir CI completo (baseline, pgTAP, gate de deploy; M+M) antes de corrigir a integridade do núcleo (1.1) atrasa o fix mais importante. Já existe um harness local (scripts/db-local/check-migrations.sh), embora ainda use session_replication_role=replica. → *Correção:* Fazer a 1.1 em paralelo com a primeira metade da 0-S.4 (baseline + testes das RPCs da 1.1) e deixar o restante do pgTAP e o gate de deploy depois.

### Lacunas apontadas
- Obrigação BR: CNPJ alfanumérico em produção desde jul/2026. O código novo de pagamentos já descarta as letras (http.server.ts l.90-99).
- Obrigação BR: Código de Defesa do Consumidor e Decreto 7.962/2013 no motor direto (identificação do fornecedor, resumo do contrato, confirmação imediata, direito de arrependimento do art. 49), mais preço total com taxas visível (Lei 10.962/2004, Decreto 5.903/2006).
- Obrigação BR: Lei Brasileira de Inclusão (Lei 13.146/2015) e Decreto 9.296/2018. Faltam quartos acessíveis como atributo vendável no motor e nos canais, e acessibilidade do site público (art. 63).
- LGPD além do hóspede: contrato de operador entre a plataforma e o hotel (controlador), encarregado, comunicação de incidente à ANPD (Res. CD/ANPD 15/2024) e transferência internacional de dados para Anthropic, Meta e Resend (Res. CD/ANPD 19/2024). A D14 só cita a região do Supabase.
- Reforma tributária: split payment do IBS/CBS a partir de 2027 como critério de escolha do PSP (D3), e regime do Simples Nacional como caminho fiscal principal dos boutiques.
- Alertas de vencimento de licenças (AVCB, alvará, vigilância sanitária do restaurante, Cadastur) no cofre de documentos.
- Negócio SaaS da própria plataforma: cobrança de assinatura dos hotéis (planos, trial, NFS-e própria), termos/SLA, suporte e implantação, backups/PITR com teste de restauração, status page.
- Contingência mínima para queda de internet na recepção (lista de chegadas e in-house em cache e relatório imprimível), antes da fase C do Electron.
- Risco estratégico: o MyAllocator pertence à Cloudbeds (concorrente) e há relato de descontinuação como standalone.
- Segurança: RLS por papel nas tabelas financeiras e de aprovação (o staff consegue aprovar compras) e endurecimento do console SQL do admin (SECURITY DEFINER, leitura entre hotéis, denylist burlável).
- Auditoria por trigger no banco. Hoje o evento depende do cliente chamar emitClientEvent.
- Decisão D15 sobre a política de vidro, que conflita com o CLAUDE.md v3 e com o trabalho já concluído pelos agentes.
- Seção 'Em andamento': migrations 106/107/109, adapters de mensageria e a rota /manager/integrations, além da lacuna na numeração (falta a 108).
- Concorrentes ausentes da pesquisa: Asksuite (IA/WhatsApp, brasileira), Stays e outros PMS/RMS nacionais (ex.: Erbon, Niara, a confirmar).
- Fatia mínima para o primeiro hotel piloto, com FNRH e NFS-e pelos portais oficiais enquanto a integração não existe.
- Pix: MED (Mecanismo Especial de Devolução) no fluxo de disputas e estornos.
