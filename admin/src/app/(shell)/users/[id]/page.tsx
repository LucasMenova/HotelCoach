// /users/[id] — profile detail page. Loads via admin_user_detail RPC
// (one round-trip for everything) and admin_user_events for activity
// timeline.

import Link from 'next/link'
import { notFound } from 'next/navigation'
import {
  ArrowLeft,
  Building2,
  Calendar,
  Mail,
  Phone,
  Shield,
  UserCog,
  Wrench,
  type LucideIcon,
} from 'lucide-react'
import { formatDistanceToNow, format } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { createServiceClient } from '@/lib/supabase-server'
import { PageHeader } from '@/components/PageHeader'
import { roleClass, initials } from '@/lib/people'
import { ImpersonateButton } from './ImpersonateButton'
import { getImpersonation } from '@/lib/impersonation'

export const dynamic = 'force-dynamic'
export const revalidate = 0

type Detail = {
  profile: {
    id: string
    auth_user_id: string | null
    name: string
    email: string | null
    phone: string | null
    role: string
    staff_role: string | null
    is_admin: boolean
    active: boolean
    property_id: string | null
    avatar: string | null
    created_at: string
  }
  memberships: Array<{
    id: string
    property_id: string
    property_name: string | null
    property_location: string | null
    role: string
    created_at: string
  }>
  counters: {
    events_30d: number | null
    events_total: number | null
    last_event_at: string | null
    tickets_open: number | null
    expenses_30d: number | null
  }
  impersonation_count: number
}

type EventRow = {
  id: string
  event_type: string
  source_service: string
  entity_type: string | null
  entity_id: string | null
  property_id: string | null
  payload: unknown
  created_at: string
}

async function loadDetail(profileId: string): Promise<Detail | null> {
  const svc = createServiceClient()
  const { data, error } = await svc.rpc('admin_user_detail', { p_profile_id: profileId })
  if (error || !data) return null
  return data as Detail
}

async function loadEvents(authUserId: string | null): Promise<EventRow[]> {
  if (!authUserId) return []
  const svc = createServiceClient()
  const { data } = await svc.rpc('admin_user_events', {
    p_actor_id: authUserId,
    p_limit: 50,
  })
  return (data ?? []) as EventRow[]
}

async function loadImpersonationHistory(authUserId: string | null) {
  if (!authUserId) return []
  const svc = createServiceClient()
  const { data } = await svc
    .from('impersonation_sessions')
    .select('id, admin_id, started_at, expires_at, revoked_at, ip, user_agent')
    .eq('target_user_id', authUserId)
    .order('started_at', { ascending: false })
    .limit(20)
  return data ?? []
}

export default async function UserDetailPage({ params }: { params: { id: string } }) {
  const profileId = decodeURIComponent(params.id)
  const detail = await loadDetail(profileId)
  if (!detail) notFound()

  const events = await loadEvents(detail.profile.auth_user_id)
  const impersonationHistory = await loadImpersonationHistory(detail.profile.auth_user_id)
  const currentImpersonation = getImpersonation()
  const isThisOneBeingImpersonated =
    currentImpersonation?.targetProfileId === detail.profile.id

  const p = detail.profile

  const canImpersonate = Boolean(
    p.auth_user_id && !p.is_admin && p.active && !isThisOneBeingImpersonated,
  )

  return (
    <>
      <div className="mb-4">
        <Link
          href="/users"
          className="inline-flex items-center gap-1.5 text-[12px] font-mono text-bone-500 hover:text-ink-500 transition"
        >
          <ArrowLeft size={12} strokeWidth={1.5} />
          Todas as pessoas
        </Link>
      </div>

      {/* Identity header */}
      <div className="cc-card p-8 mb-8">
        <div className="flex items-start gap-5 flex-wrap">
          <div
            className={`w-16 h-16 rounded-full shrink-0 flex items-center justify-center font-display text-[22px] ${
              p.is_admin ? 'bg-clay-500 text-bone-50' : 'bg-sage-50 text-sage-600'
            }`}
          >
            {initials(p.name)}
          </div>
          <div className="flex-1 min-w-0">
            <p className="cc-kicker mb-2">perfil · {p.id}</p>
            <h1 className="font-display text-[32px] leading-tight text-ink-700 mb-3">
              {p.name}
              <em className="text-clay-300 not-italic">.</em>
            </h1>
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className={`text-[10.5px] font-mono px-2 py-0.5 rounded border ${roleClass(p.role)}`}
              >
                {p.role}
              </span>
              {p.staff_role ? (
                <span className="text-[10.5px] font-mono px-2 py-0.5 rounded border text-ink-500 bg-bone-50 border-bone-200">
                  {p.staff_role}
                </span>
              ) : null}
              {p.is_admin ? (
                <span className="text-[10.5px] font-mono px-2 py-0.5 rounded border text-clay-500 bg-clay-50 border-clay-100 inline-flex items-center gap-1">
                  <Shield size={9} strokeWidth={1.5} />
                  admin
                </span>
              ) : null}
              {!p.active ? (
                <span className="text-[10.5px] font-mono text-bone-500">inativo</span>
              ) : null}
            </div>

            <div className="grid sm:grid-cols-2 gap-x-6 gap-y-1.5 mt-5 text-[13px] text-ink-500">
              <Field icon={Mail} label="email" value={p.email} />
              <Field icon={Phone} label="telefone" value={p.phone} />
              <Field icon={Building2} label="propriedade" value={p.property_id} />
              <Field
                icon={Calendar}
                label="criado"
                value={format(new Date(p.created_at), 'PPpp', { locale: ptBR })}
              />
            </div>
          </div>

          <div className="shrink-0">
            <ImpersonateButton
              profileId={p.id}
              disabled={!canImpersonate}
              reasonDisabled={
                !p.auth_user_id
                  ? 'Sem conta auth.users — não pode impersonar'
                  : p.is_admin
                  ? 'Admins não podem ser impersonados'
                  : !p.active
                  ? 'Usuário inativo'
                  : isThisOneBeingImpersonated
                  ? 'Já está impersonando este usuário'
                  : undefined
              }
            />
          </div>
        </div>
      </div>

      {/* Counters */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-10">
        <Counter label="Eventos · 30d" value={detail.counters.events_30d ?? 0} />
        <Counter label="Eventos · total" value={detail.counters.events_total ?? 0} />
        <Counter
          label="Chamados abertos"
          value={detail.counters.tickets_open ?? 0}
          tone={(detail.counters.tickets_open ?? 0) > 0 ? 'attention' : 'default'}
          icon={Wrench}
        />
        <Counter label="Despesas · 30d" value={detail.counters.expenses_30d ?? 0} />
      </div>

      {/* Memberships */}
      <section className="mb-10">
        <div className="flex items-baseline gap-3 mb-4">
          <h2 className="font-display text-[22px] italic text-sage-600">Memberships</h2>
          <span className="cc-kicker text-bone-500">
            {detail.memberships.length} {detail.memberships.length === 1 ? 'propriedade' : 'propriedades'}
          </span>
        </div>
        {detail.memberships.length === 0 ? (
          <div className="cc-card p-6 text-center">
            <p className="text-[13px] text-cc-text-muted italic">
              Sem membership em nenhuma propriedade.
            </p>
          </div>
        ) : (
          <div className="cc-card overflow-hidden">
            <ul className="divide-y divide-cc-border">
              {detail.memberships.map((m) => (
                <li key={m.id} className="px-5 py-3 flex items-center gap-3">
                  <Building2 size={14} strokeWidth={1.5} className="text-bone-400 shrink-0" />
                  <Link
                    href={`/properties/${encodeURIComponent(m.property_id)}`}
                    className="flex-1 font-display text-[15px] text-ink-700 hover:text-sage-600 transition"
                  >
                    {m.property_name ?? m.property_id}
                  </Link>
                  <span
                    className={`text-[10.5px] font-mono px-2 py-0.5 rounded border ${roleClass(m.role)}`}
                  >
                    {m.role}
                  </span>
                  <span className="text-[11px] font-mono text-bone-500 min-w-[140px] text-right">
                    desde {format(new Date(m.created_at), 'd MMM yyyy', { locale: ptBR })}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Activity */}
      <section className="mb-10">
        <div className="flex items-baseline gap-3 mb-4">
          <h2 className="font-display text-[22px] italic text-clay-500">Atividade</h2>
          <span className="cc-kicker text-bone-500">
            últimos {events.length} eventos
          </span>
        </div>
        {events.length === 0 ? (
          <div className="cc-card p-6 text-center">
            <p className="text-[13px] text-cc-text-muted italic">
              Nenhum evento onde esta pessoa foi ator.
            </p>
          </div>
        ) : (
          <div className="cc-card overflow-hidden">
            <ul className="divide-y divide-cc-border">
              {events.map((e) => (
                <li key={e.id} className="px-5 py-2.5 flex items-baseline gap-3 flex-wrap">
                  <span className="font-mono text-[12px] text-ink-500 flex-1 min-w-0 truncate">
                    {e.event_type}
                  </span>
                  <span className="text-[11px] text-cc-text-muted">{e.source_service}</span>
                  {e.entity_type ? (
                    <span className="text-[11px] text-bone-500 font-mono truncate max-w-[220px]">
                      {e.entity_type}
                      {e.entity_id ? ` · ${e.entity_id}` : ''}
                    </span>
                  ) : null}
                  <span
                    className="text-[11px] font-mono text-bone-500"
                    title={format(new Date(e.created_at), 'PPpp', { locale: ptBR })}
                  >
                    {formatDistanceToNow(new Date(e.created_at), {
                      addSuffix: true,
                      locale: ptBR,
                    })}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Impersonation history */}
      <section>
        <div className="flex items-baseline gap-3 mb-4">
          <h2 className="font-display text-[22px] italic text-ink-500">Impersonações</h2>
          <span className="cc-kicker text-bone-500">{impersonationHistory.length} sessões</span>
        </div>
        {impersonationHistory.length === 0 ? (
          <div className="cc-card p-6 text-center">
            <p className="text-[13px] text-cc-text-muted italic">
              Este perfil nunca foi impersonado.
            </p>
          </div>
        ) : (
          <div className="cc-card overflow-hidden">
            <ul className="divide-y divide-cc-border">
              {impersonationHistory.map((s: any) => {
                const active = !s.revoked_at && new Date(s.expires_at) > new Date()
                return (
                  <li key={s.id} className="px-5 py-3 flex items-baseline gap-3 flex-wrap">
                    <UserCog size={13} strokeWidth={1.5} className="text-bone-400 shrink-0" />
                    <span className="font-mono text-[12px] text-ink-500">
                      {format(new Date(s.started_at), 'PPpp', { locale: ptBR })}
                    </span>
                    {active ? (
                      <span className="text-[10.5px] font-mono px-1.5 py-0.5 rounded border text-clay-500 bg-clay-50 border-clay-100">
                        ativa
                      </span>
                    ) : s.revoked_at ? (
                      <span className="text-[10.5px] font-mono text-bone-500">
                        encerrada {format(new Date(s.revoked_at), 'HH:mm', { locale: ptBR })}
                      </span>
                    ) : (
                      <span className="text-[10.5px] font-mono text-bone-500">expirada</span>
                    )}
                    <span className="flex-1" />
                    {s.ip ? (
                      <span className="text-[11px] font-mono text-bone-500">{s.ip}</span>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          </div>
        )}
      </section>
    </>
  )
}

function Field({
  icon: Icon,
  label,
  value,
}: {
  icon: LucideIcon
  label: string
  value: string | null
}) {
  return (
    <div className="flex items-baseline gap-2">
      <Icon size={12} strokeWidth={1.5} />
      <span className="cc-kicker">{label}</span>
      <span className="font-mono text-[12px] text-ink-500 truncate">{value ?? '—'}</span>
    </div>
  )
}

function Counter({
  label,
  value,
  tone = 'default',
  icon: Icon,
}: {
  label: string
  value: number
  tone?: 'default' | 'attention' | 'passive' | 'alert'
  icon?: LucideIcon
}) {
  const toneClass =
    tone === 'alert'
      ? 'text-clay-400'
      : tone === 'attention'
      ? 'text-clay-300'
      : tone === 'passive'
      ? 'text-sage-500'
      : 'text-ink-700'
  return (
    <div className="cc-card p-5">
      <div className="flex items-center gap-2 text-ink-300 mb-3">
        {Icon ? <Icon size={13} strokeWidth={1.5} /> : null}
        <span className="cc-kicker">{label}</span>
      </div>
      <p className={`font-display text-[34px] leading-none ${toneClass}`}>{value}</p>
    </div>
  )
}
