/**
 * Leitura de credenciais de integração — SOMENTE no servidor (rotas de API,
 * edge/cron). Usa o service role porque a coluna `secrets` não é legível
 * por usuários autenticados (migration 106).
 *
 * Nunca importe este arquivo em componentes 'use client'.
 */
import 'server-only'
import { getServiceClient } from '@/lib/supabase'
import type { IntegrationKind } from './registry'

export type PropertyIntegration = {
  propertyId: string
  kind: IntegrationKind
  provider: string
  mode: 'sandbox' | 'live'
  status: 'disconnected' | 'pending' | 'connected' | 'error'
  config: Record<string, unknown>
  secrets: Record<string, string>
}

export async function getPropertyIntegration(
  propertyId: string,
  kind: IntegrationKind,
): Promise<PropertyIntegration | null> {
  const svc = getServiceClient()
  const { data, error } = await svc
    .from('property_integrations')
    .select('property_id, kind, provider, mode, status, config, secrets')
    .eq('property_id', propertyId)
    .eq('kind', kind)
    .maybeSingle()
  if (error || !data) return null
  return {
    propertyId: data.property_id,
    kind: data.kind,
    provider: data.provider,
    mode: data.mode,
    status: data.status,
    config: (data.config ?? {}) as Record<string, unknown>,
    secrets: (data.secrets ?? {}) as Record<string, string>,
  }
}

/** Integração utilizável = existe, tem provedor e não está desconectada. */
export function isUsable(i: PropertyIntegration | null): i is PropertyIntegration {
  return !!i && i.status !== 'disconnected' && Object.keys(i.secrets).length > 0
}

export async function setIntegrationStatus(
  propertyId: string,
  kind: IntegrationKind,
  status: PropertyIntegration['status'],
  error: string | null = null,
) {
  const svc = getServiceClient()
  await svc.rpc('integration_set_status', {
    p_property_id: propertyId,
    p_kind: kind,
    p_status: status,
    p_error: error,
  })
}
