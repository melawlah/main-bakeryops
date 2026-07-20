import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'
import { getMostRecentMonday } from '../src/lib/week.js'

const prisma = new PrismaClient()

// TODO: This default seed password (WazobiaTest2026!) is a known,
// documented value — it MUST be changed immediately after first login in
// any environment a real person can reach. It exists only so local dev /
// staging has a working login without a manual DB edit. See CLAUDE.md,
// 2026-07-16 session, for the full security note.
const SEED_PASSWORD = 'WazobiaTest2026!'

// Fixed (non-cuid) id so callers can hardcode a bakeryId that survives
// re-seeding — see SEEDED_BAKERY_ID in src/config/seeded-bakery.ts.
const BAKERY_ID = 'seed-bakery-wazobia'

const WHOLESALE_PRICES = {
  'Agege Bread': 4.5,
  'Mini Loaves': 2.5,
  'Sardine Bread': 4.0,
  'Coconut Bread': 4.0,
} as const

type ProductName = keyof typeof WHOLESALE_PRICES

// Order dates are anchored to the actual current week (Monday-Sunday,
// same boundary dashboard.service.ts uses — see src/lib/week.ts) rather
// than fixed "days ago" offsets, so GET /api/dashboard/summary always has
// real, non-zero this-week data to show regardless of which day of the
// week the seed happens to run on. `weekOffset` places an order within
// the current week, capped at "today" so it's never a future date;
// `beforeWeek` places one before this week started, for history/variety
// and to prove the dashboard's week-filtering actually excludes it.
const weekStart = getMostRecentMonday()
const daysIntoCurrentWeek = Math.floor((Date.now() - weekStart.getTime()) / (24 * 60 * 60 * 1000))

function weekOffset(n: number): Date {
  const cappedOffset = Math.min(n, daysIntoCurrentWeek)
  return new Date(weekStart.getTime() + cappedOffset * 24 * 60 * 60 * 1000 + 10 * 60 * 60 * 1000)
}

function beforeWeek(daysBeforeWeekStart: number): Date {
  return new Date(weekStart.getTime() - daysBeforeWeekStart * 24 * 60 * 60 * 1000)
}

async function main() {
  // Reset in FK-safe order so this script is safe to re-run in dev.
  await prisma.shiftNotificationJob.deleteMany()
  await prisma.staffUnavailability.deleteMany()
  await prisma.quickBooksLog.deleteMany()
  await prisma.payrollExport.deleteMany()
  await prisma.notification.deleteMany()
  await prisma.pushSubscription.deleteMany()
  await prisma.whatsAppMessage.deleteMany()
  await prisma.weekReport.deleteMany()
  await prisma.clockEvent.deleteMany()
  await prisma.staffAssignment.deleteMany()
  await prisma.availabilityRequest.deleteMany()
  await prisma.schedule.deleteMany()
  await prisma.shiftTemplate.deleteMany()
  await prisma.sOP.deleteMany()
  await prisma.premixLog.deleteMany()
  await prisma.productionRun.deleteMany()
  await prisma.productionDay.deleteMany()
  await prisma.productionWeek.deleteMany()
  await prisma.mixIngredient.deleteMany()
  await prisma.orderItem.deleteMany()
  await prisma.order.deleteMany()
  await prisma.productPrice.deleteMany()
  await prisma.product.deleteMany()
  await prisma.client.deleteMany()
  await prisma.ingredient.deleteMany()
  await prisma.operatingCost.deleteMany()
  await prisma.recurringCost.deleteMany()
  await prisma.user.deleteMany()
  await prisma.bakery.deleteMany()

  const bakery = await prisma.bakery.create({
    data: {
      id: BAKERY_ID,
      name: 'Wazobia Bakery',
      variant: 'wholesale',
      // Premix tracking starts empty — the owner records premixes from
      // day one via the Production page (see production.service.ts).
      premixCount: 0,
      premixUpdatedAt: null,
      premixUpdatedBy: null,
      // Hourly labour rate — drives auto-calculated weekly labour cost in
      // the P&L from staff clock records (see reporting.service.ts).
      labourRatePerHour: 15.65,
    },
  })

  const hashedPassword = await bcrypt.hash(SEED_PASSWORD, 12)

  await prisma.user.createMany({
    data: [
      {
        email: 'lawlahruth@gmail.com',
        name: 'Funmilola Ariyo',
        whatsappNumber: process.env.FUNMILOLA_WHATSAPP ?? '+15060000010',
        role: 'OWNER',
        portalVariant: 'wholesale',
        password: hashedPassword,
        passwordResetToken: null,
        passwordResetExpiry: null,
        bakeryId: bakery.id,
      },
      {
        email: 'mololuwa@wazobiabakery.com',
        name: 'Mololuwa Adeniji',
        whatsappNumber: process.env.MOLOLUWA_WHATSAPP ?? '+15060000011',
        role: 'OWNER',
        portalVariant: 'wholesale',
        password: hashedPassword,
        passwordResetToken: null,
        passwordResetExpiry: null,
        bakeryId: bakery.id,
      },
      // Production staff — no role beyond STAFF; shift *type* (Moulder,
      // Mixer, etc.) is assigned per production day when building a
      // schedule, not fixed on the person (staff rotate roles).
      // whatsappNumber lets availability requests + shift reminders go out
      // over WhatsApp (and inbound YES/NO replies match back). Placeholder NB
      // numbers — real ones to be confirmed via Settings → Team.
      ...['Franklin', 'Precious', 'Farida', 'Kosi'].map((name, i) => ({
        email: `${name.toLowerCase()}@wazobiabakery.com`,
        name,
        whatsappNumber: `+1506000000${i + 1}`,
        role: 'STAFF',
        portalVariant: 'wholesale',
        password: hashedPassword,
        passwordResetToken: null,
        passwordResetExpiry: null,
        isActive: true,
        bakeryId: bakery.id,
      })),
    ],
  })

  const products: Record<ProductName, { id: string }> = {} as Record<ProductName, { id: string }>

  // loavesPerMix/bagType drive the production planner (see
  // production.service.ts). All four products currently share
  // loavesPerMix: 24 — the three marked `// TODO: confirm` below are
  // estimates pending Funmilola, same as the placeholder prices.
  // bagType is 'mini' only for Mini Loaves (drives which packaging is
  // deducted on a completed run); everything else is 'regular'.
  const productSeed: {
    name: ProductName
    description: string
    wholesale: number
    retail: number
    loavesPerMix: number
    bagType: string
    placeholder?: boolean
  }[] = [
    {
      name: 'Agege Bread',
      description: 'Classic soft Nigerian white bread',
      wholesale: 4.5,
      retail: 5.5,
      loavesPerMix: 24,
      bagType: 'regular',
    },
    {
      name: 'Mini Loaves',
      description: 'Single-serve mini loaves — flat rate across channels',
      wholesale: 2.5,
      retail: 2.5,
      loavesPerMix: 24, // TODO: confirm with Funmilola
      bagType: 'mini',
    },
    {
      name: 'Sardine Bread',
      description: 'Sardine-stuffed savory bread',
      wholesale: 4.0,
      retail: 5.0,
      loavesPerMix: 24, // TODO: confirm with Funmilola
      bagType: 'regular',
      placeholder: true,
    },
    {
      name: 'Coconut Bread',
      description: 'Sweet coconut-flavored bread',
      wholesale: 4.0,
      retail: 5.0,
      loavesPerMix: 24, // TODO: confirm with Funmilola
      bagType: 'regular',
      placeholder: true,
    },
  ]

  for (const p of productSeed) {
    const product = await prisma.product.create({
      data: {
        bakeryId: bakery.id,
        name: p.name,
        description: p.description,
        loavesPerMix: p.loavesPerMix,
        bagType: p.bagType,
        // TODO: wholesale/retail prices marked `placeholder: true` above
        // (Sardine Bread, Coconut Bread) are placeholders — confirm with
        // Funmilola before relying on them for real invoicing.
        prices: {
          create: [
            { variant: 'wholesale', unitPrice: p.wholesale, currency: 'CAD' },
            { variant: 'retail', unitPrice: p.retail, currency: 'CAD' },
          ],
        },
      },
    })
    products[p.name] = { id: product.id }
  }

  const clientSeed: { name: string; channel: string; orderFrequency: string }[] = [
    { name: 'Divine African Store', channel: 'whatsapp', orderFrequency: 'weekly' },
    { name: 'Atlantic Global Grocers', channel: 'whatsapp', orderFrequency: 'weekly' },
    { name: 'Sisi Mimi Market', channel: 'whatsapp', orderFrequency: 'biweekly' },
    { name: 'Chops Haven', channel: 'whatsapp', orderFrequency: 'weekly' },
    { name: 'Isale Eko', channel: 'whatsapp', orderFrequency: 'weekly' },
    { name: 'Mickas International Market', channel: 'whatsapp', orderFrequency: 'biweekly' },
    { name: 'Olili Foods Inc', channel: 'sms', orderFrequency: 'weekly' },
    { name: 'Afro Latino', channel: 'whatsapp', orderFrequency: 'weekly' },
  ]

  const clients: Record<string, { id: string; channel: string }> = {}
  for (const c of clientSeed) {
    const client = await prisma.client.create({
      data: {
        bakeryId: bakery.id,
        name: c.name,
        channel: c.channel,
        orderFrequency: c.orderFrequency,
        isActive: true,
        // TODO: fill in when Funmilola confirms contact details
        phone: null,
        email: null,
        whatsappNumber: null,
      },
    })
    clients[c.name] = { id: client.id, channel: c.channel }
  }

  // Stock/threshold are always stored in the base unit (kg or count); the
  // UI shows and edits them in packs (currentStock / packSize). Ingredient
  // pack sizes are real; packaging pack sizes are placeholders.
  // TODO: values are estimates — Funmilola to confirm and update via the UI.
  // unitCost is cost per base unit (kg or count) in CAD — used for cost of
  // goods in the weekly P&L. Real figures from Funmilola; Mini Loaf Bags
  // cost is unknown (null) pending confirmation.
  const ingredients = [
    // Ingredients category
    { name: 'Flour', category: 'ingredient', unit: 'kg', packSize: 10, packUnit: 'bag', unitCost: 1.8, currentStock: 400, lowStockThreshold: 200 },
    { name: 'Sugar', category: 'ingredient', unit: 'kg', packSize: 20, packUnit: 'bag', unitCost: 1.3, currentStock: 75, lowStockThreshold: 25 },
    { name: 'Milk', category: 'ingredient', unit: 'kg', packSize: 25, packUnit: 'bag', unitCost: 14.678, currentStock: 25, lowStockThreshold: 12 },
    { name: 'Salt', category: 'ingredient', unit: 'kg', packSize: 20, packUnit: 'bag', unitCost: 0.75, currentStock: 20, lowStockThreshold: 5 },
    { name: 'Eggs', category: 'ingredient', unit: 'count', packSize: 18, packUnit: 'crate', unitCost: 0.34, currentStock: 540, lowStockThreshold: 240 },
    { name: 'Improver', category: 'ingredient', unit: 'kg', packSize: 22.68, packUnit: 'bag', unitCost: 12.213, currentStock: 25, lowStockThreshold: 10 }, // 50lb bag
    { name: 'Softener', category: 'ingredient', unit: 'kg', packSize: 25, packUnit: 'bag', unitCost: 11.25, currentStock: 25, lowStockThreshold: 5 },
    { name: 'Yeast', category: 'ingredient', unit: 'kg', packSize: 0.454, packUnit: 'pack', unitCost: 17.78, currentStock: 9, lowStockThreshold: 1 }, // 454g pack
    { name: 'Margarine', category: 'ingredient', unit: 'kg', packSize: 3.16, packUnit: 'bucket', unitCost: 4.095, currentStock: 30, lowStockThreshold: 10 },
    // Packaging category — placeholder pack sizes
    { name: 'Bread Bags', category: 'packaging', unit: 'count', packSize: 100, packUnit: 'pack', unitCost: 0.07, currentStock: 500, lowStockThreshold: 100 }, // TODO: Funmilola to confirm pack size
    { name: 'Twist Ties', category: 'packaging', unit: 'count', packSize: 100, packUnit: 'pack', unitCost: 0.008, currentStock: 500, lowStockThreshold: 100 }, // TODO: Funmilola to confirm pack size
    { name: 'Mini Stickers', category: 'packaging', unit: 'count', packSize: 100, packUnit: 'pack', unitCost: 0.15, currentStock: 200, lowStockThreshold: 50 }, // TODO: Funmilola to confirm pack size
    { name: 'Mini Loaf Bags', category: 'packaging', unit: 'count', packSize: 100, packUnit: 'pack', unitCost: null, currentStock: 50, lowStockThreshold: 20, trackStock: true }, // TODO: Funmilola to confirm pack size + unit cost
  ]
  await prisma.ingredient.createMany({
    data: ingredients.map((i) => ({ ...i, bakeryId: bakery.id })),
  })

  // Fetch the just-created ingredient rows so mix ingredients can be
  // linked by real ingredient IDs (createMany above doesn't return them).
  const ingredientRecords = await prisma.ingredient.findMany({ where: { bakeryId: bakery.id } })
  const ingredientByName: Record<string, { id: string }> = {}
  for (const rec of ingredientRecords) {
    ingredientByName[rec.name] = { id: rec.id }
  }

  // Exact per-mix recipe for Wazobia Bakery. Gram measurements from the
  // owner are converted to kg here to match the inventory units, so
  // production deductions land in the same unit the stock is tracked in.
  // The four packaging lines are stored as mix ingredients too (so the
  // production planner can deduct them per mix), but the completion logic
  // in production.service.ts decides which packaging actually applies to a
  // given run based on product bagType — see the decision log in CLAUDE.md.
  // TODO: packaging quantities per mix are estimates — confirm with Funmilola.
  const mixIngredients = [
    { name: 'Flour', quantityPerMix: 10, unit: 'kg' }, // 10000g
    { name: 'Sugar', quantityPerMix: 1.4, unit: 'kg' }, // 1400g
    { name: 'Salt', quantityPerMix: 0.16, unit: 'kg' }, // 160g
    { name: 'Improver', quantityPerMix: 0.18, unit: 'kg' }, // 180g
    { name: 'Softener', quantityPerMix: 0.04, unit: 'kg' }, // 40g
    { name: 'Yeast', quantityPerMix: 0.09, unit: 'kg' }, // 90g
    { name: 'Margarine', quantityPerMix: 0.6, unit: 'kg' }, // 600g
    { name: 'Milk', quantityPerMix: 0.5, unit: 'kg' }, // 500g
    { name: 'Eggs', quantityPerMix: 10, unit: 'count' },
    // Regular packaging — applies per mix for standard loaves
    { name: 'Bread Bags', quantityPerMix: 24, unit: 'count' }, // ~24 per mix
    { name: 'Twist Ties', quantityPerMix: 25, unit: 'count' }, // all products
    // Mini loaf packaging — only deducted when Mini Loaves are in the run
    { name: 'Mini Loaf Bags', quantityPerMix: 24, unit: 'count' }, // TODO: confirm per mix
    { name: 'Mini Stickers', quantityPerMix: 24, unit: 'count' }, // mini loaves only
  ]
  await prisma.mixIngredient.createMany({
    data: mixIngredients.map((m) => ({
      bakeryId: bakery.id,
      ingredientId: ingredientByName[m.name].id,
      quantityPerMix: m.quantityPerMix,
      unit: m.unit,
    })),
  })

  const withTotals = (items: { product: ProductName; quantity: number }[]) => {
    const orderItems = items.map((item) => {
      const unitPrice = WHOLESALE_PRICES[item.product]
      return {
        productId: products[item.product].id,
        name: item.product,
        quantity: item.quantity,
        unitPrice,
        totalPrice: item.quantity * unitPrice,
      }
    })
    const totalAmount = orderItems.reduce((sum, item) => sum + item.totalPrice, 0)
    return { items: orderItems, totalAmount }
  }

  const orderSeed: {
    client: string
    status: string
    createdAt: Date
    items: { product: ProductName; quantity: number }[]
  }[] = [
    // --- This week (Monday-Sunday) — drives GET /api/dashboard/summary ---
    {
      client: 'Divine African Store',
      status: 'CONFIRMED',
      createdAt: weekOffset(0),
      items: [
        { product: 'Agege Bread', quantity: 80 },
        { product: 'Mini Loaves', quantity: 40 },
      ],
    },
    {
      client: 'Atlantic Global Grocers',
      status: 'CONFIRMED',
      createdAt: weekOffset(1),
      items: [
        { product: 'Agege Bread', quantity: 120 },
        { product: 'Sardine Bread', quantity: 40 },
      ],
    },
    {
      client: 'Chops Haven',
      status: 'PENDING',
      createdAt: weekOffset(1),
      items: [
        { product: 'Agege Bread', quantity: 100 },
        { product: 'Mini Loaves', quantity: 60 },
        { product: 'Sardine Bread', quantity: 30 },
      ],
    },
    {
      client: 'Isale Eko',
      status: 'CONFIRMED',
      createdAt: weekOffset(2),
      items: [
        { product: 'Agege Bread', quantity: 90 },
        { product: 'Coconut Bread', quantity: 45 },
      ],
    },
    {
      client: 'Olili Foods Inc',
      status: 'PENDING',
      createdAt: weekOffset(0),
      items: [
        { product: 'Agege Bread', quantity: 50 },
        { product: 'Coconut Bread', quantity: 20 },
      ],
    },
    // --- Before this week — history/variety, and proves the dashboard's
    // week-filtering correctly excludes older orders rather than just
    // happening to have no older data to filter out ---
    {
      client: 'Sisi Mimi Market',
      status: 'FULFILLED',
      createdAt: beforeWeek(4),
      items: [
        { product: 'Agege Bread', quantity: 60 },
        { product: 'Coconut Bread', quantity: 30 },
      ],
    },
    {
      client: 'Mickas International Market',
      status: 'FULFILLED',
      createdAt: beforeWeek(11),
      items: [
        { product: 'Agege Bread', quantity: 150 },
        { product: 'Sardine Bread', quantity: 80 },
        { product: 'Mini Loaves', quantity: 100 },
      ],
    },
    {
      client: 'Afro Latino',
      status: 'CONFIRMED',
      createdAt: beforeWeek(8),
      items: [
        { product: 'Agege Bread', quantity: 70 },
        { product: 'Mini Loaves', quantity: 30 },
      ],
    },
    {
      client: 'Divine African Store',
      status: 'FULFILLED',
      createdAt: beforeWeek(13),
      items: [
        { product: 'Agege Bread', quantity: 85 },
        { product: 'Sardine Bread', quantity: 35 },
      ],
    },
    {
      client: 'Chops Haven',
      status: 'CONFIRMED',
      createdAt: beforeWeek(6),
      items: [
        { product: 'Mini Loaves', quantity: 50 },
        { product: 'Coconut Bread', quantity: 25 },
        { product: 'Agege Bread', quantity: 40 },
      ],
    },
  ]

  // Track one order id per client so the seeded ORDER_CREATED WhatsApp
  // messages can link to a real order ("View created order →").
  const orderIdByClient: Record<string, string> = {}
  for (const order of orderSeed) {
    const client = clients[order.client]
    const { items, totalAmount } = withTotals(order.items)
    const created = await prisma.order.create({
      data: {
        bakeryId: bakery.id,
        variant: 'wholesale',
        status: order.status,
        channel: client.channel,
        clientId: client.id,
        customerName: order.client,
        customerContact: 'See client record',
        totalAmount,
        currency: 'CAD',
        createdAt: order.createdAt,
        deletedAt: null,
        items: { create: items },
      },
    })
    orderIdByClient[order.client] = created.id
  }

  // Shift templates — the four staggered production shifts from Wazobia's
  // production plan. startTime/endTime are 24h "HH:MM" strings;
  // crossesMidnight + durationHours are stored (not derived) so the schedule
  // can build concrete shiftDate/shiftEndDate timestamps without re-parsing.
  const shiftTemplates = [
    { name: 'Moulder', startTime: '17:00', endTime: '01:00', crossesMidnight: true, durationHours: 8 },
    { name: 'Mixer / Cutter / Greaser', startTime: '17:00', endTime: '23:00', crossesMidnight: false, durationHours: 6 },
    { name: 'Cutter / Support', startTime: '23:00', endTime: '06:00', crossesMidnight: true, durationHours: 7 },
    { name: 'Cleaner / Pan Greaser', startTime: '01:00', endTime: '06:00', crossesMidnight: false, durationHours: 5 },
  ]
  await prisma.shiftTemplate.createMany({
    data: shiftTemplates.map((s) => ({ ...s, bakeryId: bakery.id })),
  })

  // SOPs from the production plan + end-of-shift checklist. createdById is
  // the primary owner. Content preserves line breaks (rendered
  // whitespace-pre-line); each line becomes a reference checklist item.
  const owner = await prisma.user.findFirstOrThrow({ where: { email: 'lawlahruth@gmail.com' } })
  const sops = [
    {
      title: 'End of shift checklist',
      category: 'Cleaning & Security',
      content: `
- Return everything to where you picked them: knives, scissors, gloves, and the chocolate on the stainless table in the main restaurant
- Lock doors properly, both back and front doors
- Switch off the light
- Ensure the internal temperature is properly set
- Sweep and mop the floor
- Wipe flour away from the cabinet beside the mixer
- Empty trash
- Put off mixer if it's on
      `.trim(),
      order: 1,
    },
    {
      title: 'Phase 1 — Mixing and moulding (5:00 PM – 7:00 PM)',
      category: 'Production',
      content: `
Two staff. Goal: mix and mould all 156 Round 1 loaves and have them proofing by 7:00 PM.

Person B (Mixer/Cutter/Greaser):
- Start greasing pans
- Batch 1: 28 loaves (premix 25 + 3 top-up)
- Once mixer is running, grease pans together with Person A
- Cut and weigh dough
- After cutting, break eggs and measure water for next batch and start mixer
- Repeat cycle for all 6 batches

Person A (Moulder):
- Grease pans alongside Person B at the start
- Once Person B begins cutting, begin moulding
- When ~5 loaves remain to mould, Person B starts next mix
- Grease pans when done moulding
- Repeat cycle for all 6 batches

All 156 loaves moulded, panned, and moved to proofing room or warm oven to kickstart proof. Whoever finishes their task first moves the bread.

Premix system: one 25-loaf premix bag per standard batch + a separate 3-loaf top-up premix for the 28-loaf batches.
      `.trim(),
      order: 2,
    },
    {
      title: 'Phase 2 — Baking Round 1 (8:00 PM – 11:00 PM)',
      category: 'Production',
      content: `
Oven capacity: 27 loaves per load. Bake time: 35 minutes.

- Both staff load the first oven batch together (27 loaves)
- Baking begins
- Both bring out the baked batch together, turn the loaves on the table
- While waiting for loaves to cool before bagging, both grease pans for the next bake
- Next batch loads
- Bag cooled loaves. Count bread for clients. Reload oven with next proofed batch
- Repeat cycle continuously

Batch plan:
Batch 1: 28 loaves mixed → 27 baked (1 overflows to Batch 3)
Batch 2: 28 loaves mixed → 27 baked (1 overflows to Batch 3)
Batch 3: 25 loaves mixed → 27 baked (25 base + 1 overflow from Batch 1 + 1 from Batch 2)
Batches 4–6: 25 loaves each → 25 baked each

Total Round 1: 156 loaves
      `.trim(),
      order: 3,
    },
    {
      title: 'Phase 3 — Round 2 and shift changes (11:00 PM – 6:00 AM)',
      category: 'Production',
      content: `
Round 2 mixing begins at 11 PM. Staff transitions happen at 11 PM and 1 AM.

11:00 PM:
- Person B goes home
- Person C joins — takes over cutting and weighing dough for Round 2
- Person A continues moulding Round 2 dough
- Person C grease new pans coming out of the oven, break eggs and measure water when free
- Baking continues

1:00 AM:
- Round 2 mixing and moulding complete (156 loaves)
- Person A goes home
- Person D joins — begins cleaning the mixer and used pans immediately
- Person C continues cutting support and pan greasing
- Person D grease pans for next production day when free

6:00 AM:
- Person D finishes cleaning, all pans greased for next bake
- Person C finishes shift
- All 312 loaves done
      `.trim(),
      order: 4,
    },
    {
      title: 'Batch quantities and oven plan',
      category: 'Production',
      content: `
Oven capacity: 27 loaves per load
Bake time: 35 minutes
Each round: 156 loaves
Two rounds: 312 loaves per production day

Batch quantities:
Batch 1: 28 loaves mixed → 27 baked (1 overflow to Batch 3)
Batch 2: 28 loaves mixed → 27 baked (1 overflow to Batch 3)
Batch 3: 25 loaves mixed → 27 baked (25 base + 2 overflow)
Batch 4: 25 loaves mixed → 25 baked
Batch 5: 25 loaves mixed → 25 baked
Batch 6: 25 loaves mixed → 25 baked
Total: 156 loaves per round × 2 rounds = 312 loaves per production day

Staff total: 4 staff across staggered shifts — 26 labour hours per production day
      `.trim(),
      order: 5,
    },
  ]
  await prisma.sOP.createMany({
    data: sops.map((s) => ({ ...s, bakeryId: bakery.id, createdById: owner.id })),
  })

  // Recurring weekly costs — auto-populated into each week's OperatingCost
  // rows on the reporting page (see recurring.service.autopopulateWeek).
  const recurringCosts = [
    { category: 'rent', description: 'Rent', defaultAmount: 345.0 },
    { category: 'insurance', description: 'Insurance', defaultAmount: 11.56 },
    { category: 'software', description: 'QuickBooks', defaultAmount: 8.0 },
    { category: 'utilities', description: 'Power', defaultAmount: 91.1 },
    { category: 'bank_charges', description: 'Bank charges', defaultAmount: 10.0 },
  ]
  // Delivery costs to the three New Brunswick cities — pre-populated every
  // week so the owner just adjusts amounts (they vary by driver) rather than
  // adding lines from scratch. Same autopopulation path as fixed costs.
  const deliveryRecurringCosts = [
    { category: 'delivery', description: 'Fredericton delivery', defaultAmount: 70.0 },
    { category: 'delivery', description: 'Saint John delivery', defaultAmount: 175.0 },
    { category: 'delivery', description: 'Moncton delivery', defaultAmount: 40.0 },
  ]
  // Upsert (keyed by the [bakeryId, description] unique constraint) so
  // re-running the seed without a full reset never creates duplicate
  // recurring-cost templates.
  for (const c of [...recurringCosts, ...deliveryRecurringCosts]) {
    await prisma.recurringCost.upsert({
      where: { bakeryId_description: { bakeryId: bakery.id, description: c.description } },
      update: { category: c.category, defaultAmount: c.defaultAmount, currency: 'CAD', isActive: true },
      create: { ...c, bakeryId: bakery.id, currency: 'CAD', isActive: true },
    })
  }

  // Test WhatsApp messages — a realistic mix of auto-created orders and
  // messages that need human review, for exercising the Messages page
  // before real Meta credentials exist. Timestamps are within this week.
  const testMessages = [
    {
      from: '+15061234567',
      body: 'Hi good morning, please add 80 agege bread and 40 sardine bread for this week',
      status: 'ORDER_CREATED',
      requiresReview: false,
      parseAttempted: true,
      clientId: clients['Divine African Store'].id,
      parsedOrderId: orderIdByClient['Divine African Store'] ?? null,
      timestamp: weekOffset(0),
    },
    {
      from: '+15069876543',
      body: 'Hello, we need our usual order please',
      status: 'REVIEW_REQUIRED',
      requiresReview: true,
      parseAttempted: true,
      parseError: 'No quantities specified — cannot determine order',
      clientId: clients['Atlantic Global Grocers'].id,
      timestamp: weekOffset(1),
    },
    {
      from: '+15065551234',
      body: 'Can we get 60 coconut and 30 mini for Thursday',
      status: 'REVIEW_REQUIRED',
      requiresReview: true,
      parseAttempted: true,
      parseError: 'Ambiguous product — "mini" could mean Mini Loaves',
      clientId: null,
      timestamp: weekOffset(1),
    },
    {
      from: '+15067778888',
      body: 'Please we want 100 agege bread this week',
      status: 'ORDER_CREATED',
      requiresReview: false,
      parseAttempted: true,
      clientId: clients['Chops Haven'].id,
      parsedOrderId: orderIdByClient['Chops Haven'] ?? null,
      timestamp: weekOffset(2),
    },
    {
      from: '+15064443333',
      body: 'Good morning! Please cancel our order for this week, we are overstocked',
      status: 'REVIEW_REQUIRED',
      requiresReview: true,
      parseAttempted: true,
      parseError: 'Not an order — cancellation request needs human attention',
      clientId: null,
      timestamp: weekOffset(2),
    },
  ]
  await prisma.whatsAppMessage.createMany({
    data: testMessages.map((m) => ({
      bakeryId: bakery.id,
      from: m.from,
      body: m.body,
      timestamp: m.timestamp,
      direction: 'inbound',
      status: m.status,
      requiresReview: m.requiresReview,
      parseAttempted: m.parseAttempted ?? false,
      parseError: m.parseError ?? null,
      clientId: m.clientId ?? null,
      parsedOrderId: m.parsedOrderId ?? null,
    })),
  })

  console.log(
    'Seeded 1 bakery (labour rate $15.65/hr), 6 users (2 owners + 4 staff), 4 products (8 prices), 8 clients, 10 orders, 13 ingredients (9 ingredient + 4 packaging, all with unit costs except Mini Loaf Bags), 13 mix ingredients, 4 shift templates, 5 SOPs, 8 recurring costs (5 fixed + 3 delivery), 5 WhatsApp messages.',
  )
}

main()
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
