/**
 * Seed script — populates Supabase with initial Mobius Hotel data.
 *
 * Expects NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SECRET_KEY in .env.local
 * (copy from .env.local.example and fill in).
 *
 * Run: npx tsx scripts/seed.ts
 */
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { createClient } from '@supabase/supabase-js'

// Load .env.local so `npx tsx` sees the same env as `next dev`.
try {
  const raw = readFileSync(resolve(process.cwd(), '.env.local'), 'utf-8')
  for (const line of raw.split('\n')) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/i)
    if (!m) continue
    const [, key, val] = m
    if (!process.env[key]) process.env[key] = val.replace(/^["']|["']$/g, '')
  }
} catch {
  // ignore — env can also be exported externally
}

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL
const SERVICE_KEY = process.env.SUPABASE_SECRET_KEY

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('❌ Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SECRET_KEY in env.')
  console.error('   Copy .env.local.example → .env.local and fill them in.')
  process.exit(1)
}

const supabase = createClient(SUPABASE_URL, SERVICE_KEY)

async function insert(table: string, rows: Record<string, unknown>[]) {
  const { error } = await supabase.from(table).upsert(rows, { onConflict: 'id' })
  if (error) console.error(`❌ ${table}:`, error.message)
  else console.log(`✅ ${table}: ${rows.length} rows`)
}

async function seed() {
  console.log('🌱 Seeding Mobius Hotel database...\n')

  // ─── Properties ───
  await insert('properties', [
    { id: 'sp-alphaville', name: 'Residência Principal', location: 'São Paulo, SP', type: 'primary', photo_url: 'https://images.unsplash.com/photo-1613490493576-7fde63acd811?w=400', bedrooms: 6, bathrooms: 8, sq_meters: 1200, status: 'active' },
    { id: 'rj-buzios', name: 'Casa de Praia', location: 'Rio de Janeiro, RJ', type: 'vacation', photo_url: 'https://images.unsplash.com/photo-1499793983690-e29da59ef1c2?w=400', bedrooms: 4, bathrooms: 5, sq_meters: 450, status: 'active' },
    { id: 'sp-fazenda', name: 'Fazenda do Campo', location: 'Serra, SP', type: 'ranch', photo_url: 'https://images.unsplash.com/photo-1510798831971-661eb04b3739?w=400', bedrooms: 5, bathrooms: 4, sq_meters: 800, status: 'active' },
  ])

  // ─── Profiles ───
  await insert('profiles', [
    { id: 'thiago', name: 'Rafael Almeida', email: 'rafael@example.com', phone: '+55 11 99999-0001', role: 'owner', active: true, property_id: 'sp-alphaville' },
    { id: 'maira', name: 'Clara Almeida', email: 'clara@example.com', phone: '+55 11 99999-0002', role: 'owner', active: true, property_id: 'sp-alphaville' },
    { id: 'fernanda', name: 'Fernanda Oliveira', email: 'fernanda@example.com', phone: '+55 11 99999-0003', role: 'manager', staff_role: 'general', active: true, property_id: 'sp-alphaville' },
    { id: 'maria', name: 'Maria Silva', email: 'maria@example.com', phone: '+55 11 99999-0004', role: 'staff', staff_role: 'housekeeper', active: true, property_id: 'sp-alphaville' },
    { id: 'joao', name: 'João Ferreira', email: 'joao@example.com', phone: '+55 11 99999-0005', role: 'staff', staff_role: 'chef', active: true, property_id: 'sp-alphaville' },
    { id: 'carlos', name: 'Carlos Mendes', email: 'carlos@example.com', phone: '+55 11 99999-0006', role: 'staff', staff_role: 'gardener', active: true, property_id: 'sp-alphaville' },
    { id: 'pedro', name: 'Pedro Santos', email: 'pedro@example.com', phone: '+55 11 99999-0007', role: 'staff', staff_role: 'driver', active: true, property_id: 'sp-alphaville' },
    { id: 'ana', name: 'Ana Costa', email: 'ana@example.com', phone: '+55 11 99999-0008', role: 'staff', staff_role: 'pool_tech', active: true, property_id: 'sp-alphaville' },
  ])

  // ─── Staff Members ───
  await insert('staff_members', [
    { id: 'fernanda', property_id: 'sp-alphaville', on_duty: true, tasks_today: 8, tasks_completed: 5 },
    { id: 'maria', property_id: 'sp-alphaville', on_duty: true, tasks_today: 6, tasks_completed: 4 },
    { id: 'joao', property_id: 'sp-alphaville', on_duty: true, tasks_today: 4, tasks_completed: 3 },
    { id: 'carlos', property_id: 'sp-alphaville', on_duty: true, tasks_today: 5, tasks_completed: 5 },
    { id: 'pedro', property_id: 'sp-alphaville', on_duty: false, tasks_today: 3, tasks_completed: 3 },
    { id: 'ana', property_id: 'sp-alphaville', on_duty: true, tasks_today: 3, tasks_completed: 1 },
  ])

  // ─── Suppliers ───
  await insert('suppliers', [
    { id: 'sup-001', property_id: 'sp-alphaville', name: 'Lavanderia Premium SP', service_type: 'Lavanderia', phone: '+55 11 3333-0001', email: 'contato@lavanderiasp.com.br', rating: 5, total_spent: 28800 },
    { id: 'sup-002', property_id: 'sp-alphaville', name: 'TechCool Ar Condicionado', service_type: 'Manutenção AC', phone: '+55 11 3333-0002', email: 'servicos@techcool.com.br', rating: 4, total_spent: 12400 },
    { id: 'sup-003', property_id: 'sp-alphaville', name: 'Jardins & Cia', service_type: 'Jardinagem e Paisagismo', phone: '+55 11 3333-0003', email: 'jardins@jardinsecia.com.br', rating: 5, total_spent: 18600 },
    { id: 'sup-004', property_id: 'sp-alphaville', name: 'Pest Control SP', service_type: 'Controle de Pragas', phone: '+55 11 3333-0004', email: 'agendamento@pestcontrolsp.com.br', rating: 4, total_spent: 4800 },
    { id: 'sup-005', property_id: 'sp-alphaville', name: 'Eletricista Silva', service_type: 'Elétrica e Hidráulica', phone: '+55 11 99999-0011', rating: 5, total_spent: 8200 },
  ])

  const now = Date.now()
  const day = 24 * 60 * 60 * 1000

  // ─── CAPEX Projects (before expenses/approvals due to FK) ───
  await insert('capex_projects', [
    { id: 'capex-001', property_id: 'sp-alphaville', name: 'Troca da bomba e filtro da piscina principal', description: 'Substituição do conjunto motor-filtro de 2018.', total_budget: 28000, start_date: new Date(now - 25 * day).toISOString(), expected_end_date: new Date(now + 10 * day).toISOString(), status: 'in_progress', business_case: 'Bomba atual com falhas recorrentes. Nova bomba reduz consumo elétrico em ~40%.', payback_months: 14, proposed_by: 'fernanda', approved_by: 'thiago', photo_urls: ['https://images.unsplash.com/photo-1519389950473-47ba0277781c?w=400'] },
    { id: 'capex-002', property_id: 'sp-alphaville', name: 'Reforma do spa e área wellness', description: 'Atualização do deck, iluminação cênica e automação da sauna.', total_budget: 85000, start_date: new Date(now + 15 * day).toISOString(), expected_end_date: new Date(now + 75 * day).toISOString(), status: 'approved', business_case: 'Área atual data de 2015. Reforma adiciona controle remoto via app.', proposed_by: 'fernanda', approved_by: 'thiago', photo_urls: ['https://images.unsplash.com/photo-1540541338287-41700207dee6?w=400'] },
    { id: 'capex-003', property_id: 'sp-alphaville', name: 'Sistema de automação de iluminação (fase 1)', description: 'Instalação de cenas Lutron nos ambientes sociais e suítes.', total_budget: 45000, start_date: new Date(now + 30 * day).toISOString(), expected_end_date: new Date(now + 60 * day).toISOString(), status: 'proposed', business_case: 'Controle único de iluminação via app. Economia elétrica 15-20%.', payback_months: 42, proposed_by: 'fernanda', photo_urls: [] },
  ])

  // ─── Expenses ───
  await insert('expenses', [
    { id: 'exp-001', property_id: 'sp-alphaville', date: new Date(now - 2 * day).toISOString(), amount: 3200, category: 'Alimentação', supplier_id: 'sup-001', supplier_name: 'Mercado Premium SP', description: 'Compras semanais', registered_by: 'fernanda', status: 'registered', expense_type: 'opex', is_guest_related: false },
    { id: 'exp-002', property_id: 'sp-alphaville', date: new Date(now - 3 * day).toISOString(), amount: 1850, category: 'Manutenção', supplier_id: 'sup-002', supplier_name: 'TechCool Ar Condicionado', description: 'Limpeza filtros AC', registered_by: 'fernanda', status: 'approved', approved_by: 'thiago', expense_type: 'opex', is_guest_related: false },
    { id: 'exp-003', property_id: 'sp-alphaville', date: new Date(now - 5 * day).toISOString(), amount: 2400, category: 'Lavanderia', supplier_name: 'Lavanderia Premium SP', description: 'Enxoval completo mensal', registered_by: 'fernanda', status: 'registered', expense_type: 'opex', is_guest_related: false },
    { id: 'exp-004', property_id: 'sp-alphaville', date: new Date(now - 7 * day).toISOString(), amount: 4800, category: 'Alimentação', supplier_name: 'Empório Santa Mônica', description: 'Vinhos e bebidas mensais', registered_by: 'joao', status: 'registered', expense_type: 'opex', is_guest_related: false },
    { id: 'exp-005', property_id: 'sp-alphaville', date: new Date(now - 10 * day).toISOString(), amount: 1200, category: 'Jardim/Piscina', supplier_name: 'Jardins & Cia', description: 'Flores e plantas mensais', registered_by: 'carlos', status: 'registered', expense_type: 'opex', is_guest_related: false },
    { id: 'exp-006', property_id: 'sp-alphaville', date: new Date(now - 12 * day).toISOString(), amount: 960, category: 'Limpeza', description: 'Produtos de limpeza premium', registered_by: 'maria', status: 'registered', expense_type: 'opex', is_guest_related: false },
    { id: 'exp-007', property_id: 'sp-alphaville', date: new Date(now - 15 * day).toISOString(), amount: 8500, category: 'Eventos', description: 'Jantar de gala para 20 pessoas', registered_by: 'fernanda', status: 'approved', approved_by: 'maira', expense_type: 'opex', is_guest_related: true },
    { id: 'exp-008', property_id: 'sp-alphaville', date: new Date(now - 18 * day).toISOString(), amount: 3240, category: 'Veículos', description: 'Revisão + combustível mensal', registered_by: 'pedro', status: 'registered', expense_type: 'opex', is_guest_related: false },
    { id: 'exp-009', property_id: 'sp-alphaville', date: new Date(now - 20 * day).toISOString(), amount: 1800, category: 'Amenities', supplier_name: 'Sephora', description: 'Amenities suítes — reposição', registered_by: 'maria', status: 'registered', expense_type: 'opex', is_guest_related: false },
    { id: 'exp-010', property_id: 'sp-alphaville', date: new Date(now - 1 * day).toISOString(), amount: 6700, category: 'Alimentação', supplier_name: 'Peixaria Atlantis', description: 'Frutos do mar para evento especial', registered_by: 'joao', status: 'registered', expense_type: 'opex', is_guest_related: true },
    { id: 'exp-cap-001', property_id: 'sp-alphaville', date: new Date(now - 22 * day).toISOString(), amount: 12000, category: 'Manutenção', supplier_name: 'HidroPremium Equipamentos', description: 'Bomba/filtro piscina — entrada (40%)', registered_by: 'fernanda', status: 'approved', approved_by: 'thiago', expense_type: 'capex', is_guest_related: false, capex_project_id: 'capex-001' },
    { id: 'exp-cap-002', property_id: 'sp-alphaville', date: new Date(now - 8 * day).toISOString(), amount: 4200, category: 'Manutenção', supplier_name: 'Instalações Premium', description: 'Mão-de-obra instalação bomba (parcial)', registered_by: 'fernanda', status: 'approved', approved_by: 'thiago', expense_type: 'capex', is_guest_related: false, capex_project_id: 'capex-001' },
  ])

  // ─── Purchase Approvals ───
  await insert('purchase_approvals', [
    { id: 'appr-001', property_id: 'sp-alphaville', item: 'Aspirador Industrial Dyson V15', amount: 2800, category: 'Manutenção', supplier_name: 'Dyson Store', justification: 'O aspirador atual tem 5 anos e está com sucção reduzida.', requested_by: 'fernanda', requested_at: new Date(now - 4 * 60 * 60 * 1000).toISOString(), status: 'pending', expense_type: 'opex', photo_urls: ['https://images.unsplash.com/photo-1527515637462-cff94eecc1ac?w=500'], projected_savings: 480, payback_months: 24 },
    { id: 'appr-002', property_id: 'sp-alphaville', item: 'Serviço de Jardinagem Especial — Primavera', amount: 4500, category: 'Jardim/Piscina', supplier_name: 'Jardins & Cia', justification: 'Renovação sazonal do jardim para a primavera.', requested_by: 'fernanda', requested_at: new Date(now - 2 * day).toISOString(), status: 'pending', expense_type: 'opex', photo_urls: ['https://images.unsplash.com/photo-1416879595882-3373a0480b5b?w=500'] },
    { id: 'appr-003', property_id: 'sp-alphaville', item: 'Sistema de automação de iluminação (fase 1)', amount: 45000, category: 'Manutenção', supplier_name: 'Lutron Brasil', justification: 'Primeira fase do projeto de automação. Economia de energia estimada em 15-20%.', requested_by: 'fernanda', requested_at: new Date(now - 1 * day).toISOString(), status: 'pending', expense_type: 'capex', capex_project_id: 'capex-003', photo_urls: ['https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=500'], projected_savings: 12600, payback_months: 42 },
  ])

  // ─── Monthly Budget ───
  const { data: budgetData } = await supabase.from('monthly_budgets').upsert([
    { property_id: 'sp-alphaville', month: '2026-03', total: 50000, total_spent: 38450 },
  ], { onConflict: 'property_id,month' }).select()

  if (budgetData?.[0]) {
    const budgetId = budgetData[0].id
    await supabase.from('budget_categories').delete().eq('budget_id', budgetId)
    await supabase.from('budget_categories').insert([
      { budget_id: budgetId, category: 'Alimentação', budgeted: 15000, spent: 14200 },
      { budget_id: budgetId, category: 'Limpeza', budgeted: 3000, spent: 960 },
      { budget_id: budgetId, category: 'Manutenção', budgeted: 5000, spent: 1850 },
      { budget_id: budgetId, category: 'Jardim/Piscina', budgeted: 3000, spent: 1200 },
      { budget_id: budgetId, category: 'Lavanderia', budgeted: 3000, spent: 2400 },
      { budget_id: budgetId, category: 'Veículos', budgeted: 4000, spent: 3240 },
      { budget_id: budgetId, category: 'Amenities', budgeted: 3000, spent: 1800 },
      { budget_id: budgetId, category: 'Eventos', budgeted: 8000, spent: 8500 },
      { budget_id: budgetId, category: 'Outros', budgeted: 6000, spent: 4300 },
    ])
    console.log('✅ budget_categories: 9 rows')
  }

  // ─── Monthly Trend ───
  const { error: trendErr } = await supabase.from('monthly_trend').upsert([
    { property_id: 'sp-alphaville', month: 'Out', value: 52000 },
    { property_id: 'sp-alphaville', month: 'Nov', value: 48500 },
    { property_id: 'sp-alphaville', month: 'Dez', value: 61000 },
    { property_id: 'sp-alphaville', month: 'Jan', value: 44200 },
    { property_id: 'sp-alphaville', month: 'Fev', value: 49800 },
    { property_id: 'sp-alphaville', month: 'Mar', value: 38450 },
  ], { onConflict: 'property_id,month' })
  if (trendErr) console.error('❌ monthly_trend:', trendErr.message)
  else console.log('✅ monthly_trend: 6 rows')

  // ─── Semaphore Areas ───
  await insert('semaphore_areas', [
    { id: 'sem-house', property_id: 'sp-alphaville', name: 'Casa', icon: 'home', status: 'green', summary: 'Tudo em ordem', details: ['Limpeza concluída', 'Temperatura OK'] },
    { id: 'sem-kitchen', property_id: 'sp-alphaville', name: 'Cozinha', icon: 'chefHat', status: 'green', summary: 'Abastecida e limpa', details: ['Estoque OK', 'Equipamentos revisados'] },
    { id: 'sem-pool', property_id: 'sp-alphaville', name: 'Piscina', icon: 'waves', status: 'yellow', summary: 'pH levemente alto', details: ['pH 7.8 (ideal: 7.2-7.6)', 'Cloro OK'] },
    { id: 'sem-garden', property_id: 'sp-alphaville', name: 'Jardim', icon: 'flower', status: 'green', summary: 'Irrigação automática ativa', details: ['Poda realizada', 'Flores novas plantadas'] },
    { id: 'sem-garage', property_id: 'sp-alphaville', name: 'Garagem', icon: 'car', status: 'green', summary: 'Veículos OK', details: ['Revisão em dia', 'Combustível cheio'] },
    { id: 'sem-security', property_id: 'sp-alphaville', name: 'Segurança', icon: 'shield', status: 'green', summary: 'Sistema ativo', details: ['Câmeras online', 'Alarme armado'] },
  ])

  // ─── Maintenance Tickets ───
  await insert('maintenance_tickets', [
    { id: 'tick-001', property_id: 'sp-alphaville', title: 'Vazamento torneira suíte master', description: 'Torneira do lavatório pingando constantemente.', area: 'Suíte Master', priority: 'high', status: 'open', photo_url: 'https://images.unsplash.com/photo-1585704032915-c3400ca199e7?w=300', reported_by: 'maria', reported_by_name: 'Maria Silva', supplier_name: 'Eletricista Silva', created_at: new Date(now - 2 * day).toISOString() },
    { id: 'tick-002', property_id: 'sp-alphaville', title: 'Lâmpada queimada sala de jantar', description: 'Lustre da sala com 2 lâmpadas queimadas.', area: 'Sala de Jantar', priority: 'medium', status: 'open', photo_url: '', reported_by: 'fernanda', reported_by_name: 'Fernanda Oliveira', created_at: new Date(now - 3 * day).toISOString() },
    { id: 'tick-003', property_id: 'sp-alphaville', title: 'AC quarto de hóspedes com barulho', description: 'AC fazendo ruído ao ligar. Precisa de revisão.', area: 'Quarto de Hóspedes', priority: 'medium', status: 'in_progress', photo_url: '', reported_by: 'maria', reported_by_name: 'Maria Silva', supplier_id: 'sup-002', supplier_name: 'TechCool Ar Condicionado', created_at: new Date(now - 5 * day).toISOString() },
    { id: 'tick-004', property_id: 'sp-alphaville', title: 'Portão eletrônico travando', description: 'Portão da garagem travou 2 vezes esta semana.', area: 'Garagem', priority: 'urgent', status: 'resolved', photo_url: '', reported_by: 'pedro', reported_by_name: 'Pedro Santos', supplier_name: 'Eletricista Silva', created_at: new Date(now - 10 * day).toISOString(), resolved_at: new Date(now - 8 * day).toISOString() },
  ])

  // ─── Inventory ───
  await insert('inventory_items', [
    { id: 'inv-001', property_id: 'sp-alphaville', name: 'Toalhas de Banho (jogo)', category: 'amenities', current_quantity: 12, minimum_threshold: 8, unit: 'jogo', preferred_brand: 'Trussardi', status: 'ok' },
    { id: 'inv-002', property_id: 'sp-alphaville', name: 'Sabonete Líquido L\'Occitane', category: 'amenities', current_quantity: 3, minimum_threshold: 5, unit: 'frasco', preferred_brand: "L'Occitane", status: 'low' },
    { id: 'inv-003', property_id: 'sp-alphaville', name: 'Água Mineral Voss', category: 'beverage', current_quantity: 24, minimum_threshold: 12, unit: 'garrafa', preferred_brand: 'Voss', status: 'ok' },
    { id: 'inv-004', property_id: 'sp-alphaville', name: 'Café Nespresso (cápsulas)', category: 'beverage', current_quantity: 2, minimum_threshold: 5, unit: 'caixa', preferred_brand: 'Nespresso', status: 'critical' },
    { id: 'inv-005', property_id: 'sp-alphaville', name: 'Cloro para Piscina', category: 'pool', current_quantity: 8, minimum_threshold: 4, unit: 'kg', status: 'ok' },
    { id: 'inv-006', property_id: 'sp-alphaville', name: 'Detergente Profissional', category: 'cleaning', current_quantity: 4, minimum_threshold: 6, unit: 'galão', status: 'low' },
  ])

  // ─── Schedule Events ───
  const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0)
  await insert('schedule_events', [
    { id: 'evt-001', property_id: 'sp-alphaville', title: 'Almoço de Negócios', type: 'meal', start_time: new Date(todayStart.getTime() + 12.5 * 3600000).toISOString(), end_time: new Date(todayStart.getTime() + 14.5 * 3600000).toISOString(), guest_count: 6, description: 'Sócios da empresa. Cardápio: Risoto + Salmão', operational_impact: ['Cozinha', 'Sala de Jantar'], color: '#3D7C6F' },
    { id: 'evt-002', property_id: 'sp-alphaville', title: 'Manutenção AC', type: 'maintenance', start_time: new Date(todayStart.getTime() + 15 * 3600000).toISOString(), end_time: new Date(todayStart.getTime() + 17 * 3600000).toISOString(), description: 'Visita técnica TechCool — inspeção sala principal', color: '#6B7280' },
    { id: 'evt-003', property_id: 'sp-alphaville', title: 'Chegada Sra. Clara', type: 'arrival', start_time: new Date(todayStart.getTime() + 18 * 3600000).toISOString(), description: 'Chegando de viagem a Paris', color: '#C9956B' },
    { id: 'evt-004', property_id: 'sp-alphaville', title: 'Pilates com Personal', type: 'wellness', start_time: new Date(todayStart.getTime() + 7.25 * 3600000).toISOString(), end_time: new Date(todayStart.getTime() + 8.25 * 3600000).toISOString(), description: 'Studio particular', color: '#93B09A' },
  ])

  // ─── Deliveries ───
  await insert('deliveries', [
    { id: 'del-001', property_id: 'sp-alphaville', tracking_code: 'BR123456789', description: 'Jogo de cama Pratesi', category: 'household', carrier: 'Correios SEDEX', status: 'in_transit', ordered_at: new Date(now - 5 * day).toISOString(), estimated_arrival: new Date(now + 1 * day).toISOString(), recipient_id: 'maira', recipient_name: 'Clara Almeida', notified_owner: false },
    { id: 'del-002', property_id: 'sp-alphaville', tracking_code: 'FX987654321', description: 'Bolsa Chanel Classic Flap', category: 'luxury', carrier: 'FedEx', status: 'delivered', ordered_at: new Date(now - 10 * day).toISOString(), arrived_at: new Date(now - 1 * day).toISOString(), recipient_id: 'maira', recipient_name: 'Clara Almeida', received_by: 'fernanda', notified_owner: true, storage_location: 'Closet Clara' },
    { id: 'del-003', property_id: 'sp-alphaville', description: 'Suplementos esportivos', category: 'personal', carrier: 'Loggi', status: 'shipped', ordered_at: new Date(now - 2 * day).toISOString(), estimated_arrival: new Date(now + 3 * day).toISOString(), recipient_id: 'thiago', recipient_name: 'Rafael Almeida', notified_owner: false },
  ])

  // ─── Guests ───
  await insert('guests', [
    { id: 'g-001', property_id: 'sp-alphaville', name: 'Dr. Renato Silva', type: 'visitor', arrival: 'Amanhã, 14h', departure: 'Mesmo dia', restrictions: [], notes: 'Médico particular — consulta mensal' },
    { id: 'g-002', property_id: 'sp-alphaville', name: 'Família Almeida (4 pessoas)', type: 'family', arrival: 'Sexta, 19h', departure: 'Domingo, 15h', restrictions: ['Sem glúten (Sr. Almeida)', 'Alergia a frutos do mar (criança)'], notes: 'Jantar privativo na sexta.' },
  ])

  // ─── Preventive Maintenance ───
  await insert('preventive_maintenance', [
    { id: 'pm-001', property_id: 'sp-alphaville', name: 'Revisão AC — Todas as unidades', area: 'Casa inteira', frequency_days: 90, last_done: new Date(now - 45 * day).toISOString(), next_due: new Date(now + 45 * day).toISOString(), supplier_id: 'sup-002', supplier_name: 'TechCool Ar Condicionado', type: 'hvac' },
    { id: 'pm-002', property_id: 'sp-alphaville', name: 'Tratamento Piscina — pH e Cloro', area: 'Piscina', frequency_days: 7, last_done: new Date(now - 5 * day).toISOString(), next_due: new Date(now + 2 * day).toISOString(), type: 'pool' },
    { id: 'pm-003', property_id: 'sp-alphaville', name: 'Dedetização', area: 'Casa inteira', frequency_days: 180, last_done: new Date(now - 120 * day).toISOString(), next_due: new Date(now + 60 * day).toISOString(), supplier_id: 'sup-004', supplier_name: 'Pest Control SP', type: 'pest' },
    { id: 'pm-004', property_id: 'sp-alphaville', name: 'Revisão Gerador', area: 'Área de Serviço', frequency_days: 365, last_done: new Date(now - 200 * day).toISOString(), next_due: new Date(now + 165 * day).toISOString(), supplier_name: 'Eletricista Silva', type: 'electrical' },
    { id: 'pm-005', property_id: 'sp-alphaville', name: 'Limpeza Caixa d\'Água', area: 'Telhado', frequency_days: 180, last_done: new Date(now - 160 * day).toISOString(), next_due: new Date(now + 20 * day).toISOString(), type: 'plumbing' },
  ])

  // ─── Shopping Items ───
  await insert('shopping_items', [
    { id: 'shop-001', property_id: 'sp-alphaville', name: 'Café Nespresso Kazaar', quantity: 5, unit: 'caixa', store: 'Nespresso Boutique', purchased: false, price: 42.90, category: 'Alimentação' },
    { id: 'shop-002', property_id: 'sp-alphaville', name: 'Sabonete L\'Occitane Verbena', quantity: 10, unit: 'unidade', store: 'L\'Occitane', purchased: false, price: 35.00, category: 'Amenities' },
    { id: 'shop-003', property_id: 'sp-alphaville', name: 'Água Voss (caixa 12)', quantity: 3, unit: 'caixa', store: 'Mercado Premium', purchased: true, price: 89.90, category: 'Alimentação' },
    { id: 'shop-004', property_id: 'sp-alphaville', name: 'Toalhas Trussardi Egéia', quantity: 4, unit: 'jogo', store: 'Trussardi Home', purchased: false, price: 390.00, category: 'Amenities' },
    { id: 'shop-005', property_id: 'sp-alphaville', name: 'Cloro granulado 10kg', quantity: 2, unit: 'balde', store: 'Casa da Piscina', purchased: false, price: 65.00, category: 'Jardim/Piscina' },
    { id: 'shop-006', property_id: 'sp-alphaville', name: 'Detergente profissional 5L', quantity: 3, unit: 'galão', store: 'Atacadão', purchased: true, price: 28.50, category: 'Limpeza' },
  ])

  // ─── Checklist Templates ───
  await insert('checklist_templates', [
    { id: 'tpl-001', property_id: 'sp-alphaville', name: 'Arrumação Suíte Master', area: 'Suíte Master', recurrence: 'daily', assigned_to_role: 'housekeeper', estimated_minutes: 45, description: 'Arrumação completa da suíte master com padrão hoteleiro 6 estrelas' },
    { id: 'tpl-002', property_id: 'sp-alphaville', name: 'Turn-Down Service', area: 'Suítes', recurrence: 'daily', assigned_to_role: 'housekeeper', estimated_minutes: 20, description: 'Serviço de abertura de cama para dormir' },
    { id: 'tpl-003', property_id: 'sp-alphaville', name: 'Setup de Piscina', area: 'Piscina', recurrence: 'daily', assigned_to_role: 'pool_tech', estimated_minutes: 30, description: 'Preparação e manutenção diária da piscina' },
    { id: 'tpl-004', property_id: 'sp-alphaville', name: 'Mesa Posta (Formal)', area: 'Sala de Jantar', recurrence: 'event', assigned_to_role: 'housekeeper', estimated_minutes: 40, description: 'Montagem de mesa para jantar formal' },
    { id: 'tpl-005', property_id: 'sp-alphaville', name: 'Checklist Noturno de Segurança', area: 'Toda a Residência', recurrence: 'daily', assigned_to_role: 'security', estimated_minutes: 25, description: 'Verificação noturna de segurança da residência' },
    { id: 'tpl-006', property_id: 'sp-alphaville', name: 'Preparação do Almoço', area: 'Cozinha', recurrence: 'daily', assigned_to_role: 'chef', estimated_minutes: 60, description: 'Preparação completa do almoço — mise en place, cocção e empratamento' },
  ])

  // ─── Checklist Items ───
  // Clear existing items first (upsert doesn't help with composite)
  for (const tplId of ['tpl-001', 'tpl-002', 'tpl-003', 'tpl-004', 'tpl-005', 'tpl-006']) {
    await supabase.from('checklist_items').delete().eq('template_id', tplId)
  }

  const checklistItems = [
    // tpl-001: Arrumação Suíte Master (8 items)
    { id: 'ci-001-01', template_id: 'tpl-001', description: 'Trocar lençóis e fronhas', reference_photo_url: 'https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=400', required: true, sort_order: 1, notes: 'Lençóis de algodão egípcio, dobra hospitaleira' },
    { id: 'ci-001-02', template_id: 'tpl-001', description: 'Arrumar a cama com colcha', reference_photo_url: 'https://images.unsplash.com/photo-1631049421450-348ccd7f8949?w=400', required: true, sort_order: 2 },
    { id: 'ci-001-03', template_id: 'tpl-001', description: 'Limpar e organizar banheiro', reference_photo_url: 'https://images.unsplash.com/photo-1552321554-5fefe8c9ef14?w=400', required: true, sort_order: 3, notes: 'Toalhas dobradas em leque' },
    { id: 'ci-001-04', template_id: 'tpl-001', description: 'Repor amenities (sabonete, shampoo, condicionador)', reference_photo_url: 'https://images.unsplash.com/photo-1558618666-fcd25c85cd64?w=400', required: true, sort_order: 4 },
    { id: 'ci-001-05', template_id: 'tpl-001', description: 'Aspirar e limpar o piso', required: true, sort_order: 5 },
    { id: 'ci-001-06', template_id: 'tpl-001', description: 'Limpar espelhos e vidros', required: true, sort_order: 6 },
    { id: 'ci-001-07', template_id: 'tpl-001', description: 'Organizar roupas e calçados', required: false, sort_order: 7, notes: 'Perguntar à moradora sobre preferências' },
    { id: 'ci-001-08', template_id: 'tpl-001', description: 'Verificar temperatura e fragância do quarto', required: true, sort_order: 8, notes: 'Clara: 22°C, jasmim. Rafael: 23°C, sândalo' },
    // tpl-002: Turn-Down Service (6 items)
    { id: 'ci-002-01', template_id: 'tpl-002', description: 'Dobrar a cama para abertura', reference_photo_url: 'https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=400', required: true, sort_order: 1 },
    { id: 'ci-002-02', template_id: 'tpl-002', description: 'Deixar chinelos ao lado da cama', required: true, sort_order: 2 },
    { id: 'ci-002-03', template_id: 'tpl-002', description: 'Colocar roupão de banho preparado', required: true, sort_order: 3 },
    { id: 'ci-002-04', template_id: 'tpl-002', description: 'Ajustar temperatura do quarto', required: true, sort_order: 4 },
    { id: 'ci-002-05', template_id: 'tpl-002', description: 'Ligar a iluminação âmbar suave', required: true, sort_order: 5 },
    { id: 'ci-002-06', template_id: 'tpl-002', description: 'Deixar água e copo na mesa de cabeceira', required: true, sort_order: 6 },
    // tpl-003: Setup de Piscina (6 items)
    { id: 'ci-003-01', template_id: 'tpl-003', description: 'Verificar pH e cloro da água', reference_photo_url: 'https://images.unsplash.com/photo-1571902943202-507ec2618e8f?w=400', required: true, sort_order: 1, notes: 'pH ideal: 7.2-7.6. Cloro: 1-3 ppm' },
    { id: 'ci-003-02', template_id: 'tpl-003', description: 'Limpar bordas e superfície da piscina', required: true, sort_order: 2 },
    { id: 'ci-003-03', template_id: 'tpl-003', description: 'Organizar espreguiçadeiras (2 sets de 2)', reference_photo_url: 'https://images.unsplash.com/photo-1540555700478-4be289fbecef?w=400', required: true, sort_order: 3 },
    { id: 'ci-003-04', template_id: 'tpl-003', description: 'Repor toalhas de piscina (4 dobradas)', reference_photo_url: 'https://images.unsplash.com/photo-1540555700478-4be289fbecef?w=400', required: true, sort_order: 4 },
    { id: 'ci-003-05', template_id: 'tpl-003', description: 'Preparar mesa lateral com protetor solar e água', required: false, sort_order: 5 },
    { id: 'ci-003-06', template_id: 'tpl-003', description: 'Verificar sistema de filtragem', required: true, sort_order: 6 },
    // tpl-004: Mesa Posta (6 items)
    { id: 'ci-004-01', template_id: 'tpl-004', description: 'Colocar toalha de linho branca', reference_photo_url: 'https://images.unsplash.com/photo-1414235077428-338989a2e8c0?w=400', required: true, sort_order: 1 },
    { id: 'ci-004-02', template_id: 'tpl-004', description: 'Dispor talheres na ordem correta', reference_photo_url: 'https://images.unsplash.com/photo-1414235077428-338989a2e8c0?w=400', required: true, sort_order: 2 },
    { id: 'ci-004-03', template_id: 'tpl-004', description: 'Colocar taças de água e vinho', required: true, sort_order: 3 },
    { id: 'ci-004-04', template_id: 'tpl-004', description: 'Dobrar guardanapo em formato flor', reference_photo_url: 'https://images.unsplash.com/photo-1414235077428-338989a2e8c0?w=400', required: true, sort_order: 4 },
    { id: 'ci-004-05', template_id: 'tpl-004', description: 'Centralizar arranjo floral', required: false, sort_order: 5 },
    { id: 'ci-004-06', template_id: 'tpl-004', description: 'Verificar e limpar todas as peças', required: true, sort_order: 6 },
    // tpl-005: Checklist Noturno de Segurança (5 items)
    { id: 'ci-005-01', template_id: 'tpl-005', description: 'Verificar todas as portas e janelas', required: true, sort_order: 1 },
    { id: 'ci-005-02', template_id: 'tpl-005', description: 'Verificar câmeras de segurança', required: true, sort_order: 2 },
    { id: 'ci-005-03', template_id: 'tpl-005', description: 'Verificar portões e muros', required: true, sort_order: 3 },
    { id: 'ci-005-04', template_id: 'tpl-005', description: 'Fazer ronda pelo jardim e garagem', required: true, sort_order: 4 },
    { id: 'ci-005-05', template_id: 'tpl-005', description: 'Verificar alarmes ativos', required: true, sort_order: 5 },
    // tpl-006: Preparação do Almoço (8 items)
    { id: 'ci-006-01', template_id: 'tpl-006', description: 'Verificar menu do dia e restrições alimentares', required: true, sort_order: 1, notes: 'Conferir preferências dos moradores e convidados' },
    { id: 'ci-006-02', template_id: 'tpl-006', description: 'Mise en place — preparar ingredientes', required: true, sort_order: 2 },
    { id: 'ci-006-03', template_id: 'tpl-006', description: 'Preparar entrada/salada', required: true, sort_order: 3 },
    { id: 'ci-006-04', template_id: 'tpl-006', description: 'Preparar prato principal', required: true, sort_order: 4 },
    { id: 'ci-006-05', template_id: 'tpl-006', description: 'Preparar acompanhamentos', required: true, sort_order: 5 },
    { id: 'ci-006-06', template_id: 'tpl-006', description: 'Preparar sobremesa', required: false, sort_order: 6 },
    { id: 'ci-006-07', template_id: 'tpl-006', description: 'Empratar e verificar apresentação', required: true, sort_order: 7, notes: 'Padrão de empratamento premium' },
    { id: 'ci-006-08', template_id: 'tpl-006', description: 'Limpar e organizar cozinha após serviço', required: true, sort_order: 8 },
  ]
  await insert('checklist_items', checklistItems)

  // ─── Checklist Executions ───
  const todayAtHour = (h: number) => { const d = new Date(); d.setHours(h, 0, 0, 0); return d.toISOString() }
  const yesterdayStr = new Date(now - 1 * day).toISOString()

  await insert('checklist_executions', [
    { id: 'exec-001', template_id: 'tpl-001', property_id: 'sp-alphaville', assigned_to: 'maria', assigned_to_name: 'Maria Santos', status: 'in_progress', due_date: todayAtHour(10), area: 'Suíte Master', completion_percentage: 63 },
    { id: 'exec-002', template_id: 'tpl-006', property_id: 'sp-alphaville', assigned_to: 'joao', assigned_to_name: 'João Ferreira', status: 'pending', due_date: todayAtHour(11), area: 'Cozinha', completion_percentage: 0 },
    { id: 'exec-003', template_id: 'tpl-003', property_id: 'sp-alphaville', assigned_to: 'roberto', assigned_to_name: 'Roberto Lima', status: 'completed', due_date: todayAtHour(9), completed_at: todayAtHour(8), area: 'Piscina', completion_percentage: 100 },
    { id: 'exec-004', template_id: 'tpl-005', property_id: 'sp-alphaville', assigned_to: 'pedro', assigned_to_name: 'Pedro Alves', status: 'overdue', due_date: yesterdayStr, area: 'Toda a Residência', completion_percentage: 40 },
    { id: 'exec-005', template_id: 'tpl-002', property_id: 'sp-alphaville', assigned_to: 'maria', assigned_to_name: 'Maria Santos', status: 'pending', due_date: todayAtHour(20), area: 'Suítes', completion_percentage: 0 },
    { id: 'exec-006', template_id: 'tpl-004', property_id: 'sp-alphaville', assigned_to: 'maria', assigned_to_name: 'Maria Santos', status: 'completed', due_date: new Date(now - 2 * day).toISOString(), completed_at: new Date(now - 2 * day).toISOString(), area: 'Sala de Jantar', completion_percentage: 100 },
  ])

  // ─── Checklist Item Executions ───
  // Clear existing
  for (const execId of ['exec-001', 'exec-002', 'exec-003', 'exec-004', 'exec-005', 'exec-006']) {
    await supabase.from('checklist_item_executions').delete().eq('execution_id', execId)
  }

  const completedAt = new Date().toISOString()
  const itemExecs = [
    // exec-001: Suíte Master — 5/8 completed
    { execution_id: 'exec-001', item_id: 'ci-001-01', completed: true, execution_photo_url: 'https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=400', completed_at: completedAt },
    { execution_id: 'exec-001', item_id: 'ci-001-02', completed: true, execution_photo_url: 'https://images.unsplash.com/photo-1631049421450-348ccd7f8949?w=400', completed_at: completedAt },
    { execution_id: 'exec-001', item_id: 'ci-001-03', completed: true, execution_photo_url: 'https://images.unsplash.com/photo-1552321554-5fefe8c9ef14?w=400', completed_at: completedAt },
    { execution_id: 'exec-001', item_id: 'ci-001-04', completed: true, completed_at: completedAt },
    { execution_id: 'exec-001', item_id: 'ci-001-05', completed: true, completed_at: completedAt },
    { execution_id: 'exec-001', item_id: 'ci-001-06', completed: false },
    { execution_id: 'exec-001', item_id: 'ci-001-07', completed: false },
    { execution_id: 'exec-001', item_id: 'ci-001-08', completed: false },
    // exec-003: Piscina — all 6 completed
    { execution_id: 'exec-003', item_id: 'ci-003-01', completed: true, completed_at: completedAt },
    { execution_id: 'exec-003', item_id: 'ci-003-02', completed: true, completed_at: completedAt },
    { execution_id: 'exec-003', item_id: 'ci-003-03', completed: true, execution_photo_url: 'https://images.unsplash.com/photo-1540555700478-4be289fbecef?w=400', completed_at: completedAt },
    { execution_id: 'exec-003', item_id: 'ci-003-04', completed: true, execution_photo_url: 'https://images.unsplash.com/photo-1540555700478-4be289fbecef?w=400', completed_at: completedAt },
    { execution_id: 'exec-003', item_id: 'ci-003-05', completed: true, completed_at: completedAt },
    { execution_id: 'exec-003', item_id: 'ci-003-06', completed: true, completed_at: completedAt },
    // exec-004: Segurança — 2/5 completed (40%)
    { execution_id: 'exec-004', item_id: 'ci-005-01', completed: true, completed_at: completedAt },
    { execution_id: 'exec-004', item_id: 'ci-005-02', completed: true, completed_at: completedAt },
    { execution_id: 'exec-004', item_id: 'ci-005-03', completed: false },
    { execution_id: 'exec-004', item_id: 'ci-005-04', completed: false },
    { execution_id: 'exec-004', item_id: 'ci-005-05', completed: false },
    // exec-006: Mesa Posta — all 6 completed
    { execution_id: 'exec-006', item_id: 'ci-004-01', completed: true, completed_at: completedAt },
    { execution_id: 'exec-006', item_id: 'ci-004-02', completed: true, completed_at: completedAt },
    { execution_id: 'exec-006', item_id: 'ci-004-03', completed: true, completed_at: completedAt },
    { execution_id: 'exec-006', item_id: 'ci-004-04', completed: true, completed_at: completedAt },
    { execution_id: 'exec-006', item_id: 'ci-004-05', completed: true, completed_at: completedAt },
    { execution_id: 'exec-006', item_id: 'ci-004-06', completed: true, completed_at: completedAt },
  ]
  // Can't upsert without id, so use insert
  const { error: cieErr } = await supabase.from('checklist_item_executions').insert(itemExecs)
  if (cieErr) console.error('❌ checklist_item_executions:', cieErr.message)
  else console.log(`✅ checklist_item_executions: ${itemExecs.length} rows`)

  console.log('\n✅ Seed completo!')
}

seed().catch(console.error)
