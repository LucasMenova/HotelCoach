'use client'

/**
 * useNavItems — fonte única da navegação por papel.
 *
 * Consumidores: Sidebar (lista plana), CommandPalette/SidebarSearch (busca),
 * Header (drawer mobile com busca e grupos) e MobileNav (dock por papel).
 * Nenhum outro arquivo deve declarar listas de rotas.
 *
 * Grupos (plano 0.6): Frente · Receita & Canais · Operação · Financeiro ·
 * Hóspede & Marketing · Configurações. As listas planas (ownerNav,
 * managerNav, staffNav) seguem a ordem dos grupos.
 *
 * Só entram rotas que existem em src/app. Ao criar uma tela nova, adicione
 * aqui (grupo certo) e a chave nav.* em translations.ts.
 *
 * Extraído do Sidebar.tsx para quebrar import circular com CommandPalette.
 */

import {
  Plug, Home, ClipboardList, Wrench, Package, ShoppingCart, Users, Calendar, DollarSign, CheckSquare, Truck, BarChart2,
  FolderOpen, CalendarClock, Globe, Shield, BedDouble, CalendarCheck, Tag, UserCircle, Clock, MessageCircle, ClipboardCheck,
  Receipt, History, ShieldCheck, Layers, Ticket, Building2, FileText, Box, WashingMachine, TrendingUp, Megaphone, Star,
  Target, UtensilsCrossed, PartyPopper, Flower2, Car, Plus, Inbox, ScanFace, CreditCard, Landmark, Gift, PieChart,
  Sparkles, Lock, Code2, MessageSquare, ChefHat, Upload, CalendarRange, ListChecks, FileSpreadsheet, Gauge, Sun, Sparkle, MoreHorizontal,
} from 'lucide-react'
import { useTheme } from '@/contexts/ThemeContext'

export type NavItem = {
  label: string
  href: string
  icon: React.ReactNode
  badge?: number
  /** Palavras extras para a busca (sinônimos, termo em inglês). */
  keywords?: string
}

export type NavGroup = {
  id: string
  label: string
  items: NavItem[]
}

export type NavRole = 'owner' | 'manager' | 'staff'

/** Item do dock mobile. `href: null` = botão "Mais" (abre o drawer). */
export type DockItem = { label: string; href: string | null; icon: React.ReactNode }

const I = 18
const ic = (Icon: typeof Home) => <Icon size={I} strokeWidth={1.5} />
const dk = (Icon: typeof Home) => <Icon size={20} strokeWidth={1.5} />

export function useNavItems() {
  const { tt } = useTheme()

  const ownerGroups: NavGroup[] = [
    {
      id: 'owner-overview',
      label: tt('nav.group.overview', 'Visão geral'),
      items: [
        { label: tt('nav.home', 'Início'), href: '/owner', icon: ic(Home) },
        { label: tt('nav.readiness', 'Prontidão'), href: '/owner/readiness', icon: ic(Gauge), keywords: 'semaforo areas status' },
        { label: tt('nav.digest', 'Resumos'), href: '/owner/digest', icon: ic(BarChart2), keywords: 'digest mensal' },
        { label: tt('nav.ownerSchedule', 'Agenda'), href: '/owner/schedule', icon: ic(Calendar), keywords: 'agenda compromissos vencimentos' },
        { label: tt('nav.chat', 'Chat'), href: '/owner/chat', icon: ic(MessageCircle) },
      ],
    },
    {
      id: 'owner-finance',
      label: tt('nav.group.finance', 'Financeiro'),
      items: [
        { label: tt('nav.approvals', 'Aprovações'), href: '/owner/approvals', icon: ic(CheckSquare) },
        { label: tt('nav.financial', 'Financeiro'), href: '/owner/financial', icon: ic(DollarSign) },
        { label: tt('nav.audit', 'Auditoria'), href: '/admin/audit', icon: ic(Shield), keywords: 'log eventos' },
      ],
    },
  ]

  const managerGroups: NavGroup[] = [
    {
      id: 'front',
      label: tt('nav.group.front', 'Frente'),
      items: [
        { label: tt('nav.dashboard', 'Painel'), href: '/manager', icon: ic(Home), keywords: 'dashboard inicio' },
        { label: tt('nav.today', 'Hoje'), href: '/manager/today', icon: ic(Sun), keywords: 'chegadas saidas arrivals' },
        { label: tt('nav.reservations', 'Reservas'), href: '/manager/reservations', icon: ic(CalendarCheck), keywords: 'booking' },
        { label: tt('nav.tapeChart', 'Mapa de reservas'), href: '/manager/reservations?view=map', icon: ic(CalendarRange), keywords: 'tape chart mapa quartos arrastar grade' },
        { label: tt('nav.inbox', 'Inbox'), href: '/manager/inbox', icon: ic(Inbox), keywords: 'mensagens whatsapp email' },
        { label: tt('nav.preCheckins', 'Pré-check-ins'), href: '/manager/pre-checkins', icon: ic(ClipboardCheck), keywords: 'check-in online fnrh' },
        { label: tt('nav.kiosk', 'Quiosque'), href: '/manager/kiosk', icon: ic(ScanFace), keywords: 'totem self check-in chave' },
        { label: tt('nav.waitlist', 'Lista de espera'), href: '/manager/waitlist', icon: ic(Clock) },
        { label: tt('nav.roomingList', 'Rooming list'), href: '/manager/rooming-list', icon: ic(ListChecks) },
        { label: tt('nav.yearlyMap', 'Mapa anual'), href: '/manager/yearly-map', icon: ic(Calendar) },
        { label: tt('nav.groups', 'Grupos'), href: '/manager/groups', icon: ic(Users) },
        { label: tt('nav.corporate', 'Corporate'), href: '/manager/corporate', icon: ic(Building2), keywords: 'empresas acordos' },
        { label: tt('nav.chat', 'Chat'), href: '/manager/chat', icon: ic(MessageCircle), keywords: 'equipe' },
      ],
    },
    {
      id: 'revenue',
      label: tt('nav.group.revenue', 'Receita & Canais'),
      items: [
        { label: tt('nav.revenue', 'Central de receita'), href: '/manager/revenue', icon: ic(Gauge), keywords: 'rms revenue comp set paridade concorrentes' },
        { label: tt('nav.copilot', 'Pergunte ao Mobius'), href: '/manager/copilot', icon: ic(MessageSquare), keywords: 'ia ai copiloto assistente claude' },
        { label: tt('nav.rates', 'Tarifas'), href: '/manager/rates', icon: ic(Tag) },
        { label: tt('nav.yield', 'Tarifas dinâmicas'), href: '/manager/yield', icon: ic(TrendingUp), keywords: 'revenue yield' },
        { label: tt('nav.channels', 'Canais'), href: '/manager/channels', icon: ic(Globe), keywords: 'ota booking expedia airbnb' },
        { label: tt('nav.directBooking', 'Motor de reservas'), href: '/manager/direct-booking', icon: ic(CalendarCheck), keywords: 'reserva direta site widget google hotel ads booking engine' },
        { label: tt('nav.upsell', 'Upsell'), href: '/manager/upsell', icon: ic(Sparkles), keywords: 'ofertas extras' },
        { label: tt('nav.packages', 'Pacotes'), href: '/manager/settings/packages', icon: ic(Layers) },
        { label: tt('nav.promoCodes', 'Códigos promo'), href: '/manager/settings/promo-codes', icon: ic(Ticket) },
        { label: tt('nav.cancellationPolicies', 'Políticas de cancelamento'), href: '/manager/settings/cancellation-policies', icon: ic(ShieldCheck) },
        { label: tt('nav.forecast', 'Forecast & Budget'), href: '/manager/forecast', icon: ic(Target), keywords: 'orçamento previsão' },
        { label: tt('nav.network', 'Rede de hotéis'), href: '/manager/network', icon: ic(Building2) },
      ],
    },
    {
      id: 'ops',
      label: tt('nav.group.ops', 'Operação'),
      items: [
        { label: tt('nav.rooms', 'Quartos'), href: '/manager/rooms', icon: ic(BedDouble) },
        { label: tt('nav.housekeeping', 'Governança'), href: '/manager/housekeeping', icon: ic(Sparkle), keywords: 'limpeza camareira' },
        { label: tt('nav.tasks', 'Tarefas'), href: '/manager/tasks', icon: ic(CheckSquare) },
        { label: tt('nav.checklists', 'Checklists'), href: '/manager/checklists', icon: ic(ClipboardList) },
        { label: tt('nav.protocols', 'Protocolos'), href: '/manager/protocols', icon: ic(FileText), keywords: 'procedimentos pop' },
        { label: tt('nav.maintenance', 'Manutenção'), href: '/manager/maintenance', icon: ic(Wrench) },
        { label: tt('nav.preventive', 'Preventiva'), href: '/manager/maintenance/preventive', icon: ic(ListChecks), keywords: 'equipamentos plano manutencao' },
        { label: tt('nav.timeline', 'Cronograma'), href: '/manager/timeline', icon: ic(CalendarClock) },
        { label: tt('nav.staff', 'Equipe'), href: '/manager/staff', icon: ic(Users) },
        { label: tt('nav.staffSchedule', 'Escala'), href: '/manager/staff/schedule', icon: ic(CalendarRange), keywords: 'turnos plantao' },
        { label: tt('nav.timeClock', 'Ponto'), href: '/manager/staff/time-clock', icon: ic(Clock), keywords: 'ponto eletronico afd portaria 671 marcacao' },
        { label: tt('nav.inventory', 'Estoque'), href: '/manager/inventory', icon: ic(Package) },
        { label: tt('nav.shopping', 'Compras'), href: '/manager/shopping', icon: ic(ShoppingCart) },
        { label: tt('nav.deliveries', 'Encomendas'), href: '/manager/deliveries', icon: ic(Package) },
        { label: tt('nav.suppliers', 'Fornecedores'), href: '/manager/suppliers', icon: ic(Truck) },
        { label: tt('nav.laundry', 'Lavanderia'), href: '/manager/laundry', icon: ic(WashingMachine) },
        { label: tt('nav.lostFound', 'Achados e perdidos'), href: '/manager/lost-found', icon: ic(Box), keywords: 'lost found' },
        { label: tt('nav.fb', 'Restaurante & Bar'), href: '/manager/fb', icon: ic(UtensilsCrossed), keywords: 'pdv comandas' },
        { label: tt('nav.kds', 'Telas de cozinha'), href: '/staff/kds', icon: ic(ChefHat), keywords: 'kds cozinha bar pedidos' },
        { label: tt('nav.events', 'Eventos & MICE'), href: '/manager/events', icon: ic(PartyPopper) },
        { label: tt('nav.spa', 'Spa'), href: '/manager/spa', icon: ic(Flower2) },
        { label: tt('nav.mobius', 'Mobius Drive'), href: '/manager/mobius', icon: ic(Car), keywords: 'transfer motorista' },
      ],
    },
    {
      id: 'finance',
      label: tt('nav.group.finance', 'Financeiro'),
      items: [
        { label: tt('nav.nightAudit', 'Auditoria noturna'), href: '/manager/night-audit', icon: ic(ClipboardCheck), keywords: 'night audit fechamento' },
        { label: tt('nav.cashClose', 'Fechamento de caixa'), href: '/manager/cash-close', icon: ic(DollarSign) },
        { label: tt('nav.payments', 'Pagamentos'), href: '/manager/payments', icon: ic(CreditCard), keywords: 'pix cartao caucao' },
        { label: tt('nav.billing', 'Cobrança'), href: '/manager/billing', icon: ic(Receipt), keywords: 'folio conta' },
        { label: tt('nav.cityLedger', 'Contas a faturar'), href: '/manager/city-ledger', icon: ic(Building2), keywords: 'city ledger faturado empresa agencia' },
        { label: tt('nav.fiscal', 'Fiscal'), href: '/manager/fiscal', icon: ic(Landmark), keywords: 'nfse nfce nota fnrh' },
        { label: tt('nav.accounting', 'Contabilidade'), href: '/manager/fiscal?tab=accounting', icon: ic(FileSpreadsheet), keywords: 'contador lancamentos omie dominio alterdata exportacao' },
        { label: tt('nav.financial', 'Financeiro'), href: '/manager/financial', icon: ic(DollarSign) },
        { label: tt('nav.reports', 'Relatórios'), href: '/manager/reports', icon: ic(BarChart2) },
        { label: tt('nav.dre', 'DRE'), href: '/manager/reports/dre', icon: ic(FileSpreadsheet), keywords: 'resultado' },
        { label: tt('nav.analytics', 'Analíticos'), href: '/manager/reports/analytics', icon: ic(PieChart) },
        { label: tt('nav.audit', 'Auditoria'), href: '/manager/audit', icon: ic(History), keywords: 'log eventos' },
      ],
    },
    {
      id: 'guest',
      label: tt('nav.group.guest', 'Hóspede & Marketing'),
      items: [
        { label: tt('nav.guests', 'Hóspedes'), href: '/manager/guests', icon: ic(UserCircle), keywords: 'crm clientes' },
        { label: tt('nav.loyalty', 'Fidelidade'), href: '/manager/loyalty', icon: ic(Gift), keywords: 'pontos programa' },
        { label: tt('nav.segments', 'Segmentos'), href: '/manager/segments', icon: ic(Target) },
        { label: tt('nav.campaigns', 'Campanhas'), href: '/manager/campaigns', icon: ic(Megaphone) },
        { label: tt('nav.reviews', 'Avaliações e NPS'), href: '/manager/reviews', icon: ic(Star), keywords: 'reviews nps' },
        { label: tt('nav.privacyRequests', 'Pedidos LGPD'), href: '/manager/privacy-requests', icon: ic(Lock), keywords: 'privacidade titular' },
      ],
    },
    {
      id: 'settings',
      label: tt('nav.group.settings', 'Configurações'),
      items: [
        { label: tt('nav.preferences', 'Políticas do hotel'), href: '/manager/preferences', icon: ic(ShieldCheck) },
        { label: tt('nav.checkinOnline', 'Check-in online'), href: '/manager/settings/checkin-online', icon: ic(ClipboardCheck), keywords: 'termos caucao documento' },
        { label: tt('nav.templatesLabel', 'Templates'), href: '/manager/settings/templates', icon: ic(FolderOpen), keywords: 'mensagens modelos' },
        { label: tt('nav.contracts', 'Contratos'), href: '/manager/settings/contracts', icon: ic(FileText) },
        { label: tt('nav.documents', 'Documentos'), href: '/manager/documents', icon: ic(FolderOpen) },
        { label: tt('nav.integrations', 'Integrações'), href: '/manager/integrations', icon: ic(Plug) },
        { label: tt('nav.import', 'Importar dados'), href: '/manager/settings/import', icon: ic(Upload), keywords: 'importacao planilha csv migrar onboarding' },
        { label: tt('nav.developers', 'Desenvolvedores'), href: '/manager/developers', icon: ic(Code2), keywords: 'api webhooks chaves' },
        { label: tt('nav.newProperty', 'Nova propriedade'), href: '/setup/new-property', icon: ic(Plus) },
      ],
    },
  ]

  const staffGroups: NavGroup[] = [
    {
      id: 'staff-day',
      label: tt('nav.group.myDay', 'Seu dia'),
      items: [
        { label: tt('nav.home', 'Início'), href: '/staff', icon: ic(Home) },
        { label: tt('staffDash.myTasks', 'Minhas tarefas'), href: '/staff/tasks', icon: ic(CheckSquare) },
        { label: tt('staffDash.tickets', 'Chamados'), href: '/staff/tickets', icon: ic(Wrench) },
        { label: tt('nav.chat', 'Chat'), href: '/staff/chat', icon: ic(MessageCircle) },
        { label: tt('nav.timeClock', 'Ponto'), href: '/staff/time-clock', icon: ic(Clock), keywords: 'ponto marcacao' },
        { label: tt('nav.kds', 'Telas de cozinha'), href: '/staff/kds', icon: ic(ChefHat), keywords: 'kds cozinha bar pedidos' },
      ],
    },
  ]

  const flat = (groups: NavGroup[]) => groups.flatMap((g) => g.items)
  const ownerNav = flat(ownerGroups)
  const managerNav = flat(managerGroups)
  const staffNav = flat(staffGroups)

  const more = tt('nav.more', 'Mais')
  const docks: Record<NavRole, DockItem[]> = {
    manager: [
      { label: tt('nav.today', 'Hoje'), href: '/manager/today', icon: dk(Sun) },
      { label: tt('nav.reservations', 'Reservas'), href: '/manager/reservations', icon: dk(CalendarCheck) },
      { label: tt('nav.rooms', 'Quartos'), href: '/manager/rooms', icon: dk(BedDouble) },
      { label: tt('nav.housekeeping', 'Governança'), href: '/manager/housekeeping', icon: dk(Sparkle) },
      { label: more, href: null, icon: dk(MoreHorizontal) },
    ],
    owner: [
      { label: tt('nav.home', 'Início'), href: '/owner', icon: dk(Home) },
      { label: tt('nav.approvals', 'Aprovações'), href: '/owner/approvals', icon: dk(CheckSquare) },
      { label: tt('nav.financial', 'Financeiro'), href: '/owner/financial', icon: dk(DollarSign) },
      { label: tt('nav.digest', 'Resumos'), href: '/owner/digest', icon: dk(BarChart2) },
      { label: more, href: null, icon: dk(MoreHorizontal) },
    ],
    staff: [
      { label: tt('nav.home', 'Início'), href: '/staff', icon: dk(Home) },
      { label: tt('staffDash.myTasks', 'Tarefas'), href: '/staff/tasks', icon: dk(CheckSquare) },
      { label: tt('staffDash.tickets', 'Chamados'), href: '/staff/tickets', icon: dk(Wrench) },
      { label: tt('nav.chat', 'Chat'), href: '/staff/chat', icon: dk(MessageCircle) },
      { label: more, href: null, icon: dk(MoreHorizontal) },
    ],
  }

  /** Grupos do drawer. O proprietário também acessa a gestão do hotel. */
  const groupsFor = (role: string | null | undefined): NavGroup[] =>
    role === 'owner' ? [...ownerGroups, ...managerGroups] : role === 'manager' ? managerGroups : staffGroups

  const dockFor = (role: string | null | undefined): DockItem[] =>
    role === 'owner' ? docks.owner : role === 'manager' ? docks.manager : docks.staff

  return { ownerNav, managerNav, staffNav, ownerGroups, managerGroups, staffGroups, groupsFor, dockFor }
}

/** Item ativo: igualdade exata nas raízes; prefixo nas demais rotas. */
export function isNavActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false
  if (pathname === href) return true
  if (href === '/manager' || href === '/owner' || href === '/staff') return false
  return pathname.startsWith(`${href}/`)
}

/** Normaliza para busca sem acento ("pre check" casa "Pré-check-ins"). */
export function normalizeNav(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}
