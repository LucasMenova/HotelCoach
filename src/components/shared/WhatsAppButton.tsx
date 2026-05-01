'use client'

/**
 * WhatsAppButton + modal liquid glass.
 *
 * Botão pill que abre um modal pra editar a mensagem antes de mandar
 * pra wa.me. Modal usa backdrop-blur-2xl + bg semi-transparente
 * pra dar o efeito glass (DOMUS Brand · §6 motion + §3 surfaces).
 *
 * Uso:
 *   <WhatsAppButton
 *     phone={guest.phone}
 *     guestFirstName={guest.fullName.split(' ')[0]}
 *     defaultMessage="Olá Renata, ..."
 *   />
 */
import { useState } from 'react'
import { MessageCircle, X, Send } from 'lucide-react'
import { whatsappUrl } from '@/lib/whatsapp'

type Variant = 'pill' | 'icon'

export function WhatsAppButton({
  phone,
  guestFirstName,
  defaultMessage,
  variant = 'pill',
  label,
  className,
}: {
  phone: string
  guestFirstName: string
  defaultMessage: string
  variant?: Variant
  label?: string
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [msg, setMsg] = useState(defaultMessage)

  const handleOpen = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setMsg(defaultMessage)
    setOpen(true)
  }

  const handleSend = () => {
    const url = whatsappUrl(phone, msg)
    window.open(url, '_blank', 'noopener,noreferrer')
    setOpen(false)
  }

  return (
    <>
      <button
        type="button"
        onClick={handleOpen}
        title={`Conversar com ${guestFirstName} no WhatsApp`}
        className={
          variant === 'icon'
            ? `inline-flex items-center justify-center w-7 h-7 rounded-full bg-sage-50 text-sage-800 border border-sage-200 hover:bg-sage-100 transition ${className ?? ''}`
            : `inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-sage-50 text-sage-800 border border-sage-200 hover:bg-sage-100 transition ${className ?? ''}`
        }
      >
        <MessageCircle size={variant === 'icon' ? 13 : 11} strokeWidth={1.5} />
        {variant === 'pill' && (label ?? 'WhatsApp')}
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[60] flex items-end md:items-center justify-center bg-ink-900/30 backdrop-blur-md"
          onClick={() => setOpen(false)}
        >
          {/* Liquid glass panel — bg quase translúcido + blur forte +
              border bone com transparência. Mantém legibilidade do
              conteúdo (ink-700 sobre bone-50/85). */}
          <div
            className="w-full md:max-w-md md:rounded-[14px] rounded-t-2xl p-6 shadow-xl
                       bg-bone-50/85 backdrop-blur-2xl border border-bone-300/60"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-full bg-gradient-to-br from-sage-200 to-sage-400 flex items-center justify-center">
                  <MessageCircle size={16} strokeWidth={1.5} className="text-sage-900" />
                </div>
                <div>
                  <h2 className="font-display text-lg text-ink-700 leading-tight">WhatsApp</h2>
                  <p className="text-[11px] text-ink-500">conversar com {guestFirstName}</p>
                </div>
              </div>
              <button
                onClick={() => setOpen(false)}
                className="text-ink-400 hover:text-ink-700"
                title="Fechar"
              >
                <X size={20} strokeWidth={1.5} />
              </button>
            </div>

            <div>
              <label className="text-xs text-ink-600 mb-1 block">
                Mensagem
              </label>
              <textarea
                value={msg}
                onChange={(e) => setMsg(e.target.value)}
                rows={5}
                autoFocus
                className="w-full px-3 py-2.5 text-sm rounded-[10px] resize-none
                           bg-bone-50/70 border border-bone-300/60 backdrop-blur-sm
                           text-ink-700 placeholder:text-ink-400
                           focus:outline-none focus:border-sage-400 focus:bg-bone-50"
                placeholder="Escreva sua mensagem…"
              />
              <p className="text-[10px] text-ink-500 mt-1">
                Abre WhatsApp Web ou app · enviado pelo seu número
              </p>
            </div>

            <div className="flex gap-2 mt-5">
              <button
                onClick={() => setOpen(false)}
                className="flex-1 px-4 py-2 rounded-full text-sm text-ink-700
                           bg-bone-100/60 border border-bone-300/60 hover:bg-bone-100
                           transition"
              >
                Cancelar
              </button>
              <button
                onClick={handleSend}
                disabled={!msg.trim()}
                className="flex-1 px-4 py-2 rounded-full text-sm font-medium text-bone-50
                           bg-sage-700 hover:bg-sage-800 disabled:opacity-50
                           inline-flex items-center justify-center gap-1.5
                           transition shadow-sm"
              >
                <Send size={13} strokeWidth={1.5} />
                Abrir WhatsApp
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
