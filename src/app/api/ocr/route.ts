import { NextRequest, NextResponse } from 'next/server'
import Anthropic from '@anthropic-ai/sdk'
import sharp from 'sharp'
import heicConvert from 'heic-convert'
import { createServerClient as createSupabaseServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { getServiceClient } from '@/lib/supabase'

const client = new Anthropic()

// Fire-and-forget emission of ocr.processed to event_log. The edge
// function platform/ocr used to own this responsibility but was removed
// in favor of this richer Node.js route — so we have to emit here now.
// Service role + cookie-read of current user to stamp the actor, same
// pattern the identity edge function uses for login/logout events.
async function emitOcrProcessed(
  type: 'invoice' | 'card',
  parsed: unknown,
  usage: Record<string, number>,
  success: boolean,
): Promise<void> {
  try {
    // Get the calling user from the request cookies (auth session)
    const cookieStore = cookies()
    const authClient = createSupabaseServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      {
        cookies: {
          getAll: () => cookieStore.getAll(),
          setAll: () => {}, // read-only, don't mutate cookies from this route
        },
      },
    )
    const { data: { user } } = await authClient.auth.getUser()

    // Fetch the profile row to get actor_id + role. Best-effort; if it
    // fails we still log the event without those fields.
    let actorId: string | null = null
    let actorRole: string | null = null
    let propertyId: string | null = null
    if (user) {
      const svc = getServiceClient()
      const { data: profile } = await svc
        .from('profiles')
        .select('id, role')
        .eq('auth_user_id', user.id)
        .maybeSingle()
      actorId = profile?.id ?? null
      actorRole = profile?.role ?? null
      // Best-guess property_id: first membership row. Most users have 1;
      // those with multiple just get whichever the DB returns first.
      const { data: mem } = await svc
        .from('property_memberships')
        .select('property_id')
        .eq('auth_user_id', user.id)
        .limit(1)
        .maybeSingle()
      propertyId = mem?.property_id ?? null
    }

    const svc = getServiceClient()
    await svc.from('event_log').insert({
      event_type: 'ocr.processed',
      source_service: 'platform',
      property_id: propertyId,
      actor_id: actorId,
      actor_role: actorRole,
      entity_type: 'ocr',
      entity_id: `ocr-${Date.now()}`,
      payload: {
        type, // 'invoice' | 'card'
        success,
        usage,
        // Keep the parsed output in payload, truncated if it's a string
        parsed,
      },
    })
  } catch (e) {
    // Never fail the OCR response because of audit logging
    console.warn('[ocr] emit event_log failed:', e instanceof Error ? e.message : String(e))
  }
}

const SUPPORTED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp'])

async function ensureJpeg(base64: string, mediaType: string): Promise<{ data: string; type: string }> {
  if (mediaType === 'application/pdf') return { data: base64, type: mediaType }
  if (SUPPORTED_IMAGE_TYPES.has(mediaType)) return { data: base64, type: mediaType }
  const buffer = Buffer.from(base64, 'base64')
  const jpeg = await sharp(buffer).jpeg({ quality: 85 }).toBuffer()
  return { data: jpeg.toString('base64'), type: 'image/jpeg' }
}

const INVOICE_SYSTEM = `Você é um leitor especializado em notas fiscais brasileiras (NF-e, NFC-e, cupom fiscal).
Analise a imagem e extraia TODOS os dados em JSON exato, sem comentários.
Se um campo não for visível, use null.

Schema de resposta obrigatório:
{
  "cnpj": "string | null",
  "nomeEstabelecimento": "string | null",
  "dataEmissao": "string (DD/MM/YYYY) | null",
  "numeroNF": "string | null",
  "valorTotal": number | null,
  "formaPagamento": "string | null",
  "itens": [
    { "descricao": "string", "quantidade": number | null, "valorUnitario": number | null, "valorTotal": number | null }
  ]
}

Regras:
- Valores monetários sem R$, apenas número (ex: 45.90)
- CNPJ no formato XX.XXX.XXX/XXXX-XX
- Se a foto estiver ilegível, retorne {"erro": "Imagem ilegível, tente novamente com melhor iluminação"}
- Retorne APENAS o JSON, sem markdown, sem explicação.`

const CARD_SYSTEM = `You are an expert at identifying trading cards from the world's top 10 TCGs.

SUPPORTED GAMES (use these exact game IDs):
- "pokemon" — Pokémon TCG (name: top-left above illustration, HP top-right, Pokémon logo)
- "magic" — Magic: The Gathering (name: top-center above art box, mana cost top-right, M/MTG branding)
- "yugioh" — Yu-Gi-Oh! (name: top-center in large text, level stars below name, Konami logo)
- "one_piece" — One Piece Card Game (name: top-center, OP-XX set code at bottom, Bandai)
- "lorcana" — Disney Lorcana (name: top-center stylized, inkwell/lore cost top-left, Disney branding)
- "digimon" — Digimon Card Game (name: top-center/left, play cost top-left, digivolution box)
- "gundam" — Gundam Card Game (name: top above mech illustration, Bandai logo)
- "star_wars" — Star Wars Unlimited (name: top above art, Star Wars branding, Fantasy Flight)
- "dragon_ball" — Dragon Ball Super / Fusion World (name: top above character art, DB logo, Bandai)
- "lol_riftbound" — League of Legends Riftbound (name: top above champion art, Riot Games)

Return a JSON object:
{
  "cardName": "string (exact English name as in official database)",
  "setName": "string | null",
  "setCode": "string | null (e.g. 'SV1', 'OP-09', 'MKM', 'BT-17')",
  "cardNumber": "string | null (e.g. '025/198')",
  "game": "pokemon | magic | yugioh | one_piece | lorcana | digimon | gundam | star_wars | dragon_ball | lol_riftbound | unknown",
  "language": "string (language printed on the card)",
  "edition": "string | null (e.g. '1st Edition', 'Unlimited', 'Prerelease')",
  "foilType": "string | null (e.g. 'holo', 'reverse holo', 'full art', 'foil', 'textured')",
  "confidence": "high | medium | low"
}

Rules:
- Use the EXACT English card name as known in the official database for that game.
- If the card is in another language, translate the name to English.
- For Yu-Gi-Oh, use the TCG (English) name, not the OCG (Japanese) name.
- Identify the game primarily by card frame design and logo, not just the art.
- If you cannot identify the card, return {"cardName": null, "confidence": "low", "game": "unknown"}
- Return ONLY valid JSON, no markdown, no explanation.`

export async function POST(request: NextRequest) {
  try {
    let image: string
    let mediaType: string
    let type: 'invoice' | 'card'

    const contentType = request.headers.get('content-type') || ''

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData()
      const file = formData.get('file') as File | null
      type = (formData.get('type') as string) as 'invoice' | 'card'
      if (!file || !type) {
        return NextResponse.json({ error: 'Missing file or type' }, { status: 400 })
      }
      let buffer = Buffer.from(await file.arrayBuffer())
      const isHeic = file.type.toLowerCase().includes('heic') || file.type.toLowerCase().includes('heif') || file.name?.toLowerCase().endsWith('.heic') || file.name?.toLowerCase().endsWith('.heif')

      if (isHeic) {
        try {
          const jpegBuf = await heicConvert({ buffer, format: 'JPEG', quality: 0.85 }) as Buffer
          buffer = Buffer.from(jpegBuf)
        } catch (heicErr) {
          console.error('HEIC conversion failed:', heicErr)
          return NextResponse.json({ error: 'Não foi possível converter HEIC. Tente enviar como JPEG.' }, { status: 422 })
        }
      }

      try {
        const jpeg = await sharp(buffer, { failOn: 'none' })
          .rotate()
          .resize({ width: 1600, withoutEnlargement: true })
          .jpeg({ quality: 85 })
          .toBuffer()
        image = jpeg.toString('base64')
        mediaType = 'image/jpeg'
      } catch (sharpErr) {
        console.error('Sharp conversion failed:', sharpErr)
        return NextResponse.json({
          error: `Não foi possível converter a imagem (${file.type || 'formato desconhecido'}). Use JPEG, PNG ou tire foto pela câmera.`,
        }, { status: 422 })
      }
    } else {
      const body = await request.json() as { image: string; mediaType?: string; type: 'invoice' | 'card' }
      image = body.image
      mediaType = body.mediaType || 'image/jpeg'
      type = body.type
    }

    if (!image || !type) {
      return NextResponse.json({ error: 'Missing image or type' }, { status: 400 })
    }

    if (!process.env.ANTHROPIC_API_KEY) {
      return NextResponse.json({ error: 'ANTHROPIC_API_KEY not configured' }, { status: 500 })
    }

    const systemPrompt = type === 'invoice' ? INVOICE_SYSTEM : CARD_SYSTEM
    const detectedMediaType = mediaType
    const isPdf = detectedMediaType === 'application/pdf'

    const { data: imageData, type: finalMediaType } = await ensureJpeg(image, detectedMediaType)

    const contentBlock: Record<string, unknown> = isPdf
      ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: imageData } }
      : { type: 'image', source: { type: 'base64', media_type: finalMediaType as string, data: imageData } }

    const response = await client.messages.create({
      model: 'claude-haiku-4-5',
      max_tokens: 4096,
      cache_control: { type: 'ephemeral' },
      system: [
        {
          type: 'text',
          text: systemPrompt,
          cache_control: { type: 'ephemeral' },
        },
      ],
      messages: [
        {
          role: 'user',
          content: [
            contentBlock as never,
            {
              type: 'text',
              text: type === 'invoice'
                ? isPdf
                  ? 'Esta é uma NF-e (nota fiscal eletrônica) em PDF. Extraia todos os dados.'
                  : 'Extraia todos os dados desta nota fiscal / cupom fiscal.'
                : 'Identify this trading card. Return the exact card name.',
            },
          ],
        },
      ],
    })

    const textBlock = response.content.find(b => b.type === 'text')
    if (!textBlock || textBlock.type !== 'text') {
      return NextResponse.json({ error: 'No text response from Claude' }, { status: 500 })
    }

    let parsed: unknown
    try {
      const raw = textBlock.text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim()
      parsed = JSON.parse(raw)
    } catch {
      parsed = { rawText: textBlock.text }
    }

    const usage = {
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
      cacheRead: response.usage.cache_read_input_tokens || 0,
      cacheCreation: response.usage.cache_creation_input_tokens || 0,
    }

    // Fire-and-forget audit log — never blocks the response.
    void emitOcrProcessed(type, parsed, usage, true)

    return NextResponse.json({ result: parsed, usage })
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) {
      return NextResponse.json({ error: 'Invalid ANTHROPIC_API_KEY' }, { status: 401 })
    }
    if (error instanceof Anthropic.RateLimitError) {
      return NextResponse.json({ error: 'Rate limited, try again shortly' }, { status: 429 })
    }
    if (error instanceof Anthropic.APIError) {
      return NextResponse.json({ error: `Claude API error: ${error.message}` }, { status: error.status || 500 })
    }
    console.error('OCR error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
