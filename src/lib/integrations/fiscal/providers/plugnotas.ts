/**
 * PlugNotas (TecnoSpeed) — https://docs.plugnotas.com.br (spec OpenAPI api.json).
 *   Base:  produção https://api.plugnotas.com.br · sandbox https://api.sandbox.plugnotas.com.br
 *   Auth:  header x-api-key.
 *   NFS-e: POST /nfse  [ { idIntegracao, prestador, tomador, servico[] } ] → { documents[{id}], protocol }
 *          GET /nfse/consultar/{idIntegracao}/{cnpj} → [{ situacao: PROCESSANDO|CONCLUIDO|REJEITADO|CANCELADO, … }]
 *          POST /nfse/cancelar/{idNota} { motivo } (assíncrono) · GET /nfse/pdf/{id} · GET /nfse/xml/{id}
 *   NFC-e: POST /nfce  [ { idIntegracao, natureza, emitente, itens[], pagamentos[] } ]
 *          GET /nfce/{cnpj}/{idIntegracao}/resumo · POST /nfce/{idNota}/cancelamento { justificativa }
 *          GET /nfce/{idNota}/pdf · GET /nfce/{idNota}/xml
 *   Webhook: POST /webhook { url, method, headers }
 *
 *   NFS-e Nacional / reforma (migration 125): a PlugNotas usa o mesmo POST /nfse
 *   e roteia para o padrão nacional conforme o cadastro da cidade. A TecnoSpeed
 *   anuncia suporte ao leiaute RTC (NT 004) e mudanças no JSON:
 *   https://blog.tecnospeed.com.br/nfs-e-nacional-com-ibs-e-cbs-2/ ·
 *   https://blog.tecnospeed.com.br/prazos-ibs-e-cbs-na-nfse/
 *   A referência pública dos campos não estava acessível em 01/12/2026: os nomes
 *   `codigoTributacaoNacional`, `nbs` e o bloco `ibsCbs` abaixo são PROVISÓRIOS e
 *   só são enviados no padrão nacional / com IBS/CBS ativo. Validar no sandbox
 *   (api.sandbox.plugnotas.com.br) antes de usar em produção.
 */
import 'server-only'
import {
  digits,
  errorText,
  http,
  httpBinary,
  nfceLines,
  nfcePayments,
  round2,
  type DocumentResult,
  type FiscalProviderAdapter,
  type InvoiceForProvider,
  type IssuerProfile,
  type ProviderCredentials,
  type ProviderResult,
} from './base'

function baseUrl(cred: ProviderCredentials): string {
  return cred.mode === 'live' ? 'https://api.plugnotas.com.br' : 'https://api.sandbox.plugnotas.com.br'
}

function headers(cred: ProviderCredentials): Record<string, string> {
  return { 'x-api-key': cred.secrets.api_key ?? '', 'Content-Type': 'application/json', Accept: 'application/json' }
}

function nfsePayload(inv: InvoiceForProvider, issuer: IssuerProfile) {
  const c = inv.customer
  const tomador: Record<string, unknown> = {}
  if (c.docType === 'cpf' || c.docType === 'cnpj') tomador.cpfCnpj = digits(c.docNumber)
  if (c.docType === 'foreign' && c.docNumber) tomador.codigoEstrangeiro = c.docNumber
  if (c.name) tomador.razaoSocial = c.name.slice(0, 115)
  if (c.email) tomador.email = c.email
  const a = c.address
  if (a?.logradouro && a.cep && a.codigo_municipio && a.uf && c.docType !== 'foreign') {
    tomador.endereco = {
      logradouro: a.logradouro,
      numero: a.numero || 'S/N',
      complemento: a.complemento || undefined,
      bairro: a.bairro || 'Centro',
      cep: digits(a.cep),
      codigoCidade: a.codigo_municipio,
      descricaoCidade: a.cidade || undefined,
      estado: a.uf.toUpperCase(),
    }
  }

  return [
    {
      idIntegracao: inv.ref,
      prestador: { cpfCnpj: digits(issuer.cnpj) },
      tomador,
      servico: [
        {
          codigo: issuer.serviceListItem,
          ...(issuer.municipalTaxCode ? { codigoTributacao: issuer.municipalTaxCode } : {}),
          discriminacao: inv.description.slice(0, 2000),
          ...(issuer.cnae ? { cnae: digits(issuer.cnae) } : {}),
          ...(issuer.municipioIbge ? { codigoCidadeIncidencia: issuer.municipioIbge } : {}),
          iss: {
            // 6 = Tributável dentro do município · 1 = Exigível
            tipoTributacao: 6,
            exigibilidade: 1,
            retido: inv.issRetained,
            aliquota: inv.issRate,
          },
          valor: { servico: round2(inv.serviceAmount) },
          ...reformaNfse(inv, issuer),
        },
      ],
    },
  ]
}

/** Campos do padrão nacional/IBS-CBS — nomes provisórios (ver cabeçalho). */
function reformaNfse(inv: InvoiceForProvider, issuer: IssuerProfile): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (inv.nfseStandard === 'nacional') {
    if (issuer.codigoTributacaoNacional) out.codigoTributacaoNacional = issuer.codigoTributacaoNacional
    if (issuer.nbsCode) out.nbs = digits(issuer.nbsCode)
  }
  const r = inv.ibsCbs
  if (r && r.send) {
    out.ibsCbs = {
      cst: r.cst,
      cClassTrib: r.cclasstrib,
      ...(issuer.ibsCbsIndOp ? { cIndOp: issuer.ibsCbsIndOp } : {}),
    }
  }
  return out
}

function nfcePayload(inv: InvoiceForProvider, issuer: IssuerProfile) {
  const cst = issuer.nfceIcmsCst || (issuer.simples ? '102' : '00')
  const itens = nfceLines(inv).map(({ item, index, gross, discount, other }) => {
    const qty = Number(item.quantity) || 1
    const unit = round2(Number(item.unit_price) || gross / qty)
    const normal = cst === '00'
    const icmsBase = round2(gross - discount + other)
    const ibs = inv.ibsCbs && inv.ibsCbs.send ? inv.ibsCbs : null
    return {
      codigo: (item.code ?? String(index)).slice(0, 60),
      descricao: item.description.slice(0, 120),
      ncm: item.ncm ?? '21069090',
      cfop: item.cfop ?? issuer.nfceCfop,
      quantidade: { comercial: qty, tributavel: qty },
      unidade: { comercial: 'UN', tributavel: 'UN' },
      valorUnitario: { comercial: unit, tributavel: unit },
      valor: gross,
      ...(discount ? { valorDesconto: discount } : {}),
      ...(other ? { valorOutros: other } : {}),
      tributos: normal
        ? {
            icms: {
              origem: '0',
              cst: '00',
              baseCalculo: { modalidadeDeterminacao: 3, valor: icmsBase },
              aliquota: issuer.nfceIcmsRate,
              valor: round2((icmsBase * issuer.nfceIcmsRate) / 100),
            },
            pis: { cst: '99', baseCalculo: { valor: 0, quantidade: 0 }, aliquota: 0, valor: 0 },
            cofins: { cst: '07', baseCalculo: { valor: 0 }, aliquota: 0, valor: 0 },
          }
        : { icms: { origem: '0', cst }, pis: { cst: '08' }, cofins: { cst: '08' } },
      // Grupo IBS/CBS do item — nomes provisórios (ver cabeçalho).
      ...(ibs
        ? {
            ibsCbs: {
              cst: ibs.cst,
              cClassTrib: ibs.cclasstrib,
              baseCalculo: icmsBase,
              cbs: { aliquota: ibs.cbs.rate, percentualReducao: ibs.reduction_pct, valor: round2((icmsBase * ibs.cbs.effective_rate) / 100) },
              ibsUf: { aliquota: ibs.ibs_uf.rate, percentualReducao: ibs.reduction_pct, valor: round2((icmsBase * ibs.ibs_uf.effective_rate) / 100) },
              ibsMun: { aliquota: ibs.ibs_mun.rate, percentualReducao: ibs.reduction_pct, valor: round2((icmsBase * ibs.ibs_mun.effective_rate) / 100) },
            },
          }
        : {}),
    }
  })
  const c = inv.customer
  return [
    {
      idIntegracao: inv.ref,
      natureza: 'VENDA',
      emitente: { cpfCnpj: digits(issuer.cnpj) },
      ...(c.docType === 'cpf' || c.docType === 'cnpj' ? { destinatario: { cpfCnpj: digits(c.docNumber) } } : {}),
      itens,
      pagamentos: nfcePayments(inv).map((p) => ({ aVista: true, meio: p.code, valor: p.amount })),
    },
  ]
}

type PlugDoc = Record<string, unknown>

function first(json: unknown): PlugDoc | null {
  if (Array.isArray(json)) return (json[0] as PlugDoc) ?? null
  if (json && typeof json === 'object') return json as PlugDoc
  return null
}

function mapSituacao(doc: PlugDoc, inv: InvoiceForProvider): ProviderResult {
  const s = String(doc.situacao ?? doc.status ?? '').toUpperCase()
  const id = doc.id ? String(doc.id) : inv.externalId
  if (s === 'CONCLUIDO' || s === 'AUTORIZADO' || s === 'AUTORIZADA') {
    return {
      status: 'issued',
      externalId: id,
      nfNumber: doc.numeroNfse ? String(doc.numeroNfse) : doc.numero ? String(doc.numero) : null,
      nfSeries: doc.serie ? String(doc.serie) : null,
      rpsNumber: inv.docType === 'nfse' && doc.numero ? String(doc.numero) : null,
      verificationCode: doc.codigoVerificacao ? String(doc.codigoVerificacao) : null,
      accessKey: doc.chave ? String(doc.chave) : null,
      pdfUrl: typeof doc.pdf === 'string' ? doc.pdf : null,
      xmlUrl: typeof doc.xml === 'string' ? doc.xml : null,
      raw: doc,
    }
  }
  if (s === 'CANCELADO' || s === 'CANCELADA') return { status: 'cancelled', externalId: id, raw: doc }
  if (s.includes('CANCEL')) return { status: 'cancel_processing', externalId: id, raw: doc }
  if (s === 'REJEITADO' || s === 'REJEITADA' || s === 'DENEGADO' || s === 'ERRO') {
    return { status: 'error', externalId: id, errorMessage: String(doc.mensagem ?? 'Nota rejeitada.'), raw: doc }
  }
  return { status: 'processing', externalId: id, raw: doc }
}

export const plugnotasAdapter: FiscalProviderAdapter = {
  id: 'plugnotas',

  async issue(inv, issuer, cred) {
    const url = `${baseUrl(cred)}/${inv.docType === 'nfse' ? 'nfse' : 'nfce'}`
    const body = inv.docType === 'nfse' ? nfsePayload(inv, issuer) : nfcePayload(inv, issuer)
    const res = await http(url, { method: 'POST', headers: headers(cred), body: JSON.stringify(body) })
    if (res.networkError) return { status: 'processing', errorMessage: `${res.networkError} Consultando status.` }
    if (res.status === 401 || res.status === 403) return { status: 'error', errorMessage: 'Chave PlugNotas recusada.' }
    const json = (res.json ?? {}) as Record<string, unknown>
    if (res.status === 409) return plugnotasAdapter.consult(inv, issuer, cred)
    if (res.status >= 200 && res.status < 300) {
      const docs = Array.isArray(json.documents) ? (json.documents as PlugDoc[]) : []
      return { status: 'processing', externalId: docs[0]?.id ? String(docs[0].id) : null, raw: json }
    }
    return { status: 'error', errorMessage: errorText(json, `PlugNotas respondeu HTTP ${res.status}.`), raw: json }
  },

  async consult(inv, issuer, cred) {
    const cnpj = digits(issuer.cnpj)
    const url =
      inv.docType === 'nfse'
        ? `${baseUrl(cred)}/nfse/consultar/${encodeURIComponent(inv.ref)}/${cnpj}`
        : `${baseUrl(cred)}/nfce/${cnpj}/${encodeURIComponent(inv.ref)}/resumo`
    const res = await http(url, { method: 'GET', headers: headers(cred) })
    if (res.networkError) return { status: 'unchanged', errorMessage: res.networkError }
    if (res.status === 404) return { status: 'error', errorMessage: 'Nota não encontrada no emissor. Reenvie.' }
    if (res.status < 200 || res.status >= 300) {
      return { status: 'unchanged', errorMessage: errorText(res.json, `PlugNotas respondeu HTTP ${res.status}.`) }
    }
    const doc = first(res.json)
    if (!doc) return { status: 'unchanged' }
    return mapSituacao(doc, inv)
  },

  async cancel(inv, _issuer, cred, reason) {
    if (!inv.externalId) return { status: 'cancel_failed', errorMessage: 'Nota sem identificador no PlugNotas.' }
    const url =
      inv.docType === 'nfse'
        ? `${baseUrl(cred)}/nfse/cancelar/${encodeURIComponent(inv.externalId)}`
        : `${baseUrl(cred)}/nfce/${encodeURIComponent(inv.externalId)}/cancelamento`
    const body = inv.docType === 'nfse' ? { motivo: reason } : { justificativa: reason }
    const res = await http(url, { method: 'POST', headers: headers(cred), body: JSON.stringify(body) })
    if (res.networkError) return { status: 'cancel_failed', errorMessage: res.networkError }
    if (res.status >= 200 && res.status < 300) return { status: 'cancel_processing', raw: res.json }
    return { status: 'cancel_failed', errorMessage: errorText(res.json, `PlugNotas respondeu HTTP ${res.status}.`), raw: res.json }
  },

  async fetchDocument(inv, _issuer, cred, kind): Promise<DocumentResult> {
    if (!inv.externalId) return { ok: false, error: 'Documento ainda não disponível.' }
    const id = encodeURIComponent(inv.externalId)
    const url =
      inv.docType === 'nfse'
        ? `${baseUrl(cred)}/nfse/${kind}/${id}`
        : `${baseUrl(cred)}/nfce/${id}/${kind}`
    const bin = await httpBinary(url, { headers: { 'x-api-key': cred.secrets.api_key ?? '' } })
    if (!bin.ok) return { ok: false, error: `Emissor respondeu HTTP ${bin.status}.` }
    return {
      ok: true,
      kind: 'body',
      body: bin.body,
      contentType: kind === 'pdf' ? 'application/pdf' : 'application/xml',
      filename: `${inv.docType}-${inv.nfNumber ?? inv.id}.${kind}`,
    }
  },
}
