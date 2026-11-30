# -*- coding: utf-8 -*-
"""
generate-full-pdf.py — gera PDF da Contextualização Completa do Mobius Hotel.

Conteúdo segue Desktop/DOMUS-HOTEL-CONTEXTUALIZACAO.md (4.455 palavras,
7 partes). Brand DOMUS aplicado: paleta bone/ink/sage/clay, Helvetica
no lugar de Fraunces/Inter (ReportLab não embute as variable fonts;
substituímos com fallback profissional).

Saída: docs/DOMUS-HOTEL-CONTEXTUALIZACAO.pdf
"""
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import cm
from reportlab.lib.colors import HexColor
from reportlab.lib.enums import TA_LEFT, TA_CENTER, TA_JUSTIFY
from reportlab.platypus import (
    SimpleDocTemplate, Paragraph, Spacer, PageBreak, Table, TableStyle,
    HRFlowable, KeepTogether,
)
from reportlab.pdfgen import canvas

# ───── Paleta DOMUS ─────
BONE_50  = HexColor('#FBF9F5')
BONE_100 = HexColor('#F5F1E8')
BONE_200 = HexColor('#E8E1D0')
BONE_300 = HexColor('#D5CCB5')
INK_300  = HexColor('#8E8E7D')
INK_400  = HexColor('#6E6E5E')
INK_500  = HexColor('#4A4A3F')
INK_600  = HexColor('#2E2E27')
INK_700  = HexColor('#1C1C17')
SAGE_300 = HexColor('#8A9379')
SAGE_500 = HexColor('#3E5435')
SAGE_700 = HexColor('#2D3D26')
CLAY_400 = HexColor('#CC8B62')

# ───── Estilos ─────
styles = getSampleStyleSheet()

st_title = ParagraphStyle('Title', parent=styles['Title'],
    fontName='Helvetica', fontSize=36, leading=40, textColor=INK_700,
    spaceAfter=6, alignment=TA_LEFT)
st_subtitle = ParagraphStyle('Subtitle', parent=styles['Normal'],
    fontName='Helvetica-Oblique', fontSize=13, leading=18, textColor=INK_500,
    spaceAfter=24, alignment=TA_LEFT)
st_part_kicker = ParagraphStyle('PartKicker', parent=styles['Normal'],
    fontName='Helvetica-Bold', fontSize=9, leading=13, textColor=SAGE_700,
    spaceAfter=4, alignment=TA_LEFT)
st_part = ParagraphStyle('Part', parent=styles['Heading1'],
    fontName='Helvetica-Bold', fontSize=26, leading=30, textColor=INK_700,
    spaceBefore=4, spaceAfter=10, alignment=TA_LEFT)
st_h1 = ParagraphStyle('H1', parent=styles['Heading1'],
    fontName='Helvetica-Bold', fontSize=18, leading=22, textColor=INK_700,
    spaceBefore=22, spaceAfter=8, alignment=TA_LEFT)
st_h2 = ParagraphStyle('H2', parent=styles['Heading2'],
    fontName='Helvetica-Bold', fontSize=13, leading=17, textColor=INK_700,
    spaceBefore=12, spaceAfter=6, alignment=TA_LEFT)
st_h3 = ParagraphStyle('H3', parent=styles['Heading3'],
    fontName='Helvetica-Bold', fontSize=10.5, leading=14, textColor=SAGE_700,
    spaceBefore=10, spaceAfter=3, alignment=TA_LEFT)
st_h4 = ParagraphStyle('H4', parent=styles['Heading3'],
    fontName='Helvetica-Bold', fontSize=9.5, leading=13, textColor=INK_600,
    spaceBefore=6, spaceAfter=2, alignment=TA_LEFT)
st_body = ParagraphStyle('Body', parent=styles['Normal'],
    fontName='Helvetica', fontSize=9.5, leading=13, textColor=INK_600,
    spaceAfter=5, alignment=TA_JUSTIFY)
st_body_left = ParagraphStyle('BodyLeft', parent=st_body, alignment=TA_LEFT)
st_kicker = ParagraphStyle('Kicker', parent=styles['Normal'],
    fontName='Helvetica-Bold', fontSize=8, leading=12, textColor=INK_400,
    spaceAfter=3, alignment=TA_LEFT)
st_mono = ParagraphStyle('Mono', parent=styles['Code'],
    fontName='Courier', fontSize=8, leading=11, textColor=INK_600,
    leftIndent=10, spaceAfter=8, backColor=BONE_100,
    borderColor=BONE_200, borderWidth=0.5, borderPadding=8)
st_callout = ParagraphStyle('Callout', parent=st_body,
    leftIndent=12, backColor=BONE_100, borderPadding=10,
    borderColor=SAGE_300, borderWidth=0,
    spaceBefore=6, spaceAfter=10)
st_footer = ParagraphStyle('Footer', parent=styles['Normal'],
    fontName='Helvetica', fontSize=7, leading=9, textColor=INK_400,
    alignment=TA_CENTER)
st_tag = ParagraphStyle('Tag', parent=styles['Normal'],
    fontName='Helvetica-Bold', fontSize=8, leading=11, textColor=SAGE_700,
    spaceAfter=2, leftIndent=0)

# ───── Helpers ─────
def hr(color=BONE_200, thickness=0.5, sb=4, sa=12):
    return HRFlowable(width="100%", thickness=thickness, color=color,
                      spaceBefore=sb, spaceAfter=sa)

def make_table(rows, col_widths=None, header_row=True, font_size=8.5):
    tbl = Table(rows, colWidths=col_widths, repeatRows=1 if header_row else 0)
    style = [
        ('FONT', (0, 0), (-1, -1), 'Helvetica', font_size),
        ('TEXTCOLOR', (0, 0), (-1, -1), INK_600),
        ('VALIGN', (0, 0), (-1, -1), 'TOP'),
        ('LEFTPADDING', (0, 0), (-1, -1), 6),
        ('RIGHTPADDING', (0, 0), (-1, -1), 6),
        ('TOPPADDING', (0, 0), (-1, -1), 5),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
        ('LINEBELOW', (0, 0), (-1, -1), 0.25, BONE_200),
    ]
    if header_row:
        style += [
            ('FONT', (0, 0), (-1, 0), 'Helvetica-Bold', font_size - 0.5),
            ('TEXTCOLOR', (0, 0), (-1, 0), INK_400),
            ('BACKGROUND', (0, 0), (-1, 0), BONE_100),
            ('LINEBELOW', (0, 0), (-1, 0), 0.75, BONE_300),
        ]
    tbl.setStyle(TableStyle(style))
    return tbl

def feature_block(name, purpose, how, who, output):
    """Renderiza um bloco de função no padrão propósito/como/quem/output."""
    items = [
        Paragraph(f'<b>{name}</b>', st_h4),
        Paragraph(f'<i>Propósito:</i> {purpose}', st_body),
        Paragraph(f'<i>Como funciona:</i> {how}', st_body),
        Paragraph(f'<i>Quem usa:</i> {who} · <i>Output:</i> {output}', st_body),
        Spacer(1, 4),
    ]
    return KeepTogether(items)

# ───── Canvas com footer DOMUS ─────
class DomusCanvas(canvas.Canvas):
    def __init__(self, *args, **kwargs):
        canvas.Canvas.__init__(self, *args, **kwargs)
        self.pages = []
    def showPage(self):
        self.pages.append(dict(self.__dict__))
        self._startPage()
    def save(self):
        total = len(self.pages)
        for i, page in enumerate(self.pages):
            self.__dict__.update(page)
            self.draw_decoration(i + 1, total)
            canvas.Canvas.showPage(self)
        canvas.Canvas.save(self)
    def draw_decoration(self, page_num, total):
        if page_num == 1:
            return  # capa sem decoração
        self.saveState()
        self.setStrokeColor(BONE_200)
        self.setLineWidth(0.5)
        self.line(2*cm, 1.5*cm, A4[0] - 2*cm, 1.5*cm)
        self.setFont('Helvetica', 7)
        self.setFillColor(INK_400)
        self.drawString(2*cm, 1.1*cm, 'Mobius Hotel · Contextualização Completa')
        self.drawRightString(A4[0] - 2*cm, 1.1*cm, f'{page_num} / {total}')
        self.drawCentredString(A4[0] / 2, 1.1*cm, '15/05/2026 · Menova · confidencial')
        self.restoreState()

# ───── Conteúdo ─────
story = []

# ════════════════════════════════════════════════════════════════
# CAPA
# ════════════════════════════════════════════════════════════════
story.append(Spacer(1, 4*cm))
story.append(Paragraph('Mobius Hotel', st_title))
story.append(Paragraph('contextualização completa do sistema', st_subtitle))
story.append(Spacer(1, 0.4*cm))
story.append(hr(thickness=1.5, color=SAGE_500, sb=0, sa=22))

cover_rows = [
    ['Versão', '1.1 · 02/06/2026'],
    ['Autor', 'Lucas Lacerda · founder Menova Tecnologia Ltda.'],
    ['Volumetria', '104 migrations · ~70k LOC TS · ~120 páginas'],
    ['Estado', 'Diag 23/23 · smoke 14 camadas 75/76 · stress p99 110ms'],
    ['LGPD', 'Compliance completo · 4 docs · /privacy · /terms · export · delete'],
    ['Audiência', 'Sócio · investidor · agência de marketing · cliente potencial'],
]
story.append(make_table(cover_rows, col_widths=[4*cm, 12*cm], header_row=False, font_size=10))
story.append(Spacer(1, 1.2*cm))
story.append(Paragraph(
    '<i>Documento de referência única sobre o sistema — o que é, para onde vai, '
    'o que faz e por que existe. Estruturado em sete partes pra leitura por dentro '
    '(time, sócio) e por fora (cliente, parceiro, investidor).</i>',
    st_callout,
))

story.append(PageBreak())

# ════════════════════════════════════════════════════════════════
# SUMÁRIO
# ════════════════════════════════════════════════════════════════
story.append(Paragraph('SUMÁRIO', st_part_kicker))
story.append(Paragraph('Conteúdo', st_part))
story.append(hr(thickness=1.2, color=SAGE_500))

toc_rows = [
    ['Parte', 'Tema', 'Páginas'],
    ['I', 'O sistema', '3'],
    ['II', 'Metas e objetivos', '5'],
    ['III', 'Diferenciais competitivos', '7'],
    ['IV', 'Funções do sistema (14 grupos)', '9'],
    ['V', 'Stack técnico', '22'],
    ['VI', 'Roadmap futuro', '23'],
    ['VII', 'Resumo executivo', '25'],
]
story.append(make_table(toc_rows, col_widths=[2*cm, 11*cm, 3*cm], font_size=10))

story.append(PageBreak())

# ════════════════════════════════════════════════════════════════
# PARTE I · O sistema
# ════════════════════════════════════════════════════════════════
story.append(Paragraph('PARTE I', st_part_kicker))
story.append(Paragraph('O sistema', st_part))
story.append(hr(thickness=1.2, color=SAGE_500))

story.append(Paragraph('1.1 Definição em uma linha', st_h1))
story.append(Paragraph(
    '<b>Mobius Hotel é um Hospitality OS completo para boutique hotels de 5 a 30 '
    'quartos</b> — software único que substitui PMS (gestão de reservas), CRM '
    '(relacionamento com hóspedes), ERP financeiro, sistema de manutenção, '
    'controle de housekeeping, F&B, spa, eventos e operação mobile do staff. '
    'Tudo numa interface editorial calma, no padrão de silent luxury que o '
    'mercado UHNW já espera de Apple, Linear e Stripe.',
    st_body,
))

story.append(Paragraph('1.2 O problema que resolvemos', st_h1))
story.append(Paragraph(
    'Boutique hotels brasileiros estão presos a três opções igualmente ruins:',
    st_body,
))
problem_rows = [
    ['Opção', 'Problema'],
    ['PMS dinossauro (Totvs CMNet, Asgaard, HITS)',
     'Feio, lento, licenciamento opaco, suporte por telefone, design dos anos 2000.'],
    ['PMS internacional (Mews, Cloudbeds, Opera)',
     'Bom mas precificado em USD/EUR, features pensadas em hotéis de bandeira (200+ quartos), não boutique.'],
    ['Excel + WhatsApp + planilhas soltas',
     'Onde ~70% dos boutique hotels brasileiros estão hoje. Zero rastreabilidade, zero compliance.'],
]
story.append(make_table(problem_rows, col_widths=[5*cm, 11*cm]))
story.append(Spacer(1, 0.3*cm))
story.append(Paragraph(
    'Nenhuma das três entrega o que um hotel boutique premium precisa: operação '
    'inteira (PMS + F&B + Spa + Eventos + Mobius/transfer) num único sistema, '
    'com <b>design que combina com a propriedade física</b>.',
    st_body,
))

story.append(Paragraph('1.3 Visão', st_h1))
story.append(Paragraph(
    'Ser <b>a infraestrutura invisível das casas que importam</b> — o software '
    'que toda propriedade premium do Brasil usa para operar, sem que o hóspede '
    'jamais perceba sua existência.',
    st_callout,
))

story.append(Paragraph('1.4 Missão', st_h1))
story.append(Paragraph(
    'Construir o melhor software de gestão hoteleira do mundo lusófono, '
    'priorizando boutique antes de bandeira, design antes de feature count, '
    'persistência antes de mock, calma antes de alarme.',
    st_body,
))

story.append(Paragraph('1.5 Filosofia operacional · 10 regras firmes', st_h1))
filosofia_rows = [
    ['#', 'Regra'],
    ['1', 'Single-tenant per session — cada gerente vê apenas seu hotel'],
    ['2', 'Toda ação UI persiste no banco — toast.success() sem mutation é proibido'],
    ['3', 'Sempre seedar dados realistas — toda tabela vem com mock BR'],
    ['4', 'Nunca pela metade — feature 100% em todas as superfícies'],
    ['5', 'Sprint diagnostic gate — 23 checks verdes antes de fechar'],
    ['6', 'Latência zero — sem setTimeout decorativo'],
    ['7', 'Desktop-ready — preparado pra virar .exe Electron na Fase B'],
    ['8', 'Testes default = suite completa — não só análise estática'],
    ['9', 'Voz calma, precisa, pessoal, disciplinada — sem ! sem emoji'],
    ['10', 'Pattern de carregamento obrigatório — defesa contra spinner eterno'],
]
story.append(make_table(filosofia_rows, col_widths=[1*cm, 15*cm], font_size=9))

story.append(PageBreak())

# ════════════════════════════════════════════════════════════════
# PARTE II · Metas e objetivos
# ════════════════════════════════════════════════════════════════
story.append(Paragraph('PARTE II', st_part_kicker))
story.append(Paragraph('Metas e objetivos', st_part))
story.append(hr(thickness=1.2, color=SAGE_500))

story.append(Paragraph('2.1 Metas comerciais', st_h1))
metas_com = [
    ['Horizonte', 'Meta'],
    ['3 meses', '1 hotel pagante (proof) · ARR R$ 18–30k'],
    ['12 meses', '10 hotéis pagantes · ARR R$ 240–600k'],
    ['24 meses', '50 hotéis · ARR R$ 1,5–3M · primeiro hire externo'],
    ['36 meses', '200 hotéis · ARR R$ 6–12M · expansão lusofonia (PT, AO, MZ)'],
    ['60 meses', 'Categoria-líder em boutique BR · ARR > R$ 30M · M&A ou aquisição'],
]
story.append(make_table(metas_com, col_widths=[3*cm, 13*cm]))

story.append(Paragraph('2.2 Metas de produto', st_h1))
metas_prod = [
    ['Meta', 'Quando'],
    ['100% de páginas com dados reais (zero mock)', 'Atingido 15/05'],
    ['LGPD compliance completo (4 docs + APIs + UI)', 'Atingido 15/05'],
    ['Diagnóstico final 23/23 verde', 'Atingido 15/05'],
    ['Stress test 100 VUs · p99 < 4s', '110ms (real)'],
    ['UI do MFA challenge (TOTP) no /login', 'Sprint próxima'],
    ['Tradução 100% PT/EN/ES de toda copy', '2 sprints'],
    ['Multi-property dashboard pra group manager', '3 meses'],
    ['Electron desktop wrapper (Fase B)', 'Após 1º hotel pagante'],
    ['Offline-first SQLite local (Fase C)', 'Pós-Electron'],
]
story.append(make_table(metas_prod, col_widths=[10*cm, 6*cm]))

story.append(Paragraph('2.3 Metas operacionais', st_h1))
metas_op = [
    ['Meta', 'KPI alvo'],
    ['Uptime mensal', '99.5% SLA contratual'],
    ['LCP em produção', '< 1.5s (atual: ~1.2s)'],
    ['p99 latência mutations', '< 4s (atual: 110ms)'],
    ['Erros 5xx', '< 0.1% das requisições'],
    ['Onboarding de hotel novo', '< 4 horas (com migração)'],
    ['Resposta DPO/LGPD', '< 15 dias úteis (Art. 18)'],
]
story.append(make_table(metas_op, col_widths=[7*cm, 9*cm]))

story.append(Paragraph('2.4 Objetivos estratégicos', st_h1))
obj = [
    'Provar boutique pré-bandeira — entregar 10 boutique antes de tentar bandeira.',
    'Cliente paga em BRL — vantagem competitiva contra Mews/Cloudbeds.',
    'Desktop-first com web bonita — Fase B vira sistema padrão, não calculadora paralela.',
    'Marca antes de feature — Mobius Hotel = "hotel boutique premium que se respeita".',
    'Stack único pra outros mercados — Mobius Hotel Casa reusa 80% da arquitetura.',
]
for i, o in enumerate(obj, 1):
    story.append(Paragraph(f'<b>{i}.</b> {o}', st_body))

story.append(PageBreak())

# ════════════════════════════════════════════════════════════════
# PARTE III · Diferenciais
# ════════════════════════════════════════════════════════════════
story.append(Paragraph('PARTE III', st_part_kicker))
story.append(Paragraph('Diferenciais competitivos', st_part))
story.append(hr(thickness=1.2, color=SAGE_500))

story.append(Paragraph('3.1 Versus Mews / Cloudbeds / Totvs', st_h1))
versus = [
    ['Eixo', 'Mews/Cloudbeds', 'Totvs CMNet', 'Mobius Hotel'],
    ['Preço (50 quartos)', 'USD 800-1500/mês', 'R$ 8-15k/mês', 'R$ 1.5-5k/mês'],
    ['Idioma operação', 'Inglês traduzido', 'PT-BR antigo', 'PT/EN/ES nativo'],
    ['Suporte', 'Email EUA/EU', 'Call center BR', 'Sócio direto via chat'],
    ['Design', 'OK funcional', 'Anos 2000', 'UHNW Apple-grade'],
    ['F&B integrado', 'Add-on caro', 'Módulo separado', 'Nativo'],
    ['Spa integrado', 'Não', 'Não', 'Nativo'],
    ['Eventos & MICE', 'Add-on', 'Módulo separado', 'Nativo'],
    ['Transfer/mobius', 'Não', 'Não', 'Nativo'],
    ['LGPD nativo', 'Não', 'Parcial', 'Completo (Art. 18)'],
    ['Onboarding', '4-8 semanas', '8-12 semanas', '4 horas'],
    ['Customização visual', 'Pouca', 'Tema simples', 'Brand do hotel aplicado'],
]
story.append(make_table(versus, col_widths=[3.5*cm, 3.5*cm, 3.5*cm, 5.5*cm], font_size=8))

story.append(Paragraph('3.2 Diferenciais técnicos', st_h1))
diff_tech = [
    'Stack moderno — Next.js 14 App Router · React 18 · TS · Supabase Postgres com RLS · 5 edge functions Deno · 3 cron jobs.',
    'Defense-in-depth — RLS por property + audit log append-only + event_log + transaction-rollback testing.',
    'MFA AAL2 gate server-side no middleware (não só UI).',
    'Adversarial testing com 4 RPCs corrigidos via tests.',
    'Stress validado — 100 VUs simulados, 32k ops, p99 110ms, zero RLS bypass.',
    'Resilience validado — Playwright + page.route força 5xx; UI nunca tela branca.',
    'Desktop-ready — preparado pra Electron sem refactor.',
    'PWA completo — install banner, service worker, push, splash.',
]
for d in diff_tech:
    story.append(Paragraph(f'· {d}', st_body))

story.append(Paragraph('3.3 Diferenciais de UX/UI', st_h1))
diff_ux = [
    'Brand book v1.0 enforce in code — paleta bone/ink/sage/clay · Fraunces + Inter + IBM Plex Mono · regra 95/5.',
    'Empty states editoriais — "Nada requer você. próxima janela · 14:30".',
    'Mensagens de erro com código — "código · E-402 · 08:12" pra suporte rastrear.',
    'Motion disciplinado — 200-300ms · sem bounce · sem confete.',
    'Tipografia editorial — Fraunces (display) + Inter (UI) + IBM Plex Mono (dados).',
    'Soft-nav sem spinner eterno — usePageBootstrap hook obrigatório.',
    'i18n graceful — tt(key, fallback) permite migração incremental sem quebra.',
]
for d in diff_ux:
    story.append(Paragraph(f'· {d}', st_body))

story.append(Paragraph('3.4 Diferenciais operacionais', st_h1))
diff_op = [
    'Sócios atendem — não há call center; quem responde é o time.',
    'Onboarding em 4 horas — script automatizado de migração + tela de config progressiva.',
    'Demo via vídeo de 90s — sem voz-over, sem teatro.',
    'Pricing transparente — em BRL, mensal/anual, sem add-on escondido.',
    'LGPD nativo — Política, Termos, ROPA, Incident Response prontos.',
    'Open documentation — clientes podem ler CLAUDE.md e docs antes de comprar.',
    'Adversarial-by-default — todo bug crítico achado no Casa foi resolvido antes do Hotel.',
]
for d in diff_op:
    story.append(Paragraph(f'· {d}', st_body))

story.append(Paragraph('3.5 Diferenciais de marca', st_h1))
diff_brand = [
    'Não somos "o app dos hotéis" — somos a operação invisível.',
    'Voz editorial UHNW — Apple/Linear/Stripe-like, não SaaS-like.',
    'Não tem chatbot "Olá, sou a Mia".',
    'Não tem pop-up "Comece grátis".',
    'Não tem confete na aprovação.',
    'Empty state vira afirmação ("Nada requer você") em vez de erro.',
    'Logo: monograma D em sage-500 + wordmark Fraunces italic.',
    'Descritor "Hotels" diferencia da solução residencial Mobius Hotel Casa.',
]
for d in diff_brand:
    story.append(Paragraph(f'· {d}', st_body))

story.append(PageBreak())

# ════════════════════════════════════════════════════════════════
# PARTE IV · Funções do sistema
# ════════════════════════════════════════════════════════════════
story.append(Paragraph('PARTE IV', st_part_kicker))
story.append(Paragraph('Funções do sistema', st_part))
story.append(hr(thickness=1.2, color=SAGE_500))
story.append(Paragraph(
    '<i>~120 páginas organizadas em 14 grupos. Cada função descrita com: '
    'propósito · como funciona · quem usa · output operacional.</i>',
    st_callout,
))

# ─── Grupo A · Front-office ───
story.append(Paragraph('Grupo A · Front-office (operação diária)', st_h1))

story.append(feature_block(
    'A.1 Today view',
    'Dashboard operacional do dia atual.',
    'RPC agrega arrivals (chegadas hoje), in-house (hospedados), departures (saídas) com KPIs em tempo real.',
    'gerente, recepção',
    'quem checka in/out hoje, atrasos, saldos abertos, no-shows.',
))
story.append(feature_block(
    'A.2 Reservations (lista + detalhe)',
    'CRUD completo de reservas.',
    'Lista filtrável por status. Detalhe com pricing, folio, ações (check-in/out, cancelar, mover quarto, no-show). Aplicação de cancellation policy + cobrança automática.',
    'recepção, gerente',
    'estadia controlada, folio aberto, comunicação registrada.',
))
story.append(feature_block(
    'A.3 Pre-check-ins',
    'Captura de dados do hóspede ANTES da chegada.',
    'RPC gera token JWT com 24h de expiração; hóspede preenche em /checkin/[token] (público); manager aprova em /manager/pre-checkins.',
    'hóspede + recepção',
    'check-in presencial em < 2 minutos, sem fricção.',
))
story.append(feature_block(
    'A.4 Waitlist',
    'Gerenciar interessados em datas esgotadas.',
    'Capture form + notificação automática quando vaga abre.',
    'comercial, recepção',
    'receita recuperada de cancelamentos.',
))
story.append(feature_block(
    'A.5 Rooming list',
    'Distribuição de quartos pra grupos antes do check-in.',
    'Drag-and-drop de hóspedes em quartos disponíveis, respeitando preferências e bloqueios.',
    'gerente, eventos',
    'chegada de grupo organizada.',
))
story.append(feature_block(
    'A.6 Groups',
    'Gestão de blocos de reservas (corporativo, eventos, casamentos).',
    'Cria bloco com N quartos, tarifa especial, condições contratuais; gera reservas filhas vinculadas.',
    'comercial, eventos',
    'receita previsível, contrato vinculado.',
))
story.append(feature_block(
    'A.7 Corporate',
    'Clientes recorrentes B2B com cobrança consolidada.',
    'Account → reservas vinculadas → faturas agregadas mensais/trimestrais; controle de inadimplência via billing.',
    'comercial, financeiro',
    'churn B2B reduzido, cobrança organizada.',
))
story.append(feature_block(
    'A.8 Yearly map',
    'Visão 365 dias da ocupação com 3 modos (year / quarter / month).',
    'Heatmap com sparkline em stacked bars (tipos de hóspede), tooltip por dia, today indicator sticky.',
    'owner, comercial',
    'identificação de janelas vazias pra promoção.',
))
story.append(feature_block(
    'A.9 Timeline',
    'Cronograma semanal/diário de operação.',
    'Weekly grid com cards ricos (progress, by_type pills, HourTrack 24h).',
    'gerente',
    'planejamento de equipe e recursos.',
))

# ─── Grupo B · Inventário e tarifa ───
story.append(Paragraph('Grupo B · Inventário e tarifa', st_h1))

story.append(feature_block(
    'B.1 Rooms (quartos)',
    'Cadastro de quartos físicos.',
    'Room number, tipo, status (clean/dirty/inspected/ooo), foto, amenidades. Move guests entre quartos.',
    'gerente, housekeeping',
    'inventário físico controlado.',
))
story.append(feature_block(
    'B.2 Room types',
    'Abstração de tipo (Standard, Deluxe, Suite) usada em tarifa e disponibilidade.',
    'Cada tipo agrupa N quartos físicos.',
    'gerente',
    'rateboard limpo, BAR (best available rate) por tipo.',
))
story.append(feature_block(
    'B.3 Rates (tarifas)',
    'Preço por noite, por tipo de quarto, por canal.',
    'Tabela rate plan + rate restriction (CTA, CTD, min stay, max stay).',
    'revenue manager',
    'preço dinâmico publicado nos canais.',
))
story.append(feature_block(
    'B.4 Yield (tarifa dinâmica)',
    'Sugere ajuste automático baseado em ocupação + pickup + competidores.',
    'RPC yield_suggest analisa próximos 90 dias e gera sugestões. Manager aplica/rejeita.',
    'revenue manager',
    'ADR otimizado, RevPAR maior.',
))
story.append(feature_block(
    'B.5 Channels (OTAs)',
    'Integração com Booking, Expedia, Airbnb, MyAllocator.',
    'API conector com push de availability + rate; import de reservas de canal.',
    'comercial',
    'distribuição automática, sem overbooking.',
))
story.append(feature_block(
    'B.6 Settings · Templates',
    'Templates de mensagens (boas-vindas, lembrete, cancelamento) em PT/EN/ES.',
    'Merge tags + preview.',
    'gerente',
    'comunicação padronizada.',
))
story.append(feature_block(
    'B.7 Settings · Contracts',
    'Modelos de contrato corporativo/eventos com merge tags.',
    'Geração de PDF assinável.',
    'comercial, jurídico',
    'contratação acelerada.',
))
story.append(feature_block(
    'B.8 Settings · Cancellation policies',
    'Regras de cancelamento (free until X days, 1ª diária, no-show 100%).',
    'Policy aplicada automaticamente no folio quando ação dispara.',
    'gerente',
    'receita protegida.',
))
story.append(feature_block(
    'B.9 Settings · Packages',
    'Combos (estadia + jantar + spa).',
    'Pacote agrupa itens com preço fixo, aplicável a reservas.',
    'gerente, marketing',
    'ticket médio aumentado.',
))
story.append(feature_block(
    'B.10 Settings · Promo codes',
    'Códigos promocionais com limite de uso.',
    'Code → desconto % ou R$ aplicado ao folio.',
    'marketing',
    'campanhas mensuráveis.',
))

# ─── Grupo C · Hóspedes (CRM) ───
story.append(Paragraph('Grupo C · Hóspedes (CRM)', st_h1))

story.append(feature_block(
    'C.1 Guests (lista)',
    'Base de hóspedes recorrentes.',
    'Filtros por VIP, dormente (>180 dias sem voltar), aniversariante do mês.',
    'comercial, marketing',
    'segmentação pra campanhas.',
))
story.append(feature_block(
    'C.2 Guest detail',
    'Ficha completa do hóspede.',
    'Dados pessoais, histórico de estadias, total gasto, preferências (Art. 11 LGPD com consentimento), restrições alimentares, alergias.',
    'todos',
    'personalização da próxima estadia.',
))
story.append(feature_block(
    'C.3 Pre-check-in público',
    'Captura LGPD-compliant antes da chegada.',
    'Link assinado em /checkin/[token]; formulário público; consent explícito de dados sensíveis.',
    'hóspede',
    'redução de 80% no tempo de check-in presencial.',
))
story.append(feature_block(
    'C.4 Folio',
    'Conta corrente da estadia.',
    'Charges (diária, restaurante, mini-bar) + payments (cartão, pix, courtesy) vinculados à reserva. Pré-fatura (proforma) + extrato final (PDF download).',
    'recepção, hóspede',
    'check-out limpo, sem disputa.',
))

# ─── Grupo D · Operação ───
story.append(Paragraph('Grupo D · Operação', st_h1))

story.append(feature_block(
    'D.1 Housekeeping',
    'Gestão de limpeza de quartos.',
    'Dashboard com status de cada quarto; atribuição automática por carga; checklist por tipo (stayover, departure, deep clean).',
    'governanta, camareiras',
    'quarto pronto < 30 min do checkout.',
))
story.append(feature_block(
    'D.2 Maintenance',
    'Registro e priorização de problemas.',
    'Ticket com foto, área, prioridade (low/medium/high/urgent), fornecedor; SLA por prioridade; atribuição via supplier.',
    'qualquer staff reporta + gerente resolve',
    'tempo médio de resolução medido.',
))
story.append(feature_block(
    'D.3 Tasks',
    'Workflow de tarefas com status (pending → in_progress → done).',
    'Tarefa atribuída a staff member, com priority e due_date.',
    'gerente, staff',
    'zero "esqueci de fazer".',
))
story.append(feature_block(
    'D.4 Checklists',
    'Templates de procedimentos (abertura de bar, fechamento de spa).',
    'Template → execução com items individuais toggle; completion_percentage em tempo real; histórico auditável.',
    'staff',
    'padronização de qualidade.',
))
story.append(feature_block(
    'D.5 Protocols',
    'Procedimentos de emergência (incêndio, evacuação, hóspede passou mal).',
    'Protocolo step-by-step com confirmação por passo; log de execução.',
    'staff em emergência',
    'segurança jurídica + treino contínuo.',
))
story.append(feature_block(
    'D.6 Inventory',
    'Controle de itens (toalhas, lençóis, amenities).',
    'SKU + quantidade + ponto de reposição; alerta de low stock no dashboard.',
    'governanta, gerente',
    'zero ruptura.',
))
story.append(feature_block(
    'D.7 Shopping',
    'Consolidação semanal/mensal de itens a comprar.',
    'Gera lista a partir do low stock + sugestões da governanta; aprovação pelo gerente.',
    'gerente, compras',
    'compra otimizada, sem itens duplicados.',
))
story.append(feature_block(
    'D.8 Deliveries',
    'Rastreamento de pedidos pendentes.',
    'ordered_at → expected_at → delivered_at; fornecedor + valor.',
    'compras, recepção',
    'previsibilidade de chegada.',
))
story.append(feature_block(
    'D.9 Suppliers',
    'Cadastro de fornecedores + histórico + SLA + rating.',
    'CNPJ, contato, categorias, score interno.',
    'compras, gerente',
    'negociação informada por dados.',
))
story.append(feature_block(
    'D.10 Staff',
    'Cadastro de colaboradores + escala + ponto.',
    'profile + staff_member + shifts + time_clock + certifications + emergency contacts.',
    'gerente, RH',
    'gestão de pessoas centralizada.',
))
story.append(feature_block(
    'D.11 Staff schedule',
    'Grid semanal de turnos.',
    'Drag-and-drop de shifts; conflito de sobreposição barrado; alerta de hora extra.',
    'gerente, RH',
    'escala publicada com 1 semana de antecedência.',
))

# ─── Grupo E · Hospitality lateral ───
story.append(Paragraph('Grupo E · Hospitality lateral (revenue centers)', st_h1))

story.append(feature_block(
    'E.1 F&B (restaurante + bar)',
    'Operação de outlets (restaurante, bar, room service).',
    'Comanda por mesa → itens consumidos → integração com folio do hóspede OU pagamento direto; impressão de cozinha; controle de mesa.',
    'garçom, maître, gerente F&B',
    'revenue F&B medido por outlet e por garçom.',
))
story.append(feature_block(
    'E.2 Spa',
    'Agendamento de tratamentos.',
    'Booking calendar com terapeuta + sala + duração; integração folio; consent Art. 11 LGPD (dados sensíveis); sessões HARD-DELETED após execução por minimização.',
    'recepção spa, terapeutas',
    'spa como revenue center secundário.',
))
story.append(feature_block(
    'E.3 Events & MICE',
    'Organização de eventos privados (casamento, corporativo, jantar).',
    'Event → venue + capacity + setup → rooming list + menu + AV; calendário de disponibilidade de salões.',
    'eventos, comercial',
    'receita de eventos visível separada de hospedagem.',
))
story.append(feature_block(
    'E.4 Mobius (transfer turístico)',
    'Transfer aeroporto + passeios + concierge de mobilidade.',
    'Widget hotel embed.js → ride request → match com motorista → cobrança no folio.',
    'concierge, hóspede',
    'receita ancillary, diferenciação UHNW.',
))
story.append(feature_block(
    'E.5 Laundry',
    'Controle de roupa do hóspede + roupa de cama.',
    'Intake (foto + descrição) → estágio (lavando, passando, pronto) → entrega.',
    'lavanderia',
    'zero "perdeu minha camisa".',
))
story.append(feature_block(
    'E.6 Lost & Found',
    'Registro de objetos esquecidos.',
    'Item + foto + sala + data → expira em 30 dias se não reclamado; comunicação automática ao hóspede.',
    'governança, recepção',
    'retenção de confiança, evita disputas.',
))

# ─── Grupo F · Auditoria e fechamento ───
story.append(Paragraph('Grupo F · Auditoria e fechamento', st_h1))

story.append(feature_block(
    'F.1 Night audit',
    'Fechamento contábil diário (madrugada).',
    'RPC roda batch que: fecha folios, posta room charges, calcula no-shows, gera DRR (Daily Revenue Report).',
    'auditor noturno',
    'posição financeira diária precisa.',
))
story.append(feature_block(
    'F.2 Cash close',
    'Conferência de caixa por turno.',
    'Abertura → movimentações (sangria, suprimento) → fechamento com conferência física vs sistema.',
    'recepção, financeiro',
    'zero diferença de caixa.',
))
story.append(feature_block(
    'F.3 Billing',
    'Geração de faturas corporativas + cobrança inadimplentes.',
    'Fatura → vencimento → status (pending, paid, overdue) → notificação automática.',
    'financeiro, comercial',
    'DSO (days sales outstanding) reduzido.',
))
story.append(feature_block(
    'F.4 Audit log',
    'Trilha imutável de todas as ações.',
    'event_log append-only; filtros por ator, tipo, entidade, período.',
    'owner, compliance',
    'rastreabilidade total Art. 37 LGPD.',
))

# ─── Grupo G · Financeiro ───
story.append(Paragraph('Grupo G · Financeiro', st_h1))

story.append(feature_block(
    'G.1 Financial (centro financeiro)',
    'Consolidação de despesas, aprovações, CAPEX.',
    '4 tabs (overview, expenses, approvals, capex); KPIs cruzando MTD expense vs budget, pending approvals, capex breakdown.',
    'gerente, owner',
    'visão financeira em tempo real.',
))
story.append(feature_block(
    'G.2 Forecast & Budget',
    'Projeção 90/180 dias + orçamento anual.',
    'Baseline histórico + sazonalidade + pickup; budget mensal por categoria.',
    'owner, gerente',
    'plano financeiro vs realizado.',
))
story.append(feature_block(
    'G.3 Reports (relatórios)',
    'Export CSV/PDF de qualquer corte.',
    'Filtros por período, canal, segmento; export nativo.',
    'gerente, contador',
    'dados pra contador, conselho, investidor.',
))
story.append(feature_block(
    'G.4 Reports · DRE / P&L',
    'Demonstrativo de resultado.',
    'Receita (rooms, F&B, spa, events, other) menos custos (commissions, staff, supplies, other) = gross profit + margin.',
    'owner, contador',
    'lucratividade real por mês.',
))
story.append(feature_block(
    'G.5 Reports · Analytics',
    'Analítico de canal, segmento, RM.',
    'Breakdown ADR, RevPAR, GOPPAR por dimensão.',
    'owner, revenue manager',
    'decisão estratégica baseada em dado.',
))

# ─── Grupo H · Marketing ───
story.append(Paragraph('Grupo H · Marketing e reputação', st_h1))

story.append(feature_block(
    'H.1 Reviews',
    'Captura e resposta a reviews (Booking, Google, NPS interno).',
    'Import via API + sentiment analysis + flag de reviews críticas; template de resposta sugerido.',
    'marketing, gerente',
    'rating médio + NPS visível ao owner.',
))
story.append(feature_block(
    'H.2 Campaigns',
    'Email marketing pra base segmentada.',
    'Segment → template → schedule → métricas (open, click, conversion).',
    'marketing',
    'retenção de hóspedes recorrentes.',
))
story.append(feature_block(
    'H.3 Network (multi-property)',
    'Dashboard consolidado de N hotéis.',
    'RPC agrega ocupação, ADR, RevPAR, alertas por hotel; drill-down pra detalhe.',
    'group manager (role nova)',
    'comparativo entre propriedades.',
))

# ─── Grupo I · Comunicação ───
story.append(Paragraph('Grupo I · Documentação e comunicação', st_h1))

story.append(feature_block(
    'I.1 Documents',
    'Repositório de documentos do hotel.',
    'Upload + categorização + access level (owner/manager/staff) + expiração + favorito + tags.',
    'gerente, owner',
    'documentação centralizada, sem perda.',
))
story.append(feature_block(
    'I.2 Chat',
    'Comunicação interna em tempo real.',
    'Threads + messages + push notifications + unread state; integração com tasks (atribuir do chat).',
    'todos',
    'WhatsApp do hotel substituído.',
))
story.append(feature_block(
    'I.3 Preferences (políticas do hotel)',
    'Configurações de operação (early check-in policy, pet policy, breakfast hours).',
    'Chaves de configuração editáveis pelo manager; expostas em templates e website.',
    'gerente',
    'consistência operacional.',
))

# ─── Grupo J · Owner ───
story.append(Paragraph('Grupo J · Dashboard executivo (Owner)', st_h1))

story.append(feature_block(
    'J.1 Owner home',
    'Visão estratégica em uma tela.',
    'RPC manager_dashboard_v2 reusado + DRE + reviews. Blocos: performance financeira, ocupação, breakdown receita, reputação, alertas executivos.',
    'owner',
    'owner toma decisão em 5 minutos.',
))
story.append(feature_block(
    'J.2 Owner approvals',
    'Fila de aprovações financeiras.',
    'Lista de pending approvals + ação rápida (approve/reject) + modal com comentário obrigatório em reject.',
    'owner',
    'decisão em < 1 min por item.',
))
story.append(feature_block(
    'J.3 Owner digest',
    'Report editorial mensal entregue por email.',
    'Cron rodando dia 1 do mês 03:00 UTC; gera PDF + envia.',
    'owner',
    'owner desconectado do day-to-day, conectado ao mês.',
))
story.append(feature_block(
    'J.4 Owner financial',
    'Deep dive financeiro com tab anual.',
    'Annual matrix + waterfall + DRE + CAPEX provisions.',
    'owner',
    'controle de orçamento anual.',
))
story.append(feature_block(
    'J.5 Owner readiness',
    'Check-list de prontidão pra alta temporada.',
    'Áreas com status (ready, attention, blocked); ações sugeridas.',
    'owner, gerente',
    'preparação medida.',
))

# ─── Grupo K · Staff ───
story.append(Paragraph('Grupo K · Mobile ops (Staff)', st_h1))

story.append(feature_block(
    'K.1 Staff home',
    'Dashboard de staff (camareira, garçom, recepção).',
    'Próximo turno + suas tarefas + chamados abertos + quick actions.',
    'staff',
    'staff sabe o que fazer em < 10 segundos.',
))
story.append(feature_block(
    'K.2 Staff tasks',
    'Checklists/tarefas atribuídas ao colaborador.',
    'Lista filtrável; toggle de execução; histórico.',
    'staff',
    'produtividade individual mensurável.',
))
story.append(feature_block(
    'K.3 Staff tickets',
    'Abrir chamado de manutenção do celular.',
    'Form com foto (câmera nativa via input capture="environment"); prioridade; área.',
    'staff',
    'problema reportado em 30 segundos.',
))
story.append(feature_block(
    'K.4 Staff checklists/[id]',
    'Execução de checklist atribuído.',
    'Items individuais com toggle; barra de progresso; histórico de execução.',
    'staff',
    'qualidade auditável.',
))
story.append(feature_block(
    'K.5 Staff chat',
    'Mesma feature do manager.',
    'Compartilha threads, profiles e push.',
    'staff',
    'comunicação unificada.',
))

# ─── Grupo L · Settings pessoais ───
story.append(Paragraph('Grupo L · Configurações pessoais', st_h1))

story.append(feature_block(
    'L.1 /settings/profile',
    'Dados pessoais do usuário.',
    'Nome, foto, telefone, idioma preferido.',
    'todos',
    'identidade visual unificada.',
))
story.append(feature_block(
    'L.2 /settings/security',
    'Senha + MFA TOTP enrolment.',
    'Trocar senha + gerar QR code TOTP + backup codes.',
    'todos',
    'AAL2 ativado pra owners.',
))
story.append(feature_block(
    'L.3 /settings/notifications',
    'Preferências de notificação.',
    'Email, push, in-app — por categoria de evento.',
    'todos',
    'fadiga de notificação reduzida.',
))
story.append(feature_block(
    'L.4 /settings/account (LGPD)',
    'Direitos do titular Art. 18.',
    'Export JSON (POST /api/account/export → RPC export_user_data) + delete com confirmação dupla (email + frase "EXCLUIR MINHA CONTA" → POST /api/account/delete → RPC anonymize_profile) + cookies opt-in granular.',
    'todos os titulares',
    'compliance LGPD operacional.',
))

# ─── Grupo M · Públicas e LGPD ───
story.append(Paragraph('Grupo M · Páginas públicas e LGPD', st_h1))

story.append(feature_block(
    'M.1 /book',
    'Disponibilidade pública pra hóspede direto.',
    'Avail calendar + checkout sem login.',
    'hóspede',
    'reserva direta sem OTA.',
))
story.append(feature_block(
    'M.2 /checkin/[token]',
    'Pré-check-in via link assinado.',
    'JWT 24h + form público + consent.',
    'hóspede',
    'check-in agilizado.',
))
story.append(feature_block(
    'M.3 /privacy',
    'Política de Privacidade com brand Mobius Hotel aplicado.',
    'Render via componente LegalLayout; conteúdo canônico em docs/LGPD/.',
    'público',
    'transparência legal Art. 9 LGPD.',
))
story.append(feature_block(
    'M.4 /terms',
    'Termos de Uso com brand Mobius Hotel aplicado.',
    '14 seções; foro SP; limitação de responsabilidade.',
    'público',
    'contratação clara.',
))
story.append(feature_block(
    'M.5 CookieBanner global',
    'Opt-in granular (essential / functional / analytics).',
    'localStorage + sync com profile via API se logado.',
    'todos os visitantes',
    'Art. 7 I LGPD cumprido.',
))

# ─── Grupo N · Backstage ───
story.append(Paragraph('Grupo N · Backstage (infraestrutura invisível)', st_h1))

story.append(Paragraph('5 Edge Functions (Deno)', st_h3))
edge = [
    ['Função', 'Responsabilidade'],
    ['identity', 'profile, memberships, role changes, login events'],
    ['finance-intel', 'expenses, approvals, capex, monthly digest, deviation detection'],
    ['operations', 'tickets, checklists, preventive maintenance, inventory'],
    ['wellness', 'sessões spa, Technogym webhook, equipment usage'],
    ['platform', 'event_log ingest, audit, OCR, notifications, storage upload'],
]
story.append(make_table(edge, col_widths=[3.5*cm, 12.5*cm]))

story.append(Paragraph('3 Cron jobs (pg_cron + pg_net)', st_h3))
cron = [
    ['Job', 'Cadência', 'Função'],
    ['domus-monthly-digest', '1º do mês 03:00 UTC', 'Gera digest mensal pro owner'],
    ['domus-deviation-detect', 'diário 07:00 UTC', 'Detecta desvios financeiros'],
    ['domus-preventive-due', 'diário 09:00 UTC', 'Alerta manutenções vencendo'],
]
story.append(make_table(cron, col_widths=[5*cm, 4*cm, 7*cm]))

story.append(Paragraph('Outras camadas de plataforma', st_h3))
plat = [
    ('Event log', 'Trilha de auditoria append-only. 37 tipos de evento; cada mutation emite via emitEvent() ou emitClientEvent(); tabela não permite UPDATE/DELETE via RLS.'),
    ('RLS policies', 'Isolamento por hotel. Helper user_property_ids() retorna properties do user logado; toda tabela tem policy property_id IN (user_property_ids()).'),
    ('MFA gate (AAL2)', 'Forçar TOTP em roles administrativas. Middleware lê JWT; se AAL1 e user tem fator enrolled → redirect /login?mfa=1. Graceful: sem fator passa.'),
    ('Push notifications', 'Alertas operacionais em tempo real. VAPID + service worker; push_subscriptions table; opt-in por user.'),
    ('PWA', 'Instalação como app nativo. Manifest + service worker + install banner + splash com fases.'),
]
for name, desc in plat:
    story.append(Paragraph(f'<b>{name}</b> — {desc}', st_body))

story.append(PageBreak())

# ════════════════════════════════════════════════════════════════
# PARTE V · Stack
# ════════════════════════════════════════════════════════════════
story.append(Paragraph('PARTE V', st_part_kicker))
story.append(Paragraph('Stack técnico (resumo)', st_part))
story.append(hr(thickness=1.2, color=SAGE_500))

story.append(Paragraph(
    '<font name="Courier" size="9">Frontend:   Next.js 14.2.35 App Router · React 18 · TS 5 · Tailwind<br/>'
    'Backend:    Supabase Postgres sa-east-1 · 104 migrations · RLS real<br/>'
    'Auth:       Supabase Auth · cookies SSR · MFA TOTP gate<br/>'
    'Edge:       5 funções Deno<br/>'
    'Cron:       pg_cron + pg_net (3 jobs)<br/>'
    'Deploy:     Vercel main + admin separado<br/>'
    'Test:       Vitest + Playwright + scripts custom (stress, resilience)<br/>'
    'Observ:     Sentry + event_log append-only<br/>'
    'OCR:        Anthropic Claude via edge function<br/>'
    'PWA:        Service worker + push (VAPID) + splash<br/>'
    'i18n:       PT-BR · EN · ES · ~500 keys × 3<br/>'
    'LGPD:       4 docs + 6 endpoints + 2 RPCs + cookie banner</font>',
    st_mono,
))

story.append(Spacer(1, 0.4*cm))
story.append(Paragraph(
    'Volumetria: <b>104 migrations · 68.605 LOC TS · ~120 páginas · '
    '~3.700 linhas em translations.ts · diagnóstico final 23/23 verde</b>.',
    st_callout,
))

story.append(PageBreak())

# ════════════════════════════════════════════════════════════════
# PARTE VI · Roadmap
# ════════════════════════════════════════════════════════════════
story.append(Paragraph('PARTE VI', st_part_kicker))
story.append(Paragraph('Roadmap futuro', st_part))
story.append(hr(thickness=1.2, color=SAGE_500))

phases = [
    ('Fase A · Em produção hoje',
     'PMS completo · F&B · Spa · Events · Mobius · Financial · LGPD · '
     'i18n PT/EN/ES · Stress 100 VUs validado · MFA gate graceful.'),
    ('Fase B · Próximos 90 dias',
     'UI do MFA challenge (TOTP step-up) · Tradução 100% PT/EN/ES de toda '
     'copy interna · Network dashboard multi-property + role group_manager · '
     'Signup público · DPA assinados com subprocessadores · '
     'CNPJ Menova preenchido nos docs LGPD.'),
    ('Fase C · 90-180 dias',
     'Electron wrapper carregando da Vercel (.exe instalável) · '
     'Code signing EV cert (~USD 300/ano) · Auto-update via electron-updater · '
     'Atalhos teclado Ctrl+N / F2 / Esc.'),
    ('Fase D · 180-365 dias',
     'Impressora térmica integrada (Bematech, Daruma) · Leitor de documento '
     '(passaporte, CPF) via OCR · Modo offline-first com SQLite local · '
     'Multi-window (cozinha, recepção, governança em telas separadas) · '
     'Integrações: Stone, Cielo, NFC-e, NFSe, Receita Federal.'),
    ('Fase E · 365+ dias',
     'Mercado lusófono (Portugal, Angola, Moçambique) · Versão "Hotel chain" '
     '(multi-property nativo com brand parametrizado) · Marketplace de '
     'fornecedores · Open API pra terceiros.'),
]
for name, desc in phases:
    story.append(Paragraph(name, st_h2))
    story.append(Paragraph(desc, st_body))
    story.append(Spacer(1, 4))

story.append(PageBreak())

# ════════════════════════════════════════════════════════════════
# PARTE VII · Resumo executivo
# ════════════════════════════════════════════════════════════════
story.append(Paragraph('PARTE VII', st_part_kicker))
story.append(Paragraph('Resumo executivo', st_part))
story.append(hr(thickness=1.2, color=SAGE_500))

story.append(Paragraph(
    '<b>Mobius Hotel</b> é um Hospitality OS premium para boutique hotels '
    'brasileiros (5–30 quartos), construído em 23 dias sobre fork da plataforma '
    'residencial Casa Coach. Hoje opera com <b>104 migrations, 68.605 linhas de '
    'TypeScript, ~120 páginas, 5 edge functions, 3 cron jobs, e LGPD compliance '
    'completo</b>. Stack moderna (Next.js 14 + Supabase + Vercel) e validada '
    '(stress 100 VUs com p99 110ms, zero RLS bypass, diagnóstico final 23/23 '
    'verde).',
    st_body,
))

story.append(Paragraph(
    '<b>Diferenciação competitiva</b> vem de quatro vetores: (1) design '
    'Apple-grade aplicado a um setor que opera em Excel, (2) preço em BRL com '
    'onboarding em 4 horas, (3) operação inteira num único sistema (PMS + F&B + '
    'Spa + Events + Mobius), (4) marca "silent luxury" que combina com a '
    'propriedade física.',
    st_body,
))

story.append(Paragraph(
    '<b>Audiência</b> são donos e gerentes de boutique hotels premium em '
    'Búzios, Paraty, Trancoso, SP e Salvador, com diária R$ 1.500–8.000. '
    'Comprador decide visualmente em demo de 30 minutos.',
    st_body,
))

story.append(Paragraph(
    '<b>Meta de 12 meses:</b> 10 hotéis pagantes · ARR R$ 240–600k. '
    '<b>Meta de 36 meses:</b> 200 hotéis · ARR R$ 6–12M · expansão Portugal/'
    'Angola/Moçambique. Caminho até lá é (1) provar boutique antes de bandeira, '
    '(2) Electron desktop na Fase B, (3) integrações fiscais brasileiras na '
    'Fase C, (4) lusofonia na Fase E.',
    st_body,
))

story.append(Paragraph(
    '<b>Filosofia operacional</b> é codificada em 10 regras firmes que todo '
    'commit respeita: single-tenant, persistência total, dados realistas, nunca '
    'pela metade, diagnóstico antes de fechar, latência zero, desktop-ready, '
    'testes completos, voz disciplinada, pattern de carregamento obrigatório. '
    'Mesma filosofia replica no Mobius Hotel Casa (residencial, parceria com Bernardo), '
    'validando que o modelo escala pra outros mercados premium.',
    st_body,
))

story.append(Spacer(1, 1*cm))
story.append(hr(color=SAGE_500, thickness=1.2, sb=8, sa=14))
story.append(Paragraph(
    '<b>fim do documento</b>',
    ParagraphStyle('end', parent=st_subtitle, alignment=TA_CENTER, fontSize=14),
))
story.append(Paragraph(
    'documento controlado · 15/05/2026 · contato: dpo@menova.tech',
    ParagraphStyle('end2', parent=st_footer, alignment=TA_CENTER),
))

# ═════ Gera o PDF ═════
import os
os.makedirs('docs', exist_ok=True)

doc = SimpleDocTemplate(
    'docs/DOMUS-HOTEL-CONTEXTUALIZACAO.pdf',
    pagesize=A4,
    leftMargin=2*cm, rightMargin=2*cm,
    topMargin=2*cm, bottomMargin=2*cm,
    title='Mobius Hotel · Contextualização Completa',
    author='Lucas Lacerda · Menova Tecnologia',
    subject='Documento de referência única sobre o sistema',
    creator='Menova',
)

doc.build(story, canvasmaker=DomusCanvas)

size = os.path.getsize('docs/DOMUS-HOTEL-CONTEXTUALIZACAO.pdf')
print(f'OK: docs/DOMUS-HOTEL-CONTEXTUALIZACAO.pdf')
print(f'Tamanho: {size:,} bytes ({size/1024:.1f} KB)')
