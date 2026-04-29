'use client'

import { useState, useRef } from 'react'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { householdDocuments as initialDocs, documentCategories } from '@/lib/documents-data'
import { cn } from '@/lib/utils'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import type { HouseholdDocument, DocumentCategory, DocumentAccess } from '@/lib/types'
import {
  Search, X, FileText, File, Image, Table, Star, StarOff, Upload,
  Plus, ArrowLeft, Clock, User, Tag, Shield, Link2, AlertTriangle,
  Download, Eye, Trash2, FolderOpen, Lock, Users, ChevronRight,
  FileSpreadsheet
} from 'lucide-react'
import toast from 'react-hot-toast'

const fileTypeIcons: Record<string, React.ReactNode> = {
  pdf: <FileText size={18} strokeWidth={1.5} className="text-status-alert-dot" />,
  image: <Image size={18} strokeWidth={1.5} className="text-status-progress-dot" />,
  doc: <File size={18} strokeWidth={1.5} className="text-status-progress" />,
  spreadsheet: <FileSpreadsheet size={18} strokeWidth={1.5} className="text-status-ready" />,
  other: <File size={18} strokeWidth={1.5} className="text-ink-400" />,
}

const accessColors: Record<DocumentAccess, string> = {
  owner_only: 'text-status-alert bg-status-alert-soft border-status-alert-border',
  manager: 'text-status-attention-text bg-status-attention-soft border-status-attention-border',
  all_staff: 'text-sage-700 bg-sage-50 border-sage-200',
  specific: 'text-ink-500 bg-bone-50 border-bone-200',
}

const accessTranslationKeys: Record<DocumentAccess, string> = {
  owner_only: 'documents.ownerOnly',
  manager: 'documents.managerAccess',
  all_staff: 'documents.allStaff',
  specific: 'documents.specific',
}

const categoryTranslationKeys: Record<string, string> = {
  contracts: 'documents.contracts',
  insurance: 'documents.insurance',
  tax: 'documents.tax',
  property: 'documents.property',
  staff_hr: 'documents.staffHr',
  warranties: 'documents.warranties',
  vehicles: 'documents.vehicles',
  medical: 'documents.medical',
  nda: 'documents.nda',
  receipts: 'documents.receipts',
  other: 'documents.other',
}

export default function DocumentsPage() {
  const { t } = useTheme()
  const { formatDate } = useLocalizedFormatters()
  const [docs, setDocs] = useState<HouseholdDocument[]>(initialDocs)
  const [search, setSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState<DocumentCategory | 'all' | 'starred' | 'expiring'>('all')
  const [selectedDoc, setSelectedDoc] = useState<HouseholdDocument | null>(null)
  const [showUpload, setShowUpload] = useState(false)
  const [uploadForm, setUploadForm] = useState({ title: '', category: 'other' as DocumentCategory, description: '', access: 'manager' as DocumentAccess, tags: '', fileName: '' })
  const fileRef = useRef<HTMLInputElement>(null)

  const filtered = docs
    .filter(d => {
      if (categoryFilter === 'starred') return d.starred
      if (categoryFilter === 'expiring') return d.expiresAt && new Date(d.expiresAt).getTime() - Date.now() < 90 * 24 * 60 * 60 * 1000
      if (categoryFilter !== 'all') return d.category === categoryFilter
      return true
    })
    .filter(d => {
      if (!search) return true
      const q = search.toLowerCase()
      return d.title.toLowerCase().includes(q) || d.description?.toLowerCase().includes(q) ||
        d.fileName.toLowerCase().includes(q) || d.tags.some(t => t.toLowerCase().includes(q)) ||
        d.linkedTo?.some(l => l.name.toLowerCase().includes(q))
    })
    .sort((a, b) => b.uploadedAt.getTime() - a.uploadedAt.getTime())

  const starredCount = docs.filter(d => d.starred).length
  const expiringCount = docs.filter(d => d.expiresAt && new Date(d.expiresAt).getTime() - Date.now() < 90 * 24 * 60 * 60 * 1000).length

  const groupedByCategory = filtered.reduce<Record<string, HouseholdDocument[]>>((acc, d) => {
    if (!acc[d.category]) acc[d.category] = []
    acc[d.category].push(d)
    return acc
  }, {})

  const toggleStar = (id: string) => {
    setDocs(prev => prev.map(d => d.id === id ? { ...d, starred: !d.starred } : d))
    if (selectedDoc?.id === id) setSelectedDoc(prev => prev ? { ...prev, starred: !prev.starred } : null)
  }

  const handleUpload = () => {
    if (!uploadForm.title.trim()) { toast.error(t('documents.fillTitle')); return }
    const newDoc: HouseholdDocument = {
      id: `doc-new-${Date.now()}`, title: uploadForm.title.trim(), category: uploadForm.category,
      description: uploadForm.description || undefined,
      fileName: uploadForm.fileName || `${uploadForm.title.toLowerCase().replace(/\s/g, '_')}.pdf`,
      fileType: 'pdf', uploadedAt: new Date(), uploadedBy: 'Fernanda Oliveira',
      access: uploadForm.access, tags: uploadForm.tags ? uploadForm.tags.split(',').map(t => t.trim()).filter(Boolean) : [],
      starred: false, version: 1,
    }
    setDocs(prev => [newDoc, ...prev])
    toast.success(`"${newDoc.title}" ${t('documents.saved')}`)
    setUploadForm({ title: '', category: 'other', description: '', access: 'manager', tags: '', fileName: '' })
    setShowUpload(false)
  }

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) setUploadForm(p => ({ ...p, fileName: file.name, title: p.title || file.name.replace(/\.[^.]+$/, '').replace(/[_-]/g, ' ') }))
  }

  const categories = Object.keys(documentCategories) as DocumentCategory[]

  return (
    <div className="page-enter">
      <Header title={t('nav.documents')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">
        <input ref={fileRef} type="file" className="hidden" onChange={handleFileSelect} accept=".pdf,.doc,.docx,.xlsx,.xls,.jpg,.jpeg,.png" />

        {/* ═══ DETAIL VIEW ═══ */}
        {selectedDoc ? (
          <div>
            <button onClick={() => setSelectedDoc(null)} className="flex items-center gap-1.5 text-sm text-ink-400 hover:text-ink-500 mb-4">
              <ArrowLeft size={16} strokeWidth={1.5} /> {t('back')}
            </button>

            <div className="card-luxury p-5 mb-5">
              <div className="flex items-start gap-4">
                <div className="w-12 h-12 rounded-xl bg-bone-50 flex items-center justify-center flex-shrink-0">
                  {fileTypeIcons[selectedDoc.fileType]}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <h1 className="font-display text-xl text-ink-700">{selectedDoc.title}</h1>
                    <button onClick={() => toggleStar(selectedDoc.id)} className="flex-shrink-0 p-1">
                      {selectedDoc.starred ? <Star size={18} strokeWidth={1.5} className="text-amber-400 fill-amber-400" /> : <StarOff size={16} strokeWidth={1.5} className="text-ink-300" />}
                    </button>
                  </div>
                  {selectedDoc.description && <p className="text-sm text-ink-500 mt-1">{selectedDoc.description}</p>}
                </div>
              </div>
            </div>

            {/* Metadata */}
            <div className="card-luxury divide-y divide-bone-100 mb-5">
              <div className="p-3 flex justify-between items-center">
                <span className="text-xs text-ink-400">{t('documents.category')}</span>
                <span className="text-sm text-ink-600">{t(categoryTranslationKeys[selectedDoc.category] || 'documents.other')}</span>
              </div>
              <div className="p-3 flex justify-between items-center">
                <span className="text-xs text-ink-400">{t('documents.file')}</span>
                <span className="text-sm text-ink-500 font-mono">{selectedDoc.fileName}</span>
              </div>
              {selectedDoc.fileSize && (
                <div className="p-3 flex justify-between items-center">
                  <span className="text-xs text-ink-400">{t('documents.fileSize')}</span>
                  <span className="text-sm text-ink-500">{selectedDoc.fileSize}</span>
                </div>
              )}
              <div className="p-3 flex justify-between items-center">
                <span className="text-xs text-ink-400 flex items-center gap-1"><Clock size={11} strokeWidth={1.5} /> {t('documents.uploadDate')}</span>
                <span className="text-sm text-ink-500">{formatDate(selectedDoc.uploadedAt)} {t('documents.by')} {selectedDoc.uploadedBy}</span>
              </div>
              {selectedDoc.expiresAt && (
                <div className="p-3 flex justify-between items-center">
                  <span className="text-xs text-ink-400 flex items-center gap-1"><AlertTriangle size={11} strokeWidth={1.5} /> {t('documents.validity')}</span>
                  <span className={cn('text-sm font-medium', new Date(selectedDoc.expiresAt).getTime() - Date.now() < 90 * 24 * 60 * 60 * 1000 ? 'text-status-attention' : 'text-ink-500')}>
                    {formatDate(selectedDoc.expiresAt)}
                  </span>
                </div>
              )}
              <div className="p-3 flex justify-between items-center">
                <span className="text-xs text-ink-400 flex items-center gap-1"><Lock size={11} strokeWidth={1.5} /> {t('documents.access')}</span>
                <span className={cn('text-[10px] font-medium px-2 py-0.5 rounded-full border', accessColors[selectedDoc.access])}>
                  {t(accessTranslationKeys[selectedDoc.access])}
                </span>
              </div>
              <div className="p-3 flex justify-between items-center">
                <span className="text-xs text-ink-400">{t('documents.version')}</span>
                <span className="text-sm text-ink-500">v{selectedDoc.version}</span>
              </div>
            </div>

            {/* Linked & Tags */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-5">
              {selectedDoc.linkedTo && selectedDoc.linkedTo.length > 0 && (
                <div className="card-luxury p-4">
                  <p className="text-xs font-medium text-ink-400 mb-2 flex items-center gap-1"><Link2 size={12} strokeWidth={1.5} /> {t('documents.linkedTo')}</p>
                  <div className="space-y-1.5">
                    {selectedDoc.linkedTo.map((link, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <span className="text-[10px] text-ink-400 bg-bone-50 border border-bone-200 px-1.5 py-0.5 rounded">
                          {link.type === 'staff' ? t('documents.staff') : link.type === 'supplier' ? t('documents.supplierLink') : link.type === 'resident' ? t('documents.resident') : t('documents.property')}
                        </span>
                        <span className="text-xs text-sage-700 font-medium">{link.name}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {selectedDoc.tags.length > 0 && (
                <div className="card-luxury p-4">
                  <p className="text-xs font-medium text-ink-400 mb-2 flex items-center gap-1"><Tag size={12} strokeWidth={1.5} /> {t('protocols.tags')}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedDoc.tags.map(tag => (
                      <button key={tag} onClick={() => { setSelectedDoc(null); setSearch(tag) }} className="text-xs bg-bone-100 text-ink-500 px-2 py-0.5 rounded-full hover:bg-bone-200">{tag}</button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Actions */}
            <div className="flex gap-2">
              <button onClick={() => toast.success(t('documents.opened'))} className="flex-1 py-2.5 rounded-xl border border-sage-200 text-sage-700 text-sm font-medium hover:bg-sage-50 transition-colors flex items-center justify-center gap-1.5">
                <Eye size={14} strokeWidth={1.5} /> {t('documents.view')}
              </button>
              <button onClick={() => toast.success(t('documents.downloadStarted'))} className="flex-1 py-2.5 rounded-xl border border-bone-200 text-ink-500 text-sm font-medium hover:bg-bone-50 transition-colors flex items-center justify-center gap-1.5">
                <Download size={14} strokeWidth={1.5} /> {t('documents.download')}
              </button>
            </div>
          </div>
        ) : (
          /* ═══ LIST VIEW ═══ */
          <>
            <div className="flex items-center justify-between mb-5">
              <div>
                <div className="flex items-center gap-3 mb-1">
                  <FolderOpen size={22} strokeWidth={1.5} className="text-sage-700" />
                  <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md">{t('documents.title')}</h1>
                </div>
                <p className="text-sm text-ink-400">{docs.length} {t('documents.documents')} · {starredCount} {t('documents.favorites')}{expiringCount > 0 ? ` · ${expiringCount} ${t('documents.expiring')}` : ''}</p>
              </div>
              <button onClick={() => setShowUpload(true)} className="flex items-center gap-2 bg-sage-500 hover:bg-sage-600 text-white px-4 py-2.5 rounded-xl text-sm font-medium transition-colors">
                <Upload size={16} strokeWidth={1.5} /><span className="hidden sm:inline">{t('documents.upload')}</span>
              </button>
            </div>

            {/* Upload Form */}
            {showUpload && (
              <div className="card-luxury p-5 mb-5">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="font-display text-base text-ink-600">{t('documents.newDocument')}</h3>
                  <button onClick={() => setShowUpload(false)} className="p-1 hover:bg-bone-50 rounded-lg"><X size={16} strokeWidth={1.5} className="text-ink-400" /></button>
                </div>
                <div className="space-y-3">
                  <button onClick={() => fileRef.current?.click()} className="w-full py-4 border border-dashed border-sage-300 rounded-xl text-xs text-sage-600 hover:bg-sage-50 hover:border-sage-400 transition-colors flex flex-col items-center gap-1.5">
                    <Upload size={20} strokeWidth={1.5} />
                    {uploadForm.fileName ? <span className="font-medium">{uploadForm.fileName}</span> : <span>{t('documents.selectFile')}</span>}
                  </button>
                  <input type="text" placeholder={t('documents.docTitle')} value={uploadForm.title} onChange={e => setUploadForm(p => ({ ...p, title: e.target.value }))}
                    className="w-full px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" />
                  <div className="grid grid-cols-2 gap-2">
                    <select value={uploadForm.category} onChange={e => setUploadForm(p => ({ ...p, category: e.target.value as DocumentCategory }))}
                      className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400 text-ink-600">
                      {categories.map(cat => <option key={cat} value={cat}>{t(categoryTranslationKeys[cat] || 'documents.other')}</option>)}
                    </select>
                    <select value={uploadForm.access} onChange={e => setUploadForm(p => ({ ...p, access: e.target.value as DocumentAccess }))}
                      className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400 text-ink-600">
                      <option value="owner_only">{t('documents.ownerOnly')}</option>
                      <option value="manager">{t('documents.managerAccess')}</option>
                      <option value="all_staff">{t('documents.allStaff')}</option>
                    </select>
                  </div>
                  <input type="text" placeholder={t('documents.docDesc')} value={uploadForm.description} onChange={e => setUploadForm(p => ({ ...p, description: e.target.value }))}
                    className="w-full px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" />
                  <input type="text" placeholder={t('documents.tagsSeparated')} value={uploadForm.tags} onChange={e => setUploadForm(p => ({ ...p, tags: e.target.value }))}
                    className="w-full px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" />
                  <button onClick={handleUpload} disabled={!uploadForm.title.trim()} className="w-full py-2.5 bg-sage-500 hover:bg-sage-600 text-white rounded-xl text-sm font-medium transition-colors disabled:opacity-40 flex items-center justify-center gap-2">
                    <Upload size={14} strokeWidth={1.5} /> {t('documents.saveDocument')}
                  </button>
                </div>
              </div>
            )}

            {/* Search */}
            <div className="relative mb-4">
              <Search size={15} strokeWidth={1.5} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-300" />
              <input type="text" placeholder={t('documents.searchPlaceholder')} value={search} onChange={e => setSearch(e.target.value)}
                className="w-full pl-9 pr-8 py-2.5 rounded-xl border border-bone-200 text-sm bg-white focus:outline-none focus:border-sage-400" />
              {search && <button onClick={() => setSearch('')} className="absolute right-3 top-1/2 -translate-y-1/2"><X size={14} strokeWidth={1.5} className="text-ink-300" /></button>}
            </div>

            {/* Category chips */}
            <div className="flex gap-1.5 flex-wrap mb-5 overflow-x-auto pb-1">
              <button onClick={() => setCategoryFilter('all')} className={cn('flex-shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium transition-all', categoryFilter === 'all' ? 'bg-ink-600 text-white' : 'bg-bone-100 text-ink-500 hover:bg-bone-200')}>
                {t('all')} ({docs.length})
              </button>
              <button onClick={() => setCategoryFilter('starred')} className={cn('flex-shrink-0 flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-all', categoryFilter === 'starred' ? 'bg-ink-600 text-white' : 'bg-bone-100 text-ink-500 hover:bg-bone-200')}>
                <Star size={11} strokeWidth={1.5} /> {t('documents.favorites')} ({starredCount})
              </button>
              {expiringCount > 0 && (
                <button onClick={() => setCategoryFilter('expiring')} className={cn('flex-shrink-0 flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-all', categoryFilter === 'expiring' ? 'bg-ink-600 text-white' : 'bg-status-attention-soft text-status-attention hover:bg-status-attention-soft')}>
                  <AlertTriangle size={11} strokeWidth={1.5} /> {t('documents.expiring')} ({expiringCount})
                </button>
              )}
              {categories.filter(c => docs.some(d => d.category === c)).map(cat => (
                <button key={cat} onClick={() => setCategoryFilter(cat)} className={cn('flex-shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap', categoryFilter === cat ? 'bg-ink-600 text-white' : 'bg-bone-100 text-ink-500 hover:bg-bone-200')}>
                  {t(categoryTranslationKeys[cat] || 'documents.other')}
                </button>
              ))}
            </div>

            {/* Documents grouped */}
            {filtered.length === 0 ? (
              <div className="card-luxury p-8 text-center">
                <FolderOpen size={28} strokeWidth={1.5} className="mx-auto text-ink-200 mb-3" />
                <p className="text-sm text-ink-400">{t('documents.noDocuments')}</p>
              </div>
            ) : (
              <div className="space-y-6">
                {(categoryFilter === 'all' || categoryFilter === 'starred' || categoryFilter === 'expiring') ? (
                  Object.entries(groupedByCategory).map(([cat, catDocs]) => (
                    <section key={cat}>
                      <div className="flex items-center gap-2 mb-3">
                        <h2 className="font-medium text-ink-600 text-sm">{t(categoryTranslationKeys[cat] || 'documents.other')}</h2>
                        <div className="flex-1 h-px bg-bone-200" />
                        <span className="text-xs text-ink-400">{catDocs.length}</span>
                      </div>
                      <div className="space-y-2">
                        {catDocs.map(doc => (
                          <DocumentRow key={doc.id} doc={doc} onSelect={setSelectedDoc} onToggleStar={toggleStar} />
                        ))}
                      </div>
                    </section>
                  ))
                ) : (
                  <div className="space-y-2">
                    {filtered.map(doc => (
                      <DocumentRow key={doc.id} doc={doc} onSelect={setSelectedDoc} onToggleStar={toggleStar} />
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

function DocumentRow({ doc, onSelect, onToggleStar }: { doc: HouseholdDocument; onSelect: (d: HouseholdDocument) => void; onToggleStar: (id: string) => void }) {
  const { formatDate } = useLocalizedFormatters()
  const isExpiring = doc.expiresAt && new Date(doc.expiresAt).getTime() - Date.now() < 90 * 24 * 60 * 60 * 1000

  return (
    <button onClick={() => onSelect(doc)} className={cn('card-luxury p-3.5 w-full text-left hover:shadow-luxury-md transition-all flex items-center gap-3', isExpiring && 'border-status-attention-border')}>
      <div className="w-10 h-10 rounded-xl bg-bone-50 flex items-center justify-center flex-shrink-0">
        {fileTypeIcons[doc.fileType]}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <p className="text-sm font-medium text-ink-600 truncate">{doc.title}</p>
          {doc.starred && <Star size={11} strokeWidth={1.5} className="text-amber-400 fill-amber-400 flex-shrink-0" />}
          {isExpiring && <AlertTriangle size={11} strokeWidth={1.5} className="text-clay-300 flex-shrink-0" />}
        </div>
        <div className="flex items-center gap-2 mt-0.5 text-[10px] text-ink-400">
          <span>{formatDate(doc.uploadedAt)}</span>
          {doc.fileSize && <span>· {doc.fileSize}</span>}
          {doc.linkedTo && doc.linkedTo.length > 0 && (
            <span className="text-sage-700">· {doc.linkedTo.map(l => l.name).join(', ')}</span>
          )}
        </div>
      </div>
      <div className="flex items-center gap-2 flex-shrink-0">
        <span className={cn('text-[10px] font-medium px-1.5 py-0.5 rounded-full border', accessColors[doc.access])}>
          {doc.access === 'owner_only' ? <Lock size={9} strokeWidth={1.5} /> : doc.access === 'all_staff' ? <Users size={9} strokeWidth={1.5} /> : <Shield size={9} strokeWidth={1.5} />}
        </span>
        <button onClick={e => { e.stopPropagation(); onToggleStar(doc.id) }} className="p-1 text-ink-200 hover:text-amber-400">
          {doc.starred ? <Star size={14} strokeWidth={1.5} className="text-amber-400 fill-amber-400" /> : <Star size={14} strokeWidth={1.5} />}
        </button>
      </div>
    </button>
  )
}
