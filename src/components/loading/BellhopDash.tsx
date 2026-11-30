'use client'

/**
 * BellhopDash — substitui o spinner genérico de loading.
 *
 * Mensageiro de hotel (uniforme verdigris, quepe ember) corre pela
 * fachada noturna do hotel — sobre petróleo — e pula malas + carrinhos.
 * Inspirado no T-Rex offline do Chrome, com a paleta Möbius.
 *
 * Controles:
 *   - Espaço, ↑, clique ou tap → pular
 *   - Auto-restart 1.2s após game-over
 *
 * Quando o componente é usado como fallback de Suspense, ele entretém
 * o usuário em loadings que deveriam ser instantâneos mas não foram.
 *
 * Também aceita prop `caption` pra mensagem editorial calma abaixo do
 * canvas ("Carregando · 12s").
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { MobiusMark } from '@/components/brand/MobiusMark'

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

// Paleta Möbius (noite no hotel, sobre petróleo)
const C = {
  sky:        '#0E2A33', // petróleo
  skyTop:     '#163741', // soot
  glow:       'rgba(31, 92, 94, 0.55)', // verdigris
  emberGlow:  'rgba(217, 98, 28, 0.16)',
  towerA:     '#17474B', // verdigris-600
  towerB:     '#2A444C', // petróleo-500
  windowDim:  '#3E575E', // petróleo-400
  windowLit:  '#F4C4A2', // ember-200
  windowWarm: '#EDE4D3', // marfim
  ground:     'rgba(237, 228, 211, 0.38)',
  marble:     '#5D7479', // petróleo-300
  uniform:    '#86AFA8', // verdigris-300
  skin:       '#F4C4A2', // ember-200
  ember:      '#D9621C',
  emberDeep:  '#BF5216',
  marfim:     '#EDE4D3',
  frame:      '#D2C4A8', // marfim-300
  muted:      '#A8BABF', // petróleo-200
}

function drawWindows(
  ctx: CanvasRenderingContext2D,
  x0: number, y0: number, rows: number, cols: number,
  dx: number, dy: number, w: number, h: number, seed: number,
) {
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const k = (row * 7 + col * 3 + seed) % 6
      ctx.fillStyle = k === 0 ? C.windowLit : k === 3 ? C.windowWarm : C.windowDim
      ctx.globalAlpha = k === 0 ? 0.9 : k === 3 ? 0.55 : 0.7
      ctx.fillRect(x0 + col * dx, y0 + row * dy, w, h)
    }
  }
  ctx.globalAlpha = 1
}

function drawHotelSilhouette(ctx: CanvasRenderingContext2D) {
  // Fachadas noturnas — torres em verdigris/petróleo, janelas acesas em ember/marfim
  ctx.fillStyle = C.towerA
  ctx.fillRect(40, 60, 50, 84)
  drawWindows(ctx, 50, 70, 4, 3, 14, 16, 8, 8, 1)

  ctx.fillStyle = C.towerB
  ctx.fillRect(120, 30, 60, 114)
  drawWindows(ctx, 132, 42, 6, 4, 12, 14, 6, 8, 4)

  ctx.fillStyle = C.towerA
  ctx.fillRect(210, 80, 45, 64)
  drawWindows(ctx, 220, 90, 3, 3, 12, 14, 6, 8, 2)

  ctx.fillStyle = C.towerB
  ctx.fillRect(440, 50, 70, 94)
  drawWindows(ctx, 454, 62, 5, 4, 14, 14, 7, 8, 5)
}

function drawBellhop(ctx: CanvasRenderingContext2D, x: number, y: number, runFrame: number) {
  const sage = C.uniform
  const clay = C.ember
  const bone = C.marfim

  // Corpo principal (uniforme)
  ctx.fillStyle = sage
  ctx.fillRect(x, y - 26, 14, 26) // torso + cabeça
  // Cabeça (acima)
  ctx.fillStyle = C.skin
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
  // Mala ember no chão
  ctx.fillStyle = C.emberDeep
  ctx.fillRect(x, y - 22, 18, 22)
  // alça
  ctx.fillStyle = C.frame
  ctx.fillRect(x + 5, y - 26, 8, 4)
  ctx.fillStyle = C.emberDeep
  ctx.fillRect(x + 7, y - 25, 4, 2)
  // tag marfim
  ctx.fillStyle = C.marfim
  ctx.fillRect(x + 2, y - 8, 4, 4)
}

function drawCart(ctx: CanvasRenderingContext2D, x: number, y: number) {
  // Carrinho de bagagem com mala em cima
  ctx.fillStyle = C.frame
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
  ctx.fillStyle = C.ember
  ctx.fillRect(x + 4, y - 24, 16, 20)
  ctx.fillStyle = C.frame
  ctx.fillRect(x + 9, y - 28, 6, 4)
}

function drawGround(ctx: CanvasRenderingContext2D, scrollX: number) {
  // Linha do chão marfim translúcido
  ctx.strokeStyle = C.ground
  ctx.lineWidth = 1.2
  ctx.beginPath()
  ctx.moveTo(0, GROUND_Y)
  ctx.lineTo(W, GROUND_Y)
  ctx.stroke()

  // Pequenos detalhes pontilhados que se movem (chão de mármore)
  ctx.fillStyle = C.marble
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

    // Céu petróleo + luzes da aurora (montados uma vez)
    const sky = ctx.createLinearGradient(0, 0, 0, H)
    sky.addColorStop(0, C.skyTop)
    sky.addColorStop(1, C.sky)
    const glow = ctx.createRadialGradient(70, 0, 0, 70, 0, 260)
    glow.addColorStop(0, C.glow)
    glow.addColorStop(1, 'rgba(31, 92, 94, 0)')
    const emberGlow = ctx.createRadialGradient(W - 40, H, 0, W - 40, H, 220)
    emberGlow.addColorStop(0, C.emberGlow)
    emberGlow.addColorStop(1, 'rgba(217, 98, 28, 0)')

    const loop = () => {
      const s = stateRef.current
      ctx.clearRect(0, 0, W, H)
      ctx.fillStyle = sky
      ctx.fillRect(0, 0, W, H)
      ctx.fillStyle = glow
      ctx.fillRect(0, 0, W, H)
      ctx.fillStyle = emberGlow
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
      ctx.fillStyle = C.marfim
      ctx.font = '500 11px "JetBrains Mono", "IBM Plex Mono", monospace'
      ctx.textAlign = 'right'
      ctx.fillText(String(s.score).padStart(5, '0'), W - 16, 22)
      ctx.fillStyle = C.muted
      ctx.font = '500 9px "JetBrains Mono", "IBM Plex Mono", monospace'
      ctx.fillText('HI ' + String(s.best).padStart(5, '0'), W - 16, 36)

      // Game over overlay
      if (s.gameOver) {
        ctx.fillStyle = 'rgba(4, 18, 22, 0.45)'
        ctx.fillRect(0, 0, W, H)
        ctx.fillStyle = C.marfim
        ctx.font = '400 20px Fraunces, Georgia, serif'
        ctx.textAlign = 'center'
        ctx.fillText('Tropeçou.', W / 2, H / 2 - 6)
        ctx.fillStyle = C.muted
        ctx.font = '500 10px "JetBrains Mono", "IBM Plex Mono", monospace'
        ctx.fillText('REINICIANDO…', W / 2, H / 2 + 14)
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
    <div role="status" aria-label="Carregando" className="flex w-full max-w-[640px] select-none flex-col items-center gap-3 px-4 py-6">
      <div className="w-full overflow-hidden rounded-[28px] bg-ink-700 p-2.5 shadow-glass-lg ring-1 ring-inset ring-bone-100/10">
        <div className="flex items-center justify-between px-2.5 pb-2.5 pt-1">
          <span className="inline-flex items-center gap-2">
            <MobiusMark size={18} color="#EDE4D3" animated />
            <span className="mob-kicker">Mobius Hotel</span>
          </span>
          <span className="mob-kicker tabular-nums">recorde · {String(best).padStart(5, '0')}</span>
        </div>
        <canvas
          ref={canvasRef}
          width={W}
          height={H}
          className="block h-auto w-full cursor-pointer touch-manipulation rounded-[20px]"
          style={{ maxWidth: W, imageRendering: 'pixelated', margin: '0 auto' }}
          onClick={jump}
        />
      </div>
      <p className="text-center text-[12px] tracking-[0.005em] text-ink-400">
        {caption ?? 'Carregando · espaço, seta ou toque pra pular as malas'}
      </p>
    </div>
  )
}

export default BellhopDash
