import { Resend } from 'resend'

// TODO: process.env.RESEND_API_KEY is guaranteed present by the fail-fast
// check in index.ts, which runs before any route (and therefore before
// this module is ever used) — but that coupling is implicit. Worth
// revisiting once a validated env schema (see index.ts TODO) makes it
// explicit.
export const resend = new Resend(process.env.RESEND_API_KEY)

export const RESEND_FROM_EMAIL = process.env.RESEND_FROM_EMAIL ?? 'onboarding@resend.dev'
