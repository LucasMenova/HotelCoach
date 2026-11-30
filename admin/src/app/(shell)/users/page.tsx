// /users — directory of every profile in the system, with top-line
// counters by role + admin. Grid is client-side filterable (small N:
// ~dozens of profiles for the entire org).

import Link from 'next/link'
import { Shield, UserRound, UsersRound, UserPlus, type LucideIcon } from 'lucide-react'
import { createServiceClient } from '@/lib/supabase-server'
import { PageHeader } from '@/components/PageHeader'
import { InfoTip } from '@/components/InfoTip'
import { UsersGrid } from './UsersGrid'
import { roleClass } from '@/lib/people'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export type ProfileRow = {
  id: string
  auth_user_id: string | null
  name: string
  email: string | null
  role: string
  staff_role: string | null
  is_admin: boolean
  active: boolean
  property_id: string | null
  created_at: string
  avatar: string | null
}

async function loadProfiles(): Promise<ProfileRow[]> {
  const svc = createServiceClient()
  const { data } = await svc
    .from('profiles')
    .select(
      'id, auth_user_id, name, email, role, staff_role, is_admin, active, property_id, created_at, avatar',
    )
    .order('name', { ascending: true })
  return (data ?? []) as ProfileRow[]
}

export default async function UsersPage() {
  const profiles = await loadProfiles()

  const total = profiles.length
  const admins = profiles.filter((p) => p.is_admin).length
  const active = profiles.filter((p) => p.active).length

  const byRole = new Map<string, number>()
  for (const p of profiles) {
    byRole.set(p.role, (byRole.get(p.role) ?? 0) + 1)
  }
  const roleEntries = Array.from(byRole.entries()).sort((a, b) => b[1] - a[1])

  return (
    <>
      <PageHeader
        kicker="Dados · pessoas"
        title="Quem mora a {accent}."
        accent="plataforma"
        lede="Todos os perfis do Mobius Hotel — ativos e inativos, com papéis e vínculos de propriedade. Clica em alguém pra ver histórico e impersonar."
        actions={
          <Link href="/users/new" className="cc-btn-primary shrink-0">
            <UserPlus size={14} strokeWidth={1.5} />
            Novo usuário
          </Link>
        }
      />

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        <StatCell
          icon={UsersRound}
          label="Total"
          value={total}
          tooltip={
            <>
              Todas as linhas de <code>profiles</code>, inclusive inativos e admins. O grid
              abaixo permite filtrar por papel, ativo/inativo, admin-only.
            </>
          }
        />
        <StatCell
          icon={UserRound}
          label="Ativos"
          value={active}
          tone="passive"
          tooltip={
            <>
              Perfis com <code>active = true</code>. Inativos são perfis históricos — não
              aparecem no grid por padrão, habilita “incluir inativos” pra ver.
            </>
          }
        />
        <StatCell
          icon={Shield}
          label="Admins"
          value={admins}
          tone={admins > 0 ? 'attention' : 'default'}
          tooltip={
            <>
              Perfis com <code>is_admin = true</code>. Admin tem acesso ao dashboard, pode
              impersonar outros usuários e é flagado com um escudo no grid.
            </>
          }
        />
        <div className="cc-card p-5">
          <p className="cc-kicker mb-3">
            Por papel
            <InfoTip
              text={
                <>
                  Contagem de perfis agrupados por <code>profiles.role</code>. Os 4 valores
                  esperados são <strong>owner</strong>, <strong>manager</strong>,{' '}
                  <strong>staff</strong>, <strong>guest</strong>. Se aparecer outro valor,
                  provavelmente veio de seed antigo ou custom.
                </>
              }
            />
          </p>
          <div className="flex flex-wrap gap-1.5">
            {roleEntries.map(([role, count]) => (
              <span
                key={role}
                className={`text-[11px] font-mono px-2 py-0.5 rounded border ${roleClass(role)}`}
              >
                {role} · {count}
              </span>
            ))}
            {roleEntries.length === 0 ? (
              <span className="text-[12px] text-cc-text-muted italic">sem perfis</span>
            ) : null}
          </div>
        </div>
      </div>

      <UsersGrid profiles={profiles} />

      <p className="mt-8 text-[11.5px] text-cc-text-muted max-w-xl">
        Sem perfil do <em>owner</em>? O perfil é criado automaticamente quando o usuário faz login
        pela primeira vez no Mobius Hotel (trigger{' '}
        <span className="font-mono">handle_new_auth_user</span>).
      </p>
    </>
  )
}

function StatCell({
  icon: Icon,
  label,
  value,
  tone = 'default',
  tooltip,
}: {
  icon: LucideIcon
  label: string
  value: number
  tone?: 'default' | 'attention' | 'passive' | 'alert'
  tooltip?: React.ReactNode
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
        <span className="cc-kicker">
          {label}
          {tooltip ? <InfoTip text={tooltip} /> : null}
        </span>
      </div>
      <p className={`font-display text-[34px] leading-none ${toneClass}`}>{value}</p>
    </div>
  )
}
