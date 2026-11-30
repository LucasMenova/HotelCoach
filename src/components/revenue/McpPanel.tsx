'use client'

/**
 * Distribuição para assistentes de IA: servidor MCP somente-leitura do
 * hotel (disponibilidade, tarifas, informações e link de reserva direta),
 * com chave própria, limite por minuto e registro de chamadas.
 */
import { useCallback, useMemo, useState } from 'react'
import { Bot, Copy, KeyRound, Power, Save } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import { Modal } from '@/components/shared/Modal'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import type { McpEndpointInfo } from '@/lib/revenue/types'
import { Field, KpiTile, Pill, SectionHead, SkeletonBlock, formatDateTime, rpcErrorLabel } from './ui'

const TOOL_LABEL: Record<string, string> = {
  hotel_info: 'informações do hotel',
  availability: 'disponibilidade',
  rates: 'tarifas',
  booking_link: 'link de reserva',
  initialize: 'conexão',
  'server/discover': 'descoberta',
  'tools/list': 'lista de ferramentas',
  ping: 'ping',
  __auth: 'autenticação',
}

export function McpPanel({ propertyId, canManage }: { propertyId: string; canManage: boolean }) {
  const { tt } = useTheme()
  const { confirm, ConfirmHost } = useConfirm()
  const [loading, setLoading] = useState(true)
  const [info, setInfo] = useState<McpEndpointInfo | null>(null)
  const [form, setForm] = useState({ enabled: false, rate: 30, booking: '', instructions: '' })
  const [newKey, setNewKey] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const endpointUrl = useMemo(
    () => (typeof window !== 'undefined' ? `${window.location.origin}/api/mcp/${propertyId}` : `/api/mcp/${propertyId}`),
    [propertyId],
  )

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('mcp_endpoint_get', { p_property_id: propertyId })
      if (!error && data) {
        const r = data as McpEndpointInfo
        setInfo(r)
        setForm({
          enabled: r.endpoint.enabled,
          rate: r.endpoint.rate_limit_per_min,
          booking: r.endpoint.booking_base_url ?? '',
          instructions: r.endpoint.instructions ?? '',
        })
      }
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const save = async (enabled = form.enabled) => {
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('mcp_endpoint_save', {
        p_property_id: propertyId,
        p_enabled: enabled,
        p_rate_limit_per_min: form.rate,
        p_booking_base_url: form.booking.trim() || null,
        p_instructions: form.instructions.trim() || null,
      })
      const r = data as { ok?: boolean; error?: string } | null
      if (error || !r?.ok) {
        toast.error(r?.error === 'invalid_settings' ? tt('mcp.invalid', 'Revise o limite (5 a 600) e o link (https://).') : rpcErrorLabel(error?.message))
        return
      }
      toast.success(enabled ? tt('mcp.published', 'Servidor MCP publicado.') : tt('mcp.saved', 'Ajustes salvos.'))
      await load()
    } finally {
      setBusy(false)
    }
  }

  const rotate = async () => {
    if (info?.endpoint.has_key) {
      const ok = await confirm({
        title: tt('mcp.rotateTitle', 'Gerar nova chave?'),
        description: tt('mcp.rotateDesc', 'A chave atual para de funcionar na hora. Atualize os assistentes conectados.'),
        variant: 'danger',
        confirmLabel: tt('mcp.rotate', 'Gerar nova chave'),
      })
      if (!ok) return
    }
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('mcp_endpoint_rotate_key', { p_property_id: propertyId })
      const r = data as { ok?: boolean; key?: string } | null
      if (error || !r?.key) {
        toast.error(rpcErrorLabel(error?.message))
        return
      }
      setNewKey(r.key)
      await load()
    } finally {
      setBusy(false)
    }
  }

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(tt('common.copied', 'Copiado.'))
    } catch {
      toast.error(tt('common.copyFail', 'Não foi possível copiar.'))
    }
  }

  if (loading || !info) return <SkeletonBlock className="h-96" />
  const e = info.endpoint
  const snippet = JSON.stringify(
    { mcpServers: { [`mobius-${propertyId}`]: { type: 'http', url: endpointUrl, headers: { Authorization: 'Bearer <chave do hotel>' } } } },
    null,
    2,
  )

  return (
    <div className="space-y-8">
      <ConfirmHost />
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <KpiTile
          icon={<Power size={16} strokeWidth={1.5} />}
          label={tt('mcp.status', 'Situação')}
          text={e.enabled ? (e.has_key ? tt('mcp.live', 'Publicado') : tt('mcp.noKey', 'Sem chave')) : tt('mcp.off', 'Desligado')}
          hint={e.last_used_at ? `${tt('mcp.lastUse', 'último uso')} · ${formatDateTime(e.last_used_at)}` : tt('mcp.neverUsed', 'sem uso ainda')}
          tone={e.enabled && e.has_key ? 'good' : 'neutral'}
        />
        <KpiTile icon={<Bot size={16} strokeWidth={1.5} />} label={tt('mcp.calls24', 'Chamadas 24h')} value={info.stats?.calls_24h ?? 0} hint={`${info.stats?.calls_7d ?? 0} ${tt('mcp.in7d', 'em 7 dias')}`} />
        <KpiTile
          icon={<KeyRound size={16} strokeWidth={1.5} />}
          label={tt('mcp.blocked', 'Bloqueadas 7d')}
          value={info.stats?.blocked_7d ?? 0}
          hint={tt('mcp.blockedHint', 'chave inválida, limite ou desligado')}
          tone={(info.stats?.blocked_7d ?? 0) > 0 ? 'attention' : 'neutral'}
        />
      </div>

      <section>
        <SectionHead title={tt('mcp.endpoint', 'Endereço do servidor')} meta="Streamable HTTP · MCP 2026-07-28" />
        <div className="card-luxury p-4 md:p-5 space-y-4">
          <div className="flex items-center gap-2">
            <code className="flex-1 min-w-0 truncate font-mono text-[12px] text-ink-700 glass-subtle rounded-full px-3 py-2">{endpointUrl}</code>
            <button type="button" className="cc-btn-ghost !px-3 !py-2" onClick={() => copy(endpointUrl)} aria-label={tt('common.copy', 'Copiar')}>
              <Copy size={13} strokeWidth={1.5} />
            </button>
          </div>
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="text-[12px] text-ink-500">
              {e.has_key ? (
                <>
                  {tt('mcp.keyActive', 'Chave ativa')} <span className="font-mono text-ink-700">{e.key_prefix}…</span>
                  {e.rotated_at && <span className="text-ink-400"> · {formatDateTime(e.rotated_at)}</span>}
                </>
              ) : (
                tt('mcp.keyMissing', 'Nenhuma chave gerada. Assistentes não conseguem conectar.')
              )}
            </div>
            {canManage && (
              <button type="button" className="cc-btn-secondary !py-2" onClick={rotate} disabled={busy}>
                <KeyRound size={14} strokeWidth={1.5} /> {e.has_key ? tt('mcp.rotate', 'Gerar nova chave') : tt('mcp.generate', 'Gerar chave')}
              </button>
            )}
          </div>
          <details className="text-[12px] text-ink-500">
            <summary className="cursor-pointer text-sage-600">{tt('mcp.howTo', 'Como conectar um assistente')}</summary>
            <p className="mt-2">
              {tt('mcp.howToText', 'Informe o endereço e envie a chave no cabeçalho Authorization: Bearer. Clientes que só aceitam URL podem usar ?key= no endereço (menos seguro). Ferramentas: hotel_info, availability, rates e booking_link. Nenhuma reserva, pagamento ou dado de hóspede passa por aqui.')}
            </p>
            <pre className="mt-2 glass-subtle rounded-[14px] p-3 font-mono text-[11px] overflow-x-auto">{snippet}</pre>
          </details>
        </div>
      </section>

      <section>
        <SectionHead title={tt('mcp.settings', 'Publicação')} />
        <div className="card-luxury p-4 md:p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="md:col-span-2 flex items-center gap-3 text-sm text-ink-700">
            <input type="checkbox" disabled={!canManage} checked={form.enabled} onChange={(ev) => setForm({ ...form, enabled: ev.target.checked })} />
            {tt('mcp.enable', 'Publicar o servidor MCP deste hotel')}
          </label>
          <Field label={tt('mcp.rate', 'Limite por minuto')} hint={tt('mcp.rateHint', 'Chamadas aceitas por minuto, somando todos os assistentes (5 a 600).')}>
            <input type="number" min={5} max={600} className="cc-input font-mono" disabled={!canManage} value={form.rate} onChange={(ev) => setForm({ ...form, rate: Number(ev.target.value) })} />
          </Field>
          <Field label={tt('mcp.booking', 'Link do motor de reservas')} hint={tt('mcp.bookingHint', 'Vazio = motor direto do Mobius (/book).')}>
            <input className="cc-input" disabled={!canManage} value={form.booking} onChange={(ev) => setForm({ ...form, booking: ev.target.value })} placeholder="https://" />
          </Field>
          <div className="md:col-span-2">
            <Field label={tt('mcp.instructions', 'Recado do hotel para os assistentes')} hint={tt('mcp.instructionsHint', 'Até 1.200 caracteres. Ex.: café incluso, pet friendly, estacionamento.')}>
              <textarea className="cc-input min-h-[80px]" maxLength={1200} disabled={!canManage} value={form.instructions} onChange={(ev) => setForm({ ...form, instructions: ev.target.value })} />
            </Field>
          </div>
          {canManage && (
            <div className="md:col-span-2 flex justify-end">
              <button type="button" className="cc-btn-primary" onClick={() => save()} disabled={busy}>
                <Save size={14} strokeWidth={1.5} /> {tt('common.save', 'Salvar')}
              </button>
            </div>
          )}
        </div>
      </section>

      <section>
        <SectionHead title={tt('mcp.log', 'Chamadas recentes')} meta={`${e.requests_total} ${tt('mcp.total', 'no total')}`} />
        {info.recent.length === 0 ? (
          <p className="mono-label">{tt('mcp.noCalls', 'nenhuma chamada ainda')}</p>
        ) : (
          <ul className="card-luxury divide-y divide-bone-200">
            {info.recent.map((l, i) => (
              <li key={`${l.created_at}-${i}`} className="px-4 py-2.5 flex items-center gap-3 text-[12px]">
                <span className={cn('h-1.5 w-1.5 rounded-full shrink-0', l.status === 'ok' ? 'bg-sage-500' : l.status === 'error' ? 'bg-clay-400' : 'bg-status-alert')} aria-hidden />
                <span className="text-ink-700 flex-1 min-w-0 truncate">{TOOL_LABEL[l.tool] ?? l.tool}</span>
                <span className="text-ink-400 truncate max-w-[160px]">{l.client_name ?? '—'}</span>
                {l.status !== 'ok' && <Pill tone={l.status === 'error' ? 'down' : 'alert'}>{l.status}</Pill>}
                <span className="font-mono text-[11px] text-ink-400 whitespace-nowrap">{formatDateTime(l.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <Modal
        open={!!newKey}
        onClose={() => setNewKey(null)}
        title={tt('mcp.newKeyTitle', 'Chave gerada')}
        size="sm"
        footer={<div className="flex justify-end"><button type="button" className="cc-btn-primary" onClick={() => setNewKey(null)}>{tt('mcp.done', 'Guardei a chave')}</button></div>}
      >
        {newKey && (
          <div className="space-y-3">
            <p className="text-sm text-ink-500">{tt('mcp.newKeyDesc', 'Copie agora. Por segurança, ela não aparece de novo: guardamos só uma impressão (hash).')}</p>
            <div className="flex items-center gap-2">
              <code className="flex-1 min-w-0 break-all font-mono text-[12px] text-ink-700 glass-subtle rounded-[14px] px-3 py-2">{newKey}</code>
              <button type="button" className="cc-btn-ghost !px-3 !py-2" onClick={() => copy(newKey)} aria-label={tt('common.copy', 'Copiar')}>
                <Copy size={13} strokeWidth={1.5} />
              </button>
            </div>
            {!form.enabled && <p className="text-[12px] text-clay-600">{tt('mcp.enableHint', 'Lembre de marcar "Publicar" e salvar para o servidor responder.')}</p>}
          </div>
        )}
      </Modal>
    </div>
  )
}
