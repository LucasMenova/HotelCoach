'use client'

/**
 * useNavItems — single source of truth dos itens de navegação por role.
 *
 * Extraído do Sidebar.tsx para quebrar import circular com CommandPalette
 * (Sidebar importava SidebarSearch, SidebarSearch importava useNavItems
 * de Sidebar — em build de prod isso causava tela branca).
 */

import {
  Plug,
  Home, ClipboardList, Wrench, Package, ShoppingCart, Users, Calendar, DollarSign,
  CheckSquare, Truck, BarChart2, FolderOpen, CalendarClock, Globe, Dumbbell, Shield,
  BedDouble, CalendarCheck, Tag, UserCircle, Clock, MessageCircle, ClipboardCheck,
  Receipt, History, ShieldCheck, Layers, Ticket, Building2, FileText, Box,
  WashingMachine, TrendingUp, Megaphone, Star, Target, Users as UsersIcon,
  UtensilsCrossed, PartyPopper, Flower2, Car, Plus,
} from 'lucide-react'
import { useTheme } from '@/contexts/ThemeContext'

export type NavItem = {
  label: string
  href: string
  icon: React.ReactNode
  badge?: number
}

export function useNavItems() {
  const { tt } = useTheme()
  const ownerNav: NavItem[] = [
    { label: tt('nav.home', 'Início'), href: '/owner', icon: <Home size={18} strokeWidth={1.5} /> },
    { label: tt('nav.chat', 'Chat'), href: '/owner/chat', icon: <MessageCircle size={18} strokeWidth={1.5} /> },
    { label: tt('nav.approvals', 'Aprovações'), href: '/owner/approvals', icon: <CheckSquare size={18} strokeWidth={1.5} /> },
    { label: tt('nav.financial', 'Financeiro'), href: '/owner/financial', icon: <DollarSign size={18} strokeWidth={1.5} /> },
    { label: tt('nav.digest', 'Resumos'), href: '/owner/digest', icon: <BarChart2 size={18} strokeWidth={1.5} /> },
    { label: tt('nav.schedule', 'Agenda'), href: '/owner/schedule', icon: <Calendar size={18} strokeWidth={1.5} /> },
    { label: tt('nav.audit', 'Auditoria'), href: '/admin/audit', icon: <Shield size={18} strokeWidth={1.5} /> },
  ]
  const managerNav: NavItem[] = [
    { label: tt('nav.dashboard', 'Painel'), href: '/manager', icon: <Home size={18} strokeWidth={1.5} /> },
    { label: tt('nav.network', 'Rede de hotéis'), href: '/manager/network', icon: <Building2 size={18} strokeWidth={1.5} /> },
    { label: tt('nav.chat', 'Chat'), href: '/manager/chat', icon: <MessageCircle size={18} strokeWidth={1.5} /> },
    { label: tt('nav.today', 'Hoje'), href: '/manager/today', icon: <Clock size={18} strokeWidth={1.5} /> },
    { label: tt('nav.reservations', 'Reservas'), href: '/manager/reservations', icon: <CalendarCheck size={18} strokeWidth={1.5} /> },
    { label: tt('nav.waitlist', 'Lista de espera'), href: '/manager/waitlist', icon: <Clock size={18} strokeWidth={1.5} /> },
    { label: tt('nav.roomingList', 'Rooming list'), href: '/manager/rooming-list', icon: <BedDouble size={18} strokeWidth={1.5} /> },
    { label: tt('nav.preCheckins', 'Pré-check-ins'), href: '/manager/pre-checkins', icon: <CheckSquare size={18} strokeWidth={1.5} /> },
    { label: tt('nav.yearlyMap', 'Mapa anual'), href: '/manager/yearly-map', icon: <Calendar size={18} strokeWidth={1.5} /> },
    { label: tt('nav.groups', 'Grupos'), href: '/manager/groups', icon: <UsersIcon size={18} strokeWidth={1.5} /> },
    { label: tt('nav.corporate', 'Corporate'), href: '/manager/corporate', icon: <Building2 size={18} strokeWidth={1.5} /> },
    { label: tt('nav.templatesLabel', 'Templates'), href: '/manager/settings/templates', icon: <FolderOpen size={18} strokeWidth={1.5} /> },
    { label: tt('nav.contracts', 'Contratos'), href: '/manager/settings/contracts', icon: <FileText size={18} strokeWidth={1.5} /> },
    { label: tt('nav.cancellationPolicies', 'Políticas cancelamento'), href: '/manager/settings/cancellation-policies', icon: <ShieldCheck size={18} strokeWidth={1.5} /> },
    { label: tt('nav.packages', 'Pacotes'), href: '/manager/settings/packages', icon: <Layers size={18} strokeWidth={1.5} /> },
    { label: tt('nav.promoCodes', 'Códigos promo'), href: '/manager/settings/promo-codes', icon: <Ticket size={18} strokeWidth={1.5} /> },
    { label: tt('nav.rooms', 'Quartos'), href: '/manager/rooms', icon: <BedDouble size={18} strokeWidth={1.5} /> },
    { label: tt('nav.rates', 'Tarifas'), href: '/manager/rates', icon: <Tag size={18} strokeWidth={1.5} /> },
    { label: tt('nav.yield', 'Tarifas dinâmicas'), href: '/manager/yield', icon: <TrendingUp size={18} strokeWidth={1.5} /> },
    { label: tt('nav.channels', 'Canais'), href: '/manager/channels', icon: <Globe size={18} strokeWidth={1.5} /> },
    { label: tt('nav.guests', 'Hóspedes'), href: '/manager/guests', icon: <UserCircle size={18} strokeWidth={1.5} /> },
    { label: tt('nav.checklists', 'Checklists'), href: '/manager/checklists', icon: <ClipboardList size={18} strokeWidth={1.5} /> },
    { label: tt('nav.tasks', 'Tarefas'), href: '/manager/tasks', icon: <CheckSquare size={18} strokeWidth={1.5} /> },
    { label: tt('nav.timeline', 'Cronograma'), href: '/manager/timeline', icon: <CalendarClock size={18} strokeWidth={1.5} /> },
    { label: tt('nav.maintenance', 'Manutenção'), href: '/manager/maintenance', icon: <Wrench size={18} strokeWidth={1.5} /> },
    { label: tt('nav.inventory', 'Estoque'), href: '/manager/inventory', icon: <Package size={18} strokeWidth={1.5} /> },
    { label: tt('nav.shopping', 'Compras'), href: '/manager/shopping', icon: <ShoppingCart size={18} strokeWidth={1.5} /> },
    { label: tt('nav.deliveries', 'Encomendas'), href: '/manager/deliveries', icon: <Package size={18} strokeWidth={1.5} /> },
    { label: tt('nav.suppliers', 'Fornecedores'), href: '/manager/suppliers', icon: <Truck size={18} strokeWidth={1.5} /> },
    { label: tt('nav.staff', 'Equipe'), href: '/manager/staff', icon: <Users size={18} strokeWidth={1.5} /> },
    { label: tt('nav.housekeeping', 'Governança'), href: '/manager/housekeeping', icon: <CheckSquare size={18} strokeWidth={1.5} /> },
    { label: tt('nav.fb', 'Restaurante & Bar'), href: '/manager/fb', icon: <UtensilsCrossed size={18} strokeWidth={1.5} /> },
    { label: tt('nav.events', 'Eventos & MICE'), href: '/manager/events', icon: <PartyPopper size={18} strokeWidth={1.5} /> },
    { label: tt('nav.spa', 'Spa'), href: '/manager/spa', icon: <Flower2 size={18} strokeWidth={1.5} /> },
    { label: tt('nav.mobius', 'Mobius Drive'), href: '/manager/mobius', icon: <Car size={18} strokeWidth={1.5} /> },
    { label: tt('nav.laundry', 'Lavanderia'), href: '/manager/laundry', icon: <WashingMachine size={18} strokeWidth={1.5} /> },
    { label: tt('nav.lostFound', 'Lost & Found'), href: '/manager/lost-found', icon: <Box size={18} strokeWidth={1.5} /> },
    { label: tt('nav.nightAudit', 'Night Audit'), href: '/manager/night-audit', icon: <ClipboardCheck size={18} strokeWidth={1.5} /> },
    { label: tt('nav.cashClose', 'Fechamento de caixa'), href: '/manager/cash-close', icon: <DollarSign size={18} strokeWidth={1.5} /> },
    { label: tt('nav.billing', 'Cobrança'), href: '/manager/billing', icon: <Receipt size={18} strokeWidth={1.5} /> },
    { label: tt('nav.financial', 'Financeiro'), href: '/manager/financial', icon: <DollarSign size={18} strokeWidth={1.5} /> },
    { label: tt('nav.reports', 'Relatórios'), href: '/manager/reports', icon: <BarChart2 size={18} strokeWidth={1.5} /> },
    { label: tt('nav.analytics', 'Analíticos'), href: '/manager/reports/analytics', icon: <BarChart2 size={18} strokeWidth={1.5} /> },
    { label: tt('nav.forecast', 'Forecast & Budget'), href: '/manager/forecast', icon: <Target size={18} strokeWidth={1.5} /> },
    { label: tt('nav.audit', 'Auditoria'), href: '/manager/audit', icon: <History size={18} strokeWidth={1.5} /> },
    { label: tt('nav.reviews', 'Reviews / NPS'), href: '/manager/reviews', icon: <Star size={18} strokeWidth={1.5} /> },
    { label: tt('nav.campaigns', 'Campanhas'), href: '/manager/campaigns', icon: <Megaphone size={18} strokeWidth={1.5} /> },
    { label: tt('nav.preferences', 'Políticas do hotel'), href: '/manager/preferences', icon: <ShieldCheck size={18} strokeWidth={1.5} /> },
    { label: tt('nav.documents', 'Documentos'), href: '/manager/documents', icon: <FolderOpen size={18} strokeWidth={1.5} /> },
    { label: tt('nav.integrations', 'Integrações'), href: '/manager/integrations', icon: <Plug size={18} strokeWidth={1.5} /> },
    { label: tt('nav.newProperty', '+ Nova propriedade'), href: '/setup/new-property', icon: <Plus size={18} strokeWidth={1.5} /> },
  ]
  const staffNav: NavItem[] = [
    { label: tt('nav.home', 'Início'), href: '/staff', icon: <Home size={18} strokeWidth={1.5} /> },
    { label: tt('nav.chat', 'Chat'), href: '/staff/chat', icon: <MessageCircle size={18} strokeWidth={1.5} /> },
    { label: tt('staffDash.myTasks', 'Minhas tarefas'), href: '/staff/tasks', icon: <CheckSquare size={18} strokeWidth={1.5} /> },
    { label: tt('staffDash.tickets', 'Chamados'), href: '/staff/tickets', icon: <Wrench size={18} strokeWidth={1.5} /> },
  ]
  return { ownerNav, managerNav, staffNav }
}
