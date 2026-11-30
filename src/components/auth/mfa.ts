'use client'

/**
 * Helpers de MFA (TOTP) no navegador — Supabase Auth MFA API.
 * Usados pelo passo de código no /login e por Settings › Segurança.
 */
import { supabase } from '@/lib/supabase'

export type TotpFactor = {
  id: string
  friendly_name?: string
  factor_type: string
  status: 'verified' | 'unverified'
  created_at: string
  updated_at: string
  last_challenged_at?: string
}

export type MfaStatus = {
  ok: boolean
  aal: 'aal1' | 'aal2'
  has_verified_factor: boolean
  required: boolean
  enforced: boolean
  grace_until: string | null
  requiring_properties: Array<{ property_id: string; property_name: string | null; role: string; grace_until: string | null; enforced: boolean }>
  recovery_codes_remaining: number
  recovery_codes_generated_at: string | null
}

/** Mensagem calma + código mono para erros do Auth/RPC. */
export function mfaErrorMessage(err: { code?: string; message?: string } | string | null | undefined): { message: string; code: string } {
  const code = typeof err === 'string' ? err : err?.code || ''
  const msg = typeof err === 'string' ? '' : err?.message || ''
  const lower = `${code} ${msg}`.toLowerCase()
  if (lower.includes('mfa_verification_failed') || lower.includes('invalid totp') || lower.includes('invalid_code'))
    return { message: 'Código incorreto. Confira o app autenticador e tente de novo.', code: 'MFA-401' }
  if (lower.includes('challenge_expired') || lower.includes('expired'))
    return { message: 'O código expirou. Use o próximo que aparecer no app.', code: 'MFA-408' }
  if (lower.includes('rate_limited') || lower.includes('rate limit') || lower.includes('too many'))
    return { message: 'Muitas tentativas. Aguarde 15 minutos e tente de novo.', code: 'MFA-429' }
  if (lower.includes('enroll_not_enabled') || lower.includes('mfa_totp_enroll'))
    return { message: 'A verificação em duas etapas está desligada no servidor de autenticação.', code: 'MFA-503' }
  if (lower.includes('too_many_enrolled') || lower.includes('maximum'))
    return { message: 'Limite de autenticadores atingido. Remova um antes de adicionar outro.', code: 'MFA-409' }
  if (lower.includes('aal2') || lower.includes('insufficient_aal'))
    return { message: 'Confirme com o código do autenticador para continuar.', code: 'MFA-403' }
  if (lower.includes('name_conflict'))
    return { message: 'Já existe um autenticador com esse nome. Tente de novo.', code: 'MFA-409' }
  return { message: 'Não foi possível concluir. Tente de novo em um momento.', code: code ? `MFA-${code.slice(0, 18)}` : 'MFA-500' }
}

export async function listTotpFactors(): Promise<{ verified: TotpFactor[]; all: TotpFactor[] }> {
  const { data, error } = await supabase.auth.mfa.listFactors()
  if (error || !data) return { verified: [], all: [] }
  const all = (data.all ?? []).filter((f) => f.factor_type === 'totp') as TotpFactor[]
  return { verified: all.filter((f) => f.status === 'verified'), all }
}

export async function currentAal(): Promise<{ current: string | null; next: string | null }> {
  const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
  return { current: data?.currentLevel ?? null, next: data?.nextLevel ?? null }
}

/** Verifica um código TOTP do fator (eleva a sessão para AAL2). */
export async function verifyTotp(factorId: string, code: string) {
  const clean = code.replace(/\D/g, '')
  return supabase.auth.mfa.challengeAndVerify({ factorId, code: clean })
}

export async function logMfaEvent(event: 'enrolled' | 'unenrolled' | 'challenge_failed' | 'verified', factorId?: string) {
  try {
    await supabase.rpc('auth_mfa_log', { p_event: event, p_factor_id: factorId ?? null })
  } catch {
    /* auditoria best-effort */
  }
}

export async function fetchMfaStatus(): Promise<MfaStatus | null> {
  const { data, error } = await supabase.rpc('auth_mfa_status')
  if (error || !data) return null
  const s = data as MfaStatus
  return s.ok ? s : null
}

export function formatSecret(secret: string): string {
  return secret.replace(/\s/g, '').replace(/(.{4})/g, '$1 ').trim()
}

export function formatDateTimeBR(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export function formatDateBR(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })
}

export const ROLE_LABEL: Record<string, string> = {
  owner: 'Proprietário',
  manager: 'Gerente',
  staff: 'Equipe',
}
