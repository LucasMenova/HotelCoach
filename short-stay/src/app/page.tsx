/**
 * Landing / health do Domus Short Stay.
 *
 * SS-0 entrega a fundação; as telas reais (painel do operador, fila de
 * turnovers, detalhe da unit) vêm nas sprints SS-2/SS-3/SS-11. Esta página
 * existe pra o stack já subir buildável e mostrar o estado da fundação.
 */
const MODULES = [
  ['Org layer', 'operators · owner_orgs · profiles · memberships (role group_manager)'],
  ['Unidades', 'buildings · units (apto = unit) · provision_unit() idempotente'],
  ['Reserva mínima', 'stays + create_stay / checkout_stay / sync_stay (qualquer fonte)'],
  ['Ingestão (SS-1)', 'ReservationSource / ManualSource + FieldOpsDispatcher + factory'],
  ['Retorno (SS-1)', 'OperationalWriteback / NoopWriteback'],
  ['Turnover engine (SS-2)', 'tasks + trigger no checkout → turnover com prazo no próximo check-in'],
  ['Prontidão', 'unit_readiness (gate de QA vem no SS-3)'],
  ['Barramento', 'event_log canônico (entity_type/entity_id) + emit_event()'],
]

export default function Home() {
  return (
    <main className="min-h-screen bg-bone-50">
      <div className="mx-auto max-w-3xl px-6 py-16">
        <p className="kicker text-clay-400 mb-3">DOMUS · SHORT STAY</p>
        <h1 className="display text-4xl text-ink-700 mb-2">Núcleo de operação de campo</h1>
        <p className="text-ink-400 mb-10">
          Produto independente. SS-0 → SS-2 — schema canônico, seams de adapter,
          e o turnover engine event-driven (check-out cria a tarefa com prazo no próximo check-in).
        </p>

        <div className="rounded-card border border-bone-200 bg-white overflow-hidden">
          {MODULES.map(([label, desc], i) => (
            <div
              key={label}
              className={`flex flex-col gap-1 px-5 py-4 ${i > 0 ? 'border-t border-bone-100' : ''}`}
            >
              <span className="text-sm font-medium text-sage-700">{label}</span>
              <span className="mono-label text-ink-400">{desc}</span>
            </div>
          ))}
        </div>

        <p className="mono-label text-ink-300 mt-8">
          SS-0 → SS-2 · migrations 001–004 · próximo: SS-3 (UnitReadiness + gate de QA)
        </p>
      </div>
    </main>
  )
}
