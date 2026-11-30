/**
 * Claude no servidor — chave, cliente e utilidades comuns às rotas de IA
 * do revenue/copiloto (migration 119). SOMENTE servidor.
 *
 * Chave: integração `ai` do hotel (provedor anthropic, chave própria) ou a
 * da plataforma (ANTHROPIC_API_KEY). Sem nenhuma, as rotas devolvem 503
 * `no_key` e a UI mostra o estado vazio.
 *
 * Modelo: Claude Opus 5.5 com pensamento adaptativo e fallback de recusa no
 * servidor (`fallbacks: 'default'`, beta server-side-fallback-2026-07-01).
 */
import 'server-only'
import Anthropic from '@anthropic-ai/sdk'
import { getPropertyIntegration, isUsable } from '@/lib/integrations/credentials.server'

export const AI_MODEL = 'claude-opus-5-5'
export const FALLBACK_BETA = 'server-side-fallback-2026-07-01'

export type KeySource = 'hotel' | 'platform'

export async function resolveAnthropicKey(
  propertyId: string,
): Promise<{ apiKey: string; source: KeySource } | null> {
  try {
    const ai = await getPropertyIntegration(propertyId, 'ai')
    if (isUsable(ai) && ai.provider === 'anthropic' && ai.secrets.api_key) {
      return { apiKey: ai.secrets.api_key, source: 'hotel' }
    }
  } catch {
    // Sem service key no ambiente: segue para a chave da plataforma.
  }
  const platform = process.env.ANTHROPIC_API_KEY
  return platform ? { apiKey: platform, source: 'platform' } : null
}

export function anthropicClient(apiKey: string): Anthropic {
  return new Anthropic({ apiKey, maxRetries: 2, timeout: 110_000 })
}

/** Texto final de uma resposta (ignora blocos de pensamento e de ferramenta). */
export function textOf(content: Anthropic.Beta.BetaContentBlock[]): string {
  return content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim()
}

/** Mensagem curta, em PT-BR, para erros da API (sem vazar detalhes). */
export function aiErrorMessage(e: unknown): { message: string; status: number } {
  if (e instanceof Anthropic.AuthenticationError) return { message: 'Chave da Anthropic recusada.', status: 502 }
  if (e instanceof Anthropic.PermissionDeniedError) return { message: 'Chave sem permissão para este modelo.', status: 502 }
  if (e instanceof Anthropic.RateLimitError) return { message: 'Limite de uso da IA atingido. Tente de novo em um minuto.', status: 429 }
  if (e instanceof Anthropic.BadRequestError) return { message: 'A IA recusou o pedido. Reformule a pergunta.', status: 400 }
  if (e instanceof Anthropic.APIConnectionTimeoutError) return { message: 'A IA demorou demais. Tente de novo em um momento.', status: 504 }
  if (e instanceof Anthropic.APIError) return { message: `IA indisponível (${e.status ?? 'erro'}).`, status: 502 }
  return { message: 'Falha ao contatar a IA.', status: 500 }
}

/**
 * Chamada de uma volta só (rascunho de review, resumo diário): sem
 * ferramentas, esforço baixo, com fallback de recusa.
 */
export async function generateText(opts: {
  apiKey: string
  system: string
  user: string
  maxTokens?: number
}): Promise<
  | { ok: true; text: string; inputTokens: number; outputTokens: number; model: string }
  | { ok: false; error: string; status: number }
> {
  const client = anthropicClient(opts.apiKey)
  try {
    const params = {
      model: AI_MODEL,
      max_tokens: opts.maxTokens ?? 8000,
      betas: [FALLBACK_BETA],
      thinking: { type: 'adaptive' },
      output_config: { effort: 'low' },
      system: opts.system,
      messages: [{ role: 'user', content: opts.user }],
      // Em recusa, a API reexecuta no modelo de fallback padrão.
      fallbacks: 'default',
    } as unknown as Anthropic.Beta.MessageCreateParamsNonStreaming
    const resp = await client.beta.messages.create(params)
    if ((resp.stop_reason as string) === 'refusal') {
      return { ok: false, error: 'A IA não pôde responder a este pedido.', status: 422 }
    }
    const text = textOf(resp.content)
    if (!text) return { ok: false, error: 'Resposta vazia da IA.', status: 502 }
    return {
      ok: true,
      text,
      inputTokens: resp.usage.input_tokens + (resp.usage.cache_read_input_tokens ?? 0),
      outputTokens: resp.usage.output_tokens,
      model: resp.model,
    }
  } catch (e) {
    const { message, status } = aiErrorMessage(e)
    return { ok: false, error: message, status }
  }
}

/** Data de hoje no fuso de Brasília (AAAA-MM-DD). */
export function todayBR(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

export function nowLabelBR(): string {
  return new Date().toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}
