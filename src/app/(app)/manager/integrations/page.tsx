'use client'

/**
 * /manager/integrations — contas externas do hotel.
 *
 * Lista o catálogo (src/lib/integrations/registry.ts) agrupado por tipo,
 * mostra provedor, modo e status salvos (RPC integration_list, sem
 * segredos) e permite conectar, testar e desconectar. Segredos vão só
 * para integration_save (SECURITY DEFINER) e nunca voltam ao navegador.
 */

import { useCallback, useMemo, useState } from 'react'
import * as Icons from 'lucide-react'
import { ExternalLink, Loader2, Plug, ShieldCheck, Unplug, Zap } from 'lucide-react'
import Link from 'next/link'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { Modal } from '@/components/shared/Modal'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import { Reveal } from '@/components/fx/Motion'
import { useProperty } from '@/contexts/PropertyContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'
import {
  InboundWebhookSecretCard,
  fetchInboundSecretStatus,
  type InboundSecretStatus,
} from '@/components/integrations/InboundWebhookSecretCard'
import {
  INTEGRATIONS,
  getProviderSpec,
  type IntegrationKind,
  type IntegrationSummary,
  type KindSpec,
} from '@/lib/integrations/registry'

const STATUS_LABEL: Record<IntegrationSummary['status'], string> = {
  connected: 'Conectado',
  pending: 'Aguardando verificação',
  error: 'Erro',
  disconnected: 'Desconectado',
}

const STATUS_DOT: Record<IntegrationSummary['status'], string> = {
  connected: 'status-dot-green',
  pending: 'status-dot-yellow',
  error: 'status-dot-red',
  disconnected: 'bg-ink-200',
}

function KindIcon({ name }: { name: string }) {
  const Cmp = (Icons as unknown as Record<string, React.ComponentType<{ size?: number; strokeWidth?: number }>>)[name] ?? Plug
  return <Cmp size={18} strokeWidth={1.5} />
}

type FormState = {
  kind: IntegrationKind
  provider: string
  mode: 'sandbox' | 'live'
  config: Record<string, string>
  secrets: Record<string, string>
}

export default function IntegrationsPage() {
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id
  const { confirm, ConfirmHost } = useConfirm()
  const { tt } = useTheme()

  const [loading, setLoading] = useState(true)
  const [items, setItems] = useState<IntegrationSummary[]>([])
  const [form, setForm] = useState<FormState | null>(null)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState<IntegrationKind | null>(null)
  const [webhookStatus, setWebhookStatus] = useState<InboundSecretStatus>({ state: 'forbidden' })

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const [list, whStatus] = await Promise.all([
        supabase.rpc('integration_list', { p_property_id: propertyId }),
        fetchInboundSecretStatus(propertyId),
      ])
      if (!list.error && Array.isArray(list.data)) setItems(list.data as IntegrationSummary[])
      setWebhookStatus(whStatus)
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  // Recarrega só o cartão do webhook (sem o skeleton da página inteira).
  const refreshWebhook = useCallback(async () => {
    if (!propertyId) return
    setWebhookStatus(await fetchInboundSecretStatus(propertyId))
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const byKind = useMemo(() => {
    const m = new Map<IntegrationKind, IntegrationSummary>()
    items.forEach((i) => m.set(i.kind, i))
    return m
  }, [items])

  const connectedCount = items.filter((i) => i.status === 'connected').length

  const openForm = (spec: KindSpec) => {
    const current = byKind.get(spec.kind)
    const provider = current?.provider ?? spec.providers[0]?.id ?? ''
    const config: Record<string, string> = {}
    Object.entries(current?.config ?? {}).forEach(([k, v]) => {
      config[k] = Array.isArray(v) ? v.join(',') : String(v ?? '')
    })
    setForm({ kind: spec.kind, provider, mode: current?.mode ?? 'sandbox', config, secrets: {} })
  }

  const save = async () => {
    if (!form || !propertyId) return
    const spec = getProviderSpec(form.kind, form.provider)
    if (!spec) return
    const current = byKind.get(form.kind)
    const keepSecrets = current?.provider === form.provider ? current.secret_keys : []
    const missing = [
      ...spec.config.filter((f) => f.required && !form.config[f.key]?.trim()).map((f) => f.label),
      ...spec.secrets
        .filter((f) => f.required && !form.secrets[f.key]?.trim() && !keepSecrets.includes(f.key))
        .map((f) => f.label),
    ]
    if (missing.length) {
      toast.error(`Preencha: ${missing.join(', ')}.`)
      return
    }
    const config: Record<string, unknown> = {}
    spec.config.forEach((f) => {
      const raw = form.config[f.key]?.trim()
      if (!raw) return
      config[f.key] = f.type === 'number' ? Number(raw) : f.key === 'methods' ? raw.split(',').map((s) => s.trim()).filter(Boolean) : raw
    })
    setSaving(true)
    try {
      const { error } = await supabase.rpc('integration_save', {
        p_property_id: propertyId,
        p_kind: form.kind,
        p_provider: form.provider,
        p_mode: form.mode,
        p_config: config,
        p_secrets: form.secrets,
      })
      if (error) {
        toast.error('Não foi possível salvar. Tente de novo em um momento.')
        return
      }
      toast.success('Integração salva.')
      const kind = form.kind
      setForm(null)
      await load()
      void test(kind)
    } finally {
      setSaving(false)
    }
  }

  const test = async (kind: IntegrationKind) => {
    if (!propertyId) return
    setTesting(kind)
    try {
      const res = await fetch('/api/integrations/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ property_id: propertyId, kind }),
      })
      const json = await res.json().catch(() => ({}))
      if (json.status === 'connected') toast.success(json.detail ?? 'Conectado.')
      else if (json.status === 'pending') toast(json.detail ?? 'Verificação no primeiro uso.')
      else toast.error(json.error ?? 'Falha ao testar a conexão.')
      await load()
    } catch {
      toast.error('Falha ao testar a conexão.')
    } finally {
      setTesting(null)
    }
  }

  const disconnect = async (kind: IntegrationKind, label: string) => {
    if (!propertyId) return
    const ok = await confirm({
      title: `Desconectar ${label}?`,
      description: 'As credenciais serão apagadas. Configuração e histórico ficam.',
      confirmLabel: 'Desconectar',
      variant: 'danger',
    })
    if (!ok) return
    const { error } = await supabase.rpc('integration_disconnect', { p_property_id: propertyId, p_kind: kind })
    if (error) {
      toast.error('Não foi possível desconectar.')
      return
    }
    toast.success('Desconectado.')
    await load()
  }

  const providerSpec = form ? getProviderSpec(form.kind, form.provider) : undefined
  const formKind = form ? INTEGRATIONS.find((k) => k.kind === form.kind) : undefined
  const currentForForm = form ? byKind.get(form.kind) : undefined

  return (
    <>
      <Header title="Integrações" />
      <main className="px-4 md:px-8 py-6 md:py-10 max-w-6xl mx-auto space-y-8">
        <Reveal>
          <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
            <div>
              <p className="kicker mb-2">Conexões do hotel</p>
              <h1 className="font-display text-[34px] md:text-[44px] leading-none tracking-[-0.025em] text-ink-700">
                Integrações
              </h1>
              <p className="mt-3 max-w-xl text-sm text-ink-400">
                Cada hotel conecta as próprias contas. Credenciais ficam só no servidor e nunca voltam ao navegador.
              </p>
            </div>
            <div className="glass-subtle px-4 py-3 flex items-center gap-3">
              <ShieldCheck size={18} strokeWidth={1.5} className="text-sage-500" />
              <div>
                <p className="mono-label">Conectadas</p>
                <p className="font-display text-2xl text-ink-700 leading-none mt-1">
                  {connectedCount} <span className="text-ink-300 text-base">de {INTEGRATIONS.length}</span>
                </p>
              </div>
            </div>
          </div>
        </Reveal>

        {loading ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-44 rounded-[20px] skeleton-shimmer" />
            ))}
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {INTEGRATIONS.map((spec) => {
              const current = byKind.get(spec.kind)
              const status = current?.status ?? 'disconnected'
              const provider = current ? getProviderSpec(spec.kind, current.provider) : undefined
              return (
                <article key={spec.kind} className="card-luxury p-5 flex flex-col gap-4">
                  <div className="flex items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full glass-subtle text-sage-500">
                      <KindIcon name={spec.icon} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <h2 className="font-display text-lg text-ink-700 leading-tight">{spec.label}</h2>
                      <p className="text-xs text-ink-400 mt-1 leading-relaxed">{spec.description}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 text-xs">
                    <span className={cn('h-2 w-2 rounded-full', STATUS_DOT[status])} aria-hidden />
                    <span className="text-ink-500">{STATUS_LABEL[status]}</span>
                    {provider ? <span className="mono-label ml-auto">{provider.name}</span> : null}
                    {current?.mode === 'sandbox' && current.status !== 'disconnected' ? (
                      <span className="cc-badge-meta">sandbox</span>
                    ) : null}
                  </div>
                  {current?.last_error ? (
                    <p className="text-xs text-status-alert-text bg-status-alert-soft rounded-[12px] px-3 py-2">{current.last_error}</p>
                  ) : null}

                  <div className="mt-auto flex flex-wrap gap-2">
                    {spec.managedAt ? (
                      <Link href={spec.managedAt} className="cc-btn-ghost !py-2 !text-xs">
                        Gerenciar <ExternalLink size={12} strokeWidth={1.5} />
                      </Link>
                    ) : null}
                    {(
                      <>
                        <button type="button" onClick={() => openForm(spec)} className="cc-btn-secondary !py-2 !text-xs">
                          <Plug size={13} strokeWidth={1.5} />
                          {current && current.status !== 'disconnected' ? 'Editar' : 'Conectar'}
                        </button>
                        {current && current.status !== 'disconnected' ? (
                          <>
                            <button
                              type="button"
                              onClick={() => test(spec.kind)}
                              disabled={testing === spec.kind}
                              className="cc-btn-ghost !py-2 !text-xs"
                            >
                              {testing === spec.kind ? (
                                <Loader2 size={13} strokeWidth={1.5} className="animate-spin" />
                              ) : (
                                <Zap size={13} strokeWidth={1.5} />
                              )}
                              Testar
                            </button>
                            <button
                              type="button"
                              onClick={() => disconnect(spec.kind, spec.label)}
                              className="cc-btn-ghost !py-2 !text-xs"
                            >
                              <Unplug size={13} strokeWidth={1.5} />
                              Desconectar
                            </button>
                          </>
                        ) : null}
                      </>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
        )}

        {!loading && propertyId && webhookStatus.state !== 'forbidden' && (
          <section className="space-y-3">
            <p className="kicker">{tt('whSecret.kicker', 'Webhooks recebidos')}</p>
            <InboundWebhookSecretCard propertyId={propertyId} status={webhookStatus} onRefresh={refreshWebhook} confirm={confirm} />
          </section>
        )}
      </main>

      <Modal
        open={!!form}
        onClose={() => setForm(null)}
        title={formKind ? `Conectar ${formKind.label.toLowerCase()}` : undefined}
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setForm(null)} className="cc-btn-ghost">
              Cancelar
            </button>
            <button type="button" onClick={save} disabled={saving} className="cc-btn-primary">
              {saving ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : null}
              Salvar e testar
            </button>
          </div>
        }
      >
        {form && formKind ? (
          <div className="space-y-5">
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="int-provider">Provedor</label>
              <select
                id="int-provider"
                className="input"
                value={form.provider}
                onChange={(e) => setForm({ ...form, provider: e.target.value, config: {}, secrets: {} })}
              >
                {formKind.providers.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
              {providerSpec ? (
                <p className="text-xs text-ink-400">
                  {providerSpec.description}{' '}
                  {providerSpec.docsUrl ? (
                    <a href={providerSpec.docsUrl} target="_blank" rel="noreferrer" className="underline hover:text-clay-500">
                      Documentação
                    </a>
                  ) : null}
                </p>
              ) : null}
            </div>

            <div className="flex gap-2" role="radiogroup" aria-label="Ambiente">
              {(['sandbox', 'live'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={form.mode === m}
                  onClick={() => setForm({ ...form, mode: m })}
                  className={cn(
                    'flex-1 rounded-full px-4 py-2 text-sm transition',
                    form.mode === m ? 'mh-nav-pill text-ink-700' : 'text-ink-400 hover:text-ink-700',
                  )}
                >
                  {m === 'sandbox' ? 'Sandbox (testes)' : 'Produção'}
                </button>
              ))}
            </div>

            {providerSpec?.config.length ? (
              <fieldset className="space-y-3">
                <legend className="kicker mb-1">Configuração</legend>
                {providerSpec.config.map((f) => (
                  <div key={f.key} className="space-y-1.5">
                    <label className="cc-label" htmlFor={`cfg-${f.key}`}>
                      {f.label}{f.required ? ' *' : ''}
                    </label>
                    <input
                      id={`cfg-${f.key}`}
                      className="input"
                      type={f.type === 'number' ? 'number' : f.type === 'email' ? 'email' : 'text'}
                      placeholder={f.placeholder}
                      value={form.config[f.key] ?? ''}
                      onChange={(e) => setForm({ ...form, config: { ...form.config, [f.key]: e.target.value } })}
                    />
                    {f.hint ? <p className="text-[11px] text-ink-400">{f.hint}</p> : null}
                  </div>
                ))}
              </fieldset>
            ) : null}

            {providerSpec?.secrets.length ? (
              <fieldset className="space-y-3">
                <legend className="kicker mb-1">Credenciais</legend>
                {providerSpec.secrets.map((f) => {
                  const saved = currentForForm?.provider === form.provider && currentForForm.secret_keys.includes(f.key)
                  return (
                    <div key={f.key} className="space-y-1.5">
                      <label className="cc-label" htmlFor={`sec-${f.key}`}>
                        {f.label}{f.required && !saved ? ' *' : ''}
                      </label>
                      <input
                        id={`sec-${f.key}`}
                        className="input font-mono"
                        type="password"
                        autoComplete="off"
                        placeholder={saved ? '•••••••• salvo — deixe vazio para manter' : f.placeholder}
                        value={form.secrets[f.key] ?? ''}
                        onChange={(e) => setForm({ ...form, secrets: { ...form.secrets, [f.key]: e.target.value } })}
                      />
                      {f.hint ? <p className="text-[11px] text-ink-400">{f.hint}</p> : null}
                    </div>
                  )
                })}
              </fieldset>
            ) : null}
          </div>
        ) : null}
      </Modal>
      <ConfirmHost />
    </>
  )
}
