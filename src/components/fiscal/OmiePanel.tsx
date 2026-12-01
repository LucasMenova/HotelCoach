'use client'

/**
 * Omie — status da fila, simulação (dry-run), envio, categorias e
 * retentativa. Fala com /api/integrations/omie/sync (owner/manager).
 * Credenciais ficam em /manager/integrations (Contabilidade / ERP).
 */
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { AlertTriangle, ExternalLink, ListOrdered, Loader2, RefreshCw, RotateCcw, Send, Tags, TestTube2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import { brl, dateTime } from './format'

type Status = {
  ok: boolean
  integration: { provider: string; mode: string; status: string; has_credentials: boolean; last_error: string | null } | null
  settings: {
    omie_dry_run: boolean
    omie_auto_sync: boolean
    omie_bank_account_id: string | null
    omie_sync_from: string | null
    omie_default_category: string | null
    omie_last_run_at: string | null
    omie_last_run_summary: Record<string, unknown>
  } | null
  queue: Record<string, number>
  links: Record<string, number>
  categories: { code: string; description: string | null; kind: string | null }[]
  recent: { id: string; entity_type: string; local_id: string; status: string; attempts: number; last_error: string | null; amount: string | null; label: string | null; next_attempt_at: string; updated_at: string }[]
}

type RunResult = {
  ok: boolean
  dryRun?: boolean
  done?: number
  errors?: number
  deferred?: number
  skipped?: number
  message?: string
  preview?: { entity: string; localId: string; call: string; payload: Record<string, unknown> }[]
}

const ENTITY: Record<string, string> = { customer: 'Cliente', receivable: 'Conta a receber', receipt: 'Recebimento', category: 'Categoria' }
const STATUS: Record<string, string> = { pending: 'na fila', processing: 'enviando', done: 'enviado', error: 'com erro', dead: 'esgotado', skipped: 'manual' }

export function OmiePanel({ propertyId }: { propertyId: string }) {
  const { tt } = useTheme()
  const [st, setSt] = useState<Status | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [last, setLast] = useState<RunResult | null>(null)
  const [form, setForm] = useState({ omie_bank_account_id: '', omie_sync_from: '', omie_default_category: '', omie_dry_run: true, omie_auto_sync: false })

  const load = useCallback(async () => {
    const res = await fetch(`/api/integrations/omie/sync?propertyId=${encodeURIComponent(propertyId)}`, { cache: 'no-store' })
    const j = (await res.json().catch(() => null)) as Status | null
    if (j?.ok) {
      setSt(j)
      setForm({
        omie_bank_account_id: j.settings?.omie_bank_account_id ?? '',
        omie_sync_from: j.settings?.omie_sync_from ?? '',
        omie_default_category: j.settings?.omie_default_category ?? '',
        omie_dry_run: j.settings?.omie_dry_run ?? true,
        omie_auto_sync: j.settings?.omie_auto_sync ?? false,
      })
    }
  }, [propertyId])

  useEffect(() => {
    void load()
  }, [load])

  const run = async (action: 'run' | 'enqueue' | 'process' | 'categories' | 'retry', dryRun?: boolean) => {
    setBusy(action + (dryRun ? '-dry' : ''))
    try {
      const res = await fetch('/api/integrations/omie/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ propertyId, action, dryRun }),
      })
      const j = (await res.json().catch(() => null)) as RunResult | null
      if (!res.ok || !j?.ok) {
        toast.error(j?.message ?? tt('omie.error', 'Não foi possível sincronizar agora. Tente de novo em um momento.'))
      } else {
        setLast(j)
        toast.success(j.message ?? tt('omie.ok', 'Sincronização concluída.'))
      }
      await load()
    } finally {
      setBusy(null)
    }
  }

  const saveSettings = async () => {
    setBusy('settings')
    try {
      const { data, error } = await supabase.rpc('accounting_settings_save', { p_property_id: propertyId, p_settings: form })
      if (error || !data?.ok) toast.error(data?.message ?? tt('omie.saveError', 'Não foi possível salvar. Tente de novo em um momento.'))
      else toast.success(tt('omie.saved', 'Configuração do Omie salva.'))
      await load()
    } finally {
      setBusy(null)
    }
  }

  const connected = !!st?.integration?.has_credentials && st.integration.provider === 'omie'
  const q = st?.queue ?? {}
  const live = connected && !form.omie_dry_run

  return (
    <div className="space-y-5">
      <div className="card-luxury space-y-4 p-5 md:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="kicker mb-1">ERP</p>
            <h2 className="font-display text-lg text-ink-700">{tt('omie.title', 'Sincronização com o Omie')}</h2>
            <p className="mono-label mt-1">{tt('omie.meta', 'clientes · contas a receber · recebimentos · categorias')}</p>
          </div>
          <span className={cn('rounded-full px-3 py-1 text-xs', connected ? 'bg-status-ready-soft text-status-ready-text' : 'glass-subtle text-ink-500')}>
            {connected ? (live ? tt('omie.live', 'Conectado · envio real') : tt('omie.dry', 'Conectado · simulação')) : tt('omie.notConnected', 'Sem credenciais · simulação')}
          </span>
        </div>

        {!connected ? (
          <p className="text-sm text-ink-500">
            {tt('omie.connectHint', 'Cadastre a app key e o app secret do Omie em Integrações. Até lá, tudo roda em simulação: os envios são montados e mostrados aqui, sem chegar ao Omie.')}{' '}
            <Link href="/manager/integrations" className="inline-flex items-center gap-1 text-sage-600 underline-offset-2 hover:underline">
              {tt('omie.goIntegrations', 'Abrir Integrações')} <ExternalLink size={12} strokeWidth={1.5} />
            </Link>
          </p>
        ) : null}

        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          {(['pending', 'error', 'dead', 'skipped', 'done'] as const).map((k) => (
            <div key={k} className={cn('glass-subtle rounded-[16px] p-3', (k === 'error' || k === 'dead') && (q[k] ?? 0) > 0 && 'ring-1 ring-status-attention-border')}>
              <p className="mono-label">{tt(`omie.status.${k}`, STATUS[k])}</p>
              <p className="mt-1.5 font-display text-[20px] leading-none text-ink-700">{q[k] ?? 0}</p>
            </div>
          ))}
        </div>
        <p className="text-[11px] text-ink-400">
          {tt('omie.linked', 'Já vinculados no Omie')}: {st?.links.customer ?? 0} {tt('omie.customers', 'clientes')} · {st?.links.receivable ?? 0} {tt('omie.receivables', 'contas a receber')} · {st?.links.receipt ?? 0} {tt('omie.receipts', 'recebimentos')}
          {st?.settings?.omie_last_run_at ? ` · ${tt('omie.lastRun', 'última rodada')} ${dateTime(st.settings.omie_last_run_at)}` : ''}
        </p>

        <div className="flex flex-wrap gap-2">
          <button type="button" className="cc-btn-secondary !py-2 !text-xs" onClick={() => run('run', true)} disabled={busy !== null}>
            {busy === 'run-dry' ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <TestTube2 size={13} strokeWidth={1.5} />}
            {tt('omie.simulate', 'Simular envio')}
          </button>
          <button type="button" className="cc-btn-secondary !py-2 !text-xs" onClick={() => run('run')} disabled={busy !== null || !live}
            title={live ? undefined : tt('omie.liveHint', 'Desligue a simulação e conecte o Omie para enviar.')}>
            {busy === 'run' ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <Send size={13} strokeWidth={1.5} />}
            {tt('omie.sync', 'Sincronizar agora')}
          </button>
          <button type="button" className="cc-btn-ghost !py-2 !text-xs" onClick={() => run('enqueue')} disabled={busy !== null}>
            {busy === 'enqueue' ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <ListOrdered size={13} strokeWidth={1.5} />}
            {tt('omie.enqueue', 'Atualizar fila')}
          </button>
          <button type="button" className="cc-btn-ghost !py-2 !text-xs" onClick={() => run('categories')} disabled={busy !== null || !connected}>
            {busy === 'categories' ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <Tags size={13} strokeWidth={1.5} />}
            {tt('omie.categories', 'Baixar categorias')}
          </button>
          {(q.error ?? 0) + (q.dead ?? 0) > 0 ? (
            <button type="button" className="cc-btn-ghost !py-2 !text-xs" onClick={() => run('retry')} disabled={busy !== null}>
              {busy === 'retry' ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <RotateCcw size={13} strokeWidth={1.5} />}
              {tt('omie.retry', 'Reenviar com erro')}
            </button>
          ) : null}
          <button type="button" className="cc-btn-ghost !px-2 !py-2" aria-label={tt('omie.refresh', 'Atualizar')} onClick={() => void load()} disabled={busy !== null}>
            <RefreshCw size={13} strokeWidth={1.5} />
          </button>
        </div>

        {last ? (
          <div className="glass-subtle space-y-2 rounded-[14px] p-4 text-xs text-ink-600">
            <p>
              {last.dryRun ? tt('omie.simulation', 'Simulação') : tt('omie.sent', 'Envio')}: {last.done ?? 0} {tt('omie.okShort', 'ok')} · {last.errors ?? 0} {tt('omie.errShort', 'erro')} · {last.deferred ?? 0} {tt('omie.waitShort', 'aguardando')} · {last.skipped ?? 0} {tt('omie.manualShort', 'manual')}
            </p>
            {last.preview?.length ? (
              <details>
                <summary className="cursor-pointer text-ink-500">{tt('omie.previewCalls', 'Ver chamadas montadas')} ({last.preview.length})</summary>
                <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-ink-500">
                  {last.preview.map((p) => `${p.call} · ${p.localId}\n${JSON.stringify(p.payload, null, 2)}`).join('\n\n')}
                </pre>
              </details>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <div className="card-luxury space-y-3 p-5 md:p-6">
          <p className="kicker">{tt('omie.settings', 'Parâmetros')}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="om-cc">{tt('omie.bankAccount', 'Conta corrente (nCodCC)')}</label>
              <input id="om-cc" className="input font-mono" inputMode="numeric" value={form.omie_bank_account_id} onChange={(e) => setForm((f) => ({ ...f, omie_bank_account_id: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="om-cat">{tt('omie.defaultCategory', 'Categoria padrão')}</label>
              <input id="om-cat" className="input font-mono" placeholder="1.01.01" value={form.omie_default_category} onChange={(e) => setForm((f) => ({ ...f, omie_default_category: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="om-from">{tt('omie.from', 'Sincronizar a partir de')}</label>
              <input id="om-from" type="date" className="input" value={form.omie_sync_from} onChange={(e) => setForm((f) => ({ ...f, omie_sync_from: e.target.value }))} />
            </div>
            <div className="space-y-2 self-end pb-1 text-sm text-ink-600">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={form.omie_dry_run} onChange={(e) => setForm((f) => ({ ...f, omie_dry_run: e.target.checked }))} />
                {tt('omie.dryRun', 'Simulação (não envia)')}
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={form.omie_auto_sync} onChange={(e) => setForm((f) => ({ ...f, omie_auto_sync: e.target.checked }))} />
                {tt('omie.auto', 'Sincronizar de hora em hora')}
              </label>
            </div>
          </div>
          <div className="flex justify-end">
            <button type="button" className="cc-btn-secondary !py-2 !text-xs" onClick={saveSettings} disabled={busy !== null}>
              {busy === 'settings' ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : null}
              {tt('omie.saveSettings', 'Salvar parâmetros')}
            </button>
          </div>
          {st?.categories.length ? (
            <div>
              <p className="mono-label mb-1.5">{tt('omie.knownCategories', 'Categorias do Omie')}</p>
              <ul className="flex flex-wrap gap-1.5">
                {st.categories.slice(0, 40).map((c) => (
                  <li key={c.code} className="glass-subtle rounded-full px-2.5 py-1 text-[11px] text-ink-600"><span className="font-mono">{c.code}</span> {c.description}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>

        <div className="card-luxury p-5 md:p-6">
          <p className="kicker">{tt('omie.recent', 'Fila')}</p>
          {st?.recent.length ? (
            <ul className="mt-3 max-h-80 divide-y divide-cc-border/60 overflow-y-auto">
              {st.recent.map((r) => (
                <li key={r.id} className="py-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-ink-700">{tt(`omie.entity.${r.entity_type}`, ENTITY[r.entity_type] ?? r.entity_type)}</span>
                    <span className={cn('rounded-full px-2 py-0.5 font-mono text-[10px]', r.status === 'error' || r.status === 'dead' ? 'bg-status-alert-soft text-status-alert-text' : 'bg-bone-200 text-ink-500')}>
                      {tt(`omie.status.${r.status}`, STATUS[r.status] ?? r.status)}
                    </span>
                    {r.amount ? <span className="font-mono text-ink-600">{brl(r.amount)}</span> : null}
                    <span className="ml-auto font-mono text-[10px] text-ink-400">{dateTime(r.updated_at)}</span>
                  </div>
                  {r.label ? <p className="mt-0.5 truncate text-ink-400">{r.label}</p> : null}
                  {r.last_error && r.status !== 'done' ? (
                    <p className="mt-0.5 flex gap-1 text-status-alert-text"><AlertTriangle size={12} strokeWidth={1.5} className="mt-0.5 shrink-0" />{r.last_error}</p>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-ink-400">{tt('omie.emptyQueue', 'Fila vazia. Use “Atualizar fila” para trazer folios fechados e o city ledger.')}</p>
          )}
        </div>
      </div>
    </div>
  )
}
