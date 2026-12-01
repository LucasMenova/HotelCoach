/**
 * /book/checkin/[token] — rota antiga do pré-check-in.
 *
 * O fluxo único vive em /checkin/[token]. O middleware já responde 308
 * para lá; esta página é a rede de segurança (ex.: middleware desligado em
 * preview) e preserva o token dos links enviados por e-mail e WhatsApp.
 */
import { redirect } from 'next/navigation'

export default function LegacyCheckinRedirect({ params }: { params: { token: string } }) {
  redirect(`/checkin/${encodeURIComponent(params.token ?? '')}`)
}
