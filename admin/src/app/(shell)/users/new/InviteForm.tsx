'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import toast from 'react-hot-toast'
import { Loader2, UserPlus, ArrowLeft, Copy, Check, Mail, Building2 } from 'lucide-react'

type Property = { id: string; name: string }
type Role = 'owner' | 'manager' | 'staff' | 'guest'
type StaffRole =
  | 'housekeeper'
  | 'chef'
  | 'gardener'
  | 'pool_tech'
  | 'security'
  | 'driver'
  | 'maintenance'
  | 'general'

type GrantResult = { propertyId: string; ok: boolean; error?: string }

type InviteResult = {
  ok: true
  method: 'email' | 'manual' | 'partial'
  user: {
    id: string
    email: string
    name: string
    role: Role
    staffRole: StaffRole | null
    propertyIds?: string[]
  }
  grants: GrantResult[]
  tempPassword: string
  warning?: string
}

const ROLE_OPTIONS: Array<{ value: Role; label: string; hint: string }> = [
  { value: 'owner', label: 'Owner', hint: 'Vê tudo da propriedade, aprova despesas, acesso total no app do morador' },
  { value: 'manager', label: 'Manager', hint: 'Governanta — escalação, checklists, inventário, relatórios' },
  { value: 'staff', label: 'Staff', hint: 'Copeira, chef, caseiro — executa tarefas atribuídas' },
  { value: 'guest', label: 'Guest', hint: 'Convidado com acesso limitado (raro)' },
]

// Must match the StaffRole enum in src/lib/types.ts + the STAFF_ROLES
// array in admin/src/app/api/users/invite/route.ts. Labels come from
// the main app's getStaffRoleLabel() (kept in sync manually; low churn).
const STAFF_ROLE_OPTIONS: Array<{ value: StaffRole; label: string }> = [
  { value: 'housekeeper', label: 'Camareira' },
  { value: 'chef', label: 'Chef' },
  { value: 'gardener', label: 'Jardineiro' },
  { value: 'pool_tech', label: 'Técnico de Piscina' },
  { value: 'security', label: 'Segurança' },
  { value: 'driver', label: 'Motorista' },
  { value: 'maintenance', label: 'Manutenção' },
  { value: 'general', label: 'Geral' },
]

export function InviteForm({ properties }: { properties: Property[] }) {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [role, setRole] = useState<Role>('staff')
  // Staff sub-role — only relevant when role === 'staff'. Defaults to
  // 'general' so the dropdown always has a valid selection.
  const [staffRole, setStaffRole] = useState<StaffRole>('general')
  // Multi-property — a Set for O(1) toggle + dedupe. Pre-selects the first
  // property so the submit button isn't gated by an empty selection on an
  // otherwise-valid form.
  const [propertyIds, setPropertyIds] = useState<Set<string>>(() =>
    properties[0] ? new Set([properties[0].id]) : new Set(),
  )
  const [pending, setPending] = useState(false)
  const [result, setResult] = useState<InviteResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const propertyIdsArray = useMemo(() => Array.from(propertyIds), [propertyIds])
  const propertyNameById = useMemo(() => {
    const m = new Map<string, string>()
    for (const p of properties) m.set(p.id, p.name)
    return m
  }, [properties])

  const disabled =
    pending || !email || !name || !role || propertyIds.size === 0 || (role === 'staff' && !staffRole)

  function togglePropertyId(id: string) {
    setPropertyIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function selectAllProperties() {
    setPropertyIds(new Set(properties.map((p) => p.id)))
  }

  function clearAllProperties() {
    setPropertyIds(new Set())
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (disabled) return
    setPending(true)
    setError(null)
    setResult(null)
    try {
      const res = await fetch('/api/users/invite', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          name: name.trim(),
          role,
          // Only send staffRole when role === 'staff' — avoids drift on
          // non-staff accounts.
          ...(role === 'staff' ? { staffRole } : {}),
          propertyIds: propertyIdsArray,
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        setError(json.error || `falhou (HTTP ${res.status})`)
        return
      }
      setResult(json as InviteResult)
      toast.success('Usuário criado')
      router.refresh()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'erro inesperado')
    } finally {
      setPending(false)
    }
  }

  async function copyPassword(password: string) {
    try {
      await navigator.clipboard.writeText(password)
      setCopied(true)
      toast.success('Senha copiada')
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error('Não foi possível copiar')
    }
  }

  function resetForm() {
    setEmail('')
    setName('')
    setRole('staff')
    setStaffRole('general')
    setPropertyIds(properties[0] ? new Set([properties[0].id]) : new Set())
    setResult(null)
    setError(null)
  }

  // Success state — show what happened + password fallback + quick link back.
  if (result) {
    const grantedIds = result.user.propertyIds ?? result.grants.filter((g) => g.ok).map((g) => g.propertyId)
    const failedGrants = result.grants.filter((g) => !g.ok)

    return (
      <div className="cc-card p-8 max-w-2xl">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-full bg-sage-100 flex items-center justify-center shrink-0">
            <Check size={18} strokeWidth={1.5} className="text-sage-600" />
          </div>
          <div>
            <p className="cc-kicker mb-1">Usuário criado</p>
            <h2 className="font-display text-[22px] text-ink-700 leading-tight">
              {result.user.name}
              <em className="text-clay-300 not-italic">.</em>
            </h2>
          </div>
        </div>

        <dl className="space-y-2 mb-6 text-[13px]">
          <div className="flex gap-3">
            <dt className="w-28 text-bone-500 font-mono text-[11px] pt-0.5">email</dt>
            <dd className="text-ink-600 flex-1 font-mono text-[12px]">{result.user.email}</dd>
          </div>
          <div className="flex gap-3">
            <dt className="w-28 text-bone-500 font-mono text-[11px] pt-0.5">papel</dt>
            <dd className="text-ink-600 flex-1">
              {result.user.role}
              {result.user.staffRole ? (
                <span className="text-cc-text-muted">
                  {' '}
                  ·{' '}
                  {STAFF_ROLE_OPTIONS.find((o) => o.value === result.user.staffRole)?.label ??
                    result.user.staffRole}
                </span>
              ) : null}
            </dd>
          </div>
          <div className="flex gap-3">
            <dt className="w-28 text-bone-500 font-mono text-[11px] pt-0.5">propriedades</dt>
            <dd className="text-ink-600 flex-1">
              {grantedIds.length === 0 ? (
                <span className="text-clay-500">nenhuma</span>
              ) : (
                <ul className="space-y-0.5">
                  {grantedIds.map((pid) => (
                    <li key={pid} className="flex items-center gap-1.5">
                      <Building2 size={11} strokeWidth={1.5} className="text-bone-500" />
                      <span>{propertyNameById.get(pid) ?? pid}</span>
                      <span className="text-[10.5px] font-mono text-bone-500">· {pid}</span>
                    </li>
                  ))}
                </ul>
              )}
            </dd>
          </div>
          <div className="flex gap-3">
            <dt className="w-28 text-bone-500 font-mono text-[11px] pt-0.5">id</dt>
            <dd className="text-ink-600 flex-1 font-mono text-[11px]">{result.user.id}</dd>
          </div>
        </dl>

        {failedGrants.length > 0 || result.warning ? (
          <div className="bg-clay-50 border border-clay-200 rounded-cc-md p-4 mb-5">
            <p className="text-[12px] text-clay-500">
              <strong>Atenção:</strong>{' '}
              {result.warning ||
                `${failedGrants.length} vínculo(s) falharam: ${failedGrants
                  .map((f) => `${f.propertyId} (${f.error})`)
                  .join(', ')}`}
            </p>
          </div>
        ) : null}

        {/* Email dispatch status */}
        {result.method === 'email' ? (
          <div className="bg-sage-50 border border-sage-200 rounded-cc-md p-4 mb-5">
            <div className="flex items-center gap-2 text-sage-600 mb-2">
              <Mail size={14} strokeWidth={1.5} />
              <span className="cc-kicker">Email enviado</span>
            </div>
            <p className="text-[12.5px] text-ink-500 leading-relaxed">
              Supabase disparou um email de definição de senha pra{' '}
              <code className="font-mono text-[11.5px]">{result.user.email}</code>. Assim
              que o usuário clicar no link, ele define a senha e loga normal.
            </p>
          </div>
        ) : (
          <div className="bg-bone-100 border border-bone-300 rounded-cc-md p-4 mb-5">
            <div className="flex items-center gap-2 text-ink-500 mb-2">
              <Mail size={14} strokeWidth={1.5} />
              <span className="cc-kicker">SMTP não confirmado</span>
            </div>
            <p className="text-[12.5px] text-ink-500 leading-relaxed mb-3">
              O email pode ou não ter saído (Supabase não retorna erro claro sem SMTP
              customizado). Pra garantir, passa a senha temporária abaixo pro usuário
              manualmente. Ele troca depois em{' '}
              <code className="font-mono text-[11px]">/reset-password</code> ou no
              próprio dashboard.
            </p>
          </div>
        )}

        {/* Temp password card */}
        <div className="bg-ink-700 text-bone-50 rounded-cc-md p-5 mb-6">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <p className="cc-kicker text-bone-400 mb-1">Senha temporária</p>
              <code className="font-mono text-[15px] text-bone-50 break-all">
                {result.tempPassword}
              </code>
            </div>
            <button
              type="button"
              onClick={() => copyPassword(result.tempPassword)}
              className="flex items-center gap-1.5 text-[11.5px] font-mono px-3 py-2 rounded-cc-sm bg-bone-50/10 hover:bg-bone-50/20 transition-colors text-bone-100"
            >
              {copied ? <Check size={12} strokeWidth={1.5} /> : <Copy size={12} strokeWidth={1.5} />}
              {copied ? 'copiado' : 'copiar'}
            </button>
          </div>
          <p className="text-[10.5px] text-bone-400 mt-3 leading-relaxed font-mono">
            Mostrada só uma vez. Depois que você sair dessa tela, não tem como recuperar —
            só resetar de novo. Recomendação: o usuário troca no primeiro login.
          </p>
        </div>

        {/* Actions */}
        <div className="flex items-center gap-3 flex-wrap">
          <button type="button" onClick={resetForm} className="cc-btn-primary">
            <UserPlus size={14} strokeWidth={1.5} />
            Criar outro
          </button>
          <Link href={`/users/${encodeURIComponent(result.user.id)}`} className="cc-btn-secondary">
            Ver perfil
          </Link>
          <Link href="/users" className="cc-btn-ghost">
            <ArrowLeft size={14} strokeWidth={1.5} />
            Voltar para lista
          </Link>
        </div>
      </div>
    )
  }

  // Form state
  return (
    <form onSubmit={onSubmit} className="grid md:grid-cols-[1fr_340px] gap-4">
      <div className="cc-card p-6 space-y-5">
        <div>
          <label className="cc-label" htmlFor="email">
            Email
          </label>
          <input
            id="email"
            type="email"
            required
            autoFocus
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="cc-input"
            placeholder="novo.usuario@casa-coach.com"
            autoComplete="off"
          />
          <p className="text-[11px] text-cc-text-muted mt-1.5 leading-relaxed">
            Usado pra login e pro email de definição de senha.
          </p>
        </div>

        <div>
          <label className="cc-label" htmlFor="name">
            Nome completo
          </label>
          <input
            id="name"
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="cc-input"
            placeholder="Maria Silva"
          />
          <p className="text-[11px] text-cc-text-muted mt-1.5 leading-relaxed">
            Exibido no app. Vai direto pra{' '}
            <code className="font-mono text-[11px]">profiles.name</code>.
          </p>
        </div>

        <div>
          <label className="cc-label">Papel na propriedade</label>
          <div className="grid grid-cols-2 gap-2">
            {ROLE_OPTIONS.map((opt) => (
              <label
                key={opt.value}
                className={`cursor-pointer border rounded-cc-md p-3 transition-colors ${
                  role === opt.value
                    ? 'border-ink-500 bg-bone-50'
                    : 'border-bone-200 hover:border-bone-300'
                }`}
              >
                <input
                  type="radio"
                  name="role"
                  value={opt.value}
                  checked={role === opt.value}
                  onChange={() => setRole(opt.value)}
                  className="sr-only"
                />
                <div className="flex items-baseline gap-2 mb-1">
                  <span className="font-medium text-[13px] text-ink-600">{opt.label}</span>
                  {role === opt.value ? (
                    <Check size={12} strokeWidth={1.5} className="text-sage-600" />
                  ) : null}
                </div>
                <p className="text-[11px] text-cc-text-muted leading-snug">{opt.hint}</p>
              </label>
            ))}
          </div>
        </div>

        {/* Staff sub-role — only when role === 'staff'. Conditional render
            keeps the form cleaner for owner / manager / guest. */}
        {role === 'staff' ? (
          <div>
            <label className="cc-label" htmlFor="staffRole">
              Tipo de staff
            </label>
            <select
              id="staffRole"
              value={staffRole}
              onChange={(e) => setStaffRole(e.target.value as StaffRole)}
              className="cc-input"
              required
            >
              {STAFF_ROLE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-cc-text-muted mt-1.5 leading-relaxed">
              Vai pra <code className="font-mono text-[11px]">profiles.staff_role</code>. Define
              quais tarefas aparecem pra essa pessoa no app de staff.
            </p>
          </div>
        ) : null}

        <div>
          <div className="flex items-baseline justify-between mb-2">
            <label className="cc-label mb-0">Propriedades</label>
            <div className="flex items-center gap-2 text-[11px] font-mono">
              <button
                type="button"
                onClick={selectAllProperties}
                className="text-bone-500 hover:text-ink-500 transition-colors"
              >
                todas
              </button>
              <span className="text-bone-300">·</span>
              <button
                type="button"
                onClick={clearAllProperties}
                className="text-bone-500 hover:text-ink-500 transition-colors"
              >
                limpar
              </button>
            </div>
          </div>
          {properties.length === 0 ? (
            <p className="text-[12px] text-clay-500 italic">
              Nenhuma propriedade cadastrada. Cria uma em <code>/properties</code> antes.
            </p>
          ) : (
            <div className="space-y-1.5 max-h-64 overflow-y-auto border border-bone-200 rounded-cc-md p-2">
              {properties.map((p) => {
                const checked = propertyIds.has(p.id)
                return (
                  <label
                    key={p.id}
                    className={`flex items-start gap-3 p-2.5 rounded-cc-sm cursor-pointer transition-colors ${
                      checked ? 'bg-bone-50' : 'hover:bg-bone-50/50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => togglePropertyId(p.id)}
                      className="mt-0.5 accent-sage-500"
                    />
                    <span className="flex-1 min-w-0">
                      <span className="block text-[13px] text-ink-600 font-medium">{p.name}</span>
                      <span className="block font-mono text-[10.5px] text-bone-500">{p.id}</span>
                    </span>
                    {checked ? (
                      <Check size={13} strokeWidth={1.5} className="text-sage-600 shrink-0 mt-1" />
                    ) : null}
                  </label>
                )
              })}
            </div>
          )}
          <p className="text-[11px] text-cc-text-muted mt-2 leading-relaxed">
            Cria uma linha em{' '}
            <code className="font-mono text-[11px]">property_memberships</code> por propriedade
            selecionada, todas com o papel acima.{' '}
            {propertyIds.size > 0 ? (
              <span className="text-ink-500">
                {propertyIds.size} selecionada{propertyIds.size === 1 ? '' : 's'}.
              </span>
            ) : (
              <span className="text-clay-500">Selecione pelo menos uma.</span>
            )}
          </p>
        </div>

        {error ? (
          <div className="bg-clay-50 border border-clay-200 rounded-cc-md p-3">
            <p className="text-[12.5px] text-clay-500">{error}</p>
          </div>
        ) : null}

        <div className="flex items-center gap-3 pt-2">
          <button type="submit" disabled={disabled} className="cc-btn-primary">
            {pending ? (
              <>
                <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
                Criando
              </>
            ) : (
              <>
                <UserPlus size={14} strokeWidth={1.5} />
                Criar usuário
              </>
            )}
          </button>
          <Link href="/users" className="cc-btn-ghost">
            <ArrowLeft size={14} strokeWidth={1.5} />
            Cancelar
          </Link>
        </div>
      </div>

      {/* Side panel with what the button actually does */}
      <aside className="cc-card p-5">
        <p className="cc-kicker mb-3">O que acontece ao criar</p>
        <ol className="space-y-2.5 text-[12px] text-cc-text-muted leading-relaxed">
          <li>
            <span className="font-mono text-ink-400 mr-1.5">01</span>
            <code className="font-mono text-[11px] text-ink-500">auth.admin.createUser</code>{' '}
            cria a linha em <code className="font-mono text-[11px] text-ink-500">auth.users</code>
            com senha temporária + email já confirmado.
          </li>
          <li>
            <span className="font-mono text-ink-400 mr-1.5">02</span>O trigger{' '}
            <code className="font-mono text-[11px] text-ink-500">handle_new_auth_user</code>{' '}
            auto-cria a linha em <code className="font-mono text-[11px] text-ink-500">profiles</code>{' '}
            e emite <code className="font-mono text-[11px] text-ink-500">user.created</code>.
          </li>
          {role === 'staff' ? (
            <li>
              <span className="font-mono text-ink-400 mr-1.5">03</span>
              <code className="font-mono text-[11px] text-ink-500">profiles.staff_role</code> é
              stampado com o tipo de staff escolhido.
            </li>
          ) : null}
          <li>
            <span className="font-mono text-ink-400 mr-1.5">{role === 'staff' ? '04' : '03'}</span>
            Uma linha em <code className="font-mono text-[11px] text-ink-500">property_memberships</code>
            por propriedade selecionada. Cada insert emite{' '}
            <code className="font-mono text-[11px] text-ink-500">membership.granted</code> no
            event log.
          </li>
          <li>
            <span className="font-mono text-ink-400 mr-1.5">{role === 'staff' ? '05' : '04'}</span>
            <code className="font-mono text-[11px] text-ink-500">resetPasswordForEmail</code>{' '}
            envia o email de definição de senha.
          </li>
          <li>
            <span className="font-mono text-ink-400 mr-1.5">{role === 'staff' ? '06' : '05'}</span>
            Retorna a senha temporária pra você passar manualmente se o email não chegar.
          </li>
        </ol>

        <div className="mt-5 pt-4 border-t border-bone-200">
          <p className="cc-kicker mb-2">SMTP</p>
          <p className="text-[11.5px] text-cc-text-muted leading-relaxed">
            Configure em Supabase → Settings → Authentication → SMTP (URL format:{' '}
            <code className="font-mono text-[10.5px] text-ink-500">
              https://supabase.com/dashboard/project/&lt;your-project-ref&gt;/settings/auth
            </code>
            ). Sem isso os emails caem em rate limit baixíssimo. Resend / SendGrid / SES
            servem. Walkthrough passo-a-passo em{' '}
            <code className="font-mono text-[10.5px] text-ink-500">docs/SMTP_SETUP.md</code>.
          </p>
        </div>
      </aside>
    </form>
  )
}
