// Property-specific mock data for the "Casa de Praia" (rj-buzios) and
// "Fazenda do Campo" (sp-fazenda) demo buckets. The "Residência Principal"
// (sp-alphaville) still sources its bucket from mock-data.ts. The property
// ids are kept as historical slugs so everything joins cleanly in the DB.

import type {
  ChecklistExecution, MaintenanceTicket, InventoryItem,
  Supplier, DailyMenu, Expense, ScheduleEvent, StaffMember,
  ResidentPreferences, Delivery, SemaphoreArea,
  PreventiveMaintenance, ShoppingItem, PurchaseApproval
} from './types'

const today = new Date()
const tomorrow = new Date(today); tomorrow.setDate(today.getDate() + 1)
const dayAfter = new Date(today); dayAfter.setDate(today.getDate() + 2)

// ═══════════════════════════════════════════════════════════════════════════════
// BÚZIOS — Casa de Praia
// ═══════════════════════════════════════════════════════════════════════════════

export const buziosStaff: StaffMember[] = [
  { id: 'bz-caseiro', name: 'Antônio Souza', role: 'staff', staffRole: 'general', email: 'antonio@buzios.com', phone: '+55 22 99999-0001', active: true, onDuty: true, tasksToday: 4, tasksCompleted: 2 },
  { id: 'bz-faxineira', name: 'Cláudia Mendes', role: 'staff', staffRole: 'housekeeper', email: 'claudia@buzios.com', phone: '+55 22 99999-0002', active: true, onDuty: true, tasksToday: 3, tasksCompleted: 1 },
  { id: 'bz-jardineiro', name: 'Marcos Silva', role: 'staff', staffRole: 'gardener', email: 'marcos@buzios.com', phone: '+55 22 99999-0003', active: true, onDuty: false, tasksToday: 0, tasksCompleted: 0 },
]

export const buziosChecklists: ChecklistExecution[] = [
  { id: 'bz-exec-001', templateId: 'tpl-001', templateName: 'Limpeza Geral — Pós-Viagem', assignedTo: 'bz-faxineira', assignedToName: 'Cláudia Mendes', status: 'in_progress', dueDate: new Date(new Date().setHours(11, 0, 0, 0)), area: 'Casa Inteira', completionPercentage: 40, items: [] },
  { id: 'bz-exec-002', templateId: 'tpl-003', templateName: 'Manutenção Piscina de Borda Infinita', assignedTo: 'bz-caseiro', assignedToName: 'Antônio Souza', status: 'completed', dueDate: new Date(new Date().setHours(8, 0, 0, 0)), completedAt: new Date(new Date().setHours(7, 45, 0, 0)), area: 'Piscina', completionPercentage: 100, items: [] },
  { id: 'bz-exec-003', templateId: 'tpl-005', templateName: 'Verificação Barco e Caiaque', assignedTo: 'bz-caseiro', assignedToName: 'Antônio Souza', status: 'pending', dueDate: new Date(new Date().setHours(14, 0, 0, 0)), area: 'Marina', completionPercentage: 0, items: [] },
]

export const buziosTickets: MaintenanceTicket[] = [
  { id: 'bz-tick-001', title: 'Infiltração no banheiro suíte 2', description: 'Mancha de umidade aparecendo no teto do banheiro da suíte 2, próximo ao chuveiro.', area: 'Suíte 2', priority: 'high', status: 'open', photoUrl: '', reportedBy: 'bz-caseiro', reportedByName: 'Antônio Souza', createdAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000) },
  { id: 'bz-tick-002', title: 'Deck da piscina com tábua solta', description: 'Uma tábua do deck de madeira próximo à piscina está solta e pode machucar.', area: 'Piscina', priority: 'urgent', status: 'in_progress', photoUrl: '', reportedBy: 'bz-caseiro', reportedByName: 'Antônio Souza', createdAt: new Date(Date.now() - 1 * 24 * 60 * 60 * 1000), supplierId: 'bz-sup-001', supplierName: 'Marcenaria Litoral' },
]

export const buziosInventory: InventoryItem[] = [
  { id: 'bz-inv-001', name: 'Protetor Solar FPS 50', category: 'amenities', currentQuantity: 2, minimumThreshold: 6, unit: 'frasco', status: 'critical' },
  { id: 'bz-inv-002', name: 'Água de Coco', category: 'beverage', currentQuantity: 12, minimumThreshold: 8, unit: 'unidade', status: 'ok' },
  { id: 'bz-inv-003', name: 'Gelo', category: 'beverage', currentQuantity: 1, minimumThreshold: 4, unit: 'pacote', status: 'critical' },
  { id: 'bz-inv-004', name: 'Toalhas de Praia', category: 'amenities', currentQuantity: 8, minimumThreshold: 6, unit: 'unidade', status: 'ok' },
  { id: 'bz-inv-005', name: 'Repelente', category: 'amenities', currentQuantity: 1, minimumThreshold: 4, unit: 'frasco', status: 'low' },
  { id: 'bz-inv-006', name: 'Carvão para Churrasqueira', category: 'food', currentQuantity: 3, minimumThreshold: 5, unit: 'saco', status: 'low' },
  { id: 'bz-inv-007', name: 'Cerveja Artesanal Local', category: 'beverage', currentQuantity: 24, minimumThreshold: 12, unit: 'unidade', status: 'ok' },
  { id: 'bz-inv-008', name: 'Cloro para Piscina', category: 'pool', currentQuantity: 2, minimumThreshold: 3, unit: 'kg', status: 'low' },
]

export const buziosSuppliers: Supplier[] = [
  { id: 'bz-sup-001', name: 'Marcenaria Litoral', serviceType: 'Reparos em Madeira', phone: '+55 22 3333-0001', rating: 4, totalSpent: 4200 },
  { id: 'bz-sup-002', name: 'Piscinas Costa Azul', serviceType: 'Manutenção de Piscina', phone: '+55 22 3333-0002', email: 'contato@costaazul.com', rating: 5, totalSpent: 8500 },
  { id: 'bz-sup-003', name: 'Mercado da Praia', serviceType: 'Alimentos e Bebidas', phone: '+55 22 3333-0003', rating: 4, totalSpent: 15000 },
]

export const buziosEvents: ScheduleEvent[] = [
  { id: 'bz-evt-001', title: 'Chegada dos Moradores', type: 'arrival', startTime: new Date(new Date().setHours(16, 0, 0, 0)), description: 'Clara e Rafael chegam de helicóptero', guestCount: 2, color: '#EA9864' },
  { id: 'bz-evt-002', title: 'Jantar na Varanda', type: 'meal', startTime: new Date(new Date().setHours(20, 0, 0, 0)), description: 'Frutos do mar frescos — mesa ao ar livre', guestCount: 2, color: '#4E8580' },
  { id: 'bz-evt-003', title: 'Passeio de Barco', type: 'event', startTime: (() => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(10, 0, 0, 0); return d })(), description: 'Passeio pelas ilhas com almoço no barco', guestCount: 4, color: '#3B82F6' },
]

export const buziosExpenses: Expense[] = [
  { id: 'bz-exp-001', date: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000), amount: 1800, category: 'Alimentação', description: 'Frutos do mar para o fim de semana', registeredBy: 'bz-caseiro', status: 'registered', expenseType: 'opex', isGuestRelated: true },
  { id: 'bz-exp-002', date: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000), amount: 3500, category: 'Manutenção', description: 'Reparo deck da piscina', supplierName: 'Marcenaria Litoral', registeredBy: 'bz-caseiro', status: 'registered', expenseType: 'opex' },
  { id: 'bz-exp-003', date: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000), amount: 950, category: 'Jardim/Piscina', description: 'Produtos de manutenção da piscina', registeredBy: 'bz-caseiro', status: 'registered', expenseType: 'opex' },
  // CAPEX Casa de Praia: deck da piscina concluído
  { id: 'bz-exp-cap-001', date: new Date(Date.now() - 45 * 24 * 60 * 60 * 1000), amount: 18000, category: 'Manutenção', description: 'Troca completa do deck da piscina (cumaru)', supplierName: 'Marcenaria Litoral', registeredBy: 'bz-caseiro', status: 'approved', approvedBy: 'thiago', expenseType: 'capex', capexProjectId: 'capex-004' },
]

export const buziosDeliveries: Delivery[] = [
  { id: 'bz-del-001', description: 'Rede de descanso premium', category: 'household', carrier: 'Correios SEDEX', status: 'in_transit', orderedAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000), estimatedArrival: new Date(Date.now() + 1 * 24 * 60 * 60 * 1000), recipientId: 'maira', recipientName: 'Clara Almeida', items: [{ name: 'Rede artesanal nordestina', quantity: 2 }], notifiedOwner: false },
]

export const buziosGuests = [
  { id: 'bz-g1', name: 'Casal Rodrigues (amigos)', type: 'Amigos', arrival: 'Sábado, 11h', departure: 'Domingo, 17h', restrictions: ['Vegetariano (Sra. Rodrigues)'], notes: 'Amigos de longa data. Gostam de passeio de barco.' },
]

export const buziosMenus: DailyMenu[] = [
  {
    id: 'bz-menu-001', date: today,
    meals: [
      { type: 'breakfast', dishes: ['Frutas tropicais frescas', 'Tapioca com queijo coalho', 'Suco de coco gelado', 'Pão de queijo'], dietaryTags: ['🥬 opção vegana'], guestCount: 2 },
      { type: 'lunch', dishes: ['Moqueca de peixe branco', 'Arroz de coco', 'Farofa de banana', 'Mousse de maracujá'], dietaryTags: ['🐟 frutos do mar'], guestCount: 2, notes: 'Almoço na varanda com vista para o mar' },
      { type: 'dinner', dishes: ['Camarão na moranga', 'Risoto de limão siciliano', 'Salada de folhas com vinagrete de manga'], dietaryTags: ['🦐 frutos do mar'], guestCount: 2 },
    ],
  },
  {
    id: 'bz-menu-002', date: tomorrow,
    meals: [
      { type: 'breakfast', dishes: ['Bowl de açaí com granola', 'Ovos pochê com abacate', 'Café especial da serra'], dietaryTags: ['🥬 opção vegana'], guestCount: 4 },
      { type: 'lunch', dishes: ['Picanha na brasa', 'Arroz branco soltinho', 'Vinagrete', 'Farofa especial', 'Pão de alho'], dietaryTags: ['🥩 carne vermelha'], guestCount: 4, notes: 'Churrasco à beira da piscina — casal Rodrigues' },
      { type: 'snack', dishes: ['Água de coco gelada', 'Castanhas e frutas desidratadas'], dietaryTags: [], guestCount: 4 },
      { type: 'dinner', dishes: ['Linguado grelhado ao alcaparrado', 'Purê de batata-doce', 'Legumes orgânicos'], dietaryTags: ['🐟 frutos do mar'], guestCount: 4 },
    ],
  },
  {
    id: 'bz-menu-003', date: dayAfter,
    meals: [
      { type: 'breakfast', dishes: ['Omelete de ervas com queijo de cabra', 'Iogurte com mel e nozes', 'Vitamina de banana com aveia'], dietaryTags: [], guestCount: 2 },
      { type: 'lunch', dishes: ['Ceviche de robalo', 'Quinoa ao pesto', 'Vegetais grelhados'], dietaryTags: ['🐟 frutos do mar', '🥗 leve'], guestCount: 2 },
    ],
  },
]

export const buziosPreventive: PreventiveMaintenance[] = [
  { id: 'bz-pm-001', name: 'Tratamento de Piscina de Borda Infinita', area: 'Piscina', frequencyDays: 7, lastDone: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000), nextDue: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000), supplierId: 'bz-sup-002', supplierName: 'Piscinas Costa Azul', type: 'pool' },
  { id: 'bz-pm-002', name: 'Manutenção do Barco e Caiaques', area: 'Marina', frequencyDays: 30, lastDone: new Date(Date.now() - 20 * 24 * 60 * 60 * 1000), nextDue: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000), type: 'water' },
  { id: 'bz-pm-003', name: 'Dedetização Anti-Maresia', area: 'Toda a Residência', frequencyDays: 90, lastDone: new Date(Date.now() - 75 * 24 * 60 * 60 * 1000), nextDue: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000), type: 'pest' },
  { id: 'bz-pm-004', name: 'Inspeção de Deck e Madeiramento', area: 'Área Externa', frequencyDays: 60, lastDone: new Date(Date.now() - 50 * 24 * 60 * 60 * 1000), nextDue: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000), supplierId: 'bz-sup-001', supplierName: 'Marcenaria Litoral', type: 'water' },
  { id: 'bz-pm-005', name: 'Limpeza de Ar-Condicionado (salinidade)', area: 'Suítes', frequencyDays: 60, lastDone: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000), nextDue: new Date(Date.now() + 20 * 24 * 60 * 60 * 1000), type: 'ac' },
]

export const buziosShoppingItems: ShoppingItem[] = [
  { id: 'bz-shop-001', name: 'Protetor Solar FPS 50 (kit família)', quantity: 4, unit: 'frasco', store: 'Farmácia da Orla', purchased: false, price: 68 },
  { id: 'bz-shop-002', name: 'Gelo em escamas (saco 10kg)', quantity: 3, unit: 'saco', store: 'Mercado da Praia', purchased: false, price: 45 },
  { id: 'bz-shop-003', name: 'Peixe branco fresco (robalo/linguado)', quantity: 3, unit: 'kg', store: 'Peixaria do Cais', purchased: false, price: 120 },
  { id: 'bz-shop-004', name: 'Cerveja artesanal local (12 un)', quantity: 2, unit: 'caixa', store: 'Empório Local', purchased: false, price: 180 },
  { id: 'bz-shop-005', name: 'Frutas tropicais (cesta grande)', quantity: 1, unit: 'cesta', store: 'Hortifrutti da Ferradura', purchased: true, price: 210 },
  { id: 'bz-shop-006', name: 'Cloro e algicida para piscina', quantity: 1, unit: 'kit', store: 'Piscinas Costa Azul', purchased: false, price: 320 },
]

export const buziosApprovals: PurchaseApproval[] = [
  {
    id: 'bz-appr-001', item: 'Reparo emergencial do deck da piscina',
    amount: 3800, category: 'Manutenção', supplierName: 'Marcenaria Litoral',
    justification: 'Tábua do deck está solta e pode causar acidente. Marcenaria pode começar amanhã.',
    requestedBy: 'bz-caseiro', requestedAt: new Date(Date.now() - 6 * 60 * 60 * 1000),
    status: 'pending', expenseType: 'opex',
  },
]

export const buziosSemaphore: SemaphoreArea[] = [
  { id: 'house', name: 'Casa', icon: 'home', status: 'yellow', summary: 'Limpeza pós-viagem em andamento', details: ['Cláudia trabalhando', '40% concluído'] },
  { id: 'pool', name: 'Piscina', icon: 'waves', status: 'yellow', summary: 'Deck com reparo pendente', details: ['Tábua solta — urgente', 'pH da água OK'] },
  { id: 'kitchen', name: 'Cozinha', icon: 'chefHat', status: 'green', summary: 'Abastecida para o fim de semana', details: ['Frutos do mar frescos', 'Bebidas OK'] },
  { id: 'vehicles', name: 'Barco & Caiaque', icon: 'waves', status: 'green', summary: 'Verificação pendente', details: ['Antônio vai verificar às 14h'] },
]

// ═══════════════════════════════════════════════════════════════════════════════
// FAZENDA DO CAMPO — Serra, SP
// ═══════════════════════════════════════════════════════════════════════════════

export const fazendaStaff: StaffMember[] = [
  { id: 'fz-caseiro', name: 'José Oliveira', role: 'staff', staffRole: 'general', email: 'jose@fazenda.com', phone: '+55 12 99999-0001', active: true, onDuty: true, tasksToday: 5, tasksCompleted: 3 },
  { id: 'fz-cozinheira', name: 'Dona Rosa', role: 'staff', staffRole: 'chef', email: 'rosa@fazenda.com', phone: '+55 12 99999-0002', active: true, onDuty: true, tasksToday: 3, tasksCompleted: 2 },
  { id: 'fz-jardineiro', name: 'Sebastião Lima', role: 'staff', staffRole: 'gardener', email: 'sebastiao@fazenda.com', phone: '+55 12 99999-0003', active: true, onDuty: true, tasksToday: 4, tasksCompleted: 4 },
  { id: 'fz-cavalos', name: 'Renato Campos', role: 'staff', staffRole: 'general', email: 'renato@fazenda.com', phone: '+55 12 99999-0004', active: true, onDuty: true, tasksToday: 3, tasksCompleted: 1 },
]

export const fazendaChecklists: ChecklistExecution[] = [
  { id: 'fz-exec-001', templateId: 'tpl-001', templateName: 'Limpeza da Casa Principal', assignedTo: 'fz-caseiro', assignedToName: 'José Oliveira', status: 'completed', dueDate: new Date(new Date().setHours(9, 0, 0, 0)), completedAt: new Date(new Date().setHours(8, 30, 0, 0)), area: 'Casa Principal', completionPercentage: 100, items: [] },
  { id: 'fz-exec-002', templateId: 'tpl-006', templateName: 'Preparação Almoço Mineiro', assignedTo: 'fz-cozinheira', assignedToName: 'Dona Rosa', status: 'in_progress', dueDate: new Date(new Date().setHours(11, 30, 0, 0)), area: 'Cozinha da Fazenda', completionPercentage: 50, items: [] },
  { id: 'fz-exec-003', templateId: 'tpl-003', templateName: 'Cuidados com Cavalos', assignedTo: 'fz-cavalos', assignedToName: 'Renato Campos', status: 'pending', dueDate: new Date(new Date().setHours(7, 0, 0, 0)), area: 'Estábulo', completionPercentage: 0, items: [] },
  { id: 'fz-exec-004', templateId: 'tpl-005', templateName: 'Manutenção da Horta Orgânica', assignedTo: 'fz-jardineiro', assignedToName: 'Sebastião Lima', status: 'completed', dueDate: new Date(new Date().setHours(7, 30, 0, 0)), completedAt: new Date(new Date().setHours(7, 15, 0, 0)), area: 'Horta', completionPercentage: 100, items: [] },
  { id: 'fz-exec-005', templateId: 'tpl-002', templateName: 'Verificação da Lareira', assignedTo: 'fz-caseiro', assignedToName: 'José Oliveira', status: 'pending', dueDate: new Date(new Date().setHours(17, 0, 0, 0)), area: 'Sala Principal', completionPercentage: 0, items: [] },
]

export const fazendaTickets: MaintenanceTicket[] = [
  { id: 'fz-tick-001', title: 'Cerca do pasto norte caiu', description: 'Cerca de madeira no pasto norte tombou após ventania. Gado pode escapar.', area: 'Pasto Norte', priority: 'urgent', status: 'in_progress', photoUrl: '', reportedBy: 'fz-cavalos', reportedByName: 'Renato Campos', createdAt: new Date(Date.now() - 6 * 60 * 60 * 1000) },
  { id: 'fz-tick-002', title: 'Goteira na varanda da casa', description: 'Quando chove forte, aparece goteira na varanda principal perto da lareira.', area: 'Varanda', priority: 'medium', status: 'open', photoUrl: '', reportedBy: 'fz-caseiro', reportedByName: 'José Oliveira', createdAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000) },
]

export const fazendaInventory: InventoryItem[] = [
  { id: 'fz-inv-001', name: 'Lenha para Lareira', category: 'other', currentQuantity: 3, minimumThreshold: 10, unit: 'fardo', status: 'critical' },
  { id: 'fz-inv-002', name: 'Ração para Cavalos', category: 'other', currentQuantity: 8, minimumThreshold: 5, unit: 'saco', status: 'ok' },
  { id: 'fz-inv-003', name: 'Leite Fresco (fazenda vizinha)', category: 'food', currentQuantity: 4, minimumThreshold: 6, unit: 'litro', status: 'low' },
  { id: 'fz-inv-004', name: 'Café Especial da Serra', category: 'food', currentQuantity: 3, minimumThreshold: 2, unit: 'pacote', status: 'ok' },
  { id: 'fz-inv-005', name: 'Queijo Artesanal', category: 'food', currentQuantity: 2, minimumThreshold: 3, unit: 'peça', status: 'low' },
  { id: 'fz-inv-006', name: 'Vinho Tinto (reserva)', category: 'beverage', currentQuantity: 6, minimumThreshold: 4, unit: 'garrafa', status: 'ok' },
  { id: 'fz-inv-007', name: 'Feno para Estábulo', category: 'other', currentQuantity: 5, minimumThreshold: 8, unit: 'fardo', status: 'low' },
]

export const fazendaSuppliers: Supplier[] = [
  { id: 'fz-sup-001', name: 'Serralheria São José', serviceType: 'Cercas e Portões', phone: '+55 12 3333-0001', rating: 4, totalSpent: 12000 },
  { id: 'fz-sup-002', name: 'Fazenda Vizinha (Sr. Antunes)', serviceType: 'Leite e Queijo', phone: '+55 12 3333-0002', rating: 5, totalSpent: 3600 },
  { id: 'fz-sup-003', name: 'Veterinário Dr. Marcos', serviceType: 'Saúde Animal', phone: '+55 12 3333-0003', email: 'dr.marcos@vet.com', rating: 5, totalSpent: 8000 },
  { id: 'fz-sup-004', name: 'Lenha e Carvão Serra Verde', serviceType: 'Lenha e Carvão', phone: '+55 12 3333-0004', rating: 3, totalSpent: 2400 },
]

export const fazendaEvents: ScheduleEvent[] = [
  { id: 'fz-evt-001', title: 'Almoço Mineiro', type: 'meal', startTime: new Date(new Date().setHours(12, 0, 0, 0)), description: 'Feijão tropeiro, tutu, couve, torresmo — Dona Rosa', guestCount: 2, color: '#4E8580' },
  { id: 'fz-evt-002', title: 'Cavalgada ao Pôr do Sol', type: 'event', startTime: new Date(new Date().setHours(16, 30, 0, 0)), description: 'Trilha até o mirante — Renato acompanha', guestCount: 2, color: '#EA9864' },
  { id: 'fz-evt-003', title: 'Veterinário — Revisão dos Cavalos', type: 'visit', startTime: (() => { const d = new Date(); d.setDate(d.getDate() + 2); d.setHours(9, 0, 0, 0); return d })(), description: 'Dr. Marcos — check-up semestral de 4 cavalos', color: '#5D7479' },
  { id: 'fz-evt-004', title: 'Fondue na Lareira', type: 'meal', startTime: new Date(new Date().setHours(19, 30, 0, 0)), description: 'Fondue de queijo e chocolate — preparar lareira às 18h', guestCount: 2, color: '#4E8580' },
]

export const fazendaExpenses: Expense[] = [
  { id: 'fz-exp-001', date: new Date(Date.now() - 1 * 24 * 60 * 60 * 1000), amount: 2200, category: 'Manutenção', description: 'Material para reparo da cerca', supplierName: 'Serralheria São José', registeredBy: 'fz-caseiro', status: 'registered', expenseType: 'opex' },
  { id: 'fz-exp-002', date: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000), amount: 800, category: 'Alimentação', description: 'Queijos e leite do mês', supplierName: 'Fazenda Vizinha', registeredBy: 'fz-cozinheira', status: 'registered', expenseType: 'opex' },
  { id: 'fz-exp-003', date: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000), amount: 1500, category: 'Saúde Animal', description: 'Vacinas e vermífugos cavalos', supplierName: 'Veterinário Dr. Marcos', registeredBy: 'fz-cavalos', status: 'registered', expenseType: 'opex' },
  { id: 'fz-exp-004', date: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000), amount: 450, category: 'Outros', description: 'Lenha para lareira — 15 fardos', supplierName: 'Lenha Serra Verde', registeredBy: 'fz-caseiro', status: 'registered', expenseType: 'opex' },
]

export const fazendaDeliveries: Delivery[] = [
  { id: 'fz-del-001', description: 'Sela de couro nova (importada)', category: 'personal', carrier: 'FedEx', status: 'shipped', orderedAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000), estimatedArrival: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000), recipientId: 'thiago', recipientName: 'Rafael Almeida', items: [{ name: 'Sela de couro artesanal', quantity: 1 }], notifiedOwner: false, notes: 'Presente de aniversário — não avisar antes da entrega' },
]

export const fazendaGuests = [
  { id: 'fz-g1', name: 'Família completa (8 pessoas)', type: 'Família', arrival: 'Sexta, 15h', departure: 'Domingo, 18h', restrictions: ['Criança 3 anos — sem nozes'], notes: 'Reservar cavalos para sábado. Preparar quartos dos fundos.' },
  { id: 'fz-g2', name: 'Dr. Marcos (Veterinário)', type: 'Profissional', arrival: 'Quarta, 9h', departure: 'Mesmo dia', restrictions: [], notes: 'Check-up semestral dos 4 cavalos. Preparar estábulo.' },
]

export const fazendaMenus: DailyMenu[] = [
  {
    id: 'fz-menu-001', date: today,
    meals: [
      { type: 'breakfast', dishes: ['Café colonial completo', 'Pão de queijo quentinho', 'Bolo de fubá', 'Queijos e geleias caseiras', 'Café especial da serra'], dietaryTags: [], guestCount: 2 },
      { type: 'lunch', dishes: ['Feijão tropeiro', 'Tutu de feijão', 'Costela de porco assada', 'Couve refogada', 'Torresmo crocante', 'Arroz caipira'], dietaryTags: ['🥩 carne vermelha'], guestCount: 2, notes: 'Almoço mineiro tradicional — Dona Rosa' },
      { type: 'snack', dishes: ['Café com bolo de milho', 'Queijo minas com goiabada'], dietaryTags: [], guestCount: 2 },
      { type: 'dinner', dishes: ['Fondue de queijo artesanal', 'Fondue de chocolate ao leite', 'Pães variados e frutas'], dietaryTags: [], guestCount: 2, notes: 'Preparar lareira 1h antes' },
    ],
  },
  {
    id: 'fz-menu-002', date: tomorrow,
    meals: [
      { type: 'breakfast', dishes: ['Ovos caipira com bacon', 'Pão na chapa com manteiga', 'Iogurte natural com mel da fazenda', 'Cappuccino'], dietaryTags: [], guestCount: 2 },
      { type: 'lunch', dishes: ['Galinhada caipira', 'Quiabo com angu', 'Salada da horta orgânica', 'Doce de leite com queijo'], dietaryTags: [], guestCount: 2 },
      { type: 'dinner', dishes: ['Sopa de abóbora com gengibre', 'Risoto de cogumelos do bosque', 'Pudim de claras'], dietaryTags: ['🥬 vegetariano'], guestCount: 2 },
    ],
  },
  {
    id: 'fz-menu-003', date: dayAfter,
    meals: [
      { type: 'breakfast', dishes: ['Café da fazenda', 'Broa de milho', 'Frutas da estação', 'Requeijão artesanal'], dietaryTags: [], guestCount: 8 },
      { type: 'lunch', dishes: ['Churrasco tradicional (fraldinha, linguiça, coração)', 'Pão de alho', 'Farofa', 'Salada tropical'], dietaryTags: ['🥩 carne vermelha'], guestCount: 8, notes: 'Chegada da família — 8 pessoas' },
    ],
  },
]

export const fazendaPreventive: PreventiveMaintenance[] = [
  { id: 'fz-pm-001', name: 'Revisão de Cercas do Pasto', area: 'Pastos', frequencyDays: 30, lastDone: new Date(Date.now() - 28 * 24 * 60 * 60 * 1000), nextDue: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000), supplierId: 'fz-sup-001', supplierName: 'Serralheria São José', type: 'safety' },
  { id: 'fz-pm-002', name: 'Check-up Veterinário dos Cavalos', area: 'Estábulo', frequencyDays: 180, lastDone: new Date(Date.now() - 175 * 24 * 60 * 60 * 1000), nextDue: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000), supplierId: 'fz-sup-003', supplierName: 'Veterinário Dr. Marcos', type: 'safety' },
  { id: 'fz-pm-003', name: 'Limpeza da Chaminé e Lareiras', area: 'Casa Principal', frequencyDays: 120, lastDone: new Date(Date.now() - 100 * 24 * 60 * 60 * 1000), nextDue: new Date(Date.now() + 20 * 24 * 60 * 60 * 1000), type: 'safety' },
  { id: 'fz-pm-004', name: 'Manutenção da Caixa d\'Água e Bomba', area: 'Casa de Máquinas', frequencyDays: 180, lastDone: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000), nextDue: new Date(Date.now() + 120 * 24 * 60 * 60 * 1000), type: 'water' },
  { id: 'fz-pm-005', name: 'Poda e Adubação da Horta', area: 'Horta', frequencyDays: 21, lastDone: new Date(Date.now() - 15 * 24 * 60 * 60 * 1000), nextDue: new Date(Date.now() + 6 * 24 * 60 * 60 * 1000), type: 'garden' },
  { id: 'fz-pm-006', name: 'Troca de Feno do Estábulo', area: 'Estábulo', frequencyDays: 14, lastDone: new Date(Date.now() - 12 * 24 * 60 * 60 * 1000), nextDue: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000), type: 'garden' },
]

export const fazendaShoppingItems: ShoppingItem[] = [
  { id: 'fz-shop-001', name: 'Lenha de eucalipto (10 fardos)', quantity: 10, unit: 'fardo', store: 'Lenha Serra Verde', purchased: false, price: 450 },
  { id: 'fz-shop-002', name: 'Ração para cavalos (premium)', quantity: 4, unit: 'saco 30kg', store: 'Agropecuária Campos', purchased: false, price: 280 },
  { id: 'fz-shop-003', name: 'Queijos artesanais (seleção)', quantity: 3, unit: 'peça', store: 'Fazenda Vizinha', purchased: true, price: 240 },
  { id: 'fz-shop-004', name: 'Vinho tinto reserva (6 garrafas)', quantity: 1, unit: 'caixa', store: 'Adega Serra da Mantiqueira', purchased: false, price: 980 },
  { id: 'fz-shop-005', name: 'Carvão vegetal premium', quantity: 4, unit: 'saco', store: 'Agropecuária Campos', purchased: false, price: 65 },
  { id: 'fz-shop-006', name: 'Feno de qualidade (20 fardos)', quantity: 20, unit: 'fardo', store: 'Agropecuária Campos', purchased: false, price: 35 },
  { id: 'fz-shop-007', name: 'Suplemento vitamínico cavalos', quantity: 2, unit: 'pote', store: 'Agropecuária Campos', purchased: false, price: 180 },
]

export const fazendaApprovals: PurchaseApproval[] = [
  {
    id: 'fz-appr-001', item: 'Reparo urgente da cerca do pasto norte',
    amount: 5200, category: 'Manutenção', supplierName: 'Serralheria São José',
    justification: 'Cerca tombou após ventania. Gado pode escapar. Serralheria precisa de aprovação para começar hoje.',
    requestedBy: 'fz-caseiro', requestedAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
    status: 'pending', expenseType: 'opex',
  },
  {
    id: 'fz-appr-002', item: 'Pacote de saúde animal (4 cavalos)',
    amount: 3600, category: 'Saúde Animal', supplierName: 'Veterinário Dr. Marcos',
    justification: 'Check-up semestral completo: vacinas, vermífugos e exames de rotina para os 4 cavalos. Já agendado para quarta.',
    requestedBy: 'fz-cavalos', requestedAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
    status: 'pending', expenseType: 'opex',
  },
]

export const fazendaSemaphore: SemaphoreArea[] = [
  { id: 'house', name: 'Casa Principal', icon: 'home', status: 'green', summary: 'Limpa e organizada', details: ['José concluiu às 8:30', 'Lareira preparada para 17h'] },
  { id: 'kitchen', name: 'Cozinha', icon: 'chefHat', status: 'yellow', summary: 'Almoço em preparo', details: ['Dona Rosa — feijão tropeiro', '50% concluído'] },
  { id: 'stable', name: 'Estábulo', icon: 'home', status: 'yellow', summary: 'Cuidados com cavalos pendentes', details: ['Renato ainda não iniciou', 'Veterinário quarta'] },
  { id: 'garden', name: 'Horta & Jardim', icon: 'sparkles', status: 'green', summary: 'Tudo em ordem', details: ['Sebastião já concluiu', 'Horta colhida hoje'] },
  { id: 'fence', name: 'Cercas & Pastos', icon: 'home', status: 'red', summary: 'Cerca do pasto norte caiu', details: ['Urgente — gado pode escapar', 'Serralheria a caminho'] },
]
