'use client'

/**
 * /manager/documents · cofre de documentos do hotel.
 *
 * Refatorado em 2026-05-04: era 100% mock (state local + householdDocuments
 * mock). Agora real:
 *   - SELECT documents WHERE property_id = current
 *   - INSERT pra adicionar (URL externa por enquanto, upload chega depois)
 *   - UPDATE pra star/unstar
 *   - DELETE com ConfirmDialog
 *
 * Acesso (owner_only / manager / all_staff / specific) é registrado
 * mas filtrar por role do user é responsabilidade da RLS no banco.
 */

import { useCallback, useMemo, useState } from 'react'
import {
  FileText, File, Image as ImageIcon, FileSpreadsheet, Search, Plus, Star,
  Download, Eye, Trash2, FolderOpen, Lock, Users, Shield, AlertCircle, Tag, Calendar,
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
  { id: 'other', label: 'Outros' },
]

const ACCESS_LABEL: Record<Document['access'], string> = {
  owner_only: 'Só dono', manager: 'Gerente+', all_staff: 'Toda equipe', specific: 'Específico',
}

const ACCESS_TONE: Record<Document['access'], string> = {
  owner_only: 'bg-clay-100 text-clay-800 border-clay-300',
  manager:    'bg-clay-50 text-clay-700 border-clay-200',
  all_staff:  'bg-sage-50 text-sage-700 border-sage-200',
  specific:   'bg-bone-100 text-ink-500 border-bone-200',
}

const ACCESS_ICON: Record<Document['access'], React.ReactNode> = {
  owner_only: <Lock size={11} strokeWidth={1.5} />,
  manager:    <Shield size={11} strokeWidth={1.5} />,
  all_staff:  <Users size={11} strokeWidth={1.5} />,
  specific:   <Lock size={11} strokeWidth={1.5} />,
}

function FileIcon({ type }: { type: string }) {
  const cls = 'flex-shrink-0'
  if (type === 'pdf') return <FileText size={20} strokeWidth={1.5} className={cn(cls, 'text-clay-600')} />
  if (type === 'image' || type === 'jpg' || type === 'png') return <ImageIcon size={20} strokeWidth={1.5} className={cn(cls, 'text-sage-600')} />
  if (type === 'spreadsheet' || type === 'xlsx') return <FileSpreadsheet size={20} strokeWidth={1.5} className={cn(cls, 'text-sage-700')} />
  return <File size={20} strokeWidth={1.5} className={cn(cls, 'text-ink-400')} />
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

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data } = await supabase
        .from('documents')
        .select('*')
        .eq('property_id', propertyId)
        .order('starred', { ascending: false })
        .order('uploaded_at', { ascending: false })
      setDocs((data ?? []) as Document[])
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

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('docs.title', 'Documentos')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-5 animate-fade-in">
        <div className="flex items-end justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[28px] md:text-[36px]">
              {tt('docs.title', 'Documentos')}
            </h1>
            <p className="text-sm text-ink-500 mt-1 tabular-nums">
              {counts.total} no cofre · {counts.starred} favoritos
              {counts.expiring > 0 && ` · ${counts.expiring} vencendo em 30d`}
            </p>
          </div>
          <button
            onClick={() => setShowAdd(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full tap-press"
          >
            <Plus size={14} strokeWidth={1.5} />
            {tt('docs.add', 'Adicionar documento')}
          </button>
        </div>

        {/* Toolbar */}
        <div className="flex items-center gap-3 flex-wrap">
          <div className="relative flex-1 min-w-[200px] max-w-md">
            <Search size={14} strokeWidth={1.5} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
            <input
              type="search"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder={tt('docs.searchPlaceholder', 'Buscar por título, descrição, tag…')}
              className="w-full pl-9 pr-3 py-2 text-sm rounded-full bg-bone-50 border border-bone-200 outline-none focus:border-sage-300 focus:bg-white"
            />
          </div>
          <select
            value={filter}
            onChange={e => setFilter(e.target.value)}
            className="text-xs bg-bone-50 border border-bone-200 rounded-full px-3 py-2 text-ink-600 hover:border-bone-300"
          >
            <option value="all">Todos ({counts.total})</option>
            <option value="starred">Favoritos ({counts.starred})</option>
            <option value="expiring">Vencendo 30d ({counts.expiring})</option>
            <optgroup label="Por categoria">
              {CATEGORIES.map(c => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
            </optgroup>
          </select>
        </div>

        {loading ? (
          <div className="card-luxury p-12 text-center text-sm text-ink-400">Carregando…</div>
        ) : filtered.length === 0 ? (
          <div className="card-luxury p-12 text-center">
            <FolderOpen size={28} strokeWidth={1.5} className="mx-auto text-ink-300 mb-3" />
            <p className="text-sm text-ink-700 font-medium">
              {docs.length === 0 ? 'Nenhum documento no cofre.' : 'Nenhum documento bate com o filtro.'}
            </p>
            {docs.length === 0 && (
              <button
                onClick={() => setShowAdd(true)}
                className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full"
              >
                <Plus size={14} strokeWidth={1.5} />
                Adicionar primeiro
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 stagger-in">
            {filtered.map(d => (
              <DocCard
                key={d.id}
                doc={d}
                busy={busyId === d.id}
                onToggleStar={() => toggleStar(d)}
                onDelete={() => deleteDoc(d)}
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
  doc, busy, onToggleStar, onDelete,
}: {
  doc: Document
  busy: boolean
  onToggleStar: () => void
  onDelete: () => void
}) {
  const { tt } = useTheme()
  const expires = doc.expires_at ? new Date(doc.expires_at) : null
  const expiresIn = expires ? Math.floor((expires.getTime() - Date.now()) / 86400000) : null
  const isExpiring = expiresIn !== null && expiresIn >= 0 && expiresIn <= 30
  const isExpired = expiresIn !== null && expiresIn < 0
  const category = CATEGORIES.find(c => c.id === doc.category)?.label ?? doc.category

  return (
    <div className={cn('card-luxury p-4 hover-lift', busy && 'opacity-50')}>
      <div className="flex items-start gap-3">
        <FileIcon type={doc.file_type} />
        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <p className="text-sm text-ink-700 font-medium truncate">{doc.title}</p>
            <button
              onClick={onToggleStar}
              disabled={busy}
              className="text-ink-300 hover:text-clay-400 disabled:opacity-50 transition-colors flex-shrink-0"
              title={doc.starred ? 'Desfavoritar' : 'Favoritar'}
            >
              <Star
                size={14}
                strokeWidth={1.5}
                className={cn(doc.starred && 'text-clay-400')}
                fill={doc.starred ? 'currentColor' : 'none'}
              />
            </button>
          </div>
          <p className="text-[11px] text-ink-500 mt-0.5">{category}</p>
        </div>
      </div>

      {doc.description && (
        <p className="text-[11px] text-ink-500 mt-2 line-clamp-2">{doc.description}</p>
      )}

      <div className="flex items-center gap-2 mt-3 flex-wrap">
        <span className={cn(
          'inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full border',
          ACCESS_TONE[doc.access],
        )}>
          {ACCESS_ICON[doc.access]}
          {ACCESS_LABEL[doc.access]}
        </span>
        {isExpired && (
          <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full bg-clay-100 text-clay-700">
            <AlertCircle size={10} strokeWidth={1.5} />
            Vencido
          </span>
        )}
        {isExpiring && !isExpired && (
          <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full bg-clay-50 text-clay-700">
            Vence em {expiresIn}d
          </span>
        )}
        {(doc.tags ?? []).slice(0, 2).map(t => (
          <span key={t} className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-full bg-bone-100 text-ink-500">
            <Tag size={9} strokeWidth={1.5} />{t}
          </span>
        ))}
      </div>

      <div className="flex items-center justify-between mt-3 pt-3 border-t border-bone-100">
        <span className="text-[10px] text-ink-400 font-mono tabular-nums">
          v{doc.version} · {new Date(doc.uploaded_at).toLocaleDateString(getBcpLocaleNow())}
        </span>
        <div className="flex items-center gap-1">
          <button
            onClick={() => toast(tt('docs.openTodo', 'Abertura de arquivo · em breve com Storage'))}
            className="p-1.5 rounded text-ink-400 hover:text-ink-700 hover:bg-bone-50 transition-colors"
            title="Abrir"
          >
            <Eye size={13} strokeWidth={1.5} />
          </button>
          <button
            onClick={onDelete}
            disabled={busy}
            className="p-1.5 rounded text-ink-400 hover:text-clay-700 hover:bg-clay-50 disabled:opacity-50 transition-colors"
            title="Excluir"
          >
            <Trash2 size={13} strokeWidth={1.5} />
          </button>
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
  const [fileName, setFileName] = useState('')
  const [fileType, setFileType] = useState('pdf')
  const [access, setAccess] = useState<Document['access']>('manager')
  const [expiresAt, setExpiresAt] = useState('')
  const [tags, setTags] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit() {
    if (!title.trim() || !fileName.trim()) {
      toast.error(tt('docs.fillRequired', 'Preencha título e nome do arquivo'))
      return
    }
    if (!propertyId) return
    setBusy(true)
    const id = `doc-${Date.now()}`
    const { error } = await supabase.from('documents').insert({
      id,
      property_id: propertyId,
      title: title.trim(),
      category,
      description: description.trim() || null,
      file_name: fileName.trim(),
      file_type: fileType,
      access,
      expires_at: expiresAt || null,
      tags: tags.split(',').map(t => t.trim()).filter(Boolean),
      uploaded_by: uploadedBy,
      starred: false,
      version: 1,
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success(tt('docs.added', 'Documento adicionado'))
    setTitle(''); setDescription(''); setFileName(''); setExpiresAt(''); setTags('')
    onAdded()
  }

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      title={tt('docs.newTitle', 'Adicionar documento')}
      size="md"
      footer={
        <div className="flex justify-end gap-2">
          <button onClick={onClose} disabled={busy} className="px-4 py-2 text-sm text-ink-500 hover:text-ink-700">
            {tt('common.cancel', 'Cancelar')}
          </button>
          <button
            onClick={submit}
            disabled={busy || !title.trim() || !fileName.trim()}
            className="px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full disabled:opacity-50"
          >
            {busy ? tt('common.saving', 'Salvando…') : tt('common.add', 'Adicionar')}
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        <Field label="Título">
          <input type="text" value={title} onChange={e => setTitle(e.target.value)}
            placeholder="Ex: Contrato locação imóvel"
            autoFocus className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Categoria">
            <select value={category} onChange={e => setCategory(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200">
              {CATEGORIES.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </Field>
          <Field label="Acesso">
            <select value={access} onChange={e => setAccess(e.target.value as Document['access'])}
              className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200">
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
            className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200 resize-none" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Nome do arquivo">
            <input type="text" value={fileName} onChange={e => setFileName(e.target.value)}
              placeholder="contrato_locacao.pdf"
              className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200 font-mono text-[12px]" />
          </Field>
          <Field label="Tipo">
            <select value={fileType} onChange={e => setFileType(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200">
              <option value="pdf">PDF</option>
              <option value="image">Imagem (jpg/png)</option>
              <option value="spreadsheet">Planilha (xlsx)</option>
              <option value="doc">Word (doc/docx)</option>
              <option value="other">Outro</option>
            </select>
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Vencimento (opcional)">
            <input type="date" value={expiresAt} onChange={e => setExpiresAt(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200 font-mono" />
          </Field>
          <Field label="Tags (separadas por vírgula)">
            <input type="text" value={tags} onChange={e => setTags(e.target.value)}
              placeholder="urgente, anual, 2026"
              className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200" />
          </Field>
        </div>
        <p className="text-[11px] text-ink-400 pt-1">
          {tt('docs.uploadHint', 'Upload de arquivo via Supabase Storage chega na próxima versão. Por enquanto, registramos o nome e os metadados.')}
        </p>
      </div>
    </Modal>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium mb-1.5 block">{label}</span>
      {children}
    </label>
  )
}
