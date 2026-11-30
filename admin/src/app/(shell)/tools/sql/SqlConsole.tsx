'use client'

// SQL console client — textarea + run button + result table + saved
// queries sidebar. Posts to /api/sql/run and /api/sql/queries.

import { useState } from 'react'
import toast from 'react-hot-toast'
import {
  Bookmark,
  BookmarkPlus,
  Download,
  Play,
  Save,
  Trash2,
  X,
} from 'lucide-react'
import { formatDistanceToNow } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import clsx from 'clsx'

type SavedQuery = {
  id: string
  name: string
  description: string | null
  sql: string
  created_at: string
}

type RunResult = {
  rows: Array<Record<string, unknown>>
  rowCount: number
  elapsedMs: number
}

const DEFAULT_SQL = `-- Exemplo: top 10 event_types da última semana
SELECT
  event_type,
  source_service,
  count(*) AS count,
  count(DISTINCT actor_id) AS actors
FROM event_log
WHERE created_at > now() - interval '7 days'
GROUP BY event_type, source_service
ORDER BY count DESC
LIMIT 10`

export function SqlConsole({ initialQueries }: { initialQueries: SavedQuery[] }) {
  const [sql, setSql] = useState(DEFAULT_SQL)
  const [result, setResult] = useState<RunResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [savedQueries, setSavedQueries] = useState<SavedQuery[]>(initialQueries)
  const [saveOpen, setSaveOpen] = useState(false)
  const [saveName, setSaveName] = useState('')
  const [saveDesc, setSaveDesc] = useState('')

  async function runQuery() {
    setPending(true)
    setError(null)
    setResult(null)
    try {
      const res = await fetch('/api/sql/run', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sql, limit: 200 }),
      })
      const json = await res.json()
      if (!res.ok) {
        setError(json.error ?? 'Unknown error')
        return
      }
      setResult(json as RunResult)
    } catch (err: any) {
      setError(err.message ?? 'Network error')
    } finally {
      setPending(false)
    }
  }

  async function saveQuery() {
    if (!saveName.trim() || saveName.trim().length < 2) {
      toast.error('Dê um nome (mínimo 2 chars)')
      return
    }
    try {
      const res = await fetch('/api/sql/queries', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: saveName.trim(),
          description: saveDesc.trim() || null,
          sql,
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        toast.error(json.error ?? 'Falha ao salvar')
        return
      }
      toast.success(`Query "${json.query.name}" salva`)
      setSavedQueries((prev) => [json.query, ...prev])
      setSaveOpen(false)
      setSaveName('')
      setSaveDesc('')
    } catch (err: any) {
      toast.error(err.message)
    }
  }

  async function deleteQuery(id: string) {
    if (!confirm('Apagar esta query salva?')) return
    try {
      const res = await fetch(`/api/sql/queries?id=${id}`, { method: 'DELETE' })
      if (!res.ok) {
        const json = await res.json()
        toast.error(json.error ?? 'Erro ao apagar')
        return
      }
      setSavedQueries((prev) => prev.filter((q) => q.id !== id))
      toast.success('Query apagada')
    } catch (err: any) {
      toast.error(err.message)
    }
  }

  function loadQuery(q: SavedQuery) {
    setSql(q.sql)
    setResult(null)
    setError(null)
  }

  function exportCsv() {
    if (!result || result.rows.length === 0) return
    const cols = Object.keys(result.rows[0])
    const lines = [cols.join(',')]
    for (const row of result.rows) {
      lines.push(
        cols.map((c) => {
          const v = row[c]
          if (v === null || v === undefined) return ''
          const s = typeof v === 'string' ? v : JSON.stringify(v)
          if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"'
          return s
        }).join(','),
      )
    }
    const csv = '\uFEFF' + lines.join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `sql-result-${Date.now()}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="grid lg:grid-cols-[1fr_280px] gap-4">
      {/* Main column: editor + results */}
      <div className="min-w-0 space-y-4">
        {/* Editor */}
        <div className="cc-card overflow-hidden">
          <div className="px-4 py-2 mh-thead flex items-center gap-3">
            <span className="cc-kicker">query</span>
            <span className="ml-auto inline-flex items-center gap-1.5 text-[10.5px] font-mono text-ink-400">
              <kbd className="mh-kbd">Ctrl</kbd>
              <kbd className="mh-kbd">↵</kbd>
              roda
            </span>
          </div>
          <textarea
            value={sql}
            onChange={(e) => setSql(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault()
                runQuery()
              }
            }}
            className="mh-editor block w-full h-56 p-4 text-[12.5px] leading-relaxed resize-none"
            spellCheck={false}
          />
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <button
            onClick={runQuery}
            disabled={pending || !sql.trim()}
            className="cc-btn-primary"
          >
            <Play size={14} strokeWidth={1.5} />
            {pending ? 'Rodando…' : 'Rodar query'}
          </button>
          <button onClick={() => setSaveOpen(true)} className="cc-btn-secondary">
            <BookmarkPlus size={14} strokeWidth={1.5} />
            Salvar
          </button>
          {result && result.rows.length > 0 ? (
            <button onClick={exportCsv} className="cc-btn-ghost">
              <Download size={14} strokeWidth={1.5} />
              Exportar CSV
            </button>
          ) : null}
          {result ? (
            <span className="ml-auto text-[11.5px] font-mono text-ink-400 tabular-nums">
              {result.rowCount} linha{result.rowCount === 1 ? '' : 's'} ·{' '}
              {result.elapsedMs}ms
            </span>
          ) : null}
        </div>

        {/* Results / error */}
        {error ? (
          <div className="cc-card mh-edge-alert p-5 pl-6" role="alert">
            <p className="cc-kicker !text-alert-soft mb-1.5">erro</p>
            <pre className="text-[12px] font-mono text-ink-700 whitespace-pre-wrap leading-relaxed">
              {error}
            </pre>
          </div>
        ) : null}

        {result ? (
          result.rows.length === 0 ? (
            <div className="cc-card p-6 text-center">
              <p className="font-display text-[20px] text-ink-700 mb-1">
                Zero linhas<em className="text-clay-400 not-italic">.</em>
              </p>
              <p className="mono-label">query ok · nenhum dado</p>
            </div>
          ) : (
            <div className="cc-card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-[12px]">
                  <thead>
                    <tr className="mh-thead">
                      {Object.keys(result.rows[0]).map((col) => (
                        <th
                          key={col}
                          className="text-left px-3 py-2 cc-kicker whitespace-nowrap"
                        >
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-cc-border">
                    {result.rows.map((row, i) => (
                      <tr key={i} className="mh-row">
                        {Object.entries(row).map(([col, v]) => (
                          <td
                            key={col}
                            className={`px-3 py-1.5 font-mono text-[11.5px] whitespace-nowrap max-w-[320px] truncate ${
                              v === null || v === undefined ? 'text-ink-300' : 'text-ink-700'
                            }`}
                            title={formatCell(v)}
                          >
                            {formatCell(v)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )
        ) : null}
      </div>

      {/* Saved queries sidebar */}
      <aside className="cc-card p-4 h-fit sticky top-4">
        <div className="flex items-baseline gap-2 mb-3">
          <Bookmark size={14} strokeWidth={1.5} className="text-sage-500" />
          <span className="cc-kicker">Salvas</span>
          <span className="text-[10.5px] font-mono text-ink-400 ml-auto tabular-nums">
            {savedQueries.length}
          </span>
        </div>
        {savedQueries.length === 0 ? (
          <p className="text-[11.5px] text-ink-400 leading-relaxed">
            Salve uma query útil aqui — fica disponível pra todo admin.
          </p>
        ) : (
          <ul className="space-y-0.5 max-h-[520px] overflow-y-auto">
            {savedQueries.map((q) => (
              <li key={q.id} className="group relative">
                <button
                  onClick={() => loadQuery(q)}
                  className="w-full text-left px-3 py-2 rounded-[12px] mh-hover"
                >
                  <div className="text-[12.5px] text-ink-700 font-medium truncate pr-6">
                    {q.name}
                  </div>
                  {q.description ? (
                    <div className="text-[10.5px] text-ink-400 mt-0.5 truncate">
                      {q.description}
                    </div>
                  ) : null}
                  <div className="text-[10px] font-mono text-ink-300 mt-1">
                    {formatDistanceToNow(new Date(q.created_at), {
                      addSuffix: true,
                      locale: ptBR,
                    })}
                  </div>
                </button>
                <button
                  onClick={() => deleteQuery(q.id)}
                  className="absolute top-2 right-2 p-1 rounded-full opacity-0 group-hover:opacity-100 focus:opacity-100 text-ink-300 hover:text-alert-soft transition"
                  title="Apagar"
                  aria-label={`Apagar ${q.name}`}
                >
                  <Trash2 size={12} strokeWidth={1.5} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>

      {/* Save modal */}
      {saveOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/55 animate-fade-in p-4"
          onClick={() => setSaveOpen(false)}
        >
          <div
            className="glass-strong liquid-edge !rounded-[24px] p-6 max-w-md w-full animate-scale-in"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <div className="flex items-start justify-between mb-4">
              <div>
                <p className="cc-kicker mb-2">salvar query</p>
                <h2 className="font-display text-[22px] text-ink-700 tracking-[-0.015em]">
                  Biblioteca da equipe<em className="text-clay-400 not-italic">.</em>
                </h2>
              </div>
              <button
                onClick={() => setSaveOpen(false)}
                className="p-1.5 -m-1.5 rounded-full text-ink-300 hover:text-ink-700 mh-hover"
                aria-label="Fechar"
              >
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <label className="cc-label">Nome (curto, descritivo)</label>
            <input
              value={saveName}
              onChange={(e) => setSaveName(e.target.value)}
              placeholder="Ex: Top event types 30d"
              className="cc-input mb-3"
              autoFocus
            />
            <label className="cc-label">Descrição (opcional)</label>
            <textarea
              value={saveDesc}
              onChange={(e) => setSaveDesc(e.target.value)}
              placeholder="O que essa query responde?"
              rows={2}
              className="cc-input mb-5 text-[12px]"
            />
            <div className="flex items-center gap-3 justify-end">
              <button onClick={() => setSaveOpen(false)} className="cc-btn-ghost">
                Cancelar
              </button>
              <button onClick={saveQuery} className="cc-btn-primary">
                <Save size={13} strokeWidth={1.5} />
                Salvar
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function formatCell(v: unknown): string {
  if (v === null || v === undefined) return '—'
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  return JSON.stringify(v)
}
