/** Consulta de CEP (ViaCEP, público) — preenche endereço e código IBGE do município. */
export type CepResult = {
  cep: string
  logradouro: string
  bairro: string
  cidade: string
  uf: string
  ibge: string
}

export async function lookupCep(raw: string): Promise<CepResult | null> {
  const cep = raw.replace(/\D/g, '')
  if (cep.length !== 8) return null
  try {
    const ctrl = new AbortController()
    const t = setTimeout(() => ctrl.abort(), 6000)
    const res = await fetch(`https://viacep.com.br/ws/${cep}/json/`, { signal: ctrl.signal })
    clearTimeout(t)
    if (!res.ok) return null
    const j = (await res.json()) as Record<string, string | boolean>
    if (j.erro) return null
    return {
      cep,
      logradouro: String(j.logradouro ?? ''),
      bairro: String(j.bairro ?? ''),
      cidade: String(j.localidade ?? ''),
      uf: String(j.uf ?? ''),
      ibge: String(j.ibge ?? ''),
    }
  } catch {
    return null
  }
}
