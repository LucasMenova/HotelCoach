/**
 * Domínios oficiais da API FNRH Digital v2 (Ministério do Turismo / Serpro).
 * Fonte: "Documentação API FNRH v2" — endpoints GET /dominios/* .
 * Seguro no navegador.
 */

export type DomainOption = { id: string; label: string }

export const FNRH_TRANSPORTS: DomainOption[] = [
  { id: 'AUTOMOVEL', label: 'Automóvel' },
  { id: 'AVIAO', label: 'Avião' },
  { id: 'ONIBUS', label: 'Ônibus' },
  { id: 'MOTO', label: 'Moto' },
  { id: 'NAVIO_BARCO', label: 'Navio/Barco' },
  { id: 'TREM', label: 'Trem' },
  { id: 'BICICLETA', label: 'Bicicleta' },
  { id: 'PE', label: 'A pé' },
]

export const FNRH_PURPOSES: DomainOption[] = [
  { id: 'LAZER_FERIAS', label: 'Lazer/Férias' },
  { id: 'NEGOCIOS', label: 'Negócios' },
  { id: 'CONGRESSO_FEIRA', label: 'Congresso/Feira' },
  { id: 'PARENTES_AMIGOS', label: 'Parentes/Amigos' },
  { id: 'ESTUDOS_CURSOS', label: 'Estudos/Cursos' },
  { id: 'SAUDE', label: 'Saúde' },
  { id: 'RELIGIAO', label: 'Religião' },
  { id: 'COMPRAS', label: 'Compras' },
]

export const FNRH_GENDERS: DomainOption[] = [
  { id: 'MULHER', label: 'Feminino' },
  { id: 'HOMEM', label: 'Masculino' },
  { id: 'OUTRO', label: 'Outros' },
  { id: 'NAOINFORMADO', label: 'Prefiro não informar' },
]

export const FNRH_RACES: DomainOption[] = [
  { id: 'BRANCA', label: 'Branca' },
  { id: 'PRETA', label: 'Preta' },
  { id: 'PARDA', label: 'Parda' },
  { id: 'AMARELA', label: 'Amarela' },
  { id: 'INDIGENA', label: 'Indígena' },
  { id: 'NAOINFORMAR', label: 'Prefiro não informar' },
]

export const FNRH_DISABILITY: DomainOption[] = [
  { id: 'NAO', label: 'Não' },
  { id: 'SIM', label: 'Sim' },
  { id: 'NAOINFORMAR', label: 'Prefiro não informar' },
]

export const FNRH_DISABILITY_TYPES: DomainOption[] = [
  { id: 'FISICA', label: 'Física' },
  { id: 'AUDITIVA_SURDEZ', label: 'Auditiva/Surdez' },
  { id: 'VISUAL', label: 'Visual' },
  { id: 'INTELECTUAL', label: 'Intelectual' },
  { id: 'MULTIPLA', label: 'Múltipla' },
]

export const FNRH_DOCUMENT_TYPES: DomainOption[] = [
  { id: 'CPF', label: 'CPF' },
  { id: 'PASSAPORTE', label: 'Passaporte' },
]

/** Países mais comuns em hotéis brasileiros (ISO 3166-1 alfa-2). */
export const COMMON_COUNTRIES: DomainOption[] = [
  { id: 'BR', label: 'Brasil' },
  { id: 'AR', label: 'Argentina' },
  { id: 'US', label: 'Estados Unidos' },
  { id: 'PT', label: 'Portugal' },
  { id: 'FR', label: 'França' },
  { id: 'IT', label: 'Itália' },
  { id: 'DE', label: 'Alemanha' },
  { id: 'ES', label: 'Espanha' },
  { id: 'GB', label: 'Reino Unido' },
  { id: 'UY', label: 'Uruguai' },
  { id: 'CL', label: 'Chile' },
  { id: 'PY', label: 'Paraguai' },
  { id: 'CO', label: 'Colômbia' },
  { id: 'PE', label: 'Peru' },
  { id: 'MX', label: 'México' },
  { id: 'CA', label: 'Canadá' },
  { id: 'JP', label: 'Japão' },
  { id: 'CN', label: 'China' },
  { id: 'NL', label: 'Países Baixos' },
  { id: 'CH', label: 'Suíça' },
]

export const BR_STATES = [
  'AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA',
  'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO',
] as const

export const FNRH_FIELD_LABEL: Record<string, string> = {
  full_name: 'Nome completo',
  document_type: 'Tipo de documento',
  document_number: 'Número do documento',
  birth_date: 'Data de nascimento',
  nationality: 'Nacionalidade',
  gender: 'Gênero',
  gender_description: 'Descrição do gênero',
  race: 'Raça/cor',
  disability: 'Deficiência',
  disability_type: 'Tipo de deficiência',
  contact: 'E-mail ou telefone',
  residence_country: 'País de residência',
  city_ibge: 'Município (IBGE)',
  state: 'UF',
  street: 'Logradouro',
  street_number: 'Número',
  neighborhood: 'Bairro',
  travel_purpose: 'Motivo da viagem',
  transport: 'Meio de transporte',
  guardian: 'Documento do responsável',
}

export const FNRH_STATUS_LABEL: Record<string, string> = {
  incomplete: 'Incompleta',
  ready: 'Pronta para envio',
  sent: 'Enviada',
  checked_in: 'Check-in informado',
  checked_out: 'Check-out informado',
  error: 'Erro no envio',
  cancelled: 'Cancelada',
}

export function labelOf(options: DomainOption[], id: string | null | undefined): string {
  if (!id) return '—'
  return options.find((o) => o.id === id)?.label ?? id
}

export function onlyDigits(v: string | null | undefined): string {
  return (v ?? '').replace(/\D/g, '')
}

/** Valida dígitos verificadores do CPF. */
export function isValidCpf(raw: string | null | undefined): boolean {
  const cpf = onlyDigits(raw)
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false
  const calc = (len: number) => {
    let sum = 0
    for (let i = 0; i < len; i++) sum += Number(cpf[i]) * (len + 1 - i)
    const rest = (sum * 10) % 11
    return rest === 10 ? 0 : rest
  }
  return calc(9) === Number(cpf[9]) && calc(10) === Number(cpf[10])
}

/** Valida dígitos verificadores do CNPJ. */
export function isValidCnpj(raw: string | null | undefined): boolean {
  const cnpj = onlyDigits(raw)
  if (cnpj.length !== 14 || /^(\d)\1{13}$/.test(cnpj)) return false
  const calc = (len: number) => {
    const weights = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
    const sum = weights.reduce((acc, w, i) => acc + Number(cnpj[i]) * w, 0)
    const rest = sum % 11
    return rest < 2 ? 0 : 11 - rest
  }
  return calc(12) === Number(cnpj[12]) && calc(13) === Number(cnpj[13])
}

export function formatCpf(raw: string | null | undefined): string {
  const d = onlyDigits(raw)
  if (d.length !== 11) return raw ?? ''
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`
}

export function formatCnpj(raw: string | null | undefined): string {
  const d = onlyDigits(raw)
  if (d.length !== 14) return raw ?? ''
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`
}

export function formatDocument(type: string | null | undefined, raw: string | null | undefined): string {
  if (!raw) return '—'
  if (type === 'cpf' || type === 'CPF') return formatCpf(raw)
  if (type === 'cnpj') return formatCnpj(raw)
  return raw
}

export function isMinor(birthDate: string | null | undefined, onDate?: string | null): boolean {
  if (!birthDate) return false
  const b = new Date(`${birthDate}T12:00:00`)
  const ref = onDate ? new Date(`${onDate}T12:00:00`) : new Date()
  const limit = new Date(ref)
  limit.setFullYear(limit.getFullYear() - 18)
  return b > limit
}
