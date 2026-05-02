/**
 * Maps between TypeScript (camelCase) and Supabase (snake_case).
 * Each mapper has fromDb (row → type) and toDb (type → row).
 */

import type {
  Expense, Supplier, PurchaseApproval, CapexProject,
  SemaphoreArea, StaffMember, ScheduleEvent,
  MaintenanceTicket, InventoryItem, Delivery,
  PreventiveMaintenance, ShoppingItem,
  ChecklistTemplate, ChecklistItem, ChecklistExecution, ChecklistItemExecution,
  MonthlyBudget, BudgetCategory,
  ResidentPreferences, HouseholdDocument, Protocol, DailyMenu, MenuMeal,
  OccupancyLog, OccupancyStatus,
  AnnualBudget, AnnualCategoryCell, CapexProvision, ProtocolStep,
  DocumentCategory, DocumentAccess, ProtocolCategory,
  WellnessSession as WS, WellnessExercise as WX,
  GymEquipment as GE, GymEquipmentStatus as GES,
  WellnessAutomation as WA, WellnessAutomationType as WAT,
  WellnessAutomationLog as WAL,
  Notification as Notif, StaffPerformance as SP,
  MonthlyDigest as MD, MonthlyDigestHighlight as MDH,
  PerformanceLevel, Role as AppRole, StaffRole,
  StaffShift as SS, ShiftStatus, TimeClockEntry as TCE, TimeClockKind,
  StaffCertification as SC, EmergencyContact as EC,
  Hotel, RoomType, Room, RatePlan, Rate, HotelGuest,
  Reservation, ReservationItem, GuestStay, Folio, FolioItem,
  NightlyBreakdown,
  CancellationPolicy, PackageDeal, PromoCode,
  GroupBlock, GroupBlockRoom, CorporateAccount, CorporateInvoice, Contract,
  LostItem, LaundryOrder, LaundryItem,
} from './types'

// ─── Generic helpers ────────────────────────────────────────────────

type Row = Record<string, unknown>

function str(v: unknown, fallback = ''): string { return v != null ? String(v) : fallback }
function num(v: unknown, fallback = 0): number { return typeof v === 'number' ? v : Number(v) || fallback }
function date(v: unknown): Date { return v ? new Date(v as string) : new Date() }
function bool(v: unknown, fallback = false): boolean { return v != null ? Boolean(v) : fallback }
function arr(v: unknown): string[] { return Array.isArray(v) ? v.map(String) : [] }

// ─── Expense ────────────────────────────────────────────────────────

export const expenseMapper = {
  fromDb(r: Row): Expense {
    return {
      id: str(r.id), date: date(r.date), amount: num(r.amount),
      category: str(r.category), subcategory: str(r.subcategory) || undefined,
      supplierId: str(r.supplier_id) || undefined, supplierName: str(r.supplier_name) || undefined,
      description: str(r.description), receiptPhotoUrl: str(r.receipt_photo_url) || undefined,
      registeredBy: str(r.registered_by), status: str(r.status) as Expense['status'],
      approvedBy: str(r.approved_by) || undefined,
      expenseType: (str(r.expense_type) || 'opex') as Expense['expenseType'],
      capexProjectId: str(r.capex_project_id) || undefined,
      isGuestRelated: bool(r.is_guest_related),
      guestOccupancyId: str(r.guest_occupancy_id) || undefined,
    }
  },
  toDb(e: Expense, propertyId: string): Row {
    return {
      id: e.id, property_id: propertyId, date: e.date instanceof Date ? e.date.toISOString() : e.date,
      amount: e.amount, category: e.category, subcategory: e.subcategory || null,
      supplier_id: e.supplierId || null, supplier_name: e.supplierName || null,
      description: e.description, receipt_photo_url: e.receiptPhotoUrl || null,
      registered_by: e.registeredBy, status: e.status, approved_by: e.approvedBy || null,
      expense_type: e.expenseType || 'opex', capex_project_id: e.capexProjectId || null,
      is_guest_related: e.isGuestRelated || false, guest_occupancy_id: e.guestOccupancyId || null,
    }
  },
}

// ─── Supplier ───────────────────────────────────────────────────────

export const supplierMapper = {
  fromDb(r: Row): Supplier {
    return {
      id: str(r.id), name: str(r.name), serviceType: str(r.service_type),
      phone: str(r.phone), email: str(r.email) || undefined,
      rating: num(r.rating, 5), notes: str(r.notes) || undefined,
      totalSpent: num(r.total_spent), lastContact: r.last_contact ? date(r.last_contact) : undefined,
    }
  },
  toDb(s: Supplier, propertyId: string): Row {
    return {
      id: s.id, property_id: propertyId, name: s.name, service_type: s.serviceType,
      phone: s.phone, email: s.email || null, rating: s.rating,
      notes: s.notes || null, total_spent: s.totalSpent || 0,
      last_contact: s.lastContact ? new Date(s.lastContact).toISOString() : null,
    }
  },
}

// ─── Purchase Approval ──────────────────────────────────────────────

export const approvalMapper = {
  fromDb(r: Row): PurchaseApproval {
    return {
      id: str(r.id), item: str(r.item), amount: num(r.amount),
      category: str(r.category), supplierId: str(r.supplier_id) || undefined,
      supplierName: str(r.supplier_name) || undefined,
      justification: str(r.justification), requestedBy: str(r.requested_by),
      requestedAt: date(r.requested_at), status: str(r.status) as PurchaseApproval['status'],
      approvedBy: str(r.approved_by) || undefined,
      approverComment: str(r.approver_comment) || undefined,
      requestInfoComment: str(r.request_info_comment) || undefined,
      photoUrls: arr(r.photo_urls), projectedSavings: r.projected_savings ? num(r.projected_savings) : undefined,
      paybackMonths: r.payback_months ? num(r.payback_months) : undefined,
      expenseType: (str(r.expense_type) || 'opex') as PurchaseApproval['expenseType'],
      capexProjectId: str(r.capex_project_id) || undefined,
    }
  },
  toDb(a: PurchaseApproval, propertyId: string): Row {
    return {
      id: a.id, property_id: propertyId, item: a.item, amount: a.amount,
      category: a.category, supplier_id: a.supplierId || null,
      supplier_name: a.supplierName || null, justification: a.justification,
      requested_by: a.requestedBy,
      requested_at: a.requestedAt instanceof Date ? a.requestedAt.toISOString() : a.requestedAt,
      status: a.status, approved_by: a.approvedBy || null,
      approver_comment: a.approverComment || null,
      request_info_comment: a.requestInfoComment || null,
      photo_urls: a.photoUrls || [], projected_savings: a.projectedSavings ?? null,
      payback_months: a.paybackMonths ?? null,
      expense_type: a.expenseType || 'opex', capex_project_id: a.capexProjectId || null,
    }
  },
}

// ─── CAPEX Project ──────────────────────────────────────────────────

export const capexMapper = {
  fromDb(r: Row): CapexProject {
    return {
      id: str(r.id), propertyId: str(r.property_id), name: str(r.name),
      description: str(r.description), totalBudget: num(r.total_budget),
      startDate: date(r.start_date), expectedEndDate: date(r.expected_end_date),
      completedAt: r.completed_at ? date(r.completed_at) : undefined,
      status: str(r.status) as CapexProject['status'],
      businessCase: str(r.business_case), paybackMonths: r.payback_months ? num(r.payback_months) : undefined,
      proposedBy: str(r.proposed_by), approvedBy: str(r.approved_by) || undefined,
      photoUrls: arr(r.photo_urls), documentIds: arr(r.document_ids),
    }
  },
  toDb(c: CapexProject, propertyId: string): Row {
    return {
      id: c.id, property_id: propertyId, name: c.name, description: c.description,
      total_budget: c.totalBudget, start_date: new Date(c.startDate).toISOString(),
      expected_end_date: new Date(c.expectedEndDate).toISOString(),
      completed_at: c.completedAt ? new Date(c.completedAt).toISOString() : null,
      status: c.status, business_case: c.businessCase,
      payback_months: c.paybackMonths ?? null, proposed_by: c.proposedBy,
      approved_by: c.approvedBy || null, photo_urls: c.photoUrls || [],
      document_ids: c.documentIds || [],
    }
  },
}

// ─── Semaphore Area ─────────────────────────────────────────────────

export const semaphoreMapper = {
  fromDb(r: Row): SemaphoreArea {
    return {
      id: str(r.id), name: str(r.name), icon: str(r.icon),
      status: str(r.status) as SemaphoreArea['status'],
      summary: str(r.summary), details: arr(r.details),
    }
  },
  toDb(a: SemaphoreArea, propertyId: string): Row {
    return {
      id: a.id, property_id: propertyId,
      name: a.name, icon: a.icon, status: a.status,
      summary: a.summary, details: a.details || [],
    }
  },
}

// ─── Maintenance Ticket ─────────────────────────────────────────────

export const ticketMapper = {
  fromDb(r: Row): MaintenanceTicket {
    return {
      id: str(r.id), title: str(r.title), description: str(r.description),
      area: str(r.area), priority: str(r.priority) as MaintenanceTicket['priority'],
      status: str(r.status) as MaintenanceTicket['status'],
      photoUrl: str(r.photo_url), reportedBy: str(r.reported_by),
      reportedByName: str(r.reported_by_name),
      assignedTo: str(r.assigned_to) || undefined,
      supplierId: str(r.supplier_id) || undefined, supplierName: str(r.supplier_name) || undefined,
      createdAt: date(r.created_at), resolvedAt: r.resolved_at ? date(r.resolved_at) : undefined,
      resolutionPhotoUrl: str(r.resolution_photo_url) || undefined,
      resolutionNotes: str(r.resolution_notes) || undefined,
    }
  },
  toDb(t: MaintenanceTicket, propertyId: string): Row {
    return {
      id: t.id, property_id: propertyId, title: t.title, description: t.description,
      area: t.area, priority: t.priority, status: t.status,
      photo_url: t.photoUrl || '', reported_by: t.reportedBy,
      reported_by_name: t.reportedByName, assigned_to: t.assignedTo || null,
      supplier_id: t.supplierId || null, supplier_name: t.supplierName || null,
    }
  },
}

// ─── Inventory Item ─────────────────────────────────────────────────

export const inventoryMapper = {
  fromDb(r: Row): InventoryItem {
    return {
      id: str(r.id), name: str(r.name),
      category: str(r.category) as InventoryItem['category'],
      currentQuantity: num(r.current_quantity), minimumThreshold: num(r.minimum_threshold),
      unit: str(r.unit, 'unidade'), preferredBrand: str(r.preferred_brand) || undefined,
      lastRestocked: r.last_restocked ? date(r.last_restocked) : undefined,
      photoUrl: str(r.photo_url) || undefined,
      status: str(r.status) as InventoryItem['status'],
    }
  },
  toDb(i: InventoryItem, propertyId: string): Row {
    return {
      id: i.id, property_id: propertyId, name: i.name, category: i.category,
      current_quantity: i.currentQuantity, minimum_threshold: i.minimumThreshold,
      unit: i.unit, preferred_brand: i.preferredBrand || null, status: i.status,
    }
  },
}

// ─── Delivery ───────────────────────────────────────────────────────

export const deliveryMapper = {
  fromDb(r: Row): Delivery {
    return {
      id: str(r.id), trackingCode: str(r.tracking_code) || undefined,
      description: str(r.description),
      category: str(r.category) as Delivery['category'],
      carrier: str(r.carrier), status: str(r.status) as Delivery['status'],
      orderedAt: date(r.ordered_at),
      estimatedArrival: r.estimated_arrival ? date(r.estimated_arrival) : undefined,
      arrivedAt: r.arrived_at ? date(r.arrived_at) : undefined,
      receivedBy: str(r.received_by) || undefined,
      recipientId: str(r.recipient_id), recipientName: str(r.recipient_name),
      supplier: str(r.supplier) || undefined, notes: str(r.notes) || undefined,
      items: [], notifiedOwner: bool(r.notified_owner),
      storageLocation: str(r.storage_location) || undefined,
      photoUrl: str(r.photo_url) || undefined,
    }
  },
  toDb(d: Delivery, propertyId: string): Row {
    return {
      id: d.id, property_id: propertyId, tracking_code: d.trackingCode || null,
      description: d.description, category: d.category, carrier: d.carrier || '',
      status: d.status, ordered_at: new Date(d.orderedAt).toISOString(),
      estimated_arrival: d.estimatedArrival ? new Date(d.estimatedArrival).toISOString() : null,
      arrived_at: d.arrivedAt ? new Date(d.arrivedAt).toISOString() : null,
      received_by: d.receivedBy || null, recipient_id: d.recipientId,
      recipient_name: d.recipientName, supplier: d.supplier || null,
      notes: d.notes || null, notified_owner: d.notifiedOwner || false,
      storage_location: d.storageLocation || null, photo_url: d.photoUrl || null,
    }
  },
}

// ─── Schedule Event ─────────────────────────────────────────────────

export const eventMapper = {
  fromDb(r: Row): ScheduleEvent {
    return {
      id: str(r.id), title: str(r.title),
      type: str(r.type) as ScheduleEvent['type'],
      startTime: date(r.start_time), endTime: r.end_time ? date(r.end_time) : undefined,
      description: str(r.description) || undefined,
      guestCount: r.guest_count ? num(r.guest_count) : undefined,
      operationalImpact: arr(r.operational_impact),
      color: str(r.color) || undefined,
    }
  },
  toDb(e: ScheduleEvent, propertyId: string): Row {
    return {
      id: e.id, property_id: propertyId, title: e.title, type: e.type,
      start_time: new Date(e.startTime).toISOString(),
      end_time: e.endTime ? new Date(e.endTime).toISOString() : null,
      description: e.description || null, guest_count: e.guestCount ?? null,
      operational_impact: e.operationalImpact || [], color: e.color || null,
    }
  },
}

// ─── Preventive Maintenance ────────────────────────────────────────

export const preventiveMapper = {
  fromDb(r: Row): PreventiveMaintenance {
    return {
      id: str(r.id), name: str(r.name), area: str(r.area),
      frequencyDays: num(r.frequency_days),
      lastDone: r.last_done ? date(r.last_done) : undefined,
      nextDue: date(r.next_due),
      supplierId: str(r.supplier_id) || undefined,
      supplierName: str(r.supplier_name) || undefined,
      notes: str(r.notes) || undefined,
      type: str(r.type),
    }
  },
  toDb(pm: PreventiveMaintenance, propertyId: string): Row {
    return {
      id: pm.id, property_id: propertyId, name: pm.name, area: pm.area,
      frequency_days: pm.frequencyDays,
      last_done: pm.lastDone ? new Date(pm.lastDone).toISOString() : null,
      next_due: new Date(pm.nextDue).toISOString(),
      supplier_id: pm.supplierId || null, supplier_name: pm.supplierName || null,
      notes: pm.notes || null, type: pm.type,
    }
  },
}

// ─── Shopping Item ─────────────────────────────────────────────────

// ─── Guest ────────────────────────────────────────────────────────

export const guestMapper = {
  fromDb(r: Row) {
    return {
      id: str(r.id), name: str(r.name), type: str(r.type),
      arrival: str(r.arrival), departure: str(r.departure),
      restrictions: arr(r.restrictions), notes: str(r.notes),
      photoUrl: str(r.photo_url) || undefined,
    }
  },
  toDb(g: { id: string; name: string; type: string; arrival: string; departure: string; restrictions: string[]; notes: string; photoUrl?: string }, propertyId: string): Row {
    return {
      id: g.id, property_id: propertyId, name: g.name, type: g.type,
      arrival: g.arrival, departure: g.departure,
      restrictions: g.restrictions || [], notes: g.notes || '',
      photo_url: g.photoUrl || null,
    }
  },
}

export const shoppingItemMapper = {
  fromDb(r: Row): ShoppingItem {
    return {
      id: str(r.id), name: str(r.name), quantity: num(r.quantity),
      unit: str(r.unit, 'unidade'),
      store: str(r.store) || undefined,
      purchased: bool(r.purchased),
      price: r.price != null ? num(r.price) : undefined,
      category: str(r.category) || undefined,
    }
  },
  toDb(i: ShoppingItem, propertyId: string): Row {
    return {
      id: i.id, property_id: propertyId, name: i.name,
      quantity: i.quantity, unit: i.unit,
      store: i.store || null, purchased: i.purchased,
      price: i.price ?? null, category: i.category || null,
    }
  },
}

// ─── Staff (profiles + staff_members join) ──────────────────────────
// Staff data is split across two tables:
//   profiles       → id, name, email, phone, role, staff_role, active
//   staff_members  → id (FK), property_id, on_duty, tasks_today, tasks_completed
// fromDb expects a merged row (use the joined-select below). toDbProfile /
// toDbStaffMembers return the halves so callers can write each side.

export const staffMapper = {
  fromDb(profile: Row, staffRow: Row | null | undefined): StaffMember {
    return {
      id: str(profile.id),
      name: str(profile.name),
      email: str(profile.email),
      phone: str(profile.phone),
      role: str(profile.role) as StaffMember['role'],
      staffRole: profile.staff_role ? (str(profile.staff_role) as StaffMember['staffRole']) : undefined,
      avatar: str(profile.avatar) || undefined,
      active: bool(profile.active, true),
      onDuty: bool(staffRow?.on_duty, true),
      tasksToday: num(staffRow?.tasks_today),
      tasksCompleted: num(staffRow?.tasks_completed),
    }
  },
  /** Profile-side upsert payload. */
  toDbProfile(s: StaffMember, propertyId: string): Row {
    return {
      id: s.id, name: s.name, email: s.email, phone: s.phone,
      role: s.role, staff_role: s.staffRole ?? null,
      avatar: s.avatar ?? null, active: s.active,
      property_id: propertyId,
    }
  },
  /** staff_members-side upsert payload. */
  toDbStaffMembers(s: StaffMember, propertyId: string): Row {
    return {
      id: s.id, property_id: propertyId,
      on_duty: s.onDuty,
      tasks_today: s.tasksToday,
      tasks_completed: s.tasksCompleted,
    }
  },
}

// ─── Checklist Template + Items ─────────────────────────────────────

export const checklistItemMapper = {
  fromDb(r: Row): ChecklistItem {
    return {
      id: str(r.id), description: str(r.description),
      referencePhotoUrl: str(r.reference_photo_url) || undefined,
      required: bool(r.required),
      order: num(r.sort_order),
      notes: str(r.notes) || undefined,
      estimatedMinutes: r.estimated_minutes != null ? num(r.estimated_minutes) : undefined,
    }
  },
  toDb(i: ChecklistItem, templateId: string): Row {
    return {
      id: i.id, template_id: templateId,
      description: i.description,
      reference_photo_url: i.referencePhotoUrl ?? null,
      required: i.required,
      sort_order: i.order,
      notes: i.notes ?? null,
      estimated_minutes: i.estimatedMinutes ?? null,
    }
  },
}

export const checklistTemplateMapper = {
  fromDb(r: Row): ChecklistTemplate {
    return {
      id: str(r.id), name: str(r.name), area: str(r.area),
      recurrence: str(r.recurrence) as ChecklistTemplate['recurrence'],
      assignedToRole: r.assigned_to_role ? (str(r.assigned_to_role) as ChecklistTemplate['assignedToRole']) : undefined,
      estimatedMinutes: num(r.estimated_minutes),
      description: str(r.description) || undefined,
      items: Array.isArray(r.checklist_items)
        ? r.checklist_items.map((i) => checklistItemMapper.fromDb(i as Row)).sort((a, b) => a.order - b.order)
        : [],
    }
  },
  toDb(t: ChecklistTemplate, propertyId: string): Row {
    return {
      id: t.id, property_id: propertyId,
      name: t.name, area: t.area,
      recurrence: t.recurrence,
      assigned_to_role: t.assignedToRole ?? null,
      estimated_minutes: t.estimatedMinutes,
      description: t.description ?? null,
    }
  },
}

// ─── Checklist Execution + Item Executions ──────────────────────────

export const checklistItemExecutionMapper = {
  fromDb(r: Row): ChecklistItemExecution {
    return {
      itemId: str(r.item_id),
      completed: bool(r.completed),
      executionPhotoUrl: str(r.execution_photo_url) || undefined,
      completedAt: r.completed_at ? date(r.completed_at) : undefined,
      notes: str(r.notes) || undefined,
    }
  },
  toDb(ie: ChecklistItemExecution, executionId: string): Row {
    return {
      execution_id: executionId,
      item_id: ie.itemId,
      completed: ie.completed,
      execution_photo_url: ie.executionPhotoUrl ?? null,
      completed_at: ie.completedAt?.toISOString() ?? null,
      notes: ie.notes ?? null,
    }
  },
}

export const checklistExecutionMapper = {
  fromDb(r: Row, templateName?: string): ChecklistExecution {
    return {
      id: str(r.id),
      templateId: str(r.template_id),
      templateName: templateName || str(r.area),
      assignedTo: str(r.assigned_to),
      assignedToName: str(r.assigned_to_name),
      status: str(r.status) as ChecklistExecution['status'],
      dueDate: date(r.due_date),
      completedAt: r.completed_at ? date(r.completed_at) : undefined,
      area: str(r.area),
      completionPercentage: num(r.completion_percentage),
      items: Array.isArray(r.checklist_item_executions)
        ? r.checklist_item_executions.map((ie) => checklistItemExecutionMapper.fromDb(ie as Row))
        : [],
    }
  },
  toDb(e: ChecklistExecution, propertyId: string): Row {
    return {
      id: e.id, property_id: propertyId,
      template_id: e.templateId,
      assigned_to: e.assignedTo,
      assigned_to_name: e.assignedToName,
      status: e.status,
      due_date: e.dueDate.toISOString(),
      completed_at: e.completedAt?.toISOString() ?? null,
      area: e.area,
      completion_percentage: e.completionPercentage,
    }
  },
}

// ─── Monthly budget + categories ────────────────────────────────────

export const budgetCategoryMapper = {
  fromDb(r: Row): BudgetCategory {
    return {
      category: str(r.category),
      budgeted: num(r.budgeted),
      spent: num(r.spent),
    }
  },
  toDb(c: BudgetCategory, budgetId: string): Row {
    return {
      budget_id: budgetId, category: c.category,
      budgeted: c.budgeted, spent: c.spent,
    }
  },
}

export const monthlyBudgetMapper = {
  fromDb(r: Row, categories: BudgetCategory[] = []): MonthlyBudget {
    return {
      month: str(r.month),
      total: num(r.total),
      totalSpent: num(r.total_spent),
      categories,
    }
  },
  toDb(b: MonthlyBudget, propertyId: string): Row {
    return {
      property_id: propertyId, month: b.month,
      total: b.total, total_spent: b.totalSpent,
    }
  },
}

// ─── Monthly trend ──────────────────────────────────────────────────

export const monthlyTrendMapper = {
  fromDb(r: Row): { month: string; value: number } {
    return { month: str(r.month), value: num(r.value) }
  },
  toDb(t: { month: string; value: number }, propertyId: string): Row {
    return { property_id: propertyId, month: t.month, value: t.value }
  },
}

// ─── Resident preferences ──────────────────────────────────────────
// The detailed preferences tree is stored as JSONB to avoid churning
// the schema every time a new field is added.

export const preferencesMapper = {
  fromDb(r: Row): ResidentPreferences {
    const prefs = (r.preferences ?? {}) as Partial<ResidentPreferences>
    return {
      residentId: str(r.resident_id),
      residentName: str(r.resident_name),
      general: prefs.general ?? { favoriteDrinks: [], preferredWater: '', coffeePreference: '' },
      environment: prefs.environment ?? { idealTemperature: 22, preferredFragrance: '', lightingPreference: '' },
      bedroom: prefs.bedroom ?? { pillowType: '', sheetPreference: '', turndownNotes: '' },
      food: prefs.food ?? { restrictions: [], favorites: [], dislikes: [] },
      routine: prefs.routine ?? { wakeUpTime: '', morningRitual: '', nighttimeNotes: '' },
      arrivalProtocol: prefs.arrivalProtocol ?? [],
    }
  },
  toDb(p: ResidentPreferences, propertyId: string): Row {
    return {
      resident_id: p.residentId,
      resident_name: p.residentName,
      property_id: propertyId,
      preferences: {
        general: p.general,
        environment: p.environment,
        bedroom: p.bedroom,
        food: p.food,
        routine: p.routine,
        arrivalProtocol: p.arrivalProtocol,
      },
    }
  },
}

// ─── Household documents ───────────────────────────────────────────

export const documentMapper = {
  fromDb(r: Row): HouseholdDocument {
    return {
      id: str(r.id),
      title: str(r.title),
      category: str(r.category) as DocumentCategory,
      description: str(r.description) || undefined,
      fileName: str(r.file_name),
      fileType: str(r.file_type) as HouseholdDocument['fileType'],
      fileSize: str(r.file_size) || undefined,
      uploadedAt: date(r.uploaded_at),
      uploadedBy: str(r.uploaded_by),
      expiresAt: r.expires_at ? date(r.expires_at) : undefined,
      access: str(r.access) as DocumentAccess,
      linkedTo: Array.isArray(r.linked_to) ? (r.linked_to as HouseholdDocument['linkedTo']) : undefined,
      tags: arr(r.tags),
      starred: bool(r.starred),
      version: num(r.version, 1),
    }
  },
  toDb(d: HouseholdDocument, propertyId: string): Row {
    return {
      id: d.id, property_id: propertyId,
      title: d.title, category: d.category,
      description: d.description ?? null,
      file_name: d.fileName,
      file_type: d.fileType,
      file_size: d.fileSize ?? null,
      uploaded_at: d.uploadedAt.toISOString(),
      uploaded_by: d.uploadedBy,
      expires_at: d.expiresAt?.toISOString() ?? null,
      access: d.access,
      linked_to: d.linkedTo ?? null,
      tags: d.tags || [],
      starred: d.starred,
      version: d.version,
    }
  },
}

// ─── Protocols ─────────────────────────────────────────────────────

export const protocolMapper = {
  fromDb(r: Row): Protocol {
    const steps = Array.isArray(r.steps) ? (r.steps as ProtocolStep[]) : []
    return {
      id: str(r.id),
      title: str(r.title),
      category: str(r.category) as ProtocolCategory,
      description: str(r.description),
      steps,
      tags: arr(r.tags),
      priority: str(r.priority, 'standard') as Protocol['priority'],
      lastUpdated: date(r.last_updated),
      updatedBy: str(r.updated_by),
      version: num(r.version, 1),
    }
  },
  toDb(p: Protocol, propertyId: string): Row {
    return {
      id: p.id, property_id: propertyId,
      title: p.title, category: p.category,
      description: p.description ?? null,
      steps: p.steps,
      tags: p.tags || [],
      priority: p.priority,
      last_updated: p.lastUpdated.toISOString(),
      updated_by: p.updatedBy,
      version: p.version,
    }
  },
}

// ─── Daily menus ───────────────────────────────────────────────────

export const menuMapper = {
  fromDb(r: Row): DailyMenu {
    return {
      id: str(r.id),
      date: date(r.date),
      meals: Array.isArray(r.meals) ? (r.meals as MenuMeal[]) : [],
    }
  },
  toDb(m: DailyMenu, propertyId: string): Row {
    return {
      id: m.id, property_id: propertyId,
      date: m.date instanceof Date ? m.date.toISOString().slice(0, 10) : String(m.date),
      meals: m.meals,
    }
  },
}

// ─── Occupancy log ─────────────────────────────────────────────────

export const occupancyMapper = {
  fromDb(r: Row): OccupancyLog {
    return {
      id: str(r.id),
      propertyId: str(r.property_id),
      date: date(r.date),
      status: str(r.status) as OccupancyStatus,
      guestCount: r.guest_count != null ? num(r.guest_count) : undefined,
      notes: str(r.notes) || undefined,
    }
  },
  toDb(o: OccupancyLog, propertyId?: string): Row {
    return {
      id: o.id,
      property_id: propertyId ?? o.propertyId,
      date: o.date instanceof Date ? o.date.toISOString().slice(0, 10) : String(o.date),
      status: o.status,
      guest_count: o.guestCount ?? null,
      notes: o.notes ?? null,
    }
  },
}

// ─── Annual budget (parent + cells + capex provisions) ────────────

export const annualBudgetMapper = {
  /**
   * Assembles the hierarchy from three flat result sets.
   *   parent     → row from annual_budgets
   *   cellRows   → rows from annual_budget_cells (month + category + budgeted + spent?)
   *   provisions → rows from capex_provisions (month + capex_project_id + amount)
   */
  fromDb(
    parent: Row,
    cellRows: Row[] = [],
    provisions: Row[] = [],
  ): AnnualBudget {
    const monthMap = new Map<number, AnnualCategoryCell[]>()
    for (const c of cellRows) {
      const month = num(c.month)
      const list = monthMap.get(month) ?? []
      list.push({
        category: str(c.category),
        budgeted: num(c.budgeted),
        spent: num(c.spent),
      })
      monthMap.set(month, list)
    }
    return {
      id: str(parent.id),
      propertyId: str(parent.property_id),
      year: num(parent.year),
      status: str(parent.status, 'draft') as AnnualBudget['status'],
      proposedBy: str(parent.proposed_by),
      approvedBy: str(parent.approved_by) || undefined,
      notes: str(parent.notes) || undefined,
      months: Array.from({ length: 12 }, (_, i) => ({ month: i, categories: monthMap.get(i) ?? [] })),
      capexProvisions: provisions.map((p): CapexProvision => ({
        projectId: str(p.capex_project_id),
        month: num(p.month),
        amount: num(p.amount),
      })),
    }
  },
  toDbParent(a: AnnualBudget): Row {
    return {
      id: a.id, property_id: a.propertyId, year: a.year,
      status: a.status,
      proposed_by: a.proposedBy,
      approved_by: a.approvedBy ?? null,
      notes: a.notes ?? null,
      updated_at: new Date().toISOString(),
    }
  },
  /** Flatten months × categories into annual_budget_cells rows. */
  toDbCells(a: AnnualBudget): Row[] {
    const rows: Row[] = []
    for (const row of a.months) {
      for (const c of row.categories) {
        rows.push({
          annual_budget_id: a.id,
          month: row.month,
          category: c.category,
          budgeted: c.budgeted,
        })
      }
    }
    return rows
  },
  toDbProvisions(a: AnnualBudget): Row[] {
    return a.capexProvisions.map(p => ({
      annual_budget_id: a.id,
      capex_project_id: p.projectId,
      month: p.month,
      amount: p.amount,
    }))
  },
}

// ─── Wellness session ──────────────────────────────────────────────

export const wellnessSessionMapper = {
  fromDb(r: Row): WS {
    return {
      id: str(r.id),
      userId: str(r.user_id),
      userName: str(r.user_name),
      propertyId: str(r.property_id),
      startTime: date(r.start_time),
      endTime: date(r.end_time),
      durationMinutes: num(r.duration_minutes),
      caloriesBurned: num(r.calories_burned),
      moves: num(r.moves),
      exercises: Array.isArray(r.exercises) ? (r.exercises as WX[]) : [],
      equipmentUsed: arr(r.equipment_used),
      source: str(r.source, 'manual') as WS['source'],
      heartRateAvg: r.heart_rate_avg != null ? num(r.heart_rate_avg) : undefined,
      heartRateMax: r.heart_rate_max != null ? num(r.heart_rate_max) : undefined,
    }
  },
  toDb(s: WS, propertyId?: string): Row {
    return {
      id: s.id, property_id: propertyId ?? s.propertyId,
      user_id: s.userId, user_name: s.userName,
      start_time: s.startTime.toISOString(),
      end_time: s.endTime.toISOString(),
      duration_minutes: s.durationMinutes,
      calories_burned: s.caloriesBurned,
      moves: s.moves,
      heart_rate_avg: s.heartRateAvg ?? null,
      heart_rate_max: s.heartRateMax ?? null,
      equipment_used: s.equipmentUsed || [],
      exercises: s.exercises || [],
      source: s.source,
    }
  },
}

// ─── Gym equipment ─────────────────────────────────────────────────

export const gymEquipmentMapper = {
  fromDb(r: Row): GE {
    return {
      id: str(r.id),
      propertyId: str(r.property_id),
      name: str(r.name),
      model: str(r.model),
      area: str(r.area),
      totalHoursUsed: num(r.total_hours_used),
      lastUsed: r.last_used ? date(r.last_used) : undefined,
      maintenanceIntervalHours: num(r.maintenance_interval_hours, 200),
      nextMaintenanceDue: r.next_maintenance_due ? date(r.next_maintenance_due) : undefined,
      status: str(r.status, 'operational') as GES,
    }
  },
  toDb(e: GE, propertyId?: string): Row {
    return {
      id: e.id, property_id: propertyId ?? e.propertyId,
      name: e.name, model: e.model, area: e.area,
      total_hours_used: e.totalHoursUsed,
      last_used: e.lastUsed?.toISOString() ?? null,
      maintenance_interval_hours: e.maintenanceIntervalHours,
      next_maintenance_due: e.nextMaintenanceDue?.toISOString() ?? null,
      status: e.status,
    }
  },
}

// ─── Wellness automation + log ─────────────────────────────────────

export const wellnessAutomationMapper = {
  fromDb(r: Row): WA {
    return {
      id: str(r.id),
      propertyId: str(r.property_id),
      type: str(r.type) as WAT,
      enabled: bool(r.enabled, true),
      delayMinutes: num(r.delay_minutes),
      assignToRole: str(r.assign_to_role) as StaffRole,
      config: (r.config ?? {}) as Record<string, unknown>,
      description: str(r.description),
    }
  },
  toDb(a: WA, propertyId?: string): Row {
    return {
      id: a.id, property_id: propertyId ?? a.propertyId,
      type: a.type,
      enabled: a.enabled,
      delay_minutes: a.delayMinutes,
      assign_to_role: a.assignToRole,
      config: a.config,
      description: a.description,
    }
  },
}

export const wellnessAutomationLogMapper = {
  fromDb(r: Row): WAL {
    return {
      id: str(r.id),
      automationId: str(r.automation_id),
      automationType: str(r.automation_type) as WAT,
      triggeredAt: date(r.triggered_at),
      sessionId: str(r.session_id),
      assignedToName: str(r.assigned_to_name),
      description: str(r.description),
    }
  },
  toDb(log: WAL, propertyId: string): Row {
    return {
      automation_id: log.automationId,
      automation_type: log.automationType,
      session_id: log.sessionId || null,
      property_id: propertyId,
      assigned_to_name: log.assignedToName,
      description: log.description,
      triggered_at: log.triggeredAt.toISOString(),
    }
  },
}

// ─── Notification ──────────────────────────────────────────────────

export const notificationMapper = {
  fromDb(r: Row): Notif {
    const rawRecipient = r.recipient_role
    const recipientRole = Array.isArray(rawRecipient)
      ? (rawRecipient.map(String) as AppRole[])
      : (str(rawRecipient) as AppRole)
    return {
      id: str(r.id),
      type: str(r.type),
      title: str(r.title),
      message: str(r.message),
      recipientRole,
      recipientId: str(r.recipient_id) || undefined,
      read: bool(r.read),
      createdAt: date(r.created_at),
      actionUrl: str(r.action_url) || undefined,
      priority: str(r.priority, 'normal') as Notif['priority'],
      icon: str(r.icon) || undefined,
    }
  },
  toDb(n: Notif, propertyId: string): Row {
    const recipientArr = Array.isArray(n.recipientRole) ? n.recipientRole : [n.recipientRole]
    return {
      id: n.id, property_id: propertyId,
      type: n.type, title: n.title, message: n.message,
      recipient_role: recipientArr,
      recipient_id: n.recipientId || null,
      action_url: n.actionUrl || null,
      priority: n.priority,
      icon: n.icon || null,
      read: n.read,
      created_at: n.createdAt.toISOString(),
    }
  },
}

// ─── Staff performance ─────────────────────────────────────────────

export const staffPerformanceMapper = {
  fromDb(r: Row): SP {
    return {
      staffId: str(r.staff_id),
      currentScore: num(r.current_score),
      level: str(r.level, 'good') as PerformanceLevel,
      trend: num(r.trend),
      monthlyHistory: Array.isArray(r.monthly_history) ? (r.monthly_history as SP['monthlyHistory']) : [],
      recentReviews: Array.isArray(r.recent_reviews) ? (r.recent_reviews as SP['recentReviews']) : [],
      strengths: arr(r.strengths),
      improvements: arr(r.improvements),
      suggestion: (r.suggestion ?? undefined) as SP['suggestion'],
    }
  },
  toDb(p: SP, propertyId: string): Row {
    return {
      staff_id: p.staffId,
      property_id: propertyId,
      current_score: p.currentScore,
      level: p.level,
      trend: p.trend,
      monthly_history: p.monthlyHistory,
      recent_reviews: p.recentReviews,
      strengths: p.strengths || [],
      improvements: p.improvements || [],
      suggestion: p.suggestion ?? null,
      updated_at: new Date().toISOString(),
    }
  },
}

// ─── Monthly digest ────────────────────────────────────────────────

// ─── HR — D2 Phase 1 ────────────────────────────────────────────────

export const staffShiftMapper = {
  fromDb(r: Row): SS {
    return {
      id: str(r.id),
      propertyId: str(r.property_id),
      staffId: str(r.staff_id),
      startsAt: date(r.starts_at),
      endsAt: date(r.ends_at),
      role: str(r.role) || undefined,
      status: (str(r.status) || 'scheduled') as ShiftStatus,
      notes: str(r.notes) || undefined,
      createdBy: str(r.created_by) || undefined,
      createdAt: date(r.created_at),
      updatedAt: date(r.updated_at),
    }
  },
  toDb(s: SS, propertyId?: string): Row {
    return {
      id: s.id,
      property_id: propertyId ?? s.propertyId,
      staff_id: s.staffId,
      starts_at: s.startsAt.toISOString(),
      ends_at: s.endsAt.toISOString(),
      role: s.role ?? null,
      status: s.status,
      notes: s.notes ?? null,
      created_by: s.createdBy ?? null,
    }
  },
}

export const timeClockMapper = {
  fromDb(r: Row): TCE {
    return {
      id: str(r.id),
      propertyId: str(r.property_id),
      staffId: str(r.staff_id),
      kind: (str(r.kind) || 'clock_in') as TimeClockKind,
      at: date(r.at),
      note: str(r.note) || undefined,
      shiftId: str(r.shift_id) || undefined,
      geoLat: r.geo_lat != null ? num(r.geo_lat) : undefined,
      geoLng: r.geo_lng != null ? num(r.geo_lng) : undefined,
      createdAt: date(r.created_at),
    }
  },
  toDb(e: TCE, propertyId?: string): Row {
    return {
      id: e.id,
      property_id: propertyId ?? e.propertyId,
      staff_id: e.staffId,
      kind: e.kind,
      at: e.at.toISOString(),
      note: e.note ?? null,
      shift_id: e.shiftId ?? null,
      geo_lat: e.geoLat ?? null,
      geo_lng: e.geoLng ?? null,
    }
  },
}

export const certificationMapper = {
  fromDb(r: Row): SC {
    return {
      id: str(r.id),
      staffId: str(r.staff_id),
      name: str(r.name),
      issuer: str(r.issuer) || undefined,
      issuedAt: r.issued_at ? new Date(String(r.issued_at)) : undefined,
      expiresAt: r.expires_at ? new Date(String(r.expires_at)) : undefined,
      documentUrl: str(r.document_url) || undefined,
      category: str(r.category) || undefined,
      notes: str(r.notes) || undefined,
      createdAt: date(r.created_at),
      updatedAt: date(r.updated_at),
    }
  },
  toDb(c: SC): Row {
    return {
      id: c.id,
      staff_id: c.staffId,
      name: c.name,
      issuer: c.issuer ?? null,
      // Dates stored as `date` (YYYY-MM-DD, no time component)
      issued_at: c.issuedAt ? c.issuedAt.toISOString().slice(0, 10) : null,
      expires_at: c.expiresAt ? c.expiresAt.toISOString().slice(0, 10) : null,
      document_url: c.documentUrl ?? null,
      category: c.category ?? null,
      notes: c.notes ?? null,
    }
  },
}

export const emergencyContactMapper = {
  fromDb(r: Row): EC {
    return {
      id: str(r.id),
      staffId: str(r.staff_id),
      name: str(r.name),
      relationship: str(r.relationship) || undefined,
      phone: str(r.phone) || undefined,
      email: str(r.email) || undefined,
      isPrimary: bool(r.is_primary),
      notes: str(r.notes) || undefined,
      createdAt: date(r.created_at),
      updatedAt: date(r.updated_at),
    }
  },
  toDb(c: EC): Row {
    return {
      id: c.id,
      staff_id: c.staffId,
      name: c.name,
      relationship: c.relationship ?? null,
      phone: c.phone ?? null,
      email: c.email ?? null,
      is_primary: c.isPrimary,
      notes: c.notes ?? null,
    }
  },
}

export const monthlyDigestMapper = {
  fromDb(r: Row): MD {
    return {
      id: str(r.id),
      propertyId: str(r.property_id),
      month: str(r.month),
      generatedAt: date(r.generated_at),
      totalSpent: num(r.total_spent),
      budgetUsagePct: num(r.budget_usage_pct),
      opex: num(r.opex),
      capex: num(r.capex),
      highlights: Array.isArray(r.highlights) ? (r.highlights as MDH[]) : [],
    }
  },
  toDb(d: MD, propertyId?: string): Row {
    return {
      id: d.id, property_id: propertyId ?? d.propertyId,
      month: d.month,
      total_spent: d.totalSpent,
      budget_usage_pct: d.budgetUsagePct,
      opex: d.opex,
      capex: d.capex,
      highlights: d.highlights || [],
      generated_at: d.generatedAt.toISOString(),
    }
  },
}

// ─── PMS Core (migration 028) ───────────────────────────────────────
// Helpers specific to PMS date handling. `date` columns (no time)
// round-trip as 'YYYY-MM-DD'; `timestamptz` uses full ISO.

function optDate(v: unknown): Date | undefined {
  return v ? new Date(v as string) : undefined
}
function dateOnly(d: Date): string {
  // Build YYYY-MM-DD from local calendar fields so check-in/out don't
  // drift across timezones. `.toISOString().slice(0, 10)` would shift a
  // São Paulo 00:00 date to the UTC day before.
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export const hotelMapper = {
  fromDb(r: Row): Hotel {
    return {
      propertyId: str(r.property_id),
      legalName: str(r.legal_name) || undefined,
      tradeName: str(r.trade_name) || undefined,
      cnpj: str(r.cnpj) || undefined,
      cadasturCode: str(r.cadastur_code) || undefined,
      starRating: r.star_rating != null ? num(r.star_rating) : undefined,
      totalRooms: num(r.total_rooms),
      defaultCheckInTime: str(r.default_check_in_time, '15:00'),
      defaultCheckOutTime: str(r.default_check_out_time, '11:00'),
      timezone: str(r.timezone, 'America/Sao_Paulo'),
      currency: str(r.currency, 'BRL'),
      taxRegime: (r.tax_regime ? str(r.tax_regime) : undefined) as Hotel['taxRegime'],
      nfseMunicipalityCode: str(r.nfse_municipality_code) || undefined,
      pmsSystemId: str(r.pms_system_id) || undefined,
      createdAt: date(r.created_at),
      updatedAt: date(r.updated_at),
    }
  },
  toDb(h: Hotel): Row {
    return {
      property_id: h.propertyId,
      legal_name: h.legalName ?? null,
      trade_name: h.tradeName ?? null,
      cnpj: h.cnpj ?? null,
      cadastur_code: h.cadasturCode ?? null,
      star_rating: h.starRating ?? null,
      total_rooms: h.totalRooms,
      default_check_in_time: h.defaultCheckInTime,
      default_check_out_time: h.defaultCheckOutTime,
      timezone: h.timezone,
      currency: h.currency,
      tax_regime: h.taxRegime ?? null,
      nfse_municipality_code: h.nfseMunicipalityCode ?? null,
      pms_system_id: h.pmsSystemId ?? null,
    }
  },
}

export const roomTypeMapper = {
  fromDb(r: Row): RoomType {
    return {
      id: str(r.id),
      propertyId: str(r.property_id),
      code: str(r.code),
      name: str(r.name),
      description: str(r.description) || undefined,
      maxOccupancy: num(r.max_occupancy, 2),
      maxAdults: num(r.max_adults, 2),
      maxChildren: num(r.max_children, 0),
      baseSizeSqm: r.base_size_sqm != null ? num(r.base_size_sqm) : undefined,
      defaultPrice: r.default_price != null ? num(r.default_price) : undefined,
      amenities: arr(r.amenities),
      photoUrls: arr(r.photo_urls),
      active: bool(r.active, true),
      displayOrder: num(r.display_order),
      createdAt: date(r.created_at),
      updatedAt: date(r.updated_at),
    }
  },
  toDb(t: RoomType, propertyId?: string): Row {
    return {
      id: t.id,
      property_id: propertyId ?? t.propertyId,
      code: t.code,
      name: t.name,
      description: t.description ?? null,
      max_occupancy: t.maxOccupancy,
      max_adults: t.maxAdults,
      max_children: t.maxChildren,
      base_size_sqm: t.baseSizeSqm ?? null,
      default_price: t.defaultPrice ?? null,
      amenities: t.amenities,
      photo_urls: t.photoUrls,
      active: t.active,
      display_order: t.displayOrder,
    }
  },
}

export const roomMapper = {
  fromDb(r: Row): Room {
    return {
      id: str(r.id),
      propertyId: str(r.property_id),
      roomTypeId: str(r.room_type_id),
      number: str(r.number),
      floor: str(r.floor) || undefined,
      status: str(r.status, 'available') as Room['status'],
      housekeepingStatus: str(r.housekeeping_status, 'clean') as Room['housekeepingStatus'],
      active: bool(r.active, true),
      notes: str(r.notes) || undefined,
      lastCleanedAt: optDate(r.last_cleaned_at),
      lastInspectedAt: optDate(r.last_inspected_at),
      createdAt: date(r.created_at),
      updatedAt: date(r.updated_at),
    }
  },
  toDb(m: Room, propertyId?: string): Row {
    return {
      id: m.id,
      property_id: propertyId ?? m.propertyId,
      room_type_id: m.roomTypeId,
      number: m.number,
      floor: m.floor ?? null,
      status: m.status,
      housekeeping_status: m.housekeepingStatus,
      active: m.active,
      notes: m.notes ?? null,
      last_cleaned_at: m.lastCleanedAt ? m.lastCleanedAt.toISOString() : null,
      last_inspected_at: m.lastInspectedAt ? m.lastInspectedAt.toISOString() : null,
    }
  },
}

export const ratePlanMapper = {
  fromDb(r: Row): RatePlan {
    return {
      id: str(r.id),
      propertyId: str(r.property_id),
      code: str(r.code),
      name: str(r.name),
      description: str(r.description) || undefined,
      mealPlan: str(r.meal_plan, 'ep') as RatePlan['mealPlan'],
      refundable: bool(r.refundable, true),
      minLos: num(r.min_los, 1),
      maxLos: r.max_los != null ? num(r.max_los) : undefined,
      advancePurchaseDays: num(r.advance_purchase_days),
      maxAdvancePurchaseDays: r.max_advance_purchase_days != null ? num(r.max_advance_purchase_days) : undefined,
      cancellationPolicyId: str(r.cancellation_policy_id) || undefined,
      breakfastPrice: r.breakfast_price != null ? num(r.breakfast_price) : undefined,
      closedToArrival: bool(r.closed_to_arrival, false),
      closedToDeparture: bool(r.closed_to_departure, false),
      currency: str(r.currency, 'BRL'),
      active: bool(r.active, true),
      validFrom: optDate(r.valid_from),
      validTo: optDate(r.valid_to),
      displayOrder: num(r.display_order),
      createdAt: date(r.created_at),
      updatedAt: date(r.updated_at),
    }
  },
  toDb(p: RatePlan, propertyId?: string): Row {
    return {
      id: p.id,
      property_id: propertyId ?? p.propertyId,
      code: p.code,
      name: p.name,
      description: p.description ?? null,
      meal_plan: p.mealPlan,
      refundable: p.refundable,
      min_los: p.minLos,
      max_los: p.maxLos ?? null,
      advance_purchase_days: p.advancePurchaseDays,
      max_advance_purchase_days: p.maxAdvancePurchaseDays ?? null,
      cancellation_policy_id: p.cancellationPolicyId ?? null,
      breakfast_price: p.breakfastPrice ?? null,
      closed_to_arrival: p.closedToArrival,
      closed_to_departure: p.closedToDeparture,
      currency: p.currency,
      active: p.active,
      valid_from: p.validFrom ? dateOnly(p.validFrom) : null,
      valid_to: p.validTo ? dateOnly(p.validTo) : null,
      display_order: p.displayOrder,
    }
  },
}

export const rateMapper = {
  fromDb(r: Row): Rate {
    return {
      id: str(r.id),
      propertyId: str(r.property_id),
      ratePlanId: str(r.rate_plan_id),
      roomTypeId: str(r.room_type_id),
      date: date(r.date),
      price: num(r.price),
      allotment: r.allotment != null ? num(r.allotment) : undefined,
      minLosOverride: r.min_los_override != null ? num(r.min_los_override) : undefined,
      maxLosOverride: r.max_los_override != null ? num(r.max_los_override) : undefined,
      stopSell: bool(r.stop_sell),
      closedToArrival: bool(r.closed_to_arrival),
      closedToDeparture: bool(r.closed_to_departure),
      updatedAt: date(r.updated_at),
    }
  },
  toDb(r: Rate, propertyId?: string): Row {
    return {
      id: r.id,
      property_id: propertyId ?? r.propertyId,
      rate_plan_id: r.ratePlanId,
      room_type_id: r.roomTypeId,
      date: dateOnly(r.date),
      price: r.price,
      allotment: r.allotment ?? null,
      min_los_override: r.minLosOverride ?? null,
      max_los_override: r.maxLosOverride ?? null,
      stop_sell: r.stopSell,
      closed_to_arrival: r.closedToArrival,
      closed_to_departure: r.closedToDeparture,
    }
  },
}

export const hotelGuestMapper = {
  fromDb(r: Row): HotelGuest {
    return {
      id: str(r.id),
      propertyId: str(r.property_id),
      fullName: str(r.full_name),
      documentType: (r.document_type ? str(r.document_type) : undefined) as HotelGuest['documentType'],
      documentNumber: str(r.document_number) || undefined,
      documentCountry: str(r.document_country, 'BR'),
      dateOfBirth: optDate(r.date_of_birth),
      nationality: str(r.nationality) || undefined,
      gender: (r.gender ? str(r.gender) : undefined) as HotelGuest['gender'],
      email: str(r.email) || undefined,
      phone: str(r.phone) || undefined,
      addressLine1: str(r.address_line1) || undefined,
      addressLine2: str(r.address_line2) || undefined,
      city: str(r.city) || undefined,
      state: str(r.state) || undefined,
      country: str(r.country, 'BR'),
      zipCode: str(r.zip_code) || undefined,
      marketingOptIn: bool(r.marketing_opt_in),
      fnrhSent: bool(r.fnrh_sent),
      fnrhSentAt: optDate(r.fnrh_sent_at),
      fnrhReference: str(r.fnrh_reference) || undefined,
      notes: str(r.notes) || undefined,
      // Sprint 9 — classification
      guestCategory: (str(r.guest_category) || undefined) as HotelGuest['guestCategory'],
      isHabitue: bool(r.is_habitue),
      habitueSince: optDate(r.habitue_since),
      habitueNotes: str(r.habitue_notes) || undefined,
      isIncognito: bool(r.is_incognito),
      tags: Array.isArray(r.tags) ? (r.tags as string[]) : [],
      photoUrl: str(r.photo_url) || undefined,
      profession: str(r.profession) || undefined,
      createdAt: date(r.created_at),
      updatedAt: date(r.updated_at),
    }
  },
  toDb(g: HotelGuest, propertyId?: string): Row {
    return {
      id: g.id,
      property_id: propertyId ?? g.propertyId,
      full_name: g.fullName,
      document_type: g.documentType ?? null,
      document_number: g.documentNumber ?? null,
      document_country: g.documentCountry,
      date_of_birth: g.dateOfBirth ? dateOnly(g.dateOfBirth) : null,
      nationality: g.nationality ?? null,
      gender: g.gender ?? null,
      email: g.email ?? null,
      phone: g.phone ?? null,
      address_line1: g.addressLine1 ?? null,
      address_line2: g.addressLine2 ?? null,
      city: g.city ?? null,
      state: g.state ?? null,
      country: g.country,
      zip_code: g.zipCode ?? null,
      marketing_opt_in: g.marketingOptIn,
      fnrh_sent: g.fnrhSent,
      fnrh_sent_at: g.fnrhSentAt ? g.fnrhSentAt.toISOString() : null,
      fnrh_reference: g.fnrhReference ?? null,
      notes: g.notes ?? null,
      guest_category: g.guestCategory ?? 'particular',
      is_habitue: g.isHabitue,
      habitue_since: g.habitueSince ? g.habitueSince.toISOString() : null,
      habitue_notes: g.habitueNotes ?? null,
      is_incognito: g.isIncognito,
      tags: g.tags ?? [],
      photo_url: g.photoUrl ?? null,
      profession: g.profession ?? null,
    }
  },
}

export const reservationMapper = {
  fromDb(r: Row): Reservation {
    return {
      id: str(r.id),
      propertyId: str(r.property_id),
      confirmationCode: str(r.confirmation_code),
      channel: str(r.channel, 'direct') as Reservation['channel'],
      externalRef: str(r.external_ref) || undefined,
      status: str(r.status, 'tentative') as Reservation['status'],
      primaryGuestId: str(r.primary_guest_id) || undefined,
      checkInDate: date(r.check_in_date),
      checkOutDate: date(r.check_out_date),
      nights: num(r.nights),
      adults: num(r.adults, 1),
      children: num(r.children, 0),
      currency: str(r.currency, 'BRL'),
      subtotalAmount: num(r.subtotal_amount),
      taxAmount: num(r.tax_amount),
      extrasAmount: num(r.extras_amount),
      discountAmount: num(r.discount_amount),
      totalAmount: num(r.total_amount),
      paymentStatus: str(r.payment_status, 'unpaid') as Reservation['paymentStatus'],
      arrivalTimeEstimate: str(r.arrival_time_estimate) || undefined,
      specialRequests: str(r.special_requests) || undefined,
      internalNotes: str(r.internal_notes) || undefined,
      sourceMetadata: (r.source_metadata && typeof r.source_metadata === 'object')
        ? (r.source_metadata as Record<string, unknown>) : {},
      createdAt: date(r.created_at),
      confirmedAt: optDate(r.confirmed_at),
      checkedInAt: optDate(r.checked_in_at),
      checkedOutAt: optDate(r.checked_out_at),
      cancelledAt: optDate(r.cancelled_at),
      cancelledReason: str(r.cancelled_reason) || undefined,
      // Sprint 9 — confidential rate
      confidentialRate: bool(r.confidential_rate),
      rateOwner: str(r.rate_owner) || undefined,
      // Sprint 12 — source detalhado + promo + pacote
      sourceCategory: (str(r.source_category) || undefined) as Reservation['sourceCategory'],
      sourceSubcategory: str(r.source_subcategory) || undefined,
      commissionPct: r.commission_pct != null ? num(r.commission_pct) : undefined,
      commissionAmount: r.commission_amount != null ? num(r.commission_amount) : undefined,
      promoCodeId: str(r.promo_code_id) || undefined,
      packageDealId: str(r.package_deal_id) || undefined,
      cancellationPolicySnapshot: (r.cancellation_policy_snapshot && typeof r.cancellation_policy_snapshot === 'object')
        ? (r.cancellation_policy_snapshot as Record<string, unknown>) : undefined,
      updatedAt: date(r.updated_at),
    }
  },
  toDb(v: Reservation, propertyId?: string): Row {
    return {
      id: v.id,
      property_id: propertyId ?? v.propertyId,
      confirmation_code: v.confirmationCode,
      channel: v.channel,
      external_ref: v.externalRef ?? null,
      status: v.status,
      primary_guest_id: v.primaryGuestId ?? null,
      check_in_date: dateOnly(v.checkInDate),
      check_out_date: dateOnly(v.checkOutDate),
      nights: v.nights,
      adults: v.adults,
      children: v.children,
      currency: v.currency,
      subtotal_amount: v.subtotalAmount,
      tax_amount: v.taxAmount,
      extras_amount: v.extrasAmount,
      discount_amount: v.discountAmount,
      total_amount: v.totalAmount,
      payment_status: v.paymentStatus,
      arrival_time_estimate: v.arrivalTimeEstimate ?? null,
      special_requests: v.specialRequests ?? null,
      internal_notes: v.internalNotes ?? null,
      source_metadata: v.sourceMetadata ?? {},
      confirmed_at: v.confirmedAt ? v.confirmedAt.toISOString() : null,
      checked_in_at: v.checkedInAt ? v.checkedInAt.toISOString() : null,
      checked_out_at: v.checkedOutAt ? v.checkedOutAt.toISOString() : null,
      cancelled_at: v.cancelledAt ? v.cancelledAt.toISOString() : null,
      cancelled_reason: v.cancelledReason ?? null,
      source_category: v.sourceCategory ?? null,
      source_subcategory: v.sourceSubcategory ?? null,
      commission_pct: v.commissionPct ?? null,
      commission_amount: v.commissionAmount ?? null,
      promo_code_id: v.promoCodeId ?? null,
      package_deal_id: v.packageDealId ?? null,
      cancellation_policy_snapshot: v.cancellationPolicySnapshot ?? null,
    }
  },
}

export const reservationItemMapper = {
  fromDb(r: Row): ReservationItem {
    return {
      id: str(r.id),
      reservationId: str(r.reservation_id),
      propertyId: str(r.property_id),
      roomTypeId: str(r.room_type_id),
      roomId: str(r.room_id) || undefined,
      ratePlanId: str(r.rate_plan_id) || undefined,
      checkInDate: date(r.check_in_date),
      checkOutDate: date(r.check_out_date),
      nights: num(r.nights),
      adults: num(r.adults, 1),
      children: num(r.children, 0),
      rateAmount: num(r.rate_amount),
      taxAmount: num(r.tax_amount),
      extrasAmount: num(r.extras_amount),
      discountAmount: num(r.discount_amount),
      totalAmount: num(r.total_amount),
      nightlyBreakdown: Array.isArray(r.nightly_breakdown)
        ? (r.nightly_breakdown as NightlyBreakdown[]) : [],
      status: str(r.status, 'pending') as ReservationItem['status'],
      createdAt: date(r.created_at),
      updatedAt: date(r.updated_at),
    }
  },
  toDb(i: ReservationItem, propertyId?: string): Row {
    return {
      id: i.id,
      reservation_id: i.reservationId,
      property_id: propertyId ?? i.propertyId,
      room_type_id: i.roomTypeId,
      room_id: i.roomId ?? null,
      rate_plan_id: i.ratePlanId ?? null,
      check_in_date: dateOnly(i.checkInDate),
      check_out_date: dateOnly(i.checkOutDate),
      nights: i.nights,
      adults: i.adults,
      children: i.children,
      rate_amount: i.rateAmount,
      tax_amount: i.taxAmount,
      extras_amount: i.extrasAmount,
      discount_amount: i.discountAmount,
      total_amount: i.totalAmount,
      nightly_breakdown: i.nightlyBreakdown ?? [],
      status: i.status,
    }
  },
}

export const guestStayMapper = {
  fromDb(r: Row): GuestStay {
    return {
      id: str(r.id),
      hotelGuestId: str(r.hotel_guest_id),
      reservationItemId: str(r.reservation_item_id),
      propertyId: str(r.property_id),
      isPrimary: bool(r.is_primary),
      actualCheckInAt: optDate(r.actual_check_in_at),
      actualCheckOutAt: optDate(r.actual_check_out_at),
      createdAt: date(r.created_at),
      updatedAt: date(r.updated_at),
    }
  },
  toDb(s: GuestStay, propertyId?: string): Row {
    return {
      id: s.id,
      hotel_guest_id: s.hotelGuestId,
      reservation_item_id: s.reservationItemId,
      property_id: propertyId ?? s.propertyId,
      is_primary: s.isPrimary,
      actual_check_in_at: s.actualCheckInAt ? s.actualCheckInAt.toISOString() : null,
      actual_check_out_at: s.actualCheckOutAt ? s.actualCheckOutAt.toISOString() : null,
    }
  },
}

export const folioMapper = {
  fromDb(r: Row): Folio {
    return {
      id: str(r.id),
      propertyId: str(r.property_id),
      reservationId: str(r.reservation_id),
      reservationItemId: str(r.reservation_item_id) || undefined,
      primaryGuestId: str(r.primary_guest_id) || undefined,
      status: str(r.status, 'open') as Folio['status'],
      currency: str(r.currency, 'BRL'),
      totalCharges: num(r.total_charges),
      totalPayments: num(r.total_payments),
      balance: num(r.balance),
      openedAt: date(r.opened_at),
      closedAt: optDate(r.closed_at),
      settledAt: optDate(r.settled_at),
      notes: str(r.notes) || undefined,
      proformaSentAt: optDate(r.proforma_sent_at),
      proformaSentTo: str(r.proforma_sent_to) || undefined,
      proformaMethod: (str(r.proforma_method) || undefined) as Folio['proformaMethod'],
      createdAt: date(r.created_at),
      updatedAt: date(r.updated_at),
    }
  },
  toDb(f: Folio, propertyId?: string): Row {
    return {
      id: f.id,
      property_id: propertyId ?? f.propertyId,
      reservation_id: f.reservationId,
      reservation_item_id: f.reservationItemId ?? null,
      primary_guest_id: f.primaryGuestId ?? null,
      status: f.status,
      currency: f.currency,
      total_charges: f.totalCharges,
      total_payments: f.totalPayments,
      balance: f.balance,
      opened_at: f.openedAt.toISOString(),
      closed_at: f.closedAt ? f.closedAt.toISOString() : null,
      settled_at: f.settledAt ? f.settledAt.toISOString() : null,
      notes: f.notes ?? null,
    }
  },
}

export const folioItemMapper = {
  fromDb(r: Row): FolioItem {
    return {
      id: str(r.id),
      folioId: str(r.folio_id),
      propertyId: str(r.property_id),
      kind: str(r.kind) as FolioItem['kind'],
      postedAt: date(r.posted_at),
      description: str(r.description),
      quantity: num(r.quantity, 1),
      unitPrice: num(r.unit_price),
      amount: num(r.amount),
      taxAmount: num(r.tax_amount),
      taxRate: r.tax_rate != null ? num(r.tax_rate) : undefined,
      paymentMethod: (r.payment_method ? str(r.payment_method) : undefined) as FolioItem['paymentMethod'],
      reference: str(r.reference) || undefined,
      fiscalStatus: str(r.fiscal_status, 'not_applicable') as FolioItem['fiscalStatus'],
      fiscalDocumentRef: str(r.fiscal_document_ref) || undefined,
      postedBy: str(r.posted_by) || undefined,
      metadata: (r.metadata && typeof r.metadata === 'object' && !Array.isArray(r.metadata))
        ? (r.metadata as Record<string, unknown>) : {},
      createdAt: date(r.created_at),
    }
  },
  toDb(i: FolioItem, propertyId?: string): Row {
    return {
      id: i.id,
      folio_id: i.folioId,
      property_id: propertyId ?? i.propertyId,
      kind: i.kind,
      posted_at: i.postedAt.toISOString(),
      description: i.description,
      quantity: i.quantity,
      unit_price: i.unitPrice,
      amount: i.amount,
      tax_amount: i.taxAmount,
      tax_rate: i.taxRate ?? null,
      payment_method: i.paymentMethod ?? null,
      reference: i.reference ?? null,
      fiscal_status: i.fiscalStatus,
      fiscal_document_ref: i.fiscalDocumentRef ?? null,
      posted_by: i.postedBy ?? null,
      metadata: i.metadata ?? {},
    }
  },
}

// ─── Sprint 13: Group blocks & Corporate ───────────────────────────────

export const groupBlockMapper = {
  fromDb(r: Row): GroupBlock {
    return {
      id: str(r.id),
      propertyId: str(r.property_id),
      code: str(r.code),
      name: str(r.name),
      description: str(r.description) || undefined,
      blockStartDate: date(r.block_start_date),
      blockEndDate: date(r.block_end_date),
      cutoffDate: optDate(r.cutoff_date),
      kind: str(r.kind, 'other') as GroupBlock['kind'],
      billingMode: str(r.billing_mode, 'master') as GroupBlock['billingMode'],
      masterGuestId: str(r.master_guest_id) || undefined,
      masterCorporateAccountId: str(r.master_corporate_account_id) || undefined,
      masterFolioId: str(r.master_folio_id) || undefined,
      contractRate: r.contract_rate != null ? num(r.contract_rate) : undefined,
      ratePlanId: str(r.rate_plan_id) || undefined,
      status: str(r.status, 'tentative') as GroupBlock['status'],
      totalRooms: num(r.total_rooms),
      totalNights: num(r.total_nights),
      expectedGuests: num(r.expected_guests),
      internalNotes: str(r.internal_notes) || undefined,
      createdAt: date(r.created_at),
      createdBy: str(r.created_by) || undefined,
      confirmedAt: optDate(r.confirmed_at),
      cancelledAt: optDate(r.cancelled_at),
      cancelledReason: str(r.cancelled_reason) || undefined,
      updatedAt: date(r.updated_at),
    }
  },
}

export const groupBlockRoomMapper = {
  fromDb(r: Row): GroupBlockRoom {
    return {
      id: str(r.id),
      groupBlockId: str(r.group_block_id),
      propertyId: str(r.property_id),
      roomTypeId: str(r.room_type_id),
      roomsCount: num(r.rooms_count),
      roomsPickedUp: num(r.rooms_picked_up, 0),
      rateAmount: r.rate_amount != null ? num(r.rate_amount) : undefined,
      notes: str(r.notes) || undefined,
      createdAt: date(r.created_at),
    }
  },
}

export const corporateAccountMapper = {
  fromDb(r: Row): CorporateAccount {
    return {
      id: str(r.id),
      propertyId: str(r.property_id),
      code: str(r.code),
      legalName: str(r.legal_name),
      tradeName: str(r.trade_name) || undefined,
      cnpj: str(r.cnpj) || undefined,
      contactName: str(r.contact_name) || undefined,
      contactEmail: str(r.contact_email) || undefined,
      contactPhone: str(r.contact_phone) || undefined,
      addressLine1: str(r.address_line1) || undefined,
      addressLine2: str(r.address_line2) || undefined,
      city: str(r.city) || undefined,
      state: str(r.state) || undefined,
      zipCode: str(r.zip_code) || undefined,
      country: str(r.country, 'BR'),
      paymentTermsDays: num(r.payment_terms_days, 30),
      creditLimit: r.credit_limit != null ? num(r.credit_limit) : undefined,
      currentBalance: num(r.current_balance, 0),
      defaultContractId: str(r.default_contract_id) || undefined,
      notes: str(r.notes) || undefined,
      active: bool(r.active, true),
      createdAt: date(r.created_at),
      updatedAt: date(r.updated_at),
    }
  },
  toDb(a: CorporateAccount, propertyId?: string): Row {
    return {
      id: a.id,
      property_id: propertyId ?? a.propertyId,
      code: a.code,
      legal_name: a.legalName,
      trade_name: a.tradeName ?? null,
      cnpj: a.cnpj ?? null,
      contact_name: a.contactName ?? null,
      contact_email: a.contactEmail ?? null,
      contact_phone: a.contactPhone ?? null,
      address_line1: a.addressLine1 ?? null,
      address_line2: a.addressLine2 ?? null,
      city: a.city ?? null,
      state: a.state ?? null,
      zip_code: a.zipCode ?? null,
      country: a.country,
      payment_terms_days: a.paymentTermsDays,
      credit_limit: a.creditLimit ?? null,
      current_balance: a.currentBalance,
      default_contract_id: a.defaultContractId ?? null,
      notes: a.notes ?? null,
      active: a.active,
    }
  },
}

export const corporateInvoiceMapper = {
  fromDb(r: Row): CorporateInvoice {
    return {
      id: str(r.id),
      propertyId: str(r.property_id),
      corporateAccountId: str(r.corporate_account_id),
      invoiceNumber: str(r.invoice_number),
      periodStart: date(r.period_start),
      periodEnd: date(r.period_end),
      issuedAt: date(r.issued_at),
      dueDate: optDate(r.due_date),
      totalAmount: num(r.total_amount),
      paidAmount: num(r.paid_amount, 0),
      status: str(r.status, 'open') as CorporateInvoice['status'],
      reservationIds: Array.isArray(r.reservation_ids) ? r.reservation_ids as string[] : [],
      notes: str(r.notes) || undefined,
      pdfUrl: str(r.pdf_url) || undefined,
      createdAt: date(r.created_at),
      updatedAt: date(r.updated_at),
    }
  },
}

export const contractMapper = {
  fromDb(r: Row): Contract {
    return {
      id: str(r.id),
      propertyId: str(r.property_id),
      corporateAccountId: str(r.corporate_account_id) || undefined,
      code: str(r.code),
      name: str(r.name),
      description: str(r.description) || undefined,
      validFrom: date(r.valid_from),
      validTo: date(r.valid_to),
      rateType: str(r.rate_type, 'flat') as Contract['rateType'],
      rateValue: num(r.rate_value),
      applicableRoomTypeIds: Array.isArray(r.applicable_room_type_ids) ? r.applicable_room_type_ids as string[] : undefined,
      applicableRatePlanIds: Array.isArray(r.applicable_rate_plan_ids) ? r.applicable_rate_plan_ids as string[] : undefined,
      minNights: r.min_nights != null ? num(r.min_nights) : undefined,
      commissionPct: num(r.commission_pct, 0),
      isNonRefundable: bool(r.is_non_refundable, false),
      cancellationPolicyId: str(r.cancellation_policy_id) || undefined,
      minimumRoomNightsYear: r.minimum_room_nights_year != null ? num(r.minimum_room_nights_year) : undefined,
      active: bool(r.active, true),
      pdfUrl: str(r.pdf_url) || undefined,
      signedAt: optDate(r.signed_at),
      createdAt: date(r.created_at),
      updatedAt: date(r.updated_at),
    }
  },
  toDb(c: Contract, propertyId?: string): Row {
    return {
      id: c.id,
      property_id: propertyId ?? c.propertyId,
      corporate_account_id: c.corporateAccountId ?? null,
      code: c.code,
      name: c.name,
      description: c.description ?? null,
      valid_from: dateOnly(c.validFrom),
      valid_to: dateOnly(c.validTo),
      rate_type: c.rateType,
      rate_value: c.rateValue,
      applicable_room_type_ids: c.applicableRoomTypeIds ?? null,
      applicable_rate_plan_ids: c.applicableRatePlanIds ?? null,
      min_nights: c.minNights ?? null,
      commission_pct: c.commissionPct,
      is_non_refundable: c.isNonRefundable,
      cancellation_policy_id: c.cancellationPolicyId ?? null,
      minimum_room_nights_year: c.minimumRoomNightsYear ?? null,
      active: c.active,
      pdf_url: c.pdfUrl ?? null,
      signed_at: c.signedAt ? c.signedAt.toISOString() : null,
    }
  },
}

// ─── Sprint 14: Housekeeping operations ───────────────────────────────

export const lostItemMapper = {
  fromDb(r: Row): LostItem {
    return {
      id: str(r.id),
      propertyId: str(r.property_id),
      foundAtRoomId: str(r.found_at_room_id) || undefined,
      foundLocation: str(r.found_location) || undefined,
      foundAt: date(r.found_at),
      foundBy: str(r.found_by) || undefined,
      category: str(r.category, 'other') as LostItem['category'],
      description: str(r.description),
      photos: Array.isArray(r.photos) ? r.photos as string[] : [],
      status: str(r.status, 'found') as LostItem['status'],
      guestId: str(r.guest_id) || undefined,
      reservationId: str(r.reservation_id) || undefined,
      claimedAt: optDate(r.claimed_at),
      claimedByName: str(r.claimed_by_name) || undefined,
      claimedByDocument: str(r.claimed_by_document) || undefined,
      claimedNotes: str(r.claimed_notes) || undefined,
      shippedAt: optDate(r.shipped_at),
      shippingTracking: str(r.shipping_tracking) || undefined,
      shippingCost: r.shipping_cost != null ? num(r.shipping_cost) : undefined,
      disposedAt: optDate(r.disposed_at),
      disposedReason: str(r.disposed_reason) || undefined,
      notes: str(r.notes) || undefined,
      createdAt: date(r.created_at),
      updatedAt: date(r.updated_at),
    }
  },
  toDb(it: LostItem, propertyId?: string): Row {
    return {
      id: it.id,
      property_id: propertyId ?? it.propertyId,
      found_at_room_id: it.foundAtRoomId ?? null,
      found_location: it.foundLocation ?? null,
      found_at: it.foundAt.toISOString(),
      found_by: it.foundBy ?? null,
      category: it.category,
      description: it.description,
      photos: it.photos,
      status: it.status,
      guest_id: it.guestId ?? null,
      reservation_id: it.reservationId ?? null,
      notes: it.notes ?? null,
    }
  },
}

export const laundryOrderMapper = {
  fromDb(r: Row): LaundryOrder {
    return {
      id: str(r.id),
      propertyId: str(r.property_id),
      kind: str(r.kind, 'guest') as LaundryOrder['kind'],
      roomId: str(r.room_id) || undefined,
      reservationId: str(r.reservation_id) || undefined,
      guestId: str(r.guest_id) || undefined,
      laundryVendor: str(r.laundry_vendor, 'in_house') as LaundryOrder['laundryVendor'],
      externalVendorName: str(r.external_vendor_name) || undefined,
      status: str(r.status, 'queued') as LaundryOrder['status'],
      totalPieces: num(r.total_pieces, 0),
      totalAmount: num(r.total_amount, 0),
      chargeToFolio: bool(r.charge_to_folio, false),
      folioId: str(r.folio_id) || undefined,
      requestedAt: date(r.requested_at),
      collectedAt: optDate(r.collected_at),
      expectedDelivery: optDate(r.expected_delivery),
      deliveredAt: optDate(r.delivered_at),
      requestedBy: str(r.requested_by) || undefined,
      collectedBy: str(r.collected_by) || undefined,
      deliveredBy: str(r.delivered_by) || undefined,
      notes: str(r.notes) || undefined,
      createdAt: date(r.created_at),
      updatedAt: date(r.updated_at),
    }
  },
}

export const laundryItemMapper = {
  fromDb(r: Row): LaundryItem {
    return {
      id: str(r.id),
      laundryOrderId: str(r.laundry_order_id),
      propertyId: str(r.property_id),
      description: str(r.description),
      quantity: num(r.quantity),
      unitPrice: r.unit_price != null ? num(r.unit_price) : undefined,
      totalPrice: r.total_price != null ? num(r.total_price) : undefined,
      notes: str(r.notes) || undefined,
      createdAt: date(r.created_at),
    }
  },
}

// ─── Sprint 12: Pricing avançado ─────────────────────────────────────

export const cancellationPolicyMapper = {
  fromDb(r: Row): CancellationPolicy {
    return {
      id: str(r.id),
      propertyId: str(r.property_id),
      code: str(r.code),
      name: str(r.name),
      description: str(r.description) || undefined,
      freeUntilHours: num(r.free_until_hours, 48),
      lateCancelFeePct: num(r.late_cancel_fee_pct, 100),
      noShowFeePct: num(r.no_show_fee_pct, 100),
      earlyCheckoutFeePct: num(r.early_checkout_fee_pct, 0),
      allowModification: bool(r.allow_modification, true),
      modificationUntilHours: num(r.modification_until_hours, 24),
      active: bool(r.active, true),
      isDefault: bool(r.is_default, false),
      createdAt: date(r.created_at),
      updatedAt: date(r.updated_at),
    }
  },
  toDb(p: CancellationPolicy, propertyId?: string): Row {
    return {
      id: p.id,
      property_id: propertyId ?? p.propertyId,
      code: p.code,
      name: p.name,
      description: p.description ?? null,
      free_until_hours: p.freeUntilHours,
      late_cancel_fee_pct: p.lateCancelFeePct,
      no_show_fee_pct: p.noShowFeePct,
      early_checkout_fee_pct: p.earlyCheckoutFeePct,
      allow_modification: p.allowModification,
      modification_until_hours: p.modificationUntilHours,
      active: p.active,
      is_default: p.isDefault,
    }
  },
}

export const packageDealMapper = {
  fromDb(r: Row): PackageDeal {
    return {
      id: str(r.id),
      propertyId: str(r.property_id),
      code: str(r.code),
      name: str(r.name),
      description: str(r.description) || undefined,
      minNights: num(r.min_nights, 2),
      maxNights: r.max_nights != null ? num(r.max_nights) : undefined,
      discountType: str(r.discount_type, 'percent') as PackageDeal['discountType'],
      discountValue: num(r.discount_value),
      includesBreakfast: bool(r.includes_breakfast, false),
      includesParking: bool(r.includes_parking, false),
      includesLateCheckout: bool(r.includes_late_checkout, false),
      validFrom: optDate(r.valid_from),
      validTo: optDate(r.valid_to),
      applicableRatePlanIds: Array.isArray(r.applicable_rate_plan_ids) ? r.applicable_rate_plan_ids as string[] : undefined,
      autoApply: bool(r.auto_apply, true),
      active: bool(r.active, true),
      createdAt: date(r.created_at),
      updatedAt: date(r.updated_at),
    }
  },
  toDb(p: PackageDeal, propertyId?: string): Row {
    return {
      id: p.id,
      property_id: propertyId ?? p.propertyId,
      code: p.code,
      name: p.name,
      description: p.description ?? null,
      min_nights: p.minNights,
      max_nights: p.maxNights ?? null,
      discount_type: p.discountType,
      discount_value: p.discountValue,
      includes_breakfast: p.includesBreakfast,
      includes_parking: p.includesParking,
      includes_late_checkout: p.includesLateCheckout,
      valid_from: p.validFrom ? dateOnly(p.validFrom) : null,
      valid_to: p.validTo ? dateOnly(p.validTo) : null,
      applicable_rate_plan_ids: p.applicableRatePlanIds ?? null,
      auto_apply: p.autoApply,
      active: p.active,
    }
  },
}

export const promoCodeMapper = {
  fromDb(r: Row): PromoCode {
    return {
      id: str(r.id),
      propertyId: str(r.property_id),
      code: str(r.code),
      name: str(r.name),
      description: str(r.description) || undefined,
      discountType: str(r.discount_type, 'percent') as PromoCode['discountType'],
      discountValue: num(r.discount_value),
      validFrom: optDate(r.valid_from),
      validTo: optDate(r.valid_to),
      maxUses: r.max_uses != null ? num(r.max_uses) : undefined,
      currentUses: num(r.current_uses, 0),
      minTotalAmount: r.min_total_amount != null ? num(r.min_total_amount) : undefined,
      minNights: r.min_nights != null ? num(r.min_nights) : undefined,
      applicableRatePlanIds: Array.isArray(r.applicable_rate_plan_ids) ? r.applicable_rate_plan_ids as string[] : undefined,
      applicableChannels: Array.isArray(r.applicable_channels) ? r.applicable_channels as string[] : undefined,
      active: bool(r.active, true),
      createdAt: date(r.created_at),
      updatedAt: date(r.updated_at),
    }
  },
  toDb(p: PromoCode, propertyId?: string): Row {
    return {
      id: p.id,
      property_id: propertyId ?? p.propertyId,
      code: p.code.toUpperCase(),
      name: p.name,
      description: p.description ?? null,
      discount_type: p.discountType,
      discount_value: p.discountValue,
      valid_from: p.validFrom ? dateOnly(p.validFrom) : null,
      valid_to: p.validTo ? dateOnly(p.validTo) : null,
      max_uses: p.maxUses ?? null,
      current_uses: p.currentUses,
      min_total_amount: p.minTotalAmount ?? null,
      min_nights: p.minNights ?? null,
      applicable_rate_plan_ids: p.applicableRatePlanIds ?? null,
      applicable_channels: p.applicableChannels ?? null,
      active: p.active,
    }
  },
}
