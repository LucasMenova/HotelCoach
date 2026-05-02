export type Role = 'owner' | 'manager' | 'staff' | 'guest';
export type StaffRole = 'housekeeper' | 'chef' | 'gardener' | 'pool_tech' | 'security' | 'driver' | 'maintenance' | 'general';
export type StatusColor = 'green' | 'yellow' | 'red';
export type Priority = 'low' | 'medium' | 'high' | 'urgent';

export interface User {
  id: string;
  name: string;
  role: Role;
  staffRole?: StaffRole;
  email: string;
  phone: string;
  avatar?: string;
  active: boolean;
}

export interface ChecklistItem {
  id: string;
  description: string;
  referencePhotoUrl?: string;
  required: boolean;
  order: number;
  notes?: string;
  estimatedMinutes?: number;
}

export interface ChecklistTemplate {
  id: string;
  name: string;
  area: string;
  recurrence: 'daily' | 'weekly' | 'monthly' | 'event' | 'manual';
  items: ChecklistItem[];
  assignedToRole?: StaffRole;
  assignedToUser?: string;
  estimatedMinutes: number;
  description?: string;
}

export interface ChecklistItemExecution {
  itemId: string;
  completed: boolean;
  executionPhotoUrl?: string;
  completedAt?: Date;
  notes?: string;
}

export interface ChecklistExecution {
  id: string;
  templateId: string;
  templateName: string;
  assignedTo: string;
  assignedToName: string;
  status: 'pending' | 'in_progress' | 'completed' | 'overdue';
  dueDate: Date;
  completedAt?: Date;
  items: ChecklistItemExecution[];
  area: string;
  completionPercentage: number;
}

export interface MaintenanceTicket {
  id: string;
  title: string;
  description: string;
  area: string;
  priority: Priority;
  status: 'open' | 'in_progress' | 'resolved';
  photoUrl: string;
  reportedBy: string;
  reportedByName: string;
  assignedTo?: string;
  supplierId?: string;
  supplierName?: string;
  createdAt: Date;
  resolvedAt?: Date;
  resolutionPhotoUrl?: string;
  resolutionNotes?: string;
}

export interface PreventiveMaintenance {
  id: string;
  name: string;
  area: string;
  frequencyDays: number;
  lastDone?: Date;
  nextDue: Date;
  supplierId?: string;
  supplierName?: string;
  notes?: string;
  type: string;
}

export interface InventoryItem {
  id: string;
  name: string;
  category: 'food' | 'beverage' | 'cleaning' | 'amenities' | 'pool' | 'garden' | 'other';
  currentQuantity: number;
  minimumThreshold: number;
  unit: string;
  preferredBrand?: string;
  lastRestocked?: Date;
  photoUrl?: string;
  status: 'ok' | 'low' | 'critical';
}

export interface MenuMeal {
  type: 'breakfast' | 'lunch' | 'snack' | 'dinner';
  dishes: string[];
  dietaryTags: string[];
  guestCount?: number;
  notes?: string;
}

export interface DailyMenu {
  id: string;
  date: Date;
  meals: MenuMeal[];
}

export interface ShoppingItem {
  id: string;
  name: string;
  quantity: number;
  unit: string;
  store?: string;
  purchased: boolean;
  price?: number;
  category?: string;
}

export interface ShoppingList {
  id: string;
  createdAt: Date;
  status: 'active' | 'completed';
  items: ShoppingItem[];
  totalEstimate?: number;
}

export interface ResidentPreferences {
  residentId: string;
  residentName: string;
  general: {
    favoriteDrinks: string[];
    preferredWater: string;
    coffeePreference: string;
  };
  environment: {
    idealTemperature: number;
    preferredFragrance: string;
    lightingPreference: string;
  };
  bedroom: {
    pillowType: string;
    sheetPreference: string;
    turndownNotes: string;
  };
  food: {
    restrictions: string[];
    favorites: string[];
    dislikes: string[];
  };
  routine: {
    wakeUpTime: string;
    morningRitual: string;
    nighttimeNotes: string;
  };
  arrivalProtocol: string[];
}

export type ExpenseType = 'opex' | 'capex';

export interface Expense {
  id: string;
  date: Date;
  amount: number;
  category: string;
  subcategory?: string;
  supplierId?: string;
  supplierName?: string;
  description: string;
  receiptPhotoUrl?: string;
  registeredBy: string;
  status: 'registered' | 'pending_approval' | 'approved' | 'rejected';
  approvedBy?: string;
  expenseType: ExpenseType;
  capexProjectId?: string;
  isGuestRelated?: boolean;
  guestOccupancyId?: string;
}

export type CapexStatus = 'proposed' | 'approved' | 'in_progress' | 'completed' | 'cancelled';

export type OccupancyStatus = 'occupied' | 'empty' | 'partial';

export interface OccupancyLog {
  id: string;
  propertyId: string;
  date: Date;
  status: OccupancyStatus;
  guestCount?: number;
  notes?: string;
}

export interface AnnualCategoryCell {
  category: string;
  budgeted: number;
  spent: number;
}

export interface AnnualMonthRow {
  month: number; // 0-11
  categories: AnnualCategoryCell[];
}

export type AnnualBudgetStatus = 'draft' | 'pending_approval' | 'approved';

export interface CapexProvision {
  projectId: string;
  month: number; // 0-11
  amount: number;
}

export interface AnnualBudget {
  id: string;
  propertyId: string;
  year: number;
  status: AnnualBudgetStatus;
  months: AnnualMonthRow[];
  capexProvisions: CapexProvision[];
  proposedBy: string;
  approvedBy?: string;
  notes?: string;
}

export interface MonthlyDigestHighlight {
  type: 'saving' | 'overrun' | 'capex_milestone';
  title: string;
  amount?: number;
  context?: string;
}

export interface MonthlyDigest {
  id: string;
  propertyId: string;
  month: string; // "2026-03"
  generatedAt: Date;
  totalSpent: number;
  budgetUsagePct: number;
  opex: number;
  capex: number;
  highlights: MonthlyDigestHighlight[];
}

export type DeviationSeverity = 'info' | 'warning' | 'critical';

export interface DeviationAlert {
  id: string;
  rule: 'utilities_spike' | 'category_overrun' | 'supplier_overcharge';
  severity: DeviationSeverity;
  title: string;
  detail: string;
  amount?: number;
  actionHref?: string;
}

export interface CapexProject {
  id: string;
  propertyId: string;
  name: string;
  description: string;
  totalBudget: number;
  startDate: Date;
  expectedEndDate: Date;
  completedAt?: Date;
  status: CapexStatus;
  businessCase: string;
  paybackMonths?: number;
  proposedBy: string;
  approvedBy?: string;
  photoUrls: string[];
  documentIds: string[];
}

export interface BudgetCategory {
  category: string;
  budgeted: number;
  spent: number;
}

export interface MonthlyBudget {
  month: string;
  categories: BudgetCategory[];
  total: number;
  totalSpent: number;
}

export interface PurchaseApproval {
  id: string;
  item: string;
  amount: number;
  category: string;
  supplierId?: string;
  supplierName?: string;
  justification: string;
  requestedBy: string;
  requestedAt: Date;
  status: 'pending' | 'approved' | 'rejected' | 'info_requested';
  approvedBy?: string;
  approverComment?: string;
  requestInfoComment?: string;
  photoUrls?: string[];
  projectedSavings?: number;
  paybackMonths?: number;
  expenseType?: ExpenseType;
  capexProjectId?: string;
}

export interface Supplier {
  id: string;
  name: string;
  serviceType: string;
  phone: string;
  email?: string;
  rating: number;
  notes?: string;
  totalSpent?: number;
  lastContact?: Date;
}

export interface ScheduleEvent {
  id: string;
  title: string;
  type: 'meal' | 'arrival' | 'departure' | 'event' | 'maintenance' | 'wellness' | 'visit';
  startTime: Date;
  endTime?: Date;
  description?: string;
  guestCount?: number;
  operationalImpact?: string[];
  linkedChecklists?: string[];
  color?: string;
}

export interface Notification {
  id: string;
  type: string;
  title: string;
  message: string;
  recipientRole: Role | Role[];
  recipientId?: string;
  read: boolean;
  createdAt: Date;
  actionUrl?: string;
  priority: 'normal' | 'high' | 'critical';
  icon?: string;
}

export interface SemaphoreArea {
  id: string;
  name: string;
  icon: string;
  status: StatusColor;
  summary: string;
  details?: string[];
}

export interface StaffMember extends User {
  onDuty: boolean;
  tasksToday: number;
  tasksCompleted: number;
}

// ─── Performance ─────────────────────────────────────────────────────────────

export type PerformanceLevel = 'excellent' | 'good' | 'watch' | 'critical';

export interface TaskReview {
  taskId: string;
  taskName: string;
  staffId: string;
  rating: number; // 1-5
  photoApproved: boolean;
  reviewedAt: Date;
  reviewerNotes?: string;
}

export interface MonthlyPerformance {
  month: string; // e.g. "2026-03"
  score: number; // 0-100
  tasksCompleted: number;
  tasksAssigned: number;
  avgRating: number; // 1-5
  reviewCount: number;
  onTimePercentage: number;
  photoApprovalRate: number;
}

export interface StaffPerformance {
  staffId: string;
  currentScore: number; // 0-100
  level: PerformanceLevel;
  trend: number; // positive = improving, negative = declining
  monthlyHistory: MonthlyPerformance[];
  recentReviews: TaskReview[];
  strengths: string[];
  improvements: string[];
  suggestion?: {
    type: 'reward' | 'training' | 'warning' | 'replacement';
    message: string;
  };
}

export type DeliveryStatus = 'ordered' | 'shipped' | 'in_transit' | 'arrived' | 'delivered' | 'received' | 'returned';

// ─── HR — D2 Phase 1 (migration 027) ─────────────────────────────────

export type ShiftStatus = 'scheduled' | 'confirmed' | 'completed' | 'no_show' | 'cancelled'

export interface StaffShift {
  id: string
  propertyId: string
  staffId: string
  startsAt: Date
  endsAt: Date
  role?: string
  status: ShiftStatus
  notes?: string
  createdBy?: string
  createdAt: Date
  updatedAt: Date
}

export type TimeClockKind = 'clock_in' | 'clock_out'

export interface TimeClockEntry {
  id: string
  propertyId: string
  staffId: string
  kind: TimeClockKind
  at: Date
  note?: string
  shiftId?: string
  geoLat?: number
  geoLng?: number
  createdAt: Date
}

export interface StaffCertification {
  id: string
  staffId: string
  name: string
  issuer?: string
  issuedAt?: Date
  expiresAt?: Date
  documentUrl?: string
  category?: string
  notes?: string
  createdAt: Date
  updatedAt: Date
}

export interface EmergencyContact {
  id: string
  staffId: string
  name: string
  relationship?: string
  phone?: string
  email?: string
  isPrimary: boolean
  notes?: string
  createdAt: Date
  updatedAt: Date
}
export type DeliveryCategory =
  | 'personal' | 'household' | 'food' | 'beverage' | 'amenities'
  | 'maintenance' | 'luxury' | 'medical' | 'other';

export interface Delivery {
  id: string;
  trackingCode?: string;
  description: string;
  category: DeliveryCategory;
  carrier: string;
  status: DeliveryStatus;
  orderedAt: Date;
  estimatedArrival?: Date;
  arrivedAt?: Date;
  receivedBy?: string;
  recipientId: string;
  recipientName: string;
  supplier?: string;
  notes?: string;
  items: DeliveryItem[];
  notifiedOwner: boolean;
  storageLocation?: string;
  photoUrl?: string;
}

export interface DeliveryItem {
  name: string;
  quantity: number;
  unit?: string;
}

// ─── House Manual / Protocols ────────────────────────────────────────────────

export type ProtocolCategory =
  | 'daily_operations' | 'housekeeping' | 'culinary' | 'security'
  | 'property' | 'staff' | 'emergency' | 'inventory'
  | 'clothing_valet' | 'entertaining' | 'technology' | 'vehicles';

// ─── Properties ──────────────────────────────────────────────────────────────

export interface Property {
  id: string;
  name: string;
  location: string;
  type: 'primary' | 'vacation' | 'ranch' | 'apartment';
  photoUrl: string;
  bedrooms: number;
  bathrooms: number;
  sqMeters: number;
  acquired?: string;
  status: 'active' | 'closed' | 'maintenance';
}

// ─── Documents ───────────────────────────────────────────────────────────────

export type DocumentCategory =
  | 'contracts' | 'insurance' | 'tax' | 'property' | 'staff_hr'
  | 'warranties' | 'vehicles' | 'medical' | 'nda' | 'receipts' | 'other';

export type DocumentAccess = 'owner_only' | 'manager' | 'all_staff' | 'specific';

export interface HouseholdDocument {
  id: string;
  title: string;
  category: DocumentCategory;
  description?: string;
  fileName: string;
  fileType: 'pdf' | 'image' | 'doc' | 'spreadsheet' | 'other';
  fileSize?: string;
  uploadedAt: Date;
  uploadedBy: string;
  expiresAt?: Date;
  access: DocumentAccess;
  linkedTo?: { type: 'staff' | 'supplier' | 'property' | 'resident'; id: string; name: string }[];
  tags: string[];
  starred: boolean;
  version: number;
}

export interface ProtocolStep {
  order: number;
  instruction: string;
  notes?: string;
  assignedRole?: string;
  photoUrl?: string;
  critical?: boolean;
}

export interface Protocol {
  id: string;
  title: string;
  category: ProtocolCategory;
  description: string;
  steps: ProtocolStep[];
  linkedStaff?: string[];
  linkedSuppliers?: string[];
  linkedChecklists?: string[];
  tags: string[];
  lastUpdated: Date;
  updatedBy: string;
  version: number;
  priority: 'standard' | 'important' | 'critical';
}

// ─── Wellness / Technogym ────────────────────────────────────────────────────

export interface WellnessExercise {
  name: string;
  equipment?: string;
  sets?: number;
  reps?: number;
  weight?: number;
  duration?: number;
  calories?: number;
  distance?: number;
}

export interface WellnessSession {
  id: string;
  userId: string;
  userName: string;
  propertyId: string;
  startTime: Date;
  endTime: Date;
  durationMinutes: number;
  caloriesBurned: number;
  moves: number;
  exercises: WellnessExercise[];
  equipmentUsed: string[];
  source: 'technogym' | 'apple_health' | 'garmin' | 'whoop' | 'manual';
  heartRateAvg?: number;
  heartRateMax?: number;
}

export type GymEquipmentStatus = 'operational' | 'maintenance_due' | 'maintenance_scheduled' | 'offline';

export interface GymEquipment {
  id: string;
  propertyId: string;
  name: string;
  model: string;
  area: string;
  totalHoursUsed: number;
  lastUsed?: Date;
  maintenanceIntervalHours: number;
  nextMaintenanceDue?: Date;
  status: GymEquipmentStatus;
}

export type WellnessAutomationType = 'post_workout_cleanup' | 'heavy_workout_nutrition' | 'equipment_cleaning' | 'guest_workout_protocol' | 'idle_deep_clean';

export interface WellnessAutomation {
  id: string;
  propertyId: string;
  type: WellnessAutomationType;
  enabled: boolean;
  delayMinutes: number;
  assignToRole: StaffRole;
  config: Record<string, unknown>;
  description: string;
}

export interface WellnessAutomationLog {
  id: string;
  automationId: string;
  automationType: WellnessAutomationType;
  triggeredAt: Date;
  sessionId: string;
  assignedToName: string;
  description: string;
}

// ─── PMS Core — DOMUS (migration 028) ────────────────────────────────

export type TaxRegime = 'mei' | 'simples_nacional' | 'lucro_presumido' | 'lucro_real';

export interface Hotel {
  propertyId: string;
  legalName?: string;
  tradeName?: string;
  cnpj?: string;
  cadasturCode?: string;
  starRating?: number;
  totalRooms: number;
  defaultCheckInTime: string;   // 'HH:MM' or 'HH:MM:SS'
  defaultCheckOutTime: string;
  timezone: string;
  currency: string;
  taxRegime?: TaxRegime;
  nfseMunicipalityCode?: string;
  pmsSystemId?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface RoomType {
  id: string;
  propertyId: string;
  code: string;
  name: string;
  description?: string;
  maxOccupancy: number;
  maxAdults: number;
  maxChildren: number;
  baseSizeSqm?: number;
  defaultPrice?: number;
  amenities: string[];
  photoUrls: string[];
  active: boolean;
  displayOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

export type RoomStatus = 'available' | 'occupied' | 'reserved' | 'cleaning' | 'maintenance' | 'out_of_order';
export type HousekeepingStatus = 'clean' | 'dirty' | 'inspected' | 'out_of_service';

export interface Room {
  id: string;
  propertyId: string;
  roomTypeId: string;
  number: string;
  floor?: string;
  status: RoomStatus;
  housekeepingStatus: HousekeepingStatus;
  active: boolean;
  notes?: string;
  lastCleanedAt?: Date;
  lastInspectedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type MealPlan = 'ep' | 'cp' | 'ap' | 'map' | 'ai';

export interface RatePlan {
  id: string;
  propertyId: string;
  code: string;
  name: string;
  description?: string;
  mealPlan: MealPlan;
  refundable: boolean;
  minLos: number;
  maxLos?: number;
  advancePurchaseDays: number;
  /** Sprint 12: antecedência máxima (rate só vendável até X dias antes). */
  maxAdvancePurchaseDays?: number;
  /** Sprint 12: política de cancelamento ligada (FK). */
  cancellationPolicyId?: string;
  /** Sprint 12: preço café da manhã extra quando meal_plan='ep'. */
  breakfastPrice?: number;
  /** Sprint 12: bloqueio chegada/partida no plano. */
  closedToArrival: boolean;
  closedToDeparture: boolean;
  currency: string;
  active: boolean;
  validFrom?: Date;
  validTo?: Date;
  displayOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

// ─── Sprint 12: Pricing avançado ─────────────────────────────────────

export interface CancellationPolicy {
  id: string;
  propertyId: string;
  code: string;
  name: string;
  description?: string;
  freeUntilHours: number;
  lateCancelFeePct: number;
  noShowFeePct: number;
  earlyCheckoutFeePct: number;
  allowModification: boolean;
  modificationUntilHours: number;
  active: boolean;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type PackageDiscountType = 'percent' | 'fixed' | 'free_nights';

export interface PackageDeal {
  id: string;
  propertyId: string;
  code: string;
  name: string;
  description?: string;
  minNights: number;
  maxNights?: number;
  discountType: PackageDiscountType;
  discountValue: number;
  includesBreakfast: boolean;
  includesParking: boolean;
  includesLateCheckout: boolean;
  validFrom?: Date;
  validTo?: Date;
  applicableRatePlanIds?: string[];
  autoApply: boolean;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type PromoDiscountType = 'percent' | 'fixed';

export interface PromoCode {
  id: string;
  propertyId: string;
  code: string;
  name: string;
  description?: string;
  discountType: PromoDiscountType;
  discountValue: number;
  validFrom?: Date;
  validTo?: Date;
  maxUses?: number;
  currentUses: number;
  minTotalAmount?: number;
  minNights?: number;
  applicableRatePlanIds?: string[];
  applicableChannels?: string[];
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type ReservationSourceCategory =
  | 'direct' | 'ota' | 'corporate' | 'walk_in'
  | 'agency' | 'event' | 'group' | 'loyalty';

export interface Rate {
  id: string;
  propertyId: string;
  ratePlanId: string;
  roomTypeId: string;
  date: Date;
  price: number;
  allotment?: number;         // null = sells to physical inventory
  minLosOverride?: number;
  maxLosOverride?: number;
  stopSell: boolean;
  closedToArrival: boolean;
  closedToDeparture: boolean;
  updatedAt: Date;
}

export type GuestDocumentType = 'cpf' | 'cnpj' | 'passport' | 'rg' | 'foreign_id';
export type GuestGender = 'male' | 'female' | 'other' | 'prefer_not_say';

export interface HotelGuest {
  id: string;
  propertyId: string;
  fullName: string;
  documentType?: GuestDocumentType;
  documentNumber?: string;
  documentCountry: string;    // ISO alpha-2
  dateOfBirth?: Date;
  nationality?: string;
  gender?: GuestGender;
  email?: string;
  phone?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  country: string;
  zipCode?: string;
  marketingOptIn: boolean;
  fnrhSent: boolean;
  fnrhSentAt?: Date;
  fnrhReference?: string;
  notes?: string;
  /** Sprint 9: classification — categoria + flags do Felipe (Totvs). */
  guestCategory?: GuestCategory;
  isHabitue: boolean;
  habitueSince?: Date;
  habitueNotes?: string;
  isIncognito: boolean;
  tags: string[];
  photoUrl?: string;
  profession?: string;
  createdAt: Date;
  updatedAt: Date;
}

export type GuestCategory =
  | 'particular' | 'corporate' | 'agency' | 'ota' | 'group'
  | 'courtesy' | 'crew' | 'long_stay' | 'other';

export type ReservationChannel =
  | 'direct' | 'booking_com' | 'expedia' | 'airbnb' | 'decolar'
  | 'agoda' | 'walk_in' | 'phone' | 'whatsapp' | 'email' | 'other';

export type ReservationStatus =
  | 'tentative' | 'confirmed' | 'checked_in' | 'checked_out' | 'cancelled' | 'no_show';

export type ReservationPaymentStatus = 'unpaid' | 'partial' | 'paid' | 'refunded';

export interface Reservation {
  id: string;
  propertyId: string;
  confirmationCode: string;
  channel: ReservationChannel;
  externalRef?: string;
  status: ReservationStatus;
  primaryGuestId?: string;
  /** Sprint 9: tarifa confidencial — UI esconde valor pra recepção comum. */
  confidentialRate?: boolean;
  rateOwner?: string;  // "CVC", "Decolar", etc.
  checkInDate: Date;
  checkOutDate: Date;
  nights: number;
  adults: number;
  children: number;
  currency: string;
  subtotalAmount: number;
  taxAmount: number;
  extrasAmount: number;
  discountAmount: number;
  totalAmount: number;
  paymentStatus: ReservationPaymentStatus;
  arrivalTimeEstimate?: string;
  specialRequests?: string;
  internalNotes?: string;
  sourceMetadata: Record<string, unknown>;
  createdAt: Date;
  confirmedAt?: Date;
  checkedInAt?: Date;
  checkedOutAt?: Date;
  cancelledAt?: Date;
  cancelledReason?: string;
  /** Sprint 12: source detalhado por categoria + sub. */
  sourceCategory?: ReservationSourceCategory;
  sourceSubcategory?: string;
  commissionPct?: number;
  commissionAmount?: number;
  /** Sprint 12: promo + pacote aplicado. */
  promoCodeId?: string;
  packageDealId?: string;
  /** Sprint 12: snapshot imutável da política de cancelamento. */
  cancellationPolicySnapshot?: Record<string, unknown>;
  updatedAt: Date;
}

export interface NightlyBreakdown {
  date: string;               // 'YYYY-MM-DD'
  price: number;
  taxes?: number;
}

export type ReservationItemStatus =
  | 'pending' | 'assigned' | 'in_house' | 'checked_out' | 'cancelled';

export interface ReservationItem {
  id: string;
  reservationId: string;
  propertyId: string;
  roomTypeId: string;
  roomId?: string;
  ratePlanId?: string;
  checkInDate: Date;
  checkOutDate: Date;
  nights: number;
  adults: number;
  children: number;
  rateAmount: number;
  taxAmount: number;
  extrasAmount: number;
  discountAmount: number;
  totalAmount: number;
  nightlyBreakdown: NightlyBreakdown[];
  status: ReservationItemStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface GuestStay {
  id: string;
  hotelGuestId: string;
  reservationItemId: string;
  propertyId: string;
  isPrimary: boolean;
  actualCheckInAt?: Date;
  actualCheckOutAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type FolioStatus = 'open' | 'closed' | 'settled' | 'voided';

export interface Folio {
  id: string;
  propertyId: string;
  reservationId: string;
  reservationItemId?: string;
  primaryGuestId?: string;
  status: FolioStatus;
  currency: string;
  totalCharges: number;
  totalPayments: number;
  balance: number;
  openedAt: Date;
  closedAt?: Date;
  settledAt?: Date;
  notes?: string;
  /** Sprint 8: pré-fatura (proforma) — envio ao hóspede pra conferência antes do checkout. */
  proformaSentAt?: Date;
  proformaSentTo?: string;
  proformaMethod?: 'whatsapp' | 'email' | 'print';
  createdAt: Date;
  updatedAt: Date;
}

export type FolioItemKind =
  | 'room' | 'tax' | 'extra' | 'service' | 'minibar' | 'food_beverage'
  | 'laundry' | 'payment' | 'refund' | 'adjustment' | 'discount';

export type FolioPaymentMethod =
  | 'cash' | 'card_credit' | 'card_debit' | 'pix' | 'bank_transfer'
  | 'voucher' | 'ota_prepaid' | 'other';

export type FiscalStatus =
  | 'not_applicable' | 'pending' | 'submitted' | 'accepted' | 'rejected' | 'cancelled';

export interface FolioItem {
  id: string;
  folioId: string;
  propertyId: string;
  kind: FolioItemKind;
  postedAt: Date;
  description: string;
  quantity: number;
  unitPrice: number;
  amount: number;             // signed: charges positive, payments negative
  taxAmount: number;
  taxRate?: number;
  paymentMethod?: FolioPaymentMethod;
  reference?: string;
  fiscalStatus: FiscalStatus;
  fiscalDocumentRef?: string;
  postedBy?: string;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

// ─── Sprint 14: Housekeeping operations ───────────────────────────────

export type LostItemCategory = 'document' | 'electronics' | 'jewelry' | 'clothing' | 'bag' | 'cosmetics' | 'medication' | 'cash' | 'other';
export type LostItemStatus = 'found' | 'claimed' | 'shipped' | 'donated' | 'disposed';

export interface LostItem {
  id: string;
  propertyId: string;
  foundAtRoomId?: string;
  foundLocation?: string;
  foundAt: Date;
  foundBy?: string;
  category: LostItemCategory;
  description: string;
  photos: string[];
  status: LostItemStatus;
  guestId?: string;
  reservationId?: string;
  claimedAt?: Date;
  claimedByName?: string;
  claimedByDocument?: string;
  claimedNotes?: string;
  shippedAt?: Date;
  shippingTracking?: string;
  shippingCost?: number;
  disposedAt?: Date;
  disposedReason?: string;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

export type LaundryKind = 'guest' | 'linen' | 'towel';
export type LaundryVendor = 'in_house' | 'outsourced';
export type LaundryStatus = 'queued' | 'collected' | 'washing' | 'drying' | 'folded' | 'delivered' | 'cancelled';

export interface LaundryOrder {
  id: string;
  propertyId: string;
  kind: LaundryKind;
  roomId?: string;
  reservationId?: string;
  guestId?: string;
  laundryVendor: LaundryVendor;
  externalVendorName?: string;
  status: LaundryStatus;
  totalPieces: number;
  totalAmount: number;
  chargeToFolio: boolean;
  folioId?: string;
  requestedAt: Date;
  collectedAt?: Date;
  expectedDelivery?: Date;
  deliveredAt?: Date;
  requestedBy?: string;
  collectedBy?: string;
  deliveredBy?: string;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface LaundryItem {
  id: string;
  laundryOrderId: string;
  propertyId: string;
  description: string;
  quantity: number;
  unitPrice?: number;
  totalPrice?: number;
  notes?: string;
  createdAt: Date;
}

// ─── Sprint 13: Group blocks & Corporate ──────────────────────────────

export type GroupBlockKind = 'wedding' | 'corporate_event' | 'tour_group' | 'incentive' | 'leisure' | 'other';
export type GroupBlockBillingMode = 'master' | 'individual' | 'split';
export type GroupBlockStatus = 'tentative' | 'confirmed' | 'in_house' | 'departed' | 'cancelled';

export interface GroupBlock {
  id: string;
  propertyId: string;
  code: string;
  name: string;
  description?: string;
  blockStartDate: Date;
  blockEndDate: Date;
  cutoffDate?: Date;
  kind: GroupBlockKind;
  billingMode: GroupBlockBillingMode;
  masterGuestId?: string;
  masterCorporateAccountId?: string;
  masterFolioId?: string;
  contractRate?: number;
  ratePlanId?: string;
  status: GroupBlockStatus;
  totalRooms: number;
  totalNights: number;
  expectedGuests: number;
  internalNotes?: string;
  createdAt: Date;
  createdBy?: string;
  confirmedAt?: Date;
  cancelledAt?: Date;
  cancelledReason?: string;
  updatedAt: Date;
}

export interface GroupBlockRoom {
  id: string;
  groupBlockId: string;
  propertyId: string;
  roomTypeId: string;
  roomsCount: number;
  roomsPickedUp: number;
  rateAmount?: number;
  notes?: string;
  createdAt: Date;
}

export interface CorporateAccount {
  id: string;
  propertyId: string;
  code: string;
  legalName: string;
  tradeName?: string;
  cnpj?: string;
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  zipCode?: string;
  country: string;
  paymentTermsDays: number;
  creditLimit?: number;
  currentBalance: number;
  defaultContractId?: string;
  notes?: string;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type CorporateInvoiceStatus = 'open' | 'partial' | 'paid' | 'overdue' | 'cancelled';

export interface CorporateInvoice {
  id: string;
  propertyId: string;
  corporateAccountId: string;
  invoiceNumber: string;
  periodStart: Date;
  periodEnd: Date;
  issuedAt: Date;
  dueDate?: Date;
  totalAmount: number;
  paidAmount: number;
  status: CorporateInvoiceStatus;
  reservationIds: string[];
  notes?: string;
  pdfUrl?: string;
  createdAt: Date;
  updatedAt: Date;
}

export type ContractRateType = 'flat' | 'discount_pct' | 'rack_minus';

export interface Contract {
  id: string;
  propertyId: string;
  corporateAccountId?: string;
  code: string;
  name: string;
  description?: string;
  validFrom: Date;
  validTo: Date;
  rateType: ContractRateType;
  rateValue: number;
  applicableRoomTypeIds?: string[];
  applicableRatePlanIds?: string[];
  minNights?: number;
  commissionPct: number;
  isNonRefundable: boolean;
  cancellationPolicyId?: string;
  minimumRoomNightsYear?: number;
  active: boolean;
  pdfUrl?: string;
  signedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}
