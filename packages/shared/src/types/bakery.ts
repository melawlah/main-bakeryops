export type PortalVariant = 'retail' | 'wholesale'
// DRIVER is delivery-only: today's confirmed orders, addresses and quantities,
// never money or customer contact details (see orders.service.sanitizeOrderForRole).
export type UserRole = 'OWNER' | 'ADMIN' | 'STAFF' | 'DRIVER'
export type OrderStatus = 'PENDING' | 'CONFIRMED' | 'FULFILLED' | 'CANCELLED'
export type OrderChannel = 'whatsapp' | 'email' | 'sms' | 'manual'
export type OrderFrequency = 'weekly' | 'biweekly' | 'adhoc'

export interface Bakery {
  id: string
  name: string
  variant: PortalVariant
  premixCount: number
  premixUpdatedAt?: Date
  premixUpdatedBy?: string
  qbIsConnected?: boolean
  qbConnectedAt?: Date
  qbRealmId?: string
  qbTokenExpiresAt?: Date
  createdAt: Date
}

export interface User {
  id: string
  email: string
  name: string
  role: UserRole
  bakeryId: string
  whatsappNumber?: string
  createdAt: Date
}

export interface Client {
  id: string
  bakeryId: string
  name: string
  channel: OrderChannel
  orderFrequency: OrderFrequency
  phone?: string
  email?: string
  whatsappNumber?: string
  notes?: string
  address?: string
  city?: string
  deliveryNotes?: string
  qbCustomerId?: string
  qbCustomerSyncedAt?: Date
  isActive: boolean
  createdAt: Date
  updatedAt: Date
}

export interface ProductPrice {
  id: string
  productId: string
  variant: PortalVariant
  unitPrice: number
  currency: string
  updatedAt: Date
}

export interface Product {
  id: string
  bakeryId: string
  name: string
  description?: string
  loavesPerMix: number
  bagType: 'regular' | 'mini'
  isActive: boolean
  prices: ProductPrice[]
  createdAt: Date
  updatedAt: Date
}

export interface OrderItem {
  id: string
  orderId: string
  productId: string
  // Only populated when the query includes the product relation — always
  // present on API responses, absent on the shape used to build one.
  product?: Product
  name: string
  // Ordered quantity — fixed at creation, never edited.
  quantity: number
  unitPrice: number
  totalPrice: number
  // Actual delivered quantity, recorded after fulfilment. Undefined until
  // someone enters it. `deliveredTotal` is deliveredQuantity × unitPrice and,
  // like the other money fields, is stripped for STAFF responses.
  deliveredQuantity?: number
  deliveredTotal?: number
  deliveredAt?: Date
  deliveredById?: string
}

export interface Order {
  id: string
  bakeryId: string
  variant: PortalVariant
  status: OrderStatus
  channel: OrderChannel
  clientId?: string
  client?: Client
  customerName: string
  customerContact: string
  notes?: string
  messageBody?: string
  totalAmount: number
  currency: string
  // Sum of the items' deliveredTotal once delivered quantities are recorded.
  // Undefined means "not yet recorded" — distinct from 0, meaning nothing was
  // delivered. Stripped for STAFF (it is a money field).
  deliveredAmount?: number
  // True when any item was delivered in a different quantity than ordered.
  // Not a money field, so staff see it too.
  hasDeliveryVariance?: boolean
  // Set when an owner reversed a fulfilled order back to CONFIRMED. Only the
  // most recent reversal is kept.
  reversalReason?: string
  reversalAt?: Date
  reversalById?: string
  // QuickBooks invoice + payment status (present once invoiced).
  qbInvoiceId?: string
  qbInvoiceNumber?: string
  qbInvoiceSyncedAt?: Date
  qbPaymentStatus?: QBPaymentStatus
  qbPaymentSyncedAt?: Date
  items: OrderItem[]
  createdAt: Date
  updatedAt: Date
}

// What a DRIVER receives from GET /api/orders — an allow-listed subset built by
// orders.service.sanitizeOrderForDriver: enough to find the door and hand over
// the right number of loaves, and nothing else. Deliberately NOT `Partial<Order>`
// so the driver view can't accidentally read a money field that isn't there.
export interface DriverOrder {
  id: string
  status: OrderStatus
  client: {
    name?: string
    city?: string
    address?: string
    deliveryNotes?: string
  }
  items: Array<{
    name?: string
    quantity?: number
    deliveredQuantity?: number
  }>
}

// A client only ever supplies which product and how many — never a price.
// The server resolves the current ProductPrice for the order's variant at
// creation time (see orders.service.ts) and denormalizes the product name
// onto the item so historical orders don't change if the product is later
// renamed.
export interface CreateOrderItemInput {
  productId: string
  quantity: number
}

export interface CreateOrderDTO {
  bakeryId: string
  variant: PortalVariant
  clientId?: string
  customerName: string
  customerContact: string
  channel: OrderChannel
  notes?: string
  messageBody?: string
  // NOTE: intentionally NOT the brief-literal `Omit<OrderItem, 'id' |
  // 'orderId'>[]` — that shape includes unitPrice/totalPrice/name, which
  // would let a client supply its own price. Kept the
  // productId-and-quantity-only CreateOrderItemInput established when
  // clients/products were built, since the server has always recomputed
  // price/name from Product/ProductPrice server-side regardless of what a
  // client sends (see orders.service.ts) — the DTO type should reflect
  // what's actually trusted, not just what the field names could allow.
  items: CreateOrderItemInput[]
}

// Body of PATCH /api/orders/:id — owner/admin editing of an unfulfilled order.
//
// Items are productId + quantity ONLY, exactly like CreateOrderDTO, and for the
// same reason: the server resolves name and unitPrice from Product/ProductPrice.
// Accepting `name`/`unitPrice` from the caller (as an edit endpoint might
// naively do) would let a client set its own prices and rewrite an order's
// history — the one thing this codebase has never allowed on the create path.
// The client is deliberately NOT editable: moving an order between clients
// would silently rewrite whose revenue it is.
export interface UpdateOrderDTO {
  notes?: string
  items: CreateOrderItemInput[]
}

export interface UpdateOrderStatusDTO {
  status: OrderStatus
  // Required only for the owner-only FULFILLED → CONFIRMED reversal.
  reversalReason?: string
}

// Body of PATCH /api/orders/:id/delivered. Only the items being changed need
// to be listed; any item omitted keeps whatever delivered quantity it already
// had (see orders.service.updateDeliveredQuantities).
export interface UpdateDeliveredQuantityDTO {
  items: Array<{
    orderItemId: string
    deliveredQuantity: number
  }>
}

export type CreateClientDTO = Omit<Client, 'id' | 'createdAt' | 'updatedAt'>
export type UpdateClientDTO = Partial<CreateClientDTO>

export interface CreateProductPriceInput {
  variant: PortalVariant
  unitPrice: number
  currency: string
}

// loavesPerMix/bagType are omitted from the required base and re-added as
// optional — both have DB defaults (24 / 'regular'), so product creation
// isn't forced to supply them (the current products API doesn't collect
// them; they're set via the seed / a future Settings page).
export type CreateProductDTO = Omit<
  Product,
  'id' | 'createdAt' | 'updatedAt' | 'prices' | 'loavesPerMix' | 'bagType'
> & {
  prices: CreateProductPriceInput[]
  loavesPerMix?: number
  bagType?: 'regular' | 'mini'
}
// Price updates go through the dedicated PATCH /:id/prices endpoint, not
// the general product update — so prices is excluded here entirely.
export type UpdateProductDTO = Partial<Omit<CreateProductDTO, 'prices'>>

export interface AuthUser {
  id: string
  name: string
  preferredName?: string
  email: string
  role: UserRole
  bakeryId: string
  portalVariant: PortalVariant
}

export interface LoginDTO {
  email: string
  password: string
  rememberMe: boolean
}

export interface AuthResponse {
  user: AuthUser
  token: string
}

export interface ForgotPasswordDTO {
  email: string
}

export interface ResetPasswordDTO {
  token: string
  newPassword: string
}

export type PremixStatusLevel = 'sufficient' | 'low' | 'empty'

export interface DashboardWeekSummary {
  weekOf: Date
  totalOrders: number
  confirmedOrders: number
  pendingOrders: number
  ordersNeedingReview: number
  confirmedRevenue: number
  currency: string
  totalLoavesToProduce: number
  clientsNotYetOrdered: number
  clientsNotYetOrderedNames: string[]
  // Premix planning — how many premixes are on hand vs. what this week's
  // production needs. surplus is premixCount - mixesNeededThisWeek (may be
  // negative). See dashboard.service.ts + production planning.
  premixCount: number
  mixesNeededThisWeek: number
  premixSurplus: number
  premixStatus: PremixStatusLevel
}

export interface DashboardProductionItem {
  productId: string
  productName: string
  totalQuantity: number
  percentageOfTotal: number
}

export interface DashboardProductionSummary {
  items: DashboardProductionItem[]
}

export type DashboardAlertType = 'review_required' | 'low_stock' | 'delivery_update_needed'
export type DashboardAlertSeverity = 'urgent' | 'warning'

export interface DashboardAlert {
  type: DashboardAlertType
  message: string
  count: number
  severity: DashboardAlertSeverity
  // Only present on 'low_stock' alerts — lets the frontend eventually deep
  // link an alert straight to the ingredient it's about.
  ingredientId?: string
}

export interface DashboardAlertsResult {
  alerts: DashboardAlert[]
}

export type IngredientCategory = 'ingredient' | 'packaging'
export type OperatingCostCategory =
  | 'labour'
  | 'delivery'
  | 'rent'
  | 'utilities'
  | 'insurance'
  | 'software'
  | 'bank_charges'
  | 'other'

export interface Ingredient {
  id: string
  bakeryId: string
  name: string
  category: IngredientCategory
  unit: string
  // Stock is always stored in the base unit (kg or count); packSize is how
  // many base units are in one purchasable pack, packUnit its label.
  packSize: number
  packUnit: string
  // Cost per base unit (kg or count) in CAD — drives cost of goods in the
  // weekly P&L. Optional: null until a supplier price is entered.
  unitCost?: number
  currentStock: number
  lowStockThreshold: number
  trackStock: boolean
  notes?: string
  isActive: boolean
  createdAt: Date
  updatedAt: Date
}

// An ingredient expressed in pack units for the inventory UI + reporting.
export interface IngredientInPacks {
  ingredient: Ingredient
  packsOnHand: number
  packsAtThreshold: number
  totalKg: number
  thresholdKg: number
  packDisplay: string // e.g. "40 × 10kg bags (400kg)"
  thresholdDisplay: string // e.g. "20 × 10kg bags (200kg)"
  isLow: boolean
  isGettingLow: boolean
}

// Stock is edited in packs — the server converts to base units.
export interface UpdateStockDTO {
  packsCount: number
  notes?: string
}

// Threshold is also edited in packs (see inventory.service updateThreshold).
export interface UpdateThresholdDTO {
  packsCount: number
}

export interface CreateIngredientDTO {
  name: string
  category: IngredientCategory
  unit: string
  packSize: number
  packUnit: string
  currentStock: number // always stored in base unit (kg or count)
  lowStockThreshold: number // always stored in base unit
  // Cost per base unit (kg or count) in CAD — optional; drives cost of
  // goods in the weekly P&L. Editable via the ingredient edit drawer.
  unitCost?: number
  notes?: string
}

// Shape of GET /api/inventory — grouped, with each item enriched to pack
// units (see inventory.service.calculatePacks).
export interface InventoryOverview {
  ingredients: IngredientInPacks[]
  packaging: IngredientInPacks[]
  lowStockCount: number
  lowStockItems: IngredientInPacks[]
}

export interface OperatingCost {
  id: string
  bakeryId: string
  category: OperatingCostCategory
  description: string
  amount: number
  currency: string
  weekOf: Date
  createdAt: Date
  updatedAt: Date
}

export interface CreateOperatingCostDTO {
  category: OperatingCostCategory
  description: string
  amount: number
  currency?: string
  weekOf: Date
  isRecurring?: boolean
  recurringCostId?: string
}

export interface RecurringCost {
  id: string
  bakeryId: string
  category: OperatingCostCategory
  description: string
  defaultAmount: number
  currency: string
  isActive: boolean
  createdAt: Date
  updatedAt: Date
}

export interface CreateRecurringCostDTO {
  category: OperatingCostCategory
  description: string
  defaultAmount: number
  currency?: string
}

export interface UpdateRecurringCostDTO {
  category?: OperatingCostCategory
  description?: string
  defaultAmount?: number
  isActive?: boolean
}

export interface OperatingCostLineItem {
  id: string
  category: OperatingCostCategory
  description: string
  amount: number
  isRecurring: boolean
}

export interface CostOfGoodsLineItem {
  ingredientName: string
  quantityUsed: number
  unit: string
  unitCost: number
  totalCost: number
}

export type CogsSource = 'production' | 'fulfilled' | 'confirmed'

export interface WeeklyPnL {
  weekOf: Date
  revenue: number
  costOfGoods: number
  // COGS from completed production runs vs. projected from confirmed orders.
  // `costOfGoods` above is whichever is authoritative for the week:
  // actual when production has run, otherwise the projection.
  costOfGoodsActual: number
  costOfGoodsProjected: number
  cogsIsActual: boolean
  // Where the COGS figure came from, so the page can label an estimate as one:
  //   production — mixes completed in this week's runs (the real cost)
  //   fulfilled  — inferred from delivered quantities (a close estimate)
  //   confirmed  — inferred from ordered quantities (pre-delivery estimate)
  cogsSource?: CogsSource
  grossProfit: number
  grossMarginPercent: number
  operatingCosts: OperatingCostLineItem[]
  totalOperatingCosts: number
  netProfit: number
  netMarginPercent: number
  currency: string
}

// Weekly labour cost computed from staff clock records × the bakery's
// hourly rate — feeds the auto-populated "labour" P&L line and the
// per-staff breakdown shown when the Labour section is expanded.
export interface WeeklyLabourCost {
  totalHours: number
  labourRatePerHour: number
  totalCost: number
  staffBreakdown: Array<{
    userId: string
    userName: string
    hoursWorked: number
    labourCost: number
  }>
}

export type ProductionWeekStatus = 'PLANNED' | 'PREMIX_READY' | 'IN_PROGRESS' | 'COMPLETED'

export type ProductionDayStatus = 'PENDING' | 'PREMIX_RECORDED' | 'IN_PROGRESS' | 'COMPLETED'

export type ProductionRunStatus = 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED'

export interface MixIngredient {
  id: string
  bakeryId: string
  ingredientId: string
  ingredient: Ingredient
  quantityPerMix: number
  unit: string
}

export interface ProductionDay {
  id: string
  productionWeekId: string
  date: Date
  mixesAssigned: number
  premixCount?: number
  premixRecordedById?: string
  // Additive to the brief's spec: the ProductionDay model stores only the
  // recorder's id (no User relation), but the Production page needs to show
  // "recorded by {name}". Resolved server-side in getWeekPlan and attached
  // here so the frontend never has to look users up itself.
  premixRecordedByName?: string
  premixRecordedAt?: Date
  status: ProductionDayStatus
  completedAt?: Date
  runs: ProductionRun[]
}

export interface ProductionWeek {
  id: string
  bakeryId: string
  weekOf: Date
  totalMixesNeeded: number
  productionDays: number
  status: ProductionWeekStatus
  days: ProductionDay[]
  createdAt: Date
}

export interface ProductionRun {
  id: string
  productionDayId: string
  bakeryId: string
  confirmedById: string
  startedAt: Date
  completedAt?: Date
  mixesCompleted: number
  notes?: string
  status: ProductionRunStatus
}

export interface RecordPremixDTO {
  premixCount: number
}

export interface StartProductionRunDTO {
  productionDayId: string
  notes?: string
}

export interface UpdateMixesCompletedDTO {
  mixesCompleted: number
}

// Shape of GET /api/production/calculate — the un-saved preview returned
// before a week plan is committed. Not named in the brief, but a typed
// frontend consumer needs it (same pattern as InventoryOverview).
export interface ProductionPlanPreview {
  weekOf: Date
  totalLoaves: number
  totalMixesNeeded: number
  productionDaysNeeded: number
  productionDates: Date[]
  mixesPerDay: number[]
  productBreakdown: Array<{
    productName: string
    totalLoaves: number
    mixesNeeded: number
  }>
}

// Shape of POST /api/production/runs/:id/complete — the completion summary
// including per-ingredient deductions and any low-stock alerts triggered.
export interface ProductionRunCompletionSummary {
  run: ProductionRun
  deductions: Array<{
    ingredientId: string
    name: string
    unit: string
    deducted: number
    remainingStock: number
  }>
  lowStockAlerts: Array<{
    ingredientId: string
    name: string
    currentStock: number
    lowStockThreshold: number
    unit: string
  }>
  dayCompleted: boolean
  weekCompleted: boolean
}

// 'deduct' is added by the production-run completion flow (auto-deduction
// after a run) — not user-selectable, but stored on the log the same way.
export type PremixAction = 'add' | 'set' | 'deduct'

export interface PremixLog {
  id: string
  bakeryId: string
  action: PremixAction
  count: number
  previous: number
  newTotal: number
  notes?: string
  createdBy: string
  createdAt: Date
}

export interface UpdatePremixDTO {
  action: PremixAction
  count: number
  notes?: string
}

// Shape of GET /api/production/premix — current count + who/when + recent
// log, with recorder ids resolved to display names server-side (same
// pattern as ProductionDay.premixRecordedByName).
export interface PremixStatus {
  currentCount: number
  updatedAt?: Date
  updatedByName?: string
  recentLog: PremixLogEntry[]
}

// A PremixLog with the createdBy id resolved to a display name for the UI.
export interface PremixLogEntry extends PremixLog {
  createdByName?: string
}

export interface BakeryProfile {
  id: string
  name: string
  defaultCurrency: string
  premixCount: number
  premixUpdatedAt?: Date
  premixUpdatedBy?: string
  // Hourly labour rate (CAD) — drives auto-calculated weekly labour cost.
  labourRatePerHour: number
  // IANA zone the bakery's wall-clock times (shift templates) are expressed in.
  timezone: string
}

export interface UpdateBakeryProfileDTO {
  name?: string
  defaultCurrency?: string
  timezone?: string
}

export interface InviteUserDTO {
  name: string
  email: string
  role: UserRole
  portalVariant: PortalVariant
  whatsappNumber?: string
}

export interface UpdateUserRoleDTO {
  role: UserRole
}

export type MixIngredientUpdate = {
  ingredientId: string
  quantityPerMix: number
  unit: string
}

// A bakery user as shown on the Settings → Team tab. Mirrors the User
// model minus secrets; includes isActive so the UI can filter/label.
export interface TeamMember {
  id: string
  name: string
  preferredName?: string
  email: string
  role: UserRole
  portalVariant: PortalVariant
  whatsappNumber?: string
  isActive: boolean
}

// Response of POST /api/auth/invite: the created member plus the generated
// temporary password, so the owner can pass the credentials on directly (over
// WhatsApp). Email delivery stays best-effort — Resend's test sender only
// reaches the account's own verified address — and `emailDelivered` reports
// whether the invite email actually went out.
export interface InvitedUserResult extends TeamMember {
  temporaryPassword: string
  emailDelivered: boolean
}

export type ScheduleStatus = 'DRAFT' | 'SENT' | 'CONFIRMED' | 'COMPLETED'
export type AvailabilityStatus = 'PENDING' | 'AVAILABLE' | 'UNAVAILABLE'
export type AssignmentStatus = 'ASSIGNED' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED'
export type ClockEventType = 'CLOCK_IN' | 'CLOCK_OUT'
export type SOPCategory = 'Production' | 'Cleaning & Security' | 'Packaging' | 'General'
export type SchedulePeriod = 'weekly' | 'biweekly' | 'monthly'

export interface ShiftTemplate {
  id: string
  bakeryId: string
  name: string
  startTime: string
  endTime: string
  crossesMidnight: boolean
  durationHours: number
  isActive: boolean
}

export interface Schedule {
  id: string
  bakeryId: string
  weekOf: Date
  periodType: SchedulePeriod
  status: ScheduleStatus
  createdById: string
  assignments: StaffAssignment[]
  availabilityRequests: AvailabilityRequest[]
  createdAt: Date
  // Additive to the brief's model: the production-day columns the grid
  // renders. Derived server-side from the week's ProductionWeek (or the
  // standard Wed/Thu nights) merged with any user-added `additionalDates`,
  // so getSchedule and the UI always agree. See staff.service.ts.
  productionDates?: Date[]
  // Extra production days the user added via "+ Add day" (persisted).
  additionalDates?: Date[]
}

export interface AvailabilityRequest {
  id: string
  scheduleId: string
  userId: string
  bakeryId: string
  productionDate: Date
  sentAt: Date
  respondedAt?: Date
  status: AvailabilityStatus
  response?: string
  channel: string
  notes?: string
}

export interface StaffAssignment {
  id: string
  scheduleId: string
  userId: string
  bakeryId: string
  shiftTemplateId: string
  shiftTemplate: ShiftTemplate
  productionDate: Date
  shiftDate: Date
  shiftEndDate: Date
  status: AssignmentStatus
  confirmedAt?: Date
}

export interface ClockEvent {
  id: string
  userId: string
  bakeryId: string
  type: ClockEventType
  clockedAt: Date
  latitude?: number
  longitude?: number
  distanceFromBakery?: number
  isWithinRange?: boolean
  assignmentId?: string
  notes?: string
}

export interface SOP {
  id: string
  bakeryId: string
  title: string
  category: SOPCategory
  content: string
  order: number
  isActive: boolean
  createdById: string
  createdAt: Date
  updatedAt: Date
}

export interface TeamMemberWithClock {
  id: string
  name: string
  email: string
  role: UserRole
  isClockedIn: boolean
  lastClockEvent?: ClockEvent
  hoursThisWeek: number
}

export interface CreateScheduleDTO {
  weekOf: Date
  periodType: SchedulePeriod
  productionDates: Date[]
}

export interface AssignShiftDTO {
  userId: string
  shiftTemplateId: string
  productionDate: Date
}

export interface ClockEventDTO {
  type: ClockEventType
  latitude?: number
  longitude?: number
  assignmentId?: string
  notes?: string
}

export interface CreateSOPDTO {
  title: string
  category: SOPCategory
  content: string
  order?: number
}

export interface WeeklyHours {
  userId: string
  userName: string
  totalHours: number
  shifts: Array<{
    date: Date
    shiftName: string
    hoursWorked: number
    clockIn?: Date
    clockOut?: Date
  }>
}

// Shape of GET /api/staff/clock/status — the logged-in user's live state.
export interface ClockStatus {
  isClockedIn: boolean
  clockedInAt?: Date
  hoursWorkedToday: number
}

// A ClockEvent returned from clock-in/out with the derived fields the UI
// needs (hoursWorked is only present on a CLOCK_OUT).
export interface ClockEventResult extends ClockEvent {
  hoursWorked?: number
  rangeThresholdMetres?: number
}

export interface CreateShiftTemplateDTO {
  name: string
  startTime: string
  endTime: string
  crossesMidnight?: boolean
  durationHours?: number
}

// --- Weekly reporting ---

export interface RevenueTrendPoint {
  weekOf: Date
  revenue: number
}

export interface ClientPerformance {
  clientId: string
  clientName: string
  revenue: number
  loaves: number
  trend: number // % vs last week (0 if no prior data)
}

export interface ProductBreakdownRow {
  productId: string
  productName: string
  loaves: number
  revenue: number
}

export interface ProductToWatch {
  productName: string
  loaves: number
  note: string
  weeks: number
}

export interface OperatingCostRow {
  category: string
  amount: number
}

export interface InventoryNearThreshold {
  ingredientId: string
  name: string
  currentStock: number
  lowStockThreshold: number
  unit: string
  packDisplay: string
}

// Everything computed for a week — persisted as WeekReport.reportData JSON
// and fed to the AI analysis prompt.
export interface WeekReportData {
  weekOf: Date
  revenue: number
  revenueVsLastWeek: number // %
  loavesBaked: number
  loavesVsLastWeek: number // %
  grossMargin: number // %
  ingredientCost: number
  activeClients: number
  growthStreak: number // consecutive weeks of revenue growth incl. current
  weekTrends: RevenueTrendPoint[]
  clientPerformance: ClientPerformance[]
  productBreakdown: ProductBreakdownRow[]
  productsToWatch: ProductToWatch[]
  operatingCosts: OperatingCostRow[]
  totalOperatingCosts: number
  inventoryNearThreshold: InventoryNearThreshold[]
  // Full weekly P&L (revenue → COGS → gross → operating → net) + the COGS
  // ingredient breakdown for the reporting page's P&L section.
  pnl: WeeklyPnL
  costOfGoodsLineItems: CostOfGoodsLineItem[]
}

// A saved weekly report (GET /api/reporting/week).
export interface WeekReport {
  id: string
  bakeryId: string
  weekOf: Date
  revenue: number
  loavesBaked: number
  grossMargin: number
  aiAnalysis: string
  reportData: WeekReportData
  generatedAt: Date
  regeneratedAt?: Date
}

export interface InventoryThresholdSuggestion {
  ingredientId: string
  ingredientName: string
  currentThreshold: number
  suggestedThreshold: number
  unit: string
  packDisplay: string
  packSize: number
  reason: string
}

export interface InventoryThresholdSuggestionsResult {
  suggestions: InventoryThresholdSuggestion[]
  // false when no ANTHROPIC_API_KEY is configured (suggestions unavailable).
  aiAvailable: boolean
}

// --- WhatsApp ---

export type WhatsAppMessageStatus =
  | 'RECEIVED'
  | 'PROCESSING'
  | 'PARSED'
  | 'REVIEW_REQUIRED'
  | 'FAILED'
  | 'ORDER_CREATED'

export type WhatsAppDirection = 'inbound' | 'outbound'

export interface WhatsAppMessage {
  id: string
  bakeryId: string
  externalId?: string
  from: string
  body: string
  timestamp: Date
  direction: WhatsAppDirection
  status: WhatsAppMessageStatus
  parsedOrderId?: string
  requiresReview: boolean
  parseAttempted: boolean
  parseError?: string
  clientId?: string
  client?: Client
  createdAt: Date
  updatedAt: Date
}

export interface ParsedOrderDraft {
  clientName?: string
  clientPhone: string
  items: Array<{
    productName: string
    quantity: number
    confidence: 'high' | 'medium' | 'low'
  }>
  notes?: string
  confidence: 'high' | 'medium' | 'low'
  requiresReview: boolean
  reviewReason?: string
}

export interface SendWhatsAppMessageDTO {
  to: string
  body: string
  templateName?: string
}

// Count of WhatsApp messages awaiting human review — drives the sidebar
// badge and the dashboard alert.
export interface WhatsAppUnreviewedCount {
  count: number
}

// --- Notifications (web push + WhatsApp) ---

export type NotificationType =
  | 'low_stock'
  | 'order_needs_review'
  | 'message_needs_review'
  | 'staff_availability_response'
  | 'shift_reminder'
  | 'clockout_reminder'
  | 'checklist_reminder'

export type NotificationChannel = 'push' | 'whatsapp' | 'both'

export interface NotificationPayload {
  type: NotificationType
  title: string
  body: string
  url?: string
  data?: Record<string, unknown>
}

export interface PushSubscriptionDTO {
  endpoint: string
  p256dh: string
  auth: string
  userAgent?: string
}

// GET /api/notifications/vapid-key
export interface VapidKeyResult {
  publicKey: string
}

// --- QuickBooks ---

export type QBPaymentStatus = 'unpaid' | 'paid' | 'partial'

export interface QuickBooksConnection {
  isConnected: boolean
  connectedAt?: Date
  realmId?: string
  tokenExpiresAt?: Date
}

export interface QBInvoiceLineItem {
  productName: string
  quantity: number
  unitPrice: number
  totalPrice: number
}

export interface QBInvoice {
  orderId: string
  clientName: string
  clientEmail: string
  qbCustomerId?: string
  lineItems: QBInvoiceLineItem[]
  totalAmount: number
  currency: string
  dueDate: Date
}

export interface QBInvoiceResult {
  qbInvoiceId: string
  qbInvoiceNumber: string
  syncedAt: Date
}

// GET /api/quickbooks/connect — the OAuth URL to redirect the browser to.
export interface QBAuthUrlResult {
  url: string
}

export interface PayrollExportRow {
  staffName: string
  staffEmail: string
  weekOf: Date
  totalHours: number
  labourRate: number
  totalPay: number
  shifts: Array<{
    date: Date
    shiftName: string
    hoursWorked: number
    clockIn?: Date
    clockOut?: Date
  }>
}

export interface PayrollExportSummary {
  periodStart: Date
  periodEnd: Date
  totalHours: number
  totalCost: number
  staffCount: number
  rows: PayrollExportRow[]
  csvContent: string
}

// A saved payroll export (GET /api/quickbooks/payroll/exports).
export interface PayrollExportRecord {
  id: string
  periodStart: Date
  periodEnd: Date
  exportedAt: Date
  totalHours: number
  totalCost: number
  staffCount: number
  status: string
}

// --- Shift notifications + staff availability ---

export type ShiftNotificationType =
  | 'shift_reminder' // 30 mins before shift starts
  | 'clockout_reminder' // 15 mins before shift ends
  | 'checklist_reminder' // at shift end time

export type StaffMessageType =
  | 'availability_yes'
  | 'availability_no'
  | 'unavailability_notice'
  | 'unknown'

export interface StaffUnavailability {
  id: string
  userId: string
  bakeryId: string
  weekOf: Date
  reason?: string
  source: 'manual' | 'whatsapp'
  createdAt: Date
}

export interface ShiftNotificationJob {
  id: string
  assignmentId: string
  bakeryId: string
  userId: string
  type: ShiftNotificationType
  scheduledFor: Date
  bullJobId?: string
  status: 'scheduled' | 'sent' | 'failed' | 'cancelled'
  sentAt?: Date
}

export interface CreateUnavailabilityDTO {
  userId: string
  weekOf: Date
  reason?: string
  source?: 'manual' | 'whatsapp'
}
