// WhatsApp helpers — usados em /reservations (lista) e /reservations/[id]
// pra abrir conversa direto com o hóspede via wa.me com mensagem pronta.

// Constrói URL wa.me. Aceita BR no formato "+55 11 9XXXX-XXXX" ou só
// dígitos. Adiciona DDI 55 se vier com 10-11 dígitos (BR doméstico).
export function whatsappUrl(rawPhone: string, message: string): string {
  const digits = rawPhone.replace(/\D/g, '')
  const cleaned = digits.startsWith('0') ? digits.slice(1) : digits
  const withCountry = (cleaned.length === 10 || cleaned.length === 11)
    ? '55' + cleaned
    : cleaned
  return `https://wa.me/${withCountry}?text=${encodeURIComponent(message)}`
}

// Formata pra exibição: mantém quem já veio com máscara, aplica máscara
// mínima em strings só-dígito.
export function displayPhone(raw: string): string {
  if (raw.includes('+') || raw.includes('-') || raw.includes(' ')) return raw
  const d = raw.replace(/\D/g, '')
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`
  return raw
}

// Mensagens padrão por contexto da reserva — primeiro nome do hóspede
// no início pra ficar pessoal, código curto pra referência.
export type WhatsAppMessageContext =
  | 'pre_arrival'      // antes do check-in
  | 'in_house'          // hóspede já hospedado
  | 'post_stay'         // após check-out
  | 'generic'

export function defaultMessageFor(
  context: WhatsAppMessageContext,
  guestFirstName: string,
  reservationCode: string,
  checkInLabel: string,
  hotelName: string,
): string {
  switch (context) {
    case 'pre_arrival':
      return `Olá ${guestFirstName}, aqui é da recepção do ${hotelName}. Sua reserva ${reservationCode} está confirmada para ${checkInLabel}. Qualquer coisa que precisar antes da chegada, é só responder por aqui.`
    case 'in_house':
      return `Olá ${guestFirstName}, aqui é da recepção do ${hotelName}. Como podemos ajudar durante sua estadia?`
    case 'post_stay':
      return `Olá ${guestFirstName}, aqui é da recepção do ${hotelName}. Espero que sua estadia tenha sido ótima — se precisar de algo, estamos à disposição.`
    case 'generic':
    default:
      return `Olá ${guestFirstName}, aqui é da recepção do ${hotelName}.`
  }
}
