'use client'

/**
 * Emissão de NFS-e (folio fechado) ou NFC-e (comanda fechada).
 * Envia para /api/billing/nfse/issue ou /api/fiscal/nfce/issue — o servidor
 * prepara a nota via RPC (checando papel) e chama o emissor do hotel.
 */
import { useEffect, useMemo, useState } from 'react'
import { Building2, Globe2, Loader2, MapPin, Receipt, User } from 'lucide-react'
import toast from 'react-hot-toast'
import { Modal } from '@/components/shared/Modal'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import { isValidCnpj, isValidCpf, onlyDigits, BR_STATES } from '@/lib/integrations/fiscal/fnrh-domains'
import type { PendingFbOrder, PendingFolio } from '@/lib/integrations/fiscal/types'
import { DemoModeNotice } from './DemoModeNotice'
import { brl, shortDate } from './format'
import { lookupCep } from './cep'

export type IssueTarget = { kind: 'nfse'; folio: PendingFolio } | { kind: 'nfce'; order: PendingFbOrder }

type TomadorKind = 'guest' | 'company' | 'foreign'

type Form = {
  tomador: TomadorKind
  name: string
  docNumber: string
  email: string
  phone: string
  issRetained: boolean
  notes: string
  showAddress: boolean
  cep: string
  logradouro: string
  numero: string
  complemento: string
  bairro: string
  cidade: string
  uf: string
  ibge: string
}

function initialForm(target: IssueTarget | null): Form {
  const base: Form = {
    tomador: 'guest',
    name: '',
    docNumber: '',
    email: '',
    phone: '',
    issRetained: false,
    notes: '',
    showAddress: false,
    cep: '',
    logradouro: '',
    numero: '',
    complemento: '',
    bairro: '',
    cidade: '',
    uf: '',
    ibge: '',
  }
  if (!target) return base
  if (target.kind === 'nfse') {
    const f = target.folio
    const foreign = f.guest_document_type === 'passport' || f.guest_document_type === 'foreign_id'
    return {
      ...base,
      tomador: foreign ? 'foreign' : 'guest',
      name: f.guest_name ?? '',
      docNumber: f.guest_document ?? '',
      email: f.guest_email ?? '',
    }
  }
  return { ...base, name: target.order.guest_name ?? '' }
}

export function IssueInvoiceModal({
  target,
  demo,
  onClose,
  onIssued,
}: {
  target: IssueTarget | null
  demo: boolean
  onClose: () => void
  onIssued: (invoiceId: string) => void
}) {
  const { tt } = useTheme()
  const [form, setForm] = useState<Form>(() => initialForm(target))
  const [saving, setSaving] = useState(false)
  const [cepBusy, setCepBusy] = useState(false)

  useEffect(() => {
    setForm(initialForm(target))
  }, [target])

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((p) => ({ ...p, [k]: v }))

  const docKind: 'cpf' | 'cnpj' | 'foreign' | null = useMemo(() => {
    if (!target) return null
    if (form.tomador === 'foreign') return 'foreign'
    const d = onlyDigits(form.docNumber)
    if (form.tomador === 'company') return 'cnpj'
    if (target.kind === 'nfce') return d.length === 14 ? 'cnpj' : d.length ? 'cpf' : null
    return d.length ? 'cpf' : null
  }, [form.tomador, form.docNumber, target])

  const fillCep = async () => {
    setCepBusy(true)
    const r = await lookupCep(form.cep)
    setCepBusy(false)
    if (!r) {
      toast.error(tt('fiscal.issue.cepNotFound', 'CEP não encontrado.'))
      return
    }
    setForm((p) => ({ ...p, logradouro: r.logradouro, bairro: r.bairro, cidade: r.cidade, uf: r.uf, ibge: r.ibge }))
  }

  const submit = async () => {
    if (!target) return
    const digits = onlyDigits(form.docNumber)
    if (target.kind === 'nfse' && !form.name.trim()) {
      toast.error(tt('fiscal.issue.nameRequired', 'Informe o tomador.'))
      return
    }
    if (docKind === 'cpf' && digits && !isValidCpf(digits)) {
      toast.error(tt('fiscal.issue.invalidCpf', 'CPF inválido.'))
      return
    }
    if (docKind === 'cnpj' && !isValidCnpj(digits)) {
      toast.error(tt('fiscal.issue.invalidCnpj', 'CNPJ inválido.'))
      return
    }

    const customer: Record<string, unknown> = {
      name: form.name.trim() || undefined,
      doc_type: docKind ?? undefined,
      doc_number: docKind === 'foreign' ? form.docNumber.trim() || undefined : digits || undefined,
      email: form.email.trim() || undefined,
      phone: form.phone.trim() || undefined,
      notes: form.notes.trim() || undefined,
    }
    if (target.kind === 'nfse') {
      customer.iss_retained = docKind === 'cnpj' ? form.issRetained : false
      if (form.showAddress && form.logradouro.trim()) {
        customer.address = {
          logradouro: form.logradouro.trim(),
          numero: form.numero.trim() || 'S/N',
          complemento: form.complemento.trim() || undefined,
          bairro: form.bairro.trim(),
          cidade: form.cidade.trim(),
          uf: form.uf,
          codigo_municipio: form.ibge || undefined,
          cep: onlyDigits(form.cep),
        }
      }
    }

    setSaving(true)
    try {
      const url = target.kind === 'nfse' ? '/api/billing/nfse/issue' : '/api/fiscal/nfce/issue'
      const body = target.kind === 'nfse' ? { folio_id: target.folio.folio_id, customer } : { order_id: target.order.order_id, customer }
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const json = await res.json().catch(() => ({}))
      const label = target.kind === 'nfse' ? 'NFS-e' : 'NFC-e'
      if (json.invoice_id) onIssued(json.invoice_id)
      if (json.status === 'issued') {
        toast.success(`${label} ${json.nf_number ?? ''} ${tt('fiscal.issue.issued', 'emitida.')}`.replace(/\s+/g, ' '))
        onClose()
      } else if (json.provider_status === 'processing') {
        toast(`${label} ${tt('fiscal.issue.processing', 'enviada. Aguardando autorização.')}`)
        onClose()
      } else if (json.invoice_id) {
        toast.error(json.message ?? tt('fiscal.issue.rejected', 'Nota rejeitada. Veja o detalhe.'))
        onClose()
      } else {
        toast.error(json.message ?? tt('fiscal.error.generic', 'Não foi possível concluir. Tente de novo em um momento.'))
      }
    } catch {
      toast.error(tt('fiscal.error.generic', 'Não foi possível concluir. Tente de novo em um momento.'))
    } finally {
      setSaving(false)
    }
  }

  const isNfse = target?.kind === 'nfse'
  const title = isNfse ? tt('fiscal.issue.titleNfse', 'Emitir NFS-e') : tt('fiscal.issue.titleNfce', 'Emitir NFC-e')

  return (
    <Modal
      open={!!target}
      onClose={onClose}
      title={title}
      size="lg"
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="cc-btn-ghost">
            {tt('common.cancel', 'Cancelar')}
          </button>
          <button type="button" onClick={submit} disabled={saving} className="cc-btn-primary">
            {saving ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Receipt size={14} strokeWidth={1.5} />}
            {isNfse ? tt('fiscal.issue.submitNfse', 'Emitir NFS-e') : tt('fiscal.issue.submitNfce', 'Emitir NFC-e')}
          </button>
        </div>
      }
    >
      {target ? (
        <div className="space-y-5">
          {demo ? <DemoModeNotice compact /> : null}

          <div className="glass-subtle flex flex-wrap items-center gap-x-6 gap-y-2 rounded-[14px] px-4 py-3">
            {target.kind === 'nfse' ? (
              <>
                <div>
                  <p className="mono-label">{tt('fiscal.issue.reservation', 'Reserva')}</p>
                  <p className="text-sm text-ink-700">{target.folio.confirmation_code}</p>
                </div>
                <div>
                  <p className="mono-label">{tt('fiscal.issue.stay', 'Estadia')}</p>
                  <p className="text-sm text-ink-700">
                    {shortDate(target.folio.check_in_date)} → {shortDate(target.folio.check_out_date)}
                  </p>
                </div>
                <div className="ml-auto text-right">
                  <p className="mono-label">{tt('fiscal.issue.folioTotal', 'Total do folio')}</p>
                  <p className="font-display text-xl text-ink-700">{brl(target.folio.total_charges)}</p>
                </div>
              </>
            ) : (
              <>
                <div>
                  <p className="mono-label">{tt('fiscal.issue.order', 'Comanda')}</p>
                  <p className="text-sm text-ink-700">
                    {target.order.number} · {target.order.outlet ?? 'A&B'}
                  </p>
                </div>
                <div>
                  <p className="mono-label">{tt('fiscal.issue.items', 'Itens')}</p>
                  <p className="text-sm text-ink-700">{target.order.items_count}</p>
                </div>
                <div className="ml-auto text-right">
                  <p className="mono-label">{tt('fiscal.issue.nfceTotal', 'Valor da NFC-e')}</p>
                  <p className="font-display text-xl text-ink-700">{brl(target.order.items_total - (target.order.discount || 0))}</p>
                </div>
              </>
            )}
          </div>
          {isNfse ? (
            <p className="text-[11px] leading-relaxed text-ink-400">
              {tt(
                'fiscal.issue.baseHint',
                'Base da NFS-e: diárias, serviços, lavanderia e extras. Taxa de serviço e taxa de turismo ficam fora; consumo de A&B vai em NFC-e quando configurado.',
              )}
            </p>
          ) : (
            <p className="text-[11px] leading-relaxed text-ink-400">
              {tt('fiscal.issue.nfceHint', 'A taxa de serviço (gorjeta) não entra na NFC-e, salvo se configurado.')}
            </p>
          )}

          {isNfse ? (
            <div className="flex gap-2" role="radiogroup" aria-label={tt('fiscal.issue.tomador', 'Tomador')}>
              {(
                [
                  { id: 'guest', label: tt('fiscal.issue.tomadorGuest', 'Pessoa física'), icon: User },
                  { id: 'company', label: tt('fiscal.issue.tomadorCompany', 'Empresa'), icon: Building2 },
                  { id: 'foreign', label: tt('fiscal.issue.tomadorForeign', 'Estrangeiro'), icon: Globe2 },
                ] as const
              ).map(({ id, label, icon: Ico }) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={form.tomador === id}
                  onClick={() =>
                    setForm((p) => {
                      if (id === 'company') return { ...p, tomador: id, name: '', docNumber: '', email: '', issRetained: false }
                      if (p.tomador === 'company') return { ...initialForm(target), tomador: id }
                      return { ...p, tomador: id }
                    })
                  }
                  className={cn(
                    'flex flex-1 items-center justify-center gap-1.5 rounded-full px-3 py-2 text-sm transition duration-domus-fast ease-domus',
                    form.tomador === id ? 'mh-nav-pill text-ink-700' : 'text-ink-400 hover:text-ink-700',
                  )}
                >
                  <Ico size={14} strokeWidth={1.5} />
                  {label}
                </button>
              ))}
            </div>
          ) : null}

          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-1.5 md:col-span-2">
              <label className="cc-label" htmlFor="inv-name">
                {form.tomador === 'company' ? tt('fiscal.issue.legalName', 'Razão social') : tt('fiscal.issue.name', 'Nome')}
                {isNfse ? ' *' : ''}
              </label>
              <input id="inv-name" className="input" value={form.name} onChange={(e) => set('name', e.target.value)}
                placeholder={isNfse ? '' : tt('fiscal.issue.finalConsumer', 'Consumidor final')} />
            </div>
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="inv-doc">
                {form.tomador === 'company'
                  ? 'CNPJ *'
                  : form.tomador === 'foreign'
                    ? tt('fiscal.issue.passport', 'Passaporte')
                    : isNfse
                      ? 'CPF'
                      : tt('fiscal.issue.cpfOnNote', 'CPF/CNPJ na nota')}
              </label>
              <input id="inv-doc" className="input font-mono" inputMode={form.tomador === 'foreign' ? 'text' : 'numeric'}
                value={form.docNumber} onChange={(e) => set('docNumber', e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="inv-email">{tt('fiscal.issue.email', 'E-mail para envio')}</label>
              <input id="inv-email" type="email" className="input" value={form.email} onChange={(e) => set('email', e.target.value)} />
            </div>
          </div>

          {isNfse && form.tomador === 'company' ? (
            <label className="flex items-center gap-2 text-sm text-ink-600">
              <input type="checkbox" checked={form.issRetained} onChange={(e) => set('issRetained', e.target.checked)} />
              {tt('fiscal.issue.issRetained', 'ISS retido pelo tomador')}
            </label>
          ) : null}

          {isNfse && form.tomador !== 'foreign' ? (
            <div className="space-y-3">
              <button type="button" onClick={() => set('showAddress', !form.showAddress)} className="cc-btn-ghost !px-0 !py-1 !text-xs">
                <MapPin size={13} strokeWidth={1.5} />
                {form.showAddress
                  ? tt('fiscal.issue.hideAddress', 'Ocultar endereço do tomador')
                  : tt('fiscal.issue.addAddress', 'Endereço do tomador (exigido por algumas prefeituras)')}
              </button>
              {form.showAddress ? (
                <div className="grid gap-3 md:grid-cols-6">
                  <div className="space-y-1.5 md:col-span-2">
                    <label className="cc-label" htmlFor="inv-cep">CEP</label>
                    <div className="flex gap-2">
                      <input id="inv-cep" className="input font-mono" value={form.cep} onChange={(e) => set('cep', e.target.value)}
                        onBlur={() => onlyDigits(form.cep).length === 8 && !form.logradouro && void fillCep()} />
                      <button type="button" className="cc-btn-secondary !px-3 !py-2 !text-xs" onClick={fillCep} disabled={cepBusy}>
                        {cepBusy ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : tt('fiscal.issue.findCep', 'Buscar')}
                      </button>
                    </div>
                  </div>
                  <div className="space-y-1.5 md:col-span-4">
                    <label className="cc-label" htmlFor="inv-street">{tt('fiscal.issue.street', 'Logradouro')}</label>
                    <input id="inv-street" className="input" value={form.logradouro} onChange={(e) => set('logradouro', e.target.value)} />
                  </div>
                  <div className="space-y-1.5 md:col-span-1">
                    <label className="cc-label" htmlFor="inv-num">{tt('fiscal.issue.number', 'Número')}</label>
                    <input id="inv-num" className="input" value={form.numero} onChange={(e) => set('numero', e.target.value)} />
                  </div>
                  <div className="space-y-1.5 md:col-span-2">
                    <label className="cc-label" htmlFor="inv-bairro">{tt('fiscal.issue.district', 'Bairro')}</label>
                    <input id="inv-bairro" className="input" value={form.bairro} onChange={(e) => set('bairro', e.target.value)} />
                  </div>
                  <div className="space-y-1.5 md:col-span-2">
                    <label className="cc-label" htmlFor="inv-city">{tt('fiscal.issue.city', 'Cidade')}</label>
                    <input id="inv-city" className="input" value={form.cidade} onChange={(e) => set('cidade', e.target.value)} />
                  </div>
                  <div className="space-y-1.5 md:col-span-1">
                    <label className="cc-label" htmlFor="inv-uf">UF</label>
                    <select id="inv-uf" className="input" value={form.uf} onChange={(e) => set('uf', e.target.value)}>
                      <option value="">—</option>
                      {BR_STATES.map((u) => (
                        <option key={u} value={u}>{u}</option>
                      ))}
                    </select>
                  </div>
                  {form.ibge ? <p className="mono-label md:col-span-6">IBGE {form.ibge}</p> : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {isNfse ? (
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="inv-notes">{tt('fiscal.issue.notes', 'Observação na discriminação')}</label>
              <input id="inv-notes" className="input" value={form.notes} onChange={(e) => set('notes', e.target.value)}
                placeholder={tt('fiscal.issue.notesPlaceholder', 'Ex.: pedido de compra 4500123')} />
            </div>
          ) : null}
        </div>
      ) : null}
    </Modal>
  )
}
