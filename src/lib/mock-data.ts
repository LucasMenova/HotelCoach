import type {
  User, ChecklistTemplate, ChecklistExecution, MaintenanceTicket,
  PreventiveMaintenance, InventoryItem, DailyMenu, ShoppingList,
  ResidentPreferences, Expense, MonthlyBudget, PurchaseApproval,
  Supplier, ScheduleEvent, Notification, SemaphoreArea, StaffMember,
  Delivery, StaffPerformance, TaskReview
} from './types'

// ─── Users ───────────────────────────────────────────────────────────────────

// Fictional demo users — emails use @example.com to avoid impersonation.
// Staff names are generic Brazilian first-names that don't point to anyone
// specific; owners are fully fictional. Replace with real profiles once
// Supabase Auth is bootstrapped in production.
export const users: User[] = [
  { id: 'maira', name: 'Clara Almeida', role: 'owner', email: 'clara@example.com', phone: '+55 11 99999-0001', avatar: '/avatars/owner-1.jpg', active: true },
  { id: 'thiago', name: 'Rafael Almeida', role: 'owner', email: 'rafael@example.com', phone: '+55 11 99999-0002', avatar: '/avatars/owner-2.jpg', active: true },
  { id: 'fernanda', name: 'Fernanda Oliveira', role: 'manager', email: 'fernanda@example.com', phone: '+55 11 99999-0003', avatar: 'https://images.unsplash.com/photo-1438761681033-6461ffad8d80?w=100', active: true },
  { id: 'maria', name: 'Maria Santos', role: 'staff', staffRole: 'housekeeper', email: 'maria@example.com', phone: '+55 11 99999-0004', active: true },
  { id: 'joao', name: 'João Ferreira', role: 'staff', staffRole: 'chef', email: 'joao@example.com', phone: '+55 11 99999-0005', active: true },
  { id: 'carlos', name: 'Carlos Mendes', role: 'staff', staffRole: 'gardener', email: 'carlos@example.com', phone: '+55 11 99999-0006', active: true },
  { id: 'roberto', name: 'Roberto Lima', role: 'staff', staffRole: 'pool_tech', email: 'roberto@example.com', phone: '+55 11 99999-0007', active: true },
  { id: 'ana', name: 'Ana Costa', role: 'staff', staffRole: 'housekeeper', email: 'ana@example.com', phone: '+55 11 99999-0008', active: true },
  { id: 'pedro', name: 'Pedro Alves', role: 'staff', staffRole: 'driver', email: 'pedro@example.com', phone: '+55 11 99999-0009', active: true },
  { id: 'andre', name: 'André Rocha', role: 'staff', staffRole: 'maintenance', email: 'andre@example.com', phone: '+55 11 99999-0010', active: true },
]

export const staffMembers: StaffMember[] = [
  { ...users[3], onDuty: true, tasksToday: 5, tasksCompleted: 2 },
  { ...users[4], onDuty: true, tasksToday: 3, tasksCompleted: 1 },
  { ...users[5], onDuty: true, tasksToday: 4, tasksCompleted: 4 },
  { ...users[6], onDuty: true, tasksToday: 3, tasksCompleted: 3 },
  { ...users[7], onDuty: false, tasksToday: 0, tasksCompleted: 0 },
  { ...users[8], onDuty: true, tasksToday: 2, tasksCompleted: 2 },
  { ...users[9], onDuty: true, tasksToday: 2, tasksCompleted: 0 },
]

// ─── Checklist Templates ──────────────────────────────────────────────────────

export const checklistTemplates: ChecklistTemplate[] = [
  {
    id: 'tpl-001',
    name: 'Arrumação Suíte Master',
    area: 'Suíte Master',
    recurrence: 'daily',
    estimatedMinutes: 45,
    assignedToRole: 'housekeeper',
    description: 'Arrumação completa da suíte master com padrão hoteleiro 6 estrelas',
    items: [
      { id: 'i1', description: 'Trocar lençóis e fronhas', referencePhotoUrl: 'https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=400', required: true, order: 1, notes: 'Lençóis de algodão egípcio, dobra hospitaleira' },
      { id: 'i2', description: 'Arrumar a cama com colcha', referencePhotoUrl: 'https://images.unsplash.com/photo-1631049421450-348ccd7f8949?w=400', required: true, order: 2 },
      { id: 'i3', description: 'Limpar e organizar banheiro', referencePhotoUrl: 'https://images.unsplash.com/photo-1552321554-5fefe8c9ef14?w=400', required: true, order: 3, notes: 'Toalhas dobradas em leque' },
      { id: 'i4', description: 'Repor amenities (sabonete, shampoo, condicionador)', referencePhotoUrl: 'https://images.unsplash.com/photo-1558618666-fcd25c85cd64?w=400', required: true, order: 4 },
      { id: 'i5', description: 'Aspirar e limpar o piso', required: true, order: 5 },
      { id: 'i6', description: 'Limpar espelhos e vidros', required: true, order: 6 },
      { id: 'i7', description: 'Organizar roupas e calçados', required: false, order: 7, notes: 'Perguntar à moradora sobre preferências' },
      { id: 'i8', description: 'Verificar temperatura e fragância do quarto', required: true, order: 8, notes: 'Clara: 22°C, jasmim. Rafael: 23°C, sândalo' },
    ],
  },
  {
    id: 'tpl-002',
    name: 'Turn-Down Service',
    area: 'Suítes',
    recurrence: 'daily',
    estimatedMinutes: 20,
    assignedToRole: 'housekeeper',
    description: 'Serviço de abertura de cama para dormir',
    items: [
      { id: 'i1', description: 'Dobrar a cama para abertura', referencePhotoUrl: 'https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=400', required: true, order: 1 },
      { id: 'i2', description: 'Deixar chinelos ao lado da cama', required: true, order: 2 },
      { id: 'i3', description: 'Colocar roupão de banho preparado', required: true, order: 3 },
      { id: 'i4', description: 'Ajustar temperatura do quarto', required: true, order: 4 },
      { id: 'i5', description: 'Ligar a iluminação âmbar suave', required: true, order: 5 },
      { id: 'i6', description: 'Deixar água e copo na mesa de cabeceira', required: true, order: 6 },
    ],
  },
  {
    id: 'tpl-003',
    name: 'Setup de Piscina',
    area: 'Piscina',
    recurrence: 'daily',
    estimatedMinutes: 30,
    assignedToRole: 'pool_tech',
    description: 'Preparação e manutenção diária da piscina',
    items: [
      { id: 'i1', description: 'Verificar pH e cloro da água', referencePhotoUrl: 'https://images.unsplash.com/photo-1571902943202-507ec2618e8f?w=400', required: true, order: 1, notes: 'pH ideal: 7.2-7.6. Cloro: 1-3 ppm' },
      { id: 'i2', description: 'Limpar bordas e superfície da piscina', required: true, order: 2 },
      { id: 'i3', description: 'Organizar espreguiçadeiras (2 sets de 2)', referencePhotoUrl: 'https://images.unsplash.com/photo-1540555700478-4be289fbecef?w=400', required: true, order: 3 },
      { id: 'i4', description: 'Repor toalhas de piscina (4 dobradas)', referencePhotoUrl: 'https://images.unsplash.com/photo-1540555700478-4be289fbecef?w=400', required: true, order: 4 },
      { id: 'i5', description: 'Preparar mesa lateral com protetor solar e água', required: false, order: 5 },
      { id: 'i6', description: 'Verificar sistema de filtragem', required: true, order: 6 },
    ],
  },
  {
    id: 'tpl-006',
    name: 'Preparação do Almoço',
    area: 'Cozinha',
    recurrence: 'daily',
    estimatedMinutes: 60,
    assignedToRole: 'chef',
    description: 'Preparação completa do almoço — mise en place, cocção e empratamento',
    items: [
      { id: 'i1', description: 'Verificar menu do dia e restrições alimentares', required: true, order: 1, notes: 'Conferir preferências dos moradores e convidados' },
      { id: 'i2', description: 'Mise en place — preparar ingredientes', required: true, order: 2 },
      { id: 'i3', description: 'Preparar entrada/salada', required: true, order: 3 },
      { id: 'i4', description: 'Preparar prato principal', required: true, order: 4 },
      { id: 'i5', description: 'Preparar acompanhamentos', required: true, order: 5 },
      { id: 'i6', description: 'Preparar sobremesa', required: false, order: 6 },
      { id: 'i7', description: 'Empratar e verificar apresentação', required: true, order: 7, notes: 'Padrão de empratamento premium' },
      { id: 'i8', description: 'Limpar e organizar cozinha após serviço', required: true, order: 8 },
    ],
  },
  {
    id: 'tpl-004',
    name: 'Mesa Posta (Formal)',
    area: 'Sala de Jantar',
    recurrence: 'event',
    estimatedMinutes: 40,
    assignedToRole: 'housekeeper',
    description: 'Montagem de mesa para jantar formal',
    items: [
      { id: 'i1', description: 'Colocar toalha de linho branca', referencePhotoUrl: 'https://images.unsplash.com/photo-1414235077428-338989a2e8c0?w=400', required: true, order: 1 },
      { id: 'i2', description: 'Dispor talheres na ordem correta', referencePhotoUrl: 'https://images.unsplash.com/photo-1414235077428-338989a2e8c0?w=400', required: true, order: 2 },
      { id: 'i3', description: 'Colocar taças de água e vinho', required: true, order: 3 },
      { id: 'i4', description: 'Dobrar guardanapo em formato flor', referencePhotoUrl: 'https://images.unsplash.com/photo-1414235077428-338989a2e8c0?w=400', required: true, order: 4 },
      { id: 'i5', description: 'Centralizar arranjo floral', required: false, order: 5 },
      { id: 'i6', description: 'Verificar e limpar todas as peças', required: true, order: 6 },
    ],
  },
  {
    id: 'tpl-005',
    name: 'Checklist Noturno de Segurança',
    area: 'Toda a Residência',
    recurrence: 'daily',
    estimatedMinutes: 25,
    assignedToRole: 'security',
    description: 'Verificação noturna de segurança da residência',
    items: [
      { id: 'i1', description: 'Verificar todas as portas e janelas', required: true, order: 1 },
      { id: 'i2', description: 'Verificar câmeras de segurança', required: true, order: 2 },
      { id: 'i3', description: 'Verificar portões e muros', required: true, order: 3 },
      { id: 'i4', description: 'Fazer ronda pelo jardim e garagem', required: true, order: 4 },
      { id: 'i5', description: 'Verificar alarmes ativos', required: true, order: 5 },
    ],
  },
]

// ─── Checklist Executions ─────────────────────────────────────────────────────

export const checklistExecutions: ChecklistExecution[] = [
  {
    id: 'exec-001',
    templateId: 'tpl-001',
    templateName: 'Arrumação Suíte Master',
    assignedTo: 'maria',
    assignedToName: 'Maria Santos',
    status: 'in_progress',
    dueDate: new Date(new Date().setHours(10, 0, 0, 0)),
    area: 'Suíte Master',
    completionPercentage: 63,
    items: [
      { itemId: 'i1', completed: true, completedAt: new Date(), executionPhotoUrl: 'https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=400' },
      { itemId: 'i2', completed: true, completedAt: new Date(), executionPhotoUrl: 'https://images.unsplash.com/photo-1631049421450-348ccd7f8949?w=400' },
      { itemId: 'i3', completed: true, completedAt: new Date(), executionPhotoUrl: 'https://images.unsplash.com/photo-1552321554-5fefe8c9ef14?w=400' },
      { itemId: 'i4', completed: true, completedAt: new Date() },
      { itemId: 'i5', completed: true, completedAt: new Date() },
      { itemId: 'i6', completed: false },
      { itemId: 'i7', completed: false },
      { itemId: 'i8', completed: false },
    ],
  },
  {
    id: 'exec-002',
    templateId: 'tpl-006',
    templateName: 'Preparação do Almoço',
    assignedTo: 'joao',
    assignedToName: 'João Ferreira',
    status: 'pending',
    dueDate: new Date(new Date().setHours(11, 0, 0, 0)),
    area: 'Cozinha',
    completionPercentage: 0,
    items: [],
  },
  {
    id: 'exec-003',
    templateId: 'tpl-003',
    templateName: 'Setup de Piscina',
    assignedTo: 'roberto',
    assignedToName: 'Roberto Lima',
    status: 'completed',
    dueDate: new Date(new Date().setHours(9, 0, 0, 0)),
    completedAt: new Date(new Date().setHours(8, 45, 0, 0)),
    area: 'Piscina',
    completionPercentage: 100,
    items: checklistTemplates[2].items.map(item => ({
      itemId: item.id,
      completed: true,
      completedAt: new Date(new Date().setHours(8, 30, 0, 0)),
      executionPhotoUrl: item.referencePhotoUrl,
    })),
  },
  {
    id: 'exec-004',
    templateId: 'tpl-005',
    templateName: 'Checklist Noturno de Segurança',
    assignedTo: 'pedro',
    assignedToName: 'Pedro Alves',
    status: 'overdue',
    dueDate: new Date(new Date().setDate(new Date().getDate() - 1)),
    area: 'Toda a Residência',
    completionPercentage: 40,
    items: [],
  },
]

// ─── Maintenance Tickets ──────────────────────────────────────────────────────

export const maintenanceTickets: MaintenanceTicket[] = [
  {
    id: 'tick-001',
    title: 'Lâmpada queimada - Banheiro Suíte 3',
    description: 'A lâmpada do espelho no banheiro da Suíte 3 queimou. Necessita de troca.',
    area: 'Suíte 3',
    priority: 'medium',
    status: 'open',
    photoUrl: 'https://images.unsplash.com/photo-1513694203232-719a280e022f?w=400',
    reportedBy: 'ana',
    reportedByName: 'Ana Costa',
    createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
  },
  {
    id: 'tick-002',
    title: 'Barulho no ar-condicionado - Sala de Estar',
    description: 'O ar-condicionado da sala principal está fazendo um barulho estranho ao ligar. Parece que é problema no compressor.',
    area: 'Sala de Estar',
    priority: 'high',
    status: 'in_progress',
    photoUrl: 'https://images.unsplash.com/photo-1504328345606-18bbc8c9d7d1?w=400',
    reportedBy: 'andre',
    reportedByName: 'André Rocha',
    assignedTo: 'tech-001',
    supplierId: 'sup-002',
    supplierName: 'TechCool Ar Condicionado',
    createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
  },
  {
    id: 'tick-003',
    title: 'Irrigador quebrado - Setor Leste',
    description: 'Um dos irrigadores do jardim setor leste está com vazamento. Necessita de reparo urgente para não desperdiçar água.',
    area: 'Jardim',
    priority: 'medium',
    status: 'open',
    photoUrl: 'https://images.unsplash.com/photo-1416879595882-3373a0480b5b?w=400',
    reportedBy: 'carlos',
    reportedByName: 'Carlos Mendes',
    createdAt: new Date(Date.now() - 30 * 60 * 1000),
  },
  {
    id: 'tick-004',
    title: 'Torneira com vazamento - Copa',
    description: 'A torneira da copa está com leve vazamento na base. Urgente para evitar danos.',
    area: 'Copa',
    priority: 'high',
    status: 'resolved',
    photoUrl: 'https://images.unsplash.com/photo-1558618666-fcd25c85cd64?w=400',
    reportedBy: 'maria',
    reportedByName: 'Maria Santos',
    assignedTo: 'sup-005',
    supplierId: 'sup-005',
    supplierName: 'Eletricista Silva',
    createdAt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
    resolvedAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
    resolutionNotes: 'Vedação trocada e torneira apertada. Problema resolvido.',
  },
]

export const preventiveMaintenance: PreventiveMaintenance[] = [
  { id: 'pm-001', name: 'Manutenção de Ar-Condicionado', area: 'Toda a Residência', frequencyDays: 90, lastDone: new Date(Date.now() - 45 * 24 * 60 * 60 * 1000), nextDue: new Date(Date.now() + 45 * 24 * 60 * 60 * 1000), supplierId: 'sup-002', supplierName: 'TechCool Ar Condicionado', type: 'ac' },
  { id: 'pm-002', name: 'Limpeza de Filtros da Piscina', area: 'Piscina', frequencyDays: 7, lastDone: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000), nextDue: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000), type: 'pool' },
  { id: 'pm-003', name: 'Dedetização e Controle de Pragas', area: 'Toda a Residência', frequencyDays: 180, lastDone: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000), nextDue: new Date(Date.now() + 120 * 24 * 60 * 60 * 1000), supplierId: 'sup-004', supplierName: 'Pest Control SP', type: 'pest' },
  { id: 'pm-004', name: 'Revisão do Gerador', area: 'Casa de Máquinas', frequencyDays: 180, lastDone: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000), nextDue: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000), type: 'generator' },
  { id: 'pm-005', name: 'Verificação da Irrigação', area: 'Jardim', frequencyDays: 30, lastDone: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000), nextDue: new Date(Date.now() + 20 * 24 * 60 * 60 * 1000), type: 'garden' },
  { id: 'pm-006', name: 'Limpeza da Caixa d\'Água', area: 'Casa de Máquinas', frequencyDays: 180, lastDone: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000), nextDue: new Date(Date.now() + 150 * 24 * 60 * 60 * 1000), type: 'water' },
  { id: 'pm-007', name: 'Revisão de Extintores', area: 'Toda a Residência', frequencyDays: 365, lastDone: new Date(Date.now() - 200 * 24 * 60 * 60 * 1000), nextDue: new Date(Date.now() + 165 * 24 * 60 * 60 * 1000), type: 'safety' },
]

// ─── Inventory ────────────────────────────────────────────────────────────────

export const inventoryItems: InventoryItem[] = [
  { id: 'inv-001', name: 'San Pellegrino 500ml', category: 'beverage', currentQuantity: 2, minimumThreshold: 6, unit: 'unidade', preferredBrand: 'San Pellegrino', status: 'critical' },
  { id: 'inv-002', name: 'Água Mineral Sem Gás', category: 'beverage', currentQuantity: 24, minimumThreshold: 12, unit: 'unidade', preferredBrand: 'Evian', status: 'ok' },
  { id: 'inv-003', name: 'Detergente Neutro', category: 'cleaning', currentQuantity: 1, minimumThreshold: 3, unit: 'frasco', status: 'low' },
  { id: 'inv-004', name: 'Toalhas de Piscina', category: 'amenities', currentQuantity: 8, minimumThreshold: 4, unit: 'unidade', status: 'ok' },
  { id: 'inv-005', name: 'Sabonete Líquido Acqua Di Parma', category: 'amenities', currentQuantity: 4, minimumThreshold: 8, unit: 'frasco', preferredBrand: 'Acqua Di Parma', status: 'low' },
  { id: 'inv-006', name: 'Champagne Perrier-Jouët', category: 'beverage', currentQuantity: 3, minimumThreshold: 6, unit: 'garrafa', preferredBrand: 'Perrier-Jouët', status: 'low' },
  { id: 'inv-007', name: 'Café Especial Blue Mountain', category: 'food', currentQuantity: 2, minimumThreshold: 4, unit: 'pacote', status: 'low' },
  { id: 'inv-008', name: 'Azeite Extra Virgem', category: 'food', currentQuantity: 5, minimumThreshold: 3, unit: 'garrafa', preferredBrand: 'Kirkland', status: 'ok' },
  { id: 'inv-009', name: 'Cloro para Piscina', category: 'pool', currentQuantity: 2, minimumThreshold: 4, unit: 'kg', status: 'low' },
  { id: 'inv-010', name: 'Velas aromáticas Diptique', category: 'amenities', currentQuantity: 6, minimumThreshold: 4, unit: 'unidade', preferredBrand: 'Diptyque', status: 'ok' },
  { id: 'inv-011', name: 'Frutas da Estação', category: 'food', currentQuantity: 1, minimumThreshold: 3, unit: 'cesta', status: 'critical' },
  { id: 'inv-012', name: 'Pão de Fermentação Natural', category: 'food', currentQuantity: 2, minimumThreshold: 2, unit: 'unidade', status: 'ok' },
]

// ─── Menu ─────────────────────────────────────────────────────────────────────

const today = new Date()
const tomorrow = new Date(today); tomorrow.setDate(today.getDate() + 1)

export const weeklyMenu: DailyMenu[] = [
  {
    id: 'menu-001',
    date: today,
    meals: [
      { type: 'breakfast', dishes: ['Açaí bowl orgânico', 'Ovos mexidos com trufas', 'Pão de fermentação natural', 'Suco verde detox'], dietaryTags: ['🥬 opção vegana', '🌾 sem glúten disponível'], guestCount: 2 },
      { type: 'lunch', dishes: ['Risoto de cogumelos porcini', 'Salmão grelhado com aspargos', 'Salada Caesar especial', 'Panna cotta de baunilha'], dietaryTags: ['🐟 frutos do mar', '🥗 opção vegana disponível'], guestCount: 6, notes: 'Almoço de negócios — 6 convidados' },
      { type: 'snack', dishes: ['Tábua de frios premium', 'Frutas tropicais'], dietaryTags: [], guestCount: 2 },
      { type: 'dinner', dishes: ['Filé mignon ao molho madeira', 'Batatas gratinadas', 'Legumes rôtis', 'Mousse de chocolate belga'], dietaryTags: ['🥩 carne vermelha'], guestCount: 2 },
    ],
  },
  {
    id: 'menu-002',
    date: tomorrow,
    meals: [
      { type: 'breakfast', dishes: ['Granola artesanal com iogurte grego', 'Tapioca com queijo coalho', 'Vitamina de morango'], dietaryTags: ['🥬 opção vegana'], guestCount: 2 },
      { type: 'lunch', dishes: ['Moqueca de camarão', 'Arroz com coco', 'Farofa de dendê', 'Pudim de leite'], dietaryTags: ['🦐 frutos do mar'], guestCount: 2 },
      { type: 'dinner', dishes: ['Macarrão fresco com ragú de cordeiro', 'Salada de rúcula com parmesão'], dietaryTags: [], guestCount: 2 },
    ],
  },
]

// ─── Shopping List ────────────────────────────────────────────────────────────

export const shoppingList: ShoppingList = {
  id: 'shop-001',
  createdAt: new Date(),
  status: 'active',
  totalEstimate: 2840,
  items: [
    { id: 's1', name: 'San Pellegrino 500ml (12un)', quantity: 2, unit: 'caixa', store: 'Empório Santa Mônica', purchased: false, price: 89.90 },
    { id: 's2', name: 'Detergente Neutro Premium', quantity: 4, unit: 'frasco', store: 'Mercado Extra', purchased: false, price: 12.90 },
    { id: 's3', name: 'Sabonete Líquido Acqua Di Parma', quantity: 4, unit: 'frasco', store: 'Sephora', purchased: false, price: 245.00 },
    { id: 's4', name: 'Champagne Perrier-Jouët', quantity: 3, unit: 'garrafa', store: 'Empório Santa Mônica', purchased: false, price: 480.00 },
    { id: 's5', name: 'Café Blue Mountain', quantity: 2, unit: 'pacote', store: 'Empório Santa Mônica', purchased: false, price: 185.00 },
    { id: 's6', name: 'Cloro para Piscina', quantity: 5, unit: 'kg', store: 'Aqua Piscinas', purchased: false, price: 35.00 },
    { id: 's7', name: 'Frutas da Estação (seleção premium)', quantity: 1, unit: 'cesta', store: 'Hortifrutti Moema', purchased: false, price: 280.00 },
    { id: 's8', name: 'Filé Mignon (2kg)', quantity: 1, unit: 'pedido', store: 'Açougue Dom Marcos', purchased: true, price: 380.00 },
    { id: 's9', name: 'Salmão fresco (1kg)', quantity: 1, unit: 'pedido', store: 'Peixaria Atlantis', purchased: true, price: 180.00 },
  ],
}

// ─── Resident Preferences ─────────────────────────────────────────────────────

export const residentPreferences: ResidentPreferences[] = [
  {
    residentId: 'maira',
    residentName: 'Clara Almeida',
    general: { favoriteDrinks: ['Água com gás San Pellegrino', 'Chá branco', 'Smoothie verde'], preferredWater: 'San Pellegrino com gás', coffeePreference: 'Não toma café — prefere chá matcha' },
    environment: { idealTemperature: 22, preferredFragrance: 'Jasmim (Diptyque Jasmin)', lightingPreference: 'Luz âmbar suave pela manhã, fria para trabalho' },
    bedroom: { pillowType: 'Macio (pluma de ganso)', sheetPreference: 'Algodão egípcio 1000 fios, branco', turndownNotes: 'Preferência por rosas frescas brancas na mesa de cabeceira' },
    food: { restrictions: ['Evita glúten', 'Prefere opções veganas'], favorites: ['Açaí', 'Salmão', 'Cogumelos porcini', 'Macarons Ladurée'], dislikes: ['Carne suína', 'Comida muito condimentada'] },
    routine: { wakeUpTime: '07:00', morningRitual: 'Yoga às 7h15, suco verde preparado para as 8h, café da manhã na varanda', nighttimeNotes: 'Vela Baies Diptyque acesa no quarto às 21h' },
    arrivalProtocol: ['Ligar ar-condicionado para 22°C 1h antes', 'Acender velas de jasmim', 'Preparar chá branco', 'Flores frescas no quarto', 'Smoothie verde na mesa'],
  },
  {
    residentId: 'thiago',
    residentName: 'Rafael Almeida',
    general: { favoriteDrinks: ['Espresso', 'Whisky Macallan 18', 'Água sem gás'], preferredWater: 'Sem gás, temperatura ambiente', coffeePreference: 'Espresso duplo às 6h30, nespresso capsule Roma' },
    environment: { idealTemperature: 23, preferredFragrance: 'Sândalo (Creed Aventus)', lightingPreference: 'Luz fria intensa durante o dia' },
    bedroom: { pillowType: 'Firme (espuma com memória)', sheetPreference: 'Algodão percal 300 fios, branco', turndownNotes: 'Sem amenities extras — prefere minimalismo' },
    food: { restrictions: ['Intolerante à lactose'], favorites: ['Churrasco', 'Sushi premium', 'Risoto de camarão', 'Queijos maturados'], dislikes: ['Comida muito doce', 'Vegetais crus'] },
    routine: { wakeUpTime: '06:00', morningRitual: 'Espresso pronto às 6h30, academia particular 7h às 8h30', nighttimeNotes: 'Whisky com gelo único antes de dormir' },
    arrivalProtocol: ['Ligar ar-condicionado para 23°C 1h antes', 'Espresso pronto na chegada', 'Whisky Macallan gelado no escritório', 'Jornais do dia impressos'],
  },
]

// ─── Financial ────────────────────────────────────────────────────────────────

export const expenses: Expense[] = [
  { id: 'exp-001', date: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000), amount: 3200, category: 'Alimentação', supplierId: 'sup-001', supplierName: 'Mercado Premium SP', description: 'Compras semanais', registeredBy: 'fernanda', status: 'registered', expenseType: 'opex' },
  { id: 'exp-002', date: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000), amount: 1850, category: 'Manutenção', supplierId: 'sup-002', supplierName: 'TechCool Ar Condicionado', description: 'Limpeza filtros AC', registeredBy: 'fernanda', status: 'approved', approvedBy: 'thiago', expenseType: 'opex' },
  { id: 'exp-003', date: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000), amount: 2400, category: 'Lavanderia', supplierId: 'sup-001', supplierName: 'Lavanderia Premium SP', description: 'Enxoval completo mensal', registeredBy: 'fernanda', status: 'registered', expenseType: 'opex' },
  { id: 'exp-004', date: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000), amount: 4800, category: 'Alimentação', supplierName: 'Empório Santa Mônica', description: 'Vinhos e bebidas mensais', registeredBy: 'joao', status: 'registered', expenseType: 'opex' },
  { id: 'exp-005', date: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000), amount: 1200, category: 'Jardim/Piscina', supplierName: 'Jardins & Cia', description: 'Flores e plantas mensais', registeredBy: 'carlos', status: 'registered', expenseType: 'opex' },
  { id: 'exp-006', date: new Date(Date.now() - 12 * 24 * 60 * 60 * 1000), amount: 960, category: 'Limpeza', description: 'Produtos de limpeza premium', registeredBy: 'maria', status: 'registered', expenseType: 'opex' },
  { id: 'exp-007', date: new Date(Date.now() - 15 * 24 * 60 * 60 * 1000), amount: 8500, category: 'Eventos', description: 'Jantar de gala para 20 pessoas', registeredBy: 'fernanda', status: 'approved', approvedBy: 'maira', expenseType: 'opex', isGuestRelated: true },
  { id: 'exp-008', date: new Date(Date.now() - 18 * 24 * 60 * 60 * 1000), amount: 3240, category: 'Veículos', description: 'Revisão + combustível mensal', registeredBy: 'pedro', status: 'registered', expenseType: 'opex' },
  { id: 'exp-009', date: new Date(Date.now() - 20 * 24 * 60 * 60 * 1000), amount: 1800, category: 'Amenities', supplierName: 'Sephora', description: 'Amenities suítes — reposição', registeredBy: 'maria', status: 'registered', expenseType: 'opex' },
  { id: 'exp-010', date: new Date(Date.now() - 1 * 24 * 60 * 60 * 1000), amount: 6700, category: 'Alimentação', supplierName: 'Peixaria Atlantis', description: 'Frutos do mar para evento especial', registeredBy: 'joao', status: 'registered', expenseType: 'opex', isGuestRelated: true },
  // CAPEX: despesas vinculadas a projetos de investimento
  { id: 'exp-cap-001', date: new Date(Date.now() - 22 * 24 * 60 * 60 * 1000), amount: 12000, category: 'Manutenção', supplierName: 'HidroPremium Equipamentos', description: 'Bomba/filtro piscina — entrada (40%)', registeredBy: 'fernanda', status: 'approved', approvedBy: 'thiago', expenseType: 'capex', capexProjectId: 'capex-001' },
  { id: 'exp-cap-002', date: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000), amount: 4200, category: 'Manutenção', supplierName: 'Instalações Premium', description: 'Mão-de-obra instalação bomba (parcial)', registeredBy: 'fernanda', status: 'approved', approvedBy: 'thiago', expenseType: 'capex', capexProjectId: 'capex-001' },
]

export const monthlyBudget: MonthlyBudget = {
  month: '2026-03',
  total: 50000,
  totalSpent: 38450,
  categories: [
    { category: 'Alimentação', budgeted: 15000, spent: 14200 },
    { category: 'Limpeza', budgeted: 3000, spent: 960 },
    { category: 'Manutenção', budgeted: 5000, spent: 1850 },
    { category: 'Jardim/Piscina', budgeted: 3000, spent: 1200 },
    { category: 'Lavanderia', budgeted: 3000, spent: 2400 },
    { category: 'Veículos', budgeted: 4000, spent: 3240 },
    { category: 'Amenities', budgeted: 3000, spent: 1800 },
    { category: 'Eventos', budgeted: 8000, spent: 8500 },
    { category: 'Outros', budgeted: 6000, spent: 4300 },
  ],
}

export const monthlyTrend = [
  { month: 'Out', value: 52000 },
  { month: 'Nov', value: 48500 },
  { month: 'Dez', value: 61000 },
  { month: 'Jan', value: 44200 },
  { month: 'Fev', value: 49800 },
  { month: 'Mar', value: 38450 },
]

export const purchaseApprovals: PurchaseApproval[] = [
  {
    id: 'appr-001',
    item: 'Aspirador Industrial Dyson V15',
    amount: 2800,
    category: 'Manutenção',
    supplierName: 'Dyson Store',
    justification: 'O aspirador atual tem 5 anos e está com sucção reduzida. O Dyson V15 oferece performance superior e é silencioso para não incomodar os moradores.',
    requestedBy: 'fernanda',
    requestedAt: new Date(Date.now() - 4 * 60 * 60 * 1000),
    status: 'pending',
    expenseType: 'opex',
    photoUrls: [
      'https://images.unsplash.com/photo-1527515637462-cff94eecc1ac?w=500',
    ],
    projectedSavings: 480,
    paybackMonths: 24,
  },
  {
    id: 'appr-002',
    item: 'Serviço de Jardinagem Especial — Primavera',
    amount: 4500,
    category: 'Jardim/Piscina',
    supplierName: 'Jardins & Cia',
    justification: 'Renovação sazonal do jardim para a primavera: novos canteiros, remoção de espécies antigas e plantio de flores da estação.',
    requestedBy: 'fernanda',
    requestedAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
    status: 'pending',
    expenseType: 'opex',
    photoUrls: [
      'https://images.unsplash.com/photo-1416879595882-3373a0480b5b?w=500',
      'https://images.unsplash.com/photo-1585320806297-9794b3e4eeae?w=500',
    ],
  },
  {
    id: 'appr-003',
    item: 'Sistema de automação de iluminação (fase 1)',
    amount: 45000,
    category: 'Manutenção',
    supplierName: 'Lutron Brasil',
    justification: 'Primeira fase do projeto de automação — ambientes sociais e suítes principais. Cenas programáveis, integração futura com climatização. Economia de energia estimada em 15-20% no médio prazo.',
    requestedBy: 'fernanda',
    requestedAt: new Date(Date.now() - 1 * 24 * 60 * 60 * 1000),
    status: 'pending',
    expenseType: 'capex',
    capexProjectId: 'capex-003',
    photoUrls: [
      'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=500',
    ],
    projectedSavings: 12600,
    paybackMonths: 42,
  },
]

// ─── Suppliers ────────────────────────────────────────────────────────────────

export const suppliers: Supplier[] = [
  { id: 'sup-001', name: 'Lavanderia Premium SP', serviceType: 'Lavanderia', phone: '+55 11 3333-0001', email: 'contato@lavanderiasp.com.br', rating: 5, totalSpent: 28800, notes: 'Coleta às terças e sextas. Entrega em 48h.', lastContact: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000) },
  { id: 'sup-002', name: 'TechCool Ar Condicionado', serviceType: 'Manutenção AC', phone: '+55 11 3333-0002', email: 'servicos@techcool.com.br', rating: 4, totalSpent: 12400, notes: 'Técnico responsável: Eduardo. Atendimento de emergência disponível.', lastContact: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000) },
  { id: 'sup-003', name: 'Jardins & Cia', serviceType: 'Jardinagem e Paisagismo', phone: '+55 11 3333-0003', email: 'jardins@jardinsecia.com.br', rating: 5, totalSpent: 18600, notes: 'Visita semanal às quartas. Paisagista: Rodrigo Santi.', lastContact: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
  { id: 'sup-004', name: 'Pest Control SP', serviceType: 'Controle de Pragas', phone: '+55 11 3333-0004', email: 'agendamento@pestcontrolsp.com.br', rating: 4, totalSpent: 4800, notes: 'Visita semestral. Produtos pet-safe e eco.', lastContact: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000) },
  { id: 'sup-005', name: 'Eletricista Silva', serviceType: 'Elétrica e Hidráulica', phone: '+55 11 99999-0011', rating: 5, totalSpent: 8200, notes: 'Sr. Silva — confiável e discreto. Atende emergências.', lastContact: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000) },
]

// ─── Schedule Events ──────────────────────────────────────────────────────────

export const scheduleEvents: ScheduleEvent[] = [
  { id: 'evt-001', title: 'Almoço de Negócios', type: 'meal', startTime: new Date(new Date().setHours(12, 30, 0, 0)), endTime: new Date(new Date().setHours(14, 30, 0, 0)), guestCount: 6, description: 'Sócios da empresa. Cardápio: Risoto + Salmão', operationalImpact: ['Cozinha', 'Sala de Jantar'], color: '#4E8580' },
  { id: 'evt-002', title: 'Manutenção AC', type: 'maintenance', startTime: new Date(new Date().setHours(15, 0, 0, 0)), endTime: new Date(new Date().setHours(17, 0, 0, 0)), description: 'Visita técnica TechCool — inspeção sala principal', operationalImpact: ['Sala de Estar'], color: '#5D7479' },
  { id: 'evt-003', title: 'Chegada Sra. Clara', type: 'arrival', startTime: new Date(new Date().setHours(18, 0, 0, 0)), description: 'Chegando de viagem a Paris', operationalImpact: ['Suíte Master', 'Cozinha'], color: '#EA9864' },
  { id: 'evt-004', title: 'Pilates com Personal', type: 'wellness', startTime: new Date(new Date().setHours(7, 15, 0, 0)), endTime: new Date(new Date().setHours(8, 15, 0, 0)), description: 'Studio particular — sem impacto operacional', color: '#86AFA8' },
  {
    id: 'evt-005', title: 'Jantar Privativo', type: 'meal',
    startTime: new Date(new Date(today).setDate(today.getDate() + 2) ),
    endTime: new Date(new Date(today).setDate(today.getDate() + 2)),
    guestCount: 4, description: 'Jantar íntimo com família Almeida', operationalImpact: ['Cozinha', 'Sala de Jantar'], color: '#4E8580'
  },
  {
    id: 'evt-006', title: 'Visita Dr. Renato Silva', type: 'visit',
    startTime: new Date(new Date(today).setDate(today.getDate() + 1)),
    guestCount: 1, description: 'Médico particular — consulta mensal', color: '#A9A9B0'
  },
]

// ─── Notifications ────────────────────────────────────────────────────────────

export const notifications: Notification[] = [
  { id: 'n1', type: 'restock', title: 'Estoque crítico', message: 'San Pellegrino: apenas 2 unidades (mínimo: 6). Adicionar à lista de compras.', recipientRole: 'manager', read: false, createdAt: new Date(Date.now() - 20 * 60 * 1000), priority: 'high', icon: undefined, actionUrl: '/manager/inventory' },
  { id: 'n2', type: 'approval', title: 'Aprovação pendente', message: 'Fernanda solicitou aprovação: Aspirador Dyson V15 — R$2.800', recipientRole: 'owner', read: false, createdAt: new Date(Date.now() - 4 * 60 * 60 * 1000), priority: 'normal', icon: undefined, actionUrl: '/owner/approvals' },
  { id: 'n3', type: 'checklist', title: 'Checklist concluído', message: 'Roberto Lima concluiu: Setup de Piscina', recipientRole: 'manager', read: false, createdAt: new Date(Date.now() - 45 * 60 * 1000), priority: 'normal', icon: undefined, actionUrl: '/manager/checklists' },
  { id: 'n4', type: 'ticket', title: 'Novo chamado aberto', message: 'Carlos Mendes reportou: Irrigador quebrado — Jardim (Média prioridade)', recipientRole: 'manager', read: true, createdAt: new Date(Date.now() - 30 * 60 * 1000), priority: 'normal', icon: undefined, actionUrl: '/manager/maintenance' },
  { id: 'n5', type: 'arrival', title: 'Chegada em 2 horas', message: 'Sra. Clara chega às 18h. Iniciar protocolo de chegada.', recipientRole: ['manager', 'staff'], read: false, createdAt: new Date(Date.now() - 10 * 60 * 1000), priority: 'high', icon: undefined, actionUrl: '/manager/schedule' },
  { id: 'n6', type: 'maintenance', title: 'Manutenção preventiva', message: 'Limpeza de filtros da piscina vence em 2 dias.', recipientRole: 'manager', read: true, createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000), priority: 'normal', icon: undefined, actionUrl: '/manager/maintenance' },
  { id: 'n7', type: 'overdue', title: 'Checklist atrasado', message: 'Checklist Noturno de Segurança estava para ontem — Pedro Alves.', recipientRole: 'manager', read: false, createdAt: new Date(Date.now() - 8 * 60 * 60 * 1000), priority: 'high', icon: undefined, actionUrl: '/manager/checklists' },
]

// ─── Semaphore ────────────────────────────────────────────────────────────────

export const semaphoreAreas: SemaphoreArea[] = [
  { id: 'house', name: 'Casa', icon: 'home', status: 'yellow', summary: '1 item precisa de atenção', details: ['Checklist noturno atrasado', 'Tudo mais em ordem'] },
  { id: 'kitchen', name: 'Cozinha', icon: 'chefHat', status: 'yellow', summary: 'Estoque baixo: 3 itens', details: ['San Pellegrino crítico', 'Frutas da estação acabando', 'Café Blue Mountain baixo'] },
  { id: 'pool', name: 'Piscina', icon: 'waves', status: 'green', summary: 'Tudo em ordem', details: ['pH 7.4 — ideal', 'Espreguiçadeiras organizadas', 'Toalhas repostas'] },
  { id: 'vehicles', name: 'Veículos', icon: 'car', status: 'green', summary: 'Prontos e abastecidos', details: ['Range Rover — pronto', 'Mercedes S-Class — pronto'] },
  { id: 'suites', name: 'Suítes', icon: 'bed', status: 'yellow', summary: 'Suíte Master 63% concluída', details: ['Maria em andamento', 'Previsão: 10h30'] },
  { id: 'spa', name: 'Spa / Wellness', icon: 'sparkles', status: 'green', summary: 'Tudo em ordem', details: ['Sala de pilates preparada', 'Aromatizador ativo'] },
]

// ─── Deliveries / Encomendas ─────────────────────────────────────────────────

export const deliveries: Delivery[] = [
  {
    id: 'del-001',
    trackingCode: 'BR947621853SP',
    description: 'Bolsa Chanel Classic Flap',
    category: 'luxury',
    carrier: 'DHL Express',
    status: 'delivered',
    orderedAt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
    estimatedArrival: new Date(Date.now() - 1 * 24 * 60 * 60 * 1000),
    arrivedAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
    receivedBy: 'Fernanda Oliveira',
    recipientId: 'maira',
    recipientName: 'Clara Almeida',
    supplier: 'Chanel Boutique SP',
    notes: 'Caixa lacrada, conferido código de autenticidade',
    items: [{ name: 'Bolsa Chanel Classic Flap Medium', quantity: 1 }],
    notifiedOwner: false,
    storageLocation: 'Closet Sra. Clara — prateleira superior',
  },
  {
    id: 'del-002',
    trackingCode: 'BR384719265RJ',
    description: 'Whisky Macallan 18 Anos (3 garrafas)',
    category: 'food',
    carrier: 'Correios SEDEX',
    status: 'delivered',
    orderedAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
    estimatedArrival: new Date(Date.now() - 12 * 60 * 60 * 1000),
    arrivedAt: new Date(Date.now() - 4 * 60 * 60 * 1000),
    receivedBy: 'Fernanda Oliveira',
    recipientId: 'thiago',
    recipientName: 'Rafael Almeida',
    supplier: 'Empório Santa Mônica',
    items: [{ name: 'Whisky Macallan 18 Anos', quantity: 3, unit: 'garrafa' }],
    notifiedOwner: false,
    storageLocation: 'Adega — seção de destilados, prateleira 3',
  },
  {
    id: 'del-003',
    trackingCode: 'LX948271635CN',
    description: 'Cápsulas Nespresso Roma (Edição Limitada)',
    category: 'food',
    carrier: 'FedEx',
    status: 'in_transit',
    orderedAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
    estimatedArrival: new Date(Date.now() + 1 * 24 * 60 * 60 * 1000),
    recipientId: 'thiago',
    recipientName: 'Rafael Almeida',
    supplier: 'Nespresso Online',
    items: [{ name: 'Cápsulas Roma Edição Limitada', quantity: 5, unit: 'caixa' }],
    notifiedOwner: false,
  },
  {
    id: 'del-004',
    trackingCode: 'BR562839471SP',
    description: 'Produtos de limpeza premium',
    category: 'household',
    carrier: 'Transportadora Local',
    status: 'delivered',
    orderedAt: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000),
    arrivedAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
    receivedBy: 'Maria Santos',
    recipientId: 'fernanda',
    recipientName: 'Gestão da Casa',
    supplier: 'CleanPro Distribuidora',
    items: [
      { name: 'Detergente neutro premium', quantity: 6, unit: 'frasco' },
      { name: 'Desinfetante lavanda', quantity: 4, unit: 'frasco' },
      { name: 'Lustra-móveis cera de abelha', quantity: 2, unit: 'frasco' },
    ],
    notifiedOwner: false,
    storageLocation: 'Dispensa de limpeza — armário A',
  },
  {
    id: 'del-005',
    trackingCode: 'US738291645NY',
    description: 'Velas Diptyque Baies (6 unidades)',
    category: 'luxury',
    carrier: 'DHL Express',
    status: 'shipped',
    orderedAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
    estimatedArrival: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
    recipientId: 'maira',
    recipientName: 'Clara Almeida',
    supplier: 'Diptyque Paris',
    items: [{ name: 'Vela Baies 300g', quantity: 6, unit: 'unidade' }],
    notifiedOwner: false,
  },
  {
    id: 'del-006',
    description: 'Amenities Acqua Di Parma (reposição)',
    category: 'luxury',
    carrier: 'Sephora Entrega',
    status: 'ordered',
    orderedAt: new Date(Date.now() - 1 * 24 * 60 * 60 * 1000),
    estimatedArrival: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000),
    recipientId: 'fernanda',
    recipientName: 'Gestão da Casa',
    supplier: 'Sephora',
    items: [
      { name: 'Sabonete líquido Acqua Di Parma', quantity: 8, unit: 'frasco' },
      { name: 'Shampoo Acqua Di Parma', quantity: 4, unit: 'frasco' },
      { name: 'Condicionador Acqua Di Parma', quantity: 4, unit: 'frasco' },
    ],
    notifiedOwner: false,
  },
  {
    id: 'del-007',
    trackingCode: 'BR291847563MG',
    description: 'Peças de reposição AC — Compressor',
    category: 'maintenance',
    carrier: 'Transportadora TechCool',
    status: 'in_transit',
    orderedAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
    estimatedArrival: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
    recipientId: 'fernanda',
    recipientName: 'Gestão da Casa',
    supplier: 'TechCool Ar Condicionado',
    items: [{ name: 'Compressor split inverter 24000 BTU', quantity: 1 }],
    notifiedOwner: false,
    notes: 'Urgente — para manutenção do AC da sala principal',
  },
  {
    id: 'del-008',
    trackingCode: 'BR843926175SP',
    description: 'Suplementos e vitaminas',
    category: 'medical',
    carrier: 'Correios PAC',
    status: 'delivered',
    orderedAt: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000),
    arrivedAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
    receivedBy: 'Fernanda Oliveira',
    recipientId: 'maira',
    recipientName: 'Clara Almeida',
    supplier: 'Growth Supplements',
    items: [
      { name: 'Whey Protein Isolado', quantity: 2, unit: 'pote' },
      { name: 'Creatina monohidratada', quantity: 1, unit: 'pote' },
      { name: 'Multivitamínico feminino', quantity: 1, unit: 'frasco' },
    ],
    notifiedOwner: true,
    storageLocation: 'Despensa Sra. Clara — prateleira de suplementos',
  },
  {
    id: 'del-009',
    trackingCode: 'JP583927146TK',
    description: 'Pokemon TCG — Booster Box Supercharged Spark',
    category: 'personal',
    carrier: 'FedEx International',
    status: 'shipped',
    orderedAt: new Date(Date.now() - 1 * 24 * 60 * 60 * 1000),
    estimatedArrival: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    recipientId: 'thiago',
    recipientName: 'Rafael Almeida',
    supplier: 'Pokemon Center Japan',
    items: [
      { name: 'Booster Box SV10 Supercharged Spark', quantity: 2 },
      { name: 'Elite Trainer Box SV10', quantity: 1 },
    ],
    notifiedOwner: false,
    notes: 'Importação direta do Japão — verificar impostos na chegada',
  },
  {
    id: 'del-010',
    description: 'Flores semanais — arranjos premium',
    category: 'household',
    carrier: 'Entrega própria',
    status: 'delivered',
    orderedAt: new Date(Date.now() - 1 * 24 * 60 * 60 * 1000),
    arrivedAt: new Date(Date.now() - 6 * 60 * 60 * 1000),
    receivedBy: 'Ana Costa',
    recipientId: 'fernanda',
    recipientName: 'Gestão da Casa',
    supplier: 'Floricultura Moema',
    items: [
      { name: 'Arranjo rosas brancas (suíte master)', quantity: 1 },
      { name: 'Arranjo orquídeas (sala de estar)', quantity: 1 },
      { name: 'Arranjo tropical (hall de entrada)', quantity: 1 },
    ],
    notifiedOwner: false,
    storageLocation: 'Distribuído nos respectivos ambientes',
  },
]

// ─── Staff Performance ───────────────────────────────────────────────────────

export const staffPerformance: StaffPerformance[] = [
  {
    staffId: 'maria',
    currentScore: 92,
    level: 'excellent',
    trend: +4,
    monthlyHistory: [
      { month: '2025-10', score: 85, tasksCompleted: 118, tasksAssigned: 125, avgRating: 4.2, reviewCount: 22, onTimePercentage: 91, photoApprovalRate: 88 },
      { month: '2025-11', score: 87, tasksCompleted: 122, tasksAssigned: 128, avgRating: 4.3, reviewCount: 24, onTimePercentage: 93, photoApprovalRate: 90 },
      { month: '2025-12', score: 84, tasksCompleted: 108, tasksAssigned: 120, avgRating: 4.1, reviewCount: 20, onTimePercentage: 88, photoApprovalRate: 85 },
      { month: '2026-01', score: 89, tasksCompleted: 126, tasksAssigned: 130, avgRating: 4.4, reviewCount: 25, onTimePercentage: 95, photoApprovalRate: 92 },
      { month: '2026-02', score: 88, tasksCompleted: 120, tasksAssigned: 128, avgRating: 4.3, reviewCount: 23, onTimePercentage: 94, photoApprovalRate: 91 },
      { month: '2026-03', score: 92, tasksCompleted: 130, tasksAssigned: 135, avgRating: 4.6, reviewCount: 26, onTimePercentage: 96, photoApprovalRate: 95 },
    ],
    recentReviews: [
      { taskId: 'exec-001', taskName: 'Arrumação Suíte Master', staffId: 'maria', rating: 5, photoApproved: true, reviewedAt: new Date(Date.now() - 2 * 60 * 60 * 1000), reviewerNotes: 'Impecável, padrão hoteleiro mantido' },
      { taskId: 'exec-010', taskName: 'Limpeza Sala de Estar', staffId: 'maria', rating: 5, photoApproved: true, reviewedAt: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      { taskId: 'exec-011', taskName: 'Arrumação Suíte 2', staffId: 'maria', rating: 4, photoApproved: true, reviewedAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000), reviewerNotes: 'Bom, mas amenities faltando' },
      { taskId: 'exec-012', taskName: 'Turn-Down Service', staffId: 'maria', rating: 5, photoApproved: true, reviewedAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000) },
    ],
    strengths: ['Atenção a detalhes', 'Consistência diária', 'Proativa na reposição'],
    improvements: [],
    suggestion: { type: 'reward', message: 'Desempenho excepcional nos últimos 3 meses. Sugerir bônus de R$500 ou folga extra.' },
  },
  {
    staffId: 'joao',
    currentScore: 78,
    level: 'good',
    trend: -3,
    monthlyHistory: [
      { month: '2025-10', score: 82, tasksCompleted: 85, tasksAssigned: 90, avgRating: 4.0, reviewCount: 18, onTimePercentage: 90, photoApprovalRate: 85 },
      { month: '2025-11', score: 85, tasksCompleted: 88, tasksAssigned: 92, avgRating: 4.2, reviewCount: 19, onTimePercentage: 92, photoApprovalRate: 88 },
      { month: '2025-12', score: 80, tasksCompleted: 78, tasksAssigned: 88, avgRating: 3.9, reviewCount: 16, onTimePercentage: 85, photoApprovalRate: 80 },
      { month: '2026-01', score: 83, tasksCompleted: 86, tasksAssigned: 92, avgRating: 4.1, reviewCount: 18, onTimePercentage: 89, photoApprovalRate: 84 },
      { month: '2026-02', score: 81, tasksCompleted: 82, tasksAssigned: 90, avgRating: 4.0, reviewCount: 17, onTimePercentage: 88, photoApprovalRate: 82 },
      { month: '2026-03', score: 78, tasksCompleted: 75, tasksAssigned: 88, avgRating: 3.8, reviewCount: 15, onTimePercentage: 84, photoApprovalRate: 78 },
    ],
    recentReviews: [
      { taskId: 'exec-020', taskName: 'Preparação Almoço', staffId: 'joao', rating: 4, photoApproved: true, reviewedAt: new Date(Date.now() - 4 * 60 * 60 * 1000) },
      { taskId: 'exec-021', taskName: 'Preparação Jantar', staffId: 'joao', rating: 3, photoApproved: false, reviewedAt: new Date(Date.now() - 28 * 60 * 60 * 1000), reviewerNotes: 'Apresentação fora do padrão, foto rejeitada' },
      { taskId: 'exec-022', taskName: 'Café da Manhã', staffId: 'joao', rating: 4, photoApproved: true, reviewedAt: new Date(Date.now() - 48 * 60 * 60 * 1000) },
    ],
    strengths: ['Criatividade nos pratos', 'Bom com eventos especiais'],
    improvements: ['Apresentação precisa melhorar', 'Pontualidade no prato do dia'],
    suggestion: { type: 'training', message: 'Queda de 3 pontos. Sugerir reciclagem de empratamento e apresentação.' },
  },
  {
    staffId: 'carlos',
    currentScore: 95,
    level: 'excellent',
    trend: +2,
    monthlyHistory: [
      { month: '2025-10', score: 90, tasksCompleted: 105, tasksAssigned: 108, avgRating: 4.5, reviewCount: 20, onTimePercentage: 96, photoApprovalRate: 94 },
      { month: '2025-11', score: 92, tasksCompleted: 110, tasksAssigned: 112, avgRating: 4.6, reviewCount: 22, onTimePercentage: 97, photoApprovalRate: 95 },
      { month: '2025-12', score: 91, tasksCompleted: 102, tasksAssigned: 108, avgRating: 4.5, reviewCount: 20, onTimePercentage: 95, photoApprovalRate: 93 },
      { month: '2026-01', score: 93, tasksCompleted: 112, tasksAssigned: 115, avgRating: 4.7, reviewCount: 23, onTimePercentage: 97, photoApprovalRate: 96 },
      { month: '2026-02', score: 93, tasksCompleted: 108, tasksAssigned: 112, avgRating: 4.6, reviewCount: 21, onTimePercentage: 96, photoApprovalRate: 95 },
      { month: '2026-03', score: 95, tasksCompleted: 115, tasksAssigned: 118, avgRating: 4.8, reviewCount: 24, onTimePercentage: 98, photoApprovalRate: 97 },
    ],
    recentReviews: [
      { taskId: 'exec-030', taskName: 'Manutenção Jardim Leste', staffId: 'carlos', rating: 5, photoApproved: true, reviewedAt: new Date(Date.now() - 6 * 60 * 60 * 1000), reviewerNotes: 'Excelente. Jardim impecável para o evento.' },
      { taskId: 'exec-031', taskName: 'Poda das Cercas Vivas', staffId: 'carlos', rating: 5, photoApproved: true, reviewedAt: new Date(Date.now() - 30 * 60 * 60 * 1000) },
      { taskId: 'exec-032', taskName: 'Irrigação Setor Sul', staffId: 'carlos', rating: 5, photoApproved: true, reviewedAt: new Date(Date.now() - 54 * 60 * 60 * 1000) },
    ],
    strengths: ['Excelência constante', 'Zero atrasos', 'Cuidado excepcional'],
    improvements: [],
    suggestion: { type: 'reward', message: 'Melhor desempenho da equipe. Sugerir promoção a supervisor de áreas externas e aumento de 15%.' },
  },
  {
    staffId: 'roberto',
    currentScore: 86,
    level: 'good',
    trend: +1,
    monthlyHistory: [
      { month: '2025-10', score: 82, tasksCompleted: 78, tasksAssigned: 85, avgRating: 4.1, reviewCount: 16, onTimePercentage: 89, photoApprovalRate: 86 },
      { month: '2025-11', score: 84, tasksCompleted: 82, tasksAssigned: 88, avgRating: 4.2, reviewCount: 17, onTimePercentage: 91, photoApprovalRate: 88 },
      { month: '2025-12', score: 83, tasksCompleted: 76, tasksAssigned: 84, avgRating: 4.1, reviewCount: 15, onTimePercentage: 88, photoApprovalRate: 85 },
      { month: '2026-01', score: 85, tasksCompleted: 84, tasksAssigned: 90, avgRating: 4.3, reviewCount: 18, onTimePercentage: 92, photoApprovalRate: 90 },
      { month: '2026-02', score: 85, tasksCompleted: 80, tasksAssigned: 86, avgRating: 4.2, reviewCount: 16, onTimePercentage: 91, photoApprovalRate: 88 },
      { month: '2026-03', score: 86, tasksCompleted: 82, tasksAssigned: 88, avgRating: 4.3, reviewCount: 17, onTimePercentage: 93, photoApprovalRate: 91 },
    ],
    recentReviews: [
      { taskId: 'exec-003', taskName: 'Setup de Piscina', staffId: 'roberto', rating: 5, photoApproved: true, reviewedAt: new Date(Date.now() - 3 * 60 * 60 * 1000), reviewerNotes: 'Perfeito, pH ideal' },
      { taskId: 'exec-040', taskName: 'Limpeza Filtros', staffId: 'roberto', rating: 4, photoApproved: true, reviewedAt: new Date(Date.now() - 27 * 60 * 60 * 1000) },
    ],
    strengths: ['Confiável', 'Bom conhecimento técnico de piscinas'],
    improvements: ['Velocidade pode melhorar'],
  },
  {
    staffId: 'ana',
    currentScore: 45,
    level: 'critical',
    trend: -12,
    monthlyHistory: [
      { month: '2025-10', score: 72, tasksCompleted: 70, tasksAssigned: 85, avgRating: 3.5, reviewCount: 14, onTimePercentage: 78, photoApprovalRate: 72 },
      { month: '2025-11', score: 68, tasksCompleted: 62, tasksAssigned: 82, avgRating: 3.3, reviewCount: 12, onTimePercentage: 72, photoApprovalRate: 65 },
      { month: '2025-12', score: 65, tasksCompleted: 55, tasksAssigned: 78, avgRating: 3.1, reviewCount: 10, onTimePercentage: 68, photoApprovalRate: 60 },
      { month: '2026-01', score: 60, tasksCompleted: 52, tasksAssigned: 80, avgRating: 2.9, reviewCount: 10, onTimePercentage: 62, photoApprovalRate: 55 },
      { month: '2026-02', score: 57, tasksCompleted: 48, tasksAssigned: 78, avgRating: 2.7, reviewCount: 9, onTimePercentage: 58, photoApprovalRate: 50 },
      { month: '2026-03', score: 45, tasksCompleted: 38, tasksAssigned: 75, avgRating: 2.3, reviewCount: 8, onTimePercentage: 48, photoApprovalRate: 42 },
    ],
    recentReviews: [
      { taskId: 'exec-050', taskName: 'Arrumação Suíte 3', staffId: 'ana', rating: 2, photoApproved: false, reviewedAt: new Date(Date.now() - 5 * 60 * 60 * 1000), reviewerNotes: 'Lençóis com vinco, banheiro incompleto. Foto reprovada.' },
      { taskId: 'exec-051', taskName: 'Reposição Amenities', staffId: 'ana', rating: 1, photoApproved: false, reviewedAt: new Date(Date.now() - 29 * 60 * 60 * 1000), reviewerNotes: 'Itens errados colocados. Refazer.' },
      { taskId: 'exec-052', taskName: 'Limpeza Sala TV', staffId: 'ana', rating: 3, photoApproved: true, reviewedAt: new Date(Date.now() - 53 * 60 * 60 * 1000) },
    ],
    strengths: [],
    improvements: ['Qualidade abaixo do mínimo', 'Fotos frequentemente reprovadas', 'Atrasos recorrentes', 'Falta de atenção a detalhes'],
    suggestion: { type: 'replacement', message: 'Desempenho crítico por 4 meses consecutivos (45 pts). Queda de 27 pontos desde outubro. Recomenda-se desligamento e substituição imediata.' },
  },
  {
    staffId: 'pedro',
    currentScore: 71,
    level: 'watch',
    trend: -5,
    monthlyHistory: [
      { month: '2025-10', score: 80, tasksCompleted: 55, tasksAssigned: 60, avgRating: 3.9, reviewCount: 12, onTimePercentage: 88, photoApprovalRate: 85 },
      { month: '2025-11', score: 78, tasksCompleted: 52, tasksAssigned: 58, avgRating: 3.8, reviewCount: 11, onTimePercentage: 85, photoApprovalRate: 82 },
      { month: '2025-12', score: 76, tasksCompleted: 48, tasksAssigned: 56, avgRating: 3.7, reviewCount: 10, onTimePercentage: 82, photoApprovalRate: 78 },
      { month: '2026-01', score: 77, tasksCompleted: 52, tasksAssigned: 60, avgRating: 3.8, reviewCount: 11, onTimePercentage: 84, photoApprovalRate: 80 },
      { month: '2026-02', score: 76, tasksCompleted: 50, tasksAssigned: 58, avgRating: 3.7, reviewCount: 10, onTimePercentage: 82, photoApprovalRate: 78 },
      { month: '2026-03', score: 71, tasksCompleted: 44, tasksAssigned: 56, avgRating: 3.4, reviewCount: 9, onTimePercentage: 76, photoApprovalRate: 72 },
    ],
    recentReviews: [
      { taskId: 'exec-060', taskName: 'Ronda Noturna', staffId: 'pedro', rating: 3, photoApproved: true, reviewedAt: new Date(Date.now() - 10 * 60 * 60 * 1000), reviewerNotes: 'Ronda feita mas atrasada 40 min' },
      { taskId: 'exec-004', taskName: 'Checklist Noturno', staffId: 'pedro', rating: 2, photoApproved: false, reviewedAt: new Date(Date.now() - 34 * 60 * 60 * 1000), reviewerNotes: 'Não realizado. Checklist atrasado.' },
    ],
    strengths: ['Bom motorista', 'Conhece bem as rotas'],
    improvements: ['Checklist de segurança negligenciado', 'Atrasos frequentes no turno noturno'],
    suggestion: { type: 'warning', message: 'Queda consistente. Score 71 — próximo do nível crítico. Advertência formal e acompanhamento semanal recomendados.' },
  },
  {
    staffId: 'andre',
    currentScore: 82,
    level: 'good',
    trend: +6,
    monthlyHistory: [
      { month: '2025-10', score: 68, tasksCompleted: 42, tasksAssigned: 55, avgRating: 3.3, reviewCount: 10, onTimePercentage: 72, photoApprovalRate: 68 },
      { month: '2025-11', score: 72, tasksCompleted: 48, tasksAssigned: 58, avgRating: 3.5, reviewCount: 12, onTimePercentage: 78, photoApprovalRate: 74 },
      { month: '2025-12', score: 74, tasksCompleted: 50, tasksAssigned: 56, avgRating: 3.6, reviewCount: 11, onTimePercentage: 80, photoApprovalRate: 76 },
      { month: '2026-01', score: 76, tasksCompleted: 52, tasksAssigned: 58, avgRating: 3.8, reviewCount: 12, onTimePercentage: 84, photoApprovalRate: 80 },
      { month: '2026-02', score: 76, tasksCompleted: 50, tasksAssigned: 56, avgRating: 3.7, reviewCount: 11, onTimePercentage: 82, photoApprovalRate: 78 },
      { month: '2026-03', score: 82, tasksCompleted: 56, tasksAssigned: 60, avgRating: 4.1, reviewCount: 14, onTimePercentage: 90, photoApprovalRate: 88 },
    ],
    recentReviews: [
      { taskId: 'exec-070', taskName: 'Reparo Irrigação', staffId: 'andre', rating: 5, photoApproved: true, reviewedAt: new Date(Date.now() - 8 * 60 * 60 * 1000), reviewerNotes: 'Excelente trabalho, rápido e eficiente' },
      { taskId: 'exec-071', taskName: 'Troca de Lâmpada Suíte 3', staffId: 'andre', rating: 4, photoApproved: true, reviewedAt: new Date(Date.now() - 32 * 60 * 60 * 1000) },
    ],
    strengths: ['Melhoria constante', 'Bom com reparos elétricos'],
    improvements: ['Ainda pode melhorar velocidade'],
    suggestion: { type: 'reward', message: 'Maior evolução da equipe (+14 pts em 6 meses). Sugerir reconhecimento público e bônus de R$300.' },
  },
]
