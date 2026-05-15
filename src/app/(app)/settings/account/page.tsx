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
import { useRouter } from 'next/navigation'
import { Download, Trash2, Shield, Cookie } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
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
      a.download = `domus-meus-dados-${new Date().toISOString().slice(0, 10)}.json`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 200)
      toast.success(tt('account.exportOk', 'Download iniciado.'))
    } catch (e) {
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
    } catch (e) {
      toast.error(tt('account.deleteFail', 'Falha ao excluir.'))
      setDeleting(false)
    }
  }

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('account.title', 'Conta & dados')} />
      <div className="mx-auto max-w-2xl px-6 md:px-10 py-8 md:py-10 space-y-8 animate-fade-in">
        <header>
          <p className="text-[11px] uppercase tracking-[0.14em] text-ink-400 font-mono mb-2">
            {tt('account.kicker', 'Direitos do titular · LGPD Art. 18')}
          </p>
          <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[28px] md:text-[36px]">
            {tt('account.title', 'Conta & dados')}
          </h1>
          <p className="text-sm text-ink-500 mt-2">
            {tt(
              'account.intro',
              'Aqui você exporta seus dados, ajusta consentimentos e, se quiser, exclui sua conta. Essas ações são suas — ninguém precisa autorizar.',
            )}
          </p>
        </header>

        {/* ───── 1. Export ───── */}
        <section className="card-luxury p-6 space-y-3">
          <div className="flex items-start gap-3">
            <Download size={18} strokeWidth={1.5} className="text-ink-500 mt-0.5 flex-shrink-0" />
            <div className="flex-1 min-w-0">
              <h2 className="font-display text-ink-700 text-[18px]">
                {tt('account.exportTitle', 'Baixar meus dados')}
              </h2>
              <p className="text-sm text-ink-500 mt-1">
                {tt(
                  'account.exportDesc',
                  'JSON estruturado com seu perfil, vínculos com hotéis, mensagens e notificações. Equivalente ao direito de portabilidade (Art. 18 II).',
                )}
              </p>
            </div>
          </div>
          <button
            onClick={handleExport}
            disabled={exporting}
            className="cc-btn-primary !text-sm inline-flex items-center gap-2 justify-center disabled:opacity-50"
          >
            <Download size={14} strokeWidth={1.5} />
            {exporting
              ? tt('account.exporting', 'Preparando…')
              : tt('account.exportBtn', 'Baixar JSON')}
          </button>
        </section>

        {/* ───── 2. Cookies ───── */}
        <section className="card-luxury p-6 space-y-4">
          <div className="flex items-start gap-3">
            <Cookie size={18} strokeWidth={1.5} className="text-ink-500 mt-0.5 flex-shrink-0" />
            <div className="flex-1 min-w-0">
              <h2 className="font-display text-ink-700 text-[18px]">
                {tt('account.cookiesTitle', 'Cookies & consentimentos')}
              </h2>
              <p className="text-sm text-ink-500 mt-1">
                {tt(
                  'account.cookiesDesc',
                  'Cookies essenciais sempre ativos (login, idioma). Os demais você controla aqui.',
                )}
              </p>
            </div>
          </div>
          <div className="space-y-2 pt-2 border-t border-bone-100">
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
        <section className="card-luxury p-6 space-y-4 border border-clay-200 bg-clay-50/30">
          <div className="flex items-start gap-3">
            <Trash2 size={18} strokeWidth={1.5} className="text-clay-700 mt-0.5 flex-shrink-0" />
            <div className="flex-1 min-w-0">
              <h2 className="font-display text-ink-700 text-[18px]">
                {tt('account.deleteTitle', 'Excluir minha conta')}
              </h2>
              <p className="text-sm text-ink-500 mt-1">
                {tt(
                  'account.deleteDesc',
                  'Anonimiza seu perfil, mensagens e notificações. Dados de wellness/saúde são eliminados imediatamente (Art. 11 LGPD). A operação não pode ser desfeita.',
                )}
              </p>
            </div>
          </div>

          <div className="space-y-3 pt-2 border-t border-clay-200">
            <Field label={tt('account.deleteEmailLabel', 'Confirme seu email')}>
              <input
                type="email"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder={currentUser?.email || 'seu@email.com'}
                className="w-full px-3 py-2 text-sm rounded-lg bg-white border border-bone-200 outline-none focus:border-clay-300"
              />
            </Field>
            <Field
              label={tt('account.deletePhraseLabel', `Digite "${CONFIRMATION_PHRASE}" pra confirmar`)}
            >
              <input
                type="text"
                value={phraseInput}
                onChange={(e) => setPhraseInput(e.target.value)}
                placeholder={CONFIRMATION_PHRASE}
                className="w-full px-3 py-2 text-sm rounded-lg bg-white border border-bone-200 outline-none focus:border-clay-300 font-mono"
              />
            </Field>
            <button
              onClick={handleDelete}
              disabled={!emailValid || !phraseValid || deleting}
              className="w-full px-4 py-2.5 text-sm bg-clay-500 hover:bg-clay-600 text-white rounded-full disabled:opacity-40 disabled:cursor-not-allowed transition-colors inline-flex items-center gap-2 justify-center"
            >
              <Trash2 size={14} strokeWidth={1.5} />
              {deleting
                ? tt('account.deleting', 'Anonimizando…')
                : tt('account.deleteBtn', 'Excluir conta permanentemente')}
            </button>
            <div className="flex items-start gap-2 pt-1 text-[11px] text-ink-400 italic">
              <Shield size={12} strokeWidth={1.5} className="flex-shrink-0 mt-0.5" />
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

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium mb-1.5 block">
        {label}
      </span>
      {children}
    </label>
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
    <label className="flex items-center justify-between gap-3 py-2 cursor-pointer">
      <span className="text-sm text-ink-600">{label}</span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => {
          setChecked(e.target.checked)
          onChange(e.target.checked)
        }}
        className="rounded h-4 w-4 accent-sage-500"
      />
    </label>
  )
}
