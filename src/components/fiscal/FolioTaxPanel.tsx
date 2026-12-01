'use client'

/**
 * FolioTaxPanel — impostos do folio (taxa de serviço, taxa de turismo, ISS).
 *
 * Montagem sugerida: no bloco do folio em /manager/reservations/[id]
 *   <FolioTaxPanel folioId={folio.id} onChange={load} />
 *
 * Mostra calculado × lançado, permite dispensar a taxa de serviço (opcional
 * ao hóspede, Lei 13.419/2017), aplicar os impostos e fechar o folio
 * (fiscal_close_folio), e leva à emissão da NFS-e quando fechado.
 */
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Calculator, Loader2, Lock, Receipt } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useTheme } from '@/contexts/ThemeContext'
import { fiscalErrorMessage, type TaxPreview } from '@/lib/integrations/fiscal/types'
import { brl } from './format'

export function FolioTaxPanel({ folioId, onChange }: { folioId: string; onChange?: () => void }) {
  const { tt } = useTheme()
  const [data, setData] = useState<TaxPreview | null>(null)
  const [busy, setBusy] = useState<'apply' | 'close' | 'waive' | null>(null)

  const load = useCallback(async () => {
    const { data: res, error } = await supabase.rpc('fiscal_folio_tax_preview', { p_folio_id: folioId })
    if (!error && res?.ok) setData(res as TaxPreview)
  }, [folioId])

  useEffect(() => {
    void load()
  }, [load])

  const run = async (kind: 'apply' | 'close') => {
    setBusy(kind)
    try {
      const fn = kind === 'apply' ? 'fiscal_apply_folio_taxes' : 'fiscal_close_folio'
      const { data: res, error } = await supabase.rpc(fn, { p_folio_id: folioId })
      if (error || !res?.ok) {
        toast.error(fiscalErrorMessage(res ?? (error ? { error: error.code === '42501' ? 'forbidden' : undefined } : null)))
        return
      }
      toast.success(kind === 'apply' ? tt('fiscal.folio.applied', 'Impostos aplicados.') : tt('fiscal.folio.closed', 'Folio fechado.'))
      await load()
      onChange?.()
    } finally {
      setBusy(null)
    }
  }

  const waive = async (waived: boolean) => {
    setBusy('waive')
    try {
      const { data: res, error } = await supabase.rpc('fiscal_folio_waive', {
        p_folio_id: folioId,
        p_tax_kind: 'service_fee',
        p_waive: waived,
        p_reason: waived ? 'Hóspede optou por não pagar a taxa de serviço' : null,
      })
      if (error || !res?.ok) {
        toast.error(fiscalErrorMessage(res ?? null))
        return
      }
      setData(res as TaxPreview)
      toast.success(waived ? tt('fiscal.folio.waived', 'Taxa de serviço dispensada.') : tt('fiscal.folio.restored', 'Taxa de serviço reativada.'))
      onChange?.()
    } finally {
      setBusy(null)
    }
  }

  if (!data) return null
  const c = data.computed
  if (!c?.configured) {
    return (
      <div className="glass-subtle flex flex-wrap items-center gap-3 rounded-[14px] px-4 py-3 text-xs text-ink-500">
        <Calculator size={15} strokeWidth={1.5} className="text-ink-300" />
        {tt('fiscal.folio.notConfigured', 'Impostos do folio não configurados.')}
        <Link href="/manager/fiscal?tab=settings" className="ml-auto underline underline-offset-2 hover:text-clay-500">
          {tt('fiscal.folio.configure', 'Configurar')}
        </Link>
      </div>
    )
  }

  const open = data.folio.status === 'open'
  const posted = (kind: string) => data.posted.filter((p) => p.tax_kind === kind && !p.voided).reduce((s, p) => s + Number(p.amount), 0)
  const rows = [
    c.service_fee?.enabled
      ? { key: 'service_fee', label: c.service_fee.description, computed: c.service_fee.amount, posted: posted('service_fee'), waived: c.service_fee.waived }
      : null,
    c.tourism_tax && c.tourism_tax.mode !== 'none'
      ? { key: 'tourism_tax', label: c.tourism_tax.description, computed: c.tourism_tax.amount, posted: posted('tourism_tax'), waived: c.tourism_tax.waived }
      : null,
    c.iss
      ? {
          key: 'iss',
          label: `${c.iss.description} ${c.iss.mode === 'included' ? tt('fiscal.folio.issIncluded', '(incluso na diária)') : ''}`.trim(),
          computed: c.iss.amount,
          posted: c.iss.mode === 'added' ? posted('iss') : null,
          waived: false,
        }
      : null,
  ].filter(Boolean) as { key: string; label: string; computed: number; posted: number | null; waived: boolean }[]

  return (
    <div className="glass-subtle space-y-3 rounded-[14px] px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <Calculator size={15} strokeWidth={1.5} className="text-sage-500" />
        <p className="kicker">{tt('fiscal.folio.title', 'Impostos e taxas')}</p>
        <span className="mono-label ml-auto">
          {c.apply_mode === 'on_post'
            ? tt('fiscal.folio.modeOnPost', 'aplicados a cada lançamento')
            : c.apply_mode === 'on_close'
              ? tt('fiscal.folio.modeOnClose', 'aplicados no fechamento')
              : tt('fiscal.folio.modeManual', 'aplicação manual')}
        </span>
      </div>
      <ul className="space-y-1.5 text-xs">
        {rows.map((r) => (
          <li key={r.key} className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1 text-ink-600">{r.label}</span>
            {r.waived ? <span className="cc-badge-meta">{tt('fiscal.folio.waivedBadge', 'dispensada')}</span> : null}
            <span className="font-mono text-ink-700">{brl(r.computed)}</span>
            {r.posted !== null && Math.abs(r.posted - r.computed) > 0.004 ? (
              <span className="font-mono text-[10px] text-status-attention-text">
                {tt('fiscal.folio.posted', 'lançado')} {brl(r.posted)}
              </span>
            ) : null}
            {r.key === 'service_fee' && open ? (
              <button type="button" className="cc-btn-ghost !px-2 !py-1 !text-[11px]" onClick={() => waive(!r.waived)} disabled={busy !== null}>
                {r.waived ? tt('fiscal.folio.restore', 'Cobrar') : tt('fiscal.folio.waive', 'Dispensar')}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap justify-end gap-2">
        {open ? (
          <>
            <button type="button" className="cc-btn-ghost !py-1.5 !text-xs" onClick={() => run('apply')} disabled={busy !== null}>
              {busy === 'apply' ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <Calculator size={13} strokeWidth={1.5} />}
              {tt('fiscal.folio.apply', 'Aplicar impostos')}
            </button>
            <button type="button" className="cc-btn-secondary !py-1.5 !text-xs" onClick={() => run('close')} disabled={busy !== null}>
              {busy === 'close' ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <Lock size={13} strokeWidth={1.5} />}
              {tt('fiscal.folio.close', 'Fechar folio')}
            </button>
          </>
        ) : (
          <Link href={`/manager/fiscal?tab=issue&folio=${encodeURIComponent(folioId)}`} className="cc-btn-secondary !py-1.5 !text-xs">
            <Receipt size={13} strokeWidth={1.5} /> {tt('fiscal.folio.issueNfse', 'Emitir NFS-e')}
          </Link>
        )}
      </div>
    </div>
  )
}
