'use client'

/**
 * Aba FNRH da tela Fiscal: fichas do período, reservas sem ficha, envio em
 * lote pela API oficial, exportação (JSON no formato /hospedagem/registrar
 * da FNRH v2 e CSV) para envio manual no portal, e baixa manual com protocolo.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Download, FileJson, IdCard, Loader2, Send, Stamp } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/shared/EmptyState'
import { Modal } from '@/components/shared/Modal'
import { FNRH_FIELD_LABEL } from '@/lib/integrations/fiscal/fnrh-domains'
import { DemoModeNotice } from './DemoModeNotice'
import { FnrhStatusBadge } from './FiscalStatusBadge'
import { FnrhForm } from './FnrhForm'
import { downloadFile, shortDate, toCsv, ymd } from './format'

type Row = {
  id: string
  reservation_id: string
  confirmation_code: string
  reservation_status: string
  check_in_date: string
  check_out_date: string
  full_name: string
  is_primary: boolean
  document_type: string | null
  document_number: string | null
  nationality: string | null
  status: string
  missing_fields: string[]
  sync_mode: string | null
  sent_at: string | null
  last_error: string | null
}

type Missing = { reservation_id: string; confirmation_code: string; status: string; check_in_date: string; check_out_date: string; guest_name: string | null; adults: number; children: number }

type ListPayload = {
  ok: boolean
  records: Row[]
  missing_reservations: Missing[]
  counts: { total: number; sent: number; ready: number; incomplete: number; error: number }
}

const FILTERS = [
  { id: '', label: 'Todas' },
  { id: 'ready', label: 'Prontas' },
  { id: 'incomplete', label: 'Incompletas' },
  { id: 'error', label: 'Com erro' },
  { id: 'sent', label: 'Enviadas' },
]

export function FnrhPanel({ propertyId, demo }: { propertyId: string; demo: boolean }) {
  const { tt } = useTheme()
  const today = new Date()
  const [from, setFrom] = useState(ymd(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 30)))
  const [to, setTo] = useState(ymd(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 7)))
  const [status, setStatus] = useState('')
  const [data, setData] = useState<ListPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [openRes, setOpenRes] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [manualOpen, setManualOpen] = useState(false)
  const [protocol, setProtocol] = useState('')
  const [busy, setBusy] = useState<'batch' | 'export' | 'manual' | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const { data: res, error } = await supabase.rpc('fnrh_list', {
        p_property_id: propertyId,
        p_from: from,
        p_to: to,
        p_status: status || null,
      })
      if (!error && res?.ok) setData(res as ListPayload)
    } finally {
      setLoading(false)
    }
  }, [propertyId, from, to, status])

  useEffect(() => {
    void load()
  }, [load])

  const groups = useMemo(() => {
    const m = new Map<string, Row[]>()
    ;(data?.records ?? []).forEach((r) => m.set(r.reservation_id, [...(m.get(r.reservation_id) ?? []), r]))
    return Array.from(m.entries())
  }, [data])

  const pendingReservations = useMemo(
    () => Array.from(new Set((data?.records ?? []).filter((r) => r.status === 'ready' || r.status === 'error').map((r) => r.reservation_id))),
    [data],
  )

  const sendBatch = async () => {
    setBusy('batch')
    let ok = 0
    let fail = 0
    for (const rid of pendingReservations) {
      const res = await fetch('/api/fiscal/fnrh/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reservation_id: rid, action: 'register' }),
      })
      const json = await res.json().catch(() => ({}))
      if (json.ok) ok += json.sent ?? 1
      else fail += 1
    }
    setBusy(null)
    if (ok) toast.success(`${ok} ${tt('fiscal.fnrh.batchSent', 'ficha(s) enviadas.')}`)
    if (fail) toast.error(`${fail} ${tt('fiscal.fnrh.batchFailed', 'reserva(s) com erro.')}`)
    await load()
  }

  const exportFile = async (format: 'json' | 'csv') => {
    setBusy('export')
    try {
      const { data: res, error } = await supabase.rpc('fnrh_export', {
        p_property_id: propertyId,
        p_from: from,
        p_to: to,
        p_only_pending: status !== 'sent',
      })
      if (error || !res?.ok) {
        toast.error(tt('fiscal.fnrh.exportError', 'Não foi possível exportar.'))
        return
      }
      const stamp = `${from}_${to}`
      if (format === 'json') {
        downloadFile(`fnrh-${stamp}.json`, JSON.stringify(res.reservations, null, 2), 'application/json')
      } else {
        downloadFile(`fnrh-${stamp}.csv`, '﻿' + toCsv(res.rows as Record<string, unknown>[]), 'text/csv;charset=utf-8')
      }
      toast.success(tt('fiscal.fnrh.exported', 'Arquivo gerado.'))
    } finally {
      setBusy(null)
    }
  }

  const markManual = async () => {
    if (!selected.size) return
    setBusy('manual')
    try {
      const { data: res, error } = await supabase.rpc('fnrh_mark_manual_sent', {
        p_record_ids: Array.from(selected),
        p_reference: protocol.trim() || null,
      })
      if (error || !res?.ok) toast.error(tt('fiscal.fnrh.manualError', 'Não foi possível registrar.'))
      else toast.success(`${res.marked} ${tt('fiscal.fnrh.manualDone', 'ficha(s) marcadas como enviadas.')}`)
      setManualOpen(false)
      setProtocol('')
      setSelected(new Set())
      await load()
    } finally {
      setBusy(null)
    }
  }

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const c = data?.counts

  return (
    <div className="space-y-5">
      {demo ? <DemoModeNotice scope="fnrh" /> : null}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {[
          { label: tt('fiscal.fnrh.kpiTotal', 'Fichas no período'), value: c?.total ?? 0 },
          { label: tt('fiscal.fnrh.kpiSent', 'Enviadas'), value: c?.sent ?? 0 },
          { label: tt('fiscal.fnrh.kpiReady', 'Prontas'), value: c?.ready ?? 0 },
          { label: tt('fiscal.fnrh.kpiIncomplete', 'Incompletas'), value: c?.incomplete ?? 0 },
          { label: tt('fiscal.fnrh.kpiMissing', 'Reservas sem ficha'), value: data?.missing_reservations.length ?? 0 },
        ].map((k) => (
          <div key={k.label} className="glass-subtle rounded-[14px] px-4 py-3">
            <p className="mono-label">{k.label}</p>
            <p className="num mt-1 text-2xl text-ink-700">{k.value}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <label className="cc-label" htmlFor="fnrh-from">{tt('fiscal.fnrh.from', 'Chegadas de')}</label>
          <input id="fnrh-from" type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <label className="cc-label" htmlFor="fnrh-to">{tt('fiscal.fnrh.to', 'até')}</label>
          <input id="fnrh-to" type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={tt('fiscal.fnrh.filter', 'Filtrar')}>
          {FILTERS.map((f) => (
            <button key={f.id} type="button" role="tab" aria-selected={status === f.id} onClick={() => setStatus(f.id)}
              className={cn('rounded-full px-3 py-1.5 text-xs transition duration-domus-fast ease-domus', status === f.id ? 'mh-nav-pill text-ink-700' : 'text-ink-400 hover:text-ink-700')}>
              {tt(`fiscal.fnrh.filter.${f.id || 'all'}`, f.label)}
            </button>
          ))}
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          <button type="button" className="cc-btn-ghost !py-2 !text-xs" onClick={() => exportFile('csv')} disabled={busy !== null}>
            <Download size={13} strokeWidth={1.5} /> CSV
          </button>
          <button type="button" className="cc-btn-ghost !py-2 !text-xs" onClick={() => exportFile('json')} disabled={busy !== null}>
            <FileJson size={13} strokeWidth={1.5} /> JSON FNRH
          </button>
          {selected.size ? (
            <button type="button" className="cc-btn-secondary !py-2 !text-xs" onClick={() => setManualOpen(true)}>
              <Stamp size={13} strokeWidth={1.5} /> {tt('fiscal.fnrh.markManual', 'Enviadas pelo portal')} ({selected.size})
            </button>
          ) : null}
          {pendingReservations.length ? (
            <button type="button" className="cc-btn-primary !py-2 !text-xs" onClick={sendBatch} disabled={busy !== null}>
              {busy === 'batch' ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <Send size={13} strokeWidth={1.5} />}
              {tt('fiscal.fnrh.sendPending', 'Enviar prontas')} ({pendingReservations.length})
            </button>
          ) : null}
        </div>
      </div>
      <p className="text-[11px] leading-relaxed text-ink-400">
        {tt(
          'fiscal.fnrh.exportHint',
          'Sem API conectada, exporte o JSON (formato oficial /hospedagem/registrar) ou o CSV e registre no portal FNRH Digital; depois marque as fichas como enviadas informando o protocolo.',
        )}
      </p>

      {loading && !data ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-16 rounded-[14px] skeleton-shimmer" />
          ))}
        </div>
      ) : (
        <>
          {data?.missing_reservations.length ? (
            <div className="card-luxury p-5">
              <p className="kicker mb-3">{tt('fiscal.fnrh.withoutRecord', 'Reservas sem ficha')}</p>
              <ul className="divide-y divide-cc-border/60">
                {data.missing_reservations.map((m) => (
                  <li key={m.reservation_id} className="flex flex-wrap items-center gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-ink-700">{m.guest_name ?? '—'}</p>
                      <p className="font-mono text-[11px] text-ink-400">
                        {m.confirmation_code} · {shortDate(m.check_in_date)} → {shortDate(m.check_out_date)} · {m.adults + m.children} {tt('fiscal.fnrh.guests', 'hóspedes')}
                      </p>
                    </div>
                    <button type="button" className="cc-btn-secondary !py-1.5 !text-xs" onClick={() => setOpenRes(m.reservation_id)}>
                      <IdCard size={13} strokeWidth={1.5} /> {tt('fiscal.fnrh.fill', 'Preencher ficha')}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {groups.length ? (
            <div className="space-y-3">
              {groups.map(([rid, rows]) => (
                <article key={rid} className="card-luxury p-5">
                  <div className="mb-3 flex flex-wrap items-center gap-2">
                    <p className="font-display text-base text-ink-700">{rows[0].confirmation_code}</p>
                    <span className="mono-label">{shortDate(rows[0].check_in_date)} → {shortDate(rows[0].check_out_date)}</span>
                    <button type="button" className="cc-btn-ghost ml-auto !py-1.5 !text-xs" onClick={() => setOpenRes(rid)}>
                      {tt('fiscal.fnrh.open', 'Abrir fichas')}
                    </button>
                  </div>
                  <ul className="space-y-1.5">
                    {rows.map((r) => {
                      const selectable = r.status === 'ready' || r.status === 'error'
                      return (
                        <li key={r.id} className="flex flex-wrap items-center gap-3 text-sm">
                          <input type="checkbox" aria-label={r.full_name} disabled={!selectable} checked={selected.has(r.id)} onChange={() => toggle(r.id)} />
                          <span className="min-w-0 flex-1 text-ink-700">
                            {r.full_name}
                            {r.is_primary ? <span className="ml-2 text-[11px] text-ink-400">{tt('fiscal.fnrh.primary', 'principal')}</span> : null}
                          </span>
                          <span className="font-mono text-[11px] text-ink-400">{r.document_type} {r.document_number}</span>
                          <FnrhStatusBadge status={r.status} />
                          {r.status === 'incomplete' ? (
                            <span className="w-full pl-7 text-[11px] text-status-attention-text">
                              {r.missing_fields.map((f) => tt(`fiscal.fnrh.field.${f}`, FNRH_FIELD_LABEL[f] ?? f)).join(', ')}
                            </span>
                          ) : null}
                          {r.last_error ? <span className="w-full pl-7 text-[11px] text-status-alert-text">{r.last_error}</span> : null}
                        </li>
                      )
                    })}
                  </ul>
                </article>
              ))}
            </div>
          ) : !data?.missing_reservations.length ? (
            <EmptyState title={tt('fiscal.fnrh.emptyTitle', 'Nenhuma ficha no período.')} meta={`${shortDate(from)} → ${shortDate(to)}`} />
          ) : null}
        </>
      )}

      <Modal open={!!openRes} onClose={() => setOpenRes(null)} title={tt('fiscal.fnrh.modalTitle', 'Fichas FNRH')} size="lg">
        {openRes ? <FnrhForm reservationId={openRes} onChange={load} compact /> : null}
      </Modal>

      <Modal
        open={manualOpen}
        onClose={() => setManualOpen(false)}
        size="sm"
        title={tt('fiscal.fnrh.manualTitle', 'Registrar envio pelo portal')}
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" className="cc-btn-ghost" onClick={() => setManualOpen(false)}>{tt('common.cancel', 'Cancelar')}</button>
            <button type="button" className="cc-btn-primary" onClick={markManual} disabled={busy === 'manual'}>
              {busy === 'manual' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Stamp size={14} strokeWidth={1.5} />}
              {tt('fiscal.fnrh.manualConfirm', 'Marcar como enviadas')}
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-ink-500">
            {selected.size} {tt('fiscal.fnrh.manualBody', 'ficha(s) registradas no portal FNRH Digital.')}
          </p>
          <div className="space-y-1.5">
            <label className="cc-label" htmlFor="fnrh-proto">{tt('fiscal.fnrh.protocol', 'Protocolo / referência')}</label>
            <input id="fnrh-proto" className="input font-mono" value={protocol} onChange={(e) => setProtocol(e.target.value)} />
          </div>
        </div>
      </Modal>
    </div>
  )
}
