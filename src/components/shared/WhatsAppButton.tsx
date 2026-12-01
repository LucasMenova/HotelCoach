'use client'

/**
 * WhatsAppButton + modal de vidro (Mobius Hotel · Liquid Glass).
 *
 * Botão pílula que abre um modal pra editar a mensagem antes de mandar
 * pra wa.me. Scrim petróleo + painel glass-strong, entrada com Framer
 * Motion (sem transform residual — transitionEnd).
 *
 * Uso:
 *   <WhatsAppButton
 *     phone={guest.phone}
 *     guestFirstName={guest.fullName.split(' ')[0]}
 *     defaultMessage="Olá Renata, ..."
 *   />
 */
import { useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { MessageCircle, X, Send } from 'lucide-react'
import { whatsappUrl } from '@/lib/whatsapp'
import { useFx } from '@/components/fx/FxProvider'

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
  const { mode } = useFx()
  const reduced = useReducedMotion()
  const animated = mode !== 'lite' && !reduced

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
            ? `inline-flex items-center justify-center w-7 h-7 rounded-full bg-sage-50 text-sage-700 border border-sage-200 hover:border-sage-300 active:scale-[0.94] transition duration-mh-fast ease-mh ${className ?? ''}`
            : `inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-sage-50 text-sage-700 border border-sage-200 hover:border-sage-300 active:scale-[0.96] transition duration-mh-fast ease-mh ${className ?? ''}`
        }
      >
        <MessageCircle size={variant === 'icon' ? 13 : 11} strokeWidth={1.5} />
        {variant === 'pill' && (label ?? 'WhatsApp')}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            key="wa-modal"
            className="fixed inset-0 z-[60] flex items-end md:items-center justify-center bg-ink-900/55"
            onClick={() => setOpen(false)}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: animated ? 0.22 : 0.12 }}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="wa-modal-title"
              className="glass-strong liquid-edge w-full md:max-w-md rounded-t-[28px] md:rounded-[28px] p-6"
              onClick={(e) => e.stopPropagation()}
              initial={animated ? { opacity: 0, y: 28, scale: 0.97 } : { opacity: 0 }}
              animate={
                animated
                  ? { opacity: 1, y: 0, scale: 1, transitionEnd: { transform: 'none' } }
                  : { opacity: 1 }
              }
              exit={animated ? { opacity: 0, y: 16, scale: 0.98 } : { opacity: 0 }}
              transition={animated ? { type: 'spring', stiffness: 380, damping: 32 } : { duration: 0.12 }}
            >
              <div className="flex items-center justify-between mb-5">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-sage-50 border border-sage-200 flex items-center justify-center">
                    <MessageCircle size={17} strokeWidth={1.5} className="text-sage-600" />
                  </div>
                  <div>
                    <p className="kicker">WhatsApp</p>
                    <h2 id="wa-modal-title" className="font-display text-[20px] text-ink-700 leading-tight tracking-[-0.015em]">
                      Conversar com {guestFirstName}
                    </h2>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full text-ink-400 hover:text-ink-700 hover:bg-[var(--glass-tint)] transition duration-mh-fast ease-mh active:scale-[0.94]"
                  aria-label="Fechar"
                >
                  <X size={18} strokeWidth={1.5} />
                </button>
              </div>

              <div>
                <label htmlFor="wa-modal-msg" className="cc-label">
                  Mensagem
                </label>
                <textarea
                  id="wa-modal-msg"
                  value={msg}
                  onChange={(e) => setMsg(e.target.value)}
                  rows={5}
                  autoFocus
                  className="input resize-none"
                  placeholder="Escreva sua mensagem…"
                />
                <p className="mono-label mt-2">
                  WhatsApp Web ou app · enviado pelo seu número
                </p>
              </div>

              <div className="flex gap-2 mt-6">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="cc-btn-secondary flex-1"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleSend}
                  disabled={!msg.trim()}
                  className="cc-btn-primary flex-1"
                >
                  <Send size={13} strokeWidth={1.5} />
                  Abrir WhatsApp
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}
