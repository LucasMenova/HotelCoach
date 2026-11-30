'use client'

import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft, LogIn, LogOut, Ban, Plus, X,
  DollarSign, Mail, Phone, User as UserIcon, BedDouble,
  UserX, Move, Pencil, Split, Receipt, CreditCard, RotateCcw,
  RotateCw, ArrowRightLeft, Printer, Send, Link as LinkIcon, Star,
  History, ChevronDown, ChevronUp, Paperclip, Upload, Trash2,
  FileText, MessageSquare, Ticket, Lock, Inbox,
} from 'lucide-react'
import { WhatsAppButton } from '@/components/shared/WhatsAppButton'
import { displayPhone, defaultMessageFor, whatsappUrl } from '@/lib/whatsapp'
import { translateRpcError as translateRpc } from '@/lib/rpc-errors'
import { downloadFolioPdf, downloadVoucherPdf } from '@/lib/folio-pdf'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { Reveal } from '@/components/fx/Motion'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import {
  reservationMapper, reservationItemMapper, hotelGuestMapper,
  roomMapper, roomTypeMapper, folioMapper, folioItemMapper,
} from '@/lib/db-mappers'
import { emitClientEvent } from '@/lib/client-events'
import { ChargeDialog } from '@/components/payments'
import { ReservationInbox } from '@/components/inbox/ReservationInbox'
import { ReservationPortalCard } from '@/components/stay/ReservationPortalCard'
import { PreCheckinEvidence } from '@/components/checkin/PreCheckinEvidence'
import { FnrhForm } from '@/components/fiscal/FnrhForm'
import { FolioTaxPanel } from '@/components/fiscal/FolioTaxPanel'
import type {
  Reservation, ReservationItem, HotelGuest, Room, RoomType,
  Folio, FolioItem, FolioItemKind, FolioPaymentMethod,
} from '@/lib/types'
import { cn, getBcpLocaleNow } from '@/lib/utils'

// Wrapper local pra manter assinatura existente — delega pro helper
// compartilhado em lib/rpc-errors que já trata todos os RAISE EXCEPTION
// das RPCs SQL (status-locked, overbooking, balance due, etc.) usando
// translations.ts pra PT/EN/ES.
function translateRpcError(err: { code?: string; message?: string } | null, t: (k: string) => string): string {
  return translateRpc(err, t)
}

type AttachmentRow = {
  id: string
  kind: 'contract' | 'payment_proof' | 'voucher' | 'document' | 'email' | 'other'
  storage_path: string
  file_name: string
  mime_type: string | null
  size_bytes: number | null
  description: string | null
  uploaded_at: string
}

type CommunicationRow = {
  id: string
  kind: string
  channel: string
  recipient: string
  subject: string | null
  content: string
  status: string
  sent_at: string | null
  created_at: string
}

const ATTACHMENT_KIND_LABEL: Record<AttachmentRow['kind'], string> = {
  contract: 'Contrato',
  payment_proof: 'Comprovante',
  voucher: 'Voucher',
  document: 'Documento',
  email: 'E-mail',
  other: 'Outro',
}

type HistoryEvent = {
  id: string
  event_type: string
  actor_id: string | null
  actor_name: string | null
  entity_type: string
  entity_id: string
  payload: Record<string, unknown>
  created_at: string
}

// Labels PT-BR pra event_type — espelhamento do que é exibido em
// /manager/audit, mas focado nos eventos que tocam reserva/folio.
const RES_EVENT_LABELS: Record<string, { label: string; tone: 'sage' | 'clay' | 'alert' | 'attention' | 'neutral' }> = {
  'reservation.created':        { label: 'Reserva criada', tone: 'sage' },
  'reservation.confirmed':      { label: 'Reserva confirmada', tone: 'sage' },
  'reservation.checked_in':     { label: 'Check-in', tone: 'sage' },
  'reservation.checked_out':    { label: 'Check-out', tone: 'sage' },
  'reservation.cancelled':      { label: 'Reserva cancelada', tone: 'alert' },
  'reservation.no_show':        { label: 'No-show', tone: 'alert' },
  'reservation.reverted':       { label: 'Reserva reativada', tone: 'clay' },
  'reservation.updated':        { label: 'Reserva editada', tone: 'attention' },
  'room.assigned':              { label: 'Quarto atribuído', tone: 'sage' },
  'folio.opened':               { label: 'Folio aberto', tone: 'neutral' },
  'folio.charge_posted':        { label: 'Lançamento', tone: 'neutral' },
  'folio.payment_posted':       { label: 'Pagamento', tone: 'sage' },
  'folio.split':                { label: 'Folio dividido', tone: 'clay' },
  'folio.item_voided':          { label: 'Lançamento estornado', tone: 'alert' },
  'folio.item_transferred':     { label: 'Lançamento transferido', tone: 'clay' },
  'folio.proforma_sent':        { label: 'Pré-fatura enviada', tone: 'neutral' },
  'fiscal.invoice_cancelled':   { label: 'NF cancelada', tone: 'alert' },
  'guest.fnrh_submitted':       { label: 'FNRH enviado', tone: 'sage' },
}
function eventLabel(evType: string): string {
  return RES_EVENT_LABELS[evType]?.label ?? evType
}
function eventTone(evType: string): string {
  const tone = RES_EVENT_LABELS[evType]?.tone ?? 'neutral'
  return {
    sage: 'bg-status-ready-soft text-status-ready-text border-status-ready-border',
    clay: 'bg-clay-50 text-clay-600 border-clay-200',
    alert: 'bg-status-alert-soft text-status-alert-text border-status-alert-border',
    attention: 'bg-status-attention-soft text-status-attention-text border-status-attention-border',
    neutral: 'bg-bone-100 text-ink-500 border-bone-300',
  }[tone]
}

// Chip de status da reserva — paleta status-* (mesma da lista)
const RES_STATUS_CHIP: Record<Reservation['status'], string> = {
  tentative:   'bg-status-attention-soft text-status-attention-text border-status-attention-border',
  confirmed:   'bg-status-progress-soft text-status-progress-text border-status-progress-border',
  checked_in:  'bg-status-ready text-bone-50 border-status-ready',
  checked_out: 'bg-bone-200 text-ink-400 border-bone-300',
  cancelled:   'bg-status-alert-soft text-status-alert-text border-status-alert-border',
  no_show:     'bg-clay-50 text-clay-600 border-clay-200',
}

// Tom do tipo de lançamento no folio
function folioKindTone(kind: FolioItemKind): string {
  if (kind === 'payment') return 'bg-status-ready-soft text-status-ready-text border-status-ready-border'
  if (kind === 'refund' || kind === 'discount') return 'bg-clay-50 text-clay-600 border-clay-200'
  if (kind === 'adjustment') return 'bg-status-attention-soft text-status-attention-text border-status-attention-border'
  return 'bg-bone-100 text-ink-500 border-bone-300'
}

type ChargeForm = {
  kind: FolioItemKind
  description: string
  amount: string
  paymentMethod: FolioPaymentMethod | ''
}

const emptyCharge: ChargeForm = {
  kind: 'extra', description: '', amount: '', paymentMethod: '',
}

// Local-timezone-safe YMD (avoids toISOString() UTC drift at midnight)
function toYmd(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export default function ReservationDetailPage() {
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const { t, tt } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser } = useAuth()
  const propertyId = currentProperty?.id
  const reservationId = params.id

  const [loading, setLoading] = useState(true)
  const [res, setRes] = useState<Reservation | null>(null)
  const [items, setItems] = useState<ReservationItem[]>([])
  const [guest, setGuest] = useState<HotelGuest | null>(null)
  const [folios, setFolios] = useState<Folio[]>([])
  const [folio, setFolio] = useState<Folio | null>(null)
  const [folioItems, setFolioItems] = useState<FolioItem[]>([])
  const [rooms, setRooms] = useState<Room[]>([])
  const [roomTypes, setRoomTypes] = useState<RoomType[]>([])
  const [companionGuests, setCompanionGuests] = useState<HotelGuest[]>([])
  const [showCharge, setShowCharge] = useState(false)
  const [showChargeDialog, setShowChargeDialog] = useState(false)
  const [chargeForm, setChargeForm] = useState<ChargeForm>(emptyCharge)
  const [showCancel, setShowCancel] = useState(false)
  const [cancelReason, setCancelReason] = useState('')
  const [showNoShow, setShowNoShow] = useState(false)
  const [showMoveRoom, setShowMoveRoom] = useState(false)
  const [moveRoomTarget, setMoveRoomTarget] = useState('')
  const [showEdit, setShowEdit] = useState(false)
  const [editForm, setEditForm] = useState({
    checkInDate: '', checkOutDate: '', adults: '1', children: '0',
  })
  const [showSplit, setShowSplit] = useState(false)
  const [splitTargetGuestId, setSplitTargetGuestId] = useState<string>('') // '' = company
  const [splitSelectedItems, setSplitSelectedItems] = useState<Set<string>>(new Set())
  const [showRevert, setShowRevert] = useState(false)
  const [voidTarget, setVoidTarget] = useState<FolioItem | null>(null)
  const [voidReason, setVoidReason] = useState('')
  const [transferTarget, setTransferTarget] = useState<FolioItem | null>(null)
  const [transferToFolio, setTransferToFolio] = useState('')
  const [transferReason, setTransferReason] = useState('')
  const [showProforma, setShowProforma] = useState(false)
  // Sprint 10 — pré-checkin + survey
  const [showCheckinLink, setShowCheckinLink] = useState(false)
  const [checkinUrl, setCheckinUrl] = useState<string | null>(null)
  // Sprint 11 — histórico (event_log) da reserva
  const [history, setHistory] = useState<HistoryEvent[]>([])
  const [infoTab, setInfoTab] = useState<'history' | 'attachments' | 'comms' | 'inbox'>('history')
  // Night audit (118): explica por que ações da reserva estão travadas.
  const [auditLock, setAuditLock] = useState<{ closedThrough: string | null; reasons: { action: string; message: string }[] } | null>(null)
  useEffect(() => {
    if (!reservationId) return
    let cancelled = false
    supabase.rpc('night_audit_lock_status', { p_reservation_id: reservationId }).then(({ data, error }) => {
      if (cancelled || error || !data) return
      const r = data as { ok: boolean; locked?: boolean; closed_through?: string | null; reasons?: { action: string; message: string }[] }
      setAuditLock(r.ok && r.locked ? { closedThrough: r.closed_through ?? null, reasons: r.reasons ?? [] } : null)
    })
    return () => { cancelled = true }
  }, [reservationId, folioItems.length])
  const [historyExpandedId, setHistoryExpandedId] = useState<string | null>(null)
  // Round A1 — anexos (gap Sprint 9)
  const [attachments, setAttachments] = useState<AttachmentRow[]>([])
  const [uploadKind, setUploadKind] = useState<AttachmentRow['kind']>('document')
  const [uploadDescription, setUploadDescription] = useState('')
  const [uploading, setUploading] = useState(false)
  // Round B2 — comunicações (gap Sprint 10)
  const [communications, setCommunications] = useState<CommunicationRow[]>([])
  // Sprint 12 — promo code + cancellation fee preview + source detail
  const [promoCode, setPromoCode] = useState('')
  const [appliedPromo, setAppliedPromo] = useState<{ code: string; name: string; discount: number } | null>(null)
  const [showPromoForm, setShowPromoForm] = useState(false)
  const [cancelFeePreview, setCancelFeePreview] = useState<{
    feeAmount: number
    feePct: number
    feeKind: string
    hoursBeforeCheckin: number | null
    freeWindowHours: number | null
  } | null>(null)
  const [showSourceEdit, setShowSourceEdit] = useState(false)
  const [sourceForm, setSourceForm] = useState({
    sourceCategory: '' as '' | 'direct' | 'ota' | 'corporate' | 'walk_in' | 'agency' | 'event' | 'group' | 'loyalty',
    sourceSubcategory: '',
    commissionPct: '',
  })
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    // usePageBootstrap só chama load() com auth e propriedade resolvidas.
    if (!propertyId || !reservationId) return
    setLoading(true)
    try {
      const { data: rData, error: rErr } = await supabase
        .from('reservations').select('*')
        .eq('id', reservationId).eq('property_id', propertyId).maybeSingle()
      if (rErr) { toast.error(rErr.message); return }
      if (!rData) { toast.error(t('res.notFound')); router.push('/manager/reservations'); return }
      const reservation = reservationMapper.fromDb(rData)
      setRes(reservation)

      const [itemsRes, foliosRes, roomsRes, typesRes] = await Promise.all([
        supabase.from('reservation_items').select('*').eq('reservation_id', reservationId),
        supabase.from('folios').select('*').eq('reservation_id', reservationId).order('opened_at'),
        supabase.from('rooms').select('*').eq('property_id', propertyId).eq('active', true).order('number'),
        supabase.from('room_types').select('*').eq('property_id', propertyId).order('display_order'),
      ])
      const loadedItems = (itemsRes.data ?? []).map(reservationItemMapper.fromDb)
      setItems(loadedItems)
      setRooms((roomsRes.data ?? []).map(roomMapper.fromDb))
      setRoomTypes((typesRes.data ?? []).map(roomTypeMapper.fromDb))

      if (reservation.primaryGuestId) {
        const { data: gData } = await supabase
          .from('hotel_guests').select('*')
          .eq('id', reservation.primaryGuestId).maybeSingle()
        if (gData) setGuest(hotelGuestMapper.fromDb(gData))
      }

      // All folios for this reservation (primary + any splits). We still
      // highlight the "first" one as the default folio for the charge UI,
      // but now the split modal needs the list too.
      const allFolios = (foliosRes.data ?? []).map(folioMapper.fromDb)
      setFolios(allFolios)
      const primaryFolio = allFolios[0] ?? null
      setFolio(primaryFolio)
      if (primaryFolio) {
        const { data: fiData } = await supabase
          .from('folio_items').select('*')
          .eq('folio_id', primaryFolio.id)
          .order('posted_at')
        setFolioItems((fiData ?? []).map(folioItemMapper.fromDb))
      }

      // Companion guests — everyone in guest_stays for this reservation's
      // item(s) EXCEPT the primary. Used by the split-folio picker so Lucas
      // can send a sub-folio to an accompanying guest.
      const itemIds = loadedItems.map(it => it.id)
      if (itemIds.length > 0) {
        const { data: staysData } = await supabase
          .from('guest_stays')
          .select('hotel_guest_id, is_primary')
          .in('reservation_item_id', itemIds)
        const companionIds = Array.from(new Set(
          (staysData ?? [])
            .filter(s => !s.is_primary && s.hotel_guest_id !== reservation.primaryGuestId)
            .map(s => s.hotel_guest_id as string)
            .filter(Boolean),
        ))
        if (companionIds.length > 0) {
          const { data: companionsData } = await supabase
            .from('hotel_guests').select('*')
            .in('id', companionIds)
          setCompanionGuests((companionsData ?? []).map(hotelGuestMapper.fromDb))
        } else {
          setCompanionGuests([])
        }
      } else {
        setCompanionGuests([])
      }

      // Sprint 11 — histórico (event_log) da reserva específica.
      // Cobre: events com entity_id = reservation.id (reserva direto)
      // + events de folios/items dela (via filtro client-side por payload.reservationId
      // ou folio_id matching). Pra MVP, busca os 2 cenários em paralelo:
      // (1) entity_type='reservation' AND entity_id=res.id
      // (2) qualquer event com payload->reservationId = res.id
      const [byEntity, byPayload] = await Promise.all([
        supabase.rpc('audit_log_search', {
          p_property_id: propertyId,
          p_event_type: null,
          p_entity_type: 'reservation',
          p_entity_id: reservationId,
          p_actor_id: null,
          p_from_date: null,
          p_to_date: null,
          p_limit: 100,
        }),
        // Busca eventos cujo payload referencia esta reserva (folio.*, room.*).
        // Filtra client-side já que pgsql jsonb path é desnecessário pra
        // volume tão pequeno (1 reserva = ~50 eventos no máximo).
        supabase.from('event_log').select('id, event_type, actor_id, entity_type, entity_id, payload, created_at')
          .eq('property_id', propertyId)
          .or(`entity_id.eq.${reservationId},payload->>reservationId.eq.${reservationId}`)
          .order('created_at', { ascending: false })
          .limit(150),
      ])

      const eventsMap = new Map<string, HistoryEvent>()
      if (byEntity.data && (byEntity.data as { ok: boolean; events?: HistoryEvent[] }).ok) {
        ;((byEntity.data as { events: HistoryEvent[] }).events).forEach(ev => eventsMap.set(ev.id, ev))
      }
      const actorIds = new Set<string>()
      ;(byPayload.data ?? []).forEach((row) => {
        const r = row as { id: string; event_type: string; actor_id: string | null;
          entity_type: string; entity_id: string;
          payload: Record<string, unknown>; created_at: string }
        if (!eventsMap.has(r.id)) {
          eventsMap.set(r.id, { ...r, actor_name: null })
          if (r.actor_id) actorIds.add(r.actor_id)
        }
      })

      // Resolve actor_name pra os eventos que vieram por payload (não tem JOIN)
      if (actorIds.size > 0) {
        const { data: profs } = await supabase.from('profiles')
          .select('id, name').in('id', Array.from(actorIds))
        const profMap = new Map((profs ?? []).map(p => [p.id, p.name as string | null]))
        eventsMap.forEach((ev, key) => {
          if (!ev.actor_name && ev.actor_id) {
            eventsMap.set(key, { ...ev, actor_name: profMap.get(ev.actor_id) ?? null })
          }
        })
      }

      setHistory(Array.from(eventsMap.values()).sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      ))

      // Round A1 — anexos
      const { data: attRows } = await supabase
        .from('reservation_attachments').select('*')
        .eq('reservation_id', reservationId)
        .order('uploaded_at', { ascending: false })
      setAttachments((attRows ?? []) as AttachmentRow[])

      // Round B2 — comunicações
      const { data: commRows } = await supabase
        .from('reservation_communications')
        .select('id, kind, channel, recipient, subject, content, status, sent_at, created_at')
        .eq('reservation_id', reservationId)
        .order('created_at', { ascending: false })
        .limit(50)
      setCommunications((commRows ?? []) as CommunicationRow[])
    } finally {
      setLoading(false)
    }
  }, [propertyId, reservationId, router, t])

  usePageBootstrap(load, setLoading)

  // Sprint 12 — derive applied promo info pra exibir + atualizar form fonte
  useEffect(() => {
    if (!res?.promoCodeId) {
      setAppliedPromo(null)
      return
    }
    void (async () => {
      const { data } = await supabase
        .from('promo_codes')
        .select('code, name')
        .eq('id', res.promoCodeId!)
        .maybeSingle()
      const useRow = await supabase
        .from('promo_code_uses')
        .select('applied_amount')
        .eq('reservation_id', res.id)
        .eq('promo_code_id', res.promoCodeId!)
        .maybeSingle()
      if (data) {
        setAppliedPromo({
          code: data.code as string,
          name: data.name as string,
          discount: Number(useRow.data?.applied_amount ?? 0),
        })
      }
    })()
  }, [res?.promoCodeId, res?.id])

  // Sprint 12 — sync source form com reserva atual
  useEffect(() => {
    if (!res) return
    setSourceForm({
      sourceCategory: (res.sourceCategory ?? '') as typeof sourceForm.sourceCategory,
      sourceSubcategory: res.sourceSubcategory ?? '',
      commissionPct: res.commissionPct != null ? String(res.commissionPct) : '',
    })
  }, [res?.id, res?.sourceCategory, res?.sourceSubcategory, res?.commissionPct])

  // Sprint 12 — pré-calcula taxa de cancelamento se status permite
  useEffect(() => {
    if (!res || !['confirmed', 'tentative', 'checked_in'].includes(res.status)) {
      setCancelFeePreview(null)
      return
    }
    void (async () => {
      const { data, error } = await supabase.rpc('calculate_cancellation_fee', {
        p_reservation_id: res.id,
        p_cancel_at: new Date().toISOString(),
      })
      if (error || !data) return
      const r = data as {
        ok: boolean
        fee_amount: number
        fee_pct: number
        fee_kind: string
        hours_before_checkin: number | null
        free_window_hours: number | null
      }
      if (r.ok) {
        setCancelFeePreview({
          feeAmount: r.fee_amount,
          feePct: r.fee_pct,
          feeKind: r.fee_kind,
          hoursBeforeCheckin: r.hours_before_checkin,
          freeWindowHours: r.free_window_hours,
        })
      }
    })()
  }, [res?.id, res?.status, res?.totalAmount])

  const applyPromoCode = async () => {
    if (!res || !promoCode.trim()) return
    setBusy(true)
    const { data, error } = await supabase.rpc('apply_promo_code', {
      p_reservation_id: res.id,
      p_code: promoCode.trim().toUpperCase(),
    })
    if (error) {
      toast.error(translateRpcError(error, t))
      setBusy(false); return
    }
    const r = data as { ok: boolean; discount_amount: number; new_total: number; promo_name: string }
    if (r.ok) {
      toast.success(`${r.promo_name}: -R$ ${r.discount_amount.toFixed(2)}`)
      setPromoCode('')
      setShowPromoForm(false)
      await load()
    }
    setBusy(false)
  }

  const removePromoCode = async () => {
    if (!res) return
    if (!confirm('Remover código promocional? O desconto será revertido.')) return
    setBusy(true)
    const { data, error } = await supabase.rpc('remove_promo_code', { p_reservation_id: res.id })
    if (error) {
      toast.error(translateRpcError(error, t))
      setBusy(false); return
    }
    const r = data as { ok: boolean; restored_amount: number }
    if (r.ok) {
      toast.success(`Desconto revertido: +R$ ${r.restored_amount.toFixed(2)}`)
      setAppliedPromo(null)
      await load()
    }
    setBusy(false)
  }

  const saveSource = async () => {
    if (!res) return
    setBusy(true)
    const total = res.totalAmount
    const pct = sourceForm.commissionPct ? parseFloat(sourceForm.commissionPct) : 0
    const commissionAmount = total * pct / 100
    const { error } = await supabase
      .from('reservations')
      .update({
        source_category: sourceForm.sourceCategory || null,
        source_subcategory: sourceForm.sourceSubcategory.trim() || null,
        commission_pct: pct || null,
        commission_amount: commissionAmount || null,
      })
      .eq('id', res.id)
    if (error) { toast.error(error.message); setBusy(false); return }
    toast.success('Origem atualizada')
    setShowSourceEdit(false)
    setBusy(false)
    await load()
  }

  const roomTypeById = useMemo(() => {
    const m = new Map<string, RoomType>()
    roomTypes.forEach(rt => m.set(rt.id, rt))
    return m
  }, [roomTypes])

  const availableRooms = useMemo(() => {
    if (!items[0]) return rooms
    const typeId = items[0].roomTypeId
    return rooms.filter(r =>
      r.roomTypeId === typeId &&
      r.status !== 'out_of_order' &&
      r.status !== 'maintenance',
    )
  }, [rooms, items])

  // Room assignment (initial or change). Uses move_reservation_room which
  // handles both the null→room case (plain assign) and the room→room case
  // (move). The EXCLUDE constraint on the server blocks overbooking.
  const assignRoom = async (roomId: string) => {
    if (!propertyId || !items[0] || !res) return
    setBusy(true)
    const { error } = await supabase.rpc('move_reservation_room', {
      p_item_id: items[0].id,
      p_new_room_id: roomId,
    })
    if (error) {
      toast.error(translateRpcError(error, t))
      setBusy(false); return
    }

    emitClientEvent({
      type: 'room.assigned',
      entityType: 'reservation_item', entityId: items[0].id, propertyId,
      payload: { reservationId: res.id, roomId, actorId: currentUser?.id },
    })
    toast.success(t('res.roomAssigned'))
    setBusy(false)
    await load()
  }

  // Atomic check-in — server-side RPC posts any missing nightly charges,
  // updates reservation/room/guest_stay and emits events in a single tx.
  const checkIn = async () => {
    if (!propertyId || !res || !items[0]) return
    if (!items[0].roomId) { toast.error(t('res.assignRoomFirst')); return }
    setBusy(true)
    const { data, error } = await supabase.rpc('check_in_reservation', {
      p_reservation_id: res.id,
    })
    if (error) {
      toast.error(translateRpcError(error, t))
      setBusy(false); return
    }
    const posted = (data as { postedNights?: number } | null)?.postedNights ?? 0
    // Mirror the server event to the event log bridge so other surfaces
    // that still listen via the client bridge pick up the change.
    emitClientEvent({
      type: 'reservation.checked_in',
      entityType: 'reservation', entityId: res.id, propertyId,
      payload: { roomId: items[0].roomId, postedNights: posted, actorId: currentUser?.id },
    })
    toast.success(posted > 0
      ? `${t('res.checkedIn')} · ${t('res.nightlyPosted')}`
      : t('res.checkedIn'))
    setBusy(false)
    await load()
  }

  // Atomic check-out — RPC tops up any missing nightlies first, then
  // validates the folio balance server-side (returns 22023 if unpaid).
  const checkOut = async () => {
    if (!propertyId || !res || !items[0]) return
    setBusy(true)
    const { data, error } = await supabase.rpc('check_out_reservation', {
      p_reservation_id: res.id,
    })
    if (error) {
      // The RPC raises with "Folio balance …" when there's money owed;
      // translate that into the existing balanceDue toast so the UX
      // reads naturally instead of the raw SQL error.
      if (error.message && /Folio balance/i.test(error.message)) {
        toast.error(t('res.balanceDue'))
      } else {
        toast.error(translateRpcError(error, t))
      }
      setBusy(false)
      await load()   // refresh so any freshly-posted nights show up
      return
    }
    emitClientEvent({
      type: 'reservation.checked_out',
      entityType: 'reservation', entityId: res.id, propertyId,
      payload: { postedNights: (data as { postedNights?: number } | null)?.postedNights ?? 0, actorId: currentUser?.id },
    })
    toast.success(t('res.checkedOut'))
    setBusy(false)
    await load()
  }

  const openCancel = () => { setCancelReason(''); setShowCancel(true) }

  const confirmCancel = async () => {
    if (!propertyId || !res) return
    const reason = cancelReason.trim()
    setBusy(true)
    const { data, error } = await supabase.rpc('cancel_reservation', {
      p_reservation_id: res.id,
      p_reason: reason || null,
    })
    if (error) {
      toast.error(translateRpcError(error, t))
      setBusy(false); return
    }
    const roomReleased = !!(data as { roomReleased?: boolean } | null)?.roomReleased
    emitClientEvent({
      type: 'reservation.cancelled',
      entityType: 'reservation', entityId: res.id, propertyId,
      payload: { reason: reason || null, actorId: currentUser?.id },
    })
    toast.success(roomReleased ? `${t('res.cancelled')} · ${t('res.roomNowAvailable')}` : t('res.cancelled'))
    setShowCancel(false); setCancelReason(''); setBusy(false)
    await load()
  }

  // No-show — only for reservations whose arrival day has passed without
  // check-in. The RPC voids the folio and releases the room atomically.
  const openNoShow = () => setShowNoShow(true)

  const confirmNoShow = async () => {
    if (!propertyId || !res) return
    setBusy(true)
    const { data, error } = await supabase.rpc('mark_no_show', {
      p_reservation_id: res.id,
    })
    if (error) {
      toast.error(translateRpcError(error, t))
      setBusy(false); return
    }
    const roomReleased = !!(data as { roomReleased?: boolean } | null)?.roomReleased
    emitClientEvent({
      type: 'reservation.no_show',
      entityType: 'reservation', entityId: res.id, propertyId,
      payload: { actorId: currentUser?.id },
    })
    toast.success(roomReleased
      ? `${t('res.noShowDone')} · ${t('res.roomNowAvailable')}`
      : t('res.noShowDone'))
    setShowNoShow(false); setBusy(false)
    await load()
  }

  // Move room — works for pending/assigned/in-house reservations. The
  // EXCLUDE constraint enforces the date-range invariant even if the
  // UI filter misses something.
  const openMoveRoom = () => { setMoveRoomTarget(''); setShowMoveRoom(true) }

  const confirmMoveRoom = async () => {
    if (!propertyId || !res || !items[0]) return
    if (!moveRoomTarget) { toast.error(t('res.pickRoom')); return }
    if (moveRoomTarget === items[0].roomId) { toast.error(t('res.moveRoomSamePicker')); return }
    setBusy(true)
    const { error } = await supabase.rpc('move_reservation_room', {
      p_item_id: items[0].id,
      p_new_room_id: moveRoomTarget,
    })
    if (error) {
      toast.error(translateRpcError(error, t))
      setBusy(false); return
    }
    emitClientEvent({
      type: 'room.assigned',
      entityType: 'reservation_item', entityId: items[0].id, propertyId,
      payload: { reservationId: res.id, roomId: moveRoomTarget, actorId: currentUser?.id },
    })
    toast.success(t('res.moveRoomDone'))
    setShowMoveRoom(false); setMoveRoomTarget(''); setBusy(false)
    await load()
  }

  // Edit reservation — only for tentative/confirmed (server RPC re-enforces).
  // Prefills form with current dates/occupancy so the user mostly just changes
  // whatever is different.
  const openEdit = () => {
    if (!res) return
    setEditForm({
      checkInDate: toYmd(res.checkInDate),
      checkOutDate: toYmd(res.checkOutDate),
      adults: String(res.adults),
      children: String(res.children),
    })
    setShowEdit(true)
  }

  const confirmEdit = async () => {
    if (!propertyId || !res) return
    const adults = parseInt(editForm.adults, 10)
    const children = parseInt(editForm.children, 10)

    // Lightweight client-side guards — the RPC has the real logic, but
    // catching obvious mistakes here avoids a round-trip.
    if (!editForm.checkInDate || !editForm.checkOutDate) {
      toast.error(t('res.editInvalidDates')); return
    }
    if (editForm.checkOutDate <= editForm.checkInDate) {
      toast.error(t('res.editInvalidDates')); return
    }
    if (isNaN(adults) || adults < 1) {
      toast.error(t('res.editOccupancyExceeded')); return
    }
    if (isNaN(children) || children < 0) {
      toast.error(t('res.editOccupancyExceeded')); return
    }

    setBusy(true)
    const { data, error } = await supabase.rpc('edit_reservation', {
      p_reservation_id: res.id,
      p_check_in_date: editForm.checkInDate,
      p_check_out_date: editForm.checkOutDate,
      p_adults: adults,
      p_children: children,
    })
    if (error) {
      // Map common server errors to friendly copy. Occupancy and status
      // checks raise 22023 with specific English prefixes (see migration 031).
      const msg = error.message ?? ''
      if (/Cannot edit reservation in status/i.test(msg)) {
        toast.error(t('res.editStatusLocked'))
      } else if (/Tipo de quarto aceita at\u00e9|exceeds? max/i.test(msg)) {
        toast.error(t('res.editOccupancyExceeded'))
      } else if (/check_out.*posterior|check_out_date.*check_in_date/i.test(msg)) {
        toast.error(t('res.editInvalidDates'))
      } else {
        toast.error(translateRpcError(error, t))
      }
      setBusy(false); return
    }

    const newTotal = (data as { newTotal?: number } | null)?.newTotal
    emitClientEvent({
      type: 'reservation.updated',
      entityType: 'reservation', entityId: res.id, propertyId,
      payload: {
        checkInDate: editForm.checkInDate,
        checkOutDate: editForm.checkOutDate,
        adults, children,
        newTotal,
        actorId: currentUser?.id,
      },
    })
    toast.success(t('res.editDone'))
    setShowEdit(false); setBusy(false)
    await load()
  }

  // Split folio — opens a modal where Lucas picks a target holder (a
  // companion guest or "Company" = no guest) and checks which folio_items
  // should move to the new folio. Server RPC validates everything.
  const openSplit = () => {
    setSplitTargetGuestId('')                  // default = company
    setSplitSelectedItems(new Set())           // nothing selected yet
    setShowSplit(true)
  }

  const toggleSplitItem = (itemId: string) => {
    setSplitSelectedItems(prev => {
      const next = new Set(prev)
      if (next.has(itemId)) next.delete(itemId)
      else next.add(itemId)
      return next
    })
  }

  const confirmSplit = async () => {
    if (!propertyId || !folio) return
    const idsToMove = Array.from(splitSelectedItems)
    if (idsToMove.length === 0) {
      toast.error(t('res.splitItemsEmpty')); return
    }
    if (idsToMove.length >= folioItems.length) {
      toast.error(t('res.splitItemsAll')); return
    }

    setBusy(true)
    const { data, error } = await supabase.rpc('split_folio', {
      p_source_folio_id: folio.id,
      p_new_primary_guest_id: splitTargetGuestId || null,
      p_folio_item_ids: idsToMove,
    })
    if (error) {
      const msg = error.message ?? ''
      if (/Cannot split folio in status/i.test(msg)) {
        toast.error(t('res.splitStatusLocked'))
      } else if (/leave source folio empty|Cannot move all/i.test(msg)) {
        toast.error(t('res.splitItemsAll'))
      } else if (/folio_item_ids must not be empty/i.test(msg)) {
        toast.error(t('res.splitItemsEmpty'))
      } else {
        toast.error(translateRpcError(error, t))
      }
      setBusy(false); return
    }

    const newFolioId = (data as { newFolioId?: string } | null)?.newFolioId
    emitClientEvent({
      type: 'folio.split',
      entityType: 'folio', entityId: folio.id, propertyId,
      payload: {
        sourceFolioId: folio.id,
        newFolioId,
        newPrimaryGuestId: splitTargetGuestId || null,
        movedCount: idsToMove.length,
        actorId: currentUser?.id,
      },
    })
    toast.success(t('res.splitDone'))
    setShowSplit(false); setBusy(false)
    await load()
  }

  // Reativa reserva cancelled / no_show — volta pra confirmed e tenta
  // recuperar o quarto original. Usa RPC migration 051.
  const openRevert = () => setShowRevert(true)

  const confirmRevert = async () => {
    if (!propertyId || !res) return
    setBusy(true)
    const { data, error } = await supabase.rpc('revert_reservation_to_confirmed', {
      p_reservation_id: res.id,
    })
    if (error) {
      toast.error(translateRpcError(error, t))
      setBusy(false); return
    }
    const result = data as { ok: boolean; roomReassigned?: boolean; roomId?: string | null }
    if (!result.ok) {
      toast.error(t('common.error'))
      setBusy(false); return
    }
    emitClientEvent({
      type: 'reservation.updated',
      entityType: 'reservation', entityId: res.id, propertyId,
      payload: {
        action: 'revert',
        roomReassigned: result.roomReassigned ?? false,
        roomId: result.roomId ?? null,
        actorId: currentUser?.id,
      },
    })
    toast.success(result.roomReassigned ? t('res.revertDone') : t('res.revertNoRoomAvailable'))
    setShowRevert(false); setBusy(false)
    await load()
  }

  // Sprint 8: estornar lançamento — cria contra-lançamento + marca voided
  const confirmVoidItem = async () => {
    if (!voidTarget) return
    if (voidReason.trim().length < 3) { toast.error('Informe um motivo'); return }
    setBusy(true)
    const { data, error } = await supabase.rpc('void_folio_item', {
      p_folio_item_id: voidTarget.id,
      p_reason: voidReason.trim(),
    })
    setBusy(false)
    if (error) { toast.error(translateRpcError(error, t)); return }
    const result = data as { ok: boolean; error?: string }
    if (!result.ok) { toast.error(result.error ?? 'Erro'); return }
    toast.success('Lançamento estornado')
    setVoidTarget(null); setVoidReason('')
    await load()
  }

  // Sprint 8: transferir lançamento entre folios da mesma reserva
  const confirmTransferItem = async () => {
    if (!transferTarget || !transferToFolio) return
    setBusy(true)
    const { data, error } = await supabase.rpc('transfer_folio_item', {
      p_folio_item_id: transferTarget.id,
      p_target_folio_id: transferToFolio,
      p_reason: transferReason.trim() || null,
    })
    setBusy(false)
    if (error) { toast.error(translateRpcError(error, t)); return }
    const result = data as { ok: boolean; error?: string }
    if (!result.ok) { toast.error(result.error ?? 'Erro'); return }
    toast.success('Lançamento transferido')
    setTransferTarget(null); setTransferToFolio(''); setTransferReason('')
    await load()
  }

  // Round A2 — Voucher PDF (gap Sprint 9)
  const printVoucher = () => {
    if (!res || !guest) return
    const item = items[0]
    const room = item?.roomId ? rooms.find(r => r.id === item.roomId) : null
    const roomType = item ? roomTypes.find(rt => rt.id === item.roomTypeId) : null
    const channelLabel = res.channel.replace('_', ' ')
    downloadVoucherPdf({
      hotelName: currentProperty?.name ?? 'Hotel',
      guestName: guest.fullName,
      guestDocument: guest.documentNumber
        ? `${guest.documentType?.toUpperCase() ?? ''} ${guest.documentNumber}`.trim()
        : undefined,
      guestEmail: guest.email ?? undefined,
      guestPhone: guest.phone ?? undefined,
      reservationCode: res.confirmationCode,
      checkInDate: res.checkInDate,
      checkOutDate: res.checkOutDate,
      nights: res.nights,
      adults: res.adults,
      children: res.children,
      roomTypeName: roomType?.name,
      roomNumber: room?.number,
      totalAmount: res.totalAmount,
      paymentStatus: res.paymentStatus,
      channel: channelLabel,
      specialRequests: res.specialRequests ?? undefined,
      cancellationPolicy: 'Cancelamento gratuito até 7 dias antes do check-in. Após esse prazo, cobra-se a 1ª diária. No-show: cobra-se 100% da reserva.',
    })
    toast.success('Voucher gerado')
  }

  // Sprint 8: imprimir extrato (PDF do folio com todos os lançamentos)
  const printExtrato = (variant: 'extrato' | 'proforma') => {
    if (!folio || !guest || !res) return
    const item = items[0]
    const room = item?.roomId ? rooms.find(r => r.id === item.roomId) : null
    downloadFolioPdf({
      variant,
      hotelName: currentProperty?.name ?? 'Hotel',
      hotelDocument: undefined,
      hotelAddress: undefined,
      hotelPhone: undefined,
      guestName: guest.fullName,
      guestDocument: guest.documentNumber
        ? `${guest.documentType?.toUpperCase() ?? ''} ${guest.documentNumber}`.trim()
        : undefined,
      guestEmail: guest.email ?? undefined,
      reservationCode: res.confirmationCode,
      checkInDate: res.checkInDate,
      checkOutDate: res.checkOutDate,
      nights: res.nights,
      roomNumber: room?.number,
      items: folioItems.map(fi => ({
        postedAt: fi.postedAt,
        description: fi.description,
        kind: fi.kind,
        paymentMethod: fi.paymentMethod ?? null,
        amount: fi.amount,
        // @ts-expect-error voided is a new field, not on type yet
        voided: Boolean(fi.voided),
      })),
      totalCharges: folio.totalCharges,
      totalPayments: folio.totalPayments,
      balance: folio.balance,
    })
    toast.success(variant === 'proforma' ? 'Pré-fatura gerada' : 'Extrato gerado')
  }

  // Sprint 8: enviar pré-fatura via WhatsApp (gera PDF + abre wa.me com link/texto)
  const sendProformaWhatsapp = async () => {
    if (!folio || !guest || !res) return
    if (!guest.phone) { toast.error('Hóspede sem telefone'); return }
    // Gera PDF localmente (usuário recebe download). Wa.me não permite anexo
    // automático — abre conversa com mensagem pronta orientando.
    printExtrato('proforma')
    const msg = `Olá ${guest.fullName.split(' ')[0]}, segue a pré-fatura da sua estadia (${res.confirmationCode}). Saldo atual: R$ ${folio.balance.toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2 })}. Qualquer divergência me avise antes do checkout.`
    setBusy(true)
    await supabase.rpc('mark_folio_proforma_sent', {
      p_folio_id: folio.id,
      p_method: 'whatsapp',
      p_sent_to: guest.phone,
    })
    setBusy(false)
    window.open(whatsappUrl(guest.phone, msg), '_blank', 'noopener,noreferrer')
    setShowProforma(false)
    await load()
  }

  // Round A1 — Upload de anexo (Storage + metadata table)
  const uploadAttachment = async (file: File) => {
    if (!propertyId || !res || !currentUser) return
    setUploading(true)
    const ext = file.name.split('.').pop() || 'bin'
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
    const path = `${propertyId}/${res.id}/${Date.now()}-${safeName}`
    const { error: upErr } = await supabase.storage
      .from('reservation-attachments')
      .upload(path, file, { contentType: file.type, upsert: false })
    if (upErr) {
      toast.error(`Upload falhou: ${upErr.message}`)
      setUploading(false); return
    }
    const id = `att-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const { error: dbErr } = await supabase.from('reservation_attachments').insert({
      id,
      property_id: propertyId,
      reservation_id: res.id,
      kind: uploadKind,
      storage_path: path,
      file_name: file.name,
      mime_type: file.type || null,
      size_bytes: file.size,
      description: uploadDescription.trim() || null,
      uploaded_by: currentUser.id,
    })
    setUploading(false)
    if (dbErr) {
      toast.error(dbErr.message)
      // best-effort cleanup
      void supabase.storage.from('reservation-attachments').remove([path])
      return
    }
    toast.success('Anexo adicionado')
    setUploadDescription('')
    await load()
  }

  const downloadAttachment = async (att: AttachmentRow) => {
    const { data, error } = await supabase.storage
      .from('reservation-attachments')
      .createSignedUrl(att.storage_path, 60)
    if (error || !data) { toast.error('Erro ao gerar link'); return }
    window.open(data.signedUrl, '_blank', 'noopener,noreferrer')
  }

  const deleteAttachment = async (att: AttachmentRow) => {
    if (!confirm(`Remover "${att.file_name}"?`)) return
    setBusy(true)
    await supabase.storage.from('reservation-attachments').remove([att.storage_path])
    const { error } = await supabase.from('reservation_attachments').delete().eq('id', att.id)
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success('Anexo removido')
    await load()
  }

  // Sprint 10: gerar link público de pré-checkin
  const generateCheckinLink = async () => {
    if (!res) return
    setBusy(true)
    const { data, error } = await supabase.rpc('generate_pre_checkin_token', {
      p_reservation_id: res.id,
      p_expires_in_days: 7,
    })
    setBusy(false)
    if (error) { toast.error(translateRpcError(error, t)); return }
    const result = data as { ok: boolean; token?: string; error?: string }
    if (!result.ok || !result.token) { toast.error(result.error ?? 'Erro'); return }
    const url = `${window.location.origin}/checkin/${result.token}`
    setCheckinUrl(url)
    setShowCheckinLink(true)
  }

  const sendCheckinViaWhatsApp = () => {
    if (!checkinUrl || !guest?.phone || !res) return
    const msg = `Olá ${guest.fullName.split(' ')[0]}, aqui é da recepção do ${currentProperty?.name ?? 'hotel'}. Pra agilizar sua chegada (${res.checkInDate.toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'long' })}), preencha o pré-check-in: ${checkinUrl}\n\nLeva 2 minutos. Qualquer coisa, é só responder por aqui.`
    window.open(whatsappUrl(guest.phone, msg), '_blank', 'noopener,noreferrer')
    void supabase.rpc('record_communication', {
      p_reservation_id: res.id,
      p_kind: 'pre_checkin_link',
      p_channel: 'whatsapp',
      p_recipient: guest.phone,
      p_content: msg,
    })
    toast.success('WhatsApp aberto · link copiado')
  }

  const copyCheckinLink = async () => {
    if (!checkinUrl) return
    await navigator.clipboard.writeText(checkinUrl)
    toast.success('Link copiado')
  }

  // Sprint 10: gerar pesquisa pós-stay (chamada manualmente ou via cron)
  const generateSurvey = async () => {
    if (!res || !guest?.phone) { toast.error('Hóspede sem telefone'); return }
    setBusy(true)
    const { data, error } = await supabase.rpc('generate_post_stay_survey', {
      p_reservation_id: res.id,
    })
    setBusy(false)
    if (error) { toast.error(translateRpcError(error, t)); return }
    const result = data as { ok: boolean; token?: string; error?: string }
    if (!result.ok || !result.token) { toast.error(result.error ?? 'Erro'); return }
    const url = `${window.location.origin}/book/survey/${result.token}`
    const msg = `Olá ${guest.fullName.split(' ')[0]}, esperamos que sua estadia no ${currentProperty?.name ?? 'hotel'} tenha sido ótima. Sua opinião nos ajuda muito — leva 30 segundos: ${url}\n\nObrigado!`
    window.open(whatsappUrl(guest.phone, msg), '_blank', 'noopener,noreferrer')
    void supabase.rpc('record_communication', {
      p_reservation_id: res.id,
      p_kind: 'post_stay_survey',
      p_channel: 'whatsapp',
      p_recipient: guest.phone,
      p_content: msg,
    })
    toast.success('Pesquisa enviada via WhatsApp')
  }

  // Sprint 7: emitir NF do folio (cria registro em fiscal_invoices status=queued)
  const emitInvoice = async () => {
    if (!folio || !guest) return
    setBusy(true)
    const { data, error } = await supabase.rpc('fiscal_queue_from_folio', {
      p_folio_id: folio.id,
      p_customer_name: guest.fullName,
      p_customer_doc_type: guest.documentType ?? null,
      p_customer_doc_number: guest.documentNumber ?? null,
      p_customer_email: guest.email ?? null,
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    const result = data as { ok: boolean; invoice_id?: string; error?: string }
    if (!result.ok) { toast.error(result.error ?? 'Erro'); return }
    toast.success('NF enfileirada — verifique em /manager/billing')
    await load()
  }

  // Cobrança online (Pix/cartão/boleto/link) pelo ChargeDialog de
  // pagamentos (109): o pagamento confirmado é lançado no folio no servidor.
  const createOnlinePayment = () => {
    if (!folio || !guest) return
    setShowChargeDialog(true)
  }

  const postCharge = async () => {
    if (!propertyId || !folio) return
    const raw = parseFloat(chargeForm.amount.replace(',', '.'))
    if (isNaN(raw) || raw === 0) { toast.error(t('res.invalidAmount')); return }
    if (!chargeForm.description.trim()) { toast.error(t('res.descRequired')); return }
    setBusy(true)

    // Lançamento e totais do folio calculados no servidor (post_folio_item):
    // sinal pelo tipo, recálculo a partir do razão e evento no event_log.
    try {
      const { data, error } = await supabase.rpc('post_folio_item', {
        p_folio_id: folio.id,
        p_kind: chargeForm.kind,
        p_amount: raw,
        p_description: chargeForm.description.trim(),
        p_payment_method: chargeForm.paymentMethod || null,
      })
      if (error) { toast.error(translateRpc(error, t)); setBusy(false); return }
      if (!(data as { ok?: boolean } | null)?.ok) { toast.error(t('common.error')); setBusy(false); return }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('common.error'))
      setBusy(false)
      return
    }

    const successMsg =
      chargeForm.kind === 'payment' ? t('res.paymentPosted') :
      chargeForm.kind === 'refund' ? t('res.refundPosted') :
      chargeForm.kind === 'discount' ? t('res.discountApplied') :
      t('res.chargePosted')
    toast.success(successMsg)
    setChargeForm(emptyCharge); setShowCharge(false); setBusy(false)
    await load()
  }

  if (loading) {
    return (
      <div className="min-h-screen">
        <Header title={t('res.title')} />
        <div className="px-4 sm:px-6 md:px-10 py-6 md:py-8 max-w-4xl mx-auto space-y-6" aria-busy="true">
          <span className="sr-only">{t('common.loading')}</span>
          <div className="space-y-3">
            <div className="h-3 w-28 rounded-full skeleton-shimmer bg-bone-200" />
            <div className="h-10 w-72 max-w-full rounded-full skeleton-shimmer bg-bone-200" />
            <div className="h-3 w-56 rounded-full skeleton-shimmer bg-bone-200" />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[0, 1, 2].map(i => <div key={i} className="h-32 rounded-[20px] skeleton-shimmer bg-bone-200" />)}
          </div>
          <div className="h-64 rounded-[20px] skeleton-shimmer bg-bone-200" />
        </div>
      </div>
    )
  }
  if (!res) {
    return (
      <div className="min-h-screen">
        <Header title={t('res.title')} />
        <div className="px-4 sm:px-6 md:px-10 py-16 max-w-xl mx-auto text-center">
          <Reveal className="card-luxury px-6 py-12">
            <p className="kicker">{t('res.title')}</p>
            <h1 className="font-display text-[28px] text-ink-700 mt-2">Reserva não encontrada.</h1>
            <p className="text-sm text-ink-400 mt-2">Ela pode ter sido removida ou pertencer a outro hotel.</p>
            <Link href="/manager/reservations" className="cc-btn-secondary mt-6 inline-flex items-center gap-1.5">
              <ArrowLeft size={14} strokeWidth={1.5} />
              {t('res.backToList')}
            </Link>
          </Reveal>
        </div>
      </div>
    )
  }

  const item = items[0]
  const roomType = item ? roomTypeById.get(item.roomTypeId) : null
  const assignedRoom = item?.roomId ? rooms.find(r => r.id === item.roomId) : null
  const canCheckIn = res.status === 'confirmed' && item?.roomId
  const canCheckOut = res.status === 'checked_in'
  // Cancel is only available pre-check-in. Once the guest is in-house we
  // require check-out first (RPC also enforces this server-side).
  const canCancel = res.status === 'tentative' || res.status === 'confirmed'
  // No-show: confirmed/tentative reservations whose check-in date has passed.
  const todayYmd = toYmd(new Date())
  const checkInYmd = toYmd(res.checkInDate)
  const canNoShow = (res.status === 'confirmed' || res.status === 'tentative') &&
                    checkInYmd <= todayYmd
  // Move room: pre-check-out only; also requires at least one other room
  // of the same type to move to.
  const canMove = res.status !== 'cancelled' && res.status !== 'checked_out' && res.status !== 'no_show'
  // Edit reservation: same window as cancel — tentative/confirmed. Once the
  // guest is in-house, date changes need a different flow (extend-stay is
  // a future sprint).
  const canEdit = res.status === 'tentative' || res.status === 'confirmed'
  // Revert: cancelled ou no_show podem voltar pra confirmed (cliente volta
  // atrás, marcação por engano, late check-in)
  const canRevert = res.status === 'cancelled' || res.status === 'no_show'

  const secondaryBtn = 'cc-btn-secondary !px-3.5 !py-2 !text-[13px] inline-flex items-center gap-1.5'
  const dangerBtn = 'cc-btn-ghost !px-3.5 !py-2 !text-[13px] inline-flex items-center gap-1.5 !text-status-alert-text hover:!bg-status-alert-soft'

  return (
    <div className="min-h-screen">
      <Header title={t('res.title')} />

      <div className="px-4 sm:px-6 md:px-10 py-6 md:py-8 max-w-4xl mx-auto">
        <Link href="/manager/reservations" className="group text-xs text-ink-400 hover:text-ink-700 inline-flex items-center gap-1.5 mb-5 transition-colors duration-mh-fast">
          <ArrowLeft size={12} strokeWidth={1.5} className="transition-transform duration-mh-fast ease-mh group-hover:-translate-x-0.5" />
          {t('res.backToList')}
        </Link>

        <Reveal className="mb-7">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="kicker">{res.confirmationCode}</span>
            <span className={cn('text-[10.5px] font-medium px-2.5 py-0.5 rounded-full border', RES_STATUS_CHIP[res.status])}>
              {t(`res.status.${res.status}`)}
            </span>
          </div>
          <h1 className="font-display text-[34px] md:text-mh-display-l leading-[1.02] tracking-[-0.025em] text-ink-700 mt-2">
            {guest?.fullName ?? t('res.noGuest')}
          </h1>
          <div className="mono-label !normal-case !tracking-[0.03em] !text-[12.5px] mt-3 flex items-center gap-2 flex-wrap">
            <span>{res.checkInDate.toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'long', year: 'numeric' })}</span>
            <span className="text-clay-400" aria-hidden>→</span>
            <span>{res.checkOutDate.toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'long', year: 'numeric' })}</span>
            <span aria-hidden>·</span>
            <span>{res.nights} {res.nights === 1 ? 'noite' : 'noites'}</span>
          </div>

          <div className="flex gap-2 flex-wrap mt-5">
            {canCheckIn && (
              <button onClick={checkIn} disabled={busy} className="cc-btn-primary inline-flex items-center gap-1.5">
                <LogIn size={14} strokeWidth={1.5} />
                {t('res.doCheckIn')}
              </button>
            )}
            {canCheckOut && (
              <button onClick={checkOut} disabled={busy} className="cc-btn-primary inline-flex items-center gap-1.5">
                <LogOut size={14} strokeWidth={1.5} />
                {t('res.doCheckOut')}
              </button>
            )}
            {canRevert && (
              <button onClick={openRevert} disabled={busy} className="cc-btn-primary inline-flex items-center gap-1.5">
                <RotateCcw size={14} strokeWidth={1.5} />
                {t('res.revert')}
              </button>
            )}
            {canEdit && (
              <button onClick={openEdit} disabled={busy} className={secondaryBtn}>
                <Pencil size={14} strokeWidth={1.5} />
                {t('res.edit')}
              </button>
            )}
            {canMove && item?.roomId && (
              <button onClick={openMoveRoom} disabled={busy} className={secondaryBtn}>
                <Move size={14} strokeWidth={1.5} />
                {t('res.moveRoom')}
              </button>
            )}
            {(res.status === 'tentative' || res.status === 'confirmed') && (
              <button
                onClick={generateCheckinLink}
                disabled={busy}
                className={secondaryBtn}
                title="Gerar link de pré-check-in"
              >
                <LinkIcon size={14} strokeWidth={1.5} />
                Pré-check-in
              </button>
            )}
            {(res.status === 'confirmed' || res.status === 'tentative' || res.status === 'checked_in') && guest && (
              <button
                onClick={printVoucher}
                disabled={busy}
                className={secondaryBtn}
                title="Gerar voucher (PDF) pra apresentar na chegada"
              >
                <Ticket size={14} strokeWidth={1.5} />
                Voucher
              </button>
            )}
            {res.status === 'checked_out' && guest?.phone && (
              <button
                onClick={generateSurvey}
                disabled={busy}
                className={secondaryBtn}
                title="Enviar pesquisa pós-stay (NPS)"
              >
                <Star size={14} strokeWidth={1.5} />
                Enviar pesquisa
              </button>
            )}
            {canNoShow && (
              <button onClick={openNoShow} disabled={busy} className={dangerBtn}>
                <UserX size={14} strokeWidth={1.5} />
                {t('res.doNoShow')}
              </button>
            )}
            {canCancel && (
              <button onClick={openCancel} disabled={busy} className={dangerBtn}>
                <Ban size={14} strokeWidth={1.5} />
                {t('res.doCancel')}
              </button>
            )}
          </div>
        </Reveal>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 sm:gap-4 mb-6">
          <InfoCard title={t('res.guest')} icon={UserIcon}>
            {guest ? (
              <>
                <Link
                  href={`/manager/guests/${guest.id}`}
                  className="font-medium text-ink-700 hover:text-sage-600 transition-colors duration-mh-fast"
                >
                  {guest.fullName}
                </Link>
                {guest.email && (
                  <div className="text-xs text-ink-600 flex items-center gap-1 mt-1.5">
                    <Mail size={11} strokeWidth={1.5} className="text-ink-400" />
                    <span className="truncate">{guest.email}</span>
                  </div>
                )}
                {guest.phone && (
                  <div className="text-xs text-ink-600 flex items-center gap-2 mt-1 flex-wrap">
                    <span className="inline-flex items-center gap-1">
                      <Phone size={11} strokeWidth={1.5} className="text-ink-400" />
                      {displayPhone(guest.phone)}
                    </span>
                    <WhatsAppButton
                      phone={guest.phone}
                      guestFirstName={guest.fullName.split(' ')[0]}
                      defaultMessage={defaultMessageFor(
                        res.status === 'checked_in' ? 'in_house'
                          : res.status === 'checked_out' ? 'post_stay'
                          : 'pre_arrival',
                        guest.fullName.split(' ')[0],
                        res.confirmationCode,
                        res.checkInDate.toLocaleDateString(getBcpLocaleNow(), {
                          day: '2-digit', month: 'long', year: 'numeric',
                        }),
                        currentProperty?.name ?? 'hotel',
                      )}
                    />
                  </div>
                )}
                {guest.documentNumber && (
                  <div className="mono-label !text-[10.5px] mt-2">
                    {guest.documentType?.toUpperCase()} · {guest.documentNumber}
                  </div>
                )}
              </>
            ) : <span className="text-ink-400 text-sm">—</span>}
          </InfoCard>

          <InfoCard title={t('res.room')} icon={BedDouble}>
            {assignedRoom ? (
              <>
                <div className="font-display text-[28px] leading-none text-ink-700 tabular-nums">{assignedRoom.number}</div>
                <div className="text-xs text-ink-500 mt-1.5">{roomType?.name}</div>
                <div className="mono-label !text-[10px] mt-1">{assignedRoom.status}</div>
              </>
            ) : (
              <>
                <div className="text-sm text-ink-500">{roomType?.name ?? '—'}</div>
                <div className="text-[11px] text-status-attention-text mt-1 inline-flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-status-attention-dot" aria-hidden />
                  {t('res.roomNotAssigned')}
                </div>
                {res.status !== 'cancelled' && res.status !== 'checked_out' && availableRooms.length > 0 && (
                  <select
                    onChange={(e) => e.target.value && assignRoom(e.target.value)}
                    defaultValue=""
                    className="cc-input !py-1 !text-xs w-full mt-2"
                    disabled={busy}
                  >
                    <option value="">{t('res.pickRoom')}</option>
                    {availableRooms.map(r => (
                      <option key={r.id} value={r.id}>#{r.number} ({r.status})</option>
                    ))}
                  </select>
                )}
              </>
            )}
          </InfoCard>

          <InfoCard title={t('res.total')} icon={DollarSign}>
            <div className="font-display text-[28px] leading-none text-ink-700 tabular-nums tracking-[-0.02em]">
              R$ {res.totalAmount.toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2 })}
            </div>
            <div className={cn(
              'text-xs mt-1.5',
              res.paymentStatus === 'paid' ? 'text-sage-600' : res.paymentStatus === 'unpaid' ? 'text-clay-600' : 'text-ink-500',
            )}>
              {res.paymentStatus === 'unpaid' ? 'Não pago'
                : res.paymentStatus === 'partial' ? 'Parcial'
                : res.paymentStatus === 'paid' ? 'Pago'
                : res.paymentStatus === 'refunded' ? 'Estornado'
                : res.paymentStatus}
            </div>
            {folio && (
              <div className="mono-label !text-[10px] mt-1">
                {t('res.balance')} · R$ {folio.balance.toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2 })}
              </div>
            )}
          </InfoCard>
        </div>

        {auditLock && auditLock.reasons.length > 0 && (
          <div className="glass-subtle rounded-mh-card mb-6 px-4 py-3 flex items-start gap-3" role="status">
            <Lock size={16} strokeWidth={1.5} className="text-clay-500 mt-0.5 shrink-0" />
            <div className="min-w-0">
              <p className="text-sm text-ink-700 font-medium">
                {tt('res.auditLock.title', 'Dia auditado')}
                {auditLock.closedThrough && <span className="mono-label ml-2">{tt('res.auditLock.through', 'fechado até')} {auditLock.closedThrough}</span>}
              </p>
              <ul className="mt-1 space-y-0.5">
                {auditLock.reasons.map((r) => (
                  <li key={r.action} className="text-xs text-ink-500">{r.message}</li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {/* Sprint 12 — Pricing avançado: promo + source + cancellation preview */}
        {res && (
          <div className="card-luxury mb-6 p-5">
            <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
              <div>
                <p className="kicker">Pricing</p>
                <h3 className="font-display text-[20px] text-ink-700 inline-flex items-center gap-2 mt-0.5">
                  <Ticket size={16} strokeWidth={1.5} className="text-sage-600" />
                  Pricing & origem
                </h3>
              </div>
              <div className="flex gap-2 flex-wrap">
                {!appliedPromo && ['tentative', 'confirmed'].includes(res.status) && (
                  <button
                    onClick={() => setShowPromoForm(true)}
                    className="cc-btn-ghost !px-3 !py-1.5 inline-flex items-center gap-1.5 !text-xs"
                  >
                    <Ticket size={12} strokeWidth={1.5} />
                    Aplicar código
                  </button>
                )}
                <button
                  onClick={() => setShowSourceEdit(true)}
                  className="cc-btn-ghost !px-3 !py-1.5 inline-flex items-center gap-1.5 !text-xs"
                >
                  <Pencil size={12} strokeWidth={1.5} />
                  Editar origem
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {/* Promo code aplicado */}
              {appliedPromo && (
                <div className="bg-sage-500/[0.07] border border-sage-500/20 rounded-[14px] p-3.5">
                  <div className="kicker !text-[10px] !text-sage-600 mb-1">
                    Código aplicado
                  </div>
                  <div className="font-mono text-sm font-semibold tracking-wider text-sage-700">
                    {appliedPromo.code}
                  </div>
                  <div className="text-xs text-ink-500 mb-2">{appliedPromo.name}</div>
                  <div className="text-xs text-sage-700 tabular-nums">
                    -R$ {appliedPromo.discount.toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2 })}
                  </div>
                  {['tentative', 'confirmed'].includes(res.status) && (
                    <button
                      onClick={removePromoCode}
                      disabled={busy}
                      className="mt-2 text-[11px] text-status-alert-text hover:underline"
                    >
                      Remover código
                    </button>
                  )}
                </div>
              )}

              {/* Source/origem */}
              <div className="bg-bone-100 border border-bone-200 rounded-[14px] p-3.5">
                <div className="kicker !text-[10px] mb-1">
                  Origem da reserva
                </div>
                <div className="text-sm text-ink-700 capitalize">
                  {res.sourceCategory ? sourceCategoryLabel(res.sourceCategory) : '— não definido —'}
                </div>
                {res.sourceSubcategory && (
                  <div className="text-xs text-ink-500">{res.sourceSubcategory}</div>
                )}
                <div className="text-xs text-ink-500 mt-1">
                  Canal: <span className="font-medium">{res.channel}</span>
                  {res.externalRef && (
                    <> · ref. <span className="font-mono">{res.externalRef}</span></>
                  )}
                  {typeof res.sourceMetadata?.channel_manager === 'string' && (
                    <> · via {String(res.sourceMetadata.channel_manager)}</>
                  )}
                </div>
                {res.sourceMetadata?.overbooked === true && (
                  <div className="text-xs text-status-alert-text mt-1">Entrou do canal acima do inventário (overbooking).</div>
                )}
                {res.commissionPct != null && res.commissionPct > 0 && (
                  <div className="text-xs text-clay-600 tabular-nums mt-1">
                    Comissão: {res.commissionPct.toFixed(1)}% · R$ {(res.commissionAmount ?? 0).toFixed(2)}
                  </div>
                )}
              </div>

              {/* Preview taxa de cancelamento */}
              {cancelFeePreview && (
                <div className={cn(
                  'border rounded-[14px] p-3.5',
                  cancelFeePreview.feeKind === 'free'
                    ? 'bg-sage-500/[0.07] border-sage-500/20'
                    : cancelFeePreview.feeKind === 'no_show'
                    ? 'bg-status-alert/10 border-status-alert/30'
                    : 'bg-clay-400/[0.08] border-clay-400/25',
                )}>
                  <div className="kicker !text-[10px] mb-1">
                    Taxa se cancelar agora
                  </div>
                  <div className={cn(
                    'font-display text-xl tabular-nums',
                    cancelFeePreview.feeKind === 'free' ? 'text-sage-600' :
                    cancelFeePreview.feeKind === 'no_show' ? 'text-status-alert-text' : 'text-clay-600',
                  )}>
                    {cancelFeePreview.feeKind === 'free' ? 'Grátis'
                      : `R$ ${cancelFeePreview.feeAmount.toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2 })}`}
                  </div>
                  <div className="text-xs text-ink-500 mt-1">
                    {cancelFeePreview.feeKind === 'free' && cancelFeePreview.hoursBeforeCheckin != null && (
                      <>{cancelFeePreview.hoursBeforeCheckin.toFixed(0)}h antes do check-in</>
                    )}
                    {cancelFeePreview.feeKind === 'late_cancel' && (
                      <>Cancelamento tardio · {cancelFeePreview.feePct}% do total</>
                    )}
                    {cancelFeePreview.feeKind === 'no_show' && (
                      <>No-show · {cancelFeePreview.feePct}% do total</>
                    )}
                    {cancelFeePreview.feeKind === 'no_policy_default' && (
                      <>Sem política · cobra integral</>
                    )}
                  </div>
                  {cancelFeePreview.freeWindowHours != null && cancelFeePreview.feeKind !== 'free' && (
                    <div className="mono-label !text-[10px] mt-1.5">
                      Janela grátis: {cancelFeePreview.freeWindowHours}h antes
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Folio */}
        {folio && (
          <div className="card-luxury mb-6 overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-bone-200 flex items-center justify-between gap-3 flex-wrap">
              <div>
                <p className="kicker">
                  {folio.status}
                  {guest && ` · ${guest.fullName}`}
                </p>
                <h3 className="font-display text-[22px] text-ink-700 mt-0.5">
                  {t('res.folio')}
                  {folios.length > 1 && (
                    <span className="mono-label !text-[11px] ml-2 align-middle">
                      1 de {folios.length}
                    </span>
                  )}
                </h3>
              </div>
              <div className="flex gap-2 flex-wrap">
                {folio.status === 'open' && folioItems.length > 1 && (
                  <button
                    onClick={openSplit}
                    disabled={busy}
                    className="cc-btn-ghost !px-3 !py-1.5 inline-flex items-center gap-1.5 !text-xs"
                  >
                    <Split size={12} strokeWidth={1.5} />
                    {t('res.split')}
                  </button>
                )}
                {folio.status === 'open' && folio.balance > 0 && guest && (
                  <button
                    onClick={createOnlinePayment}
                    disabled={busy}
                    className="cc-btn-ghost !px-3 !py-1.5 inline-flex items-center gap-1.5 !text-xs"
                  >
                    <CreditCard size={12} strokeWidth={1.5} />
                    Cobrar online
                  </button>
                )}
                {folio.status === 'open' && folio.totalCharges > 0 && guest && (
                  <button
                    onClick={emitInvoice}
                    disabled={busy}
                    className="cc-btn-ghost !px-3 !py-1.5 inline-flex items-center gap-1.5 !text-xs"
                  >
                    <Receipt size={12} strokeWidth={1.5} />
                    Emitir NF
                  </button>
                )}
                {folio.status === 'open' && folioItems.length > 0 && (
                  <button
                    onClick={() => setShowProforma(true)}
                    disabled={busy}
                    className="cc-btn-ghost !px-3 !py-1.5 inline-flex items-center gap-1.5 !text-xs"
                    title="Enviar pré-fatura ao hóspede"
                  >
                    <Send size={12} strokeWidth={1.5} />
                    Pré-fatura
                  </button>
                )}
                {folioItems.length > 0 && (
                  <button
                    onClick={() => printExtrato('extrato')}
                    className="cc-btn-ghost !px-3 !py-1.5 inline-flex items-center gap-1.5 !text-xs"
                    title="Baixar extrato em PDF"
                  >
                    <Printer size={12} strokeWidth={1.5} />
                    Extrato
                  </button>
                )}
                {folio.status === 'open' && (
                  <button
                    onClick={() => setShowCharge(true)}
                    className="cc-btn-ghost !px-3 !py-1.5 inline-flex items-center gap-1.5 !text-xs"
                  >
                    <Plus size={12} strokeWidth={1.5} />
                    {t('res.addCharge')}
                  </button>
                )}
              </div>
            </div>
            {/* Resumo do folio — lançamentos · pagamentos · saldo */}
            <div className="grid grid-cols-3 divide-x divide-bone-200 border-b border-bone-200 bg-bone-100">
              <div className="px-4 sm:px-5 py-3">
                <div className="kicker !text-[10px]">Lançamentos</div>
                <div className="font-mono text-[14px] tabular-nums text-ink-700 mt-1">
                  R$ {folio.totalCharges.toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2 })}
                </div>
              </div>
              <div className="px-4 sm:px-5 py-3">
                <div className="kicker !text-[10px]">Pagamentos</div>
                <div className="font-mono text-[14px] tabular-nums text-sage-600 mt-1">
                  R$ {folio.totalPayments.toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2 })}
                </div>
              </div>
              <div className="px-4 sm:px-5 py-3">
                <div className="kicker !text-[10px]">{t('res.balance')}</div>
                <div className={cn(
                  'font-mono text-[14px] tabular-nums font-medium mt-1',
                  folio.balance > 0 ? 'text-clay-600' : 'text-sage-600',
                )}>
                  R$ {folio.balance.toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2 })}
                </div>
              </div>
            </div>
            {folioItems.length === 0 ? (
              <div className="px-6 py-10 text-center">
                <Receipt size={20} strokeWidth={1.5} className="mx-auto text-ink-300 mb-2" />
                <p className="font-display text-[17px] text-ink-500">{t('res.noCharges')}</p>
              </div>
            ) : (
              <div className="divide-y divide-bone-200">
                {folioItems.map(fi => {
                  // @ts-expect-error voided not in mapper yet
                  const isVoided = Boolean(fi.voided)
                  return (
                    <div
                      key={fi.id}
                      className={cn(
                        'group px-4 sm:px-5 py-3 flex items-center justify-between gap-3 text-sm transition-colors duration-mh-fast ease-mh',
                        isVoided ? 'opacity-50' : 'hover:bg-sage-500/[0.04]',
                      )}
                    >
                      <span className="hidden sm:block mono-label !text-[10.5px] tabular-nums w-[74px] flex-shrink-0">
                        {fi.postedAt.toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: '2-digit', year: '2-digit' })}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className={cn('text-ink-700 truncate', isVoided && 'line-through')}>
                          {fi.description}
                        </div>
                        <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                          <span className={cn('text-[10px] px-2 py-px rounded-full border font-mono uppercase tracking-[0.06em]', folioKindTone(fi.kind))}>
                            {fi.kind}
                          </span>
                          {fi.paymentMethod && <span className="mono-label !text-[10px]">{fi.paymentMethod}</span>}
                          <span className="sm:hidden mono-label !text-[10px]">{fi.postedAt.toLocaleDateString(getBcpLocaleNow())}</span>
                          {isVoided && <span className="mono-label !text-[10px] !text-status-alert-text">estornado</span>}
                        </div>
                      </div>
                      {/* Hover actions — só em folio aberto e item não-estornado */}
                      {folio.status === 'open' && !isVoided && (
                        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition flex-shrink-0">
                          {folios.length > 1 && (
                            <button
                              onClick={() => { setTransferTarget(fi); setTransferToFolio(''); setTransferReason('') }}
                              disabled={busy}
                              className="p-1.5 rounded-full hover:bg-sage-500/[0.1] text-ink-500 hover:text-sage-600 transition-colors duration-mh-fast"
                              title="Transferir lançamento"
                            >
                              <ArrowRightLeft size={12} strokeWidth={1.5} />
                            </button>
                          )}
                          <button
                            onClick={() => { setVoidTarget(fi); setVoidReason('') }}
                            disabled={busy}
                            className="p-1.5 rounded-full hover:bg-status-alert-soft text-ink-500 hover:text-status-alert-text transition-colors duration-mh-fast"
                            title="Estornar lançamento"
                          >
                            <RotateCw size={12} strokeWidth={1.5} />
                          </button>
                        </div>
                      )}
                      <div className={cn(
                        'font-mono text-[13.5px] tabular-nums font-medium flex-shrink-0 text-right min-w-[96px]',
                        fi.amount < 0 ? 'text-sage-600' : 'text-ink-700',
                      )}>
                        R$ {fi.amount.toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2 })}
                      </div>
                    </div>
                  )
                })}
                <div className="px-4 sm:px-5 py-4 flex items-center justify-between gap-3">
                  <span className="kicker !text-ink-500">{t('res.balance')}</span>
                  <span className={cn(
                    'font-display text-[26px] leading-none tabular-nums tracking-[-0.02em]',
                    folio.balance > 0 ? 'text-clay-600' : 'text-sage-600',
                  )}>
                    R$ {folio.balance.toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2 })}
                  </span>
                </div>
              </div>
            )}
          </div>
        )}

        {folio && (
          <div className="mb-6">
            <FolioTaxPanel folioId={folio.id} onChange={() => { void load() }} />
          </div>
        )}

        {/* Folios adicionais — criados via split. Mostram resumo só;
            detalhe completo vem em feature futura. Os splits herdam a
            mesma reservation_id, então recarregam junto no load(). */}
        {folios.length > 1 && (
          <div className="card-luxury mb-6 overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-bone-200">
              <p className="kicker">Splits</p>
              <h3 className="font-display text-[20px] text-ink-700 mt-0.5">
                {t('res.folio')} · {folios.length - 1} {folios.length - 1 === 1 ? 'adicional' : 'adicionais'}
              </h3>
            </div>
            <div className="divide-y divide-bone-200">
              {folios.slice(1).map((f, idx) => (
                <div key={f.id} className="px-4 sm:px-5 py-3 flex items-center justify-between text-sm hover:bg-sage-500/[0.04] transition-colors duration-mh-fast">
                  <div>
                    <div className="text-ink-700 font-mono text-xs">{f.id}</div>
                    <div className="mono-label !text-[10px] mt-0.5">
                      {f.status}
                      {f.primaryGuestId
                        ? ` · guest ${f.primaryGuestId}`
                        : ' · empresa'}
                      {' · folio #'}{idx + 2}
                    </div>
                  </div>
                  <div className="font-mono text-[13.5px] tabular-nums font-medium text-ink-700">
                    R$ {f.balance.toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2 })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Hóspede e estadia: portal (107/108), pré-check-in (117) e FNRH (110). */}
        <div className="grid gap-4 lg:grid-cols-2 mb-6">
          <ReservationPortalCard reservationId={reservationId} hasPhone={!!guest?.phone} hasEmail={!!guest?.email} />
          <div className="card-luxury p-4 sm:p-5">
            <p className="kicker mb-3">{tt('res.precheckin.kicker', 'Check-in online')}</p>
            <PreCheckinEvidence reservationId={reservationId} />
          </div>
        </div>
        <div className="mb-6">
          <FnrhForm reservationId={reservationId} compact onChange={() => { void load() }} />
        </div>

        {res.specialRequests && (
          <div className="card-luxury p-4 sm:p-5 mb-6">
            <div className="kicker mb-1.5">{t('res.specialRequests')}</div>
            <div className="text-sm text-ink-700 whitespace-pre-wrap leading-relaxed">{res.specialRequests}</div>
          </div>
        )}

        {/* Histórico · Anexos · Comunicações — abas em pílula (Sprint 11 + Round A1 + B2).
            Histórico cobre o fluxo do Felipe (Totvs): "abrir reserva e ver o
            log do que aconteceu, quem mexeu" — eventos da reserva + folios/items
            relacionados, ordem cronológica reversa. */}
        <Reveal className="mb-6">
          <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
            <div className="inline-flex gap-1 p-1 rounded-full glass-subtle" role="tablist" aria-label="Registros da reserva">
              {([
                { id: 'history' as const, label: 'Histórico', icon: History, count: history.length },
                { id: 'attachments' as const, label: 'Anexos', icon: Paperclip, count: attachments.length },
                { id: 'comms' as const, label: 'Comunicações', icon: MessageSquare, count: communications.length },
                { id: 'inbox' as const, label: tt('res.tab.inbox', 'Conversa'), icon: Inbox, count: 0 },
              ]).map(tab => {
                const active = infoTab === tab.id
                const TabIcon = tab.icon
                return (
                  <button
                    key={tab.id}
                    role="tab"
                    aria-selected={active}
                    onClick={() => setInfoTab(tab.id)}
                    className={cn(
                      'inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs transition-colors duration-mh-fast ease-mh',
                      active ? 'mh-nav-pill text-ink-700 font-medium' : 'text-ink-400 hover:text-ink-700',
                    )}
                  >
                    <TabIcon size={13} strokeWidth={1.5} />
                    {tab.label}
                    {tab.id !== 'inbox' && (
                      <span className={cn('font-mono text-[10px] tabular-nums', active ? 'text-sage-600' : 'text-ink-300')}>{tab.count}</span>
                    )}
                  </button>
                )
              })}
            </div>
            {infoTab === 'attachments' && (
              <div className="flex items-center gap-2 flex-wrap">
                <select
                  value={uploadKind}
                  onChange={(e) => setUploadKind(e.target.value as AttachmentRow['kind'])}
                  className="input !w-auto !text-xs !py-1.5 !rounded-full"
                  disabled={uploading}
                >
                  <option value="document">Documento</option>
                  <option value="contract">Contrato</option>
                  <option value="payment_proof">Comprovante</option>
                  <option value="voucher">Voucher</option>
                  <option value="email">E-mail</option>
                  <option value="other">Outro</option>
                </select>
                <label className={cn(
                  'cc-btn-secondary !px-3.5 !py-1.5 inline-flex items-center gap-1.5 !text-xs cursor-pointer',
                  uploading && 'opacity-50 pointer-events-none',
                )}>
                  <Upload size={12} strokeWidth={1.5} />
                  {uploading ? 'Enviando…' : 'Adicionar arquivo'}
                  <input
                    type="file"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      if (f) uploadAttachment(f)
                      e.target.value = ''
                    }}
                  />
                </label>
              </div>
            )}
          </div>

          <section className="card-glass overflow-hidden" role="tabpanel">
            {infoTab === 'attachments' && (
              attachments.length === 0 ? (
                <div className="px-6 py-10 text-center">
                  <Paperclip size={20} strokeWidth={1.5} className="mx-auto text-ink-300 mb-2" />
                  <p className="font-display text-[17px] text-ink-500">Sem anexos.</p>
                  <p className="text-[12px] text-ink-400 mt-1">Contrato, comprovante ou voucher entram por "Adicionar arquivo".</p>
                </div>
              ) : (
                <div className="divide-y divide-bone-200">
                  {attachments.map(att => (
                    <div key={att.id} className="px-4 py-3 flex items-center gap-3 group hover:bg-sage-500/[0.04] transition-colors duration-mh-fast">
                      <span className="w-8 h-8 rounded-[10px] bg-bone-100 flex items-center justify-center flex-shrink-0 text-ink-400">
                        <FileText size={15} strokeWidth={1.5} />
                      </span>
                      <button
                        onClick={() => downloadAttachment(att)}
                        className="flex-1 min-w-0 text-left"
                      >
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm text-ink-700 truncate group-hover:text-sage-600 transition-colors duration-mh-fast">{att.file_name}</span>
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-bone-100 text-ink-500 border border-bone-300">
                            {ATTACHMENT_KIND_LABEL[att.kind]}
                          </span>
                        </div>
                        {att.description && (
                          <p className="text-[11.5px] text-ink-500 mt-0.5">{att.description}</p>
                        )}
                        <p className="mono-label !text-[10px] mt-0.5">
                          {new Date(att.uploaded_at).toLocaleString(getBcpLocaleNow())}
                          {att.size_bytes && ` · ${(att.size_bytes / 1024).toFixed(1)} KB`}
                        </p>
                      </button>
                      <button
                        onClick={() => deleteAttachment(att)}
                        disabled={busy}
                        className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 p-1.5 rounded-full text-ink-500 hover:text-status-alert-text hover:bg-status-alert-soft transition"
                        title="Remover anexo"
                      >
                        <Trash2 size={13} strokeWidth={1.5} />
                      </button>
                    </div>
                  ))}
                </div>
              )
            )}

            {infoTab === 'comms' && (
              communications.length === 0 ? (
                <div className="px-6 py-10 text-center">
                  <MessageSquare size={20} strokeWidth={1.5} className="mx-auto text-ink-300 mb-2" />
                  <p className="font-display text-[17px] text-ink-500">Nenhuma mensagem enviada.</p>
                </div>
              ) : (
                <div className="divide-y divide-bone-200">
                  {communications.map(c => (
                    <div key={c.id} className="px-4 py-3 text-sm hover:bg-sage-500/[0.04] transition-colors duration-mh-fast">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-bone-100 text-ink-500 border border-bone-300 font-medium">
                          {c.kind.replace(/_/g, ' ')}
                        </span>
                        <span className="mono-label !text-[10px]">{c.channel}</span>
                        <span className="text-[10px] text-ink-400 font-mono">{c.recipient}</span>
                        <span className={cn(
                          'text-[10px] px-2 py-0.5 rounded-full border',
                          c.status === 'sent' ? 'bg-status-ready-soft text-status-ready-text border-status-ready-border' :
                          c.status === 'failed' ? 'bg-status-alert-soft text-status-alert-text border-status-alert-border' :
                          c.status === 'delivered' || c.status === 'read' ? 'bg-status-ready-soft text-status-ready-text border-status-ready-border' :
                          'bg-bone-100 text-ink-500 border-bone-300',
                        )}>
                          {c.status}
                        </span>
                        <span className="ml-auto mono-label !text-[10px] tabular-nums">
                          {new Date(c.created_at).toLocaleString(getBcpLocaleNow())}
                        </span>
                      </div>
                      {c.subject && <div className="text-[12px] text-ink-700 mt-1.5 font-medium">{c.subject}</div>}
                      <p className="text-[12px] text-ink-500 mt-1 whitespace-pre-wrap line-clamp-3">{c.content}</p>
                    </div>
                  ))}
                </div>
              )
            )}

            {infoTab === 'inbox' && (
              <div className="p-3 sm:p-4">
                <ReservationInbox reservationId={reservationId} />
              </div>
            )}

            {infoTab === 'history' && (
              history.length === 0 ? (
                <div className="px-6 py-10 text-center">
                  <History size={20} strokeWidth={1.5} className="mx-auto text-ink-300 mb-2" />
                  <p className="font-display text-[17px] text-ink-500">Sem eventos registrados.</p>
                </div>
              ) : (
                <div className="divide-y divide-bone-200">
                  {history.map(ev => {
                    const expanded = historyExpandedId === ev.id
                    return (
                      <div
                        key={ev.id}
                        className="px-4 py-3 hover:bg-sage-500/[0.04] transition-colors duration-mh-fast cursor-pointer"
                        onClick={() => setHistoryExpandedId(expanded ? null : ev.id)}
                      >
                        <div className="flex items-center gap-3 flex-wrap">
                          <span className="mono-label !text-[10.5px] tabular-nums w-24 flex-shrink-0">
                            {new Date(ev.created_at).toLocaleString(getBcpLocaleNow(), {
                              day: '2-digit', month: '2-digit',
                              hour: '2-digit', minute: '2-digit',
                            })}
                          </span>
                          <span className={cn('text-[10px] px-2 py-0.5 rounded-full border font-medium', eventTone(ev.event_type))}>
                            {eventLabel(ev.event_type)}
                          </span>
                          <span className="text-xs text-ink-500 inline-flex items-center gap-1">
                            <UserIcon size={11} strokeWidth={1.5} className="text-ink-400" />
                            {ev.actor_name ?? <span className="text-ink-400">sistema</span>}
                          </span>
                          {ev.entity_type !== 'reservation' && (
                            <span className="text-[10px] font-mono text-ink-400">
                              {ev.entity_type}/{ev.entity_id}
                            </span>
                          )}
                          <span className="ml-auto">
                            {expanded
                              ? <ChevronUp size={12} strokeWidth={1.5} className="text-ink-400" />
                              : <ChevronDown size={12} strokeWidth={1.5} className="text-ink-400" />}
                          </span>
                        </div>
                        {expanded && (
                          <pre className="mt-2 text-[10.5px] font-mono text-ink-600 bg-bone-100 border border-bone-200 rounded-[12px] p-3 overflow-x-auto animate-fade-in">
{JSON.stringify(ev.payload, null, 2)}
                          </pre>
                        )}
                      </div>
                    )
                  })}
                </div>
              )
            )}
          </section>
        </Reveal>

        <div className="mono-label !text-[10px] !normal-case !tracking-[0.04em] space-y-0.5">
          <div>{t('res.createdAt')}: {res.createdAt.toLocaleString(getBcpLocaleNow())}</div>
          {res.confirmedAt && <div>{t('res.confirmedAt')}: {res.confirmedAt.toLocaleString(getBcpLocaleNow())}</div>}
          {res.checkedInAt && <div>{t('res.checkedInAt')}: {res.checkedInAt.toLocaleString(getBcpLocaleNow())}</div>}
          {res.checkedOutAt && <div>{t('res.checkedOutAt')}: {res.checkedOutAt.toLocaleString(getBcpLocaleNow())}</div>}
          {res.cancelledAt && <div>{t('res.cancelledAt')}: {res.cancelledAt.toLocaleString(getBcpLocaleNow())}{res.cancelledReason && ` — ${res.cancelledReason}`}</div>}
        </div>
      </div>

      {showCheckinLink && checkinUrl && (
        <div
          className="fixed inset-0 z-[60] flex items-end md:items-center justify-center md:p-4 bg-ink-900/55 animate-fade-in"
          onClick={() => setShowCheckinLink(false)}
        >
          <div
            className="glass-strong w-full md:max-w-md rounded-t-[28px] md:rounded-[28px] p-6 animate-slide-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-[22px] leading-tight text-ink-700">Link de pré-check-in</h2>
              <button onClick={() => setShowCheckinLink(false)} aria-label="Fechar" className="p-1.5 -mr-1.5 rounded-full text-ink-400 hover:text-ink-700 hover:bg-sage-500/[0.08] transition-colors duration-mh-fast">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <p className="text-xs text-ink-500 mb-4">
              Hóspede preenche dados antes de chegar. Link expira em 7 dias.
            </p>
            <div className="bg-bone-100 border border-bone-200 rounded-[14px] p-3 mb-4 break-all">
              <code className="text-[11px] font-mono text-ink-700">{checkinUrl}</code>
            </div>
            <div className="space-y-2">
              <button
                onClick={copyCheckinLink}
                className="tap-press w-full px-4 py-3 rounded-[14px] text-sm text-ink-700 bg-bone-100 border border-bone-200 hover:border-sage-300 transition-colors duration-mh-fast inline-flex items-center justify-center gap-2"
              >
                <LinkIcon size={14} strokeWidth={1.5} />
                Copiar link
              </button>
              {guest?.phone && (
                <button
                  onClick={sendCheckinViaWhatsApp}
                  className="tap-press w-full px-4 py-3 rounded-[14px] text-sm text-bone-50 bg-sage-500 hover:bg-sage-600 shadow-[inset_0_1px_0_rgba(255,255,255,0.18)] transition-colors duration-mh-fast inline-flex items-center justify-center gap-2"
                >
                  <Send size={14} strokeWidth={1.5} />
                  Enviar via WhatsApp
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {voidTarget && (
        <div
          className="fixed inset-0 z-[60] flex items-end md:items-center justify-center md:p-4 bg-ink-900/55 animate-fade-in"
          onClick={() => setVoidTarget(null)}
        >
          <div
            className="glass-strong w-full md:max-w-md rounded-t-[28px] md:rounded-[28px] p-6 animate-slide-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-[22px] leading-tight text-ink-700">Estornar lançamento</h2>
              <button onClick={() => setVoidTarget(null)} aria-label="Fechar" className="p-1.5 -mr-1.5 rounded-full text-ink-400 hover:text-ink-700 hover:bg-sage-500/[0.08] transition-colors duration-mh-fast">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <p className="text-sm text-ink-600 mb-3">
              <span className="font-medium">{voidTarget.description}</span> · R$ {voidTarget.amount.toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2 })}
            </p>
            <p className="text-xs text-ink-500 mb-4">
              O lançamento original fica visível no histórico, marcado como estornado, e um contra-lançamento neutraliza o saldo. Não há perda de auditoria.
            </p>
            <label className="cc-label">Motivo do estorno *</label>
            <textarea
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              rows={3}
              autoFocus
              placeholder="Ex: cobrança duplicada, item devolvido, erro de digitação…"
              className="input resize-none"
            />
            <div className="flex gap-2 mt-5">
              <button onClick={() => setVoidTarget(null)} className="cc-btn-secondary flex-1" disabled={busy}>
                Cancelar
              </button>
              <button
                onClick={confirmVoidItem}
                disabled={busy || voidReason.trim().length < 3}
                className="cc-btn-attention flex-1 inline-flex items-center justify-center gap-1.5"
              >
                <RotateCw size={13} strokeWidth={1.5} />
                {busy ? 'Estornando…' : 'Estornar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {transferTarget && (
        <div
          className="fixed inset-0 z-[60] flex items-end md:items-center justify-center md:p-4 bg-ink-900/55 animate-fade-in"
          onClick={() => setTransferTarget(null)}
        >
          <div
            className="glass-strong w-full md:max-w-md rounded-t-[28px] md:rounded-[28px] p-6 animate-slide-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-[22px] leading-tight text-ink-700">Transferir lançamento</h2>
              <button onClick={() => setTransferTarget(null)} aria-label="Fechar" className="p-1.5 -mr-1.5 rounded-full text-ink-400 hover:text-ink-700 hover:bg-sage-500/[0.08] transition-colors duration-mh-fast">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <p className="text-sm text-ink-600 mb-3">
              <span className="font-medium">{transferTarget.description}</span> · R$ {transferTarget.amount.toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2 })}
            </p>
            <p className="text-xs text-ink-500 mb-4">
              Move este lançamento pra outro folio da mesma reserva. Os totais dos dois folios são recalculados automaticamente.
            </p>
            <label className="cc-label">Folio de destino *</label>
            <select
              value={transferToFolio}
              onChange={(e) => setTransferToFolio(e.target.value)}
              className="input"
            >
              <option value="">— escolha —</option>
              {folios.filter(f => f.id !== transferTarget.folioId && f.status === 'open').map(f => (
                <option key={f.id} value={f.id}>
                  {f.id} {f.primaryGuestId ? '· hóspede' : '· empresa/grupo'} · saldo R$ {f.balance.toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2 })}
                </option>
              ))}
            </select>
            {folios.filter(f => f.id !== transferTarget.folioId && f.status === 'open').length === 0 && (
              <p className="text-[11px] text-ink-500 mt-1.5">
                Não há outros folios abertos. Use "Dividir folio" no header pra criar um.
              </p>
            )}
            <label className="cc-label mt-3">Motivo (opcional)</label>
            <input
              value={transferReason}
              onChange={(e) => setTransferReason(e.target.value)}
              placeholder="Ex: cobrar empresa, separar A&B…"
              className="input"
            />
            <div className="flex gap-2 mt-5">
              <button onClick={() => setTransferTarget(null)} className="cc-btn-secondary flex-1" disabled={busy}>
                Cancelar
              </button>
              <button
                onClick={confirmTransferItem}
                disabled={busy || !transferToFolio}
                className="cc-btn-primary flex-1 inline-flex items-center justify-center gap-1.5"
              >
                <ArrowRightLeft size={13} strokeWidth={1.5} />
                {busy ? 'Transferindo…' : 'Transferir'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sprint 12 — Modal: aplicar código promocional */}
      {showPromoForm && res && (
        <div
          className="fixed inset-0 z-[60] flex items-end md:items-center justify-center md:p-4 bg-ink-900/55 animate-fade-in"
          onClick={() => setShowPromoForm(false)}
        >
          <div
            className="glass-strong w-full md:max-w-md rounded-t-[28px] md:rounded-[28px] p-6 animate-slide-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-[22px] leading-tight text-ink-700 inline-flex items-center gap-2">
                <Ticket size={18} strokeWidth={1.5} />
                Aplicar código promocional
              </h2>
              <button onClick={() => setShowPromoForm(false)} aria-label="Fechar" className="p-1.5 -mr-1.5 rounded-full text-ink-400 hover:text-ink-700 hover:bg-sage-500/[0.08] transition-colors duration-mh-fast">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <p className="text-xs text-ink-500 mb-3">
              Total atual: R$ {res.totalAmount.toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2 })}
            </p>
            <input
              autoFocus
              value={promoCode}
              onChange={e => setPromoCode(e.target.value.toUpperCase())}
              onKeyDown={e => { if (e.key === 'Enter') applyPromoCode() }}
              placeholder="VERAO20"
              className="input font-mono !text-lg tracking-[0.2em] text-center mb-4"
            />
            <div className="flex gap-2">
              <button
                onClick={() => setShowPromoForm(false)}
                className="cc-btn-secondary flex-1"
                disabled={busy}
              >
                Cancelar
              </button>
              <button
                onClick={applyPromoCode}
                className="cc-btn-primary flex-1"
                disabled={busy || !promoCode.trim()}
              >
                {busy ? 'Aplicando…' : 'Aplicar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sprint 12 — Modal: editar origem da reserva */}
      {showSourceEdit && res && (
        <div
          className="fixed inset-0 z-[60] flex items-end md:items-center justify-center md:p-4 bg-ink-900/55 animate-fade-in"
          onClick={() => setShowSourceEdit(false)}
        >
          <div
            className="glass-strong w-full md:max-w-md rounded-t-[28px] md:rounded-[28px] p-6 max-h-[92vh] overflow-y-auto animate-slide-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-[22px] leading-tight text-ink-700">Editar origem</h2>
              <button onClick={() => setShowSourceEdit(false)} aria-label="Fechar" className="p-1.5 -mr-1.5 rounded-full text-ink-400 hover:text-ink-700 hover:bg-sage-500/[0.08] transition-colors duration-mh-fast">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="cc-label">Categoria</label>
                <select
                  value={sourceForm.sourceCategory}
                  onChange={e => setSourceForm(f => ({ ...f, sourceCategory: e.target.value as typeof f.sourceCategory }))}
                  className="input"
                >
                  <option value="">— não definido —</option>
                  <option value="direct">Direto</option>
                  <option value="ota">OTA</option>
                  <option value="corporate">Corporativo</option>
                  <option value="walk_in">Walk-in</option>
                  <option value="agency">Agência</option>
                  <option value="event">Evento</option>
                  <option value="group">Grupo</option>
                  <option value="loyalty">Fidelidade</option>
                </select>
              </div>
              <div>
                <label className="cc-label">Sub-categoria (opcional)</label>
                <input
                  value={sourceForm.sourceSubcategory}
                  onChange={e => setSourceForm(f => ({ ...f, sourceSubcategory: e.target.value }))}
                  placeholder="Booking.com · Empresa X · Casamento Silva"
                  className="input"
                />
                <p className="text-[10px] text-ink-400 mt-1">
                  Detalhe livre (nome do canal, contrato, evento).
                </p>
              </div>
              <div>
                <label className="cc-label">Comissão %</label>
                <input
                  type="number" min="0" max="100" step="0.1"
                  value={sourceForm.commissionPct}
                  onChange={e => setSourceForm(f => ({ ...f, commissionPct: e.target.value }))}
                  placeholder="0"
                  className="input max-w-[160px]"
                />
                {sourceForm.commissionPct && parseFloat(sourceForm.commissionPct) > 0 && (
                  <p className="text-xs text-clay-600 mt-1 tabular-nums">
                    Valor: R$ {(res.totalAmount * parseFloat(sourceForm.commissionPct) / 100).toFixed(2)}
                  </p>
                )}
              </div>
            </div>

            <div className="flex gap-2 mt-6">
              <button
                onClick={() => setShowSourceEdit(false)}
                className="cc-btn-secondary flex-1"
                disabled={busy}
              >
                Cancelar
              </button>
              <button
                onClick={saveSource}
                className="cc-btn-primary flex-1"
                disabled={busy}
              >
                {busy ? 'Salvando…' : 'Salvar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showProforma && folio && guest && (
        <div
          className="fixed inset-0 z-[60] flex items-end md:items-center justify-center md:p-4 bg-ink-900/55 animate-fade-in"
          onClick={() => setShowProforma(false)}
        >
          <div
            className="glass-strong w-full md:max-w-md rounded-t-[28px] md:rounded-[28px] p-6 animate-slide-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-[22px] leading-tight text-ink-700">Pré-fatura</h2>
              <button onClick={() => setShowProforma(false)} aria-label="Fechar" className="p-1.5 -mr-1.5 rounded-full text-ink-400 hover:text-ink-700 hover:bg-sage-500/[0.08] transition-colors duration-mh-fast">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <p className="text-sm text-ink-600 mb-3">
              {guest.fullName} · saldo R$ {folio.balance.toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2 })}
            </p>
            <p className="text-xs text-ink-500 mb-5">
              Gera o PDF da pré-fatura pra hóspede conferir antes do checkout. Escolha como entregar:
            </p>
            <div className="space-y-2">
              <button
                onClick={() => { printExtrato('proforma'); setShowProforma(false) }}
                className="tap-press w-full px-4 py-3 rounded-[14px] text-sm text-ink-700 bg-bone-100 border border-bone-200 hover:border-sage-300 transition-colors duration-mh-fast inline-flex items-center justify-between"
              >
                <span className="inline-flex items-center gap-2">
                  <Printer size={14} strokeWidth={1.5} />
                  Baixar PDF
                </span>
                <span className="text-[10px] text-ink-500">imprimir/anexar</span>
              </button>
              {guest.phone && (
                <button
                  onClick={sendProformaWhatsapp}
                  disabled={busy}
                  className="tap-press w-full px-4 py-3 rounded-[14px] text-sm text-bone-50 bg-sage-500 hover:bg-sage-600 shadow-[inset_0_1px_0_rgba(255,255,255,0.18)] transition-colors duration-mh-fast inline-flex items-center justify-between"
                >
                  <span className="inline-flex items-center gap-2">
                    <Send size={14} strokeWidth={1.5} />
                    Enviar via WhatsApp
                  </span>
                  <span className="text-[10px] text-bone-50/70">{displayPhone(guest.phone)}</span>
                </button>
              )}
              {!guest.phone && (
                <p className="text-[11px] text-ink-500 text-center py-2">
                  Hóspede sem telefone cadastrado — só baixar PDF
                </p>
              )}
            </div>
            {folio.proformaSentAt && (
              <p className="text-[10px] text-ink-500 mt-4 text-center">
                Última pré-fatura enviada em {new Date(folio.proformaSentAt).toLocaleString(getBcpLocaleNow())}
                {folio.proformaMethod ? ` · ${folio.proformaMethod}` : ''}
              </p>
            )}
          </div>
        </div>
      )}

      {showRevert && (
        <div className="fixed inset-0 bg-ink-900/55 z-50 flex items-end md:items-center justify-center md:p-4 animate-fade-in">
          <div className="glass-strong w-full md:max-w-md rounded-t-[28px] md:rounded-[28px] p-6 max-h-[92vh] overflow-y-auto animate-slide-up">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-[22px] leading-tight text-ink-700">{t('res.revertTitle')}</h2>
              <button onClick={() => setShowRevert(false)} aria-label="Fechar" className="p-1.5 -mr-1.5 rounded-full text-ink-400 hover:text-ink-700 hover:bg-sage-500/[0.08] transition-colors duration-mh-fast">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <p className="text-sm text-ink-500 mb-3">
              {res?.confirmationCode} · {guest?.fullName ?? t('res.noGuest')}
            </p>
            <p className="text-sm text-ink-600 mb-5">{t('res.revertDesc')}</p>
            <div className="flex gap-2">
              <button onClick={() => setShowRevert(false)} className="cc-btn-secondary flex-1" disabled={busy}>
                {t('common.cancel')}
              </button>
              <button
                onClick={confirmRevert}
                className="cc-btn-primary flex-1 inline-flex items-center justify-center gap-1.5"
                disabled={busy}
              >
                <RotateCcw size={14} strokeWidth={1.5} />
                {busy ? t('common.saving') : t('res.revertConfirm')}
              </button>
            </div>
          </div>
        </div>
      )}

      {folio && guest && (
        <ChargeDialog
          open={showChargeDialog}
          onClose={() => setShowChargeDialog(false)}
          propertyId={propertyId}
          folioId={folio.id}
          reservationId={res.id}
          defaultAmount={folio.balance}
          customer={{ name: guest.fullName, email: guest.email ?? null, phone: guest.phone ?? null, cpf: guest.documentType === 'cpf' ? guest.documentNumber ?? null : null }}
          description={`${t('res.title')} ${res.confirmationCode}`}
          referenceType="folio"
          referenceId={folio.id}
          onPaid={() => { void load() }}
        />
      )}

      {showCharge && folio && (
        <div className="fixed inset-0 bg-ink-900/55 z-50 flex items-end md:items-center justify-center md:p-4 animate-fade-in">
          <div className="glass-strong w-full md:max-w-md rounded-t-[28px] md:rounded-[28px] p-6 max-h-[92vh] overflow-y-auto animate-slide-up">
            <div className="flex items-center justify-between mb-5">
              <h2 className="font-display text-[22px] leading-tight text-ink-700">{t('res.addCharge')}</h2>
              <button onClick={() => setShowCharge(false)} aria-label="Fechar" className="p-1.5 -mr-1.5 rounded-full text-ink-400 hover:text-ink-700 hover:bg-sage-500/[0.08] transition-colors duration-mh-fast">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="cc-label">{t('res.chargeKind')}</label>
                <select
                  value={chargeForm.kind}
                  onChange={(e) => setChargeForm(p => ({ ...p, kind: e.target.value as FolioItemKind }))}
                  className="cc-input !py-2 !text-sm w-full"
                >
                  <option value="extra">{t('res.kind.extra')}</option>
                  <option value="minibar">{t('res.kind.minibar')}</option>
                  <option value="food_beverage">{t('res.kind.food_beverage')}</option>
                  <option value="laundry">{t('res.kind.laundry')}</option>
                  <option value="service">{t('res.kind.service')}</option>
                  <option value="payment">{t('res.kind.payment')}</option>
                  <option value="refund">{t('res.kind.refund')}</option>
                  <option value="discount">{t('res.kind.discount')}</option>
                  <option value="adjustment">{t('res.kind.adjustment')}</option>
                </select>
              </div>

              <div>
                <label className="cc-label">{t('res.description')}</label>
                <input
                  value={chargeForm.description}
                  onChange={(e) => setChargeForm(p => ({ ...p, description: e.target.value }))}
                  className="cc-input !py-2 !text-sm w-full"
                />
              </div>

              <div>
                <label className="cc-label">{t('res.amount')} (R$)</label>
                <input
                  type="number"
                  step="0.01"
                  // adjustment accepts negative input (credit note); everything else is positive
                  {...(chargeForm.kind === 'adjustment' ? {} : { min: '0' })}
                  value={chargeForm.amount}
                  onChange={(e) => setChargeForm(p => ({ ...p, amount: e.target.value }))}
                  className="cc-input !py-2 !text-sm w-full"
                />
                {chargeForm.kind === 'adjustment' && (
                  <p className="text-[10px] text-ink-400 mt-1">{t('res.adjustmentAllowsNegative')}</p>
                )}
                {chargeForm.kind === 'discount' && (
                  <p className="text-[10px] text-ink-400 mt-1">
                    {t('res.discountApplied')} · {t('res.balance')} −
                  </p>
                )}
              </div>

              {(chargeForm.kind === 'payment' || chargeForm.kind === 'refund') && (
                <div>
                  <label className="cc-label">{t('res.paymentMethod')}</label>
                  <select
                    value={chargeForm.paymentMethod}
                    onChange={(e) => setChargeForm(p => ({ ...p, paymentMethod: e.target.value as FolioPaymentMethod | '' }))}
                    className="cc-input !py-2 !text-sm w-full"
                  >
                    <option value="">—</option>
                    <option value="cash">{t('res.pm.cash')}</option>
                    <option value="pix">PIX</option>
                    <option value="card_credit">{t('res.pm.card_credit')}</option>
                    <option value="card_debit">{t('res.pm.card_debit')}</option>
                    <option value="bank_transfer">{t('res.pm.bank_transfer')}</option>
                    <option value="ota_prepaid">OTA</option>
                  </select>
                </div>
              )}
            </div>

            <div className="flex gap-2 mt-6">
              <button onClick={() => setShowCharge(false)} className="cc-btn-secondary flex-1" disabled={busy}>
                {t('common.cancel')}
              </button>
              <button onClick={postCharge} className="cc-btn-primary flex-1" disabled={busy}>
                {busy ? t('common.saving') : t('common.save')}
              </button>
            </div>
          </div>
        </div>
      )}

      {showCancel && (
        <div className="fixed inset-0 bg-ink-900/55 z-50 flex items-end md:items-center justify-center md:p-4 animate-fade-in">
          <div className="glass-strong w-full md:max-w-md rounded-t-[28px] md:rounded-[28px] p-6 max-h-[92vh] overflow-y-auto animate-slide-up">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-[22px] leading-tight text-ink-700">{t('res.cancelTitle')}</h2>
              <button onClick={() => setShowCancel(false)} aria-label="Fechar" className="p-1.5 -mr-1.5 rounded-full text-ink-400 hover:text-ink-700 hover:bg-sage-500/[0.08] transition-colors duration-mh-fast">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <p className="text-sm text-ink-500 mb-3">
              {res?.confirmationCode} · {guest?.fullName ?? t('res.noGuest')}
            </p>
            <label className="cc-label">
              {t('res.cancelReason')} <span className="text-ink-400">({t('common.optional')})</span>
            </label>
            <textarea
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              rows={3}
              placeholder={t('res.cancelReasonPlaceholder')}
              className="cc-input !py-2 !text-sm w-full resize-none"
              autoFocus
            />
            <div className="flex gap-2 mt-5">
              <button onClick={() => setShowCancel(false)} className="cc-btn-secondary flex-1" disabled={busy}>
                {t('common.cancel')}
              </button>
              <button
                onClick={confirmCancel}
                className="cc-btn-attention flex-1"
                disabled={busy}
              >
                {busy ? t('common.saving') : t('res.cancelConfirm')}
              </button>
            </div>
          </div>
        </div>
      )}

      {showNoShow && (
        <div className="fixed inset-0 bg-ink-900/55 z-50 flex items-end md:items-center justify-center md:p-4 animate-fade-in">
          <div className="glass-strong w-full md:max-w-md rounded-t-[28px] md:rounded-[28px] p-6 max-h-[92vh] overflow-y-auto animate-slide-up">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-[22px] leading-tight text-ink-700">{t('res.noShowTitle')}</h2>
              <button onClick={() => setShowNoShow(false)} aria-label="Fechar" className="p-1.5 -mr-1.5 rounded-full text-ink-400 hover:text-ink-700 hover:bg-sage-500/[0.08] transition-colors duration-mh-fast">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <p className="text-sm text-ink-500 mb-3">
              {res?.confirmationCode} · {guest?.fullName ?? t('res.noGuest')}
            </p>
            <p className="text-sm text-ink-600 mb-5">{t('res.noShowDesc')}</p>
            <div className="flex gap-2">
              <button onClick={() => setShowNoShow(false)} className="cc-btn-secondary flex-1" disabled={busy}>
                {t('common.cancel')}
              </button>
              <button
                onClick={confirmNoShow}
                className="cc-btn-attention flex-1"
                disabled={busy}
              >
                {busy ? t('common.saving') : t('res.noShowConfirm')}
              </button>
            </div>
          </div>
        </div>
      )}

      {showMoveRoom && (
        <div className="fixed inset-0 bg-ink-900/55 z-50 flex items-end md:items-center justify-center md:p-4 animate-fade-in">
          <div className="glass-strong w-full md:max-w-md rounded-t-[28px] md:rounded-[28px] p-6 max-h-[92vh] overflow-y-auto animate-slide-up">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-[22px] leading-tight text-ink-700">{t('res.moveRoomTitle')}</h2>
              <button onClick={() => setShowMoveRoom(false)} aria-label="Fechar" className="p-1.5 -mr-1.5 rounded-full text-ink-400 hover:text-ink-700 hover:bg-sage-500/[0.08] transition-colors duration-mh-fast">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <p className="text-sm text-ink-500 mb-3">
              {res?.confirmationCode} · {guest?.fullName ?? t('res.noGuest')}
            </p>
            <p className="text-xs text-ink-500 mb-3">{t('res.moveRoomDesc')}</p>
            <label className="cc-label">{t('res.pickRoom')}</label>
            <select
              value={moveRoomTarget}
              onChange={(e) => setMoveRoomTarget(e.target.value)}
              className="cc-input !py-2 !text-sm w-full"
              autoFocus
            >
              <option value="">—</option>
              {availableRooms
                .filter(r => r.id !== item?.roomId)
                .map(r => (
                  <option key={r.id} value={r.id}>
                    #{r.number} {r.floor && `· ${r.floor}º`} ({r.status})
                  </option>
                ))}
            </select>
            <div className="flex gap-2 mt-5">
              <button onClick={() => setShowMoveRoom(false)} className="cc-btn-secondary flex-1" disabled={busy}>
                {t('common.cancel')}
              </button>
              <button
                onClick={confirmMoveRoom}
                className="cc-btn-primary flex-1"
                disabled={busy || !moveRoomTarget}
              >
                {busy ? t('common.saving') : t('res.moveRoomConfirm')}
              </button>
            </div>
          </div>
        </div>
      )}

      {showEdit && res && (
        <div className="fixed inset-0 bg-ink-900/55 z-50 flex items-end md:items-center justify-center md:p-4 animate-fade-in">
          <div className="glass-strong w-full md:max-w-md rounded-t-[28px] md:rounded-[28px] p-6 max-h-[92vh] overflow-y-auto animate-slide-up">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-[22px] leading-tight text-ink-700">{t('res.editTitle')}</h2>
              <button onClick={() => setShowEdit(false)} aria-label="Fechar" className="p-1.5 -mr-1.5 rounded-full text-ink-400 hover:text-ink-700 hover:bg-sage-500/[0.08] transition-colors duration-mh-fast">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <p className="text-sm text-ink-500 mb-3">
              {res.confirmationCode} · {guest?.fullName ?? t('res.noGuest')}
            </p>
            <p className="text-xs text-ink-500 mb-4">{t('res.editDesc')}</p>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="cc-label">{t('res.editCheckIn')}</label>
                <input
                  type="date"
                  value={editForm.checkInDate}
                  onChange={(e) => setEditForm(p => ({ ...p, checkInDate: e.target.value }))}
                  className="cc-input !py-2 !text-sm w-full"
                />
              </div>
              <div>
                <label className="cc-label">{t('res.editCheckOut')}</label>
                <input
                  type="date"
                  value={editForm.checkOutDate}
                  onChange={(e) => setEditForm(p => ({ ...p, checkOutDate: e.target.value }))}
                  className="cc-input !py-2 !text-sm w-full"
                />
              </div>
              <div>
                <label className="cc-label">{t('res.editAdults')}</label>
                <input
                  type="number"
                  min="1"
                  max={roomType?.maxAdults ?? 10}
                  value={editForm.adults}
                  onChange={(e) => setEditForm(p => ({ ...p, adults: e.target.value }))}
                  className="cc-input !py-2 !text-sm w-full"
                />
                {roomType && (
                  <p className="text-[10px] text-ink-400 mt-1">máx {roomType.maxAdults}</p>
                )}
              </div>
              <div>
                <label className="cc-label">{t('res.editChildren')}</label>
                <input
                  type="number"
                  min="0"
                  max={roomType?.maxChildren ?? 10}
                  value={editForm.children}
                  onChange={(e) => setEditForm(p => ({ ...p, children: e.target.value }))}
                  className="cc-input !py-2 !text-sm w-full"
                />
                {roomType && (
                  <p className="text-[10px] text-ink-400 mt-1">máx {roomType.maxChildren}</p>
                )}
              </div>
            </div>

            <div className="flex gap-2 mt-6">
              <button onClick={() => setShowEdit(false)} className="cc-btn-secondary flex-1" disabled={busy}>
                {t('common.cancel')}
              </button>
              <button
                onClick={confirmEdit}
                className="cc-btn-primary flex-1"
                disabled={busy}
              >
                {busy ? t('common.saving') : t('res.editConfirm')}
              </button>
            </div>
          </div>
        </div>
      )}

      {showSplit && folio && (
        <div className="fixed inset-0 bg-ink-900/55 z-50 flex items-end md:items-center justify-center md:p-4 animate-fade-in">
          <div className="glass-strong w-full md:max-w-lg rounded-t-[28px] md:rounded-[28px] p-6 max-h-[90vh] flex flex-col animate-slide-up">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-[22px] leading-tight text-ink-700">{t('res.splitTitle')}</h2>
              <button onClick={() => setShowSplit(false)} aria-label="Fechar" className="p-1.5 -mr-1.5 rounded-full text-ink-400 hover:text-ink-700 hover:bg-sage-500/[0.08] transition-colors duration-mh-fast">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <p className="text-sm text-ink-500 mb-2">
              {res.confirmationCode} · {guest?.fullName ?? t('res.noGuest')}
            </p>
            <p className="text-xs text-ink-500 mb-4">{t('res.splitDesc')}</p>

            <div className="mb-4">
              <label className="cc-label">{t('res.splitTargetGuest')}</label>
              <select
                value={splitTargetGuestId}
                onChange={(e) => setSplitTargetGuestId(e.target.value)}
                className="cc-input !py-2 !text-sm w-full"
              >
                <option value="">{t('res.splitTargetGuestCompany')}</option>
                {companionGuests.map(cg => (
                  <option key={cg.id} value={cg.id}>{cg.fullName}</option>
                ))}
              </select>
              {companionGuests.length === 0 && (
                <p className="text-[10px] text-ink-400 mt-1">{t('res.splitNoOtherGuests')}</p>
              )}
            </div>

            <label className="cc-label">{t('res.splitItemsToMove')}</label>
            <div className="border border-bone-200 rounded-[14px] overflow-y-auto flex-1 divide-y divide-bone-200 min-h-[200px]">
              {folioItems.map(fi => {
                const checked = splitSelectedItems.has(fi.id)
                return (
                  <label
                    key={fi.id}
                    className={cn(
                      'flex items-center gap-3 p-3 text-sm cursor-pointer transition-colors duration-mh-fast hover:bg-sage-500/[0.05]',
                      checked && 'bg-sage-500/[0.09]',
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleSplitItem(fi.id)}
                      className="flex-shrink-0 accent-sage-500"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="text-ink-700 truncate">{fi.description}</div>
                      <div className="mono-label !text-[10px] mt-0.5">
                        {fi.kind}{fi.paymentMethod && ` · ${fi.paymentMethod}`}
                        {' · '}{fi.postedAt.toLocaleDateString(getBcpLocaleNow())}
                      </div>
                    </div>
                    <div className={cn(
                      'font-mono tabular-nums text-[13px] flex-shrink-0',
                      fi.amount < 0 ? 'text-sage-600' : 'text-ink-700',
                    )}>
                      R$ {fi.amount.toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2 })}
                    </div>
                  </label>
                )
              })}
            </div>

            {splitSelectedItems.size > 0 && (
              <div className="mt-3 p-3 bg-sage-500/[0.07] border border-sage-500/20 rounded-[14px] flex justify-between text-sm">
                <span className="text-ink-500">
                  {splitSelectedItems.size} {splitSelectedItems.size === 1 ? 'item' : 'items'} selecionado{splitSelectedItems.size === 1 ? '' : 's'}
                </span>
                <span className="font-mono tabular-nums font-medium text-ink-700">
                  R$ {folioItems
                    .filter(fi => splitSelectedItems.has(fi.id))
                    .reduce((s, fi) => s + fi.amount, 0)
                    .toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2 })}
                </span>
              </div>
            )}

            <div className="flex gap-2 mt-5">
              <button onClick={() => setShowSplit(false)} className="cc-btn-secondary flex-1" disabled={busy}>
                {t('common.cancel')}
              </button>
              <button
                onClick={confirmSplit}
                className="cc-btn-primary flex-1"
                disabled={busy || splitSelectedItems.size === 0 || splitSelectedItems.size >= folioItems.length}
              >
                {busy ? t('common.saving') : t('res.splitConfirm')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function InfoCard({
  title, icon: Icon, children,
}: {
  title: string
  icon: typeof UserIcon
  children: React.ReactNode
}) {
  return (
    <div className="card-luxury p-4 sm:p-5">
      <div className="flex items-center gap-2 mb-3">
        <Icon size={14} strokeWidth={1.5} className="text-sage-600" />
        <div className="kicker !text-[10.5px]">{title}</div>
      </div>
      <div>{children}</div>
    </div>
  )
}

// Sprint 12 — labels PT-BR pra source_category
function sourceCategoryLabel(c: string): string {
  return ({
    direct: 'Direto', ota: 'OTA', corporate: 'Corporativo',
    walk_in: 'Walk-in', agency: 'Agência', event: 'Evento',
    group: 'Grupo', loyalty: 'Fidelidade',
  } as Record<string, string>)[c] ?? c
}
