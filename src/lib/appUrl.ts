/**
 * URL pública do app Mobius Hotel, sem barra final.
 *
 * Ordem: NEXT_PUBLIC_MOBIUS_URL → NEXT_PUBLIC_DOMUS_URL (legado) →
 * NEXT_PUBLIC_CASA_COACH_URL (legado) → domínio de produção atual.
 * Permite migrar o nome da env na Vercel sem quebrar deploys existentes.
 */
const PRODUCTION_FALLBACK = 'https://domus-nu-three.vercel.app'

export function appUrl(): string {
  const raw =
    process.env.NEXT_PUBLIC_MOBIUS_URL ||
    process.env.NEXT_PUBLIC_DOMUS_URL ||
    process.env.NEXT_PUBLIC_CASA_COACH_URL ||
    PRODUCTION_FALLBACK
  return raw.replace(/\/+$/, '')
}
