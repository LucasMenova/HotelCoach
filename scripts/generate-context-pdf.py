# -*- coding: utf-8 -*-
"""
generate-context-pdf.py — gera PDF com contexto completo do Mobius Hotel.

Saída: docs/CONTEXTO-DOMUS-HOTEL.pdf

Brand DOMUS aplicado: paleta bone/ink/sage/clay, Fraunces no display
(fallback Helvetica), Inter na body (fallback Helvetica). ReportLab
não embute Fraunces por padrão; usamos os PostScript fonts built-in
com peso/spacing equivalente pra manter visual sóbrio.
"""
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import cm, mm
from reportlab.lib.colors import HexColor
from reportlab.lib.enums import TA_LEFT, TA_CENTER, TA_JUSTIFY
from reportlab.platypus import (
    SimpleDocTemplate, Paragraph, Spacer, PageBreak, Table, TableStyle,
    KeepTogether, HRFlowable, Image,
)
from reportlab.pdfgen import canvas
from reportlab.platypus.tableofcontents import TableOfContents

# ───── Paleta DOMUS ─────
BONE_50  = HexColor('#FBF9F5')
BONE_100 = HexColor('#F5F1E8')
BONE_200 = HexColor('#E8E1D0')
BONE_300 = HexColor('#D5CCB5')
INK_400  = HexColor('#6E6E5E')
INK_500  = HexColor('#4A4A3F')
INK_600  = HexColor('#2E2E27')
INK_700  = HexColor('#1C1C17')
SAGE_300 = HexColor('#8A9379')
SAGE_500 = HexColor('#3E5435')
SAGE_700 = HexColor('#2D3D26')
CLAY_400 = HexColor('#CC8B62')
CLAY_700 = HexColor('#8A5C3F')

# ───── Estilos ─────
styles = getSampleStyleSheet()

st_title = ParagraphStyle(
    'DomusTitle', parent=styles['Title'],
    fontName='Helvetica', fontSize=32, leading=36,
    textColor=INK_700, spaceAfter=4, alignment=TA_LEFT,
    letterSpace=-1,
)
st_subtitle = ParagraphStyle(
    'DomusSubtitle', parent=styles['Normal'],
    fontName='Helvetica-Oblique', fontSize=12, leading=16,
    textColor=INK_500, spaceAfter=20, alignment=TA_LEFT,
)
st_kicker = ParagraphStyle(
    'DomusKicker', parent=styles['Normal'],
    fontName='Helvetica-Bold', fontSize=8, leading=12,
    textColor=INK_400, spaceAfter=4, alignment=TA_LEFT,
)
st_h1 = ParagraphStyle(
    'DomusH1', parent=styles['Heading1'],
    fontName='Helvetica-Bold', fontSize=20, leading=24,
    textColor=INK_700, spaceBefore=24, spaceAfter=8, alignment=TA_LEFT,
)
st_h2 = ParagraphStyle(
    'DomusH2', parent=styles['Heading2'],
    fontName='Helvetica-Bold', fontSize=14, leading=18,
    textColor=INK_700, spaceBefore=14, spaceAfter=6, alignment=TA_LEFT,
)
st_h3 = ParagraphStyle(
    'DomusH3', parent=styles['Heading3'],
    fontName='Helvetica-Bold', fontSize=11, leading=14,
    textColor=SAGE_700, spaceBefore=8, spaceAfter=4, alignment=TA_LEFT,
)
st_body = ParagraphStyle(
    'DomusBody', parent=styles['Normal'],
    fontName='Helvetica', fontSize=10, leading=14,
    textColor=INK_600, spaceAfter=6, alignment=TA_LEFT,
)
st_body_justified = ParagraphStyle(
    'DomusBodyJust', parent=st_body, alignment=TA_JUSTIFY,
)
st_mono = ParagraphStyle(
    'DomusMono', parent=styles['Code'],
    fontName='Courier', fontSize=8.5, leading=11,
    textColor=INK_600, leftIndent=10, spaceAfter=8,
    backColor=BONE_100,
)
st_mono_box = ParagraphStyle(
    'DomusMonoBox', parent=st_mono,
    borderColor=BONE_200, borderWidth=0.5, borderPadding=8,
)
st_callout = ParagraphStyle(
    'DomusCallout', parent=st_body,
    leftIndent=12, borderColor=SAGE_300, borderWidth=0,
    backColor=BONE_100, borderPadding=8,
    spaceBefore=6, spaceAfter=10,
)
st_footer = ParagraphStyle(
    'DomusFooter', parent=styles['Normal'],
    fontName='Helvetica', fontSize=7, leading=9,
    textColor=INK_400, alignment=TA_CENTER,
)

# ───── Helpers ─────
def hr(color=BONE_200, thickness=0.5, space_before=4, space_after=12):
    return HRFlowable(
        width="100%", thickness=thickness, color=color,
        spaceBefore=space_before, spaceAfter=space_after,
    )

def make_table(rows, col_widths=None, header_row=True):
    tbl = Table(rows, colWidths=col_widths, repeatRows=1 if header_row else 0)
    style = [
        ('FONT', (0, 0), (-1, -1), 'Helvetica', 9),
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
            ('FONT', (0, 0), (-1, 0), 'Helvetica-Bold', 8),
            ('TEXTCOLOR', (0, 0), (-1, 0), INK_400),
            ('BACKGROUND', (0, 0), (-1, 0), BONE_100),
            ('LINEBELOW', (0, 0), (-1, 0), 0.75, BONE_300),
        ]
    tbl.setStyle(TableStyle(style))
    return tbl

# ───── Page decoration ─────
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
        # Selo monograma D no canto inferior esquerdo
        self.saveState()
        # Footer rule
        self.setStrokeColor(BONE_200)
        self.setLineWidth(0.5)
        self.line(2*cm, 1.5*cm, A4[0] - 2*cm, 1.5*cm)
        # Footer text
        self.setFont('Helvetica', 7)
        self.setFillColor(INK_400)
        self.drawString(2*cm, 1.1*cm, 'Mobius Hotel · Contexto Completo · 15/05/2026')
        self.drawRightString(A4[0] - 2*cm, 1.1*cm, f'{page_num} / {total}')
        self.drawCentredString(A4[0] / 2, 1.1*cm, 'Menova Tecnologia Ltda. · confidencial')
        self.restoreState()

# ───── Conteúdo ─────
story = []

# ─── Capa ───
story.append(Spacer(1, 3.5*cm))
story.append(Paragraph('<b>Mobius Hotel</b>', st_title))
story.append(Paragraph('contexto completo do projeto', st_subtitle))
story.append(Spacer(1, 0.5*cm))
story.append(hr(thickness=1.2, color=SAGE_500, space_before=0, space_after=20))

cover_meta = [
    ['Versão', '1.0 · 15/05/2026'],
    ['Autor', 'Lucas Lacerda · founder Menova'],
    ['Janela do projeto', '22/04/2026 → 15/05/2026 · 23 dias'],
    ['Volumetria', '104 migrations · 68.605 LOC TS · ~120 páginas'],
    ['Estado', 'Diagnóstico final verde · 23/23 checks'],
    ['Audiência', 'Dev futuro, sócio, ou agente de IA recebendo o repo'],
]
story.append(make_table(cover_meta, col_widths=[4*cm, 12*cm], header_row=False))
story.append(Spacer(1, 1*cm))

story.append(Paragraph(
    '<i>Este documento é auto-contido. Passa pra qualquer pessoa ou agente '
    'e ela recupera o contexto sem abrir o repo.</i>',
    st_callout,
))

story.append(PageBreak())

# ─── 1. Identidade ───
story.append(Paragraph('IDENTIDADE', st_kicker))
story.append(Paragraph('1. O projeto', st_h1))
story.append(hr())

identity_rows = [
    ['Nome', 'Mobius Hotel'],
    ['Categoria', 'Hospitality OS — PMS + back-office + mobile ops'],
    ['Escopo', 'PMS, F&B, Spa, Eventos, Mobius (transfer), Manutenção, CRM, Reviews, Yield, Reports'],
    ['Mercado', 'Boutique hotels (5-30 quartos) — começo BR (Búzios, Salvador, Paraty), depois UHNW'],
    ['Idioma primário', 'Português brasileiro · EN e ES já implementados'],
    ['Fundador', 'Lucas Lacerda · Menova Tecnologia Ltda.'],
    ['Pivot Caminho A', '22/04/2026 — decisão de construir full PMS em vez de Totvs/Mews/Cloudbeds'],
    ['Origem do código', 'Fork de casa-coach-template (Bernardo, residencial)'],
    ['Rebrand efetivado', '23/04/2026'],
]
story.append(make_table(identity_rows, col_widths=[5*cm, 11*cm], header_row=False))
story.append(Spacer(1, 0.4*cm))

story.append(Paragraph(
    '<b>Tech debt aceito:</b> identificadores legacy <font name="Courier">casa-coach-*</font>, '
    '<font name="Courier">cc-*</font>, <font name="Courier">hc-*</font> ainda existem no código e '
    'no banco. Superfície usuário (UI, favicon, wordmark, emails) já é 100% Mobius Hotel.',
    st_body,
))

# ─── 2. Stack ───
story.append(Paragraph('TECNOLOGIA', st_kicker))
story.append(Paragraph('2. Stack técnico', st_h1))
story.append(hr())

stack_rows = [
    ['Camada', 'Tecnologia'],
    ['Frontend', 'Next.js 14.2.35 (App Router) · React 18 · TypeScript 5 · Tailwind CSS'],
    ['Backend', 'Supabase Postgres (sa-east-1) com RLS via user_property_ids()'],
    ['Auth', 'Supabase Auth · cookies via @supabase/ssr · MFA TOTP opcional'],
    ['Edge functions', '5 funções Deno: identity, finance-intel, operations, platform, wellness'],
    ['Cron', 'pg_cron + pg_net (monthly-digest, deviation-detect, preventive-due)'],
    ['Deploy', 'Vercel (main) + workspace Vercel admin separado'],
    ['Observabilidade', 'Sentry + event_log append-only no banco'],
    ['OCR', 'Anthropic Claude via edge function (platform/ocr)'],
    ['PWA', 'Service worker + install banner + splash com fases'],
    ['Push', 'Web Push API (VAPID configurado)'],
    ['Testes', 'Vitest (unit) + Playwright (e2e) + scripts custom (stress, resilience)'],
    ['Pagamentos', 'Stripe / Pagar.me (gateway externo, sem cartão armazenado)'],
]
story.append(make_table(stack_rows, col_widths=[3.5*cm, 12.5*cm]))

# ─── 3. URLs ───
story.append(Paragraph('ACESSO', st_kicker))
story.append(Paragraph('3. URLs, credenciais e infra', st_h1))
story.append(hr())

story.append(Paragraph(
    '<font name="Courier">Produção:  https://domus-nu-three.vercel.app<br/>'
    'GitHub:    https://github.com/LucasMenova/HotelCoach<br/>'
    'Login:     lucas@hotelcoach.dev<br/>'
    'Senha:     (fornecida fora do repositório)<br/>'
    'Supabase:  ymqzvsfxwesqahburpvr.supabase.co (sa-east-1)<br/>'
    'DPO email: dpo@menova.tech</font>',
    st_mono_box,
))

story.append(PageBreak())

# ─── 4. Decisões firmes ───
story.append(Paragraph('FUNDAMENTOS', st_kicker))
story.append(Paragraph('4. Decisões arquiteturais firmes', st_h1))
story.append(hr())

decisions = [
    ('Single-tenant per session (27/04)',
     'Gerente entra e só vê o hotel dele. Sem switcher na UI. RLS via user_property_ids() é a fonte de verdade.'),
    ('Desktop-ready (28/04)',
     'Electron wrapper que carrega da Vercel. Implica: pages sempre client, lógica crítica em edge functions, sem fs/process no client.'),
    ('Sprint diagnostic gate (29/04)',
     'Sprint não fecha sem scripts/diagnostics/sprint-N-check.ts verde em transaction-rollback.'),
    ('Nunca pela metade (29/04)',
     'Feature precisa estar 100% em TODAS as superfícies (backend + lista + detalhe + dashboard). Página global não substitui tab no detalhe.'),
    ('Sempre seedar dados realistas (02/05)',
     'Toda tabela nova vem com 5-10 registros mock (nomes BR, CNPJs reais, valores BRL, datas relativas).'),
    ('Toda ação UI persiste no banco (04/05)',
     'toast.success() sem INSERT/UPDATE/RPC real é proibido. Auditável via scripts/audit-toast-fakes.mjs.'),
    ('Testes default = suite completa (11/05)',
     'lint + tsc + vitest + dev + smoke + e2e + stress + resilience. Code review por agente NÃO substitui execução real.'),
    ('Latência zero (27/04)',
     'Sem setTimeout decorativo em qualquer UX/feature.'),
    ('Toda mudança termina com bloco de acesso (06/05)',
     'URL + login + senha + checklist do que testar.'),
]
for title, desc in decisions:
    story.append(Paragraph(f'<b>{title}</b>', st_h3))
    story.append(Paragraph(desc, st_body))
    story.append(Spacer(1, 4))

# ─── 5. Volumetria ───
story.append(Paragraph('NÚMEROS', st_kicker))
story.append(Paragraph('5. Volumetria atual', st_h1))
story.append(hr())

vol_rows = [
    ['Métrica', 'Valor'],
    ['Migrations SQL aplicadas', '104 (última: 104_lgpd_compliance_fix.sql)'],
    ['Linhas de TypeScript', '68.605 em src/'],
    ['Páginas totais', '~120 distribuídas em 6 roles/áreas'],
    ['Edge functions', '5 (Deno)'],
    ['Cron jobs ativos', '3'],
    ['Translation keys', '~500 × 3 idiomas = ~1500 entries'],
    ['Linhas em translations.ts', '~3.700'],
    ['Estimativa de equivalência', '4-8 meses de time tradicional de 2-3 devs full-stack'],
]
story.append(make_table(vol_rows, col_widths=[6*cm, 10*cm]))

# ─── 6. Páginas por role ───
story.append(Paragraph('SUPERFÍCIES', st_kicker))
story.append(Paragraph('6. Páginas por role', st_h1))
story.append(hr())

pages_rows = [
    ['Role', 'Páginas'],
    ['Auth pública', 'login · forgot-password · reset-password · demo · book · checkin'],
    ['Owner (8)', 'page · approvals · chat · digest · financial · readiness · layout'],
    ['Manager (46)', 'home · today · reservations · rooms · rates · channels · guests · checklists · tasks · maintenance · housekeeping · inventory · shopping · deliveries · suppliers · staff · fb · spa · events · mobius · laundry · lost-found · night-audit · cash-close · billing · financial · reports · forecast · audit · reviews · campaigns · timeline · waitlist · rooming-list · pre-checkins · yearly-map · groups · corporate · network · documents · preferences · yield · settings · chat · protocols'],
    ['Staff (4)', 'home · chat · tasks · tickets · checklists/[id]'],
    ['Settings (5)', 'index · profile · security · notifications · account (LGPD)'],
    ['Admin (2)', 'audit · layout (acesso owner)'],
    ['Pública nova', '/privacy · /terms (brand Mobius Hotel aplicado)'],
    ['API routes', 'billing · channels · cron · ocr · payments · push · account/{export,delete,cookie-consent}'],
]
story.append(make_table(pages_rows, col_widths=[3.5*cm, 12.5*cm]))

story.append(PageBreak())

# ─── 7. Brand book ───
story.append(Paragraph('IDENTIDADE VISUAL', st_kicker))
story.append(Paragraph('7. DOMUS Design System v1.0', st_h1))
story.append(hr())

story.append(Paragraph('Paleta canônica · regra 95/5', st_h2))
palette_rows = [
    ['Família', 'Hex', 'Uso'],
    ['bone-50', '#FBF9F5', 'Fundo padrão (95% do plano)'],
    ['ink-700', '#1C1C17', 'Texto primário (nunca #000)'],
    ['sage-500', '#3E5435', 'Marca, selo institucional'],
    ['clay-400', '#CC8B62', 'CTA primário (≤ 5% do viewport)'],
    ['alert-soft', '#C17C74', 'Crítico, com parcimônia'],
]
story.append(make_table(palette_rows, col_widths=[3*cm, 3*cm, 10*cm]))
story.append(Spacer(1, 0.3*cm))

story.append(Paragraph('Tipografia · três famílias, sem mais', st_h2))
story.append(Paragraph(
    '<b>Fraunces</b> (font-display) — display, títulos, wordmark · variable opsz 9→144<br/>'
    '<b>Inter</b> (font-sans) — UI, body, labels · pesos 400/500/600<br/>'
    '<b>IBM Plex Mono</b> (font-mono) — dados, timestamps, IDs, carimbos',
    st_body,
))

story.append(Paragraph('Motion', st_h2))
story.append(Paragraph(
    '200-300ms · sem bounce · sem confete · cubic-bezier(.2,.7,.2,1) · '
    'duration-domus-fast 200ms · duration-domus-base 260ms · duration-domus-slow 280ms',
    st_body,
))

story.append(Paragraph('Forma / Radius', st_h2))
story.append(Paragraph(
    'Controles (botão, pill): <font name="Courier">rounded-full</font> (999px) · '
    'Cards e modais: <font name="Courier">rounded-[14px]</font> · '
    'Nada entre esses dois.',
    st_body,
))

story.append(Paragraph('Voz e copy · quatro adjetivos', st_h2))
voice_rows = [
    ['Adjetivo', 'Significa'],
    ['Calmo', 'Sem exclamação, sem "Oops!", sem emojis'],
    ['Preciso', 'Horário exato, "3 de 10", nunca "aproximadamente"'],
    ['Pessoal', 'Primeiro nome, nunca "usuário/cliente"'],
    ['Disciplinado', 'Menos palavras, menos cor, menos opções'],
]
story.append(make_table(voice_rows, col_widths=[3.5*cm, 12.5*cm]))
story.append(Spacer(1, 0.2*cm))
story.append(Paragraph(
    '<i>Regra da poda: antes de gravar qualquer string, corte as duas palavras menos necessárias. Repita.</i>',
    st_callout,
))

# ─── 8. Patterns ───
story.append(Paragraph('CONVENÇÕES', st_kicker))
story.append(Paragraph('8. Pattern de carregamento (obrigatório)', st_h1))
story.append(hr())

story.append(Paragraph(
    'Toda page que carrega dados de RPC DEVE seguir este pattern. Sem exceção.',
    st_body,
))
story.append(Paragraph(
    '<font name="Courier">const load = useCallback(async () =&gt; {<br/>'
    '&nbsp;&nbsp;if (!propertyId) return<br/>'
    '&nbsp;&nbsp;setLoading(true)<br/>'
    '&nbsp;&nbsp;try {<br/>'
    '&nbsp;&nbsp;&nbsp;&nbsp;const { data, error } = await supabase.rpc(\'my_rpc\', { p_property_id: propertyId })<br/>'
    '&nbsp;&nbsp;&nbsp;&nbsp;if (!error &amp;&amp; data) setData(data)<br/>'
    '&nbsp;&nbsp;} finally {<br/>'
    '&nbsp;&nbsp;&nbsp;&nbsp;setLoading(false)<br/>'
    '&nbsp;&nbsp;}<br/>'
    '}, [propertyId])<br/><br/>'
    'usePageBootstrap(load, setLoading)</font>',
    st_mono_box,
))
story.append(Paragraph(
    '<b>Por quê:</b> o pattern antigo <font name="Courier">useEffect(() =&gt; { load() }, [load])</font> '
    'combinado com early return no load causava bug de tela travada em "Carregando…" '
    'durante soft-nav. O hook encapsula a guarda + try/finally é obrigatório pra '
    '<font name="Courier">setLoading(false)</font> rodar mesmo em erro de RPC.',
    st_body,
))

story.append(PageBreak())

# ─── 9. Auditoria pré-entrega ───
story.append(Paragraph('VALIDAÇÃO', st_kicker))
story.append(Paragraph('9. Auditoria pré-entrega UHNW (15/05)', st_h1))
story.append(hr())

story.append(Paragraph(
    'Replicação do processo de validação que o Lucas executou no Mobius Hotel Casa. '
    '10 fases sequenciais. Sprint só fecha com diagnóstico verde.',
    st_body,
))

phases_rows = [
    ['Fase', 'Escopo', 'Resultado'],
    ['0', 'Inventário do estado atual', '✓ 104 mig · 68k LOC · branch limpo'],
    ['1', 'Auditoria de mocks vs DB real', '✓ 2 fakes deletados · 2 setTimeouts removidos'],
    ['Infra', 'Vitest + scripts + e2e/persistence', '✓ Criada (test, stress, resilience, audit, diag)'],
    ['2', 'Comunicação front ↔ backend', '✓ Smoke test 40+ rotas · build verde'],
    ['3', 'Sistemas 100% OK (CRUD por módulo)', '✓ CRUD completo todos os módulos top'],
    ['4', 'Stress test 100 VUs · 32k ops', '✓ p99 110ms · 0 erros · 0 RLS bypass'],
    ['5', 'Resilience (Playwright + 5xx)', '✓ App nunca tela branca em fail'],
    ['6', 'Auth + segurança', '✓ MFA gate (AAL2) · CORS const · service role isolado'],
    ['7', 'LGPD compliance', '✓ 4 docs · /privacy · /terms · export · delete · banner · 2 migrations'],
    ['8', 'CORS + build fixes proativos', '✓ Edge functions OK · Vercel build verde'],
    ['9', 'Diagnóstico final', '✓ 23/23 checks verde'],
    ['10', 'Deploy + entrega', '🟡 Em execução'],
]
story.append(make_table(phases_rows, col_widths=[1.2*cm, 6*cm, 8.8*cm]))

# ─── 10. Stress test detalhe ───
story.append(Paragraph('PERFORMANCE', st_kicker))
story.append(Paragraph('10. Stress test · resultado completo', st_h1))
story.append(hr())

stress_rows = [
    ['Métrica', 'Valor', 'Target', 'Status'],
    ['VUs (usuários virtuais)', '100', '100', '✓'],
    ['Parallel workers', '5', '5', '✓'],
    ['Rounds por VU', '20', '20', '✓'],
    ['Operações totais', '32.000', '—', '—'],
    ['Erros', '0 (0.00%)', '< 1%', '✓'],
    ['p50 latency', '43ms', '—', '—'],
    ['p95 latency', '73ms', '< 1000ms', '✓'],
    ['p99 latency', '110ms', '< 4000ms', '✓'],
    ['Duração total', '315s (~5min)', '—', '—'],
    ['Cleanup stragglers', '0', '0', '✓'],
    ['RLS bypasses detectados', '0', '0', '✓'],
    ['Veredito', 'STRESS OK — VERDE', '—', '✓'],
]
story.append(make_table(stress_rows, col_widths=[5*cm, 4*cm, 4*cm, 3*cm]))

story.append(PageBreak())

# ─── 11. LGPD ───
story.append(Paragraph('COMPLIANCE', st_kicker))
story.append(Paragraph('11. LGPD compliance package', st_h1))
story.append(hr())

story.append(Paragraph(
    'Replicação do package criado no Mobius Hotel Casa, adaptado pro schema do Hotel '
    '(profiles.id text, auth_user_id uuid, chat_messages.sender_profile_id, etc).',
    st_body,
))

story.append(Paragraph('Documentos (docs/LGPD/)', st_h2))
docs_rows = [
    ['Arquivo', 'Cobertura', 'Artigo LGPD'],
    ['POLITICA_PRIVACIDADE.md', '15 seções · DPO · subprocessadores · retenção', 'Art. 9'],
    ['TERMOS_USO.md', '14 seções · foro SP · limitação de responsabilidade', '—'],
    ['ROPA.md', 'Registro de operações · 8 grupos × 30+ tratamentos', 'Art. 37'],
    ['INCIDENT_RESPONSE.md', 'Plano resposta a incidente · SLA 48h ANPD', 'Art. 48'],
]
story.append(make_table(docs_rows, col_widths=[5*cm, 8*cm, 3*cm]))
story.append(Spacer(1, 0.3*cm))

story.append(Paragraph('Páginas e endpoints', st_h2))
endpoints_rows = [
    ['Rota', 'Propósito'],
    ['/privacy', 'Política de Privacidade renderizada com brand Mobius Hotel'],
    ['/terms', 'Termos de Uso renderizados com brand Mobius Hotel'],
    ['/settings/account', 'Direitos do titular: export JSON + delete com confirmação dupla'],
    ['POST /api/account/export', 'Art. 18 II — portabilidade · JSON download via RPC export_user_data'],
    ['POST /api/account/delete', 'Art. 18 IV — eliminação · RPC anonymize_profile + signOut'],
    ['POST /api/account/cookie-consent', 'Sincroniza opt-in do banner com profile'],
]
story.append(make_table(endpoints_rows, col_widths=[5.5*cm, 10.5*cm]))
story.append(Spacer(1, 0.3*cm))

story.append(Paragraph('Migrations LGPD', st_h2))
mig_rows = [
    ['Migration', 'O que faz'],
    ['103_lgpd_compliance.sql',
     'Adiciona accepted_terms_at/version, accepted_privacy_at/version, cookies_consent_*, wellness_consent_at, deletion_requested_at, anonymized_at em profiles. Cria funções iniciais (precisaram fix por schema)'],
    ['104_lgpd_compliance_fix.sql',
     'Reescreve anonymize_profile(uuid) e export_user_data(uuid) com schema correto: resolve auth_user_id (uuid) → profile_id (text) internamente. Anonimiza profile + chat_messages + notifications. Hard-deleta wellness_sessions (Art. 11). Bloqueia se sole owner.'],
]
story.append(make_table(mig_rows, col_widths=[5*cm, 11*cm]))
story.append(Spacer(1, 0.3*cm))

story.append(Paragraph(
    '<b>CookieBanner global</b> em layout.tsx — opt-in granular: essential always-on, '
    'functional, analytics. Persiste em localStorage + sincroniza com profile via API '
    'se usuário logado.',
    st_callout,
))

# ─── 12. Auth gates ───
story.append(Paragraph('SEGURANÇA', st_kicker))
story.append(Paragraph('12. Auth gates no middleware', st_h1))
story.append(hr())

gates_rows = [
    ['Rule', 'Comportamento'],
    ['Rule 0', '/ sem auth → /login'],
    ['Rule 1', 'Auth + /login → bounce pra dashboard do role'],
    ['Rule 2', 'Rotas públicas (/login, /privacy, /terms, /book/*, /checkin/*, etc) passam'],
    ['Rule 3', 'Rotas role-scoped sem auth → /login?next=…'],
    ['Rule 4', 'Cross-role bloqueado → /forbidden (staff → /owner bloqueado)'],
    ['Rule 5 (NOVO)', 'MFA gate AAL2 pra role owner → /login?mfa=1 se JWT em AAL1'],
]
story.append(make_table(gates_rows, col_widths=[2.5*cm, 13.5*cm]))
story.append(Spacer(1, 0.3*cm))

story.append(Paragraph('Outros checks de segurança', st_h2))
sec_rows = [
    ['Item', 'Status'],
    ['Service role NEXT_PUBLIC*', '✗ Nunca exposto — só SUPABASE_SECRET_KEY no env server'],
    ['getServiceClient() callers', '✓ Apenas /api/* routes (server-side)'],
    ['CORS edge functions', '✓ corsHeaders é constante estática * (não fail-closed)'],
    ['CRON bypass', '✓ Fail-closed — 503 se CRON_SECRET não configurado'],
    ['Senhas', '✓ bcrypt 12 rounds via Supabase Auth'],
    ['TLS', '✓ 1.3 em toda comunicação'],
    ['RLS', '✓ Real, scoped por property_id via user_property_ids()'],
    ['Audit log', '✓ event_log append-only (sem UPDATE/DELETE permitido)'],
    ['Backups', '✓ Diário automático (Supabase) com retenção 30d'],
]
story.append(make_table(sec_rows, col_widths=[6*cm, 10*cm]))

story.append(PageBreak())

# ─── 13. Test infra ───
story.append(Paragraph('FERRAMENTAS', st_kicker))
story.append(Paragraph('13. Scripts e test infrastructure', st_h1))
story.append(hr())

cmd_rows = [
    ['Comando', 'O que faz'],
    ['npm run dev', 'Next dev server em :3000'],
    ['npm run build', 'Production build (verificar antes de deploy)'],
    ['npm run lint', 'ESLint Next core-web-vitals (zero erros)'],
    ['npm run test', 'Vitest unit tests (tests/unit/)'],
    ['npm run test:e2e:smoke', 'Playwright smoke contra dev (40+ rotas)'],
    ['npm run test:stress:local', 'Stress 100 VUs contra Supabase direct'],
    ['npm run test:resilience', 'Playwright + page.route 5xx + network fail'],
    ['npm run audit:toasts', 'Detecta toast.success sem mutation precedente'],
    ['npm run diag:final', 'Diagnóstico final 23 checks (sprint close gate)'],
]
story.append(make_table(cmd_rows, col_widths=[6*cm, 10*cm]))
story.append(Spacer(1, 0.3*cm))

story.append(Paragraph('Codemods criados', st_h2))
codemod_rows = [
    ['Script', 'Função'],
    ['scripts/codemod-i18n-dates.mjs',
     "Substitui toLocale*('pt-BR') por getBcpLocaleNow() em 71 arquivos. Mescla import @/lib/utils se já existe."],
    ['scripts/codemod-i18n-header-titles.mjs',
     'Substitui <Header title="STRING_PT" /> por <Header title={tt(...)}/> em 35 arquivos. Garante tt no destructuring de useTheme.'],
    ['scripts/audit-toast-fakes.mjs',
     'Heurística que sobe escopos de função procurando mutation (supabase.from/rpc, emitClientEvent, helpers de useData). 5 false positives conhecidos.'],
]
story.append(make_table(codemod_rows, col_widths=[5.5*cm, 10.5*cm]))

# ─── 14. Pendências ───
story.append(Paragraph('PRÓXIMOS PASSOS', st_kicker))
story.append(Paragraph('14. Backlog e pendências reais', st_h1))
story.append(hr())

backlog_rows = [
    ['Item', 'Status / Nota'],
    ['Strings PT internas nas páginas (reservations 1402 linhas, today, billing, audit, campaigns, channels, corporate, rooms, rates, guests detail)',
     'Header titles traduzidos via codemod; conteúdo interno ainda PT.'],
    ['Network dashboard multi-property roll-up',
     'Rota /manager/network existe; group_manager role não implementada.'],
    ['Signup público',
     'Por design não tem (admin app cria users). Aceite de termos seria no admin OU gate de primeiro login.'],
    ['UI do MFA challenge em /login?mfa=1',
     'Middleware faz bounce; passo TOTP no LoginPage falta implementar.'],
    ['DPA com subprocessadores',
     'Documentado mas não assinado: Supabase / Vercel / Anthropic / Sentry / Stripe.'],
    ['CNPJ Menova nos docs LGPD',
     'Placeholder "[a preencher]" — atualizar antes de envio formal a hotel parceiro.'],
    ['Auditoria de FK actor em RPCs novas',
     '4 RPCs já corrigidas (migration 099). Outras precisam ser auditadas pela mesma lente.'],
    ['Electron desktop wrapper (Fase B)',
     'Depois do primeiro hotel pagante. Workspace desktop/ + electron-builder + code signing EV (~$300/ano).'],
    ['Impressora térmica, leitor de documento, modo offline-first (Fase C)',
     'Pós-Electron.'],
]
story.append(make_table(backlog_rows, col_widths=[7*cm, 9*cm]))

story.append(PageBreak())

# ─── 15. Arquivos-chave ───
story.append(Paragraph('NAVEGAÇÃO', st_kicker))
story.append(Paragraph('15. Arquivos-chave para orientação', st_h1))
story.append(hr())

files_rows = [
    ['Caminho', 'Propósito'],
    ['CLAUDE.md', 'Manual técnico canônico do repo'],
    ['src/contexts/DataContext.tsx', 'Fonte de dados property-scoped (1374 linhas)'],
    ['src/contexts/PropertyContext.tsx', 'Propriedade atual (single-tenant)'],
    ['src/contexts/ThemeContext.tsx', 'Dark mode + i18n + tt helper'],
    ['src/contexts/AuthContext.tsx', 'Supabase Auth wrapper'],
    ['src/lib/translations.ts', '~3.700 linhas, 500+ keys × 3 idiomas'],
    ['src/lib/types.ts', 'TypeScript interfaces canônicas'],
    ['src/lib/supabase.ts', 'Browser client + getServiceClient (server-only)'],
    ['src/lib/supabase-server.ts', 'Server client com cookies SSR'],
    ['src/lib/usePageBootstrap.ts', 'Hook obrigatório pra load de dados'],
    ['src/lib/utils.ts', 'formatDate, getBcpLocaleNow, formatCurrency'],
    ['src/lib/dToast.ts', 'Wrapper DOMUS sobre react-hot-toast'],
    ['src/middleware.ts', 'Role gates + MFA gate (AAL2)'],
    ['src/styles/globals.css', 'Design tokens DOMUS'],
    ['tailwind.config.ts', 'Paleta + fontes + radius'],
    ['src/components/brand/Logo.tsx', 'Wordmark + monogram + selo institucional'],
    ['src/components/legal/LegalLayout.tsx', 'Primitives docs legais'],
    ['src/components/shared/CookieBanner.tsx', 'Opt-in LGPD granular'],
    ['src/components/layout/useNavItems.tsx', 'Fonte única do menu (sidebar + header)'],
    ['supabase/migrations/', '104 migrations SQL'],
    ['supabase/functions/', '5 edge functions Deno'],
    ['docs/LGPD/', '4 docs LGPD canônicos'],
    ['scripts/diagnostics/sprint-final-check.ts', 'Gate pra fechar sprint'],
    ['scripts/audit-toast-fakes.mjs', 'Detector de fakes'],
    ['scripts/migrations/apply-migration-*.ts', 'Aplica migration via pg (não precisa supabase CLI)'],
    ['tests/e2e/smoke-test.mjs', 'Playwright smoke (40+ rotas)'],
    ['tests/e2e/persistence/_stress-100.mjs', 'Stress 100 VUs (32k ops)'],
    ['tests/e2e/persistence/_resilience-fix.mjs', 'Resilience contra 5xx'],
]
story.append(make_table(files_rows, col_widths=[7*cm, 9*cm]))

# ─── 16. Como reabrir ───
story.append(Paragraph('OPERAÇÃO', st_kicker))
story.append(Paragraph('16. Como reabrir o projeto', st_h1))
story.append(hr())

story.append(Paragraph(
    '<font name="Courier">cd "C:/Users/lucas/Desktop/Menova/Hotel Coach/hotel-coach"<br/>'
    'npm install<br/>'
    'npm run dev               # http://localhost:3000<br/>'
    'npm run build             # validar antes de commitar<br/>'
    'npm run lint              # zero erros, alguns warnings<br/>'
    'npm run test              # vitest (3 testes verdes)<br/>'
    'npm run audit:toasts      # 5 false positives conhecidos<br/>'
    'npm run diag:final        # 23/23 verde</font>',
    st_mono_box,
))

story.append(Paragraph(
    '<b>Antes de fechar qualquer sprint:</b> rodar <font name="Courier">npm run diag:final</font>. '
    'Se ficar vermelho, NÃO deployar.',
    st_callout,
))

# ─── 17. Quem você está pra ser ───
story.append(Paragraph('FILOSOFIA', st_kicker))
story.append(Paragraph('17. Identidade UHNW da plataforma', st_h1))
story.append(hr())

story.append(Paragraph(
    'Mobius Hotel não é um SaaS de PMS qualquer. O posicionamento é boutique hotel + UHNW. '
    'O tom da copy, o design, e o que NÃO tem na UI definem a marca tanto quanto o que tem.',
    st_body,
))

story.append(Paragraph('O que DOMUS é', st_h3))
story.append(Paragraph(
    '· Editorial · disciplinado · Apple/Linear/Stripe-like<br/>'
    '· Liquid glass sutil, animações 200-300ms<br/>'
    '· Tecnologia visível só onde agrega (mono pra timestamps, sage pro selo)<br/>'
    '· Empty state como afirmação: "Nada requer você. próxima janela · 14:30"<br/>'
    '· Erro com mono code: "Não foi possível salvar. Tente de novo. código · E-402 · 08:12"',
    st_body,
))

story.append(Paragraph('O que DOMUS NÃO é', st_h3))
story.append(Paragraph(
    '· Não tem "Oops!"<br/>'
    '· Não tem rosto triste, não tem confete<br/>'
    '· Não usa "Dashboard" ou "Status: OK" como labels<br/>'
    '· Não tem emojis na UI (Lucide substitui em 100% dos casos)<br/>'
    '· Não tem green bandeirinha ou red web genérico — só paleta DOMUS<br/>'
    '· Não tem gamificação fora do SetupQuest<br/>'
    '· Não infantiliza o usuário',
    st_body,
))

story.append(PageBreak())

# ─── 18. Honestidade sobre como foi feito ───
story.append(Paragraph('META', st_kicker))
story.append(Paragraph('18. Como esse projeto foi construído', st_h1))
story.append(hr())

story.append(Paragraph(
    'Honestidade pro próximo dev / agente / sócio que pegar isso.',
    st_subtitle,
))

story.append(Paragraph('Tempo investido', st_h3))
story.append(Paragraph(
    '23 dias corridos (22/04 → 15/05). Mas o fork começou com base sólida — Next.js + '
    'Supabase + design system + ~50 migrations herdadas do Casa. O que foi feito em 23 dias: '
    'PMS completo (reservas, tarifas, canais OTA, cobrança, night audit, governança, F&B, '
    'eventos, spa, mobius, lavanderia, lost & found, forecast, DRE, network multi-property, '
    'owner dashboard, staff app, i18n PT/EN/ES, LGPD package). '
    '~100 migrations adicionais (028 → 104). Equivalente a 4-8 meses de time tradicional.',
    st_body,
))

story.append(Paragraph('Conhecimento técnico necessário', st_h3))
skill_rows = [
    ['Camada', 'Nível'],
    ['Produto / domínio hoteleiro', 'Alto — saber o que é folio, ADR, RevPAR, no-show, RM, cancellation policy, night audit'],
    ['Arquitetura de software', 'Médio — decisões de single-tenant, Electron strategy, RPC vs client-side'],
    ['Banco / SQL', 'Baixo-médio — entender RLS, FK, trigger, SECURITY DEFINER, transaction'],
    ['Frontend / React', 'Baixo — nunca precisou abrir e mexer em hooks manualmente'],
    ['TypeScript / lint', 'Zero — nunca debugou erro de tipo'],
    ['QA / spot checking', 'Alto — achar bug por screenshot é diferencial real'],
]
story.append(make_table(skill_rows, col_widths=[5*cm, 11*cm]))
story.append(Spacer(1, 0.3*cm))

story.append(Paragraph('Um leigo conseguiria fazer isso?', st_h3))
story.append(Paragraph(
    'Não, mas não pelo motivo que parece. Um leigo dirigindo Claude consegue '
    'CRUDs simples ou um SaaS de 10-20 telas. O Mobius Hotel está em outro patamar (120+ páginas, '
    '~3.700 linhas só em translations.ts, ~100 migrations, design system completo, '
    'multi-role, multi-property, OCR, payments, cron, edge functions, RLS robusto, '
    'adversarial testing com transaction rollback, deploy pipeline, LGPD compliance). '
    'O modelo "leigo + Claude = SaaS pronto" é marketing — a realidade é '
    '<i>"pessoa com taste de produto + Claude = aceleração 5-10x do que ela conseguiria sozinha"</i>. '
    'O fundador (Lucas) é product engineer disfarçado de não-dev: sabe a forma de pensar '
    '(trade-offs, defense-in-depth, "nunca pela metade", sprint diagnostic gate), '
    'não a sintaxe.',
    st_body_justified,
))

# ─── 19. Fim ───
story.append(Spacer(1, 1.5*cm))
story.append(hr(color=SAGE_500, thickness=1.2, space_before=8, space_after=14))
story.append(Paragraph(
    '<b>fim do contexto</b>',
    ParagraphStyle('end', parent=st_subtitle, alignment=TA_CENTER, fontSize=14),
))
story.append(Paragraph(
    'documento controlado · 15/05/2026 · contato: dpo@menova.tech',
    ParagraphStyle('end', parent=st_footer, alignment=TA_CENTER),
))

# ───── Gera o PDF ─────
import os
os.makedirs('docs', exist_ok=True)

doc = SimpleDocTemplate(
    'docs/CONTEXTO-DOMUS-HOTEL.pdf',
    pagesize=A4,
    leftMargin=2*cm, rightMargin=2*cm,
    topMargin=2*cm, bottomMargin=2*cm,
    title='Mobius Hotel · Contexto Completo',
    author='Lucas Lacerda · Menova Tecnologia',
    subject='Documentação de handoff',
    creator='Menova',
)

doc.build(story, canvasmaker=DomusCanvas)
print('✓ PDF gerado: docs/CONTEXTO-DOMUS-HOTEL.pdf')

import os.path
size = os.path.getsize('docs/CONTEXTO-DOMUS-HOTEL.pdf')
print(f'  Tamanho: {size:,} bytes ({size/1024:.1f} KB)')
