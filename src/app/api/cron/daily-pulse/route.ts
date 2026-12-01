// Cron job diário consolidado — agenda 09:00 UTC (≈ 06:00 BRT).
//
// Roda 4 tarefas:
//   1. MyAllocator sync (channel manager — herdado do cron antigo)
//   2. Pre-arrival D-3 — gera comunicações pra reservas com check-in em 3 dias
//   3. Pre-arrival D-1 — idem pra check-in amanhã
//   4. Post-stay survey D+1 — gera + envia survey link pra checkouts de ontem
//
// Cria rows em reservation_communications status='queued' e, no fim,
// despacha a fila pelos canais conectados do hotel (WhatsApp Cloud API,
// Resend, Zenvia) via sendGuestMessage — ver
// src/lib/integrations/messaging/queue.server.ts. Sem credenciais, os
// itens continuam 'queued' (visíveis no detalhe da reserva, disparados
// manualmente pela recepção no botão do WhatsApp), como antes.
//
// Auth: Vercel Cron envia header Authorization: Bearer <CRON_SECRET>.

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { noStoreFetch } from '@/lib/supabase'
import { appUrl } from '@/lib/appUrl'
import { dispatchQueuedCommunications, type DispatchSummary } from '@/lib/integrations/messaging/queue.server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!
// Aceita ambos nomes (legacy SERVICE_ROLE_KEY e canonical SECRET_KEY)
// pra não quebrar deploys existentes; em prod o Vercel deve ter um dos dois.
const SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_SECRET_KEY ||
  ''
const CRON_SECRET = process.env.CRON_SECRET

function ymd(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export async function GET(req: NextRequest) {
  // FAIL CLOSED: rejeita se CRON_SECRET não estiver configurado em vez de
  // bypass silencioso. Endpoint usa service-role key — exposição é
  // crítica.
  if (!CRON_SECRET) {
    return NextResponse.json({ error: 'cron_misconfigured' }, { status: 503 })
  }
  if (!SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: 'service_key_missing' }, { status: 503 })
  }
  const auth = req.headers.get('authorization')
  if (auth !== `Bearer ${CRON_SECRET}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  // no-store: rota GET-only — sem isto o Next 14 guarda as RPCs no Data Cache (QA 2026-12)
  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
    global: { fetch: noStoreFetch },
  })

  const today = new Date()
  const inThreeDays = new Date(today); inThreeDays.setDate(inThreeDays.getDate() + 3)
  const tomorrow = new Date(today); tomorrow.setDate(tomorrow.getDate() + 1)
  const yesterday = new Date(today); yesterday.setDate(yesterday.getDate() - 1)

  const summary = {
    pre_arrival_d3_queued: 0,
    pre_arrival_d1_queued: 0,
    post_stay_survey_queued: 0,
    skipped_already_sent: 0,
    errors: [] as string[],
  }

  // ─── 1. Pre-arrival D-3 ─────────────────────────────────────────────
  // Busca reservas confirmed com check-in em 3 dias e que ainda não
  // receberam pre_arrival_d3 communication.
  try {
    const { data: d3Res } = await supabase
      .from('reservations')
      .select(`
        id, property_id, confirmation_code, primary_guest_id, channel,
        check_in_date, check_out_date,
        hotel_guests:primary_guest_id (full_name, phone, email),
        properties:property_id (name)
      `)
      .eq('check_in_date', ymd(inThreeDays))
      .in('status', ['confirmed', 'tentative'])

    for (const row of d3Res ?? []) {
      const r = row as unknown as {
        id: string; property_id: string; confirmation_code: string; primary_guest_id: string | null;
        check_in_date: string;
        hotel_guests: Array<{ full_name: string; phone: string | null; email: string | null }> | { full_name: string; phone: string | null; email: string | null } | null;
        properties: Array<{ name: string }> | { name: string } | null;
      }
      const guestObj = Array.isArray(r.hotel_guests) ? r.hotel_guests[0] : r.hotel_guests
      const propObj = Array.isArray(r.properties) ? r.properties[0] : r.properties
      // Skip se já enfileirou
      const { data: existing } = await supabase
        .from('reservation_communications')
        .select('id')
        .eq('reservation_id', r.id)
        .eq('kind', 'pre_arrival_d3')
        .limit(1)
      if (existing && existing.length > 0) {
        summary.skipped_already_sent += 1
        continue
      }

      if (!guestObj || !guestObj.phone) continue
      const firstName = guestObj.full_name?.split(' ')[0] ?? 'visitante'
      const hotelName = propObj?.name ?? 'hotel'
      const checkInLabel = new Date(r.check_in_date).toLocaleDateString('pt-BR', { day: '2-digit', month: 'long' })
      const content = `Olá ${firstName}, faltam 3 dias pra sua chegada no ${hotelName} (${checkInLabel}). Pra agilizar o check-in, preencha seus dados antecipadamente em /manager. Qualquer dúvida, é só responder.`

      await supabase.from('reservation_communications').insert({
        id: `comm-d3-${r.id}-${Date.now()}`,
        property_id: r.property_id,
        reservation_id: r.id,
        guest_id: r.primary_guest_id,
        kind: 'pre_arrival_d3',
        channel: 'whatsapp',
        recipient: guestObj.phone,
        content,
        status: 'queued',
      })
      summary.pre_arrival_d3_queued += 1
    }
  } catch (e) {
    summary.errors.push(`d3: ${e instanceof Error ? e.message : String(e)}`)
  }

  // ─── 2. Pre-arrival D-1 ─────────────────────────────────────────────
  try {
    const { data: d1Res } = await supabase
      .from('reservations')
      .select(`
        id, property_id, confirmation_code, primary_guest_id,
        check_in_date, arrival_time_estimate,
        hotel_guests:primary_guest_id (full_name, phone),
        properties:property_id (name)
      `)
      .eq('check_in_date', ymd(tomorrow))
      .in('status', ['confirmed', 'tentative'])

    for (const row of d1Res ?? []) {
      const r = row as unknown as {
        id: string; property_id: string; primary_guest_id: string | null;
        arrival_time_estimate: string | null;
        hotel_guests: { full_name: string; phone: string | null } | null;
        properties: { name: string } | null;
      }
      const { data: existing } = await supabase
        .from('reservation_communications')
        .select('id')
        .eq('reservation_id', r.id)
        .eq('kind', 'pre_arrival_d1')
        .limit(1)
      if (existing && existing.length > 0) {
        summary.skipped_already_sent += 1
        continue
      }
      const guestArr = (r as { hotel_guests?: unknown }).hotel_guests
      const guest = (Array.isArray(guestArr) ? guestArr[0] : guestArr) as { full_name: string; phone: string | null } | null
      const propArr = (r as { properties?: unknown }).properties
      const prop = (Array.isArray(propArr) ? propArr[0] : propArr) as { name: string } | null
      if (!guest || !guest.phone) continue
      const firstName = guest.full_name?.split(' ')[0] ?? 'visitante'
      const hotelName = prop?.name ?? 'hotel'
      const arrivalNote = r.arrival_time_estimate ? ` Você indicou chegada por volta de ${r.arrival_time_estimate}.` : ''
      const content = `Olá ${firstName}, te esperamos amanhã no ${hotelName}.${arrivalNote} Check-in a partir das 14h. Boa viagem!`

      await supabase.from('reservation_communications').insert({
        id: `comm-d1-${r.id}-${Date.now()}`,
        property_id: r.property_id,
        reservation_id: r.id,
        guest_id: r.primary_guest_id,
        kind: 'pre_arrival_d1',
        channel: 'whatsapp',
        recipient: guest.phone,
        content,
        status: 'queued',
      })
      summary.pre_arrival_d1_queued += 1
    }
  } catch (e) {
    summary.errors.push(`d1: ${e instanceof Error ? e.message : String(e)}`)
  }

  // ─── 3. Post-stay survey D+1 ────────────────────────────────────────
  try {
    const { data: outRes } = await supabase
      .from('reservations')
      .select(`
        id, property_id, primary_guest_id, check_out_date,
        hotel_guests:primary_guest_id (full_name, phone),
        properties:property_id (name)
      `)
      .eq('check_out_date', ymd(yesterday))
      .eq('status', 'checked_out')

    for (const row of outRes ?? []) {
      const r = row as unknown as {
        id: string; property_id: string; primary_guest_id: string | null;
        hotel_guests: { full_name: string; phone: string | null } | null;
        properties: { name: string } | null;
      }
      // Skip se já tem survey
      const { data: existing } = await supabase
        .from('reservation_post_stay_surveys')
        .select('id')
        .eq('reservation_id', r.id)
        .limit(1)
      if (existing && existing.length > 0) {
        summary.skipped_already_sent += 1
        continue
      }
      // Gera token + survey via insert direto (RPC requer auth context)
      const token = Buffer.from(crypto.randomUUID()).toString('base64')
        .replace(/[+/=]/g, c => c === '+' ? '-' : c === '/' ? '_' : '')
      const surveyId = `sv-cron-${r.id}-${Date.now()}`
      await supabase.from('reservation_post_stay_surveys').insert({
        id: surveyId,
        reservation_id: r.id,
        property_id: r.property_id,
        guest_id: r.primary_guest_id,
        token,
        expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
        status: 'pending',
      })

      const guestArr = (r as { hotel_guests?: unknown }).hotel_guests
      const guest = (Array.isArray(guestArr) ? guestArr[0] : guestArr) as { full_name: string; phone: string | null } | null
      const propArr = (r as { properties?: unknown }).properties
      const prop = (Array.isArray(propArr) ? propArr[0] : propArr) as { name: string } | null
      if (!guest || !guest.phone) continue
      const firstName = guest.full_name?.split(' ')[0] ?? 'visitante'
      const hotelName = prop?.name ?? 'hotel'
      const url = `${appUrl()}/book/survey/${token}`
      const content = `Olá ${firstName}, esperamos que sua estadia no ${hotelName} tenha sido ótima. Sua opinião nos ajuda muito — leva 30 segundos: ${url}`

      await supabase.from('reservation_communications').insert({
        id: `comm-survey-${r.id}-${Date.now()}`,
        property_id: r.property_id,
        reservation_id: r.id,
        guest_id: r.primary_guest_id,
        kind: 'post_stay_survey',
        channel: 'whatsapp',
        recipient: guest.phone,
        content,
        status: 'queued',
      })
      summary.post_stay_survey_queued += 1
    }
  } catch (e) {
    summary.errors.push(`survey: ${e instanceof Error ? e.message : String(e)}`)
  }

  // ─── 3b. Despacho da fila de mensagens ──────────────────────────────
  let dispatch: DispatchSummary | null = null
  try {
    dispatch = await dispatchQueuedCommunications()
  } catch (e) {
    summary.errors.push(`dispatch: ${e instanceof Error ? e.message : String(e)}`)
  }

  // ─── 4. MyAllocator sync stub (placeholder) ─────────────────────────
  // O cron antigo só rodava sync. Mantemos chamada se a tabela
  // channel_connections tiver alguma conexão ativa.
  try {
    const { data: conns } = await supabase
      .from('channel_connections')
      .select('id, vendor, status')
      .eq('status', 'connected')
    summary.errors.push(...(conns ?? []).map(c =>
      `myallocator: provider connection ${(c as { vendor: string }).vendor} stub — sync real depende de credenciais MyAllocator`,
    ))
  } catch {
    // ignore
  }

  return NextResponse.json({
    ok: true,
    ran_at: new Date().toISOString(),
    summary,
    dispatch,
  })
}
