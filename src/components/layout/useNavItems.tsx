'use client'

/**
 * useNavItems — single source of truth dos itens de navegação por role.
 *
 * Extraído do Sidebar.tsx para quebrar import circular com CommandPalette
 * (Sidebar importava SidebarSearch, SidebarSearch importava useNavItems
 * de Sidebar — em build de prod isso causava tela branca).
 */

import {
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
  const { t } = useTheme()
  const ownerNav: NavItem[] = [
    { label: t('nav.home'), href: '/owner', icon: <Home size={18} strokeWidth={1.5} /> },
    { label: t('nav.chat'), href: '/owner/chat', icon: <MessageCircle size={18} strokeWidth={1.5} /> },
    { label: t('nav.approvals'), href: '/owner/approvals', icon: <CheckSquare size={18} strokeWidth={1.5} /> },
    { label: t('nav.financial'), href: '/owner/financial', icon: <DollarSign size={18} strokeWidth={1.5} /> },
    { label: t('nav.digest'), href: '/owner/digest', icon: <BarChart2 size={18} strokeWidth={1.5} /> },
    { label: t('nav.schedule'), href: '/owner/schedule', icon: <Calendar size={18} strokeWidth={1.5} /> },
    { label: t('nav.audit'), href: '/admin/audit', icon: <Shield size={18} strokeWidth={1.5} /> },
  ]
  const managerNav: NavItem[] = [
    { label: t('nav.dashboard'), href: '/manager', icon: <Home size={18} strokeWidth={1.5} /> },
    { label: 'Rede de hotéis', href: '/manager/network', icon: <Building2 size={18} strokeWidth={1.5} /> },
    { label: t('nav.chat'), href: '/manager/chat', icon: <MessageCircle size={18} strokeWidth={1.5} /> },
    { label: t('nav.today'), href: '/manager/today', icon: <Clock size={18} strokeWidth={1.5} /> },
    { label: t('nav.reservations'), href: '/manager/reservations', icon: <CalendarCheck size={18} strokeWidth={1.5} /> },
    { label: 'Lista de espera', href: '/manager/waitlist', icon: <Clock size={18} strokeWidth={1.5} /> },
    { label: 'Rooming list', href: '/manager/rooming-list', icon: <BedDouble size={18} strokeWidth={1.5} /> },
    { label: 'Pré-check-ins', href: '/manager/pre-checkins', icon: <CheckSquare size={18} strokeWidth={1.5} /> },
    { label: 'Mapa anual', href: '/manager/yearly-map', icon: <Calendar size={18} strokeWidth={1.5} /> },
    { label: 'Grupos', href: '/manager/groups', icon: <UsersIcon size={18} strokeWidth={1.5} /> },
    { label: 'Corporate', href: '/manager/corporate', icon: <Building2 size={18} strokeWidth={1.5} /> },
    { label: 'Templates', href: '/manager/settings/templates', icon: <FolderOpen size={18} strokeWidth={1.5} /> },
    { label: 'Contratos', href: '/manager/settings/contracts', icon: <FileText size={18} strokeWidth={1.5} /> },
    { label: 'Políticas cancelamento', href: '/manager/settings/cancellation-policies', icon: <ShieldCheck size={18} strokeWidth={1.5} /> },
    { label: 'Pacotes', href: '/manager/settings/packages', icon: <Layers size={18} strokeWidth={1.5} /> },
    { label: 'Códigos promo', href: '/manager/settings/promo-codes', icon: <Ticket size={18} strokeWidth={1.5} /> },
    { label: t('nav.rooms'), href: '/manager/rooms', icon: <BedDouble size={18} strokeWidth={1.5} /> },
    { label: t('nav.rates'), href: '/manager/rates', icon: <Tag size={18} strokeWidth={1.5} /> },
    { label: 'Tarifas dinâmicas', href: '/manager/yield', icon: <TrendingUp size={18} strokeWidth={1.5} /> },
    { label: t('nav.channels'), href: '/manager/channels', icon: <Globe size={18} strokeWidth={1.5} /> },
    { label: t('nav.guests'), href: '/manager/guests', icon: <UserCircle size={18} strokeWidth={1.5} /> },
    { label: t('nav.checklists'), href: '/manager/checklists', icon: <ClipboardList size={18} strokeWidth={1.5} /> },
    { label: t('nav.tasks'), href: '/manager/tasks', icon: <CheckSquare size={18} strokeWidth={1.5} /> },
    { label: t('nav.timeline'), href: '/manager/timeline', icon: <CalendarClock size={18} strokeWidth={1.5} /> },
    { label: t('nav.maintenance'), href: '/manager/maintenance', icon: <Wrench size={18} strokeWidth={1.5} /> },
    { label: t('nav.inventory'), href: '/manager/inventory', icon: <Package size={18} strokeWidth={1.5} /> },
    { label: t('nav.shopping'), href: '/manager/shopping', icon: <ShoppingCart size={18} strokeWidth={1.5} /> },
    { label: t('nav.deliveries'), href: '/manager/deliveries', icon: <Package size={18} strokeWidth={1.5} /> },
    { label: t('nav.suppliers'), href: '/manager/suppliers', icon: <Truck size={18} strokeWidth={1.5} /> },
    { label: t('nav.staff'), href: '/manager/staff', icon: <Users size={18} strokeWidth={1.5} /> },
    { label: t('nav.housekeeping'), href: '/manager/housekeeping', icon: <CheckSquare size={18} strokeWidth={1.5} /> },
    { label: 'Restaurante & Bar', href: '/manager/fb', icon: <UtensilsCrossed size={18} strokeWidth={1.5} /> },
    { label: 'Eventos & MICE', href: '/manager/events', icon: <PartyPopper size={18} strokeWidth={1.5} /> },
    { label: 'Spa', href: '/manager/spa', icon: <Flower2 size={18} strokeWidth={1.5} /> },
    { label: 'Möbius · mobilidade', href: '/manager/mobius', icon: <Car size={18} strokeWidth={1.5} /> },
    { label: 'Lavanderia', href: '/manager/laundry', icon: <WashingMachine size={18} strokeWidth={1.5} /> },
    { label: 'Lost & Found', href: '/manager/lost-found', icon: <Box size={18} strokeWidth={1.5} /> },
    { label: 'Night Audit', href: '/manager/night-audit', icon: <ClipboardCheck size={18} strokeWidth={1.5} /> },
    { label: t('nav.cashClose'), href: '/manager/cash-close', icon: <DollarSign size={18} strokeWidth={1.5} /> },
    { label: 'Cobrança', href: '/manager/billing', icon: <Receipt size={18} strokeWidth={1.5} /> },
    { label: t('nav.financial'), href: '/manager/financial', icon: <DollarSign size={18} strokeWidth={1.5} /> },
    { label: t('nav.schedule'), href: '/manager/schedule', icon: <Calendar size={18} strokeWidth={1.5} /> },
    { label: t('nav.reports'), href: '/manager/reports', icon: <BarChart2 size={18} strokeWidth={1.5} /> },
    { label: 'Analíticos', href: '/manager/reports/analytics', icon: <BarChart2 size={18} strokeWidth={1.5} /> },
    { label: 'Forecast & Budget', href: '/manager/forecast', icon: <Target size={18} strokeWidth={1.5} /> },
    { label: 'Auditoria', href: '/manager/audit', icon: <History size={18} strokeWidth={1.5} /> },
    { label: 'Reviews / NPS', href: '/manager/reviews', icon: <Star size={18} strokeWidth={1.5} /> },
    { label: 'Campanhas', href: '/manager/campaigns', icon: <Megaphone size={18} strokeWidth={1.5} /> },
    { label: 'Políticas do hotel', href: '/manager/preferences', icon: <ShieldCheck size={18} strokeWidth={1.5} /> },
    { label: t('nav.documents'), href: '/manager/documents', icon: <FolderOpen size={18} strokeWidth={1.5} /> },
    { label: '+ Nova propriedade', href: '/setup/new-property', icon: <Plus size={18} strokeWidth={1.5} /> },
  ]
  const staffNav: NavItem[] = [
    { label: t('nav.home'), href: '/staff', icon: <Home size={18} strokeWidth={1.5} /> },
    { label: t('nav.chat'), href: '/staff/chat', icon: <MessageCircle size={18} strokeWidth={1.5} /> },
    { label: t('staffDash.myTasks'), href: '/staff/tasks', icon: <CheckSquare size={18} strokeWidth={1.5} /> },
    { label: t('staffDash.tickets'), href: '/staff/tickets', icon: <Wrench size={18} strokeWidth={1.5} /> },
  ]
  return { ownerNav, managerNav, staffNav }
}
