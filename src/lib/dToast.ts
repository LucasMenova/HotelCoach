/**
 * DOMUS — dToast
 *
 * Wrapper de react-hot-toast que aplica a voz e o visual DOMUS (§7.2).
 *
 * Estrutura canônica (§7.2 do brand book):
 *
 *   ┌──────────────────────────────────────┐
 *   │ (seal) [KICKER]                      │
 *   │       Corpo em Fraunces, 17px.       │
 *   └──────────────────────────────────────┘
 *
 * Três entradas:
 *
 *   dToast.notice({ kicker: 'Suíte Marina', body: 'Pronta. 3 min abaixo.' })
 *   dToast.success('Reserva criada')        // string curta (fallback)
 *   dToast.error('Não foi possível salvar') // idem
 *
 * Uso de emergência: ainda aceita `import toast from 'react-hot-toast'`
 * direto. Os call-sites antigos não quebram; só não ganham a voz DOMUS.
 *
 * Regra da poda (§1.5): se a string tiver > 8 palavras, pode corta.
 */

import toast, { Toast } from 'react-hot-toast'
import { createElement } from 'react'

type NoticePayload = {
  /** Kicker curto (uppercase, tracking wide) — ex: "Suíte Marina" */
  kicker?: string
  /** Corpo editorial — ex: "Pronta. 3 minutos abaixo do padrão." */
  body: string
  /** Duração em ms. Default 5000 (§6: toast in 280ms, auto-dismiss 5s) */
  duration?: number
}

/** Estrutura visual do notice — selo + kicker + corpo editorial */
function NoticeBody({ kicker, body }: { kicker?: string; body: string }) {
  return createElement(
    'div',
    { style: { display: 'flex', gap: 14, alignItems: 'flex-start' } },
    // Selo "D" — pequeno
    createElement(
      'span',
      {
        style: {
          width: 28,
          height: 28,
          borderRadius: '50%',
          background: '#1F5C5E',
          color: '#F7F2E8',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontFamily: 'Fraunces, ui-serif, Georgia, serif',
          fontWeight: 500,
          fontSize: 18,
          letterSpacing: '-0.025em',
          fontVariationSettings: '"opsz" 144',
          flexShrink: 0,
          lineHeight: 1,
        },
      },
      'D',
    ),
    createElement(
      'div',
      { style: { minWidth: 0 } },
      kicker
        ? createElement(
            'div',
            {
              style: {
                fontFamily: 'IBM Plex Mono, JetBrains Mono, ui-monospace, monospace',
                fontSize: 10,
                color: '#B7D0CB',
                letterSpacing: '0.08em',
                textTransform: 'uppercase',
                marginBottom: 2,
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
            color: '#F7F2E8',
          },
        },
        body,
      ),
    ),
  )
}

export const dToast = {
  /** Notice canônico DOMUS — selo + kicker + corpo editorial */
  notice({ kicker, body, duration = 5000 }: NoticePayload) {
    return toast.custom(
      (t: Toast) =>
        createElement(
          'div',
          {
            style: {
              background: '#0E2A33',
              color: '#F7F2E8',
              padding: '14px 18px',
              borderRadius: 10,
              boxShadow: '0 4px 20px rgba(14, 42, 51,0.12)',
              opacity: t.visible ? 1 : 0,
              transform: t.visible ? 'translateY(0)' : 'translateY(-6px)',
              transition: `opacity 280ms cubic-bezier(.2,.7,.2,1), transform 280ms cubic-bezier(.2,.7,.2,1)`,
              maxWidth: 420,
            },
          },
          createElement(NoticeBody, { kicker, body }),
        ),
      { duration },
    )
  },

  /** Success curto — usa react-hot-toast default com styling DOMUS (layout.tsx) */
  success(msg: string, duration = 4000) {
    return toast.success(msg, { duration })
  },

  /** Error curto — sem "Oops!", sem rosto triste. §8.3 */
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
