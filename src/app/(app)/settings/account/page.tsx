'use client'

/**
 * /settings/account — UI de exercício de direitos do titular (Art. 18 LGPD).
 *
 * Três seções:
 *   1. Exportar meus dados (Art. 18 II — portabilidade)
 *      Botão "Baixar JSON" → POST /api/account/export → download
 *   2. Cookies & consentimentos
 *      Toggles pra revogar functional/analytics
 *   3. Excluir minha conta (Art. 18 IV — eliminação)
 *      Confirma email + frase "EXCLUIR MINHA CONTA" → POST /api/account/delete
 *      Anonimiza profile + hard-deleta wellness + signOut + redirect
 *
 * Tom: editorial UHNW. Sem alarmismo, sem ícones de "perigo!". A
 * exclusão é apresentada como um direito legítimo do titular, com
 * salvaguardas técnicas (frase exata) pra prevenir erro acidental.
 */
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowLeft, Download, Trash2, ShieldCheck, Cookie, Loader2 } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { Reveal } from '@/components/fx/Motion'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { useConfirm } from '@/components/shared/ConfirmDialog'

const CONFIRMATION_PHRASE = 'EXCLUIR MINHA CONTA'

export default function AccountPage() {
  const router = useRouter()
  const { currentUser } = useAuth()
  const { tt } = useTheme()
  const { confirm, ConfirmHost } = useConfirm()

  const [exporting, setExporting] = useState(false)
  const [emailInput, setEmailInput] = useState('')
  const [phraseInput, setPhraseInput] = useState('')
  const [deleting, setDeleting] = useState(false)

  // ───────── Export ─────────
  async function handleExport() {
    setExporting(true)
    try {
      const res = await fetch('/api/account/export', { method: 'POST' })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        toast.error(err.detail || tt('account.exportFail', 'Falha ao exportar.'))
        return
      }
      // Faz download via blob (browser respeita Content-Disposition do header)
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `mobius-hotel-meus-dados-${new Date().toISOString().slice(0, 10)}.json`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 200)
      toast.success(tt('account.exportOk', 'Download iniciado.'))
    } catch {
      toast.error(tt('account.exportFail', 'Falha ao exportar.'))
    } finally {
      setExporting(false)
    }
  }

  // ───────── Cookies ─────────
  async function setCookieConsent(field: 'functional' | 'analytics', value: boolean) {
    if (!currentUser?.id) return
    const dbCol = field === 'functional'
      ? 'cookies_consent_functional'
      : 'cookies_consent_analytics'
    const { error } = await supabase
      .from('profiles')
      .update({
        [dbCol]: value,
        cookies_consent_at: new Date().toISOString(),
      })
      .eq('id', currentUser.id)
    if (error) {
      toast.error(error.message)
      return
    }
    toast.success(tt('account.cookieSaved', 'Preferência salva.'))
  }

  // ───────── Delete ─────────
  const phraseValid = phraseInput === CONFIRMATION_PHRASE
  const emailValid = emailInput.trim().toLowerCase() === (currentUser?.email || '').toLowerCase()

  async function handleDelete() {
    if (!emailValid || !phraseValid) return
    const ok = await confirm({
      title: tt('account.deleteFinalTitle', 'Confirmar exclusão da conta?'),
      description: tt(
        'account.deleteFinalDesc',
        'Esta ação anonimiza permanentemente seu perfil. Dados de wellness/saúde serão eliminados imediatamente. A operação não pode ser desfeita.',
      ),
      confirmLabel: tt('account.deleteFinalConfirm', 'Excluir definitivamente'),
      variant: 'danger',
    })
    if (!ok) return

    setDeleting(true)
    try {
      const res = await fetch('/api/account/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: emailInput, confirmation: phraseInput }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        toast.error(err.detail || tt('account.deleteFail', 'Falha ao excluir.'))
        setDeleting(false)
        return
      }
      const data = await res.json()
      toast.success(tt('account.deleteOk', 'Conta anonimizada.'))
      router.push(data.redirect || '/login?goodbye=1')
    } catch {
      toast.error(tt('account.deleteFail', 'Falha ao excluir.'))
      setDeleting(false)
    }
  }

  return (
    <div>
      <Header title={tt('account.title', 'Conta & dados')} />
      <div className="mx-auto max-w-2xl px-4 sm:px-6 md:px-10 py-8 md:py-10 space-y-6">
        <Link
          href="/settings"
          className="group inline-flex items-center gap-2 text-sm text-ink-400 hover:text-ink-700 transition-colors duration-mh-fast"
        >
          <ArrowLeft size={14} strokeWidth={1.5} className="transition-transform duration-mh-fast ease-mh group-hover:-translate-x-0.5" />
          {tt('settings.title', 'Configurações')}
        </Link>

        <Reveal>
          <p className="kicker">{tt('account.kicker', 'Direitos do titular · LGPD Art. 18')}</p>
          <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.02em] text-[30px] md:text-[40px] mt-2">
            {tt('account.title', 'Conta & dados')}
          </h1>
          <p className="text-sm text-ink-400 mt-2 leading-relaxed">
            {tt(
              'account.intro',
              'Aqui você exporta seus dados, ajusta consentimentos e, se quiser, exclui sua conta. Essas ações são suas — ninguém precisa autorizar.',
            )}
          </p>
        </Reveal>

        {/* ───── 1. Export ───── */}
        <section className="card-luxury p-5 md:p-6 space-y-5">
          <SectionHead
            icon={<Download size={18} strokeWidth={1.5} />}
            kicker="Art. 18 II"
            title={tt('account.exportTitle', 'Baixar meus dados')}
            desc={tt(
              'account.exportDesc',
              'JSON estruturado com seu perfil, vínculos com hotéis, mensagens e notificações. Equivalente ao direito de portabilidade (Art. 18 II).',
            )}
          />
          <button
            type="button"
            onClick={handleExport}
            disabled={exporting}
            className="cc-btn-primary w-full sm:w-auto"
          >
            {exporting
              ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
              : <Download size={14} strokeWidth={1.5} />}
            {exporting
              ? tt('account.exporting', 'Preparando…')
              : tt('account.exportBtn', 'Baixar JSON')}
          </button>
        </section>

        {/* ───── 2. Cookies ───── */}
        <section className="card-luxury p-5 md:p-6 space-y-4">
          <SectionHead
            icon={<Cookie size={18} strokeWidth={1.5} />}
            kicker={tt('account.cookiesKicker', 'Consentimento')}
            title={tt('account.cookiesTitle', 'Cookies & consentimentos')}
            desc={tt(
              'account.cookiesDesc',
              'Cookies essenciais sempre ativos (login, idioma). Os demais você controla aqui.',
            )}
          />
          <div className="divide-y divide-bone-100 border-t border-bone-100">
            <CookieToggle
              label={tt('account.cookieFunctional', 'Funcionais (tema, layout)')}
              field="functional"
              onChange={(v) => setCookieConsent('functional', v)}
            />
            <CookieToggle
              label={tt('account.cookieAnalytics', 'Analytics (estatísticas anônimas de uso)')}
              field="analytics"
              onChange={(v) => setCookieConsent('analytics', v)}
            />
          </div>
        </section>

        {/* ───── 3. Delete ───── */}
        <section className="card-luxury p-5 md:p-6 space-y-5 !border-alert-soft/30 bg-gradient-to-br from-alert-soft/[0.08] via-transparent to-transparent">
          <SectionHead
            tone="alert"
            icon={<Trash2 size={18} strokeWidth={1.5} />}
            kicker="Art. 18 IV"
            title={tt('account.deleteTitle', 'Excluir minha conta')}
            desc={tt(
              'account.deleteDesc',
              'Anonimiza seu perfil, mensagens e notificações. Dados de wellness/saúde são eliminados imediatamente (Art. 11 LGPD). A operação não pode ser desfeita.',
            )}
          />

          <div className="space-y-4 pt-4 border-t border-alert-soft/20">
            <Field label={tt('account.deleteEmailLabel', 'Confirme seu email')} htmlFor="del-email" valid={emailValid}>
              <input
                id="del-email"
                type="email"
                autoComplete="off"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder={currentUser?.email || 'seu@email.com'}
                className="input"
              />
            </Field>
            <Field
              label={tt('account.deletePhraseLabel', `Digite "${CONFIRMATION_PHRASE}" pra confirmar`)}
              htmlFor="del-phrase"
              valid={phraseValid}
            >
              <input
                id="del-phrase"
                type="text"
                autoComplete="off"
                value={phraseInput}
                onChange={(e) => setPhraseInput(e.target.value)}
                placeholder={CONFIRMATION_PHRASE}
                className="input font-mono tracking-[0.04em]"
              />
            </Field>
            <button
              type="button"
              onClick={handleDelete}
              disabled={!emailValid || !phraseValid || deleting}
              className="cc-btn-attention w-full !py-3"
            >
              {deleting
                ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
                : <Trash2 size={14} strokeWidth={1.5} />}
              {deleting
                ? tt('account.deleting', 'Anonimizando…')
                : tt('account.deleteBtn', 'Excluir conta permanentemente')}
            </button>
            <div className="flex items-start gap-2 pt-1 text-xs text-ink-400 leading-relaxed">
              <ShieldCheck size={14} strokeWidth={1.5} className="flex-shrink-0 mt-0.5 text-sage-500" />
              <span>
                {tt(
                  'account.deleteSoleOwnerWarning',
                  'Se você é o único owner de algum hotel, transfira a propriedade primeiro. O sistema bloqueará a operação automaticamente.',
                )}
              </span>
            </div>
          </div>
        </section>

        <ConfirmHost />
      </div>
    </div>
  )
}

function SectionHead({
  icon, kicker, title, desc, tone = 'default',
}: { icon: React.ReactNode; kicker: string; title: string; desc: string; tone?: 'default' | 'alert' }) {
  return (
    <div className="flex items-start gap-3">
      <span
        className={
          tone === 'alert'
            ? 'w-10 h-10 rounded-full flex items-center justify-center shrink-0 text-status-alert bg-alert-soft/10 border border-alert-soft/25'
            : 'w-10 h-10 rounded-full flex items-center justify-center shrink-0 text-sage-600 bg-sage-500/10 border border-sage-500/20'
        }
      >
        {icon}
      </span>
      <div className="flex-1 min-w-0">
        <p className="mono-label">{kicker}</p>
        <h2 className="font-display text-ink-700 text-[20px] leading-tight mt-1">{title}</h2>
        <p className="text-sm text-ink-400 mt-1.5 leading-relaxed">{desc}</p>
      </div>
    </div>
  )
}

function Field({
  label, htmlFor, valid, children,
}: { label: string; htmlFor: string; valid?: boolean; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="cc-label flex items-center justify-between gap-2">
        <span>{label}</span>
        {valid && <span className="w-1.5 h-1.5 rounded-full bg-sage-500 animate-scale-in" aria-hidden />}
      </label>
      {children}
    </div>
  )
}

function CookieToggle({
  label,
  field,
  onChange,
}: {
  label: string
  field: 'functional' | 'analytics'
  onChange: (value: boolean) => void
}) {
  const [checked, setChecked] = useState(false)
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      data-field={field}
      onClick={() => {
        const next = !checked
        setChecked(next)
        onChange(next)
      }}
      className="w-full flex items-center justify-between gap-3 py-3.5 min-h-[52px] text-left"
    >
      <span className="text-sm text-ink-700">{label}</span>
      <span
        aria-hidden
        className={
          'relative inline-flex items-center w-11 h-6 rounded-full flex-shrink-0 border transition-colors duration-mh-base ease-mh shadow-[inset_0_1px_2px_rgba(14,42,51,0.18)] ' +
          (checked ? 'bg-sage-500 border-sage-600/40' : 'bg-ink-700/15 dark:bg-white/15 border-transparent')
        }
      >
        <span
          className={
            'absolute top-[3px] left-[3px] w-[18px] h-[18px] rounded-full bg-marfim-50 shadow-[0_1px_3px_rgba(4,18,22,0.3),inset_0_1px_0_rgba(255,255,255,0.9)] transition-transform duration-mh-base ease-mh-spring ' +
            (checked ? 'translate-x-5' : 'translate-x-0')
          }
        />
      </span>
    </button>
  )
}
