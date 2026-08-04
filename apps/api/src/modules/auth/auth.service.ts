import crypto from 'node:crypto'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import type { InviteUserDTO, UserRole } from '@bakeryops/shared'
import { prisma } from '../../lib/prisma.js'
import { resend, RESEND_FROM_EMAIL } from '../../lib/resend.js'

export interface TokenPayload {
  userId: string
  email: string
  role: string
  bakeryId: string
  portalVariant: string
}

export interface LoginResult {
  user: {
    id: string
    name: string
    preferredName?: string
    email: string
    role: string
    bakeryId: string
    portalVariant: string
  }
  token: string
}

// Generic on purpose — never tell a caller which field was wrong. If this
// said "user not found" vs "wrong password", an attacker could enumerate
// which emails have accounts.
const INVALID_CREDENTIALS_MESSAGE = 'Invalid email or password'
const RESET_LINK_INVALID_MESSAGE = 'Reset link is invalid or has expired'
export const EMAIL_IN_USE_MESSAGE = 'A user with that email already exists'
export const CANNOT_DEACTIVATE_SELF_MESSAGE = 'You cannot deactivate your own account'
export const USER_NOT_FOUND_MESSAGE = 'User not found'
const RESET_TOKEN_TTL_MS = 60 * 60 * 1000 // 1 hour
const BCRYPT_ROUNDS = 12

function toTeamMember(user: {
  id: string
  name: string
  preferredName: string | null
  email: string
  role: string
  portalVariant: string
  whatsappNumber?: string | null
  isActive: boolean
}) {
  return {
    id: user.id,
    name: user.name,
    preferredName: user.preferredName ?? undefined,
    email: user.email,
    role: user.role as UserRole,
    portalVariant: user.portalVariant as 'retail' | 'wholesale',
    whatsappNumber: user.whatsappNumber ?? undefined,
    isActive: user.isActive,
  }
}

// Errors we throw on purpose, with a message that's already safe to show
// a client (see INVALID_CREDENTIALS_MESSAGE / RESET_LINK_INVALID_MESSAGE
// above). Every method below catches unexpected failures (a Prisma
// hiccup, Resend being down, etc.) purely to log them for visibility
// before rethrowing — it never swallows or reshapes an error, expected or
// not, since the route layer's instanceof/message checks depend on the
// original error passing through unchanged.
const KNOWN_MESSAGES = new Set([INVALID_CREDENTIALS_MESSAGE, RESET_LINK_INVALID_MESSAGE])

function logIfUnexpected(scope: string, err: unknown): void {
  const isKnown = err instanceof Error && KNOWN_MESSAGES.has(err.message)
  if (!isKnown) {
    console.error(`[auth.service:${scope}]`, err)
  }
}

function signToken(payload: TokenPayload, rememberMe: boolean): string {
  const expiresIn = rememberMe
    ? (process.env.JWT_REMEMBER_ME_EXPIRES_IN ?? '7d')
    : (process.env.JWT_EXPIRES_IN ?? '24h')
  // JWT_SECRET's presence is guaranteed by the fail-fast check in
  // index.ts, which runs before any request can reach here.
  return jwt.sign(payload, process.env.JWT_SECRET as string, {
    expiresIn: expiresIn as jwt.SignOptions['expiresIn'],
  })
}

function hashResetToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex')
}

async function login(email: string, password: string, rememberMe: boolean): Promise<LoginResult> {
  try {
    const user = await prisma.user.findUnique({ where: { email } })
    if (!user) {
      throw new Error(INVALID_CREDENTIALS_MESSAGE)
    }

    const passwordMatches = await bcrypt.compare(password, user.password)
    if (!passwordMatches) {
      throw new Error(INVALID_CREDENTIALS_MESSAGE)
    }

    const payload: TokenPayload = {
      userId: user.id,
      email: user.email,
      role: user.role,
      bakeryId: user.bakeryId,
      portalVariant: user.portalVariant,
    }
    const token = signToken(payload, rememberMe)

    return {
      user: {
        id: user.id,
        name: user.name,
        preferredName: user.preferredName ?? undefined,
        email: user.email,
        role: user.role,
        bakeryId: user.bakeryId,
        portalVariant: user.portalVariant,
      },
      token,
    }
  } catch (err) {
    logIfUnexpected('login', err)
    throw err
  }
}

// JWTs are stateless — there is no server-side session to invalidate, so
// "logging out" is entirely a client-side action (discard the stored
// token). This exists so the service's method set matches the brief and
// so future work (e.g. a token denylist for immediate revocation) has an
// obvious place to live — no route calls it today.
async function logout(): Promise<void> {
  return Promise.resolve()
}

async function forgotPassword(email: string): Promise<void> {
  try {
    const user = await prisma.user.findUnique({ where: { email } })
    if (!user) {
      // Never reveal whether an email exists in the system — return
      // silently, exactly as if the email had been found and sent.
      return
    }

    const rawToken = crypto.randomBytes(32).toString('hex')
    const hashedToken = hashResetToken(rawToken)
    const expiry = new Date(Date.now() + RESET_TOKEN_TTL_MS)

    await prisma.user.update({
      where: { id: user.id },
      data: { passwordResetToken: hashedToken, passwordResetExpiry: expiry },
    })

    const resetUrl = `${process.env.APP_URL}/reset-password?token=${rawToken}`

    await resend.emails.send({
      from: RESEND_FROM_EMAIL,
      to: user.email,
      subject: 'Reset your bakeryops password',
      text: `Hi ${user.name},\n\nSomeone requested a password reset for your bakeryops account. If this was you, set a new password here:\n\n${resetUrl}\n\nThis link expires in 1 hour. If you didn't request this, you can ignore this email — your password won't change.\n\n— bakeryops`,
    })
  } catch (err) {
    // Logged but never rethrown — forgotPassword must always resolve
    // silently from the caller's point of view (see auth.routes.ts, which
    // doesn't even await this), so a Resend outage can't leak whether the
    // email existed by producing a different response than the happy path.
    logIfUnexpected('forgotPassword', err)
  }
}

async function resetPassword(token: string, newPassword: string): Promise<void> {
  try {
    const hashedToken = hashResetToken(token)

    const user = await prisma.user.findFirst({
      where: {
        passwordResetToken: hashedToken,
        passwordResetExpiry: { gt: new Date() },
      },
    })
    if (!user) {
      throw new Error(RESET_LINK_INVALID_MESSAGE)
    }

    const hashedPassword = await bcrypt.hash(newPassword, BCRYPT_ROUNDS)

    await prisma.user.update({
      where: { id: user.id },
      data: {
        password: hashedPassword,
        passwordResetToken: null,
        passwordResetExpiry: null,
      },
    })

    await resend.emails.send({
      from: RESEND_FROM_EMAIL,
      to: user.email,
      subject: 'Your bakeryops password was changed',
      text: `Hi ${user.name},\n\nYour bakeryops password was just changed. If this wasn't you, contact your bakery's owner immediately.\n\n— bakeryops`,
    })
  } catch (err) {
    logIfUnexpected('resetPassword', err)
    throw err
  }
}

async function verifyToken(token: string): Promise<TokenPayload> {
  try {
    return jwt.verify(token, process.env.JWT_SECRET as string) as TokenPayload
  } catch (err) {
    // Expected traffic here (expired/tampered tokens) — not logged as an
    // anomaly, just rethrown for auth.middleware.ts to turn into a 401.
    throw err
  }
}

function listTeam(bakeryId: string) {
  return prisma.user
    .findMany({ where: { bakeryId }, orderBy: { createdAt: 'asc' } })
    .then((users) => users.map(toTeamMember))
}

// Creates a user with a random temporary password, emails them their
// credentials, and returns that password to the caller so the (owner-only)
// Settings UI can display it for hand-off over WhatsApp. Email delivery is
// best-effort — Resend's current test sender only reaches the account's own
// verified address — so the owner has to be able to read the credentials off
// the screen regardless of whether the email lands. The password is still
// never logged. First-login password change is prompted in the email
// (enforcement is a separate, still-open TODO).
async function inviteUser(bakeryId: string, inviterName: string, data: InviteUserDTO) {
  const existing = await prisma.user.findUnique({ where: { email: data.email } })
  if (existing) {
    throw new Error(EMAIL_IN_USE_MESSAGE)
  }

  const tempPassword = crypto.randomBytes(8).toString('hex')
  const hashedPassword = await bcrypt.hash(tempPassword, BCRYPT_ROUNDS)

  const user = await prisma.user.create({
    data: {
      name: data.name,
      email: data.email,
      role: data.role,
      portalVariant: data.portalVariant,
      whatsappNumber: data.whatsappNumber ?? null,
      password: hashedPassword,
      bakeryId,
      isActive: true,
    },
  })

  const appUrl = process.env.APP_URL ?? 'http://localhost:5174'
  let emailDelivered = false
  try {
    await resend.emails.send({
      from: RESEND_FROM_EMAIL,
      to: user.email,
      subject: "You've been invited to Wazobia Bakery on BakeryOps",
      text: `Hi ${data.name},\n\n${inviterName} has added you to Wazobia Bakery on BakeryOps.\n\nYour login details:\nEmail: ${data.email}\nTemporary password: ${tempPassword}\n\nSign in at: ${appUrl}/login\n\nPlease change your password after your first login.`,
    })
    emailDelivered = true
  } catch (err) {
    // Surface send failures for visibility, but the user was created and the
    // caller still gets the temp password to pass on by hand.
    console.error('[auth.service:inviteUser] email send failed', err)
  }

  return { ...toTeamMember(user), temporaryPassword: tempPassword, emailDelivered }
}

async function deactivateUser(userId: string, bakeryId: string, requestingUserId: string) {
  if (userId === requestingUserId) {
    throw new Error(CANNOT_DEACTIVATE_SELF_MESSAGE)
  }
  const user = await prisma.user.findFirst({ where: { id: userId, bakeryId } })
  if (!user) {
    throw new Error(USER_NOT_FOUND_MESSAGE)
  }
  const updated = await prisma.user.update({ where: { id: userId }, data: { isActive: false } })
  return toTeamMember(updated)
}

async function updateUserRole(userId: string, bakeryId: string, role: UserRole) {
  const user = await prisma.user.findFirst({ where: { id: userId, bakeryId } })
  if (!user) {
    throw new Error(USER_NOT_FOUND_MESSAGE)
  }
  const updated = await prisma.user.update({ where: { id: userId }, data: { role } })
  return toTeamMember(updated)
}

// Update editable team-member fields: name, email, and the WhatsApp number
// (used for shift reminders + availability requests). A `null` whatsappNumber
// clears it. Changing the email is guarded against colliding with another
// user's email (the column is @unique).
async function updateUser(
  userId: string,
  bakeryId: string,
  data: { whatsappNumber?: string | null; name?: string; email?: string },
) {
  const user = await prisma.user.findFirst({ where: { id: userId, bakeryId } })
  if (!user) {
    throw new Error(USER_NOT_FOUND_MESSAGE)
  }

  // Only check uniqueness when the email actually changes — a no-op edit
  // (same address) must not trip the "already in use" guard against itself.
  if (data.email !== undefined && data.email !== user.email) {
    const existing = await prisma.user.findUnique({ where: { email: data.email } })
    if (existing && existing.id !== userId) {
      throw new Error(EMAIL_IN_USE_MESSAGE)
    }
  }

  const updated = await prisma.user.update({
    where: { id: userId },
    data: {
      ...(data.whatsappNumber !== undefined ? { whatsappNumber: data.whatsappNumber } : {}),
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.email !== undefined ? { email: data.email } : {}),
    },
  })
  return toTeamMember(updated)
}

export const authService = {
  login,
  logout,
  forgotPassword,
  resetPassword,
  verifyToken,
  listTeam,
  inviteUser,
  deactivateUser,
  updateUserRole,
  updateUser,
}
