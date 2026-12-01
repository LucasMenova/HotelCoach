'use client'

import { useState } from 'react'
import toast from 'react-hot-toast'
import { Play, Sparkles, Trash2 } from 'lucide-react'

type Property = { id: string; name: string }

type SeedResult = {
  dry_run?: boolean
  property_id?: string
  would_insert?: { events: number; expenses: number; tickets: number }
  inserted?: { events: number; expenses: number; tickets: number }
  deleted?: { events: number; expenses: number; tickets: number }
}

export function SeedForm({ properties }: { properties: Property[] }) {
  const [propertyId, setPropertyId] = useState(properties[0]?.id ?? '')
  const [daysBack, setDaysBack] = useState(30)
  const [pending, setPending] = useState(false)
  const [result, setResult] = useState<SeedResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function run(action: 'dry-run' | 'seed' | 'delete') {
    if (!propertyId) {
      toast.error('Escolha uma propriedade')
      return
    }
    if (action === 'delete' && !confirm(`Apagar todos os dados de seed de ${propertyId}?`)) {
      return
    }
    setPending(true)
    setError(null)
    setResult(null)
    try {
      const res = await fetch('/api/seed/run', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          propertyId,
          daysBack,
          dryRun: action === 'dry-run',
          action: action === 'delete' ? 'delete' : 'seed',
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        setError(json.error ?? 'erro desconhecido')
        return
      }
      setResult(json)
      if (action === 'seed') toast.success('Seed aplicado')
      if (action === 'delete') toast.success('Seed removido')
    } catch (err: any) {
      setError(err.message)
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="grid md:grid-cols-[1fr_340px] gap-4">
      {/* Form */}
      <div className="cc-card p-6 space-y-5">
        <div>
          <label className="cc-label">Propriedade</label>
          <select
            value={propertyId}
            onChange={(e) => setPropertyId(e.target.value)}
            className="cc-input"
          >
            {properties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.id}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="cc-label">Dias de histórico</label>
          <input
            type="number"
            min={1}
            max={90}
            value={daysBack}
            onChange={(e) => setDaysBack(Number(e.target.value))}
            className="cc-input max-w-[120px]"
          />
          <p className="text-[11px] text-ink-400 mt-2">
            Entre 1 e 90 dias. Cada dia gera ~3 eventos + 1 despesa. A cada 3 dias, 1 ticket.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-2">
          <button
            onClick={() => run('dry-run')}
            disabled={pending}
            className="cc-btn-secondary"
          >
            <Sparkles size={14} strokeWidth={1.5} />
            {pending ? 'Analisando…' : 'Dry-run'}
          </button>
          <button
            onClick={() => run('seed')}
            disabled={pending}
            className="cc-btn-primary"
          >
            <Play size={14} strokeWidth={1.5} />
            Aplicar seed
          </button>
          <button
            onClick={() => run('delete')}
            disabled={pending}
            className="cc-btn-ghost !text-alert-soft"
          >
            <Trash2 size={14} strokeWidth={1.5} />
            Apagar seed
          </button>
        </div>
      </div>

      {/* Result */}
      <div className="cc-card p-5 h-fit">
        <p className="cc-kicker mb-3">resultado</p>
        {error ? (
          <div className="mh-note mh-note-alert text-[12px] text-alert-soft font-mono whitespace-pre-wrap" role="alert">
            {error}
          </div>
        ) : result ? (
          <ResultView result={result} />
        ) : (
          <p className="text-[11.5px] text-ink-400 leading-relaxed">
            Dry-run mostra o que seria inserido. Aplicar seed insere de verdade (bloqueado
            em propriedades com <code>status=prod</code>). Apagar seed remove tudo que tem
            <code> &apos;seed&apos; </code> no ID.
          </p>
        )}
      </div>
    </div>
  )
}

function ResultView({ result }: { result: SeedResult }) {
  const counts =
    result.would_insert ?? result.inserted ?? result.deleted ?? null
  const label = result.would_insert
    ? 'Seria inserido'
    : result.inserted
    ? 'Inserido'
    : result.deleted
    ? 'Apagado'
    : ''
  if (!counts) {
    return (
      <pre className="mh-code p-3 whitespace-pre-wrap">
        {JSON.stringify(result, null, 2)}
      </pre>
    )
  }
  return (
    <div className="space-y-2">
      <p className="cc-kicker">{label}</p>
      <div className="flex items-baseline gap-3">
        <span className="num text-[34px] text-ink-700 leading-none tracking-[-0.02em]">
          {counts.events}
        </span>
        <span className="text-[12px] text-ink-400">eventos</span>
      </div>
      <div className="flex items-baseline gap-3">
        <span className="num text-[24px] text-ink-700 leading-none">
          {counts.expenses}
        </span>
        <span className="text-[12px] text-ink-400">despesas</span>
      </div>
      <div className="flex items-baseline gap-3">
        <span className="num text-[24px] text-ink-700 leading-none">
          {counts.tickets}
        </span>
        <span className="text-[12px] text-ink-400">chamados</span>
      </div>
      <p className="text-[10.5px] font-mono text-ink-400 mt-3">
        propriedade: {result.property_id}
      </p>
    </div>
  )
}
