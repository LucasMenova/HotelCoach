/**
 * Mobius Hotel — dToast
 *
 * Wrapper de react-hot-toast com a voz e o visual Mobius Hotel: vidro
 * petróleo (o mesmo do <Toaster> em layout.tsx), texto marfim, selo com o
 * monograma Möbius.
 *
 *   ┌────────────────────────────────────────┐
 *   │ (M)  KICKER EM MONO                     │
 *   │      Corpo em Fraunces, 17px.           │
 *   └────────────────────────────────────────┘
 *
 * Entradas:
 *
 *   dToast.notice({ kicker: 'Suíte Marina', body: 'Pronta. 3 min abaixo.' })
 *   dToast.success('Reserva criada')        // string curta
 *   dToast.error('Não foi possível salvar') // idem
 *
 * `import toast from 'react-hot-toast'` direto continua válido: o <Toaster>
 * já aplica o vidro petróleo. Só não ganha selo + kicker.
 *
 * Voz: calma, precisa, sem "!" e sem emoji. Mais de 8 palavras? Corte.
 */

import toast, { Toast } from 'react-hot-toast'
import { createElement } from 'react'
import { MobiusMark } from '@/components/brand/MobiusMark'

type NoticePayload = {
  /** Kicker curto (mono, caixa alta) — ex: "Suíte Marina" */
  kicker?: string
  /** Corpo editorial — ex: "Pronta. 3 minutos abaixo do padrão." */
  body: string
  /** Duração em ms. Default 5000 */
  duration?: number
}

const EASE = 'cubic-bezier(.2,.8,.2,1)'
const SPRING = 'cubic-bezier(.34,1.56,.64,1)'

/** Modo leve (sem blur): o vidro fica quase opaco pra manter a leitura. */
function isLite(): boolean {
  if (typeof document === 'undefined') return false
  return document.documentElement.dataset.fx === 'lite'
}

/** Selo + kicker + corpo editorial */
function NoticeBody({ kicker, body }: { kicker?: string; body: string }) {
  return createElement(
    'div',
    { style: { display: 'flex', gap: 14, alignItems: 'flex-start' } },
    // Selo — monograma Möbius em marfim sobre soot
    createElement(
      'span',
      {
        'aria-hidden': true,
        style: {
          width: 32,
          height: 32,
          borderRadius: '50%',
          background: 'rgba(22, 55, 65, 0.9)',
          boxShadow: 'inset 0 0 0 1px rgba(237, 228, 211, 0.16), inset 0 1px 0 rgba(237, 228, 211, 0.12)',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        },
      },
      createElement(MobiusMark, { size: 20, color: '#EDE4D3', title: '' }),
    ),
    createElement(
      'div',
      { style: { minWidth: 0, paddingTop: 1 } },
      kicker
        ? createElement(
            'div',
            {
              style: {
                fontFamily: '"JetBrains Mono", "IBM Plex Mono", ui-monospace, monospace',
                fontSize: 10.5,
                fontWeight: 500,
                color: '#86AFA8',
                letterSpacing: '0.16em',
                textTransform: 'uppercase',
                marginBottom: 3,
              },
            },
            kicker,
          )
        : null,
      createElement(
        'div',
        {
          style: {
            fontFamily: 'Fraunces, ui-serif, Georgia, serif',
            fontSize: 17,
            fontWeight: 400,
            letterSpacing: '-0.01em',
            lineHeight: 1.25,
            color: '#F4EEE3',
          },
        },
        body,
      ),
    ),
  )
}

export const dToast = {
  /** Notice canônico — selo Möbius + kicker + corpo editorial */
  notice({ kicker, body, duration = 5000 }: NoticePayload) {
    const lite = isLite()
    return toast.custom(
      (t: Toast) =>
        createElement(
          'div',
          {
            role: 'status',
            'aria-live': 'polite',
            style: {
              background: lite ? 'rgba(14, 42, 51, 0.97)' : 'rgba(14, 42, 51, 0.82)',
              color: '#F4EEE3',
              padding: '14px 18px',
              borderRadius: 18,
              border: '1px solid rgba(237, 228, 211, 0.14)',
              boxShadow: 'inset 0 1px 0 rgba(237, 228, 211, 0.12), 0 18px 40px -16px rgba(4, 18, 22, 0.6)',
              backdropFilter: lite ? 'none' : 'blur(18px) saturate(160%)',
              WebkitBackdropFilter: lite ? 'none' : 'blur(18px) saturate(160%)',
              opacity: t.visible ? 1 : 0,
              transform: t.visible ? 'translateY(0) scale(1)' : 'translateY(-8px) scale(0.98)',
              transition: `opacity 280ms ${EASE}, transform 280ms ${t.visible ? SPRING : EASE}`,
              maxWidth: 420,
            },
          },
          createElement(NoticeBody, { kicker, body }),
        ),
      { duration },
    )
  },

  /** Success curto — usa o <Toaster> (vidro petróleo, ícone verdigris) */
  success(msg: string, duration = 4000) {
    return toast.success(msg, { duration })
  },

  /** Error curto — sem "Oops", sem rosto triste */
  error(msg: string, duration = 5000) {
    return toast.error(msg, { duration })
  },

  /** Dismiss por id ou todos */
  dismiss(id?: string) {
    return toast.dismiss(id)
  },

  /** Promise — loading → success/error automático */
  promise: toast.promise,
}

export default dToast
