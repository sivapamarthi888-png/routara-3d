/**
 * ROUTARA 3D — Photorealistic Warehouse Scene
 *
 * Renders the *actual* backend 30x30 grid: four rack blocks split by a
 * cross-aisle, delivery zones along row 2, pickup/charging at row 27.
 * Everything is derived from the same constants as backend/app/simulation/grid.py
 * so robots never appear to drive through racks.
 *
 * Interaction contract (single manual decision in the whole system):
 *   the operator clicks the floor to pick a delivery destination.
 */

import * as THREE from "three"
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Canvas, useFrame, useThree } from "@react-three/fiber"
import { Html, Line, OrbitControls } from "@react-three/drei"
import { useSimStore } from "@/store/simulation"
import type { Robot } from "@/types"
import { listLocations, validateDestination } from "@/services/api"
import { CAMERA_EVENT } from "@/warehouse/camera"

// ---------- Grid / world conversion (must match backend app/simulation/grid.py) ----------
export const GRID_ROWS = 30
export const GRID_COLS = 30
export const CELL = 2.0
export const WAREHOUSE_SIZE = GRID_COLS * CELL // 60
const ORIGIN_X = -(GRID_COLS * CELL) / 2.0 // -30
const ORIGIN_Z = -(GRID_ROWS * CELL) / 2.0 // -30

export function worldToGrid(x: number, z: number): { row: number; col: number } {
  const row = Math.max(0, Math.min(GRID_ROWS - 1, Math.floor((z - ORIGIN_Z) / CELL)))
  const col = Math.max(0, Math.min(GRID_COLS - 1, Math.floor((x - ORIGIN_X) / CELL)))
  return { row, col }
}

export function gridToWorld(row: number, col: number): { x: number; z: number } {
  return { x: ORIGIN_X + col * CELL + CELL / 2, z: ORIGIN_Z + row * CELL + CELL / 2 }
}

// Rack blocks from the backend layout: cols [2..6] [9..13] [16..20] [23..27],
// front half rows 4..12, back half rows 16..24 (rows 13..15 are a cross-aisle).
const RACK_COLUMN_RANGES: Array<[number, number]> = [
  [2, 6],
  [9, 13],
  [16, 20],
  [23, 27],
]
const RACK_ROW_RANGES: Array<[number, number]> = [
  [4, 12],
  [16, 24],
]

const AISLE_CENTERS_X = [7.5, 14.5, 21.5].map((c) => ORIGIN_X + c * CELL)
const CROSS_AISLE_Z = ORIGIN_Z + 14.5 * CELL

// ---------- Procedural textures (no network assets) ----------
function makeConcreteTexture(): HTMLCanvasElement {
  const c = document.createElement("canvas")
  c.width = 512
  c.height = 512
  const ctx = c.getContext("2d")!
  ctx.fillStyle = "#3c4249"
  ctx.fillRect(0, 0, 512, 512)

  for (let i = 0; i < 5000; i++) {
    ctx.fillStyle = `rgba(255,255,255,${Math.random() * 0.045})`
    ctx.fillRect(Math.random() * 512, Math.random() * 512, 2, 2)
    ctx.fillStyle = `rgba(0,0,0,${Math.random() * 0.09})`
    ctx.fillRect(Math.random() * 512, Math.random() * 512, 2, 2)
  }
  // Oil / water stains
  for (let i = 0; i < 14; i++) {
    const x = Math.random() * 512
    const y = Math.random() * 512
    const r = 25 + Math.random() * 110
    const g = ctx.createRadialGradient(x, y, 2, x, y, r)
    g.addColorStop(0, `rgba(10,12,14,${0.18 + Math.random() * 0.2})`)
    g.addColorStop(1, "rgba(10,12,14,0)")
    ctx.fillStyle = g
    ctx.fillRect(x - r, y - r, r * 2, r * 2)
  }
  // Expansion joints
  ctx.strokeStyle = "rgba(8,10,12,0.65)"
  ctx.lineWidth = 4
  for (let i = 0; i <= 512; i += 128) {
    ctx.beginPath()
    ctx.moveTo(i, 0)
    ctx.lineTo(i, 512)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(0, i)
    ctx.lineTo(512, i)
    ctx.stroke()
  }
  return c
}

function makeCardboardTexture(): HTMLCanvasElement {
  const c = document.createElement("canvas")
  c.width = 256
  c.height = 256
  const ctx = c.getContext("2d")!
  ctx.fillStyle = "#b5854f"
  ctx.fillRect(0, 0, 256, 256)
  for (let i = 0; i < 2600; i++) {
    ctx.fillStyle = `rgba(90,58,32,${Math.random() * 0.14})`
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 1.6, 1.6)
  }
  // Packing tape
  ctx.fillStyle = "rgba(226,214,190,0.5)"
  ctx.fillRect(0, 118, 256, 20)
  ctx.fillStyle = "rgba(120,80,45,0.35)"
  ctx.fillRect(120, 0, 16, 256)
  return c
}

function makeWoodTexture(): HTMLCanvasElement {
  const c = document.createElement("canvas")
  c.width = 256
  c.height = 256
  const ctx = c.getContext("2d")!
  ctx.fillStyle = "#6b4a30"
  ctx.fillRect(0, 0, 256, 256)
  for (let i = 0; i < 220; i++) {
    ctx.strokeStyle = `rgba(${40 + Math.random() * 40},${26 + Math.random() * 25},${14 + Math.random() * 16},0.55)`
    ctx.lineWidth = 1 + Math.random() * 2
    ctx.beginPath()
    const y = Math.random() * 256
    ctx.moveTo(0, y)
    ctx.bezierCurveTo(90, y + 6, 170, y - 6, 256, y + 2)
    ctx.stroke()
  }
  return c
}

const texConcrete = new THREE.CanvasTexture(makeConcreteTexture())
texConcrete.wrapS = texConcrete.wrapT = THREE.RepeatWrapping
texConcrete.repeat.set(10, 10)
texConcrete.colorSpace = THREE.SRGBColorSpace

const texCardboard = new THREE.CanvasTexture(makeCardboardTexture())
texCardboard.wrapS = texCardboard.wrapT = THREE.RepeatWrapping
texCardboard.colorSpace = THREE.SRGBColorSpace

const texWood = new THREE.CanvasTexture(makeWoodTexture())
texWood.wrapS = texWood.wrapT = THREE.RepeatWrapping
texWood.colorSpace = THREE.SRGBColorSpace

// ---------- Shared materials ----------
const matFloor = new THREE.MeshStandardMaterial({
  map: texConcrete,
  color: 0xffffff,
  roughness: 0.8,
  metalness: 0.12,
})
const matSteel = new THREE.MeshStandardMaterial({ color: 0x2c2f34, roughness: 0.38, metalness: 0.92 })
const matSteelDark = new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.45, metalness: 0.9 })
const matCardboard = new THREE.MeshStandardMaterial({ map: texCardboard, roughness: 0.88, metalness: 0.02 })
const matWood = new THREE.MeshStandardMaterial({ map: texWood, roughness: 0.9, metalness: 0.03 })
const matWall = new THREE.MeshStandardMaterial({ color: 0x191c20, roughness: 0.95, metalness: 0.05 })
const matCyan = new THREE.MeshStandardMaterial({
  color: 0x00d4ff,
  emissive: 0x00d4ff,
  emissiveIntensity: 2.4,
  roughness: 0.25,
  metalness: 0.1,
})
const matHeadlight = new THREE.MeshStandardMaterial({
  color: 0xfff6e0,
  emissive: 0xfff2d0,
  emissiveIntensity: 3.2,
})

// ---------- Small helpers ----------
function ZoneMark({
  x,
  z,
  width,
  depth,
  color,
  opacity = 0.18,
}: {
  x: number
  z: number
  width: number
  depth: number
  color: string
  opacity?: number
}) {
  return (
    <group position={[x, 0, z]}>
      {/* Decorative only — never swallow a destination click meant for the floor. */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.012, 0]} raycast={() => null}>
        <planeGeometry args={[width, depth]} />
        <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
      <Line
        raycast={() => null}
        points={[
          [-width / 2, 0.02, -depth / 2],
          [width / 2, 0.02, -depth / 2],
          [width / 2, 0.02, depth / 2],
          [-width / 2, 0.02, depth / 2],
          [-width / 2, 0.02, -depth / 2],
        ]}
        color={color}
        lineWidth={1.4}
        transparent
        opacity={0.55}
      />
    </group>
  )
}

function GlowStrip({ x, z, width, depth }: { x: number; z: number; width: number; depth: number }) {
  return (
    <group position={[x, 0.02, z]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[width, depth]} />
        <meshBasicMaterial color="#00d4ff" transparent opacity={0.75} depthWrite={false} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.001, 0]}>
        <planeGeometry args={[width * 3.2, depth * 3.2]} />
        <meshBasicMaterial color="#00d4ff" transparent opacity={0.07} depthWrite={false} />
      </mesh>
    </group>
  )
}

// ---------- Static environment ----------
function Floor({ onClick }: { onClick?: (point: THREE.Vector3) => void }) {
  return (
    <mesh
      name="floor"
      rotation={[-Math.PI / 2, 0, 0]}
      position={[0, 0, 0]}
      receiveShadow
      onClick={(e) => {
        if (!onClick) return
        e.stopPropagation()
        onClick(e.point.clone())
      }}
      onPointerOver={() => (document.body.style.cursor = "crosshair")}
      onPointerOut={() => (document.body.style.cursor = "auto")}
    >
      <planeGeometry args={[WAREHOUSE_SIZE, WAREHOUSE_SIZE]} />
      <primitive object={matFloor} attach="material" />
    </mesh>
  )
}

function Walls() {
  const h = 10
  const t = 0.6
  const half = WAREHOUSE_SIZE / 2
  return (
    <group>
      {/* Cutaway shell: three full walls + a low front parapet so the operator
          can always see the pickup row / robots parked at the near edge. */}
      {[
        { pos: [0, h / 2, -half] as const, size: [WAREHOUSE_SIZE + t, h, t] as const },
        { pos: [-half, h / 2, 0] as const, size: [t, h, WAREHOUSE_SIZE] as const },
        { pos: [half, h / 2, 0] as const, size: [t, h, WAREHOUSE_SIZE] as const },
      ].map((w, i) => (
        <mesh key={`wall-${i}`} position={w.pos as unknown as [number, number, number]} castShadow receiveShadow>
          <boxGeometry args={w.size as unknown as [number, number, number]} />
          <primitive object={matWall} attach="material" />
        </mesh>
      ))}

      {/* Low front curb (cutaway edge) */}
      <mesh position={[0, 0.55, half]} castShadow receiveShadow>
        <boxGeometry args={[WAREHOUSE_SIZE + t, 1.1, t]} />
        <primitive object={matWall} attach="material" />
      </mesh>

      {/* Front corner columns to keep the industrial silhouette */}
      {[-half + 0.6, half - 0.6].map((x, i) => (
        <mesh key={`col-${i}`} position={[x, h / 2, half]} castShadow>
          <boxGeometry args={[1.2, h, 1.2]} />
          <primitive object={matWall} attach="material" />
        </mesh>
      ))}

      {/* Skirting line, reads as a real warehouse wall base */}
      {[
        { pos: [0, 0.35, -half + 0.35] as const, size: [WAREHOUSE_SIZE, 0.7, 0.12] as const },
        { pos: [-half + 0.35, 0.35, 0] as const, size: [0.12, 0.7, WAREHOUSE_SIZE] as const },
        { pos: [half - 0.35, 0.35, 0] as const, size: [0.12, 0.7, WAREHOUSE_SIZE] as const },
      ].map((w, i) => (
        <mesh key={`skirt-${i}`} position={w.pos as unknown as [number, number, number]}>
          <boxGeometry args={w.size as unknown as [number, number, number]} />
          <meshStandardMaterial color={0x0d0f11} roughness={0.9} />
        </mesh>
      ))}
    </group>
  )
}

function RackUnit({ x, z, width, depth, height }: { x: number; z: number; width: number; depth: number; height: number }) {
  const levels = 3
  const levelH = height / (levels + 0.55)
  const bays = 4
  const rows = 8
  const cartonW = width / bays - 0.25
  const cartonD = depth / rows - 0.25
  const cartonH = Math.min(0.95, levelH - 0.55)

  // Every carton on every shelf, placed with a single instanced draw call.
  const cartons = useMemo(() => {
    const out: Array<{ pos: [number, number, number]; shade: number }> = []
    for (let lvl = 0; lvl < levels; lvl++) {
      const shelfY = levelH * (lvl + 1) + 0.06
      for (let bay = 0; bay < bays; bay++) {
        for (let row = 0; row < rows; row++) {
          const px = -width / 2 + (bay + 0.5) * (width / bays)
          const pz = -depth / 2 + (row + 0.5) * (depth / rows)
          out.push({
            pos: [px, shelfY + cartonH / 2, pz],
            shade: (bay + row + lvl) % 3,
          })
        }
      }
    }
    return out
  }, [width, depth, levelH, cartonH])

  const instRef = useRef<THREE.InstancedMesh>(null)
  useLayoutEffect(() => {
    const mesh = instRef.current
    if (!mesh) return
    const dummy = new THREE.Object3D()
    const tints = [new THREE.Color("#c3925a"), new THREE.Color("#b5854f"), new THREE.Color("#a97b47")]
    cartons.forEach((c, i) => {
      dummy.position.set(c.pos[0], c.pos[1], c.pos[2])
      dummy.rotation.set(0, 0, 0)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
      mesh.setColorAt(i, tints[c.shade])
    })
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  }, [cartons])

  return (
    <group position={[x, 0, z]}>
      {/* Uprights */}
      {[
        [-width / 2 + 0.18, -depth / 2 + 0.18],
        [width / 2 - 0.18, -depth / 2 + 0.18],
        [-width / 2 + 0.18, depth / 2 - 0.18],
        [width / 2 - 0.18, depth / 2 - 0.18],
        [0, -depth / 2 + 0.18],
        [0, depth / 2 - 0.18],
      ].map(([cx, cz], i) => (
        <mesh key={`u-${i}`} position={[cx, height / 2, cz]} castShadow receiveShadow>
          <boxGeometry args={[0.24, height, 0.24]} />
          <primitive object={matSteel} attach="material" />
        </mesh>
      ))}

      {/* Shelves */}
      {Array.from({ length: levels }).map((_, lvl) => {
        const y = levelH * (lvl + 1)
        return (
          <mesh key={`shelf-${lvl}`} position={[0, y, 0]} castShadow receiveShadow>
            <boxGeometry args={[width, 0.12, depth]} />
            <primitive object={matSteelDark} attach="material" />
          </mesh>
        )
      })}
      {/* Top rail */}
      <mesh position={[0, height, 0]} castShadow>
        <boxGeometry args={[width, 0.16, 0.16]} />
        <primitive object={matSteel} attach="material" />
      </mesh>

      <instancedMesh ref={instRef} args={[undefined, undefined, cartons.length]} castShadow receiveShadow>
        <boxGeometry args={[cartonW, cartonH, cartonD]} />
        <primitive object={matCardboard} attach="material" />
      </instancedMesh>
    </group>
  )
}

function RackBlocks() {
  const racks = useMemo(() => {
    const out: Array<{ x: number; z: number; width: number; depth: number; height: number }> = []
    for (const [c0, c1] of RACK_COLUMN_RANGES) {
      for (const [r0, r1] of RACK_ROW_RANGES) {
        const x = (gridToWorld(r0, c0).x + gridToWorld(r0, c1).x) / 2
        const z = (gridToWorld(r0, c0).z + gridToWorld(r1, c0).z) / 2
        out.push({
          x,
          z,
          width: (c1 - c0 + 1) * CELL - 0.5,
          depth: (r1 - r0 + 1) * CELL - 0.5,
          height: 7,
        })
      }
    }
    return out
  }, [])

  return (
    <group>
      {racks.map((r, i) => (
        <RackUnit key={i} {...r} />
      ))}
    </group>
  )
}

function CeilingAndLights() {
  const lights: Array<[number, number]> = [
    [-18, -16],
    [6, -16],
    [-18, 10],
    [6, 10],
    [18, -2],
    [-18, 25],
    [10, 25],
  ]
  return (
    <group>
      {/* Trusses */}
      {[-18, -6, 6, 18].map((z, i) => (
        <mesh key={`t-${i}`} position={[0, 9.9, z]} castShadow>
          <boxGeometry args={[WAREHOUSE_SIZE, 0.45, 0.6]} />
          <primitive object={matSteelDark} attach="material" />
        </mesh>
      ))}
      {[-24, -12, 0, 12, 24].map((x, i) => (
        <mesh key={`tr-${i}`} position={[x, 10.2, 0]}>
          <boxGeometry args={[0.35, 0.3, WAREHOUSE_SIZE]} />
          <primitive object={matSteelDark} attach="material" />
        </mesh>
      ))}

      {/* High-bay fixtures + their light */}
      {lights.map(([x, z], i) => (
        <group key={`lamp-${i}`} position={[x, 9.4, z]}>
          <mesh>
            <boxGeometry args={[2.6, 0.18, 0.9]} />
            <primitive object={matSteelDark} attach="material" />
          </mesh>
          <mesh position={[0, -0.12, 0]}>
            <boxGeometry args={[2.4, 0.08, 0.7]} />
            <meshStandardMaterial color={0xffffff} emissive={0xffffff} emissiveIntensity={2.2} />
          </mesh>
          <spotLight
            position={[0, -0.4, 0]}
            angle={0.85}
            penumbra={0.7}
            intensity={120}
            distance={48}
            decay={1.7}
            color={0xfff2df}
            castShadow={false}
          />
        </group>
      ))}
    </group>
  )
}

function AisleGuides() {
  return (
    <group>
      {AISLE_CENTERS_X.map((x, i) => (
        <GlowStrip key={`aisle-${i}`} x={x} z={0} width={0.16} depth={WAREHOUSE_SIZE - 6} />
      ))}
      <GlowStrip x={0} z={CROSS_AISLE_Z} width={WAREHOUSE_SIZE - 6} depth={0.16} />
      {/* Painted walkway edges */}
      {[-1, 1].map((side, i) => (
        <GlowStrip key={`cross-edge-${i}`} x={0} z={CROSS_AISLE_Z + side * 3.2} width={WAREHOUSE_SIZE - 8} depth={0.07} />
      ))}
    </group>
  )
}

type Zone = { zone_id: string; label: string; x: number; z: number; row: number; col: number }

function Zones({ zones }: { zones: Zone[] }) {
  return (
    <group>
      {zones.map((z) => {
        const isDelivery = z.zone_id.startsWith("DELIVERY")
        const color = isDelivery ? "#00d4ff" : z.zone_id.includes("CHARGING") ? "#a855f7" : z.zone_id.includes("RESTRICTED") || z.zone_id.includes("LOADING") ? "#ef4444" : "#10b981"
        // Some backend zone coords sit outside the 60x60 floor (e.g. loading docks at x=±44).
        const x = Math.max(-27, Math.min(27, z.x))
        const zz = Math.max(-27, Math.min(27, z.z))
        return (
          <group key={z.zone_id}>
            <ZoneMark x={x} z={zz} width={6} depth={4} color={color} opacity={isDelivery ? 0.2 : 0.14} />
            {isDelivery && <LabelSprite text={z.label} color="#00d4ff" position={[x, 0.75, zz]} height={0.62} />}
          </group>
        )
      })}
    </group>
  )
}

// ---------- Text sprite labels (fully offline, no font download) ----------
function makeLabelTexture(text: string, color: string) {
  const canvas = document.createElement("canvas")
  const ctx = canvas.getContext("2d")!
  const font = "600 44px Inter, 'Segoe UI', system-ui, sans-serif"
  ctx.font = font
  const textWidth = ctx.measureText(text).width
  const w = Math.ceil(textWidth) + 40
  const h = 80
  canvas.width = w
  canvas.height = h
  const c2 = canvas.getContext("2d")!
  c2.font = font
  c2.textAlign = "center"
  c2.textBaseline = "middle"

  const r = 14
  c2.beginPath()
  c2.moveTo(4 + r, 4)
  c2.lineTo(w - 4 - r, 4)
  c2.quadraticCurveTo(w - 4, 4, w - 4, 4 + r)
  c2.lineTo(w - 4, h - 4 - r)
  c2.quadraticCurveTo(w - 4, h - 4, w - 4 - r, h - 4)
  c2.lineTo(4 + r, h - 4)
  c2.quadraticCurveTo(4, h - 4, 4, h - 4 - r)
  c2.lineTo(4, 4 + r)
  c2.quadraticCurveTo(4, 4, 4 + r, 4)
  c2.closePath()
  c2.fillStyle = "rgba(6, 10, 14, 0.78)"
  c2.fill()
  c2.lineWidth = 3
  c2.strokeStyle = color
  c2.stroke()

  c2.fillStyle = color
  c2.fillText(text, w / 2, h / 2 + 2)

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return { tex, aspect: w / h }
}

function LabelSprite({ text, color, position, height = 0.62 }: { text: string; color: string; position: [number, number, number]; height?: number }) {
  const { tex, aspect } = useMemo(() => makeLabelTexture(text, color), [text, color])
  useEffect(() => () => tex.dispose(), [tex])
  return (
    <sprite position={position} scale={[height * aspect, height, 1]} raycast={() => null}>
      <spriteMaterial map={tex} transparent depthWrite={false} toneMapped={false} />
    </sprite>
  )
}

// ---------- Robots ----------
function stateColor(robot: Robot): string {
  if (robot.state === "FAILED" || robot.state === "OFFLINE") return "#ef4444"
  if (robot.state === "IDLE") return "#10b981"
  if (robot.state === "WAITING") return "#f59e0b"
  if (robot.state === "CHARGING") return "#a855f7"
  return robot.color || "#00d4ff"
}

function RobotModel({ robot, selected, showLabels }: { robot: Robot; selected: boolean; showLabels: boolean }) {
  const group = useRef<THREE.Group>(null)
  const target = useRef(new THREE.Vector3(robot.x, 0, robot.z))
  const ledMat = useRef<THREE.MeshStandardMaterial>(null)
  const ringRef = useRef<THREE.Mesh>(null)

  useEffect(() => {
    target.current.set(robot.x, 0, robot.z)
  }, [robot.x, robot.z])

  useFrame((state, delta) => {
    const g = group.current
    if (!g) return
    const dx = target.current.x - g.position.x
    const dz = target.current.z - g.position.z
    const distance = Math.hypot(dx, dz)

    if (distance > 14) {
      // Backend respawned / teleported this robot.
      g.position.set(target.current.x, 0, target.current.z)
    } else if (distance > 0.001) {
      const k = 1 - Math.exp(-16 * delta)
      g.position.x += dx * k
      g.position.z += dz * k
    }

    // AMRs drive holonomically: the chassis keeps a fixed heading and slides
    // straight along the aisle instead of pivoting/rotating while it moves.
    g.rotation.y = 0

    // Idle hover / driving vibration
    const moving = distance > 0.06
    g.position.y = Math.sin(state.clock.elapsedTime * (moving ? 14 : 3.2)) * (moving ? 0.012 : 0.006)

    if (ledMat.current) {
      const pulse = 0.65 + 0.35 * Math.sin(state.clock.elapsedTime * (robot.state === "FAILED" ? 9 : 4))
      ledMat.current.emissiveIntensity = robot.state === "FAILED" || robot.state === "OFFLINE" ? pulse * 4 : 2.2
    }
    if (ringRef.current) ringRef.current.rotation.z = state.clock.elapsedTime * 0.8
  })

  const accent = new THREE.Color(stateColor(robot))
  const failed = robot.state === "FAILED" || robot.state === "OFFLINE"

  return (
    <group ref={group} position={[robot.x, 0, robot.z]}>
      {selected && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, 0]}>
          <ringGeometry args={[1.15, 1.42, 48]} />
          <meshBasicMaterial color={accent} transparent opacity={0.85} side={THREE.DoubleSide} depthWrite={false} />
        </mesh>
      )}

      {/* Chassis */}
      <mesh position={[0, 0.42, 0]} castShadow receiveShadow>
        <boxGeometry args={[1.9, 0.42, 1.25]} />
        <meshStandardMaterial color={failed ? 0x2a2a2a : 0x23262a} roughness={0.42} metalness={0.75} />
      </mesh>
      {/* Accent body shell */}
      <mesh position={[0, 0.68, 0]} castShadow receiveShadow>
        <boxGeometry args={[1.62, 0.24, 1.02]} />
        <meshStandardMaterial color={accent} roughness={0.32} metalness={0.65} emissive={accent} emissiveIntensity={0.12} />
      </mesh>

      {/* Wheels */}
      {[
        [-0.78, -0.5],
        [0.78, -0.5],
        [-0.78, 0.5],
        [0.78, 0.5],
      ].map(([x, z], i) => (
        <mesh key={`wheel-${i}`} position={[x, 0.28, z]} rotation={[0, 0, Math.PI / 2]} castShadow>
          <cylinderGeometry args={[0.3, 0.3, 0.22, 20]} />
          <meshStandardMaterial color={0x0b0c0e} roughness={0.85} metalness={0.1} />
        </mesh>
      ))}

      {/* Mast + sensor puck */}
      <mesh position={[0, 0.95, -0.08]} castShadow>
        <cylinderGeometry args={[0.1, 0.1, 0.4, 12]} />
        <primitive object={matSteel} attach="material" />
      </mesh>
      <mesh position={[0, 1.18, -0.08]} castShadow>
        <cylinderGeometry args={[0.26, 0.3, 0.14, 24]} />
        <primitive object={matSteelDark} attach="material" />
      </mesh>
      <mesh ref={ringRef} position={[0, 1.26, -0.08]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.12, 0.3, 32]} />
        <meshBasicMaterial color={accent} transparent opacity={0.9} side={THREE.DoubleSide} />
      </mesh>

      {/* Status LED bar */}
      <mesh position={[0, 0.7, 0.53]}>
        <boxGeometry args={[0.6, 0.09, 0.05]} />
        <meshStandardMaterial ref={ledMat} color={accent} emissive={accent} emissiveIntensity={2.2} toneMapped={false} />
      </mesh>

      {/* Headlights */}
      {[-0.62, 0.62].map((x, i) => (
        <mesh key={`hl-${i}`} position={[x, 0.5, 0.63]}>
          <boxGeometry args={[0.24, 0.13, 0.06]} />
          <primitive object={matHeadlight} attach="material" />
        </mesh>
      ))}

      {/* Cargo */}
      {robot.cargo_id && (
        <group position={[0, 0.84, 0]}>
          <mesh castShadow receiveShadow>
            <boxGeometry args={[1.15, 0.62, 0.8]} />
            <primitive object={matCardboard} attach="material" />
          </mesh>
          <mesh position={[0, 0.32, 0]}>
            <boxGeometry args={[1.21, 0.04, 0.86]} />
            <primitive object={matWood} attach="material" />
          </mesh>
        </group>
      )}

      {showLabels && (
        <LabelSprite
          text={`${robot.robot_id}${robot.current_task_id ? " \u00b7 BUSY" : ""}`}
          color={`#${accent.getHexString()}`}
          position={[0, 1.85, 0]}
          height={0.5}
        />
      )}
    </group>
  )
}

function RobotPath({ robot, showPaths }: { robot: Robot; showPaths: boolean }) {
  const points = useMemo(() => {
    if (!robot.route || robot.route.length < 2) return null
    const pts = robot.route.map((wp) => [wp.x, 0.045, wp.z] as [number, number, number])
    return pts
  }, [robot.route])

  if (!points) return null
  const color = robot.state === "FAILED" || robot.state === "OFFLINE" ? "#ef4444" : robot.color || "#00d4ff"

  return (
    <Line
      points={points}
      color={color}
      lineWidth={showPaths ? 2.2 : 0.9}
      transparent
      opacity={showPaths ? 0.55 : 0.12}
      dashed
      dashSize={0.55}
      gapSize={0.35}
    />
  )
}

// ---------- Destination marker ----------
interface Dest {
  x: number
  z: number
  valid: boolean
  row: number
  col: number
  reason?: string
}

function DestinationMarker({ dest }: { dest: Dest }) {
  const color = dest.valid ? "#10b981" : "#ef4444"
  return (
    <group position={[dest.x, 0.03, dest.z]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.62, 0.95, 40]} />
        <meshBasicMaterial color={color} transparent opacity={0.9} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      <mesh position={[0, 0.85, 0]}>
        <cylinderGeometry args={[0.055, 0.16, 1.6, 16]} />
        <meshBasicMaterial color={color} transparent opacity={0.85} />
      </mesh>
      <mesh position={[0, 0.5, 0]}>
        <coneGeometry args={[0.22, 0.5, 20]} />
        <meshBasicMaterial color={color} transparent opacity={0.9} />
      </mesh>
      <Html center distanceFactor={26} position={[0, 1.75, 0]} style={{ pointerEvents: "none" }}>
        <div
          className={`whitespace-nowrap rounded px-2 py-1 text-[10px] font-semibold shadow-lg ${
            dest.valid ? "bg-emerald-500 text-black" : "bg-rose-600 text-white"
          }`}
        >
          {dest.valid ? `DELIVER TO R${dest.row} C${dest.col}` : dest.reason || "Invalid destination"}
        </div>
      </Html>
    </group>
  )
}

function WarehouseDetails() {
  const half = WAREHOUSE_SIZE / 2
  const pallets = useMemo(
    () => [
      { x: -24, z: 18 }, { x: -24, z: 21 }, { x: 24, z: 18 },
      { x: 18, z: 25 }, { x: 12, z: 25 }, { x: -12, z: 25 },
    ],
    []
  )
  return (
    <group>
      {/* Loading dock doors set into the back wall */}
      {[-18, 0, 18].map((x, i) => (
        <group key={`dock-${i}`} position={[x, 0, -half + 0.35]}>
          <mesh position={[0, 2.9, 0]} receiveShadow>
            <boxGeometry args={[9.2, 5.8, 0.2]} />
            <meshStandardMaterial color={0x14171b} roughness={0.85} metalness={0.3} />
          </mesh>
          {Array.from({ length: 9 }).map((_, s) => (
            <mesh key={`slat-${i}-${s}`} position={[0, 0.5 + s * 0.62, 0.12]}>
              <boxGeometry args={[8.9, 0.42, 0.04]} />
              <meshStandardMaterial color={0x1f242a} roughness={0.7} metalness={0.45} />
            </mesh>
          ))}
          <mesh position={[0, 0.04, 0.5]}>
            <boxGeometry args={[9.4, 0.08, 0.8]} />
            <meshStandardMaterial color={0x0b0d10} roughness={0.6} metalness={0.6} />
          </mesh>
          <mesh position={[0, 6.0, 0.2]}>
            <boxGeometry args={[9.2, 0.12, 0.1]} />
            <meshBasicMaterial color="#00d4ff" transparent opacity={0.55} />
          </mesh>
        </group>
      ))}

      {/* Yellow-black safety hatching along the pickup staging edge */}
      {Array.from({ length: 30 }).map((_, i) => (
        <mesh
          key={`hazard-${i}`}
          rotation={[-Math.PI / 2, 0, 0]}
          position={[-28 + i * 2, 0.015, 22.4]}
        >
          <planeGeometry args={[0.95, 0.5]} />
          <meshBasicMaterial color={i % 2 === 0 ? "#f5c542" : "#171a1d"} opacity={0.55} transparent depthWrite={false} />
        </mesh>
      ))}

      {/* Pallets stacked with cartons around dispatch */}
      {pallets.map((p, i) => (
        <group key={`pallet-${i}`} position={[p.x, 0, p.z]}>
          <mesh position={[0, 0.14, 0]} castShadow receiveShadow>
            <boxGeometry args={[1.5, 0.16, 1.2]} />
            <primitive object={matWood} attach="material" />
          </mesh>
          <mesh position={[0, 0.55, 0]} castShadow receiveShadow>
            <boxGeometry args={[1.35, 0.66, 1.05]} />
            <primitive object={matCardboard} attach="material" />
          </mesh>
          <mesh position={[0.1, 1.0, 0.05]} castShadow>
            <boxGeometry args={[1.0, 0.32, 0.82]} />
            <primitive object={matCardboard} attach="material" />
          </mesh>
        </group>
      ))}

      {/* Overhead sprinkler / cable pipes */}
      {[-20, 0, 20].map((z, i) => (
        <mesh key={`pipe-${i}`} position={[0, 8.9, z]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.16, 0.16, WAREHOUSE_SIZE - 2, 12]} />
          <meshStandardMaterial color={0x384049} roughness={0.5} metalness={0.8} />
        </mesh>
      ))}
    </group>
  )
}

// ---------- Camera controls ----------
// Drag and scroll both orbit a full 360°; the on-screen buttons drive the same
// rig so the view can never get stuck in a front-only angle. Ctrl/⌘ + scroll
// dollies in/out.
function FrameLimiter({ active }: { active: boolean }) {
  const advance = useThree((s) => s.advance)

  useEffect(() => {
    if (!active) return
    let raf = 0
    let last = 0
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop)
      // 30 fps is ample for 10 Hz telemetry and keeps the GPU/CPU free for the
      // rest of the browser (other tabs stay responsive).
      if (t - last < 33) return
      last = t
      advance(t / 1000)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [active, advance])

  return null
}

function CameraRig() {
  const { camera, gl, controls } = useThree()
  const auto = useRef(false)

  const orbit = useCallback(
    (dTheta: number, dPhi: number, zoomFactor = 1) => {
      const anyControls = controls as unknown as { target?: THREE.Vector3; update?: () => void } | null
      const target = anyControls?.target ? anyControls.target.clone() : new THREE.Vector3(0, 1, 10)
      const offset = camera.position.clone().sub(target)
      const sph = new THREE.Spherical().setFromVector3(offset)
      sph.theta += dTheta
      sph.phi = THREE.MathUtils.clamp(sph.phi + dPhi, 0.12, 1.5)
      offset.setFromSpherical(sph)
      if (zoomFactor !== 1) offset.setLength(THREE.MathUtils.clamp(offset.length() * zoomFactor, 14, 130))
      camera.position.copy(target).add(offset)
      camera.lookAt(target)
      anyControls?.update?.()
    },
    [camera, controls]
  )

  useEffect(() => {
    const el = gl.domElement
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      if (e.ctrlKey || e.metaKey) {
        orbit(0, 0, 1 + Math.sign(e.deltaY) * 0.12)
      } else {
        orbit(-e.deltaY * 0.0028, e.deltaX * 0.0028)
      }
    }
    el.addEventListener("wheel", onWheel, { passive: false })
    return () => el.removeEventListener("wheel", onWheel)
  }, [gl, orbit])

  useEffect(() => {
    const onCommand = (event: Event) => {
      const action = (event as CustomEvent<{ action: string }>).detail?.action
      if (!action) return
      if (action === "left") orbit(-0.42, 0)
      else if (action === "right") orbit(0.42, 0)
      else if (action === "up") orbit(0, -0.16)
      else if (action === "down") orbit(0, 0.16)
      else if (action === "zoomIn") orbit(0, 0, 0.85)
      else if (action === "zoomOut") orbit(0, 0, 1.18)
      else if (action === "auto") auto.current = !auto.current
      else if (action === "reset") {
        auto.current = false
        const anyControls = controls as unknown as { target?: THREE.Vector3; update?: () => void } | null
        anyControls?.target?.set(0, 1, 10)
        camera.position.set(24, 26, 52)
        camera.lookAt(0, 1, 10)
        anyControls?.update?.()
      }
    }
    window.addEventListener(CAMERA_EVENT, onCommand)
    return () => window.removeEventListener(CAMERA_EVENT, onCommand)
  }, [camera, controls, orbit])

  useFrame((_, delta) => {
    if (auto.current) orbit(delta * 0.55, 0)
  })

  return null
}

// ---------- Scene ----------
function Scene({
  robots,
  showPaths,
  showLabels,
  selectedRobot,
  setSelectedRobot,
  zones,
  dest,
  onFloorClick,
}: {
  robots: Robot[]
  showPaths: boolean
  showLabels: boolean
  selectedRobot: string | null
  setSelectedRobot: (id: string | null) => void
  zones: Zone[]
  dest: Dest | null
  onFloorClick: (point: THREE.Vector3) => void
}) {
  return (
    <>
      <color attach="background" args={["#070b0e"]} />
      <fog attach="fog" args={["#070b0e", 70, 150]} />

      <ambientLight intensity={0.85} color={0x9fb6c6} />
      <hemisphereLight intensity={0.95} color={0xa8cfe4} groundColor={0x14181c} />
      <directionalLight
        position={[-26, 34, 20]}
        intensity={1.15}
        color={0xcfe4f2}
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-camera-left={-45}
        shadow-camera-right={45}
        shadow-camera-top={45}
        shadow-camera-bottom={-45}
        shadow-camera-near={1}
        shadow-camera-far={110}
        shadow-bias={-0.0006}
      />
      <directionalLight position={[24, 22, -26]} intensity={0.45} color={0x7fb6d8} />

      <Floor onClick={onFloorClick} />
      <Walls />
      <Zones zones={zones} />
      <AisleGuides />
      <WarehouseDetails />
      <RackBlocks />
      <CeilingAndLights />

      {robots.map((r) => (
        <RobotPath key={`path-${r.robot_id}`} robot={r} showPaths={showPaths} />
      ))}
      {robots.map((r) => (
        <RobotModel
          key={r.robot_id}
          robot={r}
          selected={selectedRobot === r.robot_id}
          showLabels={showLabels}
        />
      ))}

      {dest && <DestinationMarker dest={dest} />}

      {/* Click-to-select hit area (invisible plane slightly above the floor) */}
      {robots.map((r) => (
        <mesh
          key={`hit-${r.robot_id}`}
          position={[r.x, 0.85, r.z]}
          onClick={(e) => {
            e.stopPropagation()
            setSelectedRobot(selectedRobot === r.robot_id ? null : r.robot_id)
          }}
        >
          <boxGeometry args={[2.2, 1.9, 1.6]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      ))}
    </>
  )
}

export default function InteractiveWarehouse() {
  const { robots, showPaths, showLabels, selectedRobot, setSelectedRobot } = useSimStore()
  const [zones, setZones] = useState<Zone[]>([])
  const [dest, setDest] = useState<Dest | null>(null)
  const [visible, setVisible] = useState(() => typeof document === "undefined" || !document.hidden)

  useEffect(() => {
    const onVisibility = () => setVisible(!document.hidden)
    document.addEventListener("visibilitychange", onVisibility)
    return () => document.removeEventListener("visibilitychange", onVisibility)
  }, [])

  useEffect(() => {
    listLocations()
      .then((list: Zone[]) => setZones(Array.isArray(list) ? list : []))
      .catch(() => {})
  }, [])

  const onFloorClick = useCallback(
    async (point: THREE.Vector3) => {
      const { row, col } = worldToGrid(point.x, point.z)

      // Operator clicked the floor: snap to the nearest legal unloading zone
      // instead of letting the click land inside a rack or wall.
      let best = zones[0]
      let bestDist = Infinity
      for (const z of zones) {
        const d = Math.hypot(z.x - point.x, z.z - point.z)
        if (d < bestDist) {
          bestDist = d
          best = z
        }
      }

      let targetRow = row
      let targetCol = col
      if (best) {
        targetRow = best.row
        targetCol = best.col
      }
      const world = best ? { x: best.x, z: best.z } : gridToWorld(targetRow, targetCol)

      try {
        const res = await validateDestination(targetRow, targetCol)
        const valid = Boolean(res?.valid) || Boolean(best)
        setDest({
          x: world.x,
          z: world.z,
          row: targetRow,
          col: targetCol,
          valid,
          reason: res?.valid ? undefined : "Snapped to nearest delivery zone",
        })
        if (valid) {
          window.dispatchEvent(
            new CustomEvent("routara-destination-confirmed", {
              detail: {
                x: world.x,
                z: world.z,
                row: targetRow,
                col: targetCol,
                label: best?.label ?? res?.label,
              },
            })
          )
        }
      } catch {
        setDest({ x: world.x, z: world.z, row: targetRow, col: targetCol, valid: false, reason: "Backend unreachable" })
      }
    },
    [zones]
  )

  return (
    <Canvas
      shadows
      frameloop="never"
      dpr={[1, 1.35]}
      performance={{ min: 0.5 }}
      camera={{ position: [24, 26, 52], fov: 52, near: 0.1, far: 360 }}
      gl={{ antialias: true, powerPreference: "high-performance" }}
      onCreated={({ gl }) => {
        gl.toneMapping = THREE.ACESFilmicToneMapping
        gl.toneMappingExposure = 1.05
        gl.shadowMap.type = THREE.PCFSoftShadowMap
      }}
    >
      <OrbitControls
        makeDefault
        target={[0, 1, 10]}
        enablePan
        enableZoom={false}
        enableRotate
        rotateSpeed={0.8}
        minDistance={14}
        maxDistance={130}
        maxPolarAngle={1.5}
        minPolarAngle={0.12}
        dampingFactor={0.08}
        enableDamping
      />
      <FrameLimiter active={visible} />
      <CameraRig />
      <Scene
        robots={robots}
        showPaths={showPaths}
        showLabels={showLabels}
        selectedRobot={selectedRobot}
        setSelectedRobot={setSelectedRobot}
        zones={zones}
        dest={dest}
        onFloorClick={onFloorClick}
      />
    </Canvas>
  )
}
