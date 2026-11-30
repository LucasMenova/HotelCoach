'use client'

/**
 * BellhopDash — substitui o spinner genérico de loading.
 *
 * Mensageiro de hotel (silhueta sage) corre num saguão e pula malas
 * + carrinhos pra evitar tropeços. Inspirado no T-Rex offline do Chrome,
 * mas com tema Mobius Hotel.
 *
 * Controles:
 *   - Espaço, ↑, clique ou tap → pular
 *   - Auto-restart 1.2s após game-over
 *
 * Quando o componente é usado como fallback de Suspense, ele entretém
 * o usuário em loadings que deveriam ser instantâneos mas não foram.
 *
 * Também aceita prop `caption` pra mensagem editorial DOMUS calma
 * abaixo do canvas ("Carregando · 12s").
 */

import { useCallback, useEffect, useRef, useState } from 'react'

const W = 600
const H = 180
const GROUND_Y = 144
const GRAVITY = 0.6
const JUMP = -11
const BASE_SPEED = 4.2

type Obstacle = {
  type: 'suitcase' | 'cart'
  x: number
  width: number
  height: number
  y: number
}

const OBSTACLE_DEFS = {
  suitcase: { width: 18, height: 22 },
  cart:     { width: 28, height: 30 },
}

function drawHotelSilhouette(ctx: CanvasRenderingContext2D) {
  // Skyline editorial — 3 prédios em sage-200 muito suaves no fundo
  ctx.fillStyle = '#DDEAE7'
  // prédio 1
  ctx.fillRect(40, 60, 50, 80)
  // janelinhas
  ctx.fillStyle = '#F7F2E8'
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 3; col++) {
      ctx.fillRect(50 + col * 14, 70 + row * 16, 8, 8)
    }
  }
  // prédio 2 mais alto
  ctx.fillStyle = '#B7D0CB'
  ctx.fillRect(120, 30, 60, 110)
  ctx.fillStyle = '#F7F2E8'
  for (let row = 0; row < 6; row++) {
    for (let col = 0; col < 4; col++) {
      ctx.fillRect(132 + col * 12, 42 + row * 14, 6, 8)
    }
  }
  // prédio 3
  ctx.fillStyle = '#DDEAE7'
  ctx.fillRect(210, 80, 45, 60)
  ctx.fillStyle = '#F7F2E8'
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      ctx.fillRect(220 + col * 12, 90 + row * 14, 6, 8)
    }
  }
  // Última à direita
  ctx.fillStyle = '#B7D0CB'
  ctx.fillRect(440, 50, 70, 90)
  ctx.fillStyle = '#F7F2E8'
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 4; col++) {
      ctx.fillRect(454 + col * 14, 62 + row * 14, 7, 8)
    }
  }
}

function drawBellhop(ctx: CanvasRenderingContext2D, x: number, y: number, runFrame: number) {
  const sage = '#1F5C5E'
  const clay = '#D9621C'
  const bone = '#F7F2E8'

  // Corpo principal (uniforme)
  ctx.fillStyle = sage
  ctx.fillRect(x, y - 26, 14, 26) // torso + cabeça
  // Cabeça (acima)
  ctx.fillStyle = '#E5C1A0'
  ctx.fillRect(x + 2, y - 36, 10, 10)
  // Chapéu de mensageiro (clay)
  ctx.fillStyle = clay
  ctx.fillRect(x + 1, y - 40, 12, 4)
  ctx.fillRect(x - 1, y - 38, 16, 2) // aba

  // Detalhe do uniforme — botões bone
  ctx.fillStyle = bone
  ctx.fillRect(x + 6, y - 22, 2, 2)
  ctx.fillRect(x + 6, y - 17, 2, 2)
  ctx.fillRect(x + 6, y - 12, 2, 2)

  // Pernas — alternam pra simular corrida
  ctx.fillStyle = sage
  if (runFrame % 2 === 0) {
    ctx.fillRect(x, y, 5, 8)
    ctx.fillRect(x + 9, y - 2, 5, 10)
  } else {
    ctx.fillRect(x, y - 2, 5, 10)
    ctx.fillRect(x + 9, y, 5, 8)
  }

  // Maleta na mão direita (clay)
  ctx.fillStyle = clay
  ctx.fillRect(x + 15, y - 14, 8, 6)
  // alça
  ctx.fillStyle = sage
  ctx.fillRect(x + 17, y - 16, 4, 2)
}

function drawSuitcase(ctx: CanvasRenderingContext2D, x: number, y: number) {
  // Mala marrom-clay no chão
  ctx.fillStyle = '#BF5216'
  ctx.fillRect(x, y - 22, 18, 22)
  // alça
  ctx.fillStyle = '#0E2A33'
  ctx.fillRect(x + 5, y - 26, 8, 4)
  ctx.fillRect(x + 6, y - 25, 6, 1)
  // tag bone
  ctx.fillStyle = '#F7F2E8'
  ctx.fillRect(x + 2, y - 8, 4, 4)
}

function drawCart(ctx: CanvasRenderingContext2D, x: number, y: number) {
  // Carrinho de bagagem com mala em cima
  ctx.fillStyle = '#0E2A33'
  // base
  ctx.fillRect(x, y - 4, 28, 4)
  // rodas
  ctx.beginPath()
  ctx.arc(x + 4, y - 1, 3, 0, Math.PI * 2)
  ctx.arc(x + 24, y - 1, 3, 0, Math.PI * 2)
  ctx.fill()
  // haste
  ctx.fillRect(x + 24, y - 30, 3, 26)
  // alça
  ctx.fillRect(x + 18, y - 30, 9, 3)
  // mala em cima
  ctx.fillStyle = '#BF5216'
  ctx.fillRect(x + 4, y - 24, 16, 20)
  ctx.fillStyle = '#0E2A33'
  ctx.fillRect(x + 9, y - 28, 6, 4)
}

function drawGround(ctx: CanvasRenderingContext2D, scrollX: number) {
  // Linha do chão ink-700
  ctx.strokeStyle = '#0E2A33'
  ctx.lineWidth = 1.2
  ctx.beginPath()
  ctx.moveTo(0, GROUND_Y)
  ctx.lineTo(W, GROUND_Y)
  ctx.stroke()

  // Pequenos detalhes pontilhados que se movem (chão de mármore)
  ctx.fillStyle = '#93A5A6'
  for (let i = 0; i < 30; i++) {
    const x = (i * 24 - scrollX) % (W + 24)
    const xx = x < 0 ? x + W + 24 : x
    ctx.fillRect(xx, GROUND_Y + 4 + ((i * 7) % 3), 2, 1)
  }
}

type GameState = {
  bellhopY: number
  bellhopV: number
  jumping: boolean
  obstacles: Obstacle[]
  scrollX: number
  speed: number
  score: number
  frame: number
  gameOver: boolean
  best: number
}

function initialState(best: number = 0): GameState {
  return {
    bellhopY: GROUND_Y,
    bellhopV: 0,
    jumping: false,
    obstacles: [],
    scrollX: 0,
    speed: BASE_SPEED,
    score: 0,
    frame: 0,
    gameOver: false,
    best,
  }
}

export function BellhopDash({ caption }: { caption?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stateRef = useRef<GameState>(initialState())
  const [score, setScore] = useState(0)
  const [best, setBest] = useState(0)
  const [gameOver, setGameOver] = useState(false)

  const jump = useCallback(() => {
    const s = stateRef.current
    if (s.gameOver) return
    if (s.bellhopY >= GROUND_Y) {
      s.bellhopV = JUMP
      s.jumping = true
    }
  }, [])

  const restart = useCallback(() => {
    const prevBest = stateRef.current.best
    stateRef.current = initialState(prevBest)
    setGameOver(false)
    setScore(0)
  }, [])

  useEffect(() => {
    // Best score persistido em localStorage
    try {
      const stored = parseInt(localStorage.getItem('domus_bellhop_best') || '0', 10)
      if (Number.isFinite(stored)) {
        stateRef.current.best = stored
        setBest(stored)
      }
    } catch {}
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let raf = 0

    const loop = () => {
      const s = stateRef.current
      ctx.clearRect(0, 0, W, H)
      ctx.fillStyle = '#F7F2E8'
      ctx.fillRect(0, 0, W, H)

      drawHotelSilhouette(ctx)
      drawGround(ctx, s.scrollX)

      // Updates
      if (!s.gameOver) {
        s.frame++
        s.scrollX += s.speed
        s.score = Math.floor(s.frame / 6)
        // Speed-up gradual
        s.speed = BASE_SPEED + Math.min(s.score / 200, 4)

        // Física do bellhop
        if (s.jumping) {
          s.bellhopV += GRAVITY
          s.bellhopY += s.bellhopV
          if (s.bellhopY >= GROUND_Y) {
            s.bellhopY = GROUND_Y
            s.bellhopV = 0
            s.jumping = false
          }
        }

        // Spawn obstáculos
        if (s.frame % Math.max(48 - Math.floor(s.score / 30), 28) === 0) {
          const r = Math.random()
          const type: 'suitcase' | 'cart' = r > 0.55 ? 'cart' : 'suitcase'
          const def = OBSTACLE_DEFS[type]
          s.obstacles.push({
            type,
            x: W + 20,
            y: GROUND_Y,
            width: def.width,
            height: def.height,
          })
        }

        // Move + colide + remove
        const bellhopBox = { x: 60, y: s.bellhopY - 36, w: 14, h: 36 }
        s.obstacles = s.obstacles.filter(o => {
          o.x -= s.speed
          if (o.x + o.width < 0) return false
          // Colisão AABB com tolerância de 4px (pra ser indulgente)
          const ox = o.x + 4
          const oy = o.y - o.height + 2
          const ow = o.width - 8
          const oh = o.height - 4
          if (
            bellhopBox.x + bellhopBox.w > ox &&
            bellhopBox.x < ox + ow &&
            bellhopBox.y + bellhopBox.h > oy &&
            bellhopBox.y < oy + oh
          ) {
            s.gameOver = true
            const newBest = Math.max(s.best, s.score)
            s.best = newBest
            try { localStorage.setItem('domus_bellhop_best', String(newBest)) } catch {}
            setBest(newBest)
            setGameOver(true)
            // Auto restart após 1.2s
            setTimeout(restart, 1200)
          }
          return true
        })

        setScore(s.score)
      }

      // Draw obstáculos
      for (const o of s.obstacles) {
        if (o.type === 'suitcase') drawSuitcase(ctx, o.x, o.y)
        else drawCart(ctx, o.x, o.y)
      }

      // Draw bellhop
      drawBellhop(ctx, 60, s.bellhopY, Math.floor(s.frame / 6))

      // Score
      ctx.fillStyle = '#0E2A33'
      ctx.font = '500 11px IBM Plex Mono, monospace'
      ctx.textAlign = 'right'
      ctx.fillText(String(s.score).padStart(5, '0'), W - 16, 22)
      ctx.fillStyle = '#93A5A6'
      ctx.font = '500 9px IBM Plex Mono, monospace'
      ctx.fillText('HI ' + String(s.best).padStart(5, '0'), W - 16, 36)

      // Game over overlay
      if (s.gameOver) {
        ctx.fillStyle = 'rgba(14, 42, 51,0.04)'
        ctx.fillRect(0, 0, W, H)
        ctx.fillStyle = '#0E2A33'
        ctx.font = '500 18px Fraunces, Georgia, serif'
        ctx.textAlign = 'center'
        ctx.fillText('Tropeçou.', W / 2, H / 2 - 6)
        ctx.fillStyle = '#5D7479'
        ctx.font = '500 11px Inter, sans-serif'
        ctx.fillText('reiniciando…', W / 2, H / 2 + 14)
      }

      raf = requestAnimationFrame(loop)
    }

    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [restart])

  // Input handlers
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Space' || e.code === 'ArrowUp' || e.key === ' ') {
        e.preventDefault()
        jump()
      }
    }
    const onTouch = () => jump()
    window.addEventListener('keydown', onKey)
    window.addEventListener('touchstart', onTouch, { passive: true })
    window.addEventListener('mousedown', onTouch)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('touchstart', onTouch)
      window.removeEventListener('mousedown', onTouch)
    }
  }, [jump])

  return (
    <div
      role="status"
      aria-label="Carregando"
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 12,
        userSelect: 'none',
        padding: '24px 16px',
      }}
    >
      <canvas
        ref={canvasRef}
        width={W}
        height={H}
        style={{
          width: '100%',
          maxWidth: W,
          height: 'auto',
          imageRendering: 'pixelated',
          background: '#F7F2E8',
          borderRadius: 14,
          border: '1px solid #E3D8C3',
          touchAction: 'manipulation',
          cursor: 'pointer',
        }}
        onClick={jump}
      />
      <div
        style={{
          fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
          fontSize: 12,
          color: '#93A5A6',
          textAlign: 'center',
          letterSpacing: '0.005em',
        }}
      >
        {caption ?? 'Carregando · espaço, seta ou toque pra pular as malas'}
      </div>
    </div>
  )
}

export default BellhopDash
