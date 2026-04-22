// POST /api/ocr/run — admin OCR testbench.
//
// Accepts multipart/form-data with a single "file" (image). Sends to
// Anthropic Claude Vision, returns the raw model response + a parsed
// JSON receipt if the model produced structured output.
//
// Kept deliberately simple: no file storage, no database writes, no
// rate limiting. Just a devtool for the tech team to eyeball how the
// OCR extracts fields from a receipt before we wire this into finance.

import { NextResponse, type NextRequest } from 'next/server'
import { createServerClient } from '@/lib/supabase-server'

export const runtime = 'nodejs'

const OCR_PROMPT = `Você é um extrator de dados de recibos. Receba uma imagem de recibo/nota fiscal em português e retorne EXCLUSIVAMENTE um JSON com os seguintes campos (null se não identificar):

{
  "amount": number | null,       // valor total em BRL
  "date": "YYYY-MM-DD" | null,   // data da compra
  "supplier": string | null,     // nome do estabelecimento
  "category": string | null,     // categoria sugerida: limpeza, mercado, manutencao, utilidades, jardim, piscina, seguranca, outros
  "items": [{"name": string, "quantity": number, "unit_price": number}] | null,
  "confidence": "high" | "medium" | "low",
  "raw_text": string             // texto bruto identificado
}

Responda SÓ o JSON, sem markdown.`

export async function POST(request: NextRequest) {
  const supabase = createServerClient()
  const { data: auth } = await supabase.auth.getUser()
  const isAdmin = Boolean(auth.user?.app_metadata?.admin_access === true)
  if (!auth.user || !isAdmin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) {
    return NextResponse.json(
      { error: 'ANTHROPIC_API_KEY not configured on admin' },
      { status: 500 },
    )
  }

  const form = await request.formData()
  const file = form.get('file') as File | null
  if (!file) {
    return NextResponse.json({ error: 'file is required (multipart)' }, { status: 400 })
  }

  // Anthropic accepts up to ~5MB images; reject larger to avoid timeout
  if (file.size > 5 * 1024 * 1024) {
    return NextResponse.json(
      { error: 'File too large (max 5 MB)' },
      { status: 413 },
    )
  }

  const arrayBuf = await file.arrayBuffer()
  const base64 = Buffer.from(arrayBuf).toString('base64')
  const mediaType = file.type || 'image/jpeg'

  if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mediaType)) {
    return NextResponse.json(
      { error: `Unsupported mime type: ${mediaType}` },
      { status: 415 },
    )
  }

  const started = Date.now()

  const resp = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: 'claude-sonnet-4-5-20250929',
      max_tokens: 2000,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image',
              source: { type: 'base64', media_type: mediaType, data: base64 },
            },
            { type: 'text', text: OCR_PROMPT },
          ],
        },
      ],
    }),
  })

  const elapsed = Date.now() - started

  if (!resp.ok) {
    const body = await resp.text()
    return NextResponse.json(
      { error: `Anthropic ${resp.status}`, details: body, elapsedMs: elapsed },
      { status: 502 },
    )
  }

  const payload = await resp.json()
  const rawText: string =
    payload.content?.[0]?.text ?? payload.content?.[0]?.input ?? ''

  // Strip markdown fences if the model used them anyway
  const cleaned = rawText.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim()

  let parsed: unknown = null
  let parseError: string | null = null
  try {
    parsed = JSON.parse(cleaned)
  } catch (e) {
    parseError = e instanceof Error ? e.message : 'parse failed'
  }

  return NextResponse.json({
    parsed,
    parseError,
    rawResponse: rawText,
    model: payload.model,
    inputTokens: payload.usage?.input_tokens ?? null,
    outputTokens: payload.usage?.output_tokens ?? null,
    elapsedMs: elapsed,
  })
}
