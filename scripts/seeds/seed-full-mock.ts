/**
 * Mobius Hotel — seed mock data para todas as áreas do sistema.
 * Idempotente. Roda depois de seed-hotel-coach.ts e seed-pms-mock.ts.
 * Usage: npx tsx scripts/seed-full-mock.ts
 */
import { readFileSync } from 'fs'
import { resolve } from 'path'
import dns from 'dns'
import { createClient } from '@supabase/supabase-js'

dns.setDefaultResultOrder('ipv4first')

try {
  const raw = readFileSync(resolve(process.cwd(), '.env.local'), 'utf-8')
  for (const line of raw.split('\n')) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/i)
    if (!m) continue
    const [, key, val] = m
    if (!process.env[key]) process.env[key] = val.replace(/^["']|["']$/g, '')
  }
} catch {
  console.warn('.env.local not found — relying on exported env vars.')
}

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL
const SERVICE_KEY = process.env.SUPABASE_SECRET_KEY
if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SECRET_KEY')
  process.exit(1)
}

const sb = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

const PID = 'hc-demo-01'
const TODAY = new Date()
TODAY.setUTCHours(0, 0, 0, 0)

const ymd = (d: Date) => d.toISOString().slice(0, 10)
const monthKey = (d: Date) => d.toISOString().slice(0, 7)
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setUTCDate(x.getUTCDate() + n); return x }
const atHour = (d: Date, h: number, m = 0) => { const x = new Date(d); x.setUTCHours(h, m, 0, 0); return x }

type Row = Record<string, unknown>

async function upsert(table: string, rows: Row[], onConflict = 'id') {
  if (!rows.length) return
  const { error } = await sb.from(table).upsert(rows, { onConflict })
  if (error) { console.error(`${table}:`, error); process.exit(1) }
  console.log(`✓ ${table} (${rows.length})`)
}

async function del(table: string, col: string, vals: string | string[]) {
  const q = Array.isArray(vals) ? sb.from(table).delete().in(col, vals) : sb.from(table).delete().eq(col, vals)
  const { error } = await q
  if (error) { console.error(`delete ${table}:`, error); process.exit(1) }
}

async function main() {
  console.log(`→ Target: ${SUPABASE_URL}`)
  console.log(`→ Property: ${PID}\n`)

  // ═══════════════════════════════════════════════════════════════
  // 1. SUPPLIERS
  // ═══════════════════════════════════════════════════════════════
  const SUPPLIERS = [
    { id: 'sup-pool',    name: 'Piscinas Azul Ltda',          service_type: 'Manutenção piscina',   phone: '+55 11 3456-7890', email: 'contato@azulpool.com.br',  rating: 5, total_spent: 12400 },
    { id: 'sup-hvac',    name: 'Clima Total Engenharia',      service_type: 'Ar-condicionado',      phone: '+55 11 2345-6789', email: 'atendimento@climatotal.com', rating: 4, total_spent: 8900 },
    { id: 'sup-food',    name: 'Distribuidora São Paulo',     service_type: 'Alimentos',            phone: '+55 11 5678-9012', email: 'pedidos@dsp.com.br',       rating: 5, total_spent: 34500 },
    { id: 'sup-clean',   name: 'Higiene Pro',                 service_type: 'Produtos limpeza',     phone: '+55 11 9876-5432', email: 'vendas@higienepro.com.br', rating: 4, total_spent: 6200 },
    { id: 'sup-wine',    name: 'Vinícola Vale Dourado',       service_type: 'Vinhos',               phone: '+55 54 3234-5678', email: 'b2b@valedourado.com.br',   rating: 5, total_spent: 15800 },
    { id: 'sup-laundry', name: 'Lavanderia Cristal',          service_type: 'Lavanderia industrial', phone: '+55 11 4567-8901', email: 'contato@cristal.com.br',   rating: 4, total_spent: 9300 },
  ]
  await upsert('suppliers', SUPPLIERS.map(s => ({ ...s, property_id: PID, last_contact: addDays(TODAY, -3).toISOString() })))

  // ═══════════════════════════════════════════════════════════════
  // 2. STAFF PROFILES + STAFF_MEMBERS + PERFORMANCE
  // ═══════════════════════════════════════════════════════════════
  const STAFF = [
    { id: 'st-marcela',  name: 'Marcela Ferreira', staff_role: 'housekeeping', email: 'marcela@hotelcoach.dev', phone: '+55 11 97000-0001', on_duty: true,  score: 92, level: 'excellent', trend: 3 },
    { id: 'st-roberto',  name: 'Roberto Dias',     staff_role: 'front_desk',   email: 'roberto@hotelcoach.dev', phone: '+55 11 97000-0002', on_duty: true,  score: 78, level: 'good',      trend: 1 },
    { id: 'st-paulo',    name: 'Paulo Mendes',     staff_role: 'maintenance',  email: 'paulo@hotelcoach.dev',   phone: '+55 11 97000-0003', on_duty: false, score: 68, level: 'watch',     trend: -2 },
    { id: 'st-juliana',  name: 'Juliana Costa',    staff_role: 'food_beverage', email: 'juliana@hotelcoach.dev', phone: '+55 11 97000-0004', on_duty: true,  score: 85, level: 'good',     trend: 2 },
  ]
  await upsert('profiles', STAFF.map(s => ({
    id: s.id, name: s.name, email: s.email, phone: s.phone,
    role: 'staff', staff_role: s.staff_role, active: true, property_id: PID,
  })))
  await upsert('staff_members', STAFF.map(s => ({
    id: s.id, property_id: PID, on_duty: s.on_duty,
    tasks_today: Math.floor(Math.random() * 6) + 2,
    tasks_completed: Math.floor(Math.random() * 4),
  })))
  await upsert('staff_performance', STAFF.map(s => ({
    staff_id: s.id, property_id: PID,
    current_score: s.score, level: s.level, trend: s.trend,
    monthly_history: [
      { month: monthKey(addDays(TODAY, -60)), score: Math.max(40, s.score - 8) },
      { month: monthKey(addDays(TODAY, -30)), score: Math.max(40, s.score - 4) },
      { month: monthKey(TODAY), score: s.score },
    ],
    recent_reviews: [
      { date: ymd(addDays(TODAY, -7)), rating: 5, comment: 'Atendimento impecável, muito atencioso.' },
      { date: ymd(addDays(TODAY, -15)), rating: 4, comment: 'Quarto muito bem arrumado.' },
    ],
    strengths: s.score >= 85 ? ['Proatividade', 'Atenção ao detalhe'] : ['Pontualidade'],
    improvements: s.score < 75 ? ['Comunicação com equipe', 'Documentação de tarefas'] : [],
    suggestion: s.score < 75 ? { action: 'Agendar treinamento de comunicação', dueAt: ymd(addDays(TODAY, 14)) } : null,
  })), 'staff_id')

  // ═══════════════════════════════════════════════════════════════
  // 3. CAPEX PROJECTS
  // ═══════════════════════════════════════════════════════════════
  const CAPEX = [
    { id: 'cap-pool',  name: 'Aquecimento da piscina',        description: 'Instalação de sistema solar + bomba de calor para operação 12 meses.', total_budget: 45000,  status: 'approved',    business_case: 'ADR +R$ 80 no inverno, reduz cancelamentos jun-ago.',         payback_months: 18, start: -60, end: 30  },
    { id: 'cap-spa',   name: 'Reforma do spa',                description: 'Nova sauna seca, troca de hidromassagem, revestimento.',               total_budget: 120000, status: 'in_progress', business_case: 'Posicionar como property de wellness premium.',                 payback_months: 30, start: -90, end: 45  },
    { id: 'cap-lobby', name: 'Renovação do lobby',            description: 'Troca de piso, iluminação, check-in digital.',                         total_budget: 35000,  status: 'proposed',    business_case: 'Primeira impressão e agilidade de check-in.',                  payback_months: 24, start: 30,  end: 120 },
  ]
  await upsert('capex_projects', CAPEX.map(c => ({
    id: c.id, property_id: PID, name: c.name, description: c.description,
    total_budget: c.total_budget, start_date: addDays(TODAY, c.start).toISOString(),
    expected_end_date: addDays(TODAY, c.end).toISOString(),
    status: c.status, business_case: c.business_case, payback_months: c.payback_months,
    proposed_by: 'Lucas',
    approved_by: c.status !== 'proposed' ? 'Lucas' : null,
  })))

  // ═══════════════════════════════════════════════════════════════
  // 4. EXPENSES (opex + capex mix over last 30 days)
  // ═══════════════════════════════════════════════════════════════
  const EXP = [
    { id: 'exp-001', cat: 'Alimentação', desc: 'Hortifruti semanal',                amount: 780,  sup: 'sup-food',   off: -1 },
    { id: 'exp-002', cat: 'Alimentação', desc: 'Carnes e frios',                    amount: 1420, sup: 'sup-food',   off: -2 },
    { id: 'exp-003', cat: 'Alimentação', desc: 'Mercado — estoque de secos',        amount: 890,  sup: 'sup-food',   off: -5 },
    { id: 'exp-004', cat: 'Bebidas',     desc: 'Carta de vinhos',                   amount: 2100, sup: 'sup-wine',   off: -8 },
    { id: 'exp-005', cat: 'Limpeza',     desc: 'Produtos de limpeza',               amount: 540,  sup: 'sup-clean',  off: -3 },
    { id: 'exp-006', cat: 'Limpeza',     desc: 'Amenities reposição',               amount: 980,  sup: 'sup-clean',  off: -12 },
    { id: 'exp-007', cat: 'Lavanderia',  desc: 'Lavagem semanal',                   amount: 1350, sup: 'sup-laundry', off: -1 },
    { id: 'exp-008', cat: 'Lavanderia',  desc: 'Lavagem semanal',                   amount: 1290, sup: 'sup-laundry', off: -8 },
    { id: 'exp-009', cat: 'Manutenção',  desc: 'Reparo ar-condicionado suíte 301',  amount: 420,  sup: 'sup-hvac',   off: -4 },
    { id: 'exp-010', cat: 'Manutenção',  desc: 'Tratamento piscina',                amount: 680,  sup: 'sup-pool',   off: -2 },
    { id: 'exp-011', cat: 'Manutenção',  desc: 'Manutenção preventiva AC',          amount: 1200, sup: 'sup-hvac',   off: -18 },
    { id: 'exp-012', cat: 'Utilities',   desc: 'Conta de energia',                  amount: 3400, sup: null,         off: -10 },
    { id: 'exp-013', cat: 'Utilities',   desc: 'Conta de água',                     amount: 890,  sup: null,         off: -10 },
    { id: 'exp-014', cat: 'Utilities',   desc: 'Internet + Telefonia',              amount: 540,  sup: null,         off: -15 },
    { id: 'exp-015', cat: 'Marketing',   desc: 'Fotografia profissional',           amount: 1800, sup: null,         off: -20 },
    { id: 'exp-016', cat: 'Outros',      desc: 'Taxi para funcionário',             amount: 85,   sup: null,         off: -6 },
    { id: 'exp-017', cat: 'Manutenção',  desc: 'Troca de lâmpadas',                 amount: 210,  sup: null,         off: -25 },
    { id: 'exp-018', cat: 'Alimentação', desc: 'Reposição de café especial',        amount: 340,  sup: 'sup-food',   off: -6 },
    // CAPEX entries (linked to spa reno)
    { id: 'exp-101', cat: 'CAPEX',       desc: 'Sauna seca — kit completo',         amount: 18500, sup: null,         off: -22, capex: 'cap-spa' },
    { id: 'exp-102', cat: 'CAPEX',       desc: 'Mão de obra spa — semana 3',         amount: 8400,  sup: null,         off: -9,  capex: 'cap-spa' },
  ] as const
  await upsert('expenses', EXP.map(e => ({
    id: e.id, property_id: PID,
    date: addDays(TODAY, e.off).toISOString(),
    amount: e.amount, category: e.cat, description: e.desc,
    supplier_id: e.sup, supplier_name: e.sup ? SUPPLIERS.find(s => s.id === e.sup)?.name : null,
    registered_by: 'Lucas', status: 'registered',
    expense_type: 'capex' in e ? 'capex' : 'opex',
    capex_project_id: 'capex' in e ? e.capex : null,
  })))

  // ═══════════════════════════════════════════════════════════════
  // 5. PURCHASE APPROVALS
  // ═══════════════════════════════════════════════════════════════
  const APPROVALS = [
    { id: 'pa-001', item: 'Roupa de cama premium (20 fronhas + 10 lençóis)', amount: 3400,  cat: 'Enxoval',    just: 'Estoque atual está desgastado, 3 hóspedes reclamaram em abril.',  status: 'pending'  },
    { id: 'pa-002', item: 'Máquina de café profissional',                    amount: 12500, cat: 'CAPEX',      just: 'Café atual quebra 2x/mês. Modelo novo tem 2 anos de garantia.',   status: 'pending', etype: 'capex' },
    { id: 'pa-003', item: 'Upgrade iluminação lobby — LED',                  amount: 2800,  cat: 'Manutenção', just: 'Redução de ~35% no consumo + melhora da estética.',                status: 'approved' },
  ] as const
  await upsert('purchase_approvals', APPROVALS.map(a => ({
    id: a.id, property_id: PID, item: a.item, amount: a.amount,
    category: a.cat, justification: a.just, status: a.status,
    requested_by: 'Lucas',
    requested_at: addDays(TODAY, -4).toISOString(),
    approved_by: a.status === 'approved' ? 'Lucas' : null,
    expense_type: 'etype' in a ? a.etype : 'opex',
    payback_months: a.cat === 'Manutenção' ? 18 : null,
  })))

  // ═══════════════════════════════════════════════════════════════
  // 6. MONTHLY BUDGET (current month + categories)
  // ═══════════════════════════════════════════════════════════════
  const mb = monthKey(TODAY)
  await upsert('monthly_budgets', [{
    property_id: PID, month: mb, total: 35000, total_spent: 0,
  }], 'property_id,month')
  const { data: budgetRow } = await sb.from('monthly_budgets').select('id').eq('property_id', PID).eq('month', mb).single()
  const budgetId = budgetRow!.id as string

  const CATS = [
    { category: 'Alimentação', budgeted: 8000 },
    { category: 'Bebidas',     budgeted: 3000 },
    { category: 'Limpeza',     budgeted: 2500 },
    { category: 'Lavanderia',  budgeted: 3500 },
    { category: 'Manutenção',  budgeted: 6000 },
    { category: 'Utilities',   budgeted: 6000 },
    { category: 'Marketing',   budgeted: 3000 },
    { category: 'Outros',      budgeted: 3000 },
  ]
  await del('budget_categories', 'budget_id', budgetId)
  await upsert('budget_categories', CATS.map(c => ({
    budget_id: budgetId, category: c.category, budgeted: c.budgeted, spent: 0,
  })))

  // ═══════════════════════════════════════════════════════════════
  // 7. ANNUAL BUDGET
  // ═══════════════════════════════════════════════════════════════
  const year = TODAY.getUTCFullYear()
  const annualId = `ab-${year}`
  await upsert('annual_budgets', [{
    id: annualId, property_id: PID, year, status: 'approved',
    proposed_by: 'Lucas', approved_by: 'Lucas',
  }])
  await del('annual_budget_cells', 'annual_budget_id', annualId)
  const cells: Row[] = []
  for (const c of CATS) {
    for (let m = 0; m < 12; m++) {
      // slight seasonality: higher in summer (Dec-Feb in SP is high)
      const seasonal = [1, 1.05, 0.95, 0.9, 0.9, 0.85, 0.85, 0.9, 0.95, 1, 1.1, 1.2][m]
      cells.push({ annual_budget_id: annualId, month: m, category: c.category, budgeted: Math.round(c.budgeted * seasonal) })
    }
  }
  await upsert('annual_budget_cells', cells, 'annual_budget_id,month,category')

  await del('capex_provisions', 'annual_budget_id', annualId)
  const provisions: Row[] = []
  for (const c of CAPEX) {
    // distribute budget across next 6 months
    const perMonth = Math.round(c.total_budget / 6)
    for (let i = 0; i < 6; i++) {
      provisions.push({ annual_budget_id: annualId, capex_project_id: c.id, month: (TODAY.getUTCMonth() + i) % 12, amount: perMonth })
    }
  }
  await upsert('capex_provisions', provisions, 'annual_budget_id,capex_project_id,month')

  // ═══════════════════════════════════════════════════════════════
  // 8. OCCUPANCY LOG (30 days)
  // ═══════════════════════════════════════════════════════════════
  const occ: Row[] = []
  for (let i = -25; i <= 4; i++) {
    const d = addDays(TODAY, i)
    const dow = d.getUTCDay()
    // weekends almost always occupied; weekdays partial
    const status = dow === 5 || dow === 6 ? 'occupied' : dow === 1 || dow === 2 ? (Math.random() < 0.4 ? 'empty' : 'partial') : 'partial'
    occ.push({
      id: `occ-${ymd(d)}`,
      property_id: PID, date: ymd(d), status,
      guest_count: status === 'occupied' ? Math.floor(Math.random() * 8) + 8 : status === 'partial' ? Math.floor(Math.random() * 6) + 2 : 0,
    })
  }
  await upsert('occupancy_log', occ, 'property_id,date')

  // ═══════════════════════════════════════════════════════════════
  // 9. MAINTENANCE TICKETS
  // ═══════════════════════════════════════════════════════════════
  const TICKETS = [
    { id: 'mt-001', title: 'Vazamento no banheiro do quarto 202',   area: 'Apartamentos',  priority: 'high',   status: 'open',        sup: null,         off: -1, reporter: 'Marcela' },
    { id: 'mt-002', title: 'Ar-condicionado suíte 301 fazendo ruído', area: 'Apartamentos', priority: 'medium', status: 'in_progress', sup: 'sup-hvac',  off: -3, reporter: 'Roberto' },
    { id: 'mt-003', title: 'Lâmpada queimada no corredor do 2º andar', area: 'Áreas comuns', priority: 'low',    status: 'open',        sup: null,         off: -2, reporter: 'Paulo' },
    { id: 'mt-004', title: 'Filtro da piscina entupido',              area: 'Piscina',       priority: 'high',   status: 'resolved',    sup: 'sup-pool',  off: -8, resolved: -5, reporter: 'Paulo' },
    { id: 'mt-005', title: 'Fechadura eletrônica do 102 travando',    area: 'Apartamentos',  priority: 'urgent', status: 'resolved',    sup: null,         off: -12, resolved: -11, reporter: 'Roberto' },
  ] as const
  await upsert('maintenance_tickets', TICKETS.map(t => ({
    id: t.id, property_id: PID, title: t.title, area: t.area,
    priority: t.priority, status: t.status,
    reported_by: 'Lucas', reported_by_name: t.reporter,
    supplier_id: t.sup, supplier_name: t.sup ? SUPPLIERS.find(s => s.id === t.sup)?.name : null,
    created_at: addDays(TODAY, t.off).toISOString(),
    resolved_at: 'resolved' in t ? addDays(TODAY, t.resolved).toISOString() : null,
    resolution_notes: t.status === 'resolved' ? 'Problema resolvido e testado.' : null,
  })))

  // ═══════════════════════════════════════════════════════════════
  // 10. PREVENTIVE MAINTENANCE
  // ═══════════════════════════════════════════════════════════════
  await upsert('preventive_maintenance', [
    { id: 'pm-pool',    property_id: PID, name: 'Tratamento piscina',         area: 'Piscina',    frequency_days: 7,   last_done: addDays(TODAY, -5).toISOString(), next_due: addDays(TODAY, 2).toISOString(),   supplier_id: 'sup-pool', supplier_name: 'Piscinas Azul Ltda', type: 'Química' },
    { id: 'pm-ac',      property_id: PID, name: 'Limpeza filtros AC',         area: 'Apartamentos', frequency_days: 90, last_done: addDays(TODAY, -70).toISOString(), next_due: addDays(TODAY, 20).toISOString(), supplier_id: 'sup-hvac', supplier_name: 'Clima Total Engenharia', type: 'Preventiva' },
    { id: 'pm-boiler',  property_id: PID, name: 'Revisão caldeira',           area: 'Técnica',    frequency_days: 180, last_done: addDays(TODAY, -160).toISOString(), next_due: addDays(TODAY, 20).toISOString(), type: 'Inspeção' },
    { id: 'pm-fire',    property_id: PID, name: 'Teste extintores',           area: 'Segurança',  frequency_days: 365, last_done: addDays(TODAY, -330).toISOString(), next_due: addDays(TODAY, 35).toISOString(), type: 'Conformidade' },
  ])

  // ═══════════════════════════════════════════════════════════════
  // 11. CHECKLIST TEMPLATES + ITEMS + EXECUTIONS
  // ═══════════════════════════════════════════════════════════════
  const TEMPLATES = [
    {
      id: 'ct-arrumacao', name: 'Arrumação diária de apartamento', area: 'Apartamentos',
      recurrence: 'daily', role: 'housekeeping', minutes: 30,
      description: 'Limpeza e preparação do quarto após saída do hóspede.',
      items: [
        { id: 'ci-arr-01', desc: 'Trocar roupa de cama',       required: true },
        { id: 'ci-arr-02', desc: 'Aspirar e passar pano',      required: true },
        { id: 'ci-arr-03', desc: 'Limpar banheiro por completo', required: true },
        { id: 'ci-arr-04', desc: 'Repor amenities',            required: true },
        { id: 'ci-arr-05', desc: 'Conferir frigobar',          required: false },
      ],
    },
    {
      id: 'ct-ronda', name: 'Ronda noturna', area: 'Áreas comuns',
      recurrence: 'daily', role: 'front_desk', minutes: 20,
      description: 'Inspeção de segurança nas áreas comuns antes do fechamento.',
      items: [
        { id: 'ci-ron-01', desc: 'Trancar portas externas',    required: true },
        { id: 'ci-ron-02', desc: 'Verificar iluminação de emergência', required: true },
        { id: 'ci-ron-03', desc: 'Fechar piscina e spa',        required: true },
        { id: 'ci-ron-04', desc: 'Conferir cozinha desligada',  required: true },
      ],
    },
    {
      id: 'ct-inspec', name: 'Inspeção semanal de manutenção', area: 'Técnica',
      recurrence: 'weekly', role: 'maintenance', minutes: 60,
      description: 'Verificação preventiva das instalações.',
      items: [
        { id: 'ci-ins-01', desc: 'Testar detectores de fumaça', required: true },
        { id: 'ci-ins-02', desc: 'Inspeção visual da piscina',  required: true },
        { id: 'ci-ins-03', desc: 'Testar geradores',            required: true },
        { id: 'ci-ins-04', desc: 'Verificar pressão da caldeira', required: true },
        { id: 'ci-ins-05', desc: 'Anotações e fotos das áreas verificadas', required: false },
      ],
    },
  ]
  await upsert('checklist_templates', TEMPLATES.map(t => ({
    id: t.id, property_id: PID, name: t.name, area: t.area,
    recurrence: t.recurrence, assigned_to_role: t.role,
    estimated_minutes: t.minutes, description: t.description,
  })))
  await upsert('checklist_items', TEMPLATES.flatMap(t =>
    t.items.map((it, i) => ({
      id: it.id, template_id: t.id, description: it.desc,
      required: it.required, sort_order: i, estimated_minutes: Math.round(t.minutes / t.items.length),
    }))
  ))

  // Executions: 6 mixing pending/completed/in_progress
  const EXEC = [
    { id: 'ce-001', tmpl: 'ct-arrumacao', who: 'st-marcela',  whoName: 'Marcela Ferreira', due: 0,  status: 'completed',   pct: 100 },
    { id: 'ce-002', tmpl: 'ct-arrumacao', who: 'st-marcela',  whoName: 'Marcela Ferreira', due: 0,  status: 'in_progress', pct: 60 },
    { id: 'ce-003', tmpl: 'ct-arrumacao', who: 'st-marcela',  whoName: 'Marcela Ferreira', due: 0,  status: 'pending',     pct: 0 },
    { id: 'ce-004', tmpl: 'ct-ronda',     who: 'st-roberto',  whoName: 'Roberto Dias',     due: 0,  status: 'pending',     pct: 0 },
    { id: 'ce-005', tmpl: 'ct-ronda',     who: 'st-roberto',  whoName: 'Roberto Dias',     due: -1, status: 'completed',   pct: 100 },
    { id: 'ce-006', tmpl: 'ct-inspec',    who: 'st-paulo',    whoName: 'Paulo Mendes',     due: -2, status: 'overdue',     pct: 40 },
  ] as const
  await upsert('checklist_executions', EXEC.map(e => ({
    id: e.id, template_id: e.tmpl, property_id: PID,
    assigned_to: e.who, assigned_to_name: e.whoName,
    status: e.status, completion_percentage: e.pct,
    due_date: atHour(addDays(TODAY, e.due), 17).toISOString(),
    completed_at: e.status === 'completed' ? atHour(addDays(TODAY, e.due), 16, 30).toISOString() : null,
    area: TEMPLATES.find(t => t.id === e.tmpl)?.area,
  })))

  // Item executions: mark items completed per percentage
  await del('checklist_item_executions', 'execution_id', EXEC.map(e => e.id))
  const itemExecs: Row[] = []
  for (const e of EXEC) {
    const tmpl = TEMPLATES.find(t => t.id === e.tmpl)!
    const nDone = Math.round(tmpl.items.length * (e.pct / 100))
    for (let i = 0; i < tmpl.items.length; i++) {
      itemExecs.push({
        execution_id: e.id, item_id: tmpl.items[i].id,
        completed: i < nDone,
        completed_at: i < nDone ? atHour(addDays(TODAY, e.due), 16, 10 + i).toISOString() : null,
      })
    }
  }
  await upsert('checklist_item_executions', itemExecs, 'id')

  // ═══════════════════════════════════════════════════════════════
  // 12. INVENTORY
  // ═══════════════════════════════════════════════════════════════
  const INV = [
    { id: 'inv-001', name: 'Azeite extra virgem 500ml', cat: 'food',      qty: 8,  min: 4,  unit: 'garrafa', brand: 'Andorinha' },
    { id: 'inv-002', name: 'Arroz agulhinha 5kg',       cat: 'food',      qty: 6,  min: 3,  unit: 'saco',    brand: 'Tio João' },
    { id: 'inv-003', name: 'Feijão preto 1kg',          cat: 'food',      qty: 12, min: 6,  unit: 'pacote' },
    { id: 'inv-004', name: 'Café especial 500g',        cat: 'food',      qty: 4,  min: 6,  unit: 'pacote',  brand: 'Octavio' },
    { id: 'inv-005', name: 'Farinha de trigo',          cat: 'food',      qty: 8,  min: 3,  unit: 'pacote' },
    { id: 'inv-006', name: 'Vinho tinto Reserva',       cat: 'beverage',  qty: 14, min: 10, unit: 'garrafa', brand: 'Vale Dourado' },
    { id: 'inv-007', name: 'Vinho branco Sauvignon',    cat: 'beverage',  qty: 6,  min: 10, unit: 'garrafa', brand: 'Vale Dourado' },
    { id: 'inv-008', name: 'Espumante brut',            cat: 'beverage',  qty: 9,  min: 6,  unit: 'garrafa' },
    { id: 'inv-009', name: 'Água mineral 500ml',        cat: 'beverage',  qty: 48, min: 24, unit: 'garrafa' },
    { id: 'inv-010', name: 'Detergente neutro 5L',      cat: 'cleaning',  qty: 5,  min: 3,  unit: 'galão' },
    { id: 'inv-011', name: 'Desinfetante lavanda',      cat: 'cleaning',  qty: 3,  min: 4,  unit: 'litro' },
    { id: 'inv-012', name: 'Álcool 70% 1L',             cat: 'cleaning',  qty: 12, min: 8,  unit: 'frasco' },
    { id: 'inv-013', name: 'Shampoo individual 30ml',   cat: 'amenities', qty: 56, min: 30, unit: 'frasco' },
    { id: 'inv-014', name: 'Condicionador 30ml',        cat: 'amenities', qty: 52, min: 30, unit: 'frasco' },
    { id: 'inv-015', name: 'Sabonete barra 25g',        cat: 'amenities', qty: 80, min: 40, unit: 'unidade' },
    { id: 'inv-016', name: 'Kit escova dental',         cat: 'amenities', qty: 22, min: 20, unit: 'kit' },
    { id: 'inv-017', name: 'Cloro granulado',           cat: 'pool',      qty: 6,  min: 4,  unit: 'kg' },
    { id: 'inv-018', name: 'pH minus',                  cat: 'pool',      qty: 2,  min: 2,  unit: 'litro' },
    { id: 'inv-019', name: 'Adubo orgânico',            cat: 'garden',    qty: 4,  min: 2,  unit: 'saco' },
    { id: 'inv-020', name: 'Papel higiênico premium',   cat: 'amenities', qty: 120, min: 60, unit: 'rolo' },
  ] as const
  await upsert('inventory_items', INV.map(i => ({
    id: i.id, property_id: PID, name: i.name, category: i.cat,
    current_quantity: i.qty, minimum_threshold: i.min, unit: i.unit,
    preferred_brand: 'brand' in i ? i.brand : null,
    last_restocked: addDays(TODAY, -Math.floor(Math.random() * 14) - 1).toISOString(),
    status: i.qty < i.min ? (i.qty < i.min * 0.5 ? 'critical' : 'low') : 'ok',
  })))

  // ═══════════════════════════════════════════════════════════════
  // 13. DELIVERIES
  // ═══════════════════════════════════════════════════════════════
  await upsert('deliveries', [
    { id: 'dl-001', property_id: PID, description: 'Reposição de amenities — 200 kits', category: 'amenities', status: 'in_transit', carrier: 'Jadlog', tracking_code: 'JD1234567BR', ordered_at: addDays(TODAY, -2).toISOString(), estimated_arrival: addDays(TODAY, 2).toISOString(), recipient_id: 'st-marcela', recipient_name: 'Marcela Ferreira', supplier: 'Higiene Pro' },
    { id: 'dl-002', property_id: PID, description: '12 garrafas vinho tinto Reserva',   category: 'beverage',  status: 'arrived',    carrier: 'Correios', tracking_code: 'OK987654321BR', ordered_at: addDays(TODAY, -5).toISOString(), estimated_arrival: addDays(TODAY, -1).toISOString(), arrived_at: addDays(TODAY, -1).toISOString(), recipient_id: 'st-juliana', recipient_name: 'Juliana Costa', supplier: 'Vinícola Vale Dourado', storage_location: 'Adega climatizada' },
    { id: 'dl-003', property_id: PID, description: 'Peças para AC suíte 301',           category: 'maintenance', status: 'received', carrier: 'Loggi', ordered_at: addDays(TODAY, -8).toISOString(), arrived_at: addDays(TODAY, -4).toISOString(), received_by: 'Paulo', recipient_id: 'st-paulo', recipient_name: 'Paulo Mendes', supplier: 'Clima Total Engenharia' },
  ])

  // ═══════════════════════════════════════════════════════════════
  // 14. GYM EQUIPMENT + WELLNESS SESSIONS + AUTOMATIONS
  // ═══════════════════════════════════════════════════════════════
  await upsert('gym_equipment', [
    { id: 'gym-esteira',   property_id: PID, name: 'Esteira',        model: 'Technogym Run 1000',    area: 'Cardio',    total_hours_used: 186,  maintenance_interval_hours: 200, status: 'maintenance_due',       next_maintenance_due: addDays(TODAY, 3).toISOString(),  last_used: addDays(TODAY, -1).toISOString() },
    { id: 'gym-bike',      property_id: PID, name: 'Bicicleta',      model: 'Technogym Bike Forma',  area: 'Cardio',    total_hours_used: 120,  maintenance_interval_hours: 200, status: 'operational',           next_maintenance_due: addDays(TODAY, 18).toISOString(), last_used: addDays(TODAY, 0).toISOString() },
    { id: 'gym-elliptical',property_id: PID, name: 'Elíptico',       model: 'Technogym Vario',       area: 'Cardio',    total_hours_used: 92,   maintenance_interval_hours: 200, status: 'operational',           next_maintenance_due: addDays(TODAY, 28).toISOString(), last_used: addDays(TODAY, -2).toISOString() },
    { id: 'gym-multiuse',  property_id: PID, name: 'Estação multiuso', model: 'Technogym Multipower', area: 'Musculação', total_hours_used: 64,  maintenance_interval_hours: 300, status: 'operational',           next_maintenance_due: addDays(TODAY, 45).toISOString(), last_used: addDays(TODAY, -3).toISOString() },
    { id: 'gym-row',       property_id: PID, name: 'Remo',           model: 'Technogym Skillrow',    area: 'Cardio',    total_hours_used: 48,   maintenance_interval_hours: 200, status: 'offline',               next_maintenance_due: addDays(TODAY, -2).toISOString(), last_used: addDays(TODAY, -12).toISOString() },
  ])

  const WELLNESS_GUESTS = ['hg-maria', 'hg-joao', 'hg-ana']
  const sessions: Row[] = []
  for (let i = 0; i < 18; i++) {
    const off = -Math.floor(Math.random() * 14)
    const g = WELLNESS_GUESTS[i % WELLNESS_GUESTS.length]
    const dur = 25 + Math.floor(Math.random() * 40)
    const start = atHour(addDays(TODAY, off), 6 + Math.floor(Math.random() * 12), Math.floor(Math.random() * 60))
    const end = new Date(start.getTime() + dur * 60000)
    sessions.push({
      id: `ws-${i.toString().padStart(3, '0')}`,
      property_id: PID, user_id: g,
      user_name: { 'hg-maria': 'Maria Silva', 'hg-joao': 'João Santos', 'hg-ana': 'Ana Paula Oliveira' }[g],
      start_time: start.toISOString(), end_time: end.toISOString(), duration_minutes: dur,
      calories_burned: Math.floor(dur * (6 + Math.random() * 6)),
      moves: Math.floor(300 + Math.random() * 1500),
      heart_rate_avg: 110 + Math.floor(Math.random() * 40),
      heart_rate_max: 150 + Math.floor(Math.random() * 30),
      equipment_used: i % 3 === 0 ? ['gym-esteira'] : i % 3 === 1 ? ['gym-bike', 'gym-multiuse'] : ['gym-elliptical'],
      exercises: i % 3 === 2 ? [{ name: 'Elíptico', duration: dur, zone: 'aeróbica' }] : [],
      source: i % 4 === 0 ? 'technogym' : 'manual',
    })
  }
  await upsert('wellness_sessions', sessions)

  await upsert('wellness_automations', [
    { id: 'wa-post',   property_id: PID, type: 'post_workout_cleanup',   enabled: true,  delay_minutes: 30, assign_to_role: 'housekeeping', description: 'Higienização após cada sessão de treino.' },
    { id: 'wa-heavy',  property_id: PID, type: 'heavy_workout_nutrition', enabled: true,  delay_minutes: 10, assign_to_role: 'food_beverage', description: 'Oferecer snack proteico após treino intenso (>45 min).' },
    { id: 'wa-equip',  property_id: PID, type: 'equipment_cleaning',     enabled: true,  delay_minutes: 0,  assign_to_role: 'housekeeping', description: 'Limpeza de equipamentos a cada 5 usos.' },
    { id: 'wa-guest',  property_id: PID, type: 'guest_workout_protocol', enabled: false, delay_minutes: 0,  assign_to_role: 'front_desk',   description: 'Enviar instruções de segurança para novo hóspede.' },
    { id: 'wa-idle',   property_id: PID, type: 'idle_deep_clean',         enabled: true,  delay_minutes: 120, assign_to_role: 'housekeeping', description: 'Faxina profunda após 2h sem uso.' },
  ], 'property_id,type')

  // ═══════════════════════════════════════════════════════════════
  // 15. STAFF SHIFTS (next 7 days)
  // ═══════════════════════════════════════════════════════════════
  const shifts: Row[] = []
  for (let d = 0; d < 7; d++) {
    const day = addDays(TODAY, d)
    // Morning housekeeping shift
    shifts.push({
      id: `sh-m-${ymd(day)}`, property_id: PID, staff_id: 'st-marcela',
      starts_at: atHour(day, 8).toISOString(), ends_at: atHour(day, 16).toISOString(),
      role: 'housekeeping', status: d === 0 ? 'confirmed' : 'scheduled',
      created_by: 'Lucas',
    })
    // Front desk split day/night
    shifts.push({
      id: `sh-fd-${ymd(day)}`, property_id: PID, staff_id: 'st-roberto',
      starts_at: atHour(day, 7).toISOString(), ends_at: atHour(day, 19).toISOString(),
      role: 'front_desk', status: d === 0 ? 'confirmed' : 'scheduled',
      created_by: 'Lucas',
    })
    // Maintenance weekdays only
    if (day.getUTCDay() >= 1 && day.getUTCDay() <= 5) {
      shifts.push({
        id: `sh-mt-${ymd(day)}`, property_id: PID, staff_id: 'st-paulo',
        starts_at: atHour(day, 9).toISOString(), ends_at: atHour(day, 17).toISOString(),
        role: 'maintenance', status: 'scheduled',
        created_by: 'Lucas',
      })
    }
    // F&B evenings
    shifts.push({
      id: `sh-fb-${ymd(day)}`, property_id: PID, staff_id: 'st-juliana',
      starts_at: atHour(day, 15).toISOString(), ends_at: atHour(day, 23).toISOString(),
      role: 'food_beverage', status: d === 0 ? 'confirmed' : 'scheduled',
      created_by: 'Lucas',
    })
  }
  await upsert('staff_shifts', shifts)

  // ═══════════════════════════════════════════════════════════════
  // 16. TIME CLOCK ENTRIES (last 3 days, pairs of in/out)
  // ═══════════════════════════════════════════════════════════════
  const clocks: Row[] = []
  for (let d = -2; d <= 0; d++) {
    const day = addDays(TODAY, d)
    const staffOnShift = [
      { id: 'st-marcela', ci: 8, co: 16 },
      { id: 'st-roberto', ci: 7, co: 19 },
      { id: 'st-juliana', ci: 15, co: 23 },
    ]
    for (const s of staffOnShift) {
      clocks.push({
        id: `tc-${s.id}-${ymd(day)}-in`, property_id: PID, staff_id: s.id,
        kind: 'clock_in', at: atHour(day, s.ci, Math.floor(Math.random() * 10)).toISOString(),
      })
      if (d < 0 || s.co <= new Date().getUTCHours()) {
        clocks.push({
          id: `tc-${s.id}-${ymd(day)}-out`, property_id: PID, staff_id: s.id,
          kind: 'clock_out', at: atHour(day, s.co, Math.floor(Math.random() * 10)).toISOString(),
        })
      }
    }
  }
  await upsert('time_clock_entries', clocks)

  // ═══════════════════════════════════════════════════════════════
  // 17. CERTIFICATIONS + EMERGENCY CONTACTS
  // ═══════════════════════════════════════════════════════════════
  await upsert('staff_certifications', [
    { id: 'cert-001', staff_id: 'st-marcela', name: 'NR-35 Trabalho em Altura', issuer: 'SESI',   category: 'safety',     issued_at: ymd(addDays(TODAY, -400)), expires_at: ymd(addDays(TODAY, 330))  },
    { id: 'cert-002', staff_id: 'st-paulo',   name: 'NR-10 Eletricista',        issuer: 'SENAI',  category: 'safety',     issued_at: ymd(addDays(TODAY, -600)), expires_at: ymd(addDays(TODAY, 130))  },
    { id: 'cert-003', staff_id: 'st-paulo',   name: 'Curso de piscinas',        issuer: 'ABIHPEC', category: 'pool_safety', issued_at: ymd(addDays(TODAY, -200)), expires_at: ymd(addDays(TODAY, 530)) },
    { id: 'cert-004', staff_id: 'st-juliana', name: 'Manipulação de alimentos', issuer: 'SENAC',  category: 'food_safety', issued_at: ymd(addDays(TODAY, -300)), expires_at: ymd(addDays(TODAY, 430)) },
    { id: 'cert-005', staff_id: 'st-roberto', name: 'Primeiros socorros',        issuer: 'Cruz Vermelha', category: 'first_aid', issued_at: ymd(addDays(TODAY, -150)), expires_at: ymd(addDays(TODAY, 580)) },
    { id: 'cert-006', staff_id: 'st-marcela', name: 'Curso hotelaria Senac',    issuer: 'SENAC',  category: 'hospitality', issued_at: ymd(addDays(TODAY, -800)), expires_at: null },
  ])
  await upsert('emergency_contacts', [
    { id: 'ec-001', staff_id: 'st-marcela', name: 'Antônio Ferreira',  relationship: 'cônjuge', phone: '+55 11 98111-0001', is_primary: true },
    { id: 'ec-002', staff_id: 'st-roberto', name: 'Patrícia Dias',     relationship: 'mãe',     phone: '+55 11 98222-0002', is_primary: true },
    { id: 'ec-003', staff_id: 'st-paulo',   name: 'Sandra Mendes',     relationship: 'cônjuge', phone: '+55 11 98333-0003', is_primary: true },
    { id: 'ec-004', staff_id: 'st-paulo',   name: 'Fernando Mendes',   relationship: 'pai',     phone: '+55 11 98333-0013', is_primary: false },
    { id: 'ec-005', staff_id: 'st-juliana', name: 'Ricardo Costa',     relationship: 'irmão',   phone: '+55 11 98444-0004', is_primary: true },
  ])

  // ═══════════════════════════════════════════════════════════════
  // 18. SCHEDULE EVENTS / SHOPPING / MENU / NOTIFICATIONS / DIGEST
  // ═══════════════════════════════════════════════════════════════
  await upsert('schedule_events', [
    { id: 'se-001', property_id: PID, title: 'Jantar romântico Suíte 301', type: 'guest_experience', start_time: atHour(TODAY, 20).toISOString(),     end_time: atHour(TODAY, 22).toISOString(),     description: 'Montagem especial na varanda para Ana & companheiro.', guest_count: 2, operational_impact: ['food_beverage', 'housekeeping'], color: '#d4a574' },
    { id: 'se-002', property_id: PID, title: 'Manutenção piscina',         type: 'maintenance',       start_time: atHour(addDays(TODAY, 2), 8).toISOString(),  end_time: atHour(addDays(TODAY, 2), 12).toISOString(),  description: 'Troca de filtros e limpeza profunda.', operational_impact: ['pool'], color: '#6b8e7f' },
    { id: 'se-003', property_id: PID, title: 'Brunch de domingo',          type: 'event',             start_time: atHour(addDays(TODAY, 4), 10).toISOString(), end_time: atHour(addDays(TODAY, 4), 13).toISOString(), description: 'Brunch com produtores locais.', guest_count: 12, operational_impact: ['food_beverage'], color: '#a08060' },
  ])

  await upsert('shopping_items', [
    { id: 'sh-001', property_id: PID, name: 'Pão artesanal',       quantity: 6, unit: 'unidade', store: 'Padaria Central',      category: 'food',    purchased: false },
    { id: 'sh-002', property_id: PID, name: 'Ovos caipiras',       quantity: 2, unit: 'dúzia',   store: 'Feira orgânica',       category: 'food',    purchased: false },
    { id: 'sh-003', property_id: PID, name: 'Frutas da estação',   quantity: 5, unit: 'kg',      store: 'Feira orgânica',       category: 'food',    purchased: false },
    { id: 'sh-004', property_id: PID, name: 'Flores para lobby',   quantity: 3, unit: 'buquê',   store: 'Floricultura do bairro', category: 'decor',   purchased: false },
    { id: 'sh-005', property_id: PID, name: 'Papel toalha premium', quantity: 4, unit: 'pacote',  store: 'Atacadão',              category: 'amenities', purchased: true, price: 86.40 },
    { id: 'sh-006', property_id: PID, name: 'Leite integral 1L',   quantity: 12, unit: 'caixa',  store: 'Atacadão',              category: 'food',    purchased: true, price: 59.88 },
    { id: 'sh-007', property_id: PID, name: 'Azeite trufado',       quantity: 2, unit: 'garrafa', store: 'Empório Gourmet',      category: 'food',    purchased: false },
    { id: 'sh-008', property_id: PID, name: 'Velas aromáticas',     quantity: 8, unit: 'unidade', store: 'Casa & Decoração',     category: 'amenities', purchased: false },
  ])

  await upsert('daily_menus', Array.from({ length: 7 }, (_, i) => {
    const d = addDays(TODAY, i)
    return {
      id: `dm-${ymd(d)}`, property_id: PID, date: ymd(d),
      meals: [
        { meal: 'café da manhã', items: ['Pães artesanais', 'Ovos mexidos com ervas', 'Fruta da estação', 'Café especial'] },
        { meal: 'almoço',        items: ['Salada verde', 'Filé de pescada ao molho de alcaparras', 'Arroz com amêndoas', 'Sobremesa do dia'] },
        { meal: 'jantar',        items: ['Couvert', 'Risoto de funghi', 'Petit gateau'] },
      ],
    }
  }), 'id')

  await upsert('notifications', [
    { id: 'no-001', property_id: PID, type: 'maintenance_alert', title: 'Chamado urgente aberto', message: 'Fechadura eletrônica do 102 travando (urgent).',  priority: 'high',    recipient_role: ['manager'], icon: 'alert-triangle' },
    { id: 'no-002', property_id: PID, type: 'inventory_low',      title: 'Estoque baixo',           message: 'Vinho branco Sauvignon abaixo do mínimo.',         priority: 'normal',  recipient_role: ['manager', 'food_beverage'], icon: 'package' },
    { id: 'no-003', property_id: PID, type: 'checklist_overdue',  title: 'Checklist em atraso',     message: 'Inspeção semanal de manutenção venceu 2 dias atrás.', priority: 'high',  recipient_role: ['manager'], icon: 'clock' },
    { id: 'no-004', property_id: PID, type: 'delivery_arrived',   title: 'Entrega recebida',        message: '12 garrafas vinho tinto Reserva — armazenadas na adega.', priority: 'normal', recipient_role: ['manager', 'food_beverage'], icon: 'truck' },
    { id: 'no-005', property_id: PID, type: 'performance',         title: 'Marcela em destaque',     message: 'Score 92 em abril — agende um agradecimento formal.', priority: 'normal', recipient_role: ['manager'], icon: 'star' },
  ])

  const prevMonth = monthKey(addDays(TODAY, -30))
  await upsert('monthly_digests', [
    { id: `md-${prevMonth}-${PID}`, property_id: PID, month: prevMonth, total_spent: 28400, budget_usage_pct: 81.1, opex: 18300, capex: 10100, highlights: [{ type: 'insight', text: 'Gastos 19% abaixo do orçamento.' }, { type: 'alert', text: 'CAPEX spa consumiu R$ 10.100.' }] },
    { id: `md-${mb}-${PID}`,         property_id: PID, month: mb,       total_spent: 16800, budget_usage_pct: 48.0, opex: 14200, capex: 2600,  highlights: [{ type: 'insight', text: 'Ritmo atual projeta ~R$ 32k para o mês.' }] },
  ])

  // ═══════════════════════════════════════════════════════════════
  console.log('\n═══════════════════════════════════════════')
  console.log('  Todas as áreas populadas')
  console.log('═══════════════════════════════════════════')
  console.log('  Login:    http://localhost:3001/login')
  console.log('  Email:    lucas@hotelcoach.dev')
  console.log('  Senha:    (MH_ADMIN_PASSWORD)')
  console.log('═══════════════════════════════════════════\n')
}

main().catch(e => { console.error(e); process.exit(1) })
