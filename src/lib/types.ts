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

export type DeliveryStatus = 'ordered' | 'shipped' | 'in_transit' | 'delivered' | 'received' | 'returned';

// ─── Trading Cards (owner's personal collection) ─────────────────────
// Wired to the trading_cards table in migration 026. The game + rarity
// enums mirror the CHECK constraints on the DB column — adding a new
// TCG requires updating both this union AND the migration.

export type CardGame =
  | 'pokemon' | 'magic' | 'yugioh' | 'one_piece' | 'gundam'
  | 'lol_riftbound' | 'star_wars' | 'lorcana' | 'dragon_ball' | 'digimon'

export type CardRarity =
  | 'common' | 'uncommon' | 'rare' | 'holo'
  | 'ultra_rare' | 'secret_rare' | 'illustration_rare'

export type CardCondition = 'mint' | 'near_mint' | 'excellent' | 'good' | 'played'

export interface TradingCard {
  id: string
  propertyId?: string
  name: string
  game: CardGame
  set: string
  setCode: string
  number: string
  rarity: CardRarity
  condition: CardCondition
  quantity: number
  purchasePrice: number
  currentValue: number
  imageUrl: string
  type: string
  graded: boolean
  gradingScore?: number
  dateAdded: Date
  notes?: string
  cardmarketUrl?: string
  edition?: string
  foilType?: string
  sourceUrl?: string
}

export interface CardSet {
  code: string
  name: string
  game: CardGame
  releaseDate: string
  totalCards: number
}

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
export type DeliveryCategory = 'personal' | 'household' | 'food' | 'maintenance' | 'luxury' | 'medical' | 'other';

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
