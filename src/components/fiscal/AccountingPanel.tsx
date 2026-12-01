'use client'

/**
 * Contabilidade — exportação por competência para o escritório, plano de
 * contas com de-para e histórico (migration 125).
 *
 * Prévia: accounting_export_facts + buildJournal no navegador (mesma função
 * usada pelo download em /api/accounting/export). Download: CSV, Alterdata,
 * Domínio ou pacote ZIP com os XML das notas. Somente owner/manager.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, BookOpen, Download, FileArchive, History, Loader2, Plus, Save } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/shared/EmptyState'
import { buildJournal, brDate, trialBalance, type Account, type AccountingFacts, type Mapping } from '@/lib/accounting/journal'
import { brl, dateTime, monthLabel } from './format'
import { OmiePanel } from './OmiePanel'

type ChartResponse = {
  ok: boolean
  accounts: (Account & { id: string; active: boolean })[]
  mappings: (Mapping & { omie_category_code: string | null })[]
  settings: Record<string, unknown> | null
  source_keys: Record<string, string[]>
}

type HistoryRow = {
  id: string
  competence: string
  format: string
  entries_count: number
  total_amount: number
  invoices_count: number
  issues_count: number
  created_at: string
  created_by_name: string | null
}

const SOURCE_LABEL: Record<string, string> = {
  folio_revenue: 'Receitas do folio',
  folio_tax: 'Taxas do folio',
  folio_receipt: 'Recebimentos',
  folio_city_ledger: 'Faturado para empresas',
  folio_refund: 'Devoluções',
  pos_sale: 'A&B no balcão',
  city_ledger: 'City ledger',
  fee: 'Tarifas',
  expense: 'Despesas',
  tax_provision: 'Provisão de tributos',
}

const TYPE_LABEL: Record<string, string> = {
  revenue: 'Receitas',
  tax: 'Taxas do folio',
  payment_method: 'Meios de pagamento',
  expense_category: 'Categorias de despesa',
  control: 'Contas de controle',
  fiscal: 'Tributos',
  fee: 'Tarifas',
}

const KEY_LABEL: Record<string, string> = {
  room: 'Diárias',
  food_beverage: 'A&B no folio',
  minibar: 'Frigobar',
  laundry: 'Lavanderia',
  service: 'Serviços',
  extra: 'Extras',
  adjustment: 'Ajustes',
  discount: 'Descontos',
  fb_pos: 'A&B no balcão',
  city_ledger_manual: 'Cobrança avulsa (city ledger)',
  service_fee: 'Taxa de serviço',
  tourism_tax: 'Taxa de turismo',
  iss: 'ISS destacado',
  cash: 'Dinheiro',
  pix: 'Pix',
  bank_transfer: 'Transferência',
  boleto: 'Boleto',
  card: 'Cartão (online)',
  card_credit: 'Cartão de crédito',
  card_debit: 'Cartão de débito',
  voucher: 'Voucher',
  ota_prepaid: 'Pré-pago OTA',
  other: 'Outros',
  receivable_guests: 'Clientes · hóspedes',
  receivable_companies: 'Clientes · empresas',
  payable_suppliers: 'Fornecedores',
  refunds: 'Devoluções',
  iss_expense: 'ISS (dedução)',
  iss_payable: 'ISS a recolher',
  simples_expense: 'Simples (dedução)',
  simples_payable: 'Simples a recolher',
  pis_expense: 'PIS (dedução)',
  pis_payable: 'PIS a recolher',
  cofins_expense: 'COFINS (dedução)',
  cofins_payable: 'COFINS a recolher',
  acquirer_fees: 'Tarifas de PSP/adquirente',
  '*': 'Demais (curinga)',
}

const FORMATS: { id: 'csv' | 'alterdata' | 'dominio'; label: string; meta: string }[] = [
  { id: 'csv', label: 'CSV', meta: 'planilha' },
  { id: 'alterdata', label: 'Alterdata', meta: 'TXT personalizado' },
  { id: 'dominio', label: 'Domínio', meta: 'leiaute com separador' },
]

function competence(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

async function download(url: string, fallbackName: string) {
  const res = await fetch(url, { cache: 'no-store' })
  if (!res.ok) {
    const j = await res.json().catch(() => null)
    throw new Error(j?.message ?? 'Não foi possível gerar o arquivo. Tente de novo em um momento.')
  }
  const blob = await res.blob()
  const cd = res.headers.get('content-disposition') ?? ''
  const name = /filename="([^"]+)"/.exec(cd)?.[1] ?? fallbackName
  const href = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = href
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(href), 1000)
}

export function AccountingPanel({ propertyId, month, canEdit }: { propertyId: string; month: Date; canEdit: boolean }) {
  const { tt } = useTheme()
  const [loading, setLoading] = useState(true)
  const [facts, setFacts] = useState<AccountingFacts | null>(null)
  const [chart, setChart] = useState<ChartResponse | null>(null)
  const [history, setHistory] = useState<HistoryRow[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [view, setView] = useState<'export' | 'chart' | 'omie'>('export')
  const [draftAccounts, setDraftAccounts] = useState<ChartResponse['accounts']>([])
  const [draftMaps, setDraftMaps] = useState<Record<string, { account_code: string; omie_category_code: string }>>({})
  const [dirty, setDirty] = useState(false)

  const comp = competence(month)

  const load = useCallback(async () => {
    if (!canEdit) {
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      const [f, c, h] = await Promise.all([
        supabase.rpc('accounting_export_facts', { p_property_id: propertyId, p_month: `${comp}-01` }),
        supabase.rpc('accounting_chart_get', { p_property_id: propertyId }),
        supabase.rpc('accounting_export_history', { p_property_id: propertyId, p_limit: 12 }),
      ])
      if (!f.error && f.data?.ok) setFacts(f.data as AccountingFacts)
      if (!c.error && c.data?.ok) {
        const ch = c.data as ChartResponse
        setChart(ch)
        setDraftAccounts(ch.accounts)
        setDraftMaps(
          Object.fromEntries(
            ch.mappings.map((m) => [`${m.source_type}:${m.source_key}`, { account_code: m.account_code, omie_category_code: m.omie_category_code ?? '' }]),
          ),
        )
        setDirty(false)
      }
      if (!h.error && Array.isArray(h.data)) setHistory(h.data as HistoryRow[])
    } finally {
      setLoading(false)
    }
  }, [propertyId, comp, canEdit])

  useEffect(() => {
    void load()
  }, [load])

  const journal = useMemo(() => (facts ? buildJournal(facts) : null), [facts])
  const balance = useMemo(() => (journal ? trialBalance(journal.entries) : []), [journal])

  const doDownload = async (format: 'csv' | 'alterdata' | 'dominio' | 'zip') => {
    setBusy(format)
    try {
      await download(`/api/accounting/export?propertyId=${encodeURIComponent(propertyId)}&month=${comp}&format=${format}`, `mobius-contabil-${comp}.${format === 'zip' ? 'zip' : format === 'csv' ? 'csv' : 'txt'}`)
      toast.success(tt('accounting.downloaded', 'Arquivo gerado.'))
      const h = await supabase.rpc('accounting_export_history', { p_property_id: propertyId, p_limit: 12 })
      if (!h.error && Array.isArray(h.data)) setHistory(h.data as HistoryRow[])
    } catch (err) {
      toast.error(err instanceof Error ? err.message : tt('accounting.downloadError', 'Não foi possível gerar o arquivo.'))
    } finally {
      setBusy(null)
    }
  }

  const saveChart = async () => {
    if (!chart) return
    setBusy('chart')
    try {
      const mappings = Object.entries(draftMaps).map(([k, v]) => {
        const i = k.indexOf(':')
        return { source_type: k.slice(0, i), source_key: k.slice(i + 1), account_code: v.account_code, omie_category_code: v.omie_category_code }
      })
      const accounts = draftAccounts.map((a) => ({ code: a.code, name: a.name, kind: a.kind, external_code: a.external_code, active: a.active }))
      const { data, error } = await supabase.rpc('accounting_chart_save', { p_property_id: propertyId, p_accounts: accounts, p_mappings: mappings })
      if (error || !data?.ok) {
        toast.error(data?.message ?? tt('accounting.saveError', 'Não foi possível salvar. Tente de novo em um momento.'))
        return
      }
      toast.success(tt('accounting.chartSaved', 'Plano de contas salvo.'))
      await load()
    } finally {
      setBusy(null)
    }
  }

  if (!canEdit) {
    return <EmptyState title={tt('accounting.restricted', 'Exportação contábil é restrita a proprietário e gerente.')} />
  }

  const accountOptions = draftAccounts.filter((a) => a.active !== false)

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={tt('accounting.sections', 'Contabilidade')}>
        {(
          [
            ['export', tt('accounting.tab.export', 'Exportar')],
            ['chart', tt('accounting.tab.chart', 'Plano de contas')],
            ['omie', 'Omie'],
          ] as const
        ).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={view === id} onClick={() => setView(id)}
            className={cn('rounded-full px-3 py-1.5 text-xs transition duration-domus-fast ease-domus', view === id ? 'mh-nav-pill text-ink-700' : 'text-ink-400 hover:text-ink-700')}>
            {label}
          </button>
        ))}
      </div>

      {view === 'export' ? (
        <>
          <div className="card-luxury space-y-4 p-5 md:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="kicker mb-1">{tt('accounting.kicker', 'Escritório contábil')}</p>
                <h2 className="font-display text-lg text-ink-700">
                  {tt('accounting.title', 'Lançamentos de')} <span className="capitalize">{monthLabel(month)}</span>
                </h2>
                <p className="mono-label mt-1">{tt('accounting.meta', 'partidas dobradas · receitas, recebimentos, taxas, despesas e city ledger')}</p>
              </div>
              <button type="button" className="cc-btn-primary" onClick={() => doDownload('zip')} disabled={busy !== null || loading}>
                {busy === 'zip' ? <Loader2 size={15} strokeWidth={1.5} className="animate-spin" /> : <FileArchive size={15} strokeWidth={1.5} />}
                {tt('accounting.zip', 'Baixar pacote com XML')}
              </button>
            </div>

            {loading && !journal ? (
              <div className="grid gap-3 sm:grid-cols-4">
                {Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-20 rounded-[16px] skeleton-shimmer" />)}
              </div>
            ) : journal ? (
              <>
                <div className="grid gap-3 sm:grid-cols-4">
                  <div className="glass-subtle rounded-[16px] p-4">
                    <p className="mono-label">{tt('accounting.entries', 'Lançamentos')}</p>
                    <p className="mt-2 font-display text-[22px] leading-none text-ink-700">{journal.totals.count}</p>
                  </div>
                  <div className="glass-subtle rounded-[16px] p-4">
                    <p className="mono-label">{tt('accounting.debitCredit', 'Débito = crédito')}</p>
                    <p className="mt-2 font-display text-[22px] leading-none text-ink-700">{brl(journal.totals.debit)}</p>
                  </div>
                  <div className="glass-subtle rounded-[16px] p-4">
                    <p className="mono-label">{tt('accounting.invoices', 'Notas no período')}</p>
                    <p className="mt-2 font-display text-[22px] leading-none text-ink-700">{facts?.invoices.length ?? 0}</p>
                  </div>
                  <div className={cn('glass-subtle rounded-[16px] p-4', journal.issues.length && 'ring-1 ring-status-attention-border')}>
                    <p className="mono-label">{tt('accounting.issues', 'A classificar')}</p>
                    <p className="mt-2 font-display text-[22px] leading-none text-ink-700">{journal.issues.length}</p>
                  </div>
                </div>

                {journal.issues.length ? (
                  <ul className="space-y-1 rounded-[14px] bg-status-attention-soft/40 p-3 text-xs text-ink-600">
                    {journal.issues.map((i) => (
                      <li key={i} className="flex gap-2">
                        <AlertTriangle size={13} strokeWidth={1.5} className="mt-0.5 shrink-0 text-clay-500" />
                        {i}
                      </li>
                    ))}
                  </ul>
                ) : null}

                <div className="flex flex-wrap items-center gap-2">
                  {FORMATS.map((f) => (
                    <button key={f.id} type="button" className="cc-btn-secondary !py-2 !text-xs" onClick={() => doDownload(f.id)} disabled={busy !== null || !journal.totals.count}>
                      {busy === f.id ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <Download size={13} strokeWidth={1.5} />}
                      {f.label} <span className="text-ink-400">· {f.meta}</span>
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-ink-400">
                  {tt('accounting.formatsNote', 'Alterdata segue o TXT personalizado documentado pela Alterdata. O leiaute Domínio (registros 6000/6100) deve ser conferido pelo escritório na primeira importação. IBS/CBS de 2026 aparece só no índice das notas, sem lançamento.')}
                </p>

                {journal.entries.length ? (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[720px] text-left text-xs">
                      <thead className="mono-label">
                        <tr>
                          <th className="py-2 pr-3">{tt('accounting.col.date', 'Data')}</th>
                          <th className="py-2 pr-3">{tt('accounting.col.debit', 'Débito')}</th>
                          <th className="py-2 pr-3">{tt('accounting.col.credit', 'Crédito')}</th>
                          <th className="py-2 pr-3 text-right">{tt('accounting.col.amount', 'Valor')}</th>
                          <th className="py-2">{tt('accounting.col.history', 'Histórico')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-cc-border/60">
                        {journal.entries.slice(0, 60).map((e, i) => (
                          <tr key={i} className="text-ink-600">
                            <td className="py-2 pr-3 font-mono">{brDate(e.date)}</td>
                            <td className="py-2 pr-3"><span className="font-mono text-ink-700">{e.debit.code}</span> {e.debit.name}</td>
                            <td className="py-2 pr-3"><span className="font-mono text-ink-700">{e.credit.code}</span> {e.credit.name}</td>
                            <td className="py-2 pr-3 text-right font-mono text-ink-700">{brl(e.amount)}</td>
                            <td className="py-2 text-ink-500">{e.history}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {journal.entries.length > 60 ? (
                      <p className="mt-2 text-[11px] text-ink-400">{tt('accounting.more', 'Mostrando 60 de')} {journal.entries.length}. {tt('accounting.moreHint', 'O arquivo traz todos.')}</p>
                    ) : null}
                  </div>
                ) : (
                  <EmptyState className="!py-8" title={tt('accounting.empty', 'Nenhum movimento nesta competência.')} meta={monthLabel(month)} />
                )}
              </>
            ) : null}
          </div>

          {journal && journal.entries.length ? (
            <div className="grid gap-5 lg:grid-cols-2">
              <div className="card-luxury p-5 md:p-6">
                <p className="kicker mb-1">{tt('accounting.bySource', 'Por origem')}</p>
                <ul className="mt-3 space-y-1.5 text-sm">
                  {Object.entries(journal.totals.bySource).map(([k, v]) => (
                    <li key={k} className="flex justify-between text-ink-600">
                      <span>{tt(`accounting.source.${k}`, SOURCE_LABEL[k] ?? k)}</span>
                      <span className="font-mono text-ink-700">{brl(v)}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="card-luxury p-5 md:p-6">
                <p className="kicker mb-1">{tt('accounting.balance', 'Saldos do período')}</p>
                <ul className="mt-3 max-h-64 space-y-1.5 overflow-y-auto text-sm">
                  {balance.map((b) => (
                    <li key={b.code} className="flex justify-between gap-3 text-ink-600">
                      <span className="truncate"><span className="font-mono text-ink-700">{b.code}</span> {b.name}</span>
                      <span className={cn('font-mono', b.balance < 0 ? 'text-ink-500' : 'text-ink-700')}>{brl(b.balance)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          ) : null}

          <div className="card-luxury p-5 md:p-6">
            <div className="flex items-center gap-2">
              <History size={16} strokeWidth={1.5} className="text-sage-500" />
              <p className="kicker">{tt('accounting.history', 'Exportações anteriores')}</p>
            </div>
            {history.length ? (
              <ul className="mt-3 divide-y divide-cc-border/60">
                {history.map((h) => (
                  <li key={h.id} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
                    <span className="font-mono text-xs uppercase text-ink-500">{h.format}</span>
                    <span className="capitalize text-ink-700">{monthLabel(`${h.competence}-01`)}</span>
                    <span className="text-xs text-ink-400">{h.entries_count} {tt('accounting.entriesShort', 'lançamentos')} · {brl(h.total_amount)}{h.issues_count ? ` · ${h.issues_count} ${tt('accounting.issuesShort', 'a classificar')}` : ''}</span>
                    <span className="ml-auto font-mono text-[11px] text-ink-400">{dateTime(h.created_at)}{h.created_by_name ? ` · ${h.created_by_name}` : ''}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-ink-400">{tt('accounting.noHistory', 'Nenhuma exportação ainda.')}</p>
            )}
          </div>
        </>
      ) : null}

      {view === 'chart' && chart ? (
        <div className="space-y-5">
          <div className="card-luxury space-y-3 p-5 md:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="kicker mb-1">{tt('accounting.chartKicker', 'Plano de contas')}</p>
                <h2 className="font-display text-lg text-ink-700">{tt('accounting.chartTitle', 'Contas usadas na exportação')}</h2>
                <p className="mono-label mt-1">{tt('accounting.chartMeta', 'use o código reduzido do sistema do escritório')}</p>
              </div>
              <button type="button" className="cc-btn-ghost !py-2 !text-xs"
                onClick={() => {
                  setDraftAccounts((a) => [...a, { id: `new-${a.length}`, code: '', name: '', kind: 'expense', external_code: '', active: true }])
                  setDirty(true)
                }}>
                <Plus size={13} strokeWidth={1.5} /> {tt('accounting.addAccount', 'Nova conta')}
              </button>
            </div>
            <div className="max-h-[420px] overflow-auto">
              <table className="w-full min-w-[640px] text-left text-xs">
                <thead className="mono-label">
                  <tr>
                    <th className="py-2 pr-2">{tt('accounting.col.code', 'Classificação')}</th>
                    <th className="py-2 pr-2">{tt('accounting.col.name', 'Nome')}</th>
                    <th className="py-2 pr-2">{tt('accounting.col.kind', 'Natureza')}</th>
                    <th className="py-2 pr-2">{tt('accounting.col.reduced', 'Reduzido')}</th>
                    <th className="py-2">{tt('accounting.col.active', 'Ativa')}</th>
                  </tr>
                </thead>
                <tbody>
                  {draftAccounts.map((a, idx) => (
                    <tr key={a.id}>
                      <td className="py-1 pr-2">
                        <input className="input !py-1.5 font-mono text-xs" aria-label={tt('accounting.col.code', 'Classificação')} value={a.code} disabled={!a.id.startsWith('new-')}
                          onChange={(e) => { const v = e.target.value; setDraftAccounts((l) => l.map((x, i) => (i === idx ? { ...x, code: v } : x))); setDirty(true) }} />
                      </td>
                      <td className="py-1 pr-2">
                        <input className="input !py-1.5 text-xs" aria-label={tt('accounting.col.name', 'Nome')} value={a.name}
                          onChange={(e) => { const v = e.target.value; setDraftAccounts((l) => l.map((x, i) => (i === idx ? { ...x, name: v } : x))); setDirty(true) }} />
                      </td>
                      <td className="py-1 pr-2">
                        <select className="input !py-1.5 text-xs" aria-label={tt('accounting.col.kind', 'Natureza')} value={a.kind}
                          onChange={(e) => { const v = e.target.value; setDraftAccounts((l) => l.map((x, i) => (i === idx ? { ...x, kind: v } : x))); setDirty(true) }}>
                          <option value="asset">{tt('accounting.kind.asset', 'Ativo')}</option>
                          <option value="liability">{tt('accounting.kind.liability', 'Passivo')}</option>
                          <option value="equity">{tt('accounting.kind.equity', 'Patrimônio')}</option>
                          <option value="revenue">{tt('accounting.kind.revenue', 'Receita')}</option>
                          <option value="deduction">{tt('accounting.kind.deduction', 'Dedução')}</option>
                          <option value="expense">{tt('accounting.kind.expense', 'Despesa')}</option>
                        </select>
                      </td>
                      <td className="py-1 pr-2">
                        <input className="input !w-24 !py-1.5 font-mono text-xs" aria-label={tt('accounting.col.reduced', 'Reduzido')} value={a.external_code ?? ''}
                          onChange={(e) => { const v = e.target.value; setDraftAccounts((l) => l.map((x, i) => (i === idx ? { ...x, external_code: v } : x))); setDirty(true) }} />
                      </td>
                      <td className="py-1">
                        <input type="checkbox" aria-label={tt('accounting.col.active', 'Ativa')} checked={a.active !== false}
                          onChange={(e) => { const v = e.target.checked; setDraftAccounts((l) => l.map((x, i) => (i === idx ? { ...x, active: v } : x))); setDirty(true) }} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card-luxury space-y-4 p-5 md:p-6">
            <div className="flex items-center gap-2">
              <BookOpen size={16} strokeWidth={1.5} className="text-sage-500" />
              <p className="kicker">{tt('accounting.mapKicker', 'De-para')}</p>
            </div>
            {Object.entries(chart.source_keys).map(([type, keys]) => (
              <div key={type}>
                <p className="mono-label mb-2">{tt(`accounting.type.${type}`, TYPE_LABEL[type] ?? type)}</p>
                <div className="grid gap-2 md:grid-cols-2">
                  {Array.from(new Set(keys)).map((key) => {
                    const k = `${type}:${key}`
                    const cur = draftMaps[k] ?? { account_code: '', omie_category_code: '' }
                    return (
                      <div key={k} className="flex items-center gap-2">
                        <span className="w-40 shrink-0 truncate text-xs text-ink-600" title={key}>{KEY_LABEL[key] ?? key}</span>
                        <select className="input !py-1.5 text-xs" aria-label={KEY_LABEL[key] ?? key} value={cur.account_code}
                          onChange={(e) => { const v = e.target.value; setDraftMaps((m) => ({ ...m, [k]: { ...cur, account_code: v } })); setDirty(true) }}>
                          <option value="">{tt('accounting.unmapped', '— sem conta —')}</option>
                          {accountOptions.map((a) => (
                            <option key={a.code} value={a.code}>{a.code} · {a.name}</option>
                          ))}
                        </select>
                        {type === 'revenue' || type === 'expense_category' ? (
                          <input className="input !w-24 !py-1.5 font-mono text-xs" placeholder="Omie" aria-label={tt('accounting.omieCategory', 'Categoria Omie')} value={cur.omie_category_code}
                            onChange={(e) => { const v = e.target.value; setDraftMaps((m) => ({ ...m, [k]: { ...cur, omie_category_code: v } })); setDirty(true) }} />
                        ) : null}
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}
            <div className="flex justify-end">
              <button type="button" className="cc-btn-secondary !py-2 !text-xs" onClick={saveChart} disabled={busy !== null || !dirty}>
                {busy === 'chart' ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <Save size={13} strokeWidth={1.5} />}
                {tt('accounting.saveChart', 'Salvar plano e de-para')}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {view === 'omie' ? <OmiePanel propertyId={propertyId} /> : null}
    </section>
  )
}
