'use client'

/**
 * /manager/documents · cofre de documentos do hotel.
 *
 * Refatorado em 2026-05-04: era 100% mock (state local + householdDocuments
 * mock). Agora real:
 *   - SELECT documents WHERE property_id = current
 *   - INSERT com upload real ao bucket platform-documents
 *     (<property_id>/<doc_id>/<arquivo>); abrir = URL assinada de 2 min
 *   - documents_expiring alimenta o aviso de vencimento (o cron
 *     /api/cron/night-audit dispara documents_expiry_sweep → notificações)
 *   - UPDATE pra star/unstar
 *   - DELETE com ConfirmDialog
 *
 * Acesso (owner_only / manager / all_staff / specific) é registrado
 * mas filtrar por role do user é responsabilidade da RLS no banco.
 *
 * Visual (Design System v3): KPIs com CountUp, busca + pílulas em vidro,
 * cards de vidro com chips de acesso/validade.
 */

import { useCallback, useMemo, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import {
  FileText, File, Image as ImageIcon, FileSpreadsheet, Search, Plus, Star,
  Eye, Trash2, FolderOpen, Lock, Users, Shield, AlertCircle, Tag, CalendarClock, Paperclip,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { Modal } from '@/components/shared/Modal'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import { EmptyState } from '@/components/shared/EmptyState'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { useFx } from '@/components/fx/FxProvider'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Document = {
  id: string
  title: string
  category: string
  description: string | null
  file_name: string
  file_type: string
  file_size: string | null
  uploaded_at: string
  uploaded_by: string
  expires_at: string | null
  access: 'owner_only' | 'manager' | 'all_staff' | 'specific'
  tags: string[] | null
  starred: boolean
  version: number
  storage_path: string | null
  mime_type: string | null
  size_bytes: number | null
  alert_days: number
}

type Expiring = { id: string; title: string; days_left: number; has_file: boolean }

const BUCKET = 'platform-documents'

function humanSize(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

function fileKind(file: File): string {
  const name = file.name.toLowerCase()
  if (file.type === 'application/pdf' || name.endsWith('.pdf')) return 'pdf'
  if (file.type.startsWith('image/')) return 'image'
  if (/\.(xlsx?|csv|ods)$/.test(name)) return 'spreadsheet'
  if (/\.(docx?|odt)$/.test(name)) return 'doc'
  return 'other'
}

function safeName(name: string): string {
  return name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(-120)
}

const CATEGORIES: Array<{ id: string; label: string }> = [
  { id: 'contracts', label: 'Contratos' },
  { id: 'insurance', label: 'Seguros' },
  { id: 'tax', label: 'Fiscal' },
  { id: 'property', label: 'Propriedade' },
  { id: 'staff_hr', label: 'RH / Equipe' },
  { id: 'warranties', label: 'Garantias' },
  { id: 'vehicles', label: 'Veículos' },
  { id: 'medical', label: 'Médico' },
  { id: 'nda', label: 'NDA / Confidencialidade' },
  { id: 'receipts', label: 'Recibos' },
  { id: 'license', label: 'Licenças e alvarás' },
  { id: 'contract', label: 'Contrato comercial' },
  { id: 'compliance', label: 'Conformidade' },
  { id: 'manual', label: 'Manuais' },
  { id: 'menu', label: 'Cardápios' },
  { id: 'other', label: 'Outros' },
]

const ACCESS_LABEL: Record<Document['access'], string> = {
  owner_only: 'Só dono', manager: 'Gerente+', all_staff: 'Toda equipe', specific: 'Específico',
}

const CHIP = 'inline-flex items-center gap-1 text-[10.5px] font-medium px-2 py-0.5 rounded-full border whitespace-nowrap'

const ACCESS_TONE: Record<Document['access'], string> = {
  owner_only: 'bg-clay-50 text-clay-600 border-clay-200',
  manager:    'bg-status-progress-soft text-status-progress-text border-status-progress-border',
  all_staff:  'bg-status-ready-soft text-status-ready-text border-status-ready-border',
  specific:   'bg-bone-100 text-ink-500 border-bone-200',
}

const ACCESS_ICON: Record<Document['access'], React.ReactNode> = {
  owner_only: <Lock size={11} strokeWidth={1.5} />,
  manager:    <Shield size={11} strokeWidth={1.5} />,
  all_staff:  <Users size={11} strokeWidth={1.5} />,
  specific:   <Lock size={11} strokeWidth={1.5} />,
}

function FileIcon({ type }: { type: string }) {
  const tile = 'flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-[12px] border'
  if (type === 'pdf') {
    return <span className={cn(tile, 'bg-clay-50 border-clay-200 text-clay-600')}><FileText size={18} strokeWidth={1.5} /></span>
  }
  if (type === 'image' || type === 'jpg' || type === 'png') {
    return <span className={cn(tile, 'bg-sage-50 border-sage-200 text-sage-600')}><ImageIcon size={18} strokeWidth={1.5} /></span>
  }
  if (type === 'spreadsheet' || type === 'xlsx') {
    return <span className={cn(tile, 'bg-sage-50 border-sage-200 text-sage-700')}><FileSpreadsheet size={18} strokeWidth={1.5} /></span>
  }
  return <span className={cn(tile, 'bg-bone-100 border-bone-200 text-ink-400')}><File size={18} strokeWidth={1.5} /></span>
}

export default function DocumentsPage() {
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser } = useAuth()
  const propertyId = currentProperty?.id
  const { confirm, ConfirmHost } = useConfirm()

  const [docs, setDocs] = useState<Document[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<string>('all')
  const [showAdd, setShowAdd] = useState(false)
  const [expiring, setExpiring] = useState<Expiring[]>([])

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const [{ data }, exp] = await Promise.all([
        supabase
          .from('documents')
          .select('*')
          .eq('property_id', propertyId)
          .order('starred', { ascending: false })
          .order('uploaded_at', { ascending: false }),
        supabase.rpc('documents_expiring', { p_property_id: propertyId, p_days: 30 }),
      ])
      setDocs((data ?? []) as Document[])
      setExpiring(((exp.data as { documents?: Expiring[] } | null)?.documents) ?? [])
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  async function toggleStar(d: Document) {
    setBusyId(d.id)
    const { error } = await supabase
      .from('documents')
      .update({ starred: !d.starred })
      .eq('id', d.id)
    setBusyId(null)
    if (error) { toast.error(error.message); return }
    await load()
  }

  async function openDoc(d: Document) {
    if (!d.storage_path) {
      toast(tt('docs.noFile', 'Documento sem arquivo. Use “Anexar” para enviar.'))
      return
    }
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(d.storage_path, 120)
    if (error || !data?.signedUrl) { toast.error(tt('docs.openError', 'Não foi possível abrir. Tente de novo em um momento.')); return }
    window.open(data.signedUrl, '_blank', 'noopener')
  }

  async function attachFile(d: Document, file: File) {
    if (!propertyId) return
    if (file.size > 25 * 1024 * 1024) { toast.error(tt('docs.tooBig', 'Arquivo acima de 25 MB.')); return }
    setBusyId(d.id)
    try {
      const path = `${propertyId}/${d.id}/${Date.now()}-${safeName(file.name)}`
      const { error: upErr } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type || 'application/octet-stream' })
      if (upErr) { toast.error(tt('docs.uploadError', 'Não foi possível enviar o arquivo. Tente de novo em um momento.')); return }
      const { error } = await supabase.from('documents').update({
        storage_path: path, file_name: file.name, file_type: fileKind(file), mime_type: file.type || null,
        size_bytes: file.size, file_size: humanSize(file.size), version: d.storage_path ? d.version + 1 : d.version,
      }).eq('id', d.id)
      if (error) { await supabase.storage.from(BUCKET).remove([path]); toast.error(error.message); return }
      if (d.storage_path) await supabase.storage.from(BUCKET).remove([d.storage_path])
      toast.success(tt('docs.attached', 'Arquivo anexado'))
      await load()
    } finally {
      setBusyId(null)
    }
  }

  async function deleteDoc(d: Document) {
    const ok = await confirm({
      title: tt('docs.deleteTitle', `Excluir "${d.title}"?`),
      description: tt('docs.deleteDesc', 'O documento é removido do cofre. Não pode ser desfeito.'),
      confirmLabel: tt('docs.deleteAction', 'Excluir'),
      variant: 'danger',
    })
    if (!ok) return
    setBusyId(d.id)
    const { error } = await supabase.from('documents').delete().eq('id', d.id)
    if (!error && d.storage_path) await supabase.storage.from(BUCKET).remove([d.storage_path])
    setBusyId(null)
    if (error) { toast.error(error.message); return }
    toast.success(tt('docs.deleted', 'Documento excluído'))
    await load()
  }

  const filtered = useMemo(() => {
    return docs.filter(d => {
      if (filter === 'starred' && !d.starred) return false
      if (filter === 'expiring') {
        if (!d.expires_at) return false
        const days = Math.floor((new Date(d.expires_at).getTime() - Date.now()) / 86400000)
        if (days < 0 || days > 30) return false
      }
      if (filter !== 'all' && filter !== 'starred' && filter !== 'expiring' && d.category !== filter) return false
      if (search) {
        const q = search.toLowerCase()
        return d.title.toLowerCase().includes(q) ||
               (d.description ?? '').toLowerCase().includes(q) ||
               (d.tags ?? []).some(t => t.toLowerCase().includes(q))
      }
      return true
    })
  }, [docs, filter, search])

  const counts = useMemo(() => {
    const today = Date.now()
    return {
      total: docs.length,
      starred: docs.filter(d => d.starred).length,
      expiring: docs.filter(d => {
        if (!d.expires_at) return false
        const days = Math.floor((new Date(d.expires_at).getTime() - today) / 86400000)
        return days >= 0 && days <= 30
      }).length,
    }
  }, [docs])


  const { mode: fxMode } = useFx()
  const reducedMotion = useReducedMotion()
  const lite = fxMode === 'lite' || !!reducedMotion
  const isCategoryFilter = filter !== 'all' && filter !== 'starred' && filter !== 'expiring'
  const quickFilters = [
    { id: 'all',      label: 'Todos',      count: counts.total },
    { id: 'starred',  label: 'Favoritos',  count: counts.starred },
    { id: 'expiring', label: 'Vencendo',   count: counts.expiring, alert: true },
  ]

  return (
    <div className="page-enter min-h-screen">
      <Header title={tt('docs.title', 'Documentos')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <Reveal className="flex items-end justify-between flex-wrap gap-4">
          <div className="min-w-0">
            <p className="kicker mb-2">Administração · Cofre</p>
            <h1 className="font-display text-ink-700 text-[30px] md:text-[40px] leading-[1.02] tracking-[-0.025em]">
              {tt('docs.title', 'Documentos')}
            </h1>
            <p className="mono-label mt-2.5 tabular-nums">
              {counts.total} no cofre · {counts.starred} favoritos
              {counts.expiring > 0 && <span className="text-clay-600"> · {counts.expiring} vencendo em 30d</span>}
            </p>
          </div>
          <button onClick={() => setShowAdd(true)} className="cc-btn-primary">
            <Plus size={15} strokeWidth={1.5} />
            {tt('docs.add', 'Adicionar documento')}
          </button>
        </Reveal>

        {expiring.length > 0 && (
          <div role="alert" className="rounded-[14px] border border-status-attention-border bg-status-attention-soft px-4 py-3 flex items-start gap-3">
            <CalendarClock size={16} strokeWidth={1.5} className="text-status-attention-text mt-0.5 shrink-0" />
            <div className="min-w-0 text-[13px] text-status-attention-text">
              <p className="font-medium">{tt('docs.expiringTitle', 'Vencimentos')}</p>
              <p className="mt-0.5">
                {expiring.slice(0, 4).map(e => `${e.title} · ${e.days_left < 0 ? tt('docs.expired', 'vencido') : e.days_left === 0 ? tt('docs.today', 'hoje') : `${e.days_left}d`}`).join('  ·  ')}
              </p>
            </div>
          </div>
        )}

        {/* KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="card-luxury p-4">
            <div className="flex items-center justify-between"><span className="kicker">No cofre</span><FolderOpen size={14} strokeWidth={1.5} className="text-ink-400" /></div>
            <CountUp value={counts.total} className="block mt-3 font-display text-[32px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums" />
          </div>
          <div className="card-luxury p-4">
            <div className="flex items-center justify-between"><span className="kicker">Favoritos</span><Star size={14} strokeWidth={1.5} className="text-clay-400" /></div>
            <CountUp value={counts.starred} className="block mt-3 font-display text-[32px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums" />
          </div>
          <div className="card-luxury p-4">
            <div className="flex items-center justify-between"><span className="kicker">Vencendo · 30d</span><CalendarClock size={14} strokeWidth={1.5} className="text-clay-600" /></div>
            <CountUp value={counts.expiring} className="block mt-3 font-display text-[32px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums" />
          </div>
        </div>

        {/* Toolbar */}
        <div className="glass-subtle rounded-[20px] lg:rounded-full p-1.5 flex items-center gap-2 flex-wrap">
          <label className="relative flex-1 min-w-[220px]">
            <span className="sr-only">Buscar</span>
            <Search size={14} strokeWidth={1.5} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-300 pointer-events-none z-10" />
            <input
              type="search"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder={tt('docs.searchPlaceholder', 'Buscar por título, descrição, tag…')}
              className="input !rounded-full !py-2 !pl-10 !text-[13px]"
            />
          </label>
          <div role="tablist" aria-label="Filtro rápido" className="flex gap-0.5 overflow-x-auto">
            {quickFilters.map(f => {
              const active = filter === f.id
              return (
                <button
                  key={f.id}
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilter(f.id)}
                  className={cn(
                    'relative inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs rounded-full whitespace-nowrap',
                    'transition-colors duration-mh-fast ease-mh tap-press',
                    active ? 'text-ink-700 font-medium' : 'text-ink-400 hover:text-mh-ink-primary',
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="documents-filter-pill"
                      aria-hidden
                      className="absolute inset-0 rounded-full mh-nav-pill"
                      transition={lite ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 34, mass: 0.7 }}
                    />
                  )}
                  <span className="relative">{f.label}</span>
                  <span className={cn(
                    'relative font-mono text-[10px] tabular-nums px-1.5 py-px rounded-full',
                    f.alert && f.count > 0 ? 'bg-clay-50 text-clay-600' :
                    active ? 'bg-sage-100 text-sage-700' : 'text-ink-300',
                  )}>{f.count}</span>
                </button>
              )
            })}
          </div>
          <select
            value={isCategoryFilter ? filter : ''}
            onChange={e => setFilter(e.target.value || 'all')}
            className={cn('input !w-auto !rounded-full !py-2 !text-xs', isCategoryFilter && '!border-sage-300')}
            aria-label="Categoria"
          >
            <option value="">Todas as categorias</option>
            {CATEGORIES.map(c => (
              <option key={c.id} value={c.id}>{c.label}</option>
            ))}
          </select>
        </div>

        {loading && docs.length === 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3" aria-busy="true">
            {[0, 1, 2, 3, 4, 5].map(i => <div key={i} className="h-[176px] rounded-[20px] bg-bone-100 skeleton-shimmer" />)}
          </div>
        ) : filtered.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<FolderOpen size={28} strokeWidth={1.5} />}
              title={docs.length === 0 ? 'O cofre está vazio.' : 'Nada com esse filtro.'}
              description={docs.length === 0 ? 'Contratos, seguros e licenças em um só lugar, com aviso de vencimento.' : undefined}
              meta={`${counts.total} documentos`}
              action={docs.length === 0 ? (
                <button onClick={() => setShowAdd(true)} className="cc-btn-secondary">
                  <Plus size={14} strokeWidth={1.5} />
                  Adicionar o primeiro
                </button>
              ) : undefined}
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {filtered.map(d => (
              <DocCard
                key={d.id}
                doc={d}
                busy={busyId === d.id}
                onToggleStar={() => toggleStar(d)}
                onDelete={() => deleteDoc(d)}
                onOpen={() => openDoc(d)}
                onAttach={(f) => attachFile(d, f)}
              />
            ))}
          </div>
        )}

        <NewDocModal
          open={showAdd}
          onClose={() => setShowAdd(false)}
          onAdded={async () => { setShowAdd(false); await load() }}
          propertyId={propertyId}
          uploadedBy={currentUser?.id ?? ''}
        />

        <ConfirmHost />
      </div>
    </div>
  )
}

function DocCard({
  doc, busy, onToggleStar, onDelete, onOpen, onAttach,
}: {
  doc: Document
  busy: boolean
  onToggleStar: () => void
  onDelete: () => void
  onOpen: () => void
  onAttach: (file: File) => void
}) {
  const { tt } = useTheme()
  const expires = doc.expires_at ? new Date(doc.expires_at) : null
  const expiresIn = expires ? Math.floor((expires.getTime() - Date.now()) / 86400000) : null
  const isExpiring = expiresIn !== null && expiresIn >= 0 && expiresIn <= 30
  const isExpired = expiresIn !== null && expiresIn < 0
  const category = CATEGORIES.find(c => c.id === doc.category)?.label ?? doc.category

  return (
    <div className={cn('card-luxury hover-lift p-5 flex flex-col transition-opacity duration-mh-base ease-mh', busy && 'opacity-50')}>
      <div className="flex items-start gap-3">
        <FileIcon type={doc.file_type} />
        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <p className="text-sm text-ink-700 font-medium leading-snug line-clamp-2">{doc.title}</p>
            <button
              onClick={onToggleStar}
              disabled={busy}
              className="p-1 -m-1 rounded-full text-ink-300 hover:text-mh-accent disabled:opacity-50 transition-[color,transform] duration-mh-fast ease-mh-spring active:scale-90 flex-shrink-0"
              title={doc.starred ? 'Desfavoritar' : 'Favoritar'}
              aria-label={doc.starred ? 'Desfavoritar' : 'Favoritar'}
              aria-pressed={doc.starred}
            >
              <Star
                size={15}
                strokeWidth={1.5}
                className={cn(doc.starred && 'text-clay-400')}
                fill={doc.starred ? 'currentColor' : 'none'}
              />
            </button>
          </div>
          <p className="mono-label !text-[10px] mt-1">{category}</p>
        </div>
      </div>

      {doc.description && (
        <p className="text-[12.5px] text-ink-400 mt-3 line-clamp-2 leading-relaxed">{doc.description}</p>
      )}

      <div className="flex items-center gap-1.5 mt-3 flex-wrap">
        <span className={cn(CHIP, ACCESS_TONE[doc.access])}>
          {ACCESS_ICON[doc.access]}
          {ACCESS_LABEL[doc.access]}
        </span>
        {isExpired && (
          <span className={cn(CHIP, 'bg-status-alert-soft text-status-alert-text border-status-alert-border')}>
            <AlertCircle size={10} strokeWidth={1.5} />
            Vencido
          </span>
        )}
        {isExpiring && !isExpired && (
          <span className={cn(CHIP, 'bg-status-attention-soft text-status-attention-text border-status-attention-border')}>
            <CalendarClock size={10} strokeWidth={1.5} />
            Vence em {expiresIn}d
          </span>
        )}
        {(doc.tags ?? []).slice(0, 2).map(t => (
          <span key={t} className={cn(CHIP, 'bg-bone-100 text-ink-500 border-bone-200 font-normal')}>
            <Tag size={9} strokeWidth={1.5} />{t}
          </span>
        ))}
      </div>

      <div className="flex items-center justify-between mt-auto pt-4">
        <div className="w-full flex items-center justify-between pt-3 border-t border-bone-200">
          <span className="mono-label !text-[10px] tabular-nums">
            v{doc.version} · {new Date(doc.uploaded_at).toLocaleDateString(getBcpLocaleNow())}{doc.file_size ? ` · ${doc.file_size}` : doc.storage_path ? '' : ` · ${tt('docs.noFileShort', 'sem arquivo')}`}
          </span>
          <div className="flex items-center gap-0.5">
            <label
              className="p-1.5 rounded-full text-ink-400 tap-press cursor-pointer transition-colors duration-mh-fast ease-mh hover:text-mh-ink-primary hover:bg-sage-500/[0.08]"
              title={doc.storage_path ? tt('docs.replace', 'Substituir arquivo') : tt('docs.attach', 'Anexar arquivo')}
            >
              <Paperclip size={14} strokeWidth={1.5} />
              <span className="sr-only">{doc.storage_path ? tt('docs.replace', 'Substituir arquivo') : tt('docs.attach', 'Anexar arquivo')}</span>
              <input type="file" className="sr-only" disabled={busy}
                onChange={e => { const f = e.target.files?.[0]; if (f) onAttach(f); e.target.value = '' }} />
            </label>
            <button
              onClick={onOpen}
              disabled={busy}
              className={cn('p-1.5 rounded-full tap-press transition-colors duration-mh-fast ease-mh hover:text-mh-ink-primary hover:bg-sage-500/[0.08]',
                doc.storage_path ? 'text-ink-500' : 'text-ink-300')}
              title={tt('docs.open', 'Abrir')}
              aria-label={tt('docs.open', 'Abrir documento')}
            >
              <Eye size={14} strokeWidth={1.5} />
            </button>
            <button
              onClick={onDelete}
              disabled={busy}
              className="p-1.5 rounded-full text-ink-400 tap-press disabled:opacity-50 transition-colors duration-mh-fast ease-mh hover:text-mh-alert-critical hover:bg-alert-soft/10"
              title="Excluir"
              aria-label="Excluir documento"
            >
              <Trash2 size={14} strokeWidth={1.5} />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function NewDocModal({
  open, onClose, onAdded, propertyId, uploadedBy,
}: {
  open: boolean
  onClose: () => void
  onAdded: () => void
  propertyId: string | undefined
  uploadedBy: string
}) {
  const { tt } = useTheme()
  const [title, setTitle] = useState('')
  const [category, setCategory] = useState('contracts')
  const [description, setDescription] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [alertDays, setAlertDays] = useState('30')
  const [access, setAccess] = useState<Document['access']>('manager')
  const [expiresAt, setExpiresAt] = useState('')
  const [tags, setTags] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit() {
    if (!title.trim() || !file) {
      toast.error(tt('docs.fillRequired', 'Preencha o título e escolha o arquivo'))
      return
    }
    if (!propertyId) return
    if (file.size > 25 * 1024 * 1024) { toast.error(tt('docs.tooBig', 'Arquivo acima de 25 MB.')); return }
    setBusy(true)
    try {
      const id = `doc-${crypto.randomUUID().slice(0, 12)}`
      const path = `${propertyId}/${id}/${safeName(file.name)}`
      const { error: upErr } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type || 'application/octet-stream' })
      if (upErr) { toast.error(tt('docs.uploadError', 'Não foi possível enviar o arquivo. Tente de novo em um momento.')); return }
      const { error } = await supabase.from('documents').insert({
        id,
        property_id: propertyId,
        title: title.trim(),
        category,
        description: description.trim() || null,
        file_name: file.name,
        file_type: fileKind(file),
        file_size: humanSize(file.size),
        size_bytes: file.size,
        mime_type: file.type || null,
        storage_path: path,
        access,
        expires_at: expiresAt ? `${expiresAt}T23:59:59` : null,
        alert_days: parseInt(alertDays) || 30,
        tags: tags.split(',').map(t => t.trim()).filter(Boolean),
        uploaded_by: uploadedBy || 'system',
        starred: false,
        version: 1,
      })
      if (error) { await supabase.storage.from(BUCKET).remove([path]); toast.error(error.message); return }
      toast.success(tt('docs.added', 'Documento adicionado'))
      setTitle(''); setDescription(''); setFile(null); setExpiresAt(''); setTags('')
      onAdded()
    } finally {
      setBusy(false)
    }
  }


  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      title={tt('docs.newTitle', 'Adicionar documento')}
      size="md"
      footer={
        <div className="flex justify-end gap-2">
          <button onClick={onClose} disabled={busy} className="cc-btn-ghost">
            {tt('common.cancel', 'Cancelar')}
          </button>
          <button
            onClick={submit}
            disabled={busy || !title.trim() || !file}
            className="cc-btn-primary"
          >
            {busy ? tt('common.saving', 'Salvando…') : tt('common.add', 'Adicionar')}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <Field label="Título">
          <input type="text" value={title} onChange={e => setTitle(e.target.value)}
            placeholder="Contrato de locação do imóvel"
            autoFocus className="input" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Categoria">
            <select value={category} onChange={e => setCategory(e.target.value)} className="input">
              {CATEGORIES.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </Field>
          <Field label="Acesso">
            <select value={access} onChange={e => setAccess(e.target.value as Document['access'])} className="input">
              <option value="owner_only">Só dono</option>
              <option value="manager">Gerente+</option>
              <option value="all_staff">Toda equipe</option>
              <option value="specific">Específico</option>
            </select>
          </Field>
        </div>
        <Field label="Descrição (opcional)">
          <textarea value={description} onChange={e => setDescription(e.target.value)} rows={2}
            placeholder="Conteúdo, partes envolvidas, contexto"
            className="input resize-none" />
        </Field>
        <Field label={tt('docs.file', 'Arquivo')}>
          <input type="file" onChange={e => setFile(e.target.files?.[0] ?? null)}
            className="input !py-2 !text-[12px]" />
          {file && <span className="mono-label mt-1 block">{file.name} · {humanSize(file.size)}</span>}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Vencimento (opcional)">
            <input type="date" value={expiresAt} onChange={e => setExpiresAt(e.target.value)}
              className="input font-mono" />
          </Field>
          <Field label={tt('docs.alertDays', 'Avisar antes (dias)')}>
            <select value={alertDays} onChange={e => setAlertDays(e.target.value)} className="input">
              {['7', '15', '30', '60', '90'].map(d => <option key={d} value={d}>{d}</option>)}
            </select>
          </Field>
          <Field label="Tags (vírgula)">
            <input type="text" value={tags} onChange={e => setTags(e.target.value)}
              placeholder="anual, 2026"
              className="input" />
          </Field>
        </div>
        <p className="mono-label !normal-case !tracking-normal pt-1">
          {tt('docs.uploadHintReal', 'Arquivo privado do hotel. Abertura por link temporário; aviso automático antes do vencimento.')}
        </p>
      </div>
    </Modal>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="cc-label">{label}</span>
      {children}
    </label>
  )
}
