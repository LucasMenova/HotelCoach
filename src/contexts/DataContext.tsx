'use client'

import { createContext, useContext, useState, useEffect, useCallback, ReactNode, useMemo } from 'react'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import {
  expenseMapper, supplierMapper, approvalMapper, capexMapper, semaphoreMapper,
  ticketMapper, inventoryMapper, deliveryMapper, eventMapper, preventiveMapper,
  shoppingItemMapper, guestMapper, staffMapper,
  checklistTemplateMapper, checklistItemMapper,
  checklistExecutionMapper, checklistItemExecutionMapper,
  monthlyBudgetMapper, budgetCategoryMapper, monthlyTrendMapper,
  preferencesMapper, documentMapper, protocolMapper, menuMapper,
  occupancyMapper, annualBudgetMapper,
  wellnessSessionMapper, gymEquipmentMapper,
  wellnessAutomationMapper, wellnessAutomationLogMapper,
  notificationMapper, staffPerformanceMapper, monthlyDigestMapper,
  tradingCardMapper,
  staffShiftMapper, timeClockMapper, certificationMapper, emergencyContactMapper,
} from '@/lib/db-mappers'
import { emitClientEvent } from '@/lib/client-events'
import {
  checklistExecutions, checklistTemplates, maintenanceTickets, inventoryItems,
  suppliers, weeklyMenu, deliveries, expenses,
  scheduleEvents, staffMembers, residentPreferences, semaphoreAreas,
  purchaseApprovals, preventiveMaintenance, shoppingList,
  monthlyBudget, monthlyTrend, users,
} from '@/lib/mock-data'
import {
  buziosStaff, buziosChecklists, buziosTickets, buziosInventory,
  buziosSuppliers, buziosEvents, buziosExpenses, buziosDeliveries,
  buziosGuests, buziosSemaphore, buziosMenus, buziosPreventive,
  buziosShoppingItems, buziosApprovals,
  fazendaStaff, fazendaChecklists, fazendaTickets, fazendaInventory,
  fazendaSuppliers, fazendaEvents, fazendaExpenses, fazendaDeliveries,
  fazendaGuests, fazendaSemaphore, fazendaMenus, fazendaPreventive,
  fazendaShoppingItems, fazendaApprovals,
} from '@/lib/property-data'
import { capexProjects } from '@/lib/mock-capex'
import { occupancyLogs } from '@/lib/mock-occupancy'
import { annualBudgets } from '@/lib/mock-annual-budget'
import { wellnessSessions, gymEquipment, wellnessAutomations, wellnessAutomationLogs } from '@/lib/mock-wellness'
import { tradingCards as mockTradingCards } from '@/lib/card-data'
// staffPerformance seed — same pattern as other entities. Loaded as
// initial state so the /manager/staff performance tab has content to
// show before the DB (which starts empty) has any real rows. DB takes
// over once it has data.
import { staffPerformance as mockStaffPerformance } from '@/lib/mock-data'
import type {
  ChecklistExecution, ChecklistTemplate, MaintenanceTicket, InventoryItem,
  Supplier, DailyMenu, Delivery, Expense, ScheduleEvent,
  StaffMember, ResidentPreferences, SemaphoreArea,
  PurchaseApproval, CapexProject, OccupancyLog, AnnualBudget,
  MonthlyBudget, MonthlyDigest, WellnessSession, GymEquipment, WellnessAutomation, WellnessAutomationLog,
  PreventiveMaintenance, ShoppingItem,
  HouseholdDocument, Protocol, StaffPerformance,
  Notification as AppNotification,
  TradingCard,
  StaffShift, TimeClockEntry, StaffCertification, EmergencyContact,
} from '@/lib/types'

interface Guest {
  id: string; name: string; type: string; arrival: string; departure: string;
  restrictions: string[]; notes: string; photoUrl?: string;
}

// Data bucket per property
interface PropertyBucket {
  checklists: ChecklistExecution[]
  checklistTemplateList: ChecklistTemplate[]
  tickets: MaintenanceTicket[]
  inventory: InventoryItem[]
  supplierList: Supplier[]
  menus: DailyMenu[]
  deliveryList: Delivery[]
  expenseList: Expense[]
  events: ScheduleEvent[]
  staff: StaffMember[]
  manager: StaffMember | null
  preferences: ResidentPreferences[]
  guests: Guest[]
  semaphore: SemaphoreArea[]
  approvals: PurchaseApproval[]
  capexProjects: CapexProject[]
  occupancy: OccupancyLog[]
  annualBudget: AnnualBudget | null
  monthlyBudgetData: MonthlyBudget | null
  monthlyTrendData: { month: string; value: number }[]
  digests: MonthlyDigest[]
  documents: HouseholdDocument[]
  protocols: Protocol[]
  wellnessSessions: WellnessSession[]
  gymEquipment: GymEquipment[]
  wellnessAutomations: WellnessAutomation[]
  automationLogs: WellnessAutomationLog[]
  preventiveMaintenance: PreventiveMaintenance[]
  shoppingItems: ShoppingItem[]
  notifications: AppNotification[]
  staffPerformance: StaffPerformance[]
  tradingCards: TradingCard[]
  // HR — D2 Phase 1
  shifts: StaffShift[]
  timeClock: TimeClockEntry[]
  certifications: StaffCertification[]
  emergencyContacts: EmergencyContact[]
}

const alphavilleGuests: Guest[] = [
  { id: 'g1', name: 'Dr. Renato Silva', type: 'Visitante', arrival: 'Amanhã, 14h', departure: 'Mesmo dia', restrictions: [], notes: 'Médico particular — consulta mensal', photoUrl: 'https://images.unsplash.com/photo-1559839734-2b71ea197ec2?w=100' },
  { id: 'g2', name: 'Família Almeida (4 pessoas)', type: 'Família', arrival: 'Sexta, 19h', departure: 'Domingo, 15h', restrictions: ['Sem glúten (Sr. Almeida)', 'Alergia a frutos do mar (criança)'], notes: 'Jantar privativo na sexta.' },
]

function buildInitialData(): Record<string, PropertyBucket> {
  return {
    'sp-alphaville': {
      checklists: [...checklistExecutions],
      checklistTemplateList: [...checklistTemplates],
      tickets: [...maintenanceTickets],
      inventory: [...inventoryItems],
      supplierList: [...suppliers],
      menus: [...weeklyMenu],
      deliveryList: [...deliveries],
      expenseList: [...expenses],
      events: [...scheduleEvents],
      staff: [...staffMembers],
      manager: { ...users[2], onDuty: true, tasksToday: 0, tasksCompleted: 0 }, // Fernanda (mock seed)
      preferences: [...residentPreferences],
      guests: [...alphavilleGuests],
      semaphore: [...semaphoreAreas],
      approvals: [...purchaseApprovals],
      capexProjects: capexProjects.filter(p => p.propertyId === 'alphaville'),
      occupancy: occupancyLogs.filter(o => o.propertyId === 'alphaville'),
      annualBudget: annualBudgets.find(a => a.propertyId === 'alphaville') || null,
      monthlyBudgetData: monthlyBudget,
      monthlyTrendData: [...monthlyTrend],
      digests: [],
      wellnessSessions: wellnessSessions.filter(s => s.propertyId === 'alphaville'),
      gymEquipment: gymEquipment.filter(e => e.propertyId === 'alphaville'),
      wellnessAutomations: [...wellnessAutomations],
      automationLogs: [...wellnessAutomationLogs],
      preventiveMaintenance: [...preventiveMaintenance],
      shoppingItems: [...shoppingList.items],
      documents: [],
      protocols: [],
      notifications: [],
      staffPerformance: [...mockStaffPerformance],
      tradingCards: [...mockTradingCards],
      shifts: [], timeClock: [], certifications: [], emergencyContacts: [],
    },
    'rj-buzios': {
      checklists: [...buziosChecklists],
      checklistTemplateList: [...checklistTemplates],
      tickets: [...buziosTickets],
      inventory: [...buziosInventory],
      supplierList: [...buziosSuppliers],
      menus: [...buziosMenus],
      deliveryList: [...buziosDeliveries],
      expenseList: [...buziosExpenses],
      events: [...buziosEvents],
      staff: [...buziosStaff],
      manager: null,
      preferences: [...residentPreferences], // same owners
      guests: [...buziosGuests],
      semaphore: [...buziosSemaphore],
      approvals: [...buziosApprovals],
      capexProjects: capexProjects.filter(p => p.propertyId === 'buzios'),
      occupancy: occupancyLogs.filter(o => o.propertyId === 'buzios'),
      annualBudget: null,
      monthlyBudgetData: null,
      monthlyTrendData: [],
      digests: [],
      wellnessSessions: [],
      gymEquipment: [],
      wellnessAutomations: [],
      automationLogs: [],
      preventiveMaintenance: [...buziosPreventive],
      shoppingItems: [...buziosShoppingItems],
      documents: [],
      protocols: [],
      notifications: [],
      staffPerformance: [],
      tradingCards: [],
      shifts: [], timeClock: [], certifications: [], emergencyContacts: [],
    },
    'sp-fazenda': {
      checklists: [...fazendaChecklists],
      checklistTemplateList: [...checklistTemplates],
      tickets: [...fazendaTickets],
      inventory: [...fazendaInventory],
      supplierList: [...fazendaSuppliers],
      menus: [...fazendaMenus],
      deliveryList: [...fazendaDeliveries],
      expenseList: [...fazendaExpenses],
      events: [...fazendaEvents],
      staff: [...fazendaStaff],
      manager: null,
      preferences: [...residentPreferences],
      guests: [...fazendaGuests],
      semaphore: [...fazendaSemaphore],
      approvals: [...fazendaApprovals],
      capexProjects: [],
      occupancy: [],
      annualBudget: null,
      monthlyBudgetData: null,
      monthlyTrendData: [],
      digests: [],
      wellnessSessions: [],
      gymEquipment: [],
      wellnessAutomations: [],
      automationLogs: [],
      preventiveMaintenance: [...fazendaPreventive],
      shoppingItems: [...fazendaShoppingItems],
      documents: [],
      protocols: [],
      notifications: [],
      staffPerformance: [],
      tradingCards: [],
      shifts: [], timeClock: [], certifications: [], emergencyContacts: [],
    },
  }
}

interface DataContextType {
  checklists: ChecklistExecution[]
  addChecklist: (c: ChecklistExecution) => void
  updateChecklistExecution: (id: string, u: Partial<ChecklistExecution>) => void
  setChecklistItemDone: (executionId: string, itemId: string, completed: boolean, photoUrl?: string, notes?: string) => void
  checklistTemplateList: ChecklistTemplate[]
  addChecklistTemplate: (t: ChecklistTemplate) => void
  tickets: MaintenanceTicket[]; addTicket: (t: MaintenanceTicket) => void
  inventory: InventoryItem[]; addInventoryItem: (i: InventoryItem) => void; updateInventoryItem: (id: string, u: Partial<InventoryItem>) => void
  supplierList: Supplier[]; addSupplier: (s: Supplier) => void
  menus: DailyMenu[]; addMenu: (m: DailyMenu) => void; updateMenu: (id: string, u: Partial<DailyMenu>) => void; removeMenu: (id: string) => void
  deliveryList: Delivery[]; addDelivery: (d: Delivery) => void; updateDelivery: (id: string, u: Partial<Delivery>) => void
  expenseList: Expense[]; addExpense: (e: Expense) => void
  events: ScheduleEvent[]; addEvent: (e: ScheduleEvent) => void
  staff: StaffMember[]; addStaffMember: (s: StaffMember) => void; removeStaffMember: (id: string) => void; updateStaffMember: (id: string, u: Partial<StaffMember>) => void
  /** First active manager (governanta) for the property, or null. Not in `staff` because manager is not operational team. */
  manager: StaffMember | null
  preferences: ResidentPreferences[]; addPreferences: (p: ResidentPreferences) => void; updatePreferences: (id: string, u: Partial<ResidentPreferences>) => void
  guests: Guest[]; addGuest: (g: Guest) => void
  semaphore: SemaphoreArea[]
  updateSemaphoreArea: (id: string, u: Partial<SemaphoreArea>) => void
  approvals: PurchaseApproval[]; updateApproval: (id: string, u: Partial<PurchaseApproval>) => void; addApproval: (a: PurchaseApproval) => void
  capexProjects: CapexProject[]; addCapexProject: (c: CapexProject) => void; updateCapexProject: (id: string, u: Partial<CapexProject>) => void
  occupancy: OccupancyLog[]
  upsertOccupancy: (o: OccupancyLog) => void
  annualBudget: AnnualBudget | null; updateAnnualBudget: (u: Partial<AnnualBudget>) => void
  saveAnnualBudget: (a: AnnualBudget) => void
  documents: HouseholdDocument[]; addDocument: (d: HouseholdDocument) => void; updateDocument: (id: string, u: Partial<HouseholdDocument>) => void; removeDocument: (id: string) => void
  protocols: Protocol[]; addProtocol: (p: Protocol) => void; updateProtocol: (id: string, u: Partial<Protocol>) => void; removeProtocol: (id: string) => void
  monthlyBudgetData: MonthlyBudget | null
  monthlyTrendData: { month: string; value: number }[]
  digests: MonthlyDigest[]; addDigest: (d: MonthlyDigest) => void
  wellnessSessions: WellnessSession[]
  addWellnessSession: (s: WellnessSession) => void
  gymEquipment: GymEquipment[]
  addGymEquipment: (e: GymEquipment) => void
  updateGymEquipment: (id: string, u: Partial<GymEquipment>) => void
  removeGymEquipment: (id: string) => void
  wellnessAutomations: WellnessAutomation[]
  upsertWellnessAutomation: (a: WellnessAutomation) => void
  automationLogs: WellnessAutomationLog[]
  logAutomation: (log: WellnessAutomationLog) => void
  toggleAutomation: (id: string) => void
  notifications: AppNotification[]
  addNotification: (n: AppNotification) => void
  markNotificationRead: (id: string) => void
  markAllNotificationsRead: () => void
  removeNotification: (id: string) => void
  staffPerformance: StaffPerformance[]
  upsertStaffPerformance: (p: StaffPerformance) => void
  preventiveMaintenance: PreventiveMaintenance[]
  shoppingItems: ShoppingItem[]; addShoppingItem: (i: ShoppingItem) => void; updateShoppingItem: (id: string, u: Partial<ShoppingItem>) => void
  tradingCards: TradingCard[]
  addTradingCard: (c: TradingCard) => void
  updateTradingCard: (id: string, u: Partial<TradingCard>) => void
  removeTradingCard: (id: string) => void
  // HR — D2 Phase 1
  shifts: StaffShift[]
  addShift: (s: StaffShift) => void
  updateShift: (id: string, u: Partial<StaffShift>) => void
  removeShift: (id: string) => void
  timeClock: TimeClockEntry[]
  addClockEntry: (e: TimeClockEntry) => void
  certifications: StaffCertification[]
  addCertification: (c: StaffCertification) => void
  updateCertification: (id: string, u: Partial<StaffCertification>) => void
  removeCertification: (id: string) => void
  emergencyContacts: EmergencyContact[]
  addEmergencyContact: (c: EmergencyContact) => void
  updateEmergencyContact: (id: string, u: Partial<EmergencyContact>) => void
  removeEmergencyContact: (id: string) => void
}

const DataContext = createContext<DataContextType>({} as DataContextType)

export function DataProvider({ children }: { children: ReactNode }) {
  const { currentProperty } = useProperty()
  const [allData, setAllData] = useState<Record<string, PropertyBucket>>(buildInitialData)
  const [dbLoaded, setDbLoaded] = useState(false)

  const pid = currentProperty.id

  // Helper to update current property's bucket
  const update = useCallback((field: keyof PropertyBucket, fn: (prev: any) => any) => {
    setAllData(prev => ({
      ...prev,
      [pid]: { ...prev[pid], [field]: fn(prev[pid]?.[field] || []) },
    }))
  }, [pid])

  // ─── Fetch from Supabase on property change ───
  useEffect(() => {
    let cancelled = false
    async function loadFromDb() {
      try {
        const [
          expRes, supRes, appRes, capRes, semRes, tickRes, invRes, delRes, evtRes,
          prevRes, shopRes, guestRes, budgetRes, trendRes, tplRes, execRes, profRes, stfRes,
          // dormant tables (phase B.2)
          prefRes, docRes, protRes, menuRes, occRes, annualRes,
          // new tables (phase C.3)
          wsRes, geRes, waRes, walRes, notifRes, spRes, mdRes,
          // Trading cards (D1 — migration 026)
          tcRes,
          // HR — D2 Phase 1 (migration 027)
          shiftsRes, clockRes, certsRes, contactsRes,
        ] = await Promise.all([
          supabase.from('expenses').select('*').eq('property_id', pid).order('date', { ascending: false }),
          supabase.from('suppliers').select('*').eq('property_id', pid),
          supabase.from('purchase_approvals').select('*').eq('property_id', pid).order('requested_at', { ascending: false }),
          supabase.from('capex_projects').select('*').eq('property_id', pid),
          supabase.from('semaphore_areas').select('*').eq('property_id', pid),
          supabase.from('maintenance_tickets').select('*').eq('property_id', pid).order('created_at', { ascending: false }),
          supabase.from('inventory_items').select('*').eq('property_id', pid),
          supabase.from('deliveries').select('*').eq('property_id', pid).order('ordered_at', { ascending: false }),
          supabase.from('schedule_events').select('*').eq('property_id', pid).order('start_time', { ascending: true }),
          supabase.from('preventive_maintenance').select('*').eq('property_id', pid).order('next_due', { ascending: true }),
          supabase.from('shopping_items').select('*').eq('property_id', pid),
          supabase.from('guests').select('*').eq('property_id', pid),
          supabase.from('monthly_budgets').select('*').eq('property_id', pid).limit(1).maybeSingle(),
          supabase.from('monthly_trend').select('*').eq('property_id', pid).order('month'),
          supabase.from('checklist_templates').select('*, checklist_items(*)').eq('property_id', pid),
          supabase.from('checklist_executions').select('*, checklist_item_executions(*)').eq('property_id', pid),
          supabase.from('profiles').select('*').eq('property_id', pid).eq('active', true),
          supabase.from('staff_members').select('*').eq('property_id', pid),
          // Dormant — wired in Phase B.2
          supabase.from('resident_preferences').select('*').eq('property_id', pid),
          supabase.from('documents').select('*').eq('property_id', pid).order('uploaded_at', { ascending: false }),
          supabase.from('protocols').select('*').eq('property_id', pid).order('last_updated', { ascending: false }),
          supabase.from('daily_menus').select('*').eq('property_id', pid).order('date', { ascending: false }).limit(60),
          supabase.from('occupancy_log').select('*').eq('property_id', pid).order('date', { ascending: false }).limit(180),
          supabase.from('annual_budgets').select('*').eq('property_id', pid).order('year', { ascending: false }).limit(1).maybeSingle(),
          // New in Phase C.3 (migrations 008 + 009)
          supabase.from('wellness_sessions').select('*').eq('property_id', pid).order('start_time', { ascending: false }).limit(100),
          supabase.from('gym_equipment').select('*').eq('property_id', pid),
          supabase.from('wellness_automations').select('*').eq('property_id', pid),
          supabase.from('wellness_automation_logs').select('*').eq('property_id', pid).order('triggered_at', { ascending: false }).limit(50),
          supabase.from('notifications').select('*').eq('property_id', pid).order('created_at', { ascending: false }).limit(100),
          supabase.from('staff_performance').select('*').eq('property_id', pid),
          supabase.from('monthly_digests').select('*').eq('property_id', pid).order('month', { ascending: false }).limit(12),
          // Trading cards — property-scoped collection (D1). Most recent
          // additions first so the owner sees what they just scanned.
          supabase.from('trading_cards').select('*').eq('property_id', pid).order('date_added', { ascending: false }),
          // HR (D2 Phase 1) — shifts today + 30d ahead; time clock last
          // 60d; certs + contacts for any staff in this property.
          supabase.from('staff_shifts').select('*').eq('property_id', pid)
            .gte('starts_at', new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString())
            .order('starts_at', { ascending: true }).limit(500),
          supabase.from('time_clock_entries').select('*').eq('property_id', pid)
            .gte('at', new Date(Date.now() - 60 * 24 * 3600 * 1000).toISOString())
            .order('at', { ascending: false }).limit(500),
          // Certs + emergency contacts via staff of this property.
          // RLS + property filter via a subquery would be cleaner; for
          // now we fetch all for the property's profiles.
          supabase.from('staff_certifications').select('*, profiles!inner(property_id)')
            .eq('profiles.property_id', pid),
          supabase.from('emergency_contacts').select('*, profiles!inner(property_id)')
            .eq('profiles.property_id', pid),
        ])
        if (cancelled) return

        // ─── Monthly budget + categories ───
        let budgetData: MonthlyBudget | null = null
        if (budgetRes.data) {
          const { data: cats } = await supabase.from('budget_categories').select('*').eq('budget_id', budgetRes.data.id)
          budgetData = monthlyBudgetMapper.fromDb(
            budgetRes.data,
            (cats || []).map((c) => budgetCategoryMapper.fromDb(c as Record<string, unknown>)),
          )
        }
        const trendData = (trendRes.data || []).map((t) => monthlyTrendMapper.fromDb(t as Record<string, unknown>))

        // ─── Checklist templates (with embedded items) ───
        const templateData: ChecklistTemplate[] = (tplRes.data || [])
          .map((t) => checklistTemplateMapper.fromDb(t as Record<string, unknown>))

        // ─── Checklist executions (with embedded item executions) ───
        const executionData: ChecklistExecution[] = (execRes.data || []).map((e) => {
          const row = e as Record<string, unknown>
          const templateName = templateData.find(t => t.id === row.template_id)?.name
          return checklistExecutionMapper.fromDb(row, templateName)
        })

        // ─── Staff (profiles joined with staff_members) ───
        // "Staff" means the operational team — housekeepers, chefs,
        // gardeners, etc. Owners (moradores) and managers (governantas)
        // live in profiles too but are conceptually NOT staff — they're
        // the people staff REPORT to. Filter to role='staff' at the
        // source so every page that reads useData().staff gets the
        // right shape (list pages, /manager/tasks assignee pickers,
        // schedule grid, etc). If a caller really needs all profiles,
        // it should read them via the admin/identity service.
        const staffData: StaffMember[] = (profRes.data || [])
          .filter((profile: Record<string, unknown>) => profile.role === 'staff')
          .map((profile: Record<string, unknown>) => {
            const sm = (stfRes.data || []).find((r: Record<string, unknown>) => r.id === profile.id)
            return staffMapper.fromDb(profile, sm)
          })

        // Derive the active manager separately from the same profiles
        // fetch so owner home + other attribution UIs can show a name
        // without re-querying. First active manager wins; most
        // properties have exactly one governanta.
        const managerData: StaffMember | null = (() => {
          const row = (profRes.data || []).find(
            (p: Record<string, unknown>) => p.role === 'manager' && p.active !== false,
          )
          if (!row) return null
          const sm = (stfRes.data || []).find((r: Record<string, unknown>) => r.id === row.id)
          return staffMapper.fromDb(row as Record<string, unknown>, sm)
        })()

        // ─── Dormant tables (Phase B.2) ───
        const preferencesData = (prefRes.data || []).map((r) => preferencesMapper.fromDb(r as Record<string, unknown>))
        const documentsData = (docRes.data || []).map((r) => documentMapper.fromDb(r as Record<string, unknown>))
        const protocolsData = (protRes.data || []).map((r) => protocolMapper.fromDb(r as Record<string, unknown>))
        const menusData = (menuRes.data || []).map((r) => menuMapper.fromDb(r as Record<string, unknown>))
        const occupancyData = (occRes.data || []).map((r) => occupancyMapper.fromDb(r as Record<string, unknown>))

        // Annual budget requires two extra lookups (cells + provisions).
        let annualBudgetData: AnnualBudget | null = null
        if (annualRes.data) {
          const annualId = annualRes.data.id
          const [cellsRes, provRes] = await Promise.all([
            supabase.from('annual_budget_cells').select('*').eq('annual_budget_id', annualId),
            supabase.from('capex_provisions').select('*').eq('annual_budget_id', annualId),
          ])
          annualBudgetData = annualBudgetMapper.fromDb(
            annualRes.data,
            (cellsRes.data || []) as Record<string, unknown>[],
            (provRes.data || []) as Record<string, unknown>[],
          )
        }

        // ─── New in Phase C.3 ───
        const wellnessSessionsData = (wsRes.data || []).map((r) => wellnessSessionMapper.fromDb(r as Record<string, unknown>))
        const gymEquipmentData = (geRes.data || []).map((r) => gymEquipmentMapper.fromDb(r as Record<string, unknown>))
        const wellnessAutomationsData = (waRes.data || []).map((r) => wellnessAutomationMapper.fromDb(r as Record<string, unknown>))
        const automationLogsData = (walRes.data || []).map((r) => wellnessAutomationLogMapper.fromDb(r as Record<string, unknown>))
        const notificationsData = (notifRes.data || []).map((r) => notificationMapper.fromDb(r as Record<string, unknown>))
        const staffPerformanceData = (spRes.data || []).map((r) => staffPerformanceMapper.fromDb(r as Record<string, unknown>))
        const digestsData = (mdRes.data || []).map((r) => monthlyDigestMapper.fromDb(r as Record<string, unknown>))
        // Trading cards (D1) — fall back to mock seed if the property has
        // no rows yet so the owner sees something on first load.
        const tradingCardsData = (tcRes.data || []).map((r) => tradingCardMapper.fromDb(r as Record<string, unknown>))

        // HR — D2 Phase 1
        const shiftsData = (shiftsRes.data || []).map((r) => staffShiftMapper.fromDb(r as Record<string, unknown>))
        const clockData = (clockRes.data || []).map((r) => timeClockMapper.fromDb(r as Record<string, unknown>))
        const certsData = (certsRes.data || []).map((r) => certificationMapper.fromDb(r as Record<string, unknown>))
        const contactsData = (contactsRes.data || []).map((r) => emergencyContactMapper.fromDb(r as Record<string, unknown>))

        setAllData(p => ({
          ...p,
          [pid]: {
            ...p[pid],
            expenseList: expRes.data?.length ? expRes.data.map(expenseMapper.fromDb) : p[pid]?.expenseList || [],
            supplierList: supRes.data?.length ? supRes.data.map(supplierMapper.fromDb) : p[pid]?.supplierList || [],
            approvals: appRes.data?.length ? appRes.data.map(approvalMapper.fromDb) : p[pid]?.approvals || [],
            capexProjects: capRes.data?.length ? capRes.data.map(capexMapper.fromDb) : p[pid]?.capexProjects || [],
            semaphore: semRes.data?.length ? semRes.data.map(semaphoreMapper.fromDb) : p[pid]?.semaphore || [],
            tickets: tickRes.data?.length ? tickRes.data.map(ticketMapper.fromDb) : p[pid]?.tickets || [],
            inventory: invRes.data?.length ? invRes.data.map(inventoryMapper.fromDb) : p[pid]?.inventory || [],
            deliveryList: delRes.data?.length ? delRes.data.map(deliveryMapper.fromDb) : p[pid]?.deliveryList || [],
            events: evtRes.data?.length ? evtRes.data.map(eventMapper.fromDb) : p[pid]?.events || [],
            preventiveMaintenance: prevRes.data?.length ? prevRes.data.map(preventiveMapper.fromDb) : p[pid]?.preventiveMaintenance || [],
            shoppingItems: shopRes.data?.length ? shopRes.data.map(shoppingItemMapper.fromDb) : p[pid]?.shoppingItems || [],
            guests: guestRes.data?.length ? guestRes.data.map(guestMapper.fromDb) : p[pid]?.guests || [],
            monthlyBudgetData: budgetData || p[pid]?.monthlyBudgetData || null,
            monthlyTrendData: trendData.length ? trendData : p[pid]?.monthlyTrendData || [],
            checklistTemplateList: templateData.length ? templateData : p[pid]?.checklistTemplateList || [],
            checklists: executionData.length ? executionData : p[pid]?.checklists || [],
            staff: staffData.length ? staffData : p[pid]?.staff || [],
            manager: managerData ?? p[pid]?.manager ?? null,
            // Dormant tables (Phase B.2) — prefer DB; fall back to mock so
            // pages that hardcode initial seed data keep rendering even
            // when the property has no real rows yet.
            preferences: preferencesData.length ? preferencesData : p[pid]?.preferences || [],
            documents: documentsData.length ? documentsData : p[pid]?.documents || [],
            protocols: protocolsData.length ? protocolsData : p[pid]?.protocols || [],
            menus: menusData.length ? menusData : p[pid]?.menus || [],
            occupancy: occupancyData.length ? occupancyData : p[pid]?.occupancy || [],
            annualBudget: annualBudgetData || p[pid]?.annualBudget || null,
            // New tables (Phase C.3)
            wellnessSessions: wellnessSessionsData.length ? wellnessSessionsData : p[pid]?.wellnessSessions || [],
            gymEquipment: gymEquipmentData.length ? gymEquipmentData : p[pid]?.gymEquipment || [],
            wellnessAutomations: wellnessAutomationsData.length ? wellnessAutomationsData : p[pid]?.wellnessAutomations || [],
            automationLogs: automationLogsData.length ? automationLogsData : p[pid]?.automationLogs || [],
            notifications: notificationsData.length ? notificationsData : p[pid]?.notifications || [],
            staffPerformance: staffPerformanceData.length ? staffPerformanceData : p[pid]?.staffPerformance || [],
            digests: digestsData.length ? digestsData : p[pid]?.digests || [],
            tradingCards: tradingCardsData.length ? tradingCardsData : p[pid]?.tradingCards || [],
            shifts: shiftsData,
            timeClock: clockData,
            certifications: certsData,
            emergencyContacts: contactsData,
          },
        }))
        setDbLoaded(true)
      } catch (err) {
        console.error('Failed to load from Supabase:', err)
      }
    }
    loadFromDb()
    return () => { cancelled = true }
  }, [pid])

  // Ensure every property has a bucket — initialize empty if new
  if (!allData[pid]) {
    const empty: PropertyBucket = {
      checklists: [], checklistTemplateList: [], tickets: [], inventory: [], supplierList: [], menus: [],
      deliveryList: [], expenseList: [], events: [], staff: [], manager: null, preferences: [],
      guests: [], semaphore: [], approvals: [], capexProjects: [], occupancy: [],
      annualBudget: null, monthlyBudgetData: null, monthlyTrendData: [],
      digests: [], wellnessSessions: [], gymEquipment: [],
      wellnessAutomations: [], automationLogs: [], preventiveMaintenance: [], shoppingItems: [],
      documents: [], protocols: [], notifications: [], staffPerformance: [],
      tradingCards: [],
      shifts: [], timeClock: [], certifications: [], emergencyContacts: [],
    }
    setAllData(prev => ({ ...prev, [pid]: empty }))
  }
  const bucket = allData[pid] || {
    checklists: [], checklistTemplateList: [], tickets: [], inventory: [], supplierList: [], menus: [],
    deliveryList: [], expenseList: [], events: [], staff: [], manager: null, preferences: [],
    guests: [], semaphore: [], approvals: [], capexProjects: [], occupancy: [],
    annualBudget: null, monthlyBudgetData: null, monthlyTrendData: [],
    digests: [], wellnessSessions: [], gymEquipment: [],
    wellnessAutomations: [], automationLogs: [], preventiveMaintenance: [], shoppingItems: [],
    documents: [], protocols: [], notifications: [], staffPerformance: [],
    tradingCards: [],
    shifts: [], timeClock: [], certifications: [], emergencyContacts: [],
  }

  const value = useMemo<DataContextType>(() => ({
    checklists: bucket.checklists,
    addChecklist: (c) => {
      update('checklists', (p: ChecklistExecution[]) => [c, ...p])
      // Persist parent row first, then insert the item-execution children.
      supabase.from('checklist_executions').upsert(checklistExecutionMapper.toDb(c, pid)).then(({ error }) => {
        if (error) { console.error('DB addChecklist:', error.message); return }
        if (c.items.length > 0) {
          supabase.from('checklist_item_executions').insert(
            c.items.map(ie => checklistItemExecutionMapper.toDb(ie, c.id)),
          ).then(({ error: ierr }) => {
            if (ierr) console.error('DB addChecklist items:', ierr.message)
          })
        }
      })
      emitClientEvent({
        type: 'checklist.started',
        propertyId: pid, entityType: 'checklist_execution', entityId: c.id,
        payload: { templateName: c.templateName, assignedTo: c.assignedTo, area: c.area, itemCount: c.items.length },
      })
    },
    updateChecklistExecution: (id, u) => {
      update('checklists', (p: ChecklistExecution[]) => p.map(c => c.id === id ? { ...c, ...u } : c))
      const dbUpdate: Record<string, unknown> = {}
      if (u.status) dbUpdate.status = u.status
      if (u.completedAt) dbUpdate.completed_at = u.completedAt.toISOString()
      if (u.completionPercentage !== undefined) dbUpdate.completion_percentage = u.completionPercentage
      if (u.assignedTo) dbUpdate.assigned_to = u.assignedTo
      if (u.assignedToName) dbUpdate.assigned_to_name = u.assignedToName
      if (Object.keys(dbUpdate).length > 0) {
        supabase.from('checklist_executions').update(dbUpdate).eq('id', id).then(({ error }) => {
          if (error) console.error('DB updateChecklist:', error.message)
        })
      }
      // Only log the business-meaningful transition (completed), not every
      // progress ping. Lookup the current row so we know what changed.
      if (u.status === 'completed') {
        const exec = bucket.checklists.find(c => c.id === id)
        emitClientEvent({
          type: 'checklist.completed',
          propertyId: pid, entityType: 'checklist_execution', entityId: id,
          payload: { templateName: exec?.templateName, area: exec?.area, completionPercentage: u.completionPercentage ?? exec?.completionPercentage },
        })
      }
    },
    setChecklistItemDone: (executionId, itemId, completed, photoUrl, notes) => {
      // Optimistic local update
      update('checklists', (p: ChecklistExecution[]) => p.map(c => {
        if (c.id !== executionId) return c
        const items = c.items.map(ie =>
          ie.itemId === itemId
            ? { ...ie, completed, executionPhotoUrl: photoUrl ?? ie.executionPhotoUrl, notes: notes ?? ie.notes, completedAt: completed ? new Date() : undefined }
            : ie,
        )
        const done = items.filter(ie => ie.completed).length
        return { ...c, items, completionPercentage: items.length ? Math.round((done / items.length) * 100) : 0 }
      }))
      // Persist — upsert on (execution_id, item_id) unique pair.
      const payload = {
        execution_id: executionId,
        item_id: itemId,
        completed,
        execution_photo_url: photoUrl ?? null,
        completed_at: completed ? new Date().toISOString() : null,
        notes: notes ?? null,
      }
      supabase.from('checklist_item_executions')
        .upsert(payload, { onConflict: 'execution_id,item_id' })
        .then(({ error }) => { if (error) console.error('DB setItemDone:', error.message) })
    },
    checklistTemplateList: bucket.checklistTemplateList,
    addChecklistTemplate: (t) => {
      update('checklistTemplateList', (p: ChecklistTemplate[]) => [t, ...p])
      supabase.from('checklist_templates').upsert(checklistTemplateMapper.toDb(t, pid)).then(({ error }) => {
        if (error) { console.error('DB addTemplate:', error.message); return }
        if (t.items.length > 0) {
          supabase.from('checklist_items').insert(
            t.items.map(i => ({ ...checklistItemMapper.toDb(i, t.id) })),
          ).then(({ error: ierr }) => {
            if (ierr) console.error('DB addTemplate items:', ierr.message)
          })
        }
      })
    },
    tickets: bucket.tickets,
    addTicket: (t) => {
      update('tickets', (p: MaintenanceTicket[]) => [t, ...p])
      supabase.from('maintenance_tickets').upsert(ticketMapper.toDb(t, pid)).then(({ error }) => {
        if (error) console.error('DB addTicket:', error.message)
      })
      emitClientEvent({
        type: 'ticket.opened',
        propertyId: pid, entityType: 'ticket', entityId: t.id,
        payload: { title: t.title, priority: t.priority, area: t.area },
      })
    },
    inventory: bucket.inventory,
    addInventoryItem: (i) => {
      update('inventory', (p: InventoryItem[]) => [i, ...p])
      supabase.from('inventory_items').upsert(inventoryMapper.toDb(i, pid)).then(({ error }) => {
        if (error) console.error('DB addInventory:', error.message)
      })
      emitClientEvent({
        type: 'inventory.added',
        propertyId: pid, entityType: 'inventory_item', entityId: i.id,
        payload: { name: i.name, category: i.category, currentQuantity: i.currentQuantity },
      })
    },
    updateInventoryItem: (id, u) => {
      const before = bucket.inventory.find(i => i.id === id)
      update('inventory', (p: InventoryItem[]) => p.map(i => i.id === id ? { ...i, ...u } : i))
      const dbUpdate: Record<string, unknown> = {}
      if (u.currentQuantity !== undefined) dbUpdate.current_quantity = u.currentQuantity
      if (u.status) dbUpdate.status = u.status
      if (Object.keys(dbUpdate).length > 0) {
        supabase.from('inventory_items').update(dbUpdate).eq('id', id).then(({ error }) => {
          if (error) console.error('DB updateInventory:', error.message)
        })
      }
      // Log only the state transitions — qty went to 0 (depleted) or came
      // back up from 0 (restocked/added). Mid-range tweaks don't emit.
      if (before && u.currentQuantity !== undefined) {
        const was = Number(before.currentQuantity ?? 0)
        const now = Number(u.currentQuantity)
        if (now <= 0 && was > 0) {
          emitClientEvent({
            type: 'inventory.depleted',
            propertyId: pid, entityType: 'inventory_item', entityId: id,
            payload: { name: before.name, previousQuantity: was },
          })
        } else if (was <= 0 && now > 0) {
          emitClientEvent({
            type: 'inventory.added',
            propertyId: pid, entityType: 'inventory_item', entityId: id,
            payload: { name: before.name, currentQuantity: now, restock: true },
          })
        }
      }
    },
    supplierList: bucket.supplierList,
    addSupplier: (s) => {
      update('supplierList', (p: Supplier[]) => [s, ...p])
      supabase.from('suppliers').upsert(supplierMapper.toDb(s, pid)).then(({ error }) => {
        if (error) console.error('DB addSupplier:', error.message)
      })
    },
    menus: bucket.menus,
    addMenu: (m) => {
      update('menus', (p: DailyMenu[]) => [m, ...p])
      supabase.from('daily_menus').upsert(menuMapper.toDb(m, pid)).then(({ error }) => {
        if (error) console.error('DB addMenu:', error.message)
      })
    },
    updateMenu: (id, u) => {
      update('menus', (p: DailyMenu[]) => p.map(m => m.id === id ? { ...m, ...u } : m))
      const dbUpdate: Record<string, unknown> = {}
      if (u.date) dbUpdate.date = u.date instanceof Date ? u.date.toISOString().slice(0, 10) : u.date
      if (u.meals) dbUpdate.meals = u.meals
      if (Object.keys(dbUpdate).length > 0) {
        supabase.from('daily_menus').update(dbUpdate).eq('id', id).then(({ error }) => {
          if (error) console.error('DB updateMenu:', error.message)
        })
      }
    },
    removeMenu: (id) => {
      update('menus', (p: DailyMenu[]) => p.filter(m => m.id !== id))
      supabase.from('daily_menus').delete().eq('id', id).then(({ error }) => {
        if (error) console.error('DB removeMenu:', error.message)
      })
    },
    deliveryList: bucket.deliveryList,
    addDelivery: (d) => {
      update('deliveryList', (p: Delivery[]) => [d, ...p])
      supabase.from('deliveries').upsert(deliveryMapper.toDb(d, pid)).then(({ error }) => {
        if (error) console.error('DB addDelivery:', error.message)
      })
      // Only emit when the delivery has actually arrived. Rows created as
      // ordered/shipped/in_transit are just pre-arrival tracking — the
      // audit event fires on updateDelivery once status flips.
      if (d.status === 'delivered' || d.status === 'received') {
        emitClientEvent({
          type: 'delivery.received',
          propertyId: pid, entityType: 'delivery', entityId: d.id,
          payload: { supplier: d.supplier, carrier: d.carrier, status: d.status, recipientName: d.recipientName },
        })
      }
    },
    updateDelivery: (id, u) => {
      const before = bucket.deliveryList.find(d => d.id === id)
      update('deliveryList', (p: Delivery[]) => p.map(d => d.id === id ? { ...d, ...u } : d))
      const dbUpdate: Record<string, unknown> = {}
      if (u.status) dbUpdate.status = u.status
      if (u.notifiedOwner !== undefined) dbUpdate.notified_owner = u.notifiedOwner
      if (u.arrivedAt) dbUpdate.arrived_at = new Date(u.arrivedAt).toISOString()
      if (u.receivedBy) dbUpdate.received_by = u.receivedBy
      if (u.storageLocation) dbUpdate.storage_location = u.storageLocation
      if (Object.keys(dbUpdate).length > 0) {
        supabase.from('deliveries').update(dbUpdate).eq('id', id).then(({ error }) => {
          if (error) console.error('DB updateDelivery:', error.message)
        })
      }
      // Emit when the delivery actually arrives — status transition to
      // 'delivered' (carrier dropped off) or 'received' (house took
      // possession). Skip other transitions (in_transit, returned).
      const arrivalStatuses = ['delivered', 'received']
      if (before && u.status && arrivalStatuses.includes(u.status) && !arrivalStatuses.includes(before.status)) {
        emitClientEvent({
          type: 'delivery.received',
          propertyId: pid, entityType: 'delivery', entityId: id,
          payload: { supplier: before.supplier, carrier: before.carrier, status: u.status, receivedBy: u.receivedBy ?? before.receivedBy },
        })
      }
    },
    expenseList: bucket.expenseList,
    addExpense: (e) => {
      update('expenseList', (p: Expense[]) => [e, ...p])
      supabase.from('expenses').upsert(expenseMapper.toDb(e, pid)).then(({ error }) => {
        if (error) console.error('DB addExpense:', error.message)
      })
      emitClientEvent({
        type: 'expense.registered',
        propertyId: pid, entityType: 'expense', entityId: e.id,
        payload: { amount: e.amount, category: e.category, expenseType: e.expenseType },
      })
    },
    events: bucket.events,
    addEvent: (e) => {
      update('events', (p: ScheduleEvent[]) => [e, ...p])
      supabase.from('schedule_events').upsert(eventMapper.toDb(e, pid)).then(({ error }) => {
        if (error) console.error('DB addEvent:', error.message)
      })
    },
    staff: bucket.staff,
    manager: bucket.manager,
    addStaffMember: (s) => {
      update('staff', (p: StaffMember[]) => [s, ...p])
      // Staff data is split across two tables: profiles (identity) and
      // staff_members (duty status + task counters). Both need a row.
      supabase.from('profiles').upsert(staffMapper.toDbProfile(s, pid)).then(({ error }) => {
        if (error) console.error('DB addStaff (profiles):', error.message)
      })
      supabase.from('staff_members').upsert(staffMapper.toDbStaffMembers(s, pid)).then(({ error }) => {
        if (error) console.error('DB addStaff (staff_members):', error.message)
      })
      emitClientEvent({
        type: 'staff.added',
        propertyId: pid, entityType: 'staff_member', entityId: s.id,
        payload: { name: s.name, staffRole: s.staffRole, email: s.email },
      })
    },
    removeStaffMember: (id) => {
      // Soft delete: keep the staff_members row (history) and just flip
      // profiles.active to false — fetcher filters .eq('active', true).
      const before = bucket.staff.find(s => s.id === id)
      update('staff', (p: StaffMember[]) => p.filter(s => s.id !== id))
      supabase.from('profiles').update({ active: false }).eq('id', id).then(({ error }) => {
        if (error) console.error('DB removeStaff:', error.message)
      })
      if (before) {
        emitClientEvent({
          type: 'staff.removed',
          propertyId: pid, entityType: 'staff_member', entityId: id,
          payload: { name: before.name, staffRole: before.staffRole },
        })
      }
    },
    updateStaffMember: (id, u) => {
      const before = bucket.staff.find(s => s.id === id)
      update('staff', (p: StaffMember[]) => p.map(s => s.id === id ? { ...s, ...u } : s))

      // Split the update across the two tables based on which fields changed.
      const profileUpdate: Record<string, unknown> = {}
      if (u.name !== undefined) profileUpdate.name = u.name
      if (u.phone !== undefined) profileUpdate.phone = u.phone
      if (u.email !== undefined) profileUpdate.email = u.email
      if (u.staffRole !== undefined) profileUpdate.staff_role = u.staffRole ?? null
      if (u.avatar !== undefined) profileUpdate.avatar = u.avatar ?? null
      if (u.active !== undefined) profileUpdate.active = u.active

      const staffUpdate: Record<string, unknown> = {}
      if (u.onDuty !== undefined) staffUpdate.on_duty = u.onDuty
      if (u.tasksToday !== undefined) staffUpdate.tasks_today = u.tasksToday
      if (u.tasksCompleted !== undefined) staffUpdate.tasks_completed = u.tasksCompleted

      if (Object.keys(profileUpdate).length > 0) {
        supabase.from('profiles').update(profileUpdate).eq('id', id).then(({ error }) => {
          if (error) console.error('DB updateStaff (profiles):', error.message)
        })
      }
      if (Object.keys(staffUpdate).length > 0) {
        supabase.from('staff_members').update(staffUpdate).eq('id', id).then(({ error }) => {
          if (error) console.error('DB updateStaff (staff_members):', error.message)
        })
      }
      // Emit only if something "meaningful" changed — the duty counters
      // (tasks_today/completed) flip constantly during a shift and would
      // drown the timeline. Role or active-flag changes are the audit-
      // worthy transitions.
      const meaningfulChange =
        u.staffRole !== undefined ||
        (u.active !== undefined && before && u.active !== before.active) ||
        u.name !== undefined ||
        u.email !== undefined
      if (before && meaningfulChange) {
        emitClientEvent({
          type: 'staff.updated',
          propertyId: pid, entityType: 'staff_member', entityId: id,
          payload: {
            name: u.name ?? before.name,
            staffRole: u.staffRole ?? before.staffRole,
            active: u.active ?? before.active,
            changed: Object.keys({ ...profileUpdate, ...staffUpdate }),
          },
        })
      }
    },
    preferences: bucket.preferences,
    addPreferences: (p) => {
      update('preferences', (prev: ResidentPreferences[]) => [p, ...prev.filter(x => x.residentId !== p.residentId)])
      supabase.from('resident_preferences')
        .upsert(preferencesMapper.toDb(p, pid), { onConflict: 'resident_id,property_id' })
        .then(({ error }) => {
          if (error) console.error('DB addPreferences:', error.message)
        })
    },
    updatePreferences: (id, u) => {
      update('preferences', (p: ResidentPreferences[]) => p.map(pr => pr.residentId === id ? { ...pr, ...u } : pr))
      // Re-upsert the full row so the JSONB column stays consistent.
      const current = bucket.preferences.find(pr => pr.residentId === id)
      if (!current) return
      const merged: ResidentPreferences = { ...current, ...u }
      supabase.from('resident_preferences')
        .upsert(preferencesMapper.toDb(merged, pid), { onConflict: 'resident_id,property_id' })
        .then(({ error }) => {
          if (error) console.error('DB updatePreferences:', error.message)
        })
    },
    guests: bucket.guests,
    addGuest: (g) => {
      update('guests', (p: Guest[]) => [g, ...p])
      supabase.from('guests').upsert(guestMapper.toDb(g, pid)).then(({ error }) => {
        if (error) console.error('DB addGuest:', error.message)
      })
      emitClientEvent({
        type: 'guest.arrived',
        propertyId: pid, entityType: 'guest', entityId: g.id,
        payload: { name: g.name, type: g.type, arrival: g.arrival },
      })
    },
    semaphore: bucket.semaphore,
    updateSemaphoreArea: (id, u) => {
      update('semaphore', (p: SemaphoreArea[]) => p.map(a => a.id === id ? { ...a, ...u } : a))
      const dbUpdate: Record<string, unknown> = {}
      if (u.status) dbUpdate.status = u.status
      if (u.summary !== undefined) dbUpdate.summary = u.summary
      if (u.details !== undefined) dbUpdate.details = u.details || []
      if (u.name !== undefined) dbUpdate.name = u.name
      if (u.icon !== undefined) dbUpdate.icon = u.icon
      if (Object.keys(dbUpdate).length > 0) {
        supabase.from('semaphore_areas').update(dbUpdate).eq('id', id).then(({ error }) => {
          if (error) console.error('DB updateSemaphore:', error.message)
        })
      }
    },
    approvals: bucket.approvals,
    addApproval: (a) => {
      update('approvals', (p: PurchaseApproval[]) => [a, ...p])
      supabase.from('purchase_approvals').upsert(approvalMapper.toDb(a, pid)).then(({ error }) => {
        if (error) console.error('DB addApproval:', error.message)
      })
      emitClientEvent({
        type: 'approval.requested',
        propertyId: pid, entityType: 'approval', entityId: a.id,
        payload: { item: a.item, amount: a.amount, expenseType: a.expenseType },
      })
    },
    updateApproval: (id, u) => {
      const before = bucket.approvals.find(a => a.id === id)
      update('approvals', (p: PurchaseApproval[]) => p.map(a => a.id === id ? { ...a, ...u } : a))
      const dbUpdate: Record<string, unknown> = {}
      if (u.status) dbUpdate.status = u.status
      if (u.approvedBy) dbUpdate.approved_by = u.approvedBy
      if (u.approverComment) dbUpdate.approver_comment = u.approverComment
      if (Object.keys(dbUpdate).length > 0) {
        supabase.from('purchase_approvals').update(dbUpdate).eq('id', id).then(({ error }) => {
          if (error) console.error('DB updateApproval:', error.message)
        })
      }
      // Decision is the business event — pending→approved|rejected|info_requested.
      // Any other edit (e.g. comment-only) stays silent.
      const decided = ['approved', 'rejected', 'info_requested']
      if (before && u.status && decided.includes(u.status) && before.status !== u.status) {
        emitClientEvent({
          type: 'approval.decided',
          propertyId: pid, entityType: 'approval', entityId: id,
          payload: { decision: u.status, item: before.item, amount: before.amount, comment: u.approverComment ?? null },
        })
      }
    },
    capexProjects: bucket.capexProjects,
    addCapexProject: (c) => {
      update('capexProjects', (p: CapexProject[]) => [c, ...p])
      supabase.from('capex_projects').upsert(capexMapper.toDb(c, pid)).then(({ error }) => {
        if (error) console.error('DB addCapex:', error.message)
      })
      emitClientEvent({
        type: 'capex.proposed',
        propertyId: pid, entityType: 'capex_project', entityId: c.id,
        payload: { name: c.name, totalBudget: c.totalBudget, paybackMonths: c.paybackMonths, proposedBy: c.proposedBy },
      })
    },
    updateCapexProject: (id, u) => {
      const before = bucket.capexProjects.find(c => c.id === id)
      update('capexProjects', (p: CapexProject[]) => p.map(c => c.id === id ? { ...c, ...u } : c))
      const dbUpdate: Record<string, unknown> = {}
      if (u.status) dbUpdate.status = u.status
      if (u.approvedBy) dbUpdate.approved_by = u.approvedBy
      if (u.completedAt) dbUpdate.completed_at = new Date(u.completedAt).toISOString()
      if (Object.keys(dbUpdate).length > 0) {
        supabase.from('capex_projects').update(dbUpdate).eq('id', id).then(({ error }) => {
          if (error) console.error('DB updateCapex:', error.message)
        })
      }
      // Log the meaningful transition — completion. Status changes to
      // 'approved' or 'in_progress' could get their own events later but
      // aren't declared yet; keep this narrow for now.
      if (before && u.status === 'completed' && before.status !== 'completed') {
        emitClientEvent({
          type: 'capex.completed',
          propertyId: pid, entityType: 'capex_project', entityId: id,
          payload: { name: before.name, totalBudget: before.totalBudget, completedAt: u.completedAt ?? new Date().toISOString() },
        })
      }
    },
    occupancy: bucket.occupancy,
    upsertOccupancy: (o) => {
      update('occupancy', (p: OccupancyLog[]) => {
        const sameDate = (a: OccupancyLog) => (a.date instanceof Date ? a.date.toISOString() : a.date).slice(0, 10)
        const target = sameDate(o)
        const filtered = p.filter(a => sameDate(a) !== target)
        return [o, ...filtered]
      })
      supabase.from('occupancy_log')
        .upsert(occupancyMapper.toDb(o, pid), { onConflict: 'property_id,date' })
        .then(({ error }) => {
          if (error) console.error('DB upsertOccupancy:', error.message)
        })
    },
    annualBudget: bucket.annualBudget,
    monthlyBudgetData: bucket.monthlyBudgetData,
    monthlyTrendData: bucket.monthlyTrendData,
    updateAnnualBudget: (u) => setAllData(prev => ({
      ...prev,
      [pid]: { ...prev[pid], annualBudget: prev[pid].annualBudget ? { ...prev[pid].annualBudget!, ...u } : null },
    })),
    saveAnnualBudget: (a) => {
      // Client state
      setAllData(prev => ({ ...prev, [pid]: { ...prev[pid], annualBudget: a } }))
      // Parent row
      supabase.from('annual_budgets').upsert(annualBudgetMapper.toDbParent(a)).then(async ({ error }) => {
        if (error) { console.error('DB saveAnnualBudget parent:', error.message); return }
        // Replace all child rows (simpler than diff'ing — low-volume tables)
        await supabase.from('annual_budget_cells').delete().eq('annual_budget_id', a.id)
        await supabase.from('capex_provisions').delete().eq('annual_budget_id', a.id)
        const cells = annualBudgetMapper.toDbCells(a)
        const provisions = annualBudgetMapper.toDbProvisions(a)
        if (cells.length > 0) {
          const { error: cerr } = await supabase.from('annual_budget_cells').insert(cells)
          if (cerr) console.error('DB saveAnnualBudget cells:', cerr.message)
        }
        if (provisions.length > 0) {
          const { error: perr } = await supabase.from('capex_provisions').insert(provisions)
          if (perr) console.error('DB saveAnnualBudget provisions:', perr.message)
        }
      })
      // Annual budget save is always "the owner touched the plan" — emit
      // one event summarizing the top-level numbers. Cell-by-cell diffs
      // would be too noisy for the audit timeline.
      emitClientEvent({
        type: 'budget.updated',
        propertyId: pid, entityType: 'annual_budget', entityId: a.id,
        payload: { year: a.year, status: a.status, capexProvisionCount: a.capexProvisions?.length ?? 0 },
      })
    },
    documents: bucket.documents,
    addDocument: (d) => {
      update('documents', (p: HouseholdDocument[]) => [d, ...p])
      supabase.from('documents').upsert(documentMapper.toDb(d, pid)).then(({ error }) => {
        if (error) console.error('DB addDocument:', error.message)
      })
      emitClientEvent({
        type: 'document.uploaded',
        propertyId: pid, entityType: 'document', entityId: d.id,
        payload: { title: d.title, category: d.category, fileType: d.fileType, fileName: d.fileName },
      })
    },
    updateDocument: (id, u) => {
      update('documents', (p: HouseholdDocument[]) => p.map(d => d.id === id ? { ...d, ...u } : d))
      const dbUpdate: Record<string, unknown> = {}
      if (u.title !== undefined) dbUpdate.title = u.title
      if (u.category !== undefined) dbUpdate.category = u.category
      if (u.description !== undefined) dbUpdate.description = u.description ?? null
      if (u.access !== undefined) dbUpdate.access = u.access
      if (u.tags !== undefined) dbUpdate.tags = u.tags
      if (u.starred !== undefined) dbUpdate.starred = u.starred
      if (u.expiresAt !== undefined) dbUpdate.expires_at = u.expiresAt?.toISOString() ?? null
      if (u.version !== undefined) dbUpdate.version = u.version
      if (Object.keys(dbUpdate).length > 0) {
        supabase.from('documents').update(dbUpdate).eq('id', id).then(({ error }) => {
          if (error) console.error('DB updateDocument:', error.message)
        })
      }
    },
    removeDocument: (id) => {
      update('documents', (p: HouseholdDocument[]) => p.filter(d => d.id !== id))
      supabase.from('documents').delete().eq('id', id).then(({ error }) => {
        if (error) console.error('DB removeDocument:', error.message)
      })
    },
    protocols: bucket.protocols,
    addProtocol: (p) => {
      update('protocols', (prev: Protocol[]) => [p, ...prev])
      supabase.from('protocols').upsert(protocolMapper.toDb(p, pid)).then(({ error }) => {
        if (error) console.error('DB addProtocol:', error.message)
      })
    },
    updateProtocol: (id, u) => {
      update('protocols', (p: Protocol[]) => p.map(x => x.id === id ? { ...x, ...u, lastUpdated: new Date() } : x))
      const dbUpdate: Record<string, unknown> = { last_updated: new Date().toISOString() }
      if (u.title !== undefined) dbUpdate.title = u.title
      if (u.category !== undefined) dbUpdate.category = u.category
      if (u.description !== undefined) dbUpdate.description = u.description ?? null
      if (u.steps !== undefined) dbUpdate.steps = u.steps
      if (u.tags !== undefined) dbUpdate.tags = u.tags
      if (u.priority !== undefined) dbUpdate.priority = u.priority
      if (u.version !== undefined) dbUpdate.version = u.version
      if (u.updatedBy !== undefined) dbUpdate.updated_by = u.updatedBy
      supabase.from('protocols').update(dbUpdate).eq('id', id).then(({ error }) => {
        if (error) console.error('DB updateProtocol:', error.message)
      })
    },
    removeProtocol: (id) => {
      update('protocols', (p: Protocol[]) => p.filter(x => x.id !== id))
      supabase.from('protocols').delete().eq('id', id).then(({ error }) => {
        if (error) console.error('DB removeProtocol:', error.message)
      })
    },
    digests: bucket.digests,
    addDigest: (d) => {
      update('digests', (p: MonthlyDigest[]) => [d, ...p.filter(x => x.month !== d.month)])
      supabase.from('monthly_digests')
        .upsert(monthlyDigestMapper.toDb(d, pid), { onConflict: 'property_id,month' })
        .then(({ error }) => { if (error) console.error('DB addDigest:', error.message) })
    },
    wellnessSessions: bucket.wellnessSessions,
    addWellnessSession: (s) => {
      update('wellnessSessions', (p: WellnessSession[]) => [s, ...p])
      supabase.from('wellness_sessions').upsert(wellnessSessionMapper.toDb(s, pid)).then(({ error }) => {
        if (error) console.error('DB addWellnessSession:', error.message)
      })
      emitClientEvent({
        type: 'session.completed',
        propertyId: pid, entityType: 'wellness_session', entityId: s.id,
        payload: { userId: s.userId, duration: s.durationMinutes, calories: s.caloriesBurned, source: s.source },
      })
    },
    gymEquipment: bucket.gymEquipment,
    addGymEquipment: (e) => {
      update('gymEquipment', (p: GymEquipment[]) => [e, ...p])
      supabase.from('gym_equipment').upsert(gymEquipmentMapper.toDb(e, pid)).then(({ error }) => {
        if (error) console.error('DB addGymEquipment:', error.message)
      })
    },
    updateGymEquipment: (id, u) => {
      const before = bucket.gymEquipment.find(e => e.id === id)
      update('gymEquipment', (p: GymEquipment[]) => p.map(e => e.id === id ? { ...e, ...u } : e))
      const dbUpdate: Record<string, unknown> = {}
      if (u.status) dbUpdate.status = u.status
      if (u.totalHoursUsed !== undefined) dbUpdate.total_hours_used = u.totalHoursUsed
      if (u.lastUsed !== undefined) dbUpdate.last_used = u.lastUsed?.toISOString() ?? null
      if (u.nextMaintenanceDue !== undefined) dbUpdate.next_maintenance_due = u.nextMaintenanceDue?.toISOString() ?? null
      if (u.maintenanceIntervalHours !== undefined) dbUpdate.maintenance_interval_hours = u.maintenanceIntervalHours
      if (u.name !== undefined) dbUpdate.name = u.name
      if (u.model !== undefined) dbUpdate.model = u.model
      if (u.area !== undefined) dbUpdate.area = u.area
      if (Object.keys(dbUpdate).length > 0) {
        supabase.from('gym_equipment').update(dbUpdate).eq('id', id).then(({ error }) => {
          if (error) console.error('DB updateGymEquipment:', error.message)
        })
      }
      // Fire only on the transition into maintenance_due — that's the
      // signal an owner/manager cares about. Going back to operational
      // after service doesn't need its own event (yet).
      if (before && u.status === 'maintenance_due' && before.status !== 'maintenance_due') {
        emitClientEvent({
          type: 'equipment.maintenance_due',
          propertyId: pid, entityType: 'gym_equipment', entityId: id,
          payload: { name: before.name, model: before.model, totalHoursUsed: u.totalHoursUsed ?? before.totalHoursUsed, intervalHours: before.maintenanceIntervalHours },
        })
      }
    },
    removeGymEquipment: (id) => {
      update('gymEquipment', (p: GymEquipment[]) => p.filter(e => e.id !== id))
      supabase.from('gym_equipment').delete().eq('id', id).then(({ error }) => {
        if (error) console.error('DB removeGymEquipment:', error.message)
      })
    },
    wellnessAutomations: bucket.wellnessAutomations,
    upsertWellnessAutomation: (a) => {
      update('wellnessAutomations', (p: WellnessAutomation[]) => {
        const without = p.filter(x => x.id !== a.id)
        return [a, ...without]
      })
      supabase.from('wellness_automations')
        .upsert(wellnessAutomationMapper.toDb(a, pid))
        .then(({ error }) => { if (error) console.error('DB upsertAutomation:', error.message) })
    },
    automationLogs: bucket.automationLogs,
    logAutomation: (log) => {
      update('automationLogs', (p: WellnessAutomationLog[]) => [log, ...p])
      supabase.from('wellness_automation_logs')
        .insert(wellnessAutomationLogMapper.toDb(log, pid))
        .then(({ error }) => { if (error) console.error('DB logAutomation:', error.message) })
      emitClientEvent({
        type: 'automation.triggered',
        propertyId: pid, entityType: 'wellness_automation', entityId: log.automationId,
        payload: { automationType: log.automationType, sessionId: log.sessionId, assignedToName: log.assignedToName },
      })
    },
    toggleAutomation: (id) => {
      update('wellnessAutomations', (p: WellnessAutomation[]) =>
        p.map(a => a.id === id ? { ...a, enabled: !a.enabled } : a))
      // Persist the toggled value — fetch current state from bucket at call time.
      const current = bucket.wellnessAutomations.find(a => a.id === id)
      if (!current) return
      supabase.from('wellness_automations')
        .update({ enabled: !current.enabled })
        .eq('id', id)
        .then(({ error }) => { if (error) console.error('DB toggleAutomation:', error.message) })
      emitClientEvent({
        type: 'automation.toggled',
        propertyId: pid, entityType: 'wellness_automation', entityId: id,
        payload: { enabled: !current.enabled, type: current.type },
      })
    },
    notifications: bucket.notifications,
    addNotification: (n) => {
      update('notifications', (p: AppNotification[]) => [n, ...p])
      supabase.from('notifications').upsert(notificationMapper.toDb(n, pid)).then(({ error }) => {
        if (error) console.error('DB addNotification:', error.message)
      })
      emitClientEvent({
        type: 'notification.sent',
        propertyId: pid, entityType: 'notification', entityId: n.id,
        payload: { type: n.type, title: n.title, recipientRole: n.recipientRole },
      })
    },
    markNotificationRead: (id) => {
      update('notifications', (p: AppNotification[]) => p.map(n => n.id === id ? { ...n, read: true } : n))
      supabase.from('notifications').update({ read: true }).eq('id', id).then(({ error }) => {
        if (error) console.error('DB markNotificationRead:', error.message)
      })
    },
    markAllNotificationsRead: () => {
      // Optimistic: flip every notification in this property bucket to
      // read=true locally, then persist the same change to the DB for all
      // unread rows scoped to the active property.
      update('notifications', (p: AppNotification[]) => p.map(n => ({ ...n, read: true })))
      supabase.from('notifications')
        .update({ read: true })
        .eq('property_id', pid)
        .eq('read', false)
        .then(({ error }) => {
          if (error) console.error('DB markAllNotificationsRead:', error.message)
        })
    },
    removeNotification: (id) => {
      update('notifications', (p: AppNotification[]) => p.filter(n => n.id !== id))
      supabase.from('notifications').delete().eq('id', id).then(({ error }) => {
        if (error) console.error('DB removeNotification:', error.message)
      })
    },
    staffPerformance: bucket.staffPerformance,
    upsertStaffPerformance: (p) => {
      update('staffPerformance', (prev: StaffPerformance[]) => {
        const without = prev.filter(x => x.staffId !== p.staffId)
        return [p, ...without]
      })
      supabase.from('staff_performance')
        .upsert(staffPerformanceMapper.toDb(p, pid))
        .then(({ error }) => { if (error) console.error('DB upsertStaffPerformance:', error.message) })
    },
    preventiveMaintenance: bucket.preventiveMaintenance,
    shoppingItems: bucket.shoppingItems,
    addShoppingItem: (i) => {
      update('shoppingItems', (p: ShoppingItem[]) => [i, ...p])
      supabase.from('shopping_items').upsert(shoppingItemMapper.toDb(i, pid)).then(({ error }) => {
        if (error) console.error('DB addShoppingItem:', error.message)
      })
    },
    updateShoppingItem: (id, u) => {
      update('shoppingItems', (p: ShoppingItem[]) => p.map(i => i.id === id ? { ...i, ...u } : i))
      const dbUpdate: Record<string, unknown> = {}
      if (u.purchased !== undefined) dbUpdate.purchased = u.purchased
      if (u.price !== undefined) dbUpdate.price = u.price
      if (u.quantity !== undefined) dbUpdate.quantity = u.quantity
      if (u.name) dbUpdate.name = u.name
      if (Object.keys(dbUpdate).length > 0) {
        supabase.from('shopping_items').update(dbUpdate).eq('id', id).then(({ error }) => {
          if (error) console.error('DB updateShoppingItem:', error.message)
        })
      }
    },
    // ─── Trading cards (D1) ────────────────────────────────────────
    // Owner-only at the RLS layer; DataContext doesn't re-check role
    // because the middleware already gated /owner/* routes to role=owner.
    tradingCards: bucket.tradingCards,
    addTradingCard: (c) => {
      update('tradingCards', (p: TradingCard[]) => [c, ...p])
      supabase.from('trading_cards').upsert(tradingCardMapper.toDb(c, pid)).then(({ error }) => {
        if (error) console.error('DB addTradingCard:', error.message)
      })
    },
    updateTradingCard: (id, u) => {
      update('tradingCards', (p: TradingCard[]) => p.map(c => c.id === id ? { ...c, ...u } : c))
      const dbUpdate: Record<string, unknown> = {}
      if (u.name !== undefined) dbUpdate.name = u.name
      if (u.quantity !== undefined) dbUpdate.quantity = u.quantity
      if (u.condition !== undefined) dbUpdate.condition = u.condition
      if (u.purchasePrice !== undefined) dbUpdate.purchase_price = u.purchasePrice
      if (u.currentValue !== undefined) dbUpdate.current_value = u.currentValue
      if (u.graded !== undefined) dbUpdate.graded = u.graded
      if (u.gradingScore !== undefined) dbUpdate.grading_score = u.gradingScore ?? null
      if (u.notes !== undefined) dbUpdate.notes = u.notes ?? null
      if (u.imageUrl !== undefined) dbUpdate.image_url = u.imageUrl ?? null
      if (u.cardmarketUrl !== undefined) dbUpdate.cardmarket_url = u.cardmarketUrl ?? null
      if (u.sourceUrl !== undefined) dbUpdate.source_url = u.sourceUrl ?? null
      if (Object.keys(dbUpdate).length > 0) {
        supabase.from('trading_cards').update(dbUpdate).eq('id', id).then(({ error }) => {
          if (error) console.error('DB updateTradingCard:', error.message)
        })
      }
    },
    removeTradingCard: (id) => {
      update('tradingCards', (p: TradingCard[]) => p.filter(c => c.id !== id))
      supabase.from('trading_cards').delete().eq('id', id).then(({ error }) => {
        if (error) console.error('DB removeTradingCard:', error.message)
      })
    },
    // ─── HR · D2 Phase 1 ──────────────────────────────────────────
    shifts: bucket.shifts,
    addShift: (s) => {
      update('shifts', (p: StaffShift[]) => [...p, s].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime()))
      supabase.from('staff_shifts').upsert(staffShiftMapper.toDb(s, pid)).then(({ error }) => {
        if (error) console.error('DB addShift:', error.message)
      })
      emitClientEvent({
        type: 'shift.scheduled',
        propertyId: pid, entityType: 'staff_shift', entityId: s.id,
        payload: { staffId: s.staffId, startsAt: s.startsAt.toISOString(), endsAt: s.endsAt.toISOString(), role: s.role },
      })
    },
    updateShift: (id, u) => {
      update('shifts', (p: StaffShift[]) => p.map(s => s.id === id ? { ...s, ...u } : s))
      const dbUpdate: Record<string, unknown> = {}
      if (u.startsAt) dbUpdate.starts_at = u.startsAt.toISOString()
      if (u.endsAt) dbUpdate.ends_at = u.endsAt.toISOString()
      if (u.status) dbUpdate.status = u.status
      if (u.role !== undefined) dbUpdate.role = u.role ?? null
      if (u.notes !== undefined) dbUpdate.notes = u.notes ?? null
      if (Object.keys(dbUpdate).length > 0) {
        supabase.from('staff_shifts').update(dbUpdate).eq('id', id).then(({ error }) => {
          if (error) console.error('DB updateShift:', error.message)
        })
      }
    },
    removeShift: (id) => {
      const existing = bucket.shifts.find(s => s.id === id)
      update('shifts', (p: StaffShift[]) => p.filter(s => s.id !== id))
      supabase.from('staff_shifts').delete().eq('id', id).then(({ error }) => {
        if (error) console.error('DB removeShift:', error.message)
      })
      if (existing) {
        emitClientEvent({
          type: 'shift.cancelled',
          propertyId: pid, entityType: 'staff_shift', entityId: id,
          payload: { staffId: existing.staffId, startsAt: existing.startsAt.toISOString() },
        })
      }
    },
    timeClock: bucket.timeClock,
    addClockEntry: (e) => {
      update('timeClock', (p: TimeClockEntry[]) => [e, ...p])
      supabase.from('time_clock_entries').insert(timeClockMapper.toDb(e, pid)).then(({ error }) => {
        if (error) console.error('DB addClockEntry:', error.message)
      })
      emitClientEvent({
        type: e.kind === 'clock_in' ? 'time.clock_in' : 'time.clock_out',
        propertyId: pid, entityType: 'time_clock', entityId: e.id,
        payload: { staffId: e.staffId, at: e.at.toISOString(), shiftId: e.shiftId },
      })
    },
    certifications: bucket.certifications,
    addCertification: (c) => {
      update('certifications', (p: StaffCertification[]) => [c, ...p])
      supabase.from('staff_certifications').upsert(certificationMapper.toDb(c)).then(({ error }) => {
        if (error) console.error('DB addCertification:', error.message)
      })
      emitClientEvent({
        type: 'cert.added',
        propertyId: pid, entityType: 'staff_certification', entityId: c.id,
        payload: { staffId: c.staffId, name: c.name, expiresAt: c.expiresAt?.toISOString() },
      })
    },
    updateCertification: (id, u) => {
      update('certifications', (p: StaffCertification[]) => p.map(c => c.id === id ? { ...c, ...u } : c))
      const dbUpdate: Record<string, unknown> = {}
      if (u.name !== undefined) dbUpdate.name = u.name
      if (u.issuer !== undefined) dbUpdate.issuer = u.issuer ?? null
      if (u.issuedAt !== undefined) dbUpdate.issued_at = u.issuedAt ? u.issuedAt.toISOString().slice(0, 10) : null
      if (u.expiresAt !== undefined) dbUpdate.expires_at = u.expiresAt ? u.expiresAt.toISOString().slice(0, 10) : null
      if (u.documentUrl !== undefined) dbUpdate.document_url = u.documentUrl ?? null
      if (u.category !== undefined) dbUpdate.category = u.category ?? null
      if (u.notes !== undefined) dbUpdate.notes = u.notes ?? null
      if (Object.keys(dbUpdate).length > 0) {
        supabase.from('staff_certifications').update(dbUpdate).eq('id', id).then(({ error }) => {
          if (error) console.error('DB updateCertification:', error.message)
        })
      }
    },
    removeCertification: (id) => {
      update('certifications', (p: StaffCertification[]) => p.filter(c => c.id !== id))
      supabase.from('staff_certifications').delete().eq('id', id).then(({ error }) => {
        if (error) console.error('DB removeCertification:', error.message)
      })
    },
    emergencyContacts: bucket.emergencyContacts,
    addEmergencyContact: (c) => {
      update('emergencyContacts', (p: EmergencyContact[]) => [c, ...p])
      supabase.from('emergency_contacts').upsert(emergencyContactMapper.toDb(c)).then(({ error }) => {
        if (error) console.error('DB addEmergencyContact:', error.message)
      })
    },
    updateEmergencyContact: (id, u) => {
      update('emergencyContacts', (p: EmergencyContact[]) => p.map(c => c.id === id ? { ...c, ...u } : c))
      const dbUpdate: Record<string, unknown> = {}
      if (u.name !== undefined) dbUpdate.name = u.name
      if (u.relationship !== undefined) dbUpdate.relationship = u.relationship ?? null
      if (u.phone !== undefined) dbUpdate.phone = u.phone ?? null
      if (u.email !== undefined) dbUpdate.email = u.email ?? null
      if (u.isPrimary !== undefined) dbUpdate.is_primary = u.isPrimary
      if (u.notes !== undefined) dbUpdate.notes = u.notes ?? null
      if (Object.keys(dbUpdate).length > 0) {
        supabase.from('emergency_contacts').update(dbUpdate).eq('id', id).then(({ error }) => {
          if (error) console.error('DB updateEmergencyContact:', error.message)
        })
      }
    },
    removeEmergencyContact: (id) => {
      update('emergencyContacts', (p: EmergencyContact[]) => p.filter(c => c.id !== id))
      supabase.from('emergency_contacts').delete().eq('id', id).then(({ error }) => {
        if (error) console.error('DB removeEmergencyContact:', error.message)
      })
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [bucket, pid])

  return (
    <DataContext.Provider value={value}>
      {children}
    </DataContext.Provider>
  )
}

export const useData = () => useContext(DataContext)
export type { Guest }
