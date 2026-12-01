# Mobius Hotel x TOTVS Hotelaria: comparativo de produto

**Data:** 01/12/2026. **Escopo:** linha TOTVS Hotelaria (inclui a herança CMNet/Bematech) contra o Mobius Hotel no estado do repositório após a v3 (migrations 106–121).

**Como ler.** Toda afirmação sobre a TOTVS tem fonte numerada (ver seção 7). Quando a informação não está em fonte pública, aparece como **não divulgado**. Sobre o Mobius, a evidência é o código. O Mobius **não tem cliente em produção** e nenhuma integração externa foi homologada com o provedor real. Por isso, "implementado, não homologado" (**INH**) indica código e banco prontos, sem validação de ponta a ponta com o provedor nem com o órgão em ambiente de produção.

---

## 1. Resumo executivo

1. **A TOTVS é a incumbente.** Ela diz ter mais de 3 mil clientes e processar 150 milhões de diárias por ano [1]. Também diz que 80% dos hotéis do Brasil e 92% dos membros do FOHB usam alguma tecnologia sua [4]. O portfólio é modular e completo: PMS SaaS, back-office contábil e fiscal, POS, KDS, distribuição, RMS e seis apps para equipe [1].
2. **Onde o Mobius já está à frente** (no código, ainda sem homologação): o motor de reservas direto nativo no Brasil (o da TOTVS só atende hotéis fora do país [1]), o check-in online com FNRH, documento, assinatura e pagamento num fluxo único, o quiosque e o código de fechadura TTLock, a inbox unificada com WhatsApp, o portal da estadia com upsell, a API pública com webhooks e servidor MCP, o copiloto de IA com contexto operacional e financeiro e a camada do proprietário (aprovações, CAPEX, desvios, digest).
3. **Onde há empate de escopo:** front office, governança, manutenção, A&B/POS, spa, eventos, city ledger, night audit, RMS com sugestão de tarifa, BI gerencial e PWA.
4. **Onde o Mobius perde:** contabilidade, SPED e fiscal de entrada (Fiscal Flex, IRRF, ativo fixo, contratos) [1]; integração nativa com ERP (Protheus [5]); base instalada, referências e suporte nacional; interfaces certificadas por terceiros (SiteMinder [7], Omnibees [8], Nonius [10]); mapa de reservas com arrastar e soltar; e, acima de tudo, maturidade: nada do Mobius está homologado.
5. **Posicionamento recomendado para 5–30 quartos:** não disputar redes nem resorts, onde a TOTVS tem ERP, referências (Enotel, Intercity [1]) e back-office pesado. Vender o Mobius como "o hotel inteiro numa tela, pronto em dias": venda direta sem comissão, hóspede digital (check-in, chave e WhatsApp), IA em português e visão do dono. Contabilidade fica com o escritório contábil, via exportação ou Omie.
6. **Condição para o argumento valer:** homologar os quatro itens P0 da seção 3 (canal, pagamento, NFS-e/NFC-e, FNRH) com um hotel piloto antes de citar paridade em material de venda.

---

## 2. Capacidades lado a lado

Legenda: ✓ tem · parcial · ✗ não tem · ND não divulgado · **INH** implementado, não homologado.

| Capacidade | TOTVS Hotelaria | Mobius Hotel | Observação |
|---|---|---|---|
| **PMS / front office** | ✓ PMS SaaS "100% na nuvem": reservas, cálculo de tarifas, front office e governança [1][2] | ✓ reserva, check-in/out, no-show, cancelamento com multa, troca de quarto, split e transferência de folio (RPCs SQL com auditoria); `/manager/today`, `/manager/reservations`, `/manager/timeline` | Escopo equivalente. Mobius não tem mapa com arrastar e soltar (`RoomCalendar` só de leitura); o "Planning" da TOTVS existe pelo menos no Gestor de Canais [1]. |
| **Reservas e disponibilidade** | ✓ Central de Reservas com correção automática de valor por ocupação [1] | ✓ disponibilidade sem overbooking (constraint por quarto, 030; integridade entre canais, 114), grupos, rooming list, waitlist, tarifas com restrições | Empate. |
| **Channel manager / OTAs** | ✓ Gestor de Canais by CM Reservas; Two-Way, HIGS e PMS Gateway [1]; conexão com SiteMinder (2018) [7] e Omnibees (2016) [8] | **INH** webhook de canal que cria, altera e cancela reservas; fila ARI; kill switch; adaptadores Channex e MyAllocator (114); importação CSV de OTA | TOTVS tem conectividade madura e certificada. Mobius depende de Channex/MyAllocator ainda não homologados. |
| **Motor de reservas direto** | parcial: o módulo do Gestor de Canais é "disponível apenas para hotéis fora do Brasil" [1]; no Brasil, via parceiro Letsbook [1] | **INH** `/book/[slug]` com hold, checkout, promo, pacotes, widget embed, autoatendimento da reserva e feeds Google Hotel Center (116) | **Vantagem Mobius**: motor nativo no Brasil e no mesmo banco do PMS. Feeds Google não homologados. |
| **Pagamentos** | parcial: boletos gerados no Contas a Receber a partir do fechamento da reserva [1]; integração do PMS com gateway/Pix ND (TOTVS Pay existe no portfólio, mas não há fonte ligando-o ao PMS hoteleiro) | **INH** Pix, cartão, boleto e caução no folio; Asaas, Mercado Pago, Pagar.me e Stone (registro); webhook lança no folio; captura, estorno e reembolso (109) | Mobius mais completo no papel. Hoje roda em modo simulado (`STAY_SIMULATED_PAYMENTS`). |
| **Fiscal BR** | ✓ Fiscal Flex: NF-e, SAT, DANFE 55 e entregas do SPED; IRRF Fiscal (DIRF/DARF) [1]; área de reforma tributária e NFS-e Nacional [13] | **INH** NFS-e e NFC-e via Focus NFe/PlugNotas, cálculo de impostos no folio, cancelamento, webhook (110, 121); FNRH v2 com sincronização (`/api/fiscal/fnrh/*`) | NFS-e Nacional específica do PMS hoteleiro TOTVS: ND. Integração FNRH Digital (API MTur) TOTVS: ND (há "Ficha de Hóspede Digital Assinada" no TDN [9]). Mobius não tem SPED nem livros fiscais. |
| **A&B / POS** | ✓ POS, impressoras, cartão de consumo pré e pós-pago, KDS, comanda eletrônica em app, menu digital por QR com pedido e lançamento na conta [1] | ✓ POS por outlet, pedidos, estações de cozinha, CMV, relatórios, lançamento no folio (087–090); room service pelo portal (108); NFC-e **INH** | TOTVS à frente em hardware (impressora, cartão de consumo) e KDS dedicado. |
| **Eventos** | ✓ "CMNet Eventos" na linha legada [5]; no PMS SaaS: ND | ✓ MICE: salões, propostas, contrato, bloqueio, calendário (`/manager/events`) | Mobius não tem BEO. |
| **Governança / manutenção** | ✓ governança web e app "Minha Governança" e "Meu Controle de Staff"; Manutenção no back-office [1] | ✓ governança com divergência recepção x governança, lavanderia, achados e perdidos, manutenção corretiva e preventiva, equipamentos (118), checklists, SOPs executáveis | Empate. SOPs executáveis são um diferencial Mobius. |
| **CRM / fidelidade / LGPD** | parcial: automação de marketing via RD Station, com integração PMS → marketing [1]; Guest Access Point para pedidos de hóspede [1]; fidelidade e LGPD do hóspede ND | **INH** CRM com RFV e segmentos, fidelidade com pontos e níveis, consentimentos, portal de privacidade, exportação e anonimização, retenção automática (112, 120) | Vantagem Mobius em fidelidade e LGPD nativas; TOTVS tem a força do RD Station em marketing. |
| **Check-in online / quiosque / chave digital** | parcial: Fast Check-in (pré check-in pelo celular) [1]; Check-In Expresso no PMS SaaS com envio por e-mail ou WhatsApp [9]; quiosque e chave digital ND | **INH** check-in online único: FNRH v2, foto de documento, assinatura, pagamento (117); quiosque com pareamento (113); códigos TTLock | Vantagem Mobius em amplitude (quiosque e fechadura). |
| **Revenue / RMS** | ✓ Otimizador de Receita: flutuação automática de tarifa por faixa de ocupação, previsão de rentabilidade [1][3]; RMS Hotelaria by Bebook: IA para prever vendas e orçamento, aplicação automática ou com aprovação [1] | **INH** Central de receita: RMS explicado, comp set, paridade, autopilot, cron diário (119); yield e forecast | Empate de escopo. Bebook usa 24 meses de histórico [1]; Mobius ainda não tem histórico real nem rate shopping homologado. |
| **BI / relatórios** | parcial: dashboards de precificação e estatísticas por canal [1]; TOTVS Analytics no portfólio geral [1], uso hoteleiro ND | ✓ relatórios, analytics, DRE, forecast 180 dias, orçamento x realizado, rede multi-hotel com agregação SQL, auditoria exportável | Vantagem Mobius em visão gerencial dentro do PMS. |
| **IA** | parcial: selo "Aqui tem IA" na página [1]; IA citada apenas no RMS by Bebook [1] | **INH** copiloto "Pergunte ao Mobius" com contexto de reservas e finanças, brief diário, narrativa do digest, rascunho de resposta a avaliações, sugestão na inbox, servidor MCP (119) | Vantagem Mobius em amplitude. Depende de `ANTHROPIC_API_KEY` e ainda não passou por uso real. |
| **API / integrações** | parcial: HIGS e PMS Gateway conectam agências, OTAs e parceiros [1]; interface Nonius certificada [10]; API pública documentada ND | **INH** API pública v1 (OpenAPI, chaves, escopos, rate limit, idempotência) e webhooks com retry (111); hub de integrações por hotel (106) | Mobius é mais aberto; TOTVS tem mais interfaces certificadas. |
| **ERP / contábil** | ✓ back-office completo: contabilidade, CP/CR, compras, almoxarifado, ativo fixo, contratos, orçamento, alçadas, mútuo, condomínio [1]; integração com Protheus (SIGAFIN, SIGACTB, SIGAFIS, SIGAFAT, TSS) na linha CMNet [5] | parcial: DRE gerencial, despesas com OCR, aprovações, CAPEX, estoque, compras, fornecedores; Omie só com credencial e teste de conexão (sem sincronização) | **Maior lacuna do Mobius.** Para boutique, a contabilidade costuma ficar com o escritório contábil, o que reduz o peso da lacuna. |
| **Mobile / UX** | ✓ seis apps para equipe (recepção, governança, staff, pensão, comanda, inventário) [1]; menu digital [1] | ✓ web responsiva, PWA instalável, dock mobile, portal do hóspede; design system próprio | TOTVS tem apps nativos por função; Mobius tem uma interface única, mais moderna, sem app nativo. Qualidade de UX TOTVS: ND (sem reviews públicas [11]). |
| **Implantação / suporte** | PMS e Backoffice SaaS em nuvem, "custo zero com infraestrutura" [1]; linha legada CMNet/VHF [5][6], modelo de implantação ND; suporte 4003-0015 e central de vendas 0800 [1] | nuvem (Vercel + Supabase sa-east-1); plano de wrapper Electron; sem equipe de implantação nem suporte estruturado; sem importador de outro PMS (só CSV de OTA) | TOTVS muito à frente em implantação e suporte. |
| **Preço** | ND (venda modular sob consulta [1]) | não definido | Hotel Tech Report não traz preço nem avaliações da TOTVS [11]. |
| **Segurança / acesso** | ND | ✓ RLS por hotel e papel, MFA TOTP por papel, trilha `event_log`, console SQL auditado (115, 117) | Sem certificação (SOC 2/PCI) em nenhum dos dois, até onde é público. |

---

## 3. Lacunas do Mobius em relação à TOTVS

Esforço: P (até 1 semana), M (2–4 semanas), G (mais de 1 mês).

### P0: sem isto não há venda séria

| # | Lacuna | Por que importa contra a TOTVS | Esforço |
|---|---|---|---|
| 1 | **Homologar canal real** (Channex ou MyAllocator) com um hotel piloto, incluindo ARI agendado e reconciliação | A TOTVS tem conectividade certificada desde 2016–2018 [7][8]. Para 5–30 quartos, a OTA é o canal principal. | M |
| 2 | **Homologar NFS-e Nacional (com IBS/CBS) e NFC-e** num município piloto, via Focus NFe ou PlugNotas | A TOTVS tem fiscal maduro e equipe dedicada à reforma tributária [1][13]. Erro fiscal tira o Mobius da mesa. | M |
| 3 | **Homologar FNRH Digital** na API do MTur (obrigatória desde 20/04/2026 [14]) | Compliance é critério eliminatório; a TOTVS tem ficha digital assinada [9]. | P–M |
| 4 | **Homologar um PSP** (Pix, cartão e caução) com conciliação no folio | Sem cobrança real, o motor direto e o check-in online não fecham. | M |
| 5 | **Implantação e suporte mínimos**: importador de hóspedes, tarifas e reservas futuras de outro PMS (CSV/planilha), runbook de onboarding e canal de suporte com SLA | Quem sai da TOTVS ou de planilha precisa migrar em dias; o suporte é o primeiro risco percebido de uma startup. | M |

### P1: perdem a venda na demo ou no primeiro mês

| # | Lacuna | Esforço |
|---|---|---|
| 6 | Mapa de reservas (tape chart) com arrastar e soltar, troca de quarto e extensão de estadia | M |
| 7 | Exportação contábil para o escritório (plano de contas, lançamentos, XML das notas) e sincronização real com Omie | M |
| 8 | Homologar TTLock (código por reserva) e feeds do Google Hotel Center | P cada |
| 9 | POS com impressora de cozinha e de conta (térmica) e KDS dedicado | M |
| 10 | Cartão de consumo / pulseira para hotéis com pensão ou all inclusive | M (só se o ICP incluir pousadas de lazer) |
| 11 | Integração com marketing externo (RD Station ou equivalente), já que a TOTVS a oferece [1] | P |

### P2: paridade de longo prazo ou fora do ICP boutique

| # | Lacuna | Esforço |
|---|---|---|
| 12 | Back-office contábil completo (SPED, livros fiscais, ativo fixo, contratos, IRRF) | G (recomendação: não construir; integrar) |
| 13 | Integração com ERP de grande porte (Protheus, RM) | G (só se surgir rede-alvo) |
| 14 | Apps nativos por função (governança, comanda) e modo offline | G (Electron e PWA cobrem parte) |
| 15 | Módulos de condomínio e distribuição de aluguel (hotéis de investidores) [1] | M (fora do ICP) |
| 16 | BEO e eventos de grande porte | M |

---

## 4. Vantagens do Mobius para usar em vendas

Usar só depois de homologado o item correspondente da seção 3. Até lá, apresentar como "em piloto".

1. **Venda direta nativa no Brasil.** O motor de reservas da TOTVS é "disponível apenas para hotéis fora do Brasil" [1]; no país, o hotel precisa de um parceiro (Letsbook). O Mobius tem motor, widget, promo, pacotes e feeds Google no mesmo banco do PMS, sem integração entre fornecedores.
2. **Hóspede digital de ponta a ponta.** Check-in online com FNRH, documento, assinatura e pagamento; quiosque; código de fechadura; portal da estadia com upsell e room service; inbox com WhatsApp. Na TOTVS, o que é público é o Fast Check-in e o Check-In Expresso [1][9].
3. **IA aplicada à operação e ao dono.** Copiloto em português com acesso a reservas, finanças e SOPs, brief diário, resposta a avaliações e servidor MCP. Na página da TOTVS, a IA aparece só no RMS de parceiro e num selo [1].
4. **Visão do proprietário.** Aprovações, CAPEX, desvios diários e digest mensal narrado. Para o dono de pousada que não está no balcão, é o argumento mais forte.
5. **Um produto, uma tela, um contrato.** A TOTVS vende por módulos e parceiros (CM Reservas, Bebook, Letsbook, RD Station) [1]. O Mobius entrega PMS, canal, motor, RMS, CRM, fiscal e IA num só produto.
6. **Aberto por padrão.** API pública v1 com OpenAPI e webhooks, sem depender de gateway proprietário.
7. **Interface moderna e rápida de aprender**, pensada para equipe enxuta (5–30 quartos), com modo leve para máquinas modestas.
8. **LGPD do hóspede nativa**: consentimentos, pedidos de titular, exportação, anonimização e retenção automática.

---

## 5. Riscos competitivos

| Risco | Detalhe | Mitigação |
|---|---|---|
| **Base instalada e referência** | Mais de 3 mil clientes [1]; 92% do FOHB [4]; marca dominante desde a compra da Bematech/CMNet [6]. Hoteleiro avesso a risco escolhe o "padrão de mercado". | Piloto com 2–3 boutiques e casos publicados; foco em hotéis sem sistema ou em PMS de entrada, não em clientes TOTVS de rede. |
| **Ecossistema ERP e back-office** | Contabilidade, fiscal e integração com Protheus [1][5]. Para hotel com contabilidade interna, o Mobius não substitui. | Declarar o ICP: contabilidade terceirizada; exportação contábil e Omie. |
| **Suporte e implantação nacionais** | Telefone de suporte e central de vendas nacionais [1]; consultoria e treinamentos. | SLA claro, implantação assistida, base de conhecimento, suporte por WhatsApp. |
| **Conectividade certificada** | SiteMinder, Omnibees e Nonius já integrados [7][8][10]. | Começar por Channex (cobre muitas OTAs) e buscar certificação formal. |
| **Reação da TOTVS no segmento pequeno** | A TOTVS lançou em 2024 um Backoffice SaaS "para hotéis menores" e unificou equipes [3]. Pode baixar preço ou empacotar para pousadas. | Diferenciar por experiência do hóspede, venda direta e IA, não por preço. |
| **Maturidade e risco fiscal** | Nada homologado. Um erro de NFS-e ou FNRH custa multa ao cliente e reputação ao Mobius. | Homologar antes de vender; feature flags; trilha de auditoria fiscal. |
| **Concorrentes intermediários** | Hospedin, Silbeck, Desbravador e HSystem disputam o mesmo boutique com preço baixo (ver `paridade-concorrentes-2026-11.md`). | Este comparativo cobre só a TOTVS; repetir o exercício para esses players. |

**Sinal de fraqueza da TOTVS a explorar (com cautela):** não há avaliação pública verificada da TOTVS Hotelaria no Hotel Tech Report [11], e as reclamações encontradas no Reclame Aqui se referem a cancelamento de contrato e ao Cloud Protheus, não ao produto hoteleiro [12]. Não há evidência pública suficiente para afirmar que o suporte hoteleiro da TOTVS é ruim. Não usar isso como argumento.

---

## 6. Recomendação de posicionamento

- **ICP:** hotel ou pousada boutique independente, de 5 a 30 quartos, com dono presente na gestão, contabilidade terceirizada e mais de 40% da receita vinda de OTA, com vontade de crescer a venda direta.
- **Mensagem:** "Seu hotel inteiro numa tela: reserva direta sem comissão, hóspede que faz check-in sozinho e um copiloto que mostra ao dono o que importa."
- **Não brigar** por redes, resorts, hotéis com ERP Protheus/RM ou contabilidade interna. Nesses casos, a TOTVS é a escolha racional.
- **Contra a TOTVS em boutique:** vender simplicidade (um produto contra vários módulos e parceiros), venda direta nativa e tempo de implantação, depois de homologar os P0.

---

## 7. Fontes (acesso em 01/12/2026)

1. TOTVS Hotelaria, página oficial do produto (módulos, números, apps, parceiros e depoimentos): https://www.totvs.com/hotelaria/
2. TOTVS Blog, "Sistema para hotel" (PMS SaaS, Backoffice SaaS, RMS by Bebook): https://www.totvs.com/blog/sistema-para-hotel/
3. Panrotas, 19/06/2024, "TOTVS lança novas soluções para o setor hoteleiro no Universo TOTVS": https://www.panrotas.com.br/mercado/tecnologia/2024/06/totvs-lanca-novas-solucoes-para-o-setor-hoteleiro-no-universo-totvs_206471.html
4. Panrotas, 30/06/2023, "TOTVS renova como mantenedor do FOHB; 92% dos membros têm solução da empresa": https://www.panrotas.com.br/hotelaria/parcerias/2023/06/totvs-renova-como-mantenedor-fohb-92-dos-membros-tem-solucao-da-empresa_197827.html
5. TDN TOTVS, espaço CMNET, "2. Sistemas Envolvidos" (FrontOffice VHF, PDV Hospitality, CMNet Reservas/Eventos, Faturas e módulos Protheus): https://tdn.totvs.com/display/CMNET/2.+Sistemas+Envolvidos
6. Panrotas, 19/09/2016, "TOTVS cria solução para segmento de hospitalidade": https://www.panrotas.com.br/noticia-turismo/mercado/2016/09/totvs-cria-solucao-para-segmento-de-hospitalidade-saiba_139842.html
7. Hospitality Net, 25/09/2018, "Latin American giant TOTVS signs on as SiteMinder's 250th PMS connectivity partner": https://www.hospitalitynet.org/news/4090081.html
8. Panrotas, 19/08/2016, "Omnibees e CMNet facilitam processos para hotéis": https://www.panrotas.com.br/noticia-turismo/hotelaria/2016/08/omnibees-e-cmnet-facilitam-processos-para-hoteis_128837.html
9. TDN TOTVS, guias de usuário "Ficha de Hóspede Digital Assinada" e "Check-In Expresso" (PMS SaaS), lidos a partir do resumo do buscador: https://tdn.totvs.com.br/download/attachments/669611059/Guia%20de%20Usu%C3%A1rio%20-%20Ficha%20de%20H%C3%B3spede%20Digital%20Assinada.pdf?api=v2 e https://tdn.totvs.com.br/download/attachments/669611059/Guia%20de%20Usu%C3%A1rio%20-%20Check-In%20Expresso.pdf?api=v2
10. Hospitality Technology, "Nonius certifies interface with new TOTVS PMS" (página bloqueada, 403; usado só o título e o trecho do buscador): https://hospitalitytech.com/nonius-certifies-interface-new-totvs-pms
11. Hotel Tech Report, TOTVS Alternatives (0 avaliações verificadas da TOTVS, sem preço): https://hoteltechreport.com/products/totvs/alternatives
12. Reclame Aqui, reclamações sobre a TOTVS (não específicas de hotelaria): https://www.reclameaqui.com.br/totvs/reclamacao-sobre-o-atendimento-e-processo-de-cancelamento-do-contrato-totvs_B3O-R5YyBEikjGsy/ e https://www.reclameaqui.com.br/totvs/experiencia-extremamente-negativa-com-totvs-cloud-protheus-e-migracao-para-cloud-prime_1RdhARLDuDL5CuIo/
13. TOTVS, Carta da Reforma Tributária e blog fiscal (NFS-e Nacional): https://www.totvs.com/carta-da-reforma-tributaria/ e https://www.totvs.com/blog/fiscal-clientes/nfs-e-nacional-nota-tecnica-no-007-2026-esclarece-pis-cofins-retencoes-e-atualiza-codigos-de-operacao/
14. Gov.br, caso de uso FNRH Digital (MTur), obrigatoriedade nacional desde 20/04/2026: https://www.gov.br/governodigital/pt-br/infraestrutura-nacional-de-dados/interoperabilidade/conecta-gov.br/casos-de-uso/fnrh_digital_mtur-consideracoes-documento-olimpio.pdf

**Fontes internas:** `HANDOFF.md` (seção "O que entrou na v3"), `docs/plans/paridade-concorrentes-2026-11.md`, `CLAUDE.md`, `supabase/migrations/106`–`121`, rotas em `src/app/`, `src/lib/integrations/registry.ts` e `health.server.ts`.

**Limitações desta pesquisa:** o site da TOTVS não informa preço, data de lançamento do PMS SaaS, caminho de migração do CMNet legado, integração com fechaduras, quiosque nem API pública. Não há avaliações independentes estruturadas (Capterra/G2) da TOTVS Hotelaria. Os números de mercado [1][4] são declarados pela própria TOTVS.
