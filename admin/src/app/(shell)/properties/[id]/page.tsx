// /properties/[id] — single-property drill-down with cross-domain
// counters (via admin_property_summary RPC) + members + recent events.

import Link from 'next/link'
import { notFound } from 'next/navigation'
import {
  Activity,
  ArrowLeft,
  BadgeCheck,
  Bed,
  Building2,
  Dumbbell,
  Package,
  Receipt,
  Users,
  Wrench,
  type LucideIcon,
} from 'lucide-react'
import { format, formatDistanceToNow } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { createServiceClient } from '@/lib/supabase-server'
import { PageHeader } from '@/components/PageHeader'
import { roleClass } from '@/lib/people'

export const dynamic = 'force-dynamic'
export const revalidate = 0

type Summary = {
  property: {
    id: string
    name: string
    location: string
    type: string
    status: string
    bedrooms: number | null
    bathrooms: number | null
    sq_meters: number | null
    created_at: string
  }
  counters: {
    members: number
    staff: number
    tickets_open: number
    tickets_total: number
    expenses_30d: number
    expenses_spent_30d: number
    approvals_pending: number
    inventory_low: number
    wellness_sessions_30d: number
    events_30d: number
    last_event_at: string | null
  }
}

async function loadSummary(id: string): Promise<Summary | null> {
  const svc = createServiceClient()
  const { data, error } = await svc.rpc('admin_property_summary', { p_property_id: id })
  if (error || !data) return null
  return data as Summary
}

async function loadMembers(propertyId: string) {
  const svc = createServiceClient()
  const { data } = await svc
    .from('property_memberships')
    .select('id, auth_user_id, role, created_at')
    .eq('property_id', propertyId)
    .order('created_at', { ascending: false })

  const memberships = data ?? []
  const authIds = memberships.map((m) => m.auth_user_id)
  if (authIds.length === 0) return []

  const { data: profiles } = await svc
    .from('profiles')
    .select('id, auth_user_id, name, email, role, is_admin, active')
    .in('auth_user_id', authIds)

  const profileMap = new Map<string, any>()
  for (const p of profiles ?? []) profileMap.set(p.auth_user_id, p)

  return memberships.map((m) => ({
    membership_id: m.id,
    role: m.role,
    created_at: m.created_at,
    profile: profileMap.get(m.auth_user_id) ?? null,
  }))
}

async function loadEvents(propertyId: string) {
  const svc = createServiceClient()
  const { data } = await svc
    .from('event_log')
    .select('id, event_type, source_service, actor_id, entity_type, entity_id, created_at')
    .eq('property_id', propertyId)
    .order('created_at', { ascending: false })
    .limit(30)
  return data ?? []
}

export default async function PropertyDetailPage({ params }: { params: { id: string } }) {
  const propertyId = decodeURIComponent(params.id)
  const summary = await loadSummary(propertyId)
  if (!summary) notFound()

  const [members, events] = await Promise.all([
    loadMembers(propertyId),
    loadEvents(propertyId),
  ])

  const p = summary.property
  const c = summary.counters

  return (
    <>
      <div className="mb-4">
        <Link
          href="/properties"
          className="inline-flex items-center gap-1.5 text-[12px] font-mono text-bone-500 hover:text-ink-500 transition"
        >
          <ArrowLeft size={12} strokeWidth={1.5} />
          Todas as propriedades
        </Link>
      </div>

      <PageHeader
        kicker={
          <>
            <Building2 size={11} strokeWidth={1.5} className="inline -mt-0.5 mr-1.5" />
            {p.type} · <span className="font-mono text-bone-500">{p.id}</span>
          </>
        }
        title={`${p.name}{accent}`}
        accent="."
        lede={`${p.location}${
          p.bedrooms || p.bathrooms
            ? ` · ${p.bedrooms ?? '?'} dorms · ${p.bathrooms ?? '?'} banh.${
                p.sq_meters ? ` · ${p.sq_meters} m²` : ''
              }`
            : ''
        }`}
        actions={
          <span
            className={`text-[10.5px] font-mono px-2 py-0.5 rounded ${
              p.status === 'active'
                ? 'bg-sage-50 text-sage-600 border border-sage-100'
                : 'bg-bone-50 text-bone-500 border border-bone-200'
            }`}
          >
            {p.status}
          </span>
        }
      />

      {/* Counters grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-10">
        <Counter icon={Users} label="Membros" value={c.members} />
        <Counter icon={Users} label="Staff" value={c.staff} />
        <Counter
          icon={Wrench}
          label="Chamados abertos"
          value={c.tickets_open}
          tone={c.tickets_open > 0 ? 'attention' : 'passive'}
          caption={`${c.tickets_total} total`}
        />
        <Counter
          icon={BadgeCheck}
          label="Aprovações pendentes"
          value={c.approvals_pending}
          tone={c.approvals_pending > 0 ? 'attention' : 'passive'}
        />
        <Counter
          icon={Receipt}
          label="Despesas · 30d"
          value={c.expenses_30d}
          caption={`R$ ${(c.expenses_spent_30d ?? 0).toLocaleString('pt-BR', {
            minimumFractionDigits: 2,
          })}`}
        />
        <Counter
          icon={Package}
          label="Inventário em baixa"
          value={c.inventory_low}
          tone={c.inventory_low > 0 ? 'attention' : 'passive'}
        />
        <Counter icon={Dumbbell} label="Sessões wellness · 30d" value={c.wellness_sessions_30d} />
        <Counter icon={Activity} label="Eventos · 30d" value={c.events_30d} />
      </div>

      {/* Members */}
      <section className="mb-10">
        <div className="flex items-baseline gap-3 mb-4">
          <h2 className="font-display text-[22px] italic text-sage-600">Quem tem acesso</h2>
          <span className="cc-kicker text-bone-500">{members.length} pessoas</span>
        </div>
        {members.length === 0 ? (
          <div className="cc-card p-6 text-center">
            <p className="text-[13px] text-cc-text-muted italic">Sem membros nesta propriedade.</p>
          </div>
        ) : (
          <div className="cc-card overflow-hidden">
            <ul className="divide-y divide-cc-border">
              {members.map((m) => (
                <li key={m.membership_id} className="px-5 py-3 flex items-center gap-3">
                  <Bed size={12} strokeWidth={1.5} className="text-bone-400 shrink-0" />
                  {m.profile ? (
                    <Link
                      href={`/users/${encodeURIComponent(m.profile.id)}`}
                      className="flex-1 font-display text-[15px] text-ink-700 hover:text-sage-600 transition truncate"
                    >
                      {m.profile.name}
                    </Link>
                  ) : (
                    <span className="flex-1 text-[12px] font-mono text-bone-500 italic truncate">
                      perfil ausente ({m.role})
                    </span>
                  )}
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

      {/* Events */}
      <section>
        <div className="flex items-baseline gap-3 mb-4">
          <h2 className="font-display text-[22px] italic text-clay-500">Últimos eventos</h2>
          <span className="cc-kicker text-bone-500">{events.length} eventos</span>
          <Link
            href={`/ops/events?q=${encodeURIComponent(propertyId)}`}
            className="ml-auto text-[11px] font-mono text-bone-500 hover:text-ink-500 transition"
          >
            ver no feed ao vivo →
          </Link>
        </div>
        {events.length === 0 ? (
          <div className="cc-card p-6 text-center">
            <p className="text-[13px] text-cc-text-muted italic">
              Sem eventos registrados para esta propriedade.
            </p>
          </div>
        ) : (
          <div className="cc-card overflow-hidden">
            <ul className="divide-y divide-cc-border">
              {events.map((e: any) => (
                <li key={e.id} className="px-5 py-2.5 flex items-baseline gap-3 flex-wrap">
                  <span className="font-mono text-[12px] text-ink-500 flex-1 min-w-0 truncate">
                    {e.event_type}
                  </span>
                  <span className="text-[11px] text-cc-text-muted">{e.source_service}</span>
                  {e.entity_type ? (
                    <span className="text-[11px] text-bone-500 font-mono truncate max-w-[220px]">
                      {e.entity_type}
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
    </>
  )
}

function Counter({
  icon: Icon,
  label,
  value,
  caption,
  tone = 'default',
}: {
  icon: LucideIcon
  label: string
  value: number
  caption?: string
  tone?: 'default' | 'attention' | 'passive' | 'alert'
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
        <Icon size={13} strokeWidth={1.5} />
        <span className="cc-kicker">{label}</span>
      </div>
      <p className={`font-display text-[30px] leading-none ${toneClass}`}>{value}</p>
      {caption ? (
        <p className="text-[11px] font-mono text-bone-500 mt-1.5">{caption}</p>
      ) : null}
    </div>
  )
}
