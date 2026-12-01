/**
 * Documentos de demonstração (DANFSE / DANFE NFC-e e XML) para notas
 * emitidas em modo simulado. Sempre carimbados "sem valor fiscal".
 * Notas reais vêm do emissor (proxy em /api/fiscal/invoices/[id]/document).
 */
import 'server-only'
import type { InvoiceForProvider, IssuerProfile } from './providers/base'

function esc(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function brl(n: number): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(n) || 0)
}

function fmtDoc(type: string | null, raw: string | null): string {
  const d = (raw ?? '').replace(/\D/g, '')
  if (type === 'cpf' && d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`
  if (type === 'cnpj' && d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`
  return raw ?? '—'
}

export function renderInvoiceHtml(inv: InvoiceForProvider, issuer: IssuerProfile, simulated: boolean): string {
  const isNfse = inv.docType === 'nfse'
  const title = isNfse ? 'Nota Fiscal de Serviço Eletrônica — NFS-e' : 'Documento Auxiliar da NFC-e'
  const issuedAt = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }).format(
    new Date(inv.createdAt),
  )
  const rows = inv.items
    .map(
      (it) => `<tr><td>${esc(it.description)}</td><td class="r">${esc(it.quantity)}</td><td class="r">${brl(it.unit_price)}</td><td class="r">${brl(it.total)}</td></tr>`,
    )
    .join('')
  const stamp = simulated
    ? `<div class="stamp">Documento de demonstração · sem valor fiscal · conecte um emissor em Integrações</div>`
    : ''
  const key = inv.accessKey ? inv.accessKey.replace(/(\d{4})/g, '$1 ').trim() : ''
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(isNfse ? 'NFS-e' : 'NFC-e')} ${esc(inv.nfNumber ?? '')}</title>
<style>
  :root { --ink:#1C1C17; --muted:#6B6A63; --rule:#E4DED3; --bone:#FBF9F5; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bone); color:var(--ink); font:14px/1.5 -apple-system,BlinkMacSystemFont,"Inter","Segoe UI",sans-serif; }
  main { max-width:820px; margin:24px auto; background:#fff; border:1px solid var(--rule); border-radius:14px; padding:32px; }
  h1 { font:500 22px/1.2 Georgia,"Fraunces",serif; margin:0 0 4px; letter-spacing:-.01em; }
  .kicker { font-size:11px; letter-spacing:.14em; text-transform:uppercase; color:var(--muted); }
  .mono { font-family:"IBM Plex Mono",ui-monospace,monospace; font-size:12px; }
  .grid { display:grid; grid-template-columns:1fr 1fr; gap:16px; margin:20px 0; }
  .box { border:1px solid var(--rule); border-radius:12px; padding:14px; }
  table { width:100%; border-collapse:collapse; margin-top:12px; }
  th, td { text-align:left; padding:8px 6px; border-bottom:1px solid var(--rule); }
  th { font-size:11px; letter-spacing:.08em; text-transform:uppercase; color:var(--muted); font-weight:500; }
  .r { text-align:right; }
  .total { font:500 20px Georgia,"Fraunces",serif; }
  .stamp { margin-bottom:20px; padding:10px 14px; border:1px dashed #C17C74; color:#8A4B44; border-radius:10px; font-size:12px; letter-spacing:.04em; text-transform:uppercase; }
  .desc { white-space:pre-wrap; }
  @media print { body { background:#fff; } main { border:0; margin:0; } }
</style></head>
<body><main>
${stamp}
<p class="kicker">${esc(title)}</p>
<h1>Nº ${esc(inv.nfNumber ?? 'pendente')}${inv.issRetained ? ' · ISS retido' : ''}</h1>
<p class="mono">Emissão ${esc(issuedAt)} · Série ${esc(isNfse ? issuer.nfseSeries : issuer.nfceSeries)}${inv.externalId ? ` · Ref ${esc(inv.ref)}` : ''}</p>
${key ? `<p class="mono">Chave de acesso ${esc(key)}</p>` : ''}
<div class="grid">
  <div class="box"><p class="kicker">${isNfse ? 'Prestador' : 'Emitente'}</p>
    <strong>${esc(issuer.legalName ?? '—')}</strong><br>
    <span class="mono">CNPJ ${esc(fmtDoc('cnpj', issuer.cnpj))}</span><br>
    <span class="mono">${isNfse ? `IM ${esc(issuer.inscricaoMunicipal ?? '—')}` : `IE ${esc(issuer.inscricaoEstadual ?? '—')}`} · IBGE ${esc(issuer.municipioIbge ?? '—')}</span>
  </div>
  <div class="box"><p class="kicker">${isNfse ? 'Tomador' : 'Consumidor'}</p>
    <strong>${esc(inv.customer.name ?? 'Consumidor final')}</strong><br>
    <span class="mono">${esc((inv.customer.docType ?? '').toUpperCase())} ${esc(fmtDoc(inv.customer.docType, inv.customer.docNumber))}</span><br>
    <span class="mono">${esc(inv.customer.email ?? '')}</span>
  </div>
</div>
${isNfse ? `<p class="kicker">Discriminação dos serviços</p><p class="desc">${esc(inv.description.replace(/ \| /g, '\n'))}</p>` : ''}
<table><thead><tr><th>Item</th><th class="r">Qtd</th><th class="r">Unitário</th><th class="r">Total</th></tr></thead><tbody>${rows}</tbody></table>
<div class="grid">
  <div class="box">${
    isNfse
      ? `<p class="kicker">Tributos</p><span class="mono">Item LC 116 ${esc(issuer.serviceListItem)} · CNAE ${esc(issuer.cnae ?? '—')}</span><br>
         <span class="mono">Base ISS ${brl(inv.serviceAmount)} · Alíquota ${esc(inv.issRate)}% · ISS ${brl(inv.issAmount)}${inv.issRetained ? ' (retido)' : ''}</span>`
      : `<p class="kicker">Tributos</p><span class="mono">CFOP ${esc(issuer.nfceCfop)} · CST/CSOSN ${esc(issuer.nfceIcmsCst)}</span>`
  }</div>
  <div class="box r"><p class="kicker">Valor total</p><span class="total">${brl(isNfse ? inv.serviceAmount : inv.totalAmount)}</span></div>
</div>
</main></body></html>`
}

export function renderInvoiceXml(inv: InvoiceForProvider, issuer: IssuerProfile, simulated: boolean): string {
  const items = inv.items
    .map(
      (it, i) =>
        `    <Item n="${i + 1}"><Descricao>${esc(it.description)}</Descricao><Quantidade>${esc(it.quantity)}</Quantidade><ValorUnitario>${Number(it.unit_price).toFixed(2)}</ValorUnitario><ValorTotal>${Number(it.total).toFixed(2)}</ValorTotal>${it.ncm ? `<NCM>${esc(it.ncm)}</NCM>` : ''}</Item>`,
    )
    .join('\n')
  const root = inv.docType === 'nfse' ? 'CompNfse' : 'nfeProc'
  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- ${simulated ? 'DOCUMENTO DE DEMONSTRAÇÃO — SEM VALOR FISCAL. Gerado pelo Mobius Hotel sem emissor conectado.' : 'Cópia do documento fiscal.'} -->
<${root} ambiente="${simulated ? 'demonstracao' : 'producao'}">
  <Numero>${esc(inv.nfNumber ?? '')}</Numero>
  <Referencia>${esc(inv.ref)}</Referencia>
  <DataEmissao>${esc(inv.createdAt)}</DataEmissao>
  ${inv.accessKey ? `<ChaveAcesso>${esc(inv.accessKey)}</ChaveAcesso>` : ''}
  <Prestador><Cnpj>${esc(issuer.cnpj)}</Cnpj><RazaoSocial>${esc(issuer.legalName ?? '')}</RazaoSocial><InscricaoMunicipal>${esc(issuer.inscricaoMunicipal ?? '')}</InscricaoMunicipal><CodigoMunicipio>${esc(issuer.municipioIbge ?? '')}</CodigoMunicipio></Prestador>
  <Tomador><Documento tipo="${esc(inv.customer.docType ?? '')}">${esc(inv.customer.docNumber ?? '')}</Documento><Nome>${esc(inv.customer.name ?? '')}</Nome><Email>${esc(inv.customer.email ?? '')}</Email></Tomador>
  <Servico>
    <ItemListaServico>${esc(issuer.serviceListItem)}</ItemListaServico>
    <CodigoCnae>${esc(issuer.cnae ?? '')}</CodigoCnae>
    <Discriminacao>${esc(inv.description)}</Discriminacao>
    <ValorServicos>${Number(inv.serviceAmount || inv.totalAmount).toFixed(2)}</ValorServicos>
    <Aliquota>${Number(inv.issRate || 0).toFixed(2)}</Aliquota>
    <ValorIss>${Number(inv.issAmount || 0).toFixed(2)}</ValorIss>
    <IssRetido>${inv.issRetained ? 1 : 2}</IssRetido>
    ${inv.docType === 'nfse' && inv.nfseStandard === 'nacional' ? `<cTribNac>${esc(issuer.codigoTributacaoNacional ?? '')}</cTribNac><cNBS>${esc(issuer.nbsCode ?? '')}</cNBS>` : ''}
  </Servico>${
    inv.ibsCbs
      ? `
  <IBSCBS destacado="${inv.ibsCbs.destacar ? 'sim' : 'informativo'}" fase="${esc(inv.ibsCbs.phase)}">
    <CST>${esc(inv.ibsCbs.cst)}</CST><cClassTrib>${esc(inv.ibsCbs.cclasstrib)}</cClassTrib>${issuer.ibsCbsIndOp ? `<cIndOp>${esc(issuer.ibsCbsIndOp)}</cIndOp>` : ''}
    <vBC>${inv.ibsCbs.base.toFixed(2)}</vBC>
    <gIBSUF><pIBSUF>${inv.ibsCbs.ibs_uf.rate}</pIBSUF><pRedAliq>${inv.ibsCbs.reduction_pct}</pRedAliq><vIBSUF>${inv.ibsCbs.ibs_uf.amount.toFixed(2)}</vIBSUF></gIBSUF>
    <gIBSMun><pIBSMun>${inv.ibsCbs.ibs_mun.rate}</pIBSMun><pRedAliq>${inv.ibsCbs.reduction_pct}</pRedAliq><vIBSMun>${inv.ibsCbs.ibs_mun.amount.toFixed(2)}</vIBSMun></gIBSMun>
    <gCBS><pCBS>${inv.ibsCbs.cbs.rate}</pCBS><pRedAliq>${inv.ibsCbs.reduction_pct}</pRedAliq><vCBS>${inv.ibsCbs.cbs.amount.toFixed(2)}</vCBS></gCBS>
  </IBSCBS>`
      : ''
  }
  <Itens>
${items}
  </Itens>
  <ValorTotal>${Number(inv.totalAmount).toFixed(2)}</ValorTotal>
</${root}>
`
}
