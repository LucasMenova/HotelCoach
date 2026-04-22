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
          <p className="text-[11px] text-cc-text-muted mt-2">
            Entre 1 e 90 dias. Cada dia gera ~3 eventos + 1 despesa. A cada 3 dias, 1 ticket.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-2">
          <button
            onClick={() => run('dry-run')}
            disabled={pending}
            className="cc-btn-secondary disabled:opacity-50"
          >
            <Sparkles size={13} strokeWidth={1.5} />
            {pending ? 'Analisando…' : 'Dry-run'}
          </button>
          <button
            onClick={() => run('seed')}
            disabled={pending}
            className="cc-btn-primary disabled:opacity-50"
          >
            <Play size={13} strokeWidth={1.5} />
            Aplicar seed
          </button>
          <button
            onClick={() => run('delete')}
            disabled={pending}
            className="cc-btn-ghost text-clay-500 disabled:opacity-50"
          >
            <Trash2 size={13} strokeWidth={1.5} />
            Apagar seed
          </button>
        </div>
      </div>

      {/* Result */}
      <div className="cc-card p-5 h-fit">
        <p className="cc-kicker mb-3">resultado</p>
        {error ? (
          <div className="text-[12px] text-clay-500 font-mono whitespace-pre-wrap">
            {error}
          </div>
        ) : result ? (
          <ResultView result={result} />
        ) : (
          <p className="text-[11.5px] text-cc-text-muted italic leading-relaxed">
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
      <pre className="text-[11px] font-mono text-ink-500 whitespace-pre-wrap">
        {JSON.stringify(result, null, 2)}
      </pre>
    )
  }
  return (
    <div className="space-y-2">
      <p className="cc-kicker">{label}</p>
      <div className="flex items-baseline gap-3">
        <span className="font-display text-[32px] text-ink-700 leading-none">
          {counts.events}
        </span>
        <span className="text-[12px] text-cc-text-muted">eventos</span>
      </div>
      <div className="flex items-baseline gap-3">
        <span className="font-display text-[22px] text-ink-500 leading-none">
          {counts.expenses}
        </span>
        <span className="text-[12px] text-cc-text-muted">despesas</span>
      </div>
      <div className="flex items-baseline gap-3">
        <span className="font-display text-[22px] text-ink-500 leading-none">
          {counts.tickets}
        </span>
        <span className="text-[12px] text-cc-text-muted">chamados</span>
      </div>
      <p className="text-[10.5px] font-mono text-bone-500 mt-3">
        propriedade: {result.property_id}
      </p>
    </div>
  )
}
