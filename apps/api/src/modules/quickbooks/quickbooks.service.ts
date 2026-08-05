import type { Client, PayrollExportRow, QBPaymentStatus } from '@bakeryops/shared'
import { prisma } from '../../lib/prisma.js'

// Sandbox vs production QuickBooks API host.
function qbBaseUrl(): string {
  return process.env.QUICKBOOKS_ENVIRONMENT === 'production'
    ? (process.env.QUICKBOOKS_PRODUCTION_BASE_URL ?? 'https://quickbooks.api.intuit.com')
    : (process.env.QUICKBOOKS_SANDBOX_BASE_URL ?? 'https://sandbox-quickbooks.api.intuit.com')
}

// --- Minimal shapes of the QuickBooks API responses we read ---
interface QBTokenResponse {
  access_token: string
  refresh_token: string
  expires_in: number
}
interface QBFault {
  Fault?: { Error?: Array<{ Message?: string }> }
}

export class QuickBooksNotConnectedError extends Error {
  constructor() {
    super('QuickBooks not connected')
    this.name = 'QuickBooksNotConnectedError'
  }
}

// --- Action logging (audit trail) ---
async function logQBAction(
  bakeryId: string,
  action: string,
  entityType: string,
  entityId: string | null,
  status: string,
  request: unknown,
  response: unknown,
  error?: string,
) {
  try {
    await prisma.quickBooksLog.create({
      data: {
        bakeryId,
        action,
        entityType,
        entityId,
        status,
        request: (request ?? undefined) as object | undefined,
        response: (response ?? undefined) as object | undefined,
        error,
      },
    })
  } catch (err) {
    console.error('[quickbooks] failed to write audit log', err)
  }
}

// --- Token management ---
async function refreshTokens(bakeryId: string, refreshToken: string) {
  const credentials = Buffer.from(
    `${process.env.QUICKBOOKS_CLIENT_ID}:${process.env.QUICKBOOKS_CLIENT_SECRET}`,
  ).toString('base64')

  const response = await fetch(process.env.QUICKBOOKS_TOKEN_URL!, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${credentials}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }),
  })
  if (!response.ok) throw new Error('QuickBooks token refresh failed')

  const data = (await response.json()) as QBTokenResponse
  const bakery = await prisma.bakery.update({
    where: { id: bakeryId },
    data: {
      qbAccessToken: data.access_token,
      qbRefreshToken: data.refresh_token,
      qbTokenExpiresAt: new Date(Date.now() + data.expires_in * 1000),
    },
  })
  return { accessToken: data.access_token, realmId: bakery.qbRealmId! }
}

// Returns a valid access token + realm, refreshing if within 5 min of expiry.
async function getTokens(bakeryId: string): Promise<{ accessToken: string; realmId: string }> {
  const bakery = await prisma.bakery.findUnique({ where: { id: bakeryId } })
  if (!bakery?.qbIsConnected) throw new QuickBooksNotConnectedError()

  const expiresAt = bakery.qbTokenExpiresAt
  const needsRefresh = !expiresAt || expiresAt < new Date(Date.now() + 5 * 60 * 1000)
  if (needsRefresh && bakery.qbRefreshToken) {
    return refreshTokens(bakeryId, bakery.qbRefreshToken)
  }
  return { accessToken: bakery.qbAccessToken!, realmId: bakery.qbRealmId! }
}

// --- OAuth flow ---
function getAuthUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: process.env.QUICKBOOKS_CLIENT_ID ?? '',
    response_type: 'code',
    scope: 'com.intuit.quickbooks.accounting',
    redirect_uri: process.env.QUICKBOOKS_REDIRECT_URI ?? '',
    state,
  })
  return `${process.env.QUICKBOOKS_AUTH_URL}?${params.toString()}`
}

async function handleCallback(bakeryId: string, code: string, realmId: string) {
  const credentials = Buffer.from(
    `${process.env.QUICKBOOKS_CLIENT_ID}:${process.env.QUICKBOOKS_CLIENT_SECRET}`,
  ).toString('base64')

  const response = await fetch(process.env.QUICKBOOKS_TOKEN_URL!, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${credentials}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: process.env.QUICKBOOKS_REDIRECT_URI!,
    }),
  })
  if (!response.ok) throw new Error('QuickBooks token exchange failed')

  const data = (await response.json()) as QBTokenResponse
  await prisma.bakery.update({
    where: { id: bakeryId },
    data: {
      qbAccessToken: data.access_token,
      qbRefreshToken: data.refresh_token,
      qbRealmId: realmId,
      qbTokenExpiresAt: new Date(Date.now() + data.expires_in * 1000),
      qbConnectedAt: new Date(),
      qbIsConnected: true,
    },
  })
  await logQBAction(bakeryId, 'connect', 'bakery', bakeryId, 'success', null, null)
}

async function disconnect(bakeryId: string) {
  await prisma.bakery.update({
    where: { id: bakeryId },
    data: {
      qbAccessToken: null,
      qbRefreshToken: null,
      qbRealmId: null,
      qbTokenExpiresAt: null,
      qbConnectedAt: null,
      qbIsConnected: false,
    },
  })
  await logQBAction(bakeryId, 'disconnect', 'bakery', bakeryId, 'success', null, null)
}

async function getConnectionStatus(bakeryId: string) {
  const bakery = await prisma.bakery.findUnique({ where: { id: bakeryId } })
  return {
    isConnected: bakery?.qbIsConnected ?? false,
    connectedAt: bakery?.qbConnectedAt ?? undefined,
    realmId: bakery?.qbRealmId ?? undefined,
    tokenExpiresAt: bakery?.qbTokenExpiresAt ?? undefined,
  }
}

// --- Customer management ---
async function findOrCreateCustomer(bakeryId: string, client: Client): Promise<string> {
  if (client.qbCustomerId) return client.qbCustomerId

  const { accessToken, realmId } = await getTokens(bakeryId)

  // Search for an existing customer by display name.
  const query = `SELECT * FROM Customer WHERE DisplayName='${client.name.replace(/'/g, "\\'")}'`
  const searchResponse = await fetch(
    `${qbBaseUrl()}/v3/company/${realmId}/query?query=${encodeURIComponent(query)}`,
    { headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' } },
  )
  const searchData = (await searchResponse.json()) as {
    QueryResponse?: { Customer?: Array<{ Id: string }> }
  }
  const existing = searchData.QueryResponse?.Customer?.[0]
  if (existing) {
    await prisma.client.update({
      where: { id: client.id },
      data: { qbCustomerId: existing.Id, qbCustomerSyncedAt: new Date() },
    })
    return existing.Id
  }

  // Create a new customer.
  const createResponse = await fetch(`${qbBaseUrl()}/v3/company/${realmId}/customer`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      DisplayName: client.name,
      PrimaryEmailAddr: client.email ? { Address: client.email } : undefined,
      PrimaryPhone: client.phone ? { FreeFormNumber: client.phone } : undefined,
      BillAddr: client.address ? { Line1: client.address, City: client.city } : undefined,
    }),
  })
  const createData = (await createResponse.json()) as { Customer: { Id: string } }
  const qbCustomerId = createData.Customer.Id
  await prisma.client.update({
    where: { id: client.id },
    data: { qbCustomerId, qbCustomerSyncedAt: new Date() },
  })
  await logQBAction(bakeryId, 'create_customer', 'client', client.id, 'success', null, createData)
  return qbCustomerId
}

// --- Invoice creation ---
async function createInvoice(bakeryId: string, orderId: string) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { client: true, items: { include: { product: true } } },
  })
  if (!order) throw new Error('Order not found')
  if (!order.client) throw new Error('Order has no client — cannot invoice')
  if (order.qbInvoiceId) throw new Error('Invoice already exists for this order')

  const { accessToken, realmId } = await getTokens(bakeryId)
  const qbCustomerId = await findOrCreateCustomer(bakeryId, order.client as unknown as Client)

  const dueDate = new Date()
  dueDate.setDate(dueDate.getDate() + 30) // net 30

  // Invoice what was actually delivered when that has been recorded, otherwise
  // what was ordered. A short-delivered order must not be billed at the ordered
  // quantity. Where the two differ, the ordered figure is kept in the line
  // description so the client can see why the invoice doesn't match their order.
  const lineItems = order.items.map((item, index) => {
    const quantity = item.deliveredQuantity ?? item.quantity
    const variance = item.deliveredQuantity !== null && item.deliveredQuantity !== item.quantity
    return {
      Id: String(index + 1),
      LineNum: index + 1,
      Amount: Math.round(quantity * item.unitPrice * 100) / 100,
      DetailType: 'SalesItemLineDetail',
      SalesItemLineDetail: {
        // TODO: map to real QB item IDs when products are set up in QuickBooks.
        ItemRef: { value: '1', name: 'Services' },
        Qty: quantity,
        UnitPrice: item.unitPrice,
      },
      Description:
        `${item.name} × ${quantity} @ $${item.unitPrice.toFixed(2)}` +
        (variance ? ` (ordered: ${item.quantity})` : ''),
    }
  })

  const invoicePayload = {
    CustomerRef: { value: qbCustomerId },
    DueDate: dueDate.toISOString().split('T')[0],
    CurrencyRef: { value: order.currency },
    Line: lineItems,
    BillEmail: order.client.email ? { Address: order.client.email } : undefined,
    // NeedToSend tells QuickBooks to email the invoice automatically.
    EmailStatus: order.client.email ? 'NeedToSend' : 'NotSet',
  }

  let responseData: (QBFault & { Invoice?: { Id: string; DocNumber: string } }) | null = null
  try {
    const response = await fetch(`${qbBaseUrl()}/v3/company/${realmId}/invoice`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(invoicePayload),
    })
    responseData = (await response.json()) as QBFault & { Invoice?: { Id: string; DocNumber: string } }
    if (!response.ok || !responseData.Invoice) {
      throw new Error(responseData.Fault?.Error?.[0]?.Message ?? 'Invoice creation failed')
    }

    const qbInvoice = responseData.Invoice
    await prisma.order.update({
      where: { id: orderId },
      data: {
        qbInvoiceId: qbInvoice.Id,
        qbInvoiceNumber: qbInvoice.DocNumber,
        qbInvoiceSyncedAt: new Date(),
        qbPaymentStatus: 'unpaid',
      },
    })
    await logQBAction(bakeryId, 'create_invoice', 'order', orderId, 'success', invoicePayload, responseData)
    return { qbInvoiceId: qbInvoice.Id, qbInvoiceNumber: qbInvoice.DocNumber, syncedAt: new Date() }
  } catch (error) {
    await logQBAction(
      bakeryId,
      'create_invoice',
      'order',
      orderId,
      'failed',
      invoicePayload,
      responseData,
      error instanceof Error ? error.message : 'Unknown error',
    )
    throw error
  }
}

// --- Payment sync ---
async function syncPaymentStatus(bakeryId: string, orderId: string) {
  const order = await prisma.order.findUnique({ where: { id: orderId } })
  if (!order?.qbInvoiceId) throw new Error('No QuickBooks invoice linked to this order')

  const { accessToken, realmId } = await getTokens(bakeryId)
  const response = await fetch(`${qbBaseUrl()}/v3/company/${realmId}/invoice/${order.qbInvoiceId}`, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
  })
  const data = (await response.json()) as { Invoice: { Balance: number; TotalAmt: number } }
  const invoice = data.Invoice

  let paymentStatus: QBPaymentStatus = 'unpaid'
  if (invoice.Balance === 0) paymentStatus = 'paid'
  else if (invoice.Balance < invoice.TotalAmt) paymentStatus = 'partial'

  await prisma.order.update({
    where: { id: orderId },
    data: { qbPaymentStatus: paymentStatus, qbPaymentSyncedAt: new Date() },
  })
  await logQBAction(bakeryId, 'sync_payment', 'order', orderId, 'success', null, data)
  return { paymentStatus, balance: invoice.Balance, total: invoice.TotalAmt }
}

async function syncAllPayments(bakeryId: string) {
  const unpaidOrders = await prisma.order.findMany({
    where: { bakeryId, qbInvoiceId: { not: null }, qbPaymentStatus: { in: ['unpaid', 'partial'] } },
  })
  const results: Array<Record<string, unknown>> = []
  for (const order of unpaidOrders) {
    try {
      const result = await syncPaymentStatus(bakeryId, order.id)
      results.push({ orderId: order.id, ...result, success: true })
    } catch (error) {
      results.push({
        orderId: order.id,
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      })
    }
  }
  return results
}

// --- Payroll export ---
async function generatePayrollExport(bakeryId: string, userId: string, periodStart: Date, periodEnd: Date) {
  const bakery = await prisma.bakery.findUnique({ where: { id: bakeryId } })
  const labourRate = bakery?.labourRatePerHour ?? 15.65

  const staff = await prisma.user.findMany({
    where: { bakeryId, isActive: true, role: { not: 'OWNER' } },
  })

  const rows: PayrollExportRow[] = []
  for (const member of staff) {
    const clockEvents = await prisma.clockEvent.findMany({
      where: { userId: member.id, bakeryId, clockedAt: { gte: periodStart, lte: periodEnd } },
      orderBy: { clockedAt: 'asc' },
    })

    const shifts: PayrollExportRow['shifts'] = []
    let openClockIn: (typeof clockEvents)[number] | null = null
    for (const event of clockEvents) {
      if (event.type === 'CLOCK_IN') {
        openClockIn = event
      } else if (event.type === 'CLOCK_OUT' && openClockIn) {
        let durationMs = event.clockedAt.getTime() - openClockIn.clockedAt.getTime()
        if (durationMs < 0) durationMs += 24 * 60 * 60 * 1000 // overnight
        const hoursWorked = Math.round((durationMs / (1000 * 60 * 60)) * 100) / 100
        shifts.push({
          date: openClockIn.clockedAt,
          shiftName: 'Production shift',
          hoursWorked,
          clockIn: openClockIn.clockedAt,
          clockOut: event.clockedAt,
        })
        openClockIn = null
      }
    }

    const totalHours = Math.round(shifts.reduce((sum, s) => sum + s.hoursWorked, 0) * 100) / 100
    rows.push({
      staffName: member.name,
      staffEmail: member.email,
      weekOf: periodStart,
      totalHours,
      labourRate,
      totalPay: Math.round(totalHours * labourRate * 100) / 100,
      shifts,
    })
  }

  const totalHours = Math.round(rows.reduce((sum, r) => sum + r.totalHours, 0) * 100) / 100
  const totalCost = Math.round(rows.reduce((sum, r) => sum + r.totalPay, 0) * 100) / 100

  const startKey = periodStart.toISOString().split('T')[0]
  const endKey = periodEnd.toISOString().split('T')[0]
  const csvContent = [
    'Staff Name,Email,Period Start,Period End,Total Hours,Rate,Total Pay',
    ...rows.map(
      (r) => `"${r.staffName}","${r.staffEmail}","${startKey}","${endKey}",${r.totalHours},${r.labourRate},${r.totalPay}`,
    ),
  ].join('\n')

  await prisma.payrollExport.create({
    data: {
      bakeryId,
      periodStart,
      periodEnd,
      exportedById: userId,
      totalHours,
      totalCost,
      staffCount: rows.length,
      fileContent: csvContent,
      status: 'exported',
    },
  })

  return { periodStart, periodEnd, totalHours, totalCost, staffCount: rows.length, rows, csvContent }
}

function getExports(bakeryId: string) {
  return prisma.payrollExport.findMany({
    where: { bakeryId },
    orderBy: { exportedAt: 'desc' },
    select: {
      id: true,
      periodStart: true,
      periodEnd: true,
      exportedAt: true,
      totalHours: true,
      totalCost: true,
      staffCount: true,
      status: true,
    },
  })
}

function getExportFile(bakeryId: string, id: string) {
  return prisma.payrollExport.findFirst({ where: { id, bakeryId } })
}

function getLogs(bakeryId: string) {
  return prisma.quickBooksLog.findMany({ where: { bakeryId }, orderBy: { createdAt: 'desc' }, take: 100 })
}

export const quickbooksService = {
  getAuthUrl,
  handleCallback,
  disconnect,
  getConnectionStatus,
  findOrCreateCustomer,
  createInvoice,
  syncPaymentStatus,
  syncAllPayments,
  generatePayrollExport,
  getExports,
  getExportFile,
  getLogs,
}
