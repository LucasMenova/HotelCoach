/**
 * Campos canônicos do importador de onboarding (migration 123), aliases
 * PT/EN/ES para a sugestão automática de mapeamento, modelos CSV e
 * checagens rápidas no navegador. A validação que vale é a do servidor
 * (import_batch_validate); estas checagens só adiantam a pré-visualização.
 */

export type ImportKind = 'guests' | 'rates' | 'reservations'

export type FieldDef = {
  key: string
  label: string
  required?: boolean
  /** Pelo menos um do grupo é obrigatório. */
  oneOf?: string
  hint?: string
  aliases: string[]
  check?: 'cpf' | 'date' | 'email' | 'number' | 'int' | 'doc'
}

export const KIND_META: Record<ImportKind, { label: string; description: string; template: string }> = {
  guests: {
    label: 'Hóspedes',
    description: 'Cadastro com CPF, contato, nascimento e consentimento de marketing.',
    template: 'modelo-hospedes.csv',
  },
  rates: {
    label: 'Tarifas',
    description: 'Preço por data ou período, por tipo de quarto e plano.',
    template: 'modelo-tarifas.csv',
  },
  reservations: {
    label: 'Reservas futuras',
    description: 'Reservas confirmadas do sistema anterior, com código externo.',
    template: 'modelo-reservas-futuras.csv',
  },
}

export const FIELDS: Record<ImportKind, FieldDef[]> = {
  guests: [
    { key: 'full_name', label: 'Nome completo', required: true, aliases: ['nome', 'nome completo', 'hospede', 'cliente', 'name', 'full name', 'guest', 'guest name', 'nombre'] },
    { key: 'document_number', label: 'CPF / documento', check: 'doc', aliases: ['cpf', 'documento', 'doc', 'rg', 'passaporte', 'passport', 'document', 'document number', 'cpf cnpj', 'numero documento'] },
    { key: 'document_type', label: 'Tipo de documento', hint: 'cpf, passaporte, rg', aliases: ['tipo documento', 'tipo de documento', 'document type', 'tipo doc'] },
    { key: 'email', label: 'E-mail', check: 'email', aliases: ['email', 'e mail', 'mail', 'correo', 'e mail do hospede'] },
    { key: 'phone', label: 'Telefone', aliases: ['telefone', 'celular', 'fone', 'tel', 'whatsapp', 'phone', 'mobile', 'telefono'] },
    { key: 'date_of_birth', label: 'Nascimento', check: 'date', aliases: ['nascimento', 'data nascimento', 'data de nascimento', 'aniversario', 'birth', 'birthday', 'date of birth', 'dob', 'fecha de nacimiento'] },
    { key: 'nationality', label: 'Nacionalidade', aliases: ['nacionalidade', 'nationality', 'nacionalidad', 'pais de origem'] },
    { key: 'gender', label: 'Sexo', aliases: ['sexo', 'genero', 'gender'] },
    { key: 'address_line1', label: 'Endereço', aliases: ['endereco', 'logradouro', 'address', 'rua'] },
    { key: 'city', label: 'Cidade', aliases: ['cidade', 'municipio', 'city', 'ciudad'] },
    { key: 'state', label: 'UF', aliases: ['uf', 'estado', 'state'] },
    { key: 'country', label: 'País', aliases: ['pais', 'country'] },
    { key: 'zip_code', label: 'CEP', aliases: ['cep', 'zip', 'zip code', 'postal code', 'codigo postal'] },
    { key: 'marketing_opt_in', label: 'Aceita marketing', hint: 'sim / não', aliases: ['marketing', 'aceita marketing', 'opt in', 'optin', 'newsletter', 'aceita novidades', 'consentimento', 'aceita email'] },
    { key: 'notes', label: 'Observações', aliases: ['observacoes', 'obs', 'notas', 'notes', 'comentarios'] },
    { key: 'external_id', label: 'ID no sistema anterior', aliases: ['id', 'codigo', 'codigo cliente', 'id cliente', 'external id', 'guest id'] },
  ],
  rates: [
    { key: 'room_type', label: 'Tipo de quarto', required: true, hint: 'código (STD) ou nome', aliases: ['tipo de quarto', 'tipo quarto', 'tipo', 'categoria', 'acomodacao', 'uh', 'room type', 'room', 'tipo habitacion'] },
    { key: 'rate_plan', label: 'Plano tarifário', hint: 'vazio = plano padrão', aliases: ['plano', 'plano tarifario', 'tarifa nome', 'rate plan', 'plan', 'regime'] },
    { key: 'date', label: 'Data', oneOf: 'date', check: 'date', aliases: ['data', 'dia', 'date', 'fecha', 'data diaria'] },
    { key: 'date_from', label: 'Data inicial', oneOf: 'date', check: 'date', aliases: ['data inicial', 'inicio', 'de', 'from', 'start', 'date from', 'valido de', 'vigencia inicio'] },
    { key: 'date_to', label: 'Data final', check: 'date', aliases: ['data final', 'fim', 'ate', 'to', 'end', 'date to', 'valido ate', 'vigencia fim'] },
    { key: 'price', label: 'Diária (R$)', required: true, check: 'number', aliases: ['preco', 'valor', 'diaria', 'tarifa', 'price', 'rate', 'amount', 'precio'] },
    { key: 'min_los', label: 'Estadia mínima', check: 'int', aliases: ['estadia minima', 'min noites', 'minimo noites', 'min los', 'minimum stay', 'mls'] },
    { key: 'stop_sell', label: 'Venda fechada', hint: 'sim / não', aliases: ['fechado', 'venda fechada', 'stop sell', 'stop', 'closed'] },
  ],
  reservations: [
    { key: 'external_ref', label: 'Código externo', required: true, hint: 'localizador no sistema anterior', aliases: ['codigo', 'codigo externo', 'localizador', 'reserva', 'numero reserva', 'n reserva', 'id reserva', 'booking id', 'booking number', 'confirmation', 'external ref', 'reference', 'voucher'] },
    { key: 'guest_name', label: 'Hóspede', required: true, aliases: ['hospede', 'nome', 'nome hospede', 'cliente', 'titular', 'guest', 'guest name', 'name'] },
    { key: 'guest_document', label: 'CPF / documento', check: 'doc', aliases: ['cpf', 'documento', 'doc', 'passaporte', 'document'] },
    { key: 'guest_email', label: 'E-mail', check: 'email', aliases: ['email', 'e mail', 'mail', 'guest email'] },
    { key: 'guest_phone', label: 'Telefone', aliases: ['telefone', 'celular', 'fone', 'whatsapp', 'phone'] },
    { key: 'guest_nationality', label: 'Nacionalidade', aliases: ['nacionalidade', 'nationality', 'pais'] },
    { key: 'check_in', label: 'Entrada', required: true, check: 'date', aliases: ['entrada', 'chegada', 'check in', 'checkin', 'data entrada', 'data chegada', 'arrival', 'llegada'] },
    { key: 'check_out', label: 'Saída', required: true, check: 'date', aliases: ['saida', 'partida', 'check out', 'checkout', 'data saida', 'data partida', 'departure', 'salida'] },
    { key: 'room_type', label: 'Tipo de quarto', required: true, hint: 'código (STD) ou nome', aliases: ['tipo de quarto', 'tipo quarto', 'tipo', 'categoria', 'acomodacao', 'room type'] },
    { key: 'room_number', label: 'Quarto (número)', aliases: ['quarto', 'numero quarto', 'apto', 'apartamento', 'uh numero', 'room', 'room number'] },
    { key: 'rate_plan', label: 'Plano tarifário', aliases: ['plano', 'plano tarifario', 'rate plan', 'regime'] },
    { key: 'adults', label: 'Adultos', check: 'int', aliases: ['adultos', 'adults', 'adt', 'pax'] },
    { key: 'children', label: 'Crianças', check: 'int', aliases: ['criancas', 'children', 'chd', 'menores'] },
    { key: 'total', label: 'Valor total (R$)', required: true, check: 'number', aliases: ['valor', 'valor total', 'total', 'preco', 'amount', 'total amount', 'valor reserva'] },
    { key: 'paid_amount', label: 'Valor já pago', check: 'number', aliases: ['pago', 'valor pago', 'sinal', 'adiantamento', 'deposito', 'paid', 'deposit'] },
    { key: 'channel', label: 'Canal', hint: 'Booking.com, direto, telefone…', aliases: ['canal', 'origem', 'fonte', 'channel', 'source', 'ota'] },
    { key: 'status', label: 'Status', hint: 'confirmada / pré-reserva', aliases: ['status', 'situacao', 'estado'] },
    { key: 'notes', label: 'Observações', aliases: ['observacoes', 'obs', 'notas', 'notes', 'pedidos especiais'] },
  ],
}

export function normalizeHeader(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** Sugere coluna → campo. Igualdade exata com alias primeiro, depois "contém". */
export function autoMap(kind: ImportKind, columns: string[]): Record<string, string> {
  const fields = FIELDS[kind]
  const map: Record<string, string> = {}
  const used = new Set<string>()
  const norm = columns.map(normalizeHeader)
  // 1. exatos
  norm.forEach((h, i) => {
    const f = fields.find((x) => !used.has(x.key) && (normalizeHeader(x.key) === h || x.aliases.includes(h)))
    if (f) {
      map[columns[i]] = f.key
      used.add(f.key)
    }
  })
  // 2. contém (alias com 4+ letras)
  norm.forEach((h, i) => {
    if (map[columns[i]]) return
    const f = fields.find(
      (x) => !used.has(x.key) && x.aliases.some((a) => a.length >= 4 && (h.includes(a) || (h.length >= 4 && a.includes(h)))),
    )
    if (f) {
      map[columns[i]] = f.key
      used.add(f.key)
    }
  })
  return map
}

export function missingRequired(kind: ImportKind, map: Record<string, string>): FieldDef[] {
  const mapped = new Set(Object.values(map))
  const fields = FIELDS[kind]
  const out = fields.filter((f) => f.required && !mapped.has(f.key))
  const groups = new Set(fields.filter((f) => f.oneOf).map((f) => f.oneOf as string))
  groups.forEach((g) => {
    const opts = fields.filter((f) => f.oneOf === g)
    if (!opts.some((f) => mapped.has(f.key))) out.push(opts[0])
  })
  return out
}

// ─── Checagens rápidas (pré-visualização) ────────────────────────────

export function isValidCpf(v: string): boolean {
  const d = v.replace(/\D/g, '')
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false
  const calc = (len: number) => {
    let s = 0
    for (let i = 0; i < len; i++) s += Number(d[i]) * (len + 1 - i)
    const r = (s * 10) % 11
    return r === 10 ? 0 : r
  }
  return calc(9) === Number(d[9]) && calc(10) === Number(d[10])
}

export function parseDateLoose(v: string): Date | null {
  const t = v.trim()
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t)
  if (m) return validDate(+m[1], +m[2], +m[3])
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(t)
  if (m) {
    let y = +m[3]
    if (m[3].length === 2) y += y > 50 ? 1900 : 2000
    return validDate(y, +m[2], +m[1])
  }
  if (/^\d{5}(\.\d+)?$/.test(t)) {
    const base = Date.UTC(1899, 11, 30)
    const d = new Date(base + Math.floor(Number(t)) * 86400000)
    return validDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())
  }
  return null
}

function validDate(y: number, mo: number, d: number): Date | null {
  const dt = new Date(Date.UTC(y, mo - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? dt : null
}

export function parseMoney(v: string): number | null {
  let t = v.replace(/(R\$|BRL|\s)/gi, '')
  if (!t) return null
  t = /,\d{1,2}$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '')
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null
}

export type QuickIssue = { field: string; message: string }

/** Problemas óbvios de uma linha já mapeada (sem consultar o banco). */
export function quickCheck(kind: ImportKind, data: Record<string, string>): QuickIssue[] {
  const issues: QuickIssue[] = []
  for (const f of FIELDS[kind]) {
    const v = (data[f.key] ?? '').trim()
    if (!v) {
      if (f.required) issues.push({ field: f.key, message: `${f.label} vazio` })
      continue
    }
    if (f.check === 'date' && !parseDateLoose(v)) issues.push({ field: f.key, message: `${f.label} inválida` })
    if (f.check === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) issues.push({ field: f.key, message: 'E-mail inválido' })
    if (f.check === 'number' && parseMoney(v) === null) issues.push({ field: f.key, message: `${f.label} inválido` })
    if (f.check === 'int' && !/^\d{1,2}$/.test(v)) issues.push({ field: f.key, message: `${f.label} inválido` })
    if (f.check === 'doc') {
      const digits = v.replace(/\D/g, '')
      if (digits.length === 11 && !/[A-Za-z]/.test(v) && !isValidCpf(v)) issues.push({ field: f.key, message: 'CPF inválido' })
    }
  }
  if (kind === 'rates' && !data.date?.trim() && !data.date_from?.trim()) {
    issues.push({ field: 'date', message: 'Data vazia' })
  }
  if (kind === 'reservations') {
    const ci = data.check_in ? parseDateLoose(data.check_in) : null
    const co = data.check_out ? parseDateLoose(data.check_out) : null
    if (ci && co && co <= ci) issues.push({ field: 'check_out', message: 'Saída antes da entrada' })
  }
  return issues
}

export function mapRow(columns: string[], row: string[], map: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  columns.forEach((c, i) => {
    const key = map[c]
    if (key && row[i] !== undefined && row[i] !== '') out[key] = row[i]
  })
  return out
}

// ─── Modelos CSV ─────────────────────────────────────────────────────

function addDays(n: number): string {
  const d = new Date()
  d.setDate(d.getDate() + n)
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`
}

export function templateRows(kind: ImportKind): string[][] {
  if (kind === 'guests') {
    return [
      ['Nome completo', 'CPF', 'Tipo de documento', 'E-mail', 'Celular', 'Nascimento', 'Nacionalidade', 'Cidade', 'UF', 'CEP', 'Aceita marketing', 'Observações'],
      ['Beatriz Albuquerque Souza', '529.982.247-25', 'cpf', 'beatriz.albuquerque@gmail.com', '+55 11 98765-4321', '14/03/1986', 'Brasil', 'São Paulo', 'SP', '01310-100', 'sim', 'Prefere andar alto'],
      ['Gustavo Henrique Teixeira', '111.444.777-35', 'cpf', 'gustavo.teixeira@itau-unibanco.com.br', '+55 21 99654-1122', '02/11/1979', 'Brasil', 'Rio de Janeiro', 'RJ', '22041-001', 'não', ''],
      ['Sofía Fernández', 'AAF482913', 'passaporte', 'sofia.fernandez@gmail.com', '+54 11 5555-0192', '09/05/1990', 'Argentina', 'Buenos Aires', '', '', 'sim', 'Alergia a frutos do mar'],
    ]
  }
  if (kind === 'rates') {
    return [
      ['Tipo de quarto', 'Plano', 'Data inicial', 'Data final', 'Diária', 'Estadia mínima', 'Venda fechada'],
      ['STD', 'BAR', addDays(1), addDays(30), '380,00', '', 'não'],
      ['DLX', 'BAR', addDays(1), addDays(30), '590,00', '', 'não'],
      ['STE', 'BAR', addDays(24), addDays(26), '1.290,00', '2', 'não'],
    ]
  }
  return [
    ['Localizador', 'Hóspede', 'CPF', 'E-mail', 'Telefone', 'Chegada', 'Partida', 'Tipo de quarto', 'Quarto', 'Adultos', 'Crianças', 'Valor total', 'Valor pago', 'Canal', 'Status', 'Observações'],
    ['CMN-884120', 'Fernanda Lopes Vieira', '041.641.068-59', 'fernanda.vieira@globo.com', '+55 11 97777-1234', addDays(21), addDays(24), 'DLX', '', '2', '0', '1.890,00', '0', 'Booking.com', 'confirmada', 'Chegada tarde'],
    ['CMN-884133', 'Eduardo Siqueira Prado', '855.022.585-13', 'eduardo.prado@uol.com.br', '+55 31 98888-4321', addDays(28), addDays(30), 'STD', '', '1', '0', '760,00', '380,00', 'Direto', 'confirmada', ''],
    ['CMN-884147', 'Camila Duarte Rocha', '320.619.610-88', 'camila.rocha@gmail.com', '', addDays(35), addDays(38), 'STE', '', '2', '1', '2.940,00', '0', 'Telefone', 'pré-reserva', 'Berço no quarto'],
  ]
}
