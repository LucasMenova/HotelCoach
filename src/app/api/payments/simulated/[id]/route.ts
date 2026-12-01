/**
 * GET /api/payments/simulated/[id] — "checkout" de demonstração (público).
 *
 * Link que o hóspede recebe quando o hotel ainda não conectou um provedor
 * de pagamento. Só leitura: mostra valor, descrição e estado e deixa claro
 * que nada será cobrado. Quem confirma é o gerente, em /manager/payments.
 * Só responde para cobranças com simulated = true.
 */
import { getServiceClient } from '@/lib/supabase'
import { PAYMENT_METHOD_LABEL, PAYMENT_STATUS_LABEL, formatBRL, type PaymentStatus } from '@/lib/integrations/payments/types'

export const dynamic = 'force-dynamic'

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

function page(title: string, inner: string, status = 200) {
  const html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,500&family=Inter:wght@400;500&family=IBM+Plex+Mono&display=swap" rel="stylesheet">
<style>
:root{--bg:#F7F3EC;--ink:#14302F;--muted:#5B6F6D;--rule:rgba(20,48,47,.12);--glass:rgba(255,255,255,.62);--accent:#1F5C5E;--warn:#7A4F12;--warn-bg:#F6E7C8}
@media (prefers-color-scheme:dark){:root{--bg:#0E1D1D;--ink:#EEE8DD;--muted:#9FB2AF;--rule:rgba(238,232,221,.12);--glass:rgba(20,40,40,.6);--accent:#86AFA8;--warn:#F6E7C8;--warn-bg:rgba(183,121,31,.25)}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px 16px;background:radial-gradient(1200px 600px at 80% -10%,rgba(31,92,94,.18),transparent 60%),var(--bg);color:var(--ink);font:15px/1.5 Inter,system-ui,sans-serif}
.card{width:100%;max-width:440px;background:var(--glass);backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);border:1px solid var(--rule);border-radius:28px;padding:28px;box-shadow:0 30px 80px -40px rgba(20,48,47,.45)}
.kicker{font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--muted)}
h1{font-family:Fraunces,serif;font-weight:400;font-size:40px;letter-spacing:-.02em;line-height:1.05;margin:10px 0 4px}
.desc{color:var(--muted);margin:0 0 20px}
.row{display:flex;justify-content:space-between;gap:12px;padding:10px 0;border-top:1px solid var(--rule);font-size:14px}
.mono{font-family:'IBM Plex Mono',monospace;font-size:12px;letter-spacing:.04em}
.banner{margin-top:20px;padding:12px 14px;border-radius:14px;background:var(--warn-bg);color:var(--warn);font-size:13px}
.seal{display:inline-block;margin-top:18px;padding:6px 12px;border-radius:999px;border:1px solid var(--rule);font-size:12px;color:var(--accent)}
</style></head><body><main class="card">${inner}</main></body></html>`
  return new Response(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })
}

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  let svc: ReturnType<typeof getServiceClient>
  try {
    svc = getServiceClient()
  } catch {
    return page('Indisponível', '<p class="kicker">Pagamento</p><h1>Indisponível.</h1><p class="desc">Tente de novo em um momento.</p>', 503)
  }
  const { data: pay } = await svc
    .from('payments')
    .select('id, property_id, amount, method, status, description, customer_name, expires_at, simulated, authorize_only')
    .eq('id', params.id)
    .maybeSingle()
  if (!pay || pay.simulated !== true) {
    return page('Cobrança não encontrada', '<p class="kicker">Pagamento</p><h1>Cobrança não encontrada.</h1><p class="desc">Confira o link com o hotel.</p>', 404)
  }
  const { data: prop } = await svc.from('properties').select('name').eq('id', pay.property_id).maybeSingle()
  const status = pay.status as PaymentStatus
  const firstName = String(pay.customer_name ?? '').split(' ')[0]
  const expires = pay.expires_at
    ? new Date(pay.expires_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })
    : null

  const inner = `
  <p class="kicker">${esc(prop?.name ?? 'Hotel')} · ${pay.authorize_only ? 'caução' : 'pagamento'}</p>
  <h1>${esc(formatBRL(pay.amount))}</h1>
  <p class="desc">${esc(pay.description ?? '')}${firstName ? ` · ${esc(firstName)}` : ''}</p>
  <div class="row"><span>Situação</span><strong>${esc(PAYMENT_STATUS_LABEL[status] ?? status)}</strong></div>
  <div class="row"><span>Forma</span><span>${esc(PAYMENT_METHOD_LABEL[pay.method] ?? pay.method)}</span></div>
  ${expires ? `<div class="row"><span>Válido até</span><span class="mono">${esc(expires)}</span></div>` : ''}
  <div class="row"><span>Código</span><span class="mono">${esc(pay.id)}</span></div>
  <p class="banner">Modo demonstração. Nenhum valor será cobrado. O hotel ainda não conectou um provedor de pagamento e confirma esta cobrança manualmente.</p>
  <span class="seal">SIMULADO · Mobius Hotel</span>`
  return page(`${formatBRL(pay.amount)} · demonstração`, inner)
}
