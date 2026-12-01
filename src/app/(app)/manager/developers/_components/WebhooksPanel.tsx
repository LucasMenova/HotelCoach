'use client'

/**
 * Aba "Webhooks": endpoints (criar, editar, pausar, girar segredo, excluir,
 * enviar evento de teste) e log de entregas com payload, resposta,
 * tentativas e reenvio. Tudo persiste via RPCs da migration 111; o envio
 * imediato usa POST /api/cron/webhooks-dispatch com a sessão do gerente.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Trash2,
  Webhook,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { Modal } from '@/components/shared/Modal'
import { EmptyState } from '@/components/shared/EmptyState'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import { cn } from '@/lib/utils'
import { SIGNATURE_HEADER, WEBHOOK_EVENTS, type WebhookEventType } from '@/lib/public-api/catalog'
import { JsonBlock, SecretRevealModal, Spinner, useRpcErrorMessage } from './shared'
import type { DeliveryRow, DeliveryStatus, EndpointRow, RevealedSecret } from './types'

type EndpointForm = { id: string | null; url: string; description: string; all: boolean; events: WebhookEventType[] }

const EMPTY_FORM: EndpointForm = { id: null, url: 'https://', description: '', all: true, events: [] }

const STATUS_FILTERS: Array<{ id: '' | DeliveryStatus; key: string; label: string }> = [
  { id: '', key: 'dev.wh.f.all', label: 'Todas' },
  { id: 'succeeded', key: 'dev.wh.f.ok', label: 'Entregues' },
  { id: 'retrying', key: 'dev.wh.f.retry', label: 'Na fila' },
  { id: 'failed', key: 'dev.wh.f.failed', label: 'Falhas' },
]

function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

function groupedEvents() {
  const groups = new Map<string, Array<(typeof WEBHOOK_EVENTS)[number]>>()
  WEBHOOK_EVENTS.forEach((e) => groups.set(e.group, [...(groups.get(e.group) ?? []), e]))
  return Array.from(groups.entries())
}

export function WebhooksPanel({
  propertyId,
  endpoints,
  deliveries: initialDeliveries,
  onReload,
  createSignal,
}: {
  propertyId: string
  endpoints: EndpointRow[]
  deliveries: DeliveryRow[]
  onReload: () => Promise<void>
  createSignal: number
}) {
  const { tt } = useTheme()
  const { formatRelative, formatDateTime } = useLocalizedFormatters()
  const rpcError = useRpcErrorMessage()
  const { confirm, ConfirmHost } = useConfirm()

  const [form, setForm] = useState<EndpointForm | null>(null)
  const [saving, setSaving] = useState(false)
  const [secret, setSecret] = useState<RevealedSecret | null>(null)
  const [testFor, setTestFor] = useState<EndpointRow | null>(null)
  const [testEvent, setTestEvent] = useState<WebhookEventType>('reservation.created')
  const [busy, setBusy] = useState<string | null>(null)

  const [deliveries, setDeliveries] = useState<DeliveryRow[]>(initialDeliveries)
  const [filterEndpoint, setFilterEndpoint] = useState('')
  const [filterStatus, setFilterStatus] = useState<'' | DeliveryStatus>('')
  const [loadingLog, setLoadingLog] = useState(false)
  const [detail, setDetail] = useState<DeliveryRow | null>(null)

  useEffect(() => setDeliveries(initialDeliveries), [initialDeliveries])

  useEffect(() => {
    if (createSignal > 0) setForm((f) => f ?? { ...EMPTY_FORM })
  }, [createSignal])

  const loadDeliveries = useCallback(
    async (endpointId: string, status: '' | DeliveryStatus) => {
      setLoadingLog(true)
      try {
        const { data, error } = await supabase.rpc('webhook_delivery_list', {
          p_property_id: propertyId,
          p_endpoint_id: endpointId || null,
          p_status: status || null,
          p_limit: 50,
        })
        if (!error && Array.isArray(data)) setDeliveries(data as DeliveryRow[])
      } finally {
        setLoadingLog(false)
      }
    },
    [propertyId],
  )

  const refreshAll = useCallback(async () => {
    await onReload()
    if (filterEndpoint || filterStatus) await loadDeliveries(filterEndpoint, filterStatus)
  }, [onReload, loadDeliveries, filterEndpoint, filterStatus])

  const statusLabel = useMemo(
    () => ({
      pending: tt('dev.wh.s.pending', 'Na fila'),
      sending: tt('dev.wh.s.sending', 'Enviando'),
      retrying: tt('dev.wh.s.retrying', 'Nova tentativa'),
      succeeded: tt('dev.wh.s.succeeded', 'Entregue'),
      failed: tt('dev.wh.s.failed', 'Falhou'),
    }),
    [tt],
  )

  const statusBadge = (s: DeliveryStatus) =>
    s === 'succeeded' ? 'cc-badge-passive' : s === 'failed' ? 'cc-badge-alert' : 'cc-badge-attention'

  const endpointState = (e: EndpointRow) => {
    if (e.active) return { dot: 'status-dot-green', label: tt('dev.wh.active', 'Ativo') }
    if (e.disabled_reason === 'auto_disabled_failures') {
      return { dot: 'status-dot-red', label: tt('dev.wh.autoDisabled', 'Desativado após 15 falhas seguidas') }
    }
    return { dot: 'bg-ink-200', label: tt('dev.wh.paused', 'Pausado') }
  }

  // ─── Ações ────────────────────────────────────────────────────────────

  const dispatchNow = async (deliveryId: string) => {
    const res = await fetch('/api/cron/webhooks-dispatch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ delivery_id: deliveryId }),
    })
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      result?: { http_status: number | null; duration_ms: number; error: string | null; status: string }
    }
    if (json.result?.status === 'succeeded') {
      toast.success(`${tt('dev.wh.delivered', 'Entregue')} · HTTP ${json.result.http_status} · ${json.result.duration_ms} ms`)
    } else if (json.result) {
      toast.error(`${tt('dev.wh.notDelivered', 'Não entregue')} · ${json.result.error ?? `HTTP ${json.result.http_status}`}`)
    } else {
      toast.error(tt('dev.wh.dispatchFailed', 'Não foi possível enviar agora. O despacho automático tenta de novo.'))
    }
  }

  const save = async () => {
    if (!form) return
    const url = form.url.trim()
    if (!/^https:\/\/[^/\s]+/i.test(url)) {
      toast.error(tt('dev.err.https', 'A URL precisa começar com https://.'))
      return
    }
    if (!form.all && !form.events.length) {
      toast.error(tt('dev.err.events', 'Escolha ao menos um evento.'))
      return
    }
    const events = form.all ? ['*'] : form.events
    setSaving(true)
    try {
      if (form.id) {
        const { error } = await supabase.rpc('webhook_endpoint_update', {
          p_property_id: propertyId,
          p_endpoint_id: form.id,
          p_url: url,
          p_description: form.description,
          p_events: events,
          p_active: null,
        })
        if (error) {
          toast.error(rpcError(error))
          return
        }
        toast.success(tt('dev.wh.saved', 'Endpoint salvo.'))
        setForm(null)
      } else {
        const { data, error } = await supabase.rpc('webhook_endpoint_create', {
          p_property_id: propertyId,
          p_url: url,
          p_description: form.description || null,
          p_events: events,
        })
        if (error || !data?.secret) {
          toast.error(rpcError(error))
          return
        }
        setForm(null)
        setSecret({
          kind: 'webhook',
          title: tt('dev.wh.createdTitle', 'Endpoint criado'),
          value: data.secret as string,
          hint: tt('dev.wh.createdHint', 'Use este segredo para validar o header X-Mobius-Signature. Ele não aparece de novo; se perder, gire o segredo.'),
        })
      }
      await refreshAll()
    } finally {
      setSaving(false)
    }
  }

  const toggle = async (e: EndpointRow) => {
    setBusy(e.id)
    try {
      const { error } = await supabase.rpc('webhook_endpoint_update', {
        p_property_id: propertyId,
        p_endpoint_id: e.id,
        p_url: null,
        p_description: null,
        p_events: null,
        p_active: !e.active,
      })
      if (error) {
        toast.error(rpcError(error))
        return
      }
      toast.success(e.active ? tt('dev.wh.pausedToast', 'Endpoint pausado.') : tt('dev.wh.activatedToast', 'Endpoint ativado.'))
      await refreshAll()
    } finally {
      setBusy(null)
    }
  }

  const rotate = async (e: EndpointRow) => {
    const ok = await confirm({
      title: tt('dev.wh.rotateTitle', 'Gerar novo segredo?'),
      description: tt('dev.wh.rotateBody', 'O segredo atual deixa de valer na hora. Atualize o receptor logo em seguida.'),
      confirmLabel: tt('dev.wh.rotate', 'Gerar novo segredo'),
      variant: 'danger',
    })
    if (!ok) return
    const { data, error } = await supabase.rpc('webhook_endpoint_rotate_secret', { p_property_id: propertyId, p_endpoint_id: e.id })
    if (error || !data?.secret) {
      toast.error(rpcError(error))
      return
    }
    setSecret({
      kind: 'webhook',
      title: tt('dev.wh.rotatedTitle', 'Novo segredo'),
      value: data.secret as string,
      hint: tt('dev.wh.createdHint', 'Use este segredo para validar o header X-Mobius-Signature. Ele não aparece de novo; se perder, gire o segredo.'),
    })
  }

  const remove = async (e: EndpointRow) => {
    const ok = await confirm({
      title: tt('dev.wh.deleteTitle', 'Excluir este endpoint?'),
      description: tt('dev.wh.deleteBody', 'O histórico de entregas dele também sai. Não dá para desfazer.'),
      confirmLabel: tt('dev.wh.delete', 'Excluir'),
      variant: 'danger',
    })
    if (!ok) return
    const { error } = await supabase.rpc('webhook_endpoint_delete', { p_property_id: propertyId, p_endpoint_id: e.id })
    if (error) {
      toast.error(rpcError(error))
      return
    }
    toast.success(tt('dev.wh.deleted', 'Endpoint excluído.'))
    if (filterEndpoint === e.id) setFilterEndpoint('')
    await onReload()
  }

  const sendTest = async () => {
    if (!testFor) return
    setBusy(testFor.id)
    try {
      const { data, error } = await supabase.rpc('webhook_send_test', {
        p_property_id: propertyId,
        p_endpoint_id: testFor.id,
        p_event_type: testEvent,
      })
      if (error || !data?.delivery_id) {
        toast.error(rpcError(error))
        return
      }
      setTestFor(null)
      await dispatchNow(data.delivery_id as string)
      await refreshAll()
    } finally {
      setBusy(null)
    }
  }

  const retry = async (d: DeliveryRow) => {
    setBusy(d.id)
    try {
      const { error } = await supabase.rpc('webhook_delivery_retry', { p_property_id: propertyId, p_delivery_id: d.id })
      if (error) {
        toast.error(rpcError(error))
        return
      }
      await dispatchNow(d.id)
      setDetail(null)
      await refreshAll()
    } finally {
      setBusy(null)
    }
  }

  const openEdit = (e: EndpointRow) => {
    const all = e.events.includes('*')
    setForm({
      id: e.id,
      url: e.url,
      description: e.description ?? '',
      all,
      events: all ? [] : (e.events as WebhookEventType[]),
    })
  }

  // ─── Render ───────────────────────────────────────────────────────────

  return (
    <div className="space-y-8">
      <section className="space-y-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="kicker mb-1">{tt('dev.wh.kicker', 'Eventos de saída')}</p>
            <h2 className="font-display text-2xl text-ink-700">{tt('dev.wh.title', 'Webhooks')}</h2>
            <p className="mt-1 max-w-xl text-sm text-ink-400">
              {tt('dev.wh.lede', 'O PMS avisa seu sistema quando algo acontece. Cada entrega é assinada e tem até 12 tentativas.')}
            </p>
          </div>
          <button type="button" onClick={() => setForm({ ...EMPTY_FORM })} className="cc-btn-primary" title="Alt+N">
            <Plus size={15} strokeWidth={1.5} />
            {tt('dev.wh.new', 'Novo endpoint')}
          </button>
        </div>

        {endpoints.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              title={tt('dev.wh.empty', 'Nenhum endpoint.')}
              description={tt('dev.wh.emptyBody', 'Cadastre uma URL https para receber reservas, check-ins e pagamentos.')}
            />
          </div>
        ) : (
          <div className="grid gap-3 lg:grid-cols-2">
            {endpoints.map((e) => {
              const st = endpointState(e)
              const all = e.events.includes('*')
              return (
                <article key={e.id} className="card-luxury p-5 flex flex-col gap-4">
                  <div className="flex items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full glass-subtle text-sage-500">
                      <Webhook size={18} strokeWidth={1.5} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="font-mono text-[12px] text-ink-700 break-all">{e.url}</p>
                      {e.description ? <p className="mt-1 text-sm text-ink-400">{e.description}</p> : null}
                      <p className="mt-2 flex items-center gap-2 text-xs text-ink-500">
                        <span className={cn('h-2 w-2 rounded-full', st.dot)} aria-hidden />
                        {st.label}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {all ? (
                      <span className="rounded-full border border-bone-300 dark:border-white/10 px-2 py-0.5 text-[11px] text-ink-500">
                        {tt('dev.wh.allEvents', 'Todos os eventos')}
                      </span>
                    ) : (
                      e.events.map((ev) => (
                        <span key={ev} className="rounded-full border border-bone-300 dark:border-white/10 px-2 py-0.5 font-mono text-[11px] text-ink-500">
                          {ev}
                        </span>
                      ))
                    )}
                  </div>

                  <dl className="grid grid-cols-4 gap-3 text-xs">
                    <div>
                      <dt className="mono-label">{tt('dev.wh.s24', '24 h')}</dt>
                      <dd className="mt-1 font-mono text-ink-700">{e.stats.deliveries_24h}</dd>
                    </div>
                    <div>
                      <dt className="mono-label">{tt('dev.wh.ok', 'Entregues')}</dt>
                      <dd className="mt-1 font-mono text-ink-700">{e.stats.succeeded_24h}</dd>
                    </div>
                    <div>
                      <dt className="mono-label">{tt('dev.wh.queue', 'Fila')}</dt>
                      <dd className="mt-1 font-mono text-ink-700">{e.stats.queue}</dd>
                    </div>
                    <div>
                      <dt className="mono-label">{tt('dev.wh.last', 'Última')}</dt>
                      <dd className="mt-1 text-ink-700" title={e.stats.last_delivery_at ?? ''}>
                        {e.stats.last_delivery_at ? formatRelative(e.stats.last_delivery_at) : '—'}
                      </dd>
                    </div>
                  </dl>

                  <div className="mt-auto flex flex-wrap gap-2 border-t border-bone-200/70 pt-3 dark:border-white/5">
                    <button
                      type="button"
                      onClick={() => {
                        setTestEvent('reservation.created')
                        setTestFor(e)
                      }}
                      className="cc-btn-secondary !py-2 !text-xs"
                    >
                      <Send size={13} strokeWidth={1.5} />
                      {tt('dev.wh.test', 'Enviar teste')}
                    </button>
                    <button type="button" onClick={() => openEdit(e)} className="cc-btn-ghost !py-2 !text-xs">
                      <Pencil size={13} strokeWidth={1.5} />
                      {tt('dev.wh.edit', 'Editar')}
                    </button>
                    <button type="button" onClick={() => toggle(e)} disabled={busy === e.id} className="cc-btn-ghost !py-2 !text-xs">
                      {busy === e.id ? <Spinner /> : e.active ? <Pause size={13} strokeWidth={1.5} /> : <Play size={13} strokeWidth={1.5} />}
                      {e.active ? tt('dev.wh.pause', 'Pausar') : tt('dev.wh.activate', 'Ativar')}
                    </button>
                    <button type="button" onClick={() => rotate(e)} className="cc-btn-ghost !py-2 !text-xs">
                      <RefreshCw size={13} strokeWidth={1.5} />
                      {tt('dev.wh.rotateShort', 'Girar segredo')}
                    </button>
                    <button type="button" onClick={() => remove(e)} className="cc-btn-ghost !py-2 !text-xs">
                      <Trash2 size={13} strokeWidth={1.5} />
                      {tt('dev.wh.delete', 'Excluir')}
                    </button>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </section>

      <section className="card-luxury p-5 space-y-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="kicker mb-1">{tt('dev.wh.logKicker', 'Registro')}</p>
            <h2 className="font-display text-xl text-ink-700">{tt('dev.wh.logTitle', 'Entregas')}</h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label={tt('dev.wh.filterEndpoint', 'Filtrar por endpoint')}
              className="input !py-2 !text-xs !w-auto"
              value={filterEndpoint}
              onChange={(ev) => {
                setFilterEndpoint(ev.target.value)
                void loadDeliveries(ev.target.value, filterStatus)
              }}
            >
              <option value="">{tt('dev.wh.allEndpoints', 'Todos os endpoints')}</option>
              {endpoints.map((e) => (
                <option key={e.id} value={e.id}>{hostOf(e.url)}</option>
              ))}
            </select>
            <div className="flex gap-1 rounded-full glass-subtle p-1" role="tablist" aria-label={tt('dev.wh.filterStatus', 'Filtrar por status')}>
              {STATUS_FILTERS.map((f) => (
                <button
                  key={f.id || 'all'}
                  type="button"
                  role="tab"
                  aria-selected={filterStatus === f.id}
                  onClick={() => {
                    setFilterStatus(f.id)
                    void loadDeliveries(filterEndpoint, f.id)
                  }}
                  className={cn(
                    'rounded-full px-3 py-1 text-xs transition',
                    filterStatus === f.id ? 'mh-nav-pill text-ink-700' : 'text-ink-400 hover:text-ink-700',
                  )}
                >
                  {tt(f.key, f.label)}
                </button>
              ))}
            </div>
          </div>
        </div>

        {loadingLog ? (
          <div className="space-y-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-10 rounded-[12px] skeleton-shimmer" />
            ))}
          </div>
        ) : deliveries.length === 0 ? (
          <EmptyState title={tt('dev.wh.logEmpty', 'Nenhuma entrega.')} meta={tt('dev.wh.logEmptyMeta', 'últimos 30 dias')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left">
                  <th className="mono-label py-2 pr-3 font-normal">{tt('dev.wh.col.event', 'Evento')}</th>
                  <th className="mono-label py-2 pr-3 font-normal">{tt('dev.wh.col.endpoint', 'Destino')}</th>
                  <th className="mono-label py-2 pr-3 font-normal">{tt('dev.wh.col.status', 'Status')}</th>
                  <th className="mono-label py-2 pr-3 font-normal">{tt('dev.wh.col.attempts', 'Tentativas')}</th>
                  <th className="mono-label py-2 pr-3 font-normal">{tt('dev.wh.col.http', 'HTTP')}</th>
                  <th className="mono-label py-2 pr-3 font-normal">{tt('dev.wh.col.when', 'Quando')}</th>
                </tr>
              </thead>
              <tbody>
                {deliveries.map((d) => (
                  <tr
                    key={d.id}
                    onClick={() => setDetail(d)}
                    className="cursor-pointer border-t border-bone-200/70 transition-colors duration-domus-fast ease-domus hover:bg-bone-100/60 dark:border-white/5 dark:hover:bg-white/5"
                  >
                    <td className="py-2.5 pr-3">
                      <span className="font-mono text-[12px] text-ink-700">{d.event_type}</span>
                      {d.is_test ? <span className="ml-2 cc-badge-meta">{tt('dev.wh.testBadge', 'teste')}</span> : null}
                    </td>
                    <td className="py-2.5 pr-3 text-ink-500 truncate max-w-[200px]">{hostOf(d.endpoint_url)}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      <span className={statusBadge(d.status)}>{statusLabel[d.status]}</span>
                      {d.status === 'retrying' && d.next_retry_at ? (
                        <span className="ml-2 text-[11px] text-ink-400">{formatRelative(d.next_retry_at)}</span>
                      ) : null}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[12px] text-ink-500">
                      {d.attempts}/{d.max_attempts}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[12px] text-ink-500">
                      {d.response_status ?? '—'}
                      {d.response_ms != null ? <span className="text-ink-300"> · {d.response_ms} ms</span> : null}
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap text-ink-400" title={d.created_at}>{formatRelative(d.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Criar / editar endpoint */}
      <Modal
        open={!!form}
        onClose={() => setForm(null)}
        title={form?.id ? tt('dev.wh.editTitle', 'Editar endpoint') : tt('dev.wh.formTitle', 'Novo endpoint')}
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setForm(null)} className="cc-btn-ghost">
              {tt('dev.cancel', 'Cancelar')}
            </button>
            <button type="button" onClick={save} disabled={saving} className="cc-btn-primary">
              {saving ? <Spinner /> : null}
              {form?.id ? tt('dev.save', 'Salvar') : tt('dev.wh.create', 'Criar endpoint')}
            </button>
          </div>
        }
      >
        {form ? (
          <div className="space-y-5">
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="wh-url">URL</label>
              <input
                id="wh-url"
                className="input font-mono"
                inputMode="url"
                autoFocus
                placeholder="https://seu-sistema.com.br/webhooks/mobius"
                value={form.url}
                onChange={(ev) => setForm({ ...form, url: ev.target.value })}
              />
              <p className="text-[11px] text-ink-400">{tt('dev.wh.urlHint', 'Somente https. Endereços internos são recusados.')}</p>
            </div>
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="wh-desc">{tt('dev.wh.desc', 'Descrição')}</label>
              <input
                id="wh-desc"
                className="input"
                maxLength={120}
                placeholder={tt('dev.wh.descPh', 'CRM de relacionamento')}
                value={form.description}
                onChange={(ev) => setForm({ ...form, description: ev.target.value })}
              />
            </div>
            <fieldset className="space-y-3">
              <legend className="kicker mb-1">{tt('dev.wh.events', 'Eventos')}</legend>
              <label className="flex items-center gap-3 text-sm text-ink-700">
                <input
                  type="checkbox"
                  className="accent-sage-500"
                  checked={form.all}
                  onChange={() => setForm({ ...form, all: !form.all })}
                />
                {tt('dev.wh.allEventsFuture', 'Todos os eventos, inclusive os futuros')}
              </label>
              {!form.all
                ? groupedEvents().map(([group, items]) => (
                    <div key={group} className="space-y-1.5">
                      <p className="mono-label">{group}</p>
                      {items.map((ev) => {
                        const checked = form.events.includes(ev.type)
                        return (
                          <label key={ev.type} className="flex cursor-pointer items-start gap-3 rounded-[12px] px-2 py-1.5 hover:bg-bone-100/60 dark:hover:bg-white/5">
                            <input
                              type="checkbox"
                              className="mt-1 accent-sage-500"
                              checked={checked}
                              onChange={() =>
                                setForm({
                                  ...form,
                                  events: checked ? form.events.filter((x) => x !== ev.type) : [...form.events, ev.type],
                                })
                              }
                            />
                            <span>
                              <span className="block font-mono text-[12px] text-ink-700">{ev.type}</span>
                              <span className="block text-xs text-ink-400">{ev.description}</span>
                            </span>
                          </label>
                        )
                      })}
                    </div>
                  ))
                : null}
            </fieldset>
          </div>
        ) : null}
      </Modal>

      {/* Evento de teste */}
      <Modal
        open={!!testFor}
        onClose={() => setTestFor(null)}
        size="sm"
        title={tt('dev.wh.testTitle', 'Enviar evento de teste')}
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setTestFor(null)} className="cc-btn-ghost">
              {tt('dev.cancel', 'Cancelar')}
            </button>
            <button type="button" onClick={sendTest} disabled={!!busy} className="cc-btn-primary">
              {busy ? <Spinner /> : <Send size={14} strokeWidth={1.5} />}
              {tt('dev.wh.sendNow', 'Enviar agora')}
            </button>
          </div>
        }
      >
        {testFor ? (
          <div className="space-y-4">
            <p className="font-mono text-[12px] text-ink-500 break-all">{testFor.url}</p>
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="wh-test-event">{tt('dev.wh.event', 'Evento')}</label>
              <select
                id="wh-test-event"
                className="input font-mono"
                value={testEvent}
                onChange={(ev) => setTestEvent(ev.target.value as WebhookEventType)}
              >
                {WEBHOOK_EVENTS.map((ev) => (
                  <option key={ev.type} value={ev.type}>{ev.type}</option>
                ))}
              </select>
            </div>
            <p className="text-xs text-ink-400">
              {tt('dev.wh.testHint', 'Dados fictícios, livemode=false, uma tentativa. Funciona mesmo com o endpoint pausado.')}
            </p>
          </div>
        ) : null}
      </Modal>

      {/* Detalhe da entrega */}
      <Modal
        open={!!detail}
        onClose={() => setDetail(null)}
        size="lg"
        title={detail?.event_type}
        footer={
          detail ? (
            <div className="flex items-center justify-between gap-2">
              <span className="mono-label truncate">{detail.id}</span>
              <button
                type="button"
                onClick={() => retry(detail)}
                disabled={busy === detail.id || detail.status === 'sending'}
                className="cc-btn-secondary"
              >
                {busy === detail.id ? <Spinner /> : <RotateCcw size={14} strokeWidth={1.5} />}
                {tt('dev.wh.resend', 'Reenviar agora')}
              </button>
            </div>
          ) : undefined
        }
      >
        {detail ? (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className={statusBadge(detail.status)}>{statusLabel[detail.status]}</span>
              {detail.is_test ? <span className="cc-badge-meta">{tt('dev.wh.testBadge', 'teste')}</span> : null}
              <span className="text-ink-400">{formatDateTime(detail.created_at)}</span>
              <span className="font-mono text-ink-400">
                {detail.attempts}/{detail.max_attempts} {tt('dev.wh.attemptsShort', 'tentativas')}
              </span>
              {detail.status === 'retrying' && detail.next_retry_at ? (
                <span className="text-ink-400">· {tt('dev.wh.nextAt', 'próxima')} {formatRelative(detail.next_retry_at)}</span>
              ) : null}
            </div>

            <section className="space-y-2">
              <p className="kicker">{tt('dev.wh.request', 'Requisição')}</p>
              <p className="font-mono text-[12px] text-ink-700 break-all">POST {detail.endpoint_url}</p>
              <div className="rounded-[12px] glass-subtle px-3 py-2 font-mono text-[11px] leading-relaxed text-ink-500">
                <div>Content-Type: application/json</div>
                <div>X-Mobius-Event: {detail.event_type}</div>
                <div>X-Mobius-Event-Id: {detail.event_id ?? '—'}</div>
                <div>X-Mobius-Delivery: {detail.id}</div>
                <div>{SIGNATURE_HEADER}: t=&lt;unix&gt;,v1=&lt;hmac-sha256&gt;</div>
              </div>
              <JsonBlock value={detail.payload} maxHeight="max-h-72" />
            </section>

            <section className="space-y-2">
              <p className="kicker">{tt('dev.wh.response', 'Resposta')}</p>
              {detail.attempts === 0 ? (
                <p className="text-sm text-ink-400">{tt('dev.wh.noAttempt', 'Ainda não enviada.')}</p>
              ) : (
                <>
                  <p className="font-mono text-[12px] text-ink-700">
                    {detail.response_status ? `HTTP ${detail.response_status}` : tt('dev.wh.noHttp', 'sem resposta HTTP')}
                    {detail.response_ms != null ? ` · ${detail.response_ms} ms` : ''}
                  </p>
                  {detail.error ? (
                    <p className="rounded-[12px] bg-status-alert-soft px-3 py-2 text-xs text-status-alert-text">{detail.error}</p>
                  ) : null}
                  {detail.response_body ? <JsonBlock value={detail.response_body} maxHeight="max-h-48" /> : null}
                </>
              )}
            </section>

            {detail.attempt_log?.length ? (
              <section className="space-y-2">
                <p className="kicker">{tt('dev.wh.attempts', 'Tentativas')}</p>
                <ol className="space-y-1">
                  {detail.attempt_log.map((a, i) => (
                    <li key={`${a.attempt}-${i}`} className="flex flex-wrap items-center gap-3 font-mono text-[12px] text-ink-500">
                      <span className={cn('h-2 w-2 rounded-full', a.ok ? 'status-dot-green' : 'status-dot-red')} aria-hidden />
                      <span className="text-ink-700">#{a.attempt}</span>
                      <span>{a.status ? `HTTP ${a.status}` : '—'}</span>
                      {a.ms != null ? <span>{a.ms} ms</span> : null}
                      {a.error ? <span className="text-ink-400">{a.error}</span> : null}
                      {a.at ? <span className="text-ink-300">{formatDateTime(a.at)}</span> : null}
                    </li>
                  ))}
                </ol>
              </section>
            ) : null}
          </div>
        ) : null}
      </Modal>

      <SecretRevealModal secret={secret} onClose={() => setSecret(null)} />
      <ConfirmHost />
    </div>
  )
}
