/**
 * POST /api/checkin/[token]/document — foto do documento (frente/verso).
 *
 * multipart/form-data: kind = document_front | document_back, file = imagem
 * (JPEG/PNG/WebP, até 8 MB; o navegador já comprime para ~1600 px).
 *
 * Grava no bucket privado `checkin-documents/<hotel>/<reserva>/…` com o
 * service role e registra em pre_checkin_documents com retenção curta
 * (chegada + N horas, configurável por hotel). Foto anterior do mesmo lado
 * é apagada. Ninguém lê o arquivo sem passar por
 * /api/checkin/documents/[id] (owner/manager, URL de 60 s, auditado).
 */
import { createHash, randomUUID } from 'crypto'
import { NextResponse } from 'next/server'
import { CHECKIN_BUCKET, fail, purgeExpiredDocuments, service, statusFor, validToken } from '../../_lib/server'

export const dynamic = 'force-dynamic'

const MAX_BYTES = 8 * 1024 * 1024
const KINDS = new Set(['document_front', 'document_back'])

function sniffMime(buf: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (buf.length > 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp'
  return null
}

export async function POST(request: Request, { params }: { params: { token: string } }) {
  const token = params.token
  if (!validToken(token)) return fail('invalid_token', 404)

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return fail('invalid_body', 400)
  }
  const kind = String(form.get('kind') ?? '')
  const file = form.get('file')
  if (!KINDS.has(kind)) return fail('invalid_kind', 400)
  if (!file || typeof file === 'string') return fail('missing_file', 400)
  if (file.size <= 0 || file.size > MAX_BYTES) return fail('file_too_large', 413, { max_bytes: MAX_BYTES })

  const buf = Buffer.from(await file.arrayBuffer())
  const mime = sniffMime(buf)
  if (!mime) return fail('invalid_type', 415)

  const svc = service()
  if (!svc) return fail('service_unavailable', 503)

  // Valida o token e a etapa antes de gravar qualquer arquivo.
  const { data: quote } = await svc.rpc('checkin_online_payment_quote', { p_token: token })
  const q = quote as { ok: boolean; error?: string; closed?: boolean; property_id?: string; reservation_id?: string; pre_checkin_id?: string | null; pre_checkin_status?: string | null } | null
  if (!q?.ok) return fail(q?.error ?? 'invalid_token', statusFor(q?.error))
  if (q.closed) return fail('reservation_closed', 409)
  if (!q.pre_checkin_id) return fail('data_first', 422)
  if (q.pre_checkin_status === 'approved') return fail('already_approved', 409)

  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg'
  const path = `${q.property_id}/${q.reservation_id}/${kind}-${randomUUID()}.${ext}`
  const sha256 = createHash('sha256').update(buf).digest('hex')

  const up = await svc.storage.from(CHECKIN_BUCKET).upload(path, buf, { contentType: mime, upsert: false, cacheControl: 'no-store' })
  if (up.error) return fail('upload_failed', 502)

  const { data, error } = await svc.rpc('checkin_online_document_add', {
    p_token: token,
    p_kind: kind,
    p_path: path,
    p_mime: mime,
    p_size: buf.length,
    p_sha256: sha256,
  })
  const res = data as { ok: boolean; error?: string; document_id?: string; expires_at?: string; replaced?: Array<{ bucket: string; path: string }>; steps?: unknown } | null
  if (error || !res?.ok) {
    await svc.storage.from(CHECKIN_BUCKET).remove([path])
    return fail(res?.error ?? 'register_failed', statusFor(res?.error))
  }

  // Foto substituída sai do bucket na hora.
  const replaced = (res.replaced ?? []).filter((r) => r.path && r.path !== path)
  if (replaced.length) await svc.storage.from(CHECKIN_BUCKET).remove(replaced.map((r) => r.path))
  void purgeExpiredDocuments(svc, 10)

  return NextResponse.json(
    { ok: true, document_id: res.document_id, expires_at: res.expires_at, steps: res.steps },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
