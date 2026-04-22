'use client'

// Live event feed client component. Receives initial events server-rendered,
// then subscribes to Realtime for new inserts. Pauses subscription when
// the tab is backgrounded (saves bandwidth + WebSocket traffic).

import { useEffect, useMemo, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase-browser'
import { formatDistanceToNow, format } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { ChevronRight, Circle, Filter, Pause, Play } from 'lucide-react'
import clsx from 'clsx'

type EventRow = {
  id: string
  event_type: string
  source_service: string
  property_id: string | null
  actor_id: string | null
  actor_role: string | null
  entity_type: string | null
  entity_id: string | null
  payload: unknown
  correlation_id: string | null
  created_at: string
}

// Per-service accent colors. Keeps the feed scannable.
const SERVICE_COLORS: Record<string, string> = {
  'finance-intel': '#3E5435',
  operations: '#CC8B62',
  wellness: '#5C7150',
  identity: '#8F8268',
  platform: '#859677',
  admin: '#B06B43',
  system: '#7E7D74',
}

function serviceColor(s: string): string {
  return SERVICE_COLORS[s] ?? '#A9A9B0'
}

function toneForEventType(t: string): 'passive' | 'attention' | 'alert' | 'default' {
  if (/error|fail|rejected/i.test(t)) return 'alert'
  if (/pending|requested|due|low|critical|deviation/i.test(t)) return 'attention'
  if (/completed|approved|resolved|success|ready|generated/i.test(t)) return 'passive'
  return 'default'
}

export function EventFeed({
  initialEvents,
  sources,
}: {
  initialEvents: EventRow[]
  sources: string[]
}) {
  const [events, setEvents] = useState<EventRow[]>(initialEvents)
  const [paused, setPaused] = useState(false)
  const [sourceFilter, setSourceFilter] = useState<string>('')
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<string | null>(null)
  const [connected, setConnected] = useState<'connecting' | 'connected' | 'error'>(
    'connecting',
  )
  const supabaseRef = useRef<ReturnType<typeof createClient> | null>(null)

  useEffect(() => {
    if (paused) return
    if (!supabaseRef.current) supabaseRef.current = createClient()
    const supabase = supabaseRef.current

    const channel = supabase
      .channel('admin-event-log')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'event_log' },
        (payload) => {
          const row = payload.new as EventRow
          setEvents((prev) => {
            // Guard against duplicates from initial backfill
            if (prev.some((e) => e.id === row.id)) return prev
            return [row, ...prev].slice(0, 500)
          })
        },
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') setConnected('connected')
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') setConnected('error')
        else setConnected('connecting')
      })

    return () => {
      supabase.removeChannel(channel)
    }
  }, [paused])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return events.filter((e) => {
      if (sourceFilter && e.source_service !== sourceFilter) return false
      if (q) {
        const blob = [
          e.event_type,
          e.source_service,
          e.entity_type,
          e.entity_id,
          e.property_id,
          e.actor_id,
          e.actor_role,
          JSON.stringify(e.payload ?? {}),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
        if (!blob.includes(q)) return false
      }
      return true
    })
  }, [events, sourceFilter, query])

  return (
    <div className="space-y-4">
      {/* Controls */}
      <div className="flex items-center flex-wrap gap-3 mb-2">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Filter
            size={13}
            strokeWidth={1.5}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-bone-400"
          />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="cc-input pl-9"
            placeholder="Filtrar por tipo, entidade, ator, payload…"
          />
        </div>

        <select
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value)}
          className="cc-input max-w-[180px]"
        >
          <option value="">Todos os serviços</option>
          {sources.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>

        <button
          onClick={() => setPaused((v) => !v)}
          className={clsx('cc-btn-ghost', paused && 'text-clay-400')}
          title={paused ? 'Retomar' : 'Pausar stream'}
        >
          {paused ? (
            <>
              <Play size={13} strokeWidth={1.5} /> Retomar
            </>
          ) : (
            <>
              <Pause size={13} strokeWidth={1.5} /> Pausar
            </>
          )}
        </button>

        <div className="ml-auto flex items-center gap-2 text-[11px]">
          <Circle
            size={8}
            strokeWidth={0}
            fill={
              connected === 'connected'
                ? '#3E5435'
                : connected === 'error'
                ? '#B06B43'
                : '#CC8B62'
            }
            className={connected === 'connected' ? 'animate-pulse' : ''}
          />
          <span className="font-mono text-bone-500">
            {connected === 'connected' ? 'live' : connected === 'error' ? 'erro' : '…'}
          </span>
          <span className="font-mono text-bone-400">· {filtered.length} eventos</span>
        </div>
      </div>

      {/* Feed */}
      <div className="cc-card overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-12 text-center">
            <p className="font-display text-[22px] text-ink-500 italic mb-2">
              Nada no ar agora.
            </p>
            <p className="text-[13px] text-cc-text-muted">
              {query || sourceFilter
                ? 'Nenhum evento bate com o filtro atual.'
                : 'Aguardando o próximo evento…'}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-cc-border">
            {filtered.map((e) => {
              const tone = toneForEventType(e.event_type)
              const isOpen = expanded === e.id
              return (
                <li key={e.id}>
                  <button
                    onClick={() => setExpanded(isOpen ? null : e.id)}
                    className="w-full text-left px-5 py-3 hover:bg-bone-50 transition duration-cc-fast flex items-start gap-4"
                  >
                    <span
                      className="mt-1.5 w-2 h-2 rounded-full shrink-0"
                      style={{ background: serviceColor(e.source_service) }}
                      aria-hidden
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-baseline gap-2 flex-wrap">
                        <span
                          className={clsx(
                            'font-mono text-[12px] truncate',
                            tone === 'alert' && 'text-clay-400',
                            tone === 'attention' && 'text-clay-300',
                            tone === 'passive' && 'text-sage-500',
                            tone === 'default' && 'text-ink-500',
                          )}
                        >
                          {e.event_type}
                        </span>
                        <span className="text-[11px] font-mono text-bone-500">
                          {e.source_service}
                        </span>
                        {e.entity_type ? (
                          <span className="text-[11px] text-cc-text-muted">
                            · {e.entity_type}
                            {e.entity_id ? (
                              <span className="font-mono text-bone-500"> {e.entity_id}</span>
                            ) : null}
                          </span>
                        ) : null}
                        {e.actor_role ? (
                          <span className="cc-badge-meta !text-[10px] !px-1.5 !py-0">
                            {e.actor_role}
                          </span>
                        ) : null}
                      </div>
                      {e.property_id ? (
                        <div className="text-[11px] text-bone-500 mt-0.5 font-mono">
                          property: {e.property_id}
                        </div>
                      ) : null}
                    </div>
                    <div className="shrink-0 text-right">
                      <div
                        className="font-mono text-[11px] text-ink-300"
                        title={format(new Date(e.created_at), 'PPpp', { locale: ptBR })}
                      >
                        {formatDistanceToNow(new Date(e.created_at), {
                          addSuffix: false,
                          locale: ptBR,
                        })}
                      </div>
                    </div>
                    <ChevronRight
                      size={14}
                      strokeWidth={1.5}
                      className={clsx(
                        'text-bone-400 shrink-0 mt-1 transition duration-cc-fast',
                        isOpen && 'rotate-90',
                      )}
                    />
                  </button>

                  {isOpen ? (
                    <div className="px-5 pb-5 bg-bone-50 border-t border-cc-border">
                      <div className="grid sm:grid-cols-2 gap-4 py-4 text-[11.5px] font-mono text-ink-400">
                        <Field label="id" value={e.id} />
                        <Field
                          label="created_at"
                          value={format(new Date(e.created_at), 'PPpp', { locale: ptBR })}
                        />
                        <Field label="actor_id" value={e.actor_id ?? '—'} />
                        <Field label="correlation_id" value={e.correlation_id ?? '—'} />
                      </div>
                      <pre className="font-mono text-[11.5px] leading-relaxed bg-white border border-cc-border rounded-cc-sm p-4 overflow-auto max-h-96 text-ink-500">
                        {JSON.stringify(e.payload, null, 2)}
                      </pre>
                    </div>
                  ) : null}
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="cc-kicker mb-1">{label}</div>
      <div className="text-ink-500 break-all">{value}</div>
    </div>
  )
}
