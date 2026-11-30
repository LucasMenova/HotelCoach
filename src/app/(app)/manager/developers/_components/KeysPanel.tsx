'use client'

/**
 * Aba "Chaves de API": criar (segredo exibido uma vez), revogar, último uso
 * e requisições recentes. Tudo via RPCs da migration 111.
 */
import { useEffect, useState } from 'react'
import { Activity, Ban, KeyRound, Plus } from 'lucide-react'
import toast from 'react-hot-toast'
import { Modal } from '@/components/shared/Modal'
import { EmptyState } from '@/components/shared/EmptyState'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import { cn } from '@/lib/utils'
import { API_SCOPES, type ApiScope } from '@/lib/public-api/catalog'
import { SecretRevealModal, Spinner, useRpcErrorMessage } from './shared'
import type { ApiKeyRow, RequestRow, RevealedSecret } from './types'

type Form = { name: string; environment: 'test' | 'live'; scopes: ApiScope[]; rateLimit: string }

const DEFAULT_FORM: Form = {
  name: '',
  environment: 'test',
  scopes: ['availability:read', 'rates:read', 'rooms:read'],
  rateLimit: '120',
}

export function statusTone(status: number): string {
  if (status >= 500) return 'cc-badge-alert'
  if (status >= 400) return 'cc-badge-attention'
  return 'cc-badge-passive'
}

export function RequestsTable({ rows, compact = false }: { rows: RequestRow[]; compact?: boolean }) {
  const { tt } = useTheme()
  const { formatRelative } = useLocalizedFormatters()
  if (!rows.length) {
    return <EmptyState title={tt('dev.req.empty', 'Nenhuma requisição ainda.')} meta={tt('dev.req.emptyMeta', 'últimos 30 dias')} />
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left">
            <th className="mono-label py-2 pr-3 font-normal">{tt('dev.req.when', 'Quando')}</th>
            {!compact ? <th className="mono-label py-2 pr-3 font-normal">{tt('dev.req.key', 'Chave')}</th> : null}
            <th className="mono-label py-2 pr-3 font-normal">{tt('dev.req.route', 'Rota')}</th>
            <th className="mono-label py-2 pr-3 font-normal">{tt('dev.req.status', 'Status')}</th>
            <th className="mono-label py-2 pr-3 font-normal text-right">{tt('dev.req.latency', 'Latência')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t border-bone-200/70 dark:border-white/5 align-top">
              <td className="py-2.5 pr-3 whitespace-nowrap text-ink-400" title={r.created_at}>{formatRelative(r.created_at)}</td>
              {!compact ? (
                <td className="py-2.5 pr-3">
                  <span className="block text-ink-700 truncate max-w-[180px]">{r.key_name ?? '—'}</span>
                  <span className="font-mono text-[11px] text-ink-300">{r.key_prefix ?? ''}</span>
                </td>
              ) : null}
              <td className="py-2.5 pr-3">
                <span className="font-mono text-[12px] text-ink-700">
                  <span className={cn('mr-2', r.method === 'GET' ? 'text-sage-500' : 'text-clay-500')}>{r.method}</span>
                  {r.path}
                </span>
                {r.idempotency_key ? (
                  <span className="block font-mono text-[11px] text-ink-300">idempotency · {r.idempotency_key}</span>
                ) : null}
              </td>
              <td className="py-2.5 pr-3 whitespace-nowrap">
                <span className={statusTone(r.status)}>{r.status}</span>
                {r.error_code ? <span className="ml-2 font-mono text-[11px] text-ink-400">{r.error_code}</span> : null}
              </td>
              <td className="py-2.5 pr-3 text-right font-mono text-[12px] text-ink-400 whitespace-nowrap">
                {r.duration_ms != null ? `${r.duration_ms} ms` : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function KeysPanel({
  propertyId,
  keys,
  requests,
  onReload,
  createSignal,
}: {
  propertyId: string
  keys: ApiKeyRow[]
  requests: RequestRow[]
  onReload: () => Promise<void>
  createSignal: number
}) {
  const { tt } = useTheme()
  const { formatRelative, formatDateTime } = useLocalizedFormatters()
  const rpcError = useRpcErrorMessage()
  const { confirm, ConfirmHost } = useConfirm()

  const [form, setForm] = useState<Form | null>(null)
  const [saving, setSaving] = useState(false)
  const [secret, setSecret] = useState<RevealedSecret | null>(null)
  const [activityFor, setActivityFor] = useState<ApiKeyRow | null>(null)
  const [activity, setActivity] = useState<RequestRow[] | null>(null)

  // Atalho Alt+N vindo da página abre o formulário.
  useEffect(() => {
    if (createSignal > 0) setForm((f) => f ?? { ...DEFAULT_FORM })
  }, [createSignal])

  const active = keys.filter((k) => !k.revoked_at)

  const create = async () => {
    if (!form) return
    if (!form.name.trim()) {
      toast.error(tt('dev.err.name', 'Dê um nome à chave.'))
      return
    }
    if (!form.scopes.length) {
      toast.error(tt('dev.err.scopes', 'Escolha ao menos um escopo.'))
      return
    }
    const rate = Number(form.rateLimit)
    if (!Number.isInteger(rate) || rate < 1 || rate > 6000) {
      toast.error(tt('dev.err.rate', 'Limite entre 1 e 6000 requisições por minuto.'))
      return
    }
    setSaving(true)
    try {
      const { data, error } = await supabase.rpc('api_key_create', {
        p_property_id: propertyId,
        p_name: form.name.trim(),
        p_environment: form.environment,
        p_scopes: form.scopes,
        p_rate_limit: rate,
      })
      if (error || !data?.secret) {
        toast.error(rpcError(error))
        return
      }
      setForm(null)
      setSecret({
        kind: 'api_key',
        title: tt('dev.keys.createdTitle', 'Chave criada'),
        value: data.secret as string,
        hint: tt('dev.keys.createdHint', 'Copie agora. Guardamos só o hash: esta chave não aparece de novo. Se perder, revogue e crie outra.'),
      })
      await onReload()
    } finally {
      setSaving(false)
    }
  }

  const revoke = async (k: ApiKeyRow) => {
    const ok = await confirm({
      title: tt('dev.keys.revokeTitle', 'Revogar esta chave?'),
      description: tt('dev.keys.revokeBody', 'Integrações que usam a chave param na hora. Não dá para desfazer.'),
      confirmLabel: tt('dev.keys.revoke', 'Revogar'),
      variant: 'danger',
    })
    if (!ok) return
    const { error } = await supabase.rpc('api_key_revoke', { p_property_id: propertyId, p_key_id: k.id, p_reason: null })
    if (error) {
      toast.error(rpcError(error))
      return
    }
    toast.success(tt('dev.keys.revoked', 'Chave revogada.'))
    await onReload()
  }

  const openActivity = async (k: ApiKeyRow) => {
    setActivityFor(k)
    setActivity(null)
    const { data, error } = await supabase.rpc('api_request_list', { p_property_id: propertyId, p_key_id: k.id, p_limit: 50 })
    setActivity(!error && Array.isArray(data) ? (data as RequestRow[]) : [])
  }

  return (
    <div className="space-y-8">
      <section className="space-y-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="kicker mb-1">{tt('dev.keys.kicker', 'Autenticação')}</p>
            <h2 className="font-display text-2xl text-ink-700">{tt('dev.keys.title', 'Chaves de API')}</h2>
            <p className="mt-1 max-w-xl text-sm text-ink-400">
              {tt('dev.keys.lede', 'Uma chave por integração. Teste lê dados reais e simula escrita; produção grava.')}
            </p>
          </div>
          <button type="button" onClick={() => setForm({ ...DEFAULT_FORM })} className="cc-btn-primary" title="Alt+N">
            <Plus size={15} strokeWidth={1.5} />
            {tt('dev.keys.new', 'Nova chave')}
          </button>
        </div>

        {keys.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              title={tt('dev.keys.empty', 'Nenhuma chave emitida.')}
              description={tt('dev.keys.emptyBody', 'Crie a primeira para conectar motor de reservas, CRM ou BI.')}
            />
          </div>
        ) : (
          <div className="grid gap-3">
            {keys.map((k) => {
              const revoked = !!k.revoked_at
              return (
                <article key={k.id} className={cn('card-luxury p-5', revoked && 'opacity-60')}>
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full glass-subtle text-sage-500">
                        <KeyRound size={18} strokeWidth={1.5} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-display text-lg leading-tight text-ink-700">{k.name}</h3>
                          <span className={k.environment === 'live' ? 'cc-badge-role' : 'cc-badge-meta'}>
                            {k.environment === 'live' ? tt('dev.env.live', 'produção') : tt('dev.env.test', 'teste')}
                          </span>
                          {revoked ? <span className="cc-badge-alert">{tt('dev.keys.revokedBadge', 'revogada')}</span> : null}
                        </div>
                        <p className="mt-1 font-mono text-[12px] text-ink-500">
                          {k.prefix}
                          <span className="text-ink-300">••••••••••••••••</span>
                          {k.last4}
                        </p>
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {k.scopes.map((s) => (
                            <span key={s} className="rounded-full border border-bone-300 dark:border-white/10 px-2 py-0.5 font-mono text-[11px] text-ink-500">
                              {s}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>

                    <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-xs sm:grid-cols-4 lg:w-[460px] lg:shrink-0">
                      <div>
                        <dt className="mono-label">{tt('dev.keys.lastUse', 'Último uso')}</dt>
                        <dd className="mt-1 text-ink-700" title={k.last_used_at ?? ''}>
                          {k.last_used_at ? formatRelative(k.last_used_at) : tt('dev.keys.never', 'nunca')}
                        </dd>
                        {k.last_used_ip ? <dd className="font-mono text-[11px] text-ink-300">{k.last_used_ip}</dd> : null}
                      </div>
                      <div>
                        <dt className="mono-label">{tt('dev.keys.req24', '24 h')}</dt>
                        <dd className="mt-1 font-mono text-ink-700">
                          {k.requests_24h}
                          {k.errors_24h ? <span className="text-status-attention-text"> · {k.errors_24h} {tt('dev.keys.errors', 'erros')}</span> : null}
                        </dd>
                      </div>
                      <div>
                        <dt className="mono-label">{tt('dev.keys.limit', 'Limite')}</dt>
                        <dd className="mt-1 font-mono text-ink-700">{k.rate_limit_per_minute}/min</dd>
                      </div>
                      <div>
                        <dt className="mono-label">{revoked ? tt('dev.keys.revokedAt', 'Revogada') : tt('dev.keys.createdAt', 'Criada')}</dt>
                        <dd className="mt-1 text-ink-700" title={revoked ? (k.revoked_at ?? '') : k.created_at}>
                          {formatDateTime(revoked ? (k.revoked_at as string) : k.created_at)}
                        </dd>
                        {k.created_by_name && !revoked ? <dd className="text-[11px] text-ink-300">{k.created_by_name}</dd> : null}
                      </div>
                    </dl>
                  </div>

                  <div className="mt-4 flex flex-wrap gap-2 border-t border-bone-200/70 pt-3 dark:border-white/5">
                    <button type="button" onClick={() => openActivity(k)} className="cc-btn-ghost !py-2 !text-xs">
                      <Activity size={13} strokeWidth={1.5} />
                      {tt('dev.keys.activity', 'Atividade')}
                    </button>
                    {!revoked ? (
                      <button type="button" onClick={() => revoke(k)} className="cc-btn-ghost !py-2 !text-xs">
                        <Ban size={13} strokeWidth={1.5} />
                        {tt('dev.keys.revoke', 'Revogar')}
                      </button>
                    ) : null}
                    <span className="ml-auto self-center font-mono text-[11px] text-ink-300">
                      {k.request_count.toLocaleString('pt-BR')} {tt('dev.keys.totalReq', 'requisições no total')}
                    </span>
                  </div>
                </article>
              )
            })}
          </div>
        )}
        {active.length ? (
          <p className="mono-label">
            {active.length} {tt('dev.keys.activeOf', 'ativas de 25')}
          </p>
        ) : null}
      </section>

      <section className="card-luxury p-5 space-y-3">
        <div>
          <p className="kicker mb-1">{tt('dev.req.kicker', 'Registro')}</p>
          <h2 className="font-display text-xl text-ink-700">{tt('dev.req.title', 'Requisições recentes')}</h2>
        </div>
        <RequestsTable rows={requests} />
      </section>

      <Modal
        open={!!form}
        onClose={() => setForm(null)}
        title={tt('dev.keys.formTitle', 'Nova chave de API')}
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setForm(null)} className="cc-btn-ghost">
              {tt('dev.cancel', 'Cancelar')}
            </button>
            <button type="button" onClick={create} disabled={saving} className="cc-btn-primary">
              {saving ? <Spinner /> : null}
              {tt('dev.keys.create', 'Criar chave')}
            </button>
          </div>
        }
      >
        {form ? (
          <div className="space-y-5">
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="key-name">{tt('dev.keys.name', 'Nome')}</label>
              <input
                id="key-name"
                className="input"
                maxLength={80}
                autoFocus
                placeholder={tt('dev.keys.namePh', 'Motor de reservas · site oficial')}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>

            <div className="space-y-1.5">
              <span className="cc-label">{tt('dev.keys.env', 'Ambiente')}</span>
              <div className="flex gap-2" role="radiogroup" aria-label={tt('dev.keys.env', 'Ambiente')}>
                {(['test', 'live'] as const).map((env) => (
                  <button
                    key={env}
                    type="button"
                    role="radio"
                    aria-checked={form.environment === env}
                    onClick={() => setForm({ ...form, environment: env })}
                    className={cn(
                      'flex-1 rounded-full px-4 py-2 text-sm transition',
                      form.environment === env ? 'mh-nav-pill text-ink-700' : 'text-ink-400 hover:text-ink-700',
                    )}
                  >
                    {env === 'test' ? tt('dev.keys.envTest', 'Teste · simula escrita') : tt('dev.keys.envLive', 'Produção')}
                  </button>
                ))}
              </div>
            </div>

            <fieldset className="space-y-2">
              <legend className="kicker mb-1">{tt('dev.keys.scopes', 'Escopos')}</legend>
              {API_SCOPES.map((s) => {
                const checked = form.scopes.includes(s.id)
                return (
                  <label
                    key={s.id}
                    className={cn(
                      'flex cursor-pointer items-start gap-3 rounded-[14px] border px-3 py-2.5 transition',
                      checked ? 'border-sage-300 bg-sage-50/60 dark:bg-sage-900/30' : 'border-bone-200 dark:border-white/10',
                    )}
                  >
                    <input
                      type="checkbox"
                      className="mt-1 accent-sage-500"
                      checked={checked}
                      onChange={() =>
                        setForm({
                          ...form,
                          scopes: checked ? form.scopes.filter((x) => x !== s.id) : [...form.scopes, s.id],
                        })
                      }
                    />
                    <span className="min-w-0">
                      <span className="block text-sm text-ink-700">{s.label}</span>
                      <span className="block font-mono text-[11px] text-ink-300">{s.id}</span>
                      <span className="block text-xs text-ink-400">{s.description}</span>
                    </span>
                  </label>
                )
              })}
            </fieldset>

            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="key-rate">{tt('dev.keys.rate', 'Limite por minuto')}</label>
              <input
                id="key-rate"
                className="input font-mono"
                type="number"
                min={1}
                max={6000}
                value={form.rateLimit}
                onChange={(e) => setForm({ ...form, rateLimit: e.target.value })}
              />
              <p className="text-[11px] text-ink-400">{tt('dev.keys.rateHint', 'Acima disso a API responde 429 com Retry-After.')}</p>
            </div>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={!!activityFor}
        onClose={() => setActivityFor(null)}
        size="lg"
        title={activityFor ? `${tt('dev.keys.activityOf', 'Atividade')} · ${activityFor.name}` : undefined}
      >
        {activity === null ? (
          <div className="space-y-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-9 rounded-[12px] skeleton-shimmer" />
            ))}
          </div>
        ) : (
          <RequestsTable rows={activity} compact />
        )}
      </Modal>

      <SecretRevealModal secret={secret} onClose={() => setSecret(null)} />
      <ConfirmHost />
    </div>
  )
}
