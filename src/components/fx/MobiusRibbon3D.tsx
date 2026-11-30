'use client'

/**
 * Fita de Möbius 3D em vidro — Three.js via @react-three/fiber.
 * Carregada só no cliente (ver MobiusHero). Sem assets externos: o
 * ambiente de reflexo é montado com Lightformers locais (nada de HDR
 * baixado de CDN — funciona offline e dentro do wrapper Electron).
 *
 * Geometria paramétrica:
 *   x = (R + v·cos(u/2))·cos u
 *   y = (R + v·cos(u/2))·sin u
 *   z =  v·sin(u/2)          u ∈ [0, 2π], v ∈ [-w, w]
 * O bloco ember marca o ponto da torção (u = π), como no monograma.
 */
import { useMemo, useRef } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import { Environment, Float, Lightformer } from '@react-three/drei'
import * as THREE from 'three'

const R = 1.15
const W = 0.42
const U_SEG = 260
const V_SEG = 24

function buildMobiusGeometry() {
  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  for (let i = 0; i <= U_SEG; i++) {
    const u = (i / U_SEG) * Math.PI * 2
    for (let j = 0; j <= V_SEG; j++) {
      const v = (j / V_SEG - 0.5) * 2 * W
      const half = u / 2
      const x = (R + v * Math.cos(half)) * Math.cos(u)
      const y = (R + v * Math.cos(half)) * Math.sin(u)
      const z = v * Math.sin(half)
      positions.push(x, y, z)
      uvs.push(i / U_SEG, j / V_SEG)
    }
  }
  const row = V_SEG + 1
  for (let i = 0; i < U_SEG; i++) {
    for (let j = 0; j < V_SEG; j++) {
      const a = i * row + j
      const b = (i + 1) * row + j
      const c = (i + 1) * row + j + 1
      const d = i * row + j + 1
      indices.push(a, b, d, b, c, d)
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}

function Ribbon({ dark }: { dark: boolean }) {
  const group = useRef<THREE.Group>(null)
  const geometry = useMemo(buildMobiusGeometry, [])

  useFrame((state, delta) => {
    const g = group.current
    if (!g) return
    g.rotation.z += delta * 0.12
    // Parallax suave com o ponteiro
    const tx = state.pointer.y * 0.35 + 0.55
    const ty = state.pointer.x * 0.45
    g.rotation.x += (tx - g.rotation.x) * Math.min(1, delta * 2.2)
    g.rotation.y += (ty - g.rotation.y) * Math.min(1, delta * 2.2)
  })

  return (
    <group ref={group} rotation={[0.55, 0, 0]}>
      <mesh geometry={geometry}>
        {/* Vidro iridescente sem transmission: com canvas transparente o
            pass de transmission amostra preto (miolo escuro). Brilho vem
            do clearcoat + iridescência + Lightformers. */}
        <meshPhysicalMaterial
          side={THREE.DoubleSide}
          color={dark ? '#9CC7C0' : '#E9DFCB'}
          transparent
          opacity={dark ? 0.82 : 0.9}
          roughness={0.16}
          metalness={0.08}
          clearcoat={1}
          clearcoatRoughness={0.06}
          iridescence={1}
          iridescenceIOR={1.32}
          iridescenceThicknessRange={[180, 620]}
          sheen={0.6}
          sheenColor={dark ? '#86AFA8' : '#FFFFFF'}
          envMapIntensity={dark ? 1.6 : 1.9}
          depthWrite={false}
        />
      </mesh>
      {/* Bloco ember — a assinatura no ponto da torção (u = π, v = 0) */}
      <mesh position={[-R, 0, 0]} rotation={[0, Math.PI / 4, Math.PI / 4]}>
        <boxGeometry args={[0.13, 0.13, 0.13]} />
        <meshStandardMaterial color="#D9621C" emissive="#D9621C" emissiveIntensity={1.6} roughness={0.3} />
      </mesh>
      <pointLight position={[-R, 0, 0.2]} color="#D9621C" intensity={2.2} distance={2.4} />
    </group>
  )
}

export default function MobiusRibbon3D({
  dark = false,
  active = true,
  className,
}: {
  dark?: boolean
  active?: boolean
  className?: string
}) {
  return (
    <Canvas
      className={className}
      dpr={[1, 1.75]}
      frameloop={active ? 'always' : 'never'}
      gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
      camera={{ position: [0, 0, 6.4], fov: 36 }}
      style={{ background: 'transparent' }}
    >
      <ambientLight intensity={dark ? 0.35 : 0.6} />
      <directionalLight position={[3, 4, 5]} intensity={dark ? 1.2 : 1.6} color="#FFF4E6" />
      <directionalLight position={[-4, -2, -3]} intensity={0.6} color="#86AFA8" />
      <Float speed={1.4} rotationIntensity={0.25} floatIntensity={0.6}>
        <Ribbon dark={dark} />
      </Float>
      <Environment resolution={256} frames={1}>
        <Lightformer form="rect" intensity={3} color="#FFF4E6" position={[0, 3, 3]} scale={[6, 1.4, 1]} />
        <Lightformer form="rect" intensity={1.6} color="#86AFA8" position={[-4, 0, 1]} rotation-y={Math.PI / 2} scale={[4, 3, 1]} />
        <Lightformer form="rect" intensity={1.4} color="#D9621C" position={[4, -1, 1]} rotation-y={-Math.PI / 2} scale={[3, 2, 1]} />
        <Lightformer form="ring" intensity={1.2} color="#EDE4D3" position={[0, 0, -4]} scale={3} />
      </Environment>
    </Canvas>
  )
}
