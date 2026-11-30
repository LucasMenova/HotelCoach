'use client'

/**
 * Aba "Documentação": guia da API (autenticação, erros, paginação,
 * idempotência, webhooks) e endpoints renderizados a partir do mesmo
 * OpenAPI servido em /api/v1/openapi.json, com exemplos curl.
 */
import { useMemo } from 'react'
import { ExternalLink, FileJson, Lock } from 'lucide-react'
import { useTheme } from '@/contexts/ThemeContext'
import { appUrl } from '@/lib/appUrl'
import { cn } from '@/lib/utils'
import { API_SCOPES, SIGNATURE_HEADER, SIGNATURE_TOLERANCE_SECONDS, WEBHOOK_EVENTS } from '@/lib/public-api/catalog'
import { buildOpenApiSpec, curlExample, listOperations, type DocOperation } from '@/lib/public-api/openapi'
import { CodeBlock, CopyButton, JsonBlock } from './shared'

const VERIFY_SNIPPET = `import crypto from 'node:crypto'

// Express: app.post('/webhooks/mobius', express.raw({ type: 'application/json' }), handler)
export function verifyMobiusSignature(rawBody, header, secret, toleranceSec = ${SIGNATURE_TOLERANCE_SECONDS}) {
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=')))
  const t = Number(parts.t)
  if (!t || Math.abs(Date.now() / 1000 - t) > toleranceSec) return false
  const expected = crypto.createHmac('sha256', secret).update(\`\${t}.\${rawBody}\`).digest('hex')
  const a = Buffer.from(expected)
  const b = Buffer.from(parts.v1 ?? '')
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}`

const ERROR_CODES: Array<[string, string, string]> = [
  ['401', 'invalid_api_key · api_key_revoked', 'Chave errada, revogada ou expirada.'],
  ['403', 'insufficient_scope', 'A chave não tem o escopo da rota.'],
  ['409', 'no_availability · stop_sell · closed_to_arrival', 'Inventário ou restrição de venda.'],
  ['422', 'min_los · occupancy_exceeded · idempotency_key_reused', 'Regra de negócio.'],
  ['429', 'rate_limited', 'Limite por minuto. Respeite Retry-After.'],
]

function MethodBadge({ method }: { method: DocOperation['method'] }) {
  return (
    <span
      className={cn(
        'inline-flex min-w-[52px] justify-center rounded-full px-2.5 py-0.5 font-mono text-[11px] uppercase',
        method === 'get' ? 'bg-sage-50 text-sage-700 dark:bg-sage-900/40 dark:text-sage-200' : 'bg-clay-50 text-clay-700 dark:bg-clay-900/30 dark:text-clay-200',
      )}
    >
      {method}
    </span>
  )
}

function typeOf(p: DocOperation['parameters'][number]): string {
  const s = p.schema ?? {}
  if (s.enum) return s.enum.join(' | ')
  const t = Array.isArray(s.type) ? s.type.join(' | ') : (s.type ?? 'string')
  return s.format ? `${t} (${s.format})` : t
}

export function DocsPanel() {
  const { tt } = useTheme()
  const serverUrl = `${appUrl()}/api/v1`
  const spec = useMemo(() => buildOpenApiSpec(serverUrl), [serverUrl])
  const operations = useMemo(() => listOperations(spec), [spec])

  return (
    <div className="grid gap-8 lg:grid-cols-[220px_minmax(0,1fr)]">
      <nav className="hidden lg:block" aria-label={tt('dev.docs.toc', 'Sumário')}>
        <div className="sticky top-24 space-y-4 text-sm">
          <div>
            <p className="mono-label mb-2">{tt('dev.docs.guide', 'Guia')}</p>
            <ul className="space-y-1.5">
              {[
                ['auth', tt('dev.docs.auth', 'Autenticação')],
                ['errors', tt('dev.docs.errors', 'Erros e limites')],
                ['pagination', tt('dev.docs.pagination', 'Paginação')],
                ['idempotency', tt('dev.docs.idempotency', 'Idempotência')],
                ['webhooks', tt('dev.docs.webhooks', 'Webhooks')],
              ].map(([id, label]) => (
                <li key={id}>
                  <a href={`#doc-${id}`} className="text-ink-400 hover:text-ink-700 transition-colors">{label}</a>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className="mono-label mb-2">{tt('dev.docs.endpoints', 'Endpoints')}</p>
            <ul className="space-y-1.5">
              {operations.map((op) => (
                <li key={op.operationId}>
                  <a href={`#op-${op.operationId}`} className="flex items-center gap-2 text-ink-400 hover:text-ink-700 transition-colors">
                    <span className="w-9 font-mono text-[10px] uppercase">{op.method}</span>
                    <span className="font-mono text-[12px] truncate">{op.path}</span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </nav>

      <div className="min-w-0 space-y-6">
        <section className="card-luxury p-5 space-y-3">
          <p className="kicker">{tt('dev.docs.base', 'URL base')}</p>
          <div className="flex flex-wrap items-center gap-3">
            <code className="font-mono text-sm text-ink-700 break-all">{serverUrl}</code>
            <CopyButton value={serverUrl} />
            <a href="/api/v1/openapi.json" target="_blank" rel="noreferrer" className="cc-btn-ghost !py-1.5 !px-3 !text-xs">
              <FileJson size={13} strokeWidth={1.5} />
              openapi.json
              <ExternalLink size={12} strokeWidth={1.5} />
            </a>
          </div>
          <p className="text-sm text-ink-400">
            {tt('dev.docs.baseLede', 'JSON sobre HTTPS, versão')} <span className="font-mono">{String((spec.info as { version: string }).version)}</span>.{' '}
            {tt('dev.docs.serverOnly', 'Chame só do seu servidor: a chave nunca deve ir para navegador ou app.')}
          </p>
        </section>

        <section id="doc-auth" className="card-luxury p-5 space-y-3 scroll-mt-24">
          <h3 className="font-display text-xl text-ink-700 flex items-center gap-2">
            <Lock size={16} strokeWidth={1.5} className="text-sage-500" />
            {tt('dev.docs.auth', 'Autenticação')}
          </h3>
          <p className="text-sm text-ink-500">
            {tt('dev.docs.authBody', 'Envie a chave no header Authorization. Chaves mh_live_ gravam dados reais. Chaves mh_test_ leem os dados do hotel e simulam escrita: o POST valida, precifica e devolve livemode=false, sem gravar nem disparar webhooks.')}
          </p>
          <CodeBlock code={`curl "${serverUrl}/rooms" \\\n  -H "Authorization: Bearer $MOBIUS_API_KEY"`} />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <tbody>
                {API_SCOPES.map((s) => (
                  <tr key={s.id} className="border-t border-bone-200/70 dark:border-white/5">
                    <td className="py-2 pr-4 font-mono text-[12px] text-ink-700 whitespace-nowrap">{s.id}</td>
                    <td className="py-2 text-ink-500">{s.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section id="doc-errors" className="card-luxury p-5 space-y-3 scroll-mt-24">
          <h3 className="font-display text-xl text-ink-700">{tt('dev.docs.errors', 'Erros e limites')}</h3>
          <p className="text-sm text-ink-500">
            {tt('dev.docs.errorsBody', 'Todo erro tem o mesmo envelope. Guarde o request_id para suporte. Cada resposta traz X-RateLimit-Limit, X-RateLimit-Remaining e X-RateLimit-Reset.')}
          </p>
          <JsonBlock
            value={{ error: { type: 'conflict_error', code: 'no_availability', message: 'Sem disponibilidade de DLX em 2026-12-11.', param: 'check_in', request_id: 'req_5f0c2a9b7d1e4c3a8b6f9e21' } }}
          />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <tbody>
                {ERROR_CODES.map(([status, codes, desc]) => (
                  <tr key={status} className="border-t border-bone-200/70 dark:border-white/5">
                    <td className="py-2 pr-4 font-mono text-[12px] text-ink-700">{status}</td>
                    <td className="py-2 pr-4 font-mono text-[12px] text-ink-500">{codes}</td>
                    <td className="py-2 text-ink-400">{desc}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section id="doc-pagination" className="card-luxury p-5 space-y-3 scroll-mt-24">
          <h3 className="font-display text-xl text-ink-700">{tt('dev.docs.pagination', 'Paginação')}</h3>
          <p className="text-sm text-ink-500">
            {tt('dev.docs.paginationBody', 'Listas devolvem has_more e next_cursor. Repita a chamada com cursor=next_cursor até has_more ser false. limit vai de 1 a 100.')}
          </p>
          <CodeBlock code={`curl "${serverUrl}/reservations?limit=50&cursor=$NEXT_CURSOR" \\\n  -H "Authorization: Bearer $MOBIUS_API_KEY"`} />
        </section>

        <section id="doc-idempotency" className="card-luxury p-5 space-y-3 scroll-mt-24">
          <h3 className="font-display text-xl text-ink-700">{tt('dev.docs.idempotency', 'Idempotência')}</h3>
          <p className="text-sm text-ink-500">
            {tt('dev.docs.idempotencyBody', 'POST exige Idempotency-Key. Repetir a chave com o mesmo corpo devolve a resposta original e o header Idempotent-Replayed: true por 24 horas. A mesma chave com outro corpo responde 422 idempotency_key_reused.')}
          </p>
        </section>

        <section id="doc-webhooks" className="card-luxury p-5 space-y-4 scroll-mt-24">
          <h3 className="font-display text-xl text-ink-700">{tt('dev.docs.webhooks', 'Webhooks')}</h3>
          <p className="text-sm text-ink-500">
            {tt('dev.docs.webhooksBody', 'Cada evento chega como POST JSON. Responda 2xx em até 10 segundos; qualquer outra resposta gera nova tentativa com espera exponencial (1, 2, 4, 8 minutos… até 12 horas), no máximo 12 tentativas. Use o id do evento para ignorar duplicatas.')}
          </p>
          <div className="rounded-[12px] glass-subtle px-3 py-2 font-mono text-[12px] text-ink-500">
            {SIGNATURE_HEADER}: t=1764518400,v1=5257a869e7ecebeda32affa62cdca3fa51cad7e77a0e56ff536d0ce8e108d8bd
          </div>
          <p className="text-sm text-ink-500">
            {tt('dev.docs.verifyBody', 'Valide a assinatura com o corpo bruto, antes de converter o JSON:')}
          </p>
          <CodeBlock code={VERIFY_SNIPPET} />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left">
                  <th className="mono-label py-2 pr-4 font-normal">{tt('dev.docs.event', 'Evento')}</th>
                  <th className="mono-label py-2 font-normal">{tt('dev.docs.when', 'Quando')}</th>
                </tr>
              </thead>
              <tbody>
                {WEBHOOK_EVENTS.map((e) => (
                  <tr key={e.type} className="border-t border-bone-200/70 dark:border-white/5">
                    <td className="py-2 pr-4 font-mono text-[12px] text-ink-700 whitespace-nowrap">{e.type}</td>
                    <td className="py-2 text-ink-500">{e.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {operations.map((op) => (
          <section key={op.operationId} id={`op-${op.operationId}`} className="card-luxury p-5 space-y-4 scroll-mt-24">
            <div className="flex flex-wrap items-center gap-3">
              <MethodBadge method={op.method} />
              <code className="font-mono text-sm text-ink-700">{op.path}</code>
              {op.scope ? <span className="ml-auto cc-badge-meta">{op.scope}</span> : null}
            </div>
            <div>
              <h3 className="font-display text-xl text-ink-700">{op.summary}</h3>
              {op.description ? <p className="mt-1 text-sm text-ink-500">{op.description}</p> : null}
            </div>

            {op.parameters.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left">
                      <th className="mono-label py-2 pr-4 font-normal">{tt('dev.docs.param', 'Parâmetro')}</th>
                      <th className="mono-label py-2 pr-4 font-normal">{tt('dev.docs.type', 'Tipo')}</th>
                      <th className="mono-label py-2 font-normal">{tt('dev.docs.desc', 'Descrição')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {op.parameters.map((p) => (
                      <tr key={`${p.in}-${p.name}`} className="border-t border-bone-200/70 dark:border-white/5 align-top">
                        <td className="py-2 pr-4 whitespace-nowrap">
                          <span className="font-mono text-[12px] text-ink-700">{p.name}</span>
                          <span className="ml-2 text-[11px] text-ink-300">{p.in}</span>
                          {p.required ? <span className="ml-2 text-[11px] text-clay-500">{tt('dev.docs.required', 'obrigatório')}</span> : null}
                        </td>
                        <td className="py-2 pr-4 font-mono text-[11px] text-ink-400">{typeOf(p)}</td>
                        <td className="py-2 text-ink-500">{p.description ?? ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}

            <div className="space-y-2">
              <p className="mono-label">{tt('dev.docs.example', 'Exemplo')}</p>
              <CodeBlock code={curlExample(op, serverUrl)} />
            </div>

            {op.responseExample !== undefined ? (
              <details className="group">
                <summary className="cursor-pointer list-none mono-label hover:text-ink-700">
                  {tt('dev.docs.response', 'Resposta')} {op.responseStatus}
                  {op.errorStatuses.length ? <span className="text-ink-300"> · {tt('dev.docs.errorsShort', 'erros')} {op.errorStatuses.join(', ')}</span> : null}
                </summary>
                <div className="mt-2">
                  <JsonBlock value={op.responseExample} maxHeight="max-h-96" />
                </div>
              </details>
            ) : null}
          </section>
        ))}
      </div>
    </div>
  )
}
