'use client'

/**
 * Política de verificação em duas etapas do hotel (por papel).
 *
 * · Todos os membros veem a adoção por papel.
 * · Owner/manager veem a lista nominal; só o proprietário altera a política
 *   (auth_mfa_policy_save) e redefine o fator de um membro
 *   (/api/auth/mfa/reset). Se o proprietário tiver fator, as duas ações
 *   pedem sessão AAL2 — o código é pedido aqui mesmo.
 * · Prazo de adaptação: durante o prazo ninguém é bloqueado; depois, quem
 *   não tem fator é levado a /settings/security pelo middleware.
 */
import { useCallback, useState } from 'react'
import { Building2, Loader2, RotateCcw, Save, ShieldCheck, Users } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useProperty } from '@/contexts/PropertyContext'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { Modal } from '@/components/shared/Modal'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { cn } from '@/lib/utils'
import { MfaChallenge } from './MfaChallenge'
import { formatDateBR, ROLE_LABEL } from './mfa'

type Policy = {
  ok: boolean
  error?: string
  my_role: string
  can_edit: boolean
  required_roles: string[]
  grace_until: string | null
  enforced: boolean
  updated_at: string | null
  updated_by_name: string | null
  stats: Record<string, { members: number; with_mfa: number }>
  members: Array<{ auth_user_id: string; name: string; role: string; has_mfa: boolean; is_me: boolean }>
}

const ROLES = ['owner', 'manager', 'staff'] as const
const GRACE_OPTIONS = [
  { days: 0, label: 'Imediato' },
  { days: 7, label: '7 dias' },
  { days: 14, label: '14 dias' },
  { days: 30, label: '30 dias' },
]

type PendingAction = { kind: 'save' } | { kind: 'reset'; member: Policy['members'][number] }

export function MfaPolicyCard({ refreshKey = 0 }: { refreshKey?: number }) {
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id
  const [loading, setLoading] = useState(true)
  const [policy, setPolicy] = useState<Policy | null>(null)
  const [roles, setRoles] = useState<string[]>([])
  const [graceDays, setGraceDays] = useState(7)
  const [saving, setSaving] = useState(false)
  const [stepUp, setStepUp] = useState<PendingAction | null>(null)
  const [confirmReset, setConfirmReset] = useState<Policy['members'][number] | null>(null)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('auth_mfa_policy_get', { p_property_id: propertyId })
      const p = data as Policy | null
      if (!error && p?.ok) {
        setPolicy(p)
        setRoles(p.required_roles ?? [])
      } else {
        setPolicy(null)
      }
    } finally {
      setLoading(false)
    }
    // refreshKey recarrega quando o usuário ativa/remove o próprio fator
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [propertyId, refreshKey])

  usePageBootstrap(load, setLoading)

  const dirty = !!policy && (roles.slice().sort().join(',') !== (policy.required_roles ?? []).slice().sort().join(','))

  const save = async () => {
    if (!propertyId || !policy?.can_edit) return
    setSaving(true)
    const { data, error } = await supabase.rpc('auth_mfa_policy_save', {
      p_property_id: propertyId,
      p_required_roles: roles,
      p_grace_days: roles.length ? graceDays : 0,
    })
    setSaving(false)
    const res = data as { ok: boolean; error?: string } | null
    if (res?.error === 'aal2_required') {
      setStepUp({ kind: 'save' })
      return
    }
    if (error || !res?.ok) {
      toast.error('Não foi possível salvar. Tente de novo em um momento.')
      return
    }
    toast.success(roles.length ? 'Política salva.' : 'Verificação volta a ser opcional.')
    void load()
  }

  const reset = async (member: Policy['members'][number]) => {
    if (!propertyId) return
    const res = await fetch('/api/auth/mfa/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ property_id: propertyId, auth_user_id: member.auth_user_id }),
    })
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
    if (json.error === 'aal2_required') {
      setStepUp({ kind: 'reset', member })
      return
    }
    if (!res.ok || !json.ok) {
      toast.error(`Não foi possível redefinir. código · ${json.error ?? res.status}`)
      return
    }
    toast.success(`Verificação de ${member.name.split(' ')[0]} redefinida.`)
    void load()
  }

  const onStepUpVerified = async () => {
    const a = stepUp
    setStepUp(null)
    if (!a) return
    if (a.kind === 'save') await save()
    else await reset(a.member)
  }

  if (!propertyId) return null

  return (
    <section className="glass-strong rounded-[24px] p-5 md:p-6 space-y-5" aria-labelledby="mfa-policy-title">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-sage-500/20 bg-sage-500/10 text-sage-600">
          <Building2 size={18} strokeWidth={1.5} />
        </span>
        <div className="min-w-0">
          <p id="mfa-policy-title" className="font-display text-[20px] leading-tight text-ink-700">
            Política do hotel
          </p>
          <p className="mono-label mt-0.5 truncate">{currentProperty?.name}</p>
        </div>
      </div>

      {loading ? (
        <div className="space-y-2" role="status">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-12 w-full rounded-[14px] bg-ink-700/5 skeleton-shimmer" />
          ))}
        </div>
      ) : !policy ? (
        <p className="text-sm text-ink-400">Não foi possível carregar a política. Tente de novo em um momento.</p>
      ) : (
        <>
          <p className="text-sm text-ink-500">
            Papéis marcados precisam da verificação em duas etapas para entrar.
            {policy.can_edit ? '' : ' Só o proprietário altera esta política.'}
          </p>

          <fieldset className="space-y-2" disabled={!policy.can_edit || saving}>
            <legend className="sr-only">Papéis obrigatórios</legend>
            {ROLES.map((r) => {
              const st = policy.stats?.[r] ?? { members: 0, with_mfa: 0 }
              const checked = roles.includes(r)
              return (
                <label
                  key={r}
                  className={cn(
                    'flex items-center gap-3 rounded-[14px] border px-3.5 py-3 transition-colors duration-mh-fast',
                    policy.can_edit ? 'cursor-pointer' : 'cursor-default',
                    checked ? 'border-sage-500/30 bg-sage-500/[0.07]' : 'border-bone-200',
                  )}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => setRoles((prev) => (e.target.checked ? [...prev, r] : prev.filter((x) => x !== r)))}
                    className="h-4 w-4 shrink-0 accent-clay-500"
                  />
                  <span className="flex-1 text-sm font-medium text-ink-700">{ROLE_LABEL[r]}</span>
                  <span className="mono-label tabular-nums">
                    {st.with_mfa} de {st.members} com verificação
                  </span>
                </label>
              )
            })}
          </fieldset>

          {policy.can_edit && dirty && roles.length > 0 && (
            <div className="space-y-1.5">
              <p className="cc-label">Prazo para cada pessoa ativar</p>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Prazo de adaptação">
                {GRACE_OPTIONS.map((o) => (
                  <button
                    key={o.days}
                    type="button"
                    role="radio"
                    aria-checked={graceDays === o.days}
                    onClick={() => setGraceDays(o.days)}
                    className={cn(
                      'rounded-full border px-3 py-1.5 text-xs transition-colors duration-mh-fast',
                      graceDays === o.days ? 'border-sage-500/40 bg-sage-500/10 text-ink-700' : 'border-bone-300 text-ink-400 hover:text-ink-700',
                    )}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
              <p className="mono-label">durante o prazo ninguém é bloqueado · depois, o acesso pede o cadastro</p>
            </div>
          )}

          {!dirty && policy.required_roles.length > 0 && (
            <p className="mono-label">
              {policy.enforced ? 'em vigor' : `em vigor a partir de ${formatDateBR(policy.grace_until)}`}
              {policy.updated_by_name ? ` · por ${policy.updated_by_name.split(' ')[0]}` : ''}
              {policy.updated_at ? ` · ${formatDateBR(policy.updated_at)}` : ''}
            </p>
          )}

          {policy.can_edit && (
            <div className="flex justify-end">
              <button type="button" onClick={() => void save()} disabled={!dirty || saving} className="cc-btn-secondary">
                {saving ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Save size={14} strokeWidth={1.5} />}
                Salvar política
              </button>
            </div>
          )}

          {policy.members.length > 0 && (
            <div className="space-y-2">
              <p className="cc-label inline-flex items-center gap-1.5">
                <Users size={12} strokeWidth={1.5} />
                Equipe
              </p>
              <ul className="divide-y divide-bone-200 rounded-[18px] border border-bone-200">
                {policy.members.map((m) => (
                  <li key={m.auth_user_id} className="flex items-center gap-3 px-4 py-2.5">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-sage-400 to-ink-700 text-xs font-medium text-bone-50">
                      {m.name.charAt(0)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-ink-700">
                        {m.name.split(' ')[0]}
                        {m.is_me ? <span className="text-ink-400"> · você</span> : null}
                      </p>
                      <p className="mono-label">{ROLE_LABEL[m.role] ?? m.role}</p>
                    </div>
                    <span className={cn('inline-flex items-center gap-1 text-[11px]', m.has_mfa ? 'text-status-ready-text' : 'text-ink-400')}>
                      <span className={cn('h-1.5 w-1.5 rounded-full', m.has_mfa ? 'bg-sage-500' : 'bg-ink-300')} />
                      {m.has_mfa ? 'Ativa' : roles.includes(m.role) ? 'Pendente' : 'Inativa'}
                    </span>
                    {policy.can_edit && m.has_mfa && !m.is_me && (
                      <button
                        type="button"
                        onClick={() => setConfirmReset(m)}
                        className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] text-ink-400 transition-colors hover:bg-ink-700/[0.05] hover:text-ink-700"
                      >
                        <RotateCcw size={12} strokeWidth={1.5} />
                        Redefinir
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      {confirmReset && (
        <ConfirmDialog
          open
          onClose={() => setConfirmReset(null)}
          onConfirm={async () => {
            const m = confirmReset
            setConfirmReset(null)
            await reset(m)
          }}
          title={`Redefinir a verificação de ${confirmReset.name.split(' ')[0]}?`}
          description="Os autenticadores e códigos de recuperação dessa pessoa deixam de valer. No próximo acesso ela cadastra um novo celular."
          confirmLabel="Redefinir"
          variant="danger"
        />
      )}

      <Modal open={!!stepUp} onClose={() => setStepUp(null)} title="Confirme que é você" size="sm">
        <div className="space-y-4">
          <p className="text-sm text-ink-500">Mudanças de acesso pedem o código do seu autenticador.</p>
          {stepUp && <MfaChallenge compact onVerified={() => void onStepUpVerified()} onCancel={() => setStepUp(null)} />}
        </div>
      </Modal>

      <p className="mono-label inline-flex items-center gap-1.5">
        <ShieldCheck size={12} strokeWidth={1.5} />
        códigos TOTP · compatível com Google e Microsoft Authenticator
      </p>
    </section>
  )
}
