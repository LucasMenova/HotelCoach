/**
 * Focus NFe — API v2 (https://doc.focusnfe.com.br).
 *   Base:  produção https://api.focusnfe.com.br/v2 · homologação https://homologacao.focusnfe.com.br/v2
 *   Auth:  HTTP Basic, usuário = token, senha vazia.
 *   NFS-e: POST /nfse?ref=REF (assíncrono, 201 processando_autorizacao)
 *          GET /nfse/REF · DELETE /nfse/REF { justificativa 15–255 }
 *   NFC-e: POST /nfce?ref=REF (síncrono: autorizado | erro_autorizacao)
 *          GET /nfce/REF · DELETE /nfce/REF { justificativa } (até 30 min)
 *   Webhook: POST /hooks { cnpj, event: 'nfse' | 'nfce_contingencia' …, url }
 *
 *   NFS-e Nacional (DPS → Sefin Nacional/ADN), migration 125:
 *          POST /nfsen?ref=REF (202 processando_autorizacao) · GET /nfsen/REF
 *          status: processando_autorizacao | autorizado | negado | cancelado | erro_autorizacao
 *          Docs: https://doc.focusnfe.com.br/reference/emitir_dps_nacional
 *                https://doc.focusnfe.com.br/reference/consultar_nfse_nacional
 *          Campos (API → XML da DPS): https://campos.focusnfe.com.br/nfse_nacional/EmissaoDPSXml.html
 *            codigo_tributacao_nacional_iss → cTribNac · codigo_nbs → cNBS ·
 *            tipo_retencao_iss → tpRetISSQN · ibs_cbs_situacao_tributaria → CST ·
 *            ibs_cbs_classificacao_tributaria → cClassTrib · codigo_indicador_operacao → cIndOp ·
 *            finalidade_emissao → finNFSe · consumidor_final → indFinal
 *          Na NFS-e Nacional os VALORES de IBS/CBS são apurados pela Sefin a
 *          partir da classificação; enviamos só CST/cClassTrib/cIndOp.
 *          NÃO confirmados na doc pública (validar no ambiente de homologação):
 *            razao_social_tomador / email_tomador (nome do tomador) e o
 *            cancelamento DELETE /nfsen/REF { justificativa } (assumido igual à NFS-e).
 *
 *   NFC-e com IBS/CBS por item (NT 2025.002-RTC), campos do exemplo do guia
 *   https://focusnfe.com.br/guides/reforma-tributaria/ :
 *            ibs_cbs_situacao_tributaria, ibs_cbs_classificacao_tributaria,
 *            ibs_cbs_base_calculo, cbs_aliquota, cbs_valor, ibs_uf_aliquota,
 *            ibs_uf_valor, ibs_mun_aliquota, ibs_mun_valor, ibs_valor_total;
 *            totais cbs_valor_total, ibs_uf_valor_total, ibs_mun_valor_total,
 *            ibs_valor_total, ibs_cbs_base_calculo.
 *          Redução (pRedAliq): nomes *_percentual_reducao_aliquota inferidos do
 *          padrão da NFS-e — validar em homologação.
 */
import 'server-only'
import {
  digits,
  errorText,
  http,
  httpBinary,
  isoBrasilia,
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
import { splitIbsCbsLines } from '../reforma'

function baseUrl(cred: ProviderCredentials): string {
  return cred.mode === 'live' ? 'https://api.focusnfe.com.br' : 'https://homologacao.focusnfe.com.br'
}

function headers(cred: ProviderCredentials): Record<string, string> {
  const auth = Buffer.from(`${cred.secrets.token ?? ''}:`).toString('base64')
  return { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json', Accept: 'application/json' }
}

function absolute(cred: ProviderCredentials, path: unknown): string | null {
  if (typeof path !== 'string' || !path) return null
  if (/^https?:\/\//.test(path)) return path
  return `${baseUrl(cred)}${path.startsWith('/') ? '' : '/'}${path}`
}

function nfsePayload(inv: InvoiceForProvider, issuer: IssuerProfile) {
  const c = inv.customer
  const tomador: Record<string, unknown> = {}
  if (c.name) tomador.razao_social = c.name.slice(0, 115)
  if (c.docType === 'cpf') tomador.cpf = digits(c.docNumber)
  if (c.docType === 'cnpj') tomador.cnpj = digits(c.docNumber)
  if (c.email) tomador.email = c.email.slice(0, 80)
  const phone = digits(c.phone).replace(/^55(?=\d{10,11}$)/, '')
  if (phone.length >= 10 && phone.length <= 11) tomador.telefone = phone
  const a = c.address
  if (a?.logradouro && a.cep && c.docType !== 'foreign') {
    tomador.endereco = {
      logradouro: a.logradouro.slice(0, 125),
      numero: (a.numero || 'S/N').slice(0, 10),
      ...(a.complemento ? { complemento: a.complemento.slice(0, 60) } : {}),
      bairro: (a.bairro || 'Centro').slice(0, 60),
      ...(a.codigo_municipio ? { codigo_municipio: a.codigo_municipio } : {}),
      ...(a.uf ? { uf: a.uf.toUpperCase().slice(0, 2) } : {}),
      cep: digits(a.cep),
    }
  }

  const servico: Record<string, unknown> = {
    valor_servicos: round2(inv.serviceAmount),
    iss_retido: inv.issRetained,
    item_lista_servico: issuer.serviceListItem,
    discriminacao: inv.description.replace(/ \| /g, '\n').slice(0, 2000),
    codigo_municipio: issuer.municipioIbge ?? undefined,
    aliquota: inv.issRate,
  }
  if (issuer.municipalTaxCode) servico.codigo_tributario_municipio = issuer.municipalTaxCode
  if (issuer.cnae) servico.codigo_cnae = digits(issuer.cnae)
  if (!issuer.simples) servico.valor_iss = round2(inv.issAmount)
  if (inv.issRetained) servico.valor_iss_retido = round2(inv.issAmount)

  return {
    data_emissao: isoBrasilia(),
    natureza_operacao: '1',
    optante_simples_nacional: issuer.simples,
    ...(issuer.regimeEspecial ? { regime_especial_tributacao: issuer.regimeEspecial } : {}),
    prestador: {
      cnpj: digits(issuer.cnpj),
      inscricao_municipal: digits(issuer.inscricaoMunicipal) || undefined,
      codigo_municipio: issuer.municipioIbge ?? undefined,
    },
    tomador,
    servico,
  }
}

/** opSimpNac da DPS: 1 não optante · 2 MEI · 3 ME/EPP. */
function opcaoSimples(regime: string): string {
  if (regime === 'mei') return '2'
  if (regime === 'simples_nacional') return '3'
  return '1'
}

export function nfsenPayload(inv: InvoiceForProvider, issuer: IssuerProfile) {
  const c = inv.customer
  const now = isoBrasilia()
  const body: Record<string, unknown> = {
    data_emissao: now,
    data_competencia: now.slice(0, 10),
    codigo_municipio_emissora: issuer.municipioIbge ? Number(issuer.municipioIbge) : undefined,
    cnpj_prestador: digits(issuer.cnpj),
    codigo_opcao_simples_nacional: opcaoSimples(issuer.taxRegime),
    regime_especial_tributacao: issuer.regimeEspecial ?? '0',
    // Hospedagem: ISS e IBS/CBS devidos no local do imóvel.
    codigo_municipio_prestacao: issuer.municipioIbge ?? undefined,
    codigo_tributacao_nacional_iss: issuer.codigoTributacaoNacional ?? '090101',
    descricao_servico: inv.description.replace(/ \| /g, '\n').slice(0, 2000),
    valor_servico: round2(inv.serviceAmount),
    // tribISSQN 1 = operação tributável · tpRetISSQN 1 = não retido, 2 = retido pelo tomador
    tributacao_iss: 1,
    tipo_retencao_iss: inv.issRetained ? 2 : 1,
  }
  const im = digits(issuer.inscricaoMunicipal)
  if (im) body.inscricao_municipal_prestador = im
  if (issuer.municipalTaxCode) body.codigo_tributacao_municipal_iss = issuer.municipalTaxCode
  const nbs = digits(issuer.nbsCode)
  if (nbs) body.codigo_nbs = nbs

  if (c.docType === 'cpf') body.cpf_tomador = digits(c.docNumber)
  if (c.docType === 'cnpj') body.cnpj_tomador = digits(c.docNumber)
  if (c.docType === 'foreign' && c.docNumber) body.nif_tomador = c.docNumber.slice(0, 40)
  if (c.name) body.razao_social_tomador = c.name.slice(0, 150)
  if (c.email) body.email_tomador = c.email.slice(0, 80)

  const r = inv.ibsCbs
  if (r && r.send) {
    body.ibs_cbs_situacao_tributaria = r.cst
    body.ibs_cbs_classificacao_tributaria = r.cclasstrib
    if (issuer.ibsCbsIndOp) body.codigo_indicador_operacao = issuer.ibsCbsIndOp
    body.finalidade_emissao = 0 // finNFSe 0 = NFS-e regular
    body.consumidor_final = c.docType === 'cnpj' ? 0 : 1
  }
  return Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined && v !== ''))
}

function nfcePayload(inv: InvoiceForProvider, issuer: IssuerProfile) {
  const cst = issuer.nfceIcmsCst || (issuer.simples ? '102' : '00')
  const lines = nfceLines(inv)
  const ibs = inv.ibsCbs && inv.ibsCbs.send ? inv.ibsCbs : null
  const ibsLines = ibs ? splitIbsCbsLines(lines.map((l) => l.gross - l.discount + l.other), ibs) : []
  const items = lines.map(({ item, index, gross, discount, other }, idx) => {
    const qty = Number(item.quantity) || 1
    const line: Record<string, unknown> = {
      numero_item: String(index),
      codigo_ncm: item.ncm ?? '21069090',
      codigo_produto: (item.code ?? String(index)).slice(0, 60),
      descricao: item.description.slice(0, 120),
      quantidade_comercial: qty,
      quantidade_tributavel: qty,
      cfop: item.cfop ?? issuer.nfceCfop,
      valor_unitario_comercial: round2(Number(item.unit_price) || gross / qty),
      valor_unitario_tributavel: round2(Number(item.unit_price) || gross / qty),
      valor_bruto: gross,
      unidade_comercial: 'UN',
      unidade_tributavel: 'UN',
      icms_origem: '0',
      icms_situacao_tributaria: cst,
    }
    if (discount) line.valor_desconto = discount
    if (other) line.valor_outras_despesas = other
    if (cst === '00' && issuer.nfceIcmsRate > 0) {
      const base = round2(gross - discount + other)
      line.icms_modalidade_base_calculo = '3'
      line.icms_base_calculo = base
      line.icms_aliquota = issuer.nfceIcmsRate
      line.icms_valor = round2((base * issuer.nfceIcmsRate) / 100)
    }
    if (ibs) {
      const t = ibsLines[idx]
      line.ibs_cbs_situacao_tributaria = ibs.cst
      line.ibs_cbs_classificacao_tributaria = ibs.cclasstrib
      line.ibs_cbs_base_calculo = t.base
      line.cbs_aliquota = ibs.cbs.rate
      line.cbs_valor = t.cbs
      line.ibs_uf_aliquota = ibs.ibs_uf.rate
      line.ibs_uf_valor = t.ibsUf
      line.ibs_mun_aliquota = ibs.ibs_mun.rate
      line.ibs_mun_valor = t.ibsMun
      line.ibs_valor_total = t.ibs
      if (ibs.reduction_pct > 0) {
        line.cbs_percentual_reducao_aliquota = ibs.reduction_pct
        line.cbs_aliquota_efetiva = ibs.cbs.effective_rate
        line.ibs_uf_percentual_reducao_aliquota = ibs.reduction_pct
        line.ibs_uf_aliquota_efetiva = ibs.ibs_uf.effective_rate
        line.ibs_mun_percentual_reducao_aliquota = ibs.reduction_pct
        line.ibs_mun_aliquota_efetiva = ibs.ibs_mun.effective_rate
      }
    }
    return line
  })
  const ibsTotals = ibs
    ? {
        ibs_cbs_base_calculo: round2(ibsLines.reduce((a, l) => a + l.base, 0)),
        cbs_valor_total: round2(ibsLines.reduce((a, l) => a + l.cbs, 0)),
        ibs_uf_valor_total: round2(ibsLines.reduce((a, l) => a + l.ibsUf, 0)),
        ibs_mun_valor_total: round2(ibsLines.reduce((a, l) => a + l.ibsMun, 0)),
        ibs_valor_total: round2(ibsLines.reduce((a, l) => a + l.ibs, 0)),
      }
    : {}

  const c = inv.customer
  return {
    cnpj_emitente: digits(issuer.cnpj),
    data_emissao: isoBrasilia(),
    presenca_comprador: '1',
    modalidade_frete: '9',
    local_destino: '1',
    natureza_operacao: 'VENDA AO CONSUMIDOR',
    ...(c.docType === 'cpf' ? { cpf_destinatario: digits(c.docNumber) } : {}),
    ...(c.docType === 'cnpj' ? { cnpj_destinatario: digits(c.docNumber) } : {}),
    items,
    ...ibsTotals,
    formas_pagamento: nfcePayments(inv).map((p) => ({ forma_pagamento: p.code, valor_pagamento: p.amount })),
  }
}

function mapNfse(json: Record<string, unknown>, cred: ProviderCredentials): ProviderResult {
  const status = String(json.status ?? '')
  if (status === 'autorizado') {
    return {
      status: 'issued',
      nfNumber: json.numero ? String(json.numero) : null,
      rpsNumber: json.numero_rps ? String(json.numero_rps) : null,
      nfSeries: json.serie_rps ? String(json.serie_rps) : null,
      verificationCode: json.codigo_verificacao ? String(json.codigo_verificacao) : null,
      publicUrl: typeof json.url === 'string' ? json.url : null,
      pdfUrl: absolute(cred, json.url_danfse),
      xmlUrl: absolute(cred, json.caminho_xml_nota_fiscal),
      issuedAt: typeof json.data_emissao === 'string' ? json.data_emissao : null,
      raw: json,
    }
  }
  if (status === 'cancelado') return { status: 'cancelled', raw: json }
  if (status === 'erro_autorizacao' || status === 'negado') return { status: 'error', errorMessage: errorText(json, 'Nota rejeitada pela prefeitura.'), raw: json }
  if (status === 'erro_cancelamento') return { status: 'cancel_failed', errorMessage: errorText(json, 'Cancelamento recusado.'), raw: json }
  return { status: 'processing', rpsNumber: json.numero_rps ? String(json.numero_rps) : null, raw: json }
}

function mapNfce(json: Record<string, unknown>, cred: ProviderCredentials): ProviderResult {
  const status = String(json.status ?? '')
  if (status === 'autorizado') {
    return {
      status: 'issued',
      nfNumber: json.numero ? String(json.numero) : null,
      nfSeries: json.serie ? String(json.serie) : null,
      accessKey: typeof json.chave_nfe === 'string' ? json.chave_nfe.replace(/^NFe/, '') : null,
      qrcodeUrl: typeof json.qrcode_url === 'string' ? json.qrcode_url : null,
      publicUrl: typeof json.url_consulta_nf === 'string' ? json.url_consulta_nf : null,
      pdfUrl: absolute(cred, json.caminho_danfe),
      xmlUrl: absolute(cred, json.caminho_xml_nota_fiscal),
      raw: json,
    }
  }
  if (status === 'cancelado') return { status: 'cancelled', raw: json }
  if (status === 'erro_autorizacao' || status === 'denegado') {
    return { status: 'error', errorMessage: errorText(json, 'NFC-e rejeitada pela SEFAZ.'), raw: json }
  }
  if (status === 'erro_cancelamento') return { status: 'cancel_failed', errorMessage: errorText(json, 'Cancelamento recusado.'), raw: json }
  return { status: 'processing', raw: json }
}

function path(inv: InvoiceForProvider): string {
  if (inv.docType === 'nfce') return 'nfce'
  return inv.nfseStandard === 'nacional' ? 'nfsen' : 'nfse'
}

export const focusNfeAdapter: FiscalProviderAdapter = {
  id: 'focus_nfe',

  async issue(inv, issuer, cred) {
    const body =
      inv.docType === 'nfce' ? nfcePayload(inv, issuer) : inv.nfseStandard === 'nacional' ? nfsenPayload(inv, issuer) : nfsePayload(inv, issuer)
    const res = await http(`${baseUrl(cred)}/v2/${path(inv)}?ref=${encodeURIComponent(inv.ref)}`, {
      method: 'POST',
      headers: headers(cred),
      body: JSON.stringify(body),
    })
    if (res.networkError) return { status: 'processing', errorMessage: `${res.networkError} Consultando status.` }
    if (res.status === 401 || res.status === 403) return { status: 'error', errorMessage: 'Token Focus NFe recusado.' }
    const json = (res.json ?? {}) as Record<string, unknown>
    if (res.status >= 200 && res.status < 300) {
      return inv.docType === 'nfse' ? mapNfse(json, cred) : mapNfce(json, cred)
    }
    // Referência já usada (reenvio): consulta o estado atual.
    if (res.status === 422 && ['nfe_autorizada', 'already_processed', 'pending_operation'].includes(String(json.codigo))) {
      return focusNfeAdapter.consult(inv, issuer, cred)
    }
    return { status: 'error', errorMessage: errorText(json, `Focus NFe respondeu HTTP ${res.status}.`), raw: json }
  },

  async consult(inv, _issuer, cred) {
    const res = await http(`${baseUrl(cred)}/v2/${path(inv)}/${encodeURIComponent(inv.ref)}`, {
      method: 'GET',
      headers: headers(cred),
    })
    if (res.networkError) return { status: 'unchanged', errorMessage: res.networkError }
    if (res.status === 404) return { status: 'error', errorMessage: 'Nota não encontrada no emissor. Reenvie.' }
    if (res.status === 401 || res.status === 403) return { status: 'unchanged', errorMessage: 'Token Focus NFe recusado.' }
    const json = (res.json ?? {}) as Record<string, unknown>
    if (res.status >= 200 && res.status < 300) {
      return inv.docType === 'nfse' ? mapNfse(json, cred) : mapNfce(json, cred)
    }
    return { status: 'unchanged', errorMessage: errorText(json, `Focus NFe respondeu HTTP ${res.status}.`) }
  },

  async cancel(inv, _issuer, cred, reason) {
    const res = await http(`${baseUrl(cred)}/v2/${path(inv)}/${encodeURIComponent(inv.ref)}`, {
      method: 'DELETE',
      headers: headers(cred),
      body: JSON.stringify({ justificativa: reason.slice(0, 255) }),
    })
    if (res.networkError) return { status: 'cancel_failed', errorMessage: res.networkError }
    const json = (res.json ?? {}) as Record<string, unknown>
    if (res.status >= 200 && res.status < 300) {
      const status = String(json.status ?? '')
      if (status === 'cancelado') return { status: 'cancelled', raw: json }
      if (status === 'erro_cancelamento') return { status: 'cancel_failed', errorMessage: errorText(json, 'Cancelamento recusado.'), raw: json }
      return { status: 'cancel_processing', raw: json }
    }
    return { status: 'cancel_failed', errorMessage: errorText(json, `Focus NFe respondeu HTTP ${res.status}.`), raw: json }
  },

  async fetchDocument(inv, _issuer, cred, kind): Promise<DocumentResult> {
    const url = kind === 'pdf' ? inv.pdfUrl : inv.xmlUrl
    if (!url) return { ok: false, error: 'Documento ainda não disponível.' }
    if (kind === 'pdf') return { ok: true, kind: 'redirect', url }
    const bin = await httpBinary(url, { headers: { Authorization: headers(cred).Authorization } })
    if (!bin.ok) return { ok: false, error: `Emissor respondeu HTTP ${bin.status}.` }
    return { ok: true, kind: 'body', body: bin.body, contentType: 'application/xml', filename: `${inv.docType}-${inv.nfNumber ?? inv.id}.xml` }
  },
}
