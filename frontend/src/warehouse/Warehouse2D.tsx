import { useId, useMemo } from "react"
import { useSimStore } from "@/store/simulation"
import { robotColor } from "@/lib/robotVisuals"
import type { Robot } from "@/types"
import {
  CELL_PX,
  CHARGING_STATIONS,
  GRID_PX,
  GRID_WIDTH_PX,
  LAYOUT_ZONES,
  RACK_BLOCKS,
  SUPPORT_COLUMNS,
  ZONE_STYLE,
  cellToSvg,
  directionAngle,
  rectPx,
  stateAccent,
  worldToSvg,
} from "@/warehouse/layout2d"

export interface WarehouseDestination {
  zone_id?: string
  location_id?: string
  item_id?: string
  rack_id?: string
  label: string
  x: number
  z: number
  row: number
  col: number
  short_label?: string
}

interface Warehouse2DProps {
  className?: string
  /** Tight layout used inside panels (Failure Lab). */
  compact?: boolean
  destinations?: WarehouseDestination[]
  pickupLocations?: WarehouseDestination[]
  activePickup?: { label: string; row: number; col: number } | null
  activeDestination?: { label: string; row: number; col: number } | null
  onPickPickup?: (location: WarehouseDestination) => void
  onPickDestination?: (destination: WarehouseDestination) => void
  onSelectRobot?: (robotId: string) => void
  showLegend?: boolean
}

export default function Warehouse2D({
  className = "",
  compact = false,
  destinations = [],
  pickupLocations = [],
  activePickup = null,
  activeDestination = null,
  onPickPickup,
  onPickDestination,
  onSelectRobot,
  showLegend = true,
}: Warehouse2DProps) {
  const floorId = useId()
  const robots = useSimStore((s) => s.robots)
  const selectedRobot = useSimStore((s) => s.selectedRobot)
  const showPaths = useSimStore((s) => s.showPaths)
  const showLabels = useSimStore((s) => s.showLabels)
  const setSelectedRobot = useSimStore((s) => s.setSelectedRobot)

  const pickRobot = (id: string) => {
    setSelectedRobot(id)
    onSelectRobot?.(id)
  }

  const markerSize = compact ? 12 : 16

  const robotNodes = useMemo(
    () =>
      robots.map((robot) => {
        const { sx, sy } = worldToSvg(robot.x, robot.z)
        const color = robotColor(robot)
        const accent = stateAccent(robot.state)
        const angle = directionAngle(robot.direction)
        const isSelected = selectedRobot === robot.robot_id
        const route = robot.route || []
        const remaining = route.slice(Math.max(0, robot.route_index || 0))
        const points = [
          { sx, sy },
          ...remaining.map((waypoint) => worldToSvg(waypoint.x, waypoint.z)),
        ]
        return { robot, sx, sy, color, accent, angle, isSelected, points }
      }),
    [robots, selectedRobot]
  )

  const waiting = robots.filter((r) => r.state === "WAITING").length
  const failed = robots.filter((r) => r.state === "FAILED" || r.state === "OFFLINE" || r.health === "failed").length

  return (
    <div className={`relative h-full w-full overflow-hidden rounded-lg border border-steel/40 bg-[#0d1117] ${className}`}>
      <svg
        viewBox={`0 0 ${GRID_WIDTH_PX} ${GRID_PX}`}
        className="h-full w-full"
        preserveAspectRatio="xMidYMid meet"
        role="group"
        aria-label="Live 2D warehouse map with autonomous robots"
      >
        <defs>
          <pattern id={floorId} width={CELL_PX * 2} height={CELL_PX * 2} patternUnits="userSpaceOnUse">
            <rect width={CELL_PX * 2} height={CELL_PX * 2} fill="#0d151f" />
            <path d={`M ${CELL_PX * 2} 0 L 0 0 0 ${CELL_PX * 2}`} fill="none" stroke="#172332" strokeWidth="1" />
          </pattern>
        </defs>

        {/* Floor + generous interior margin */}
        <rect x={0} y={0} width={GRID_WIDTH_PX} height={GRID_PX} fill={`url(#${floorId})`} />
        <rect x={20} y={20} width={GRID_WIDTH_PX - 40} height={GRID_PX - 40} rx={8} fill="none" stroke="#526174" strokeWidth={3} />

        {/* Clear circulation aisles */}
        <g opacity={0.72}>
          <rect x={CELL_PX} y={13 * CELL_PX} width={GRID_WIDTH_PX - 2 * CELL_PX} height={3 * CELL_PX} fill="#132131" />
           {[7, 14, 21, 28, 35].map((col) => (
            <rect key={col} x={col * CELL_PX} y={CELL_PX} width={2 * CELL_PX} height={GRID_PX - 2 * CELL_PX} fill="#132131" />
          ))}
        </g>

        {/* Storage racks with shelves */}
        {RACK_BLOCKS.map(({ id, rect }, index) => {
          const box = rectPx(rect)
          const shelfCount = 4
          return (
            <g key={`${id}-${index}`}>
              <rect
                x={box.x + 4}
                y={box.y + 4}
                width={box.width - 8}
                height={box.height - 8}
                rx={4}
                fill="#28384d"
                stroke="#64748b"
                strokeWidth={1.2}
                strokeOpacity={0.8}
              />
              {Array.from({ length: shelfCount }).map((_, shelf) => {
                const y = box.y + 4 + ((shelf + 1) * (box.height - 8)) / (shelfCount + 1)
                return (
                  <line
                    key={shelf}
                    x1={box.x + 8}
                    y1={y}
                    x2={box.x + box.width - 8}
                    y2={y}
                    stroke="#9fb0c4"
                    strokeWidth={1}
                    opacity={0.2}
                  />
                )
              })}
              <text
                x={box.x + box.width / 2}
                y={box.y + box.height / 2}
                textAnchor="middle"
                dominantBaseline="middle"
                fontSize={compact ? 11 : 14}
                fontWeight={700}
                fill="#d5deea"
                opacity={0.62}
                letterSpacing={1.5}
              >
                {id}
              </text>
            </g>
          )
        })}

        {/* Steel support columns */}
        {SUPPORT_COLUMNS.map(({ row, col }) => {
          const { sx, sy } = cellToSvg(row, col)
          return <rect key={`${row}-${col}`} x={sx - 6} y={sy - 6} width={12} height={12} rx={2} fill="#475569" stroke="#94a3b8" strokeWidth={1} opacity={0.7} />
        })}

        {/* Visual zones from the backend grid definition */}
        {LAYOUT_ZONES.map((zone) => {
          const box = rectPx(zone)
          const style = ZONE_STYLE[zone.kind]
          const label = zone.labelRow != null && zone.labelCol != null ? cellToSvg(zone.labelRow, zone.labelCol) : null
          const showZoneLabel = zone.id !== "PACKING-ZONE" && zone.id !== "DISPATCH-ZONE"
          return (
            <g key={zone.id} opacity={zone.subtle ? 0.7 : 1}>
              <rect
                x={box.x + 2}
                y={box.y + 2}
                width={box.width - 4}
                height={box.height - 4}
                rx={zone.rowMax === zone.rowMin ? 8 : 4}
                fill={style.fill}
                stroke={style.stroke}
                strokeWidth={1.4}
                strokeDasharray={zone.kind === "restricted" || zone.kind === "buffer" ? "6 5" : undefined}
              />
              {label && showZoneLabel && (
                <text
                  x={label.sx}
                  y={label.sy}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fontSize={compact ? 10 : 12}
                  fontWeight={600}
                  fill={style.text}
                  opacity={0.9}
                >
                  {zone.label}
                </text>
              )}
            </g>
          )
        })}

        {/* Charging piles */}
        {CHARGING_STATIONS.map((station) => {
          const { sx, sy } = cellToSvg(station.row, station.col)
          return (
            <g key={station.id}>
              <rect x={sx - 10} y={sy - 10} width={20} height={20} rx={3} fill="rgba(168,85,247,0.25)" stroke="#a855f7" strokeWidth={1.5} />
              <path d={`M ${sx - 2} ${sy - 6} L ${sx - 5} ${sy + 1} L ${sx} ${sy + 1} L ${sx - 1} ${sy + 6} L ${sx + 5} ${sy - 2} L ${sx} ${sy - 2} Z`} fill="#e9d5ff" />
            </g>
          )
        })}

        {/* Clickable delivery destinations supplied by /api/locations */}
        {pickupLocations.map((location) => {
          // Inventory rows/cols are the navigable aisle pickup cells used by
          // routing. Render the marker over the physical rack instead of at
          // the staging/aisle cell, so every rack has one obvious marker.
          const rack = RACK_BLOCKS.find(({ id }) => `RACK-${id}` === location.rack_id)
          const markerCell = rack
            ? {
                row: (rack.rect.rowMin + rack.rect.rowMax) / 2,
                col: (rack.rect.colMin + rack.rect.colMax) / 2,
              }
            : { row: location.row, col: location.col }
          const { sx, sy } = cellToSvg(markerCell.row, markerCell.col)
          const active = activePickup?.row === location.row && activePickup?.col === location.col
          const mapLabel = (location.short_label || location.label).replace(/^Storage Rack\s+/i, "")
          return (
            <g key={`pickup-${location.location_id || location.label}`} tabIndex={onPickPickup ? 0 : undefined} role={onPickPickup ? "button" : undefined} aria-pressed={onPickPickup ? active : undefined} aria-label={`Select pickup ${location.label}`} onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault()
                onPickPickup?.(location)
              }
            }} onClick={() => onPickPickup?.(location)} className="cursor-pointer hover:brightness-150 focus-visible:brightness-150">
              <title>{location.label}</title>
              <circle cx={sx} cy={sy} r={markerSize} fill={active ? "rgba(251,191,36,0.45)" : "rgba(251,191,36,0.16)"} stroke="#fbbf24" strokeWidth={active ? 3 : 1.5} />
              <path d={`M ${sx - 5} ${sy} L ${sx} ${sy - 5} L ${sx + 5} ${sy} L ${sx} ${sy + 5} Z`} fill="#fde68a" />
              <text x={sx} y={sy - markerSize - 5} textAnchor="middle" fontSize={compact ? 9 : 11} fontWeight={700} fill="#fde68a" style={{ paintOrder: "stroke", stroke: "#0d1117", strokeWidth: 3 }}>
                {mapLabel}
              </text>
            </g>
          )
        })}

        {/* Clickable delivery destinations supplied by /api/locations */}
        {destinations.map((destination) => {
          const { sx, sy } = cellToSvg(destination.row, destination.col)
          const isActive = activeDestination?.row === destination.row && activeDestination?.col === destination.col
          return (
            <g
              key={destination.zone_id || destination.label}
              onClick={() => onPickDestination?.(destination)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault()
                  onPickDestination?.(destination)
                }
              }}
              tabIndex={onPickDestination ? 0 : undefined}
              role={onPickDestination ? "button" : undefined}
              aria-label={`Select destination ${destination.label}`}
              aria-pressed={onPickDestination ? isActive : undefined}
              className="cursor-pointer hover:brightness-150 focus-visible:brightness-150"
            >
              <title>{destination.label}</title>
              <circle cx={sx} cy={sy} r={markerSize} fill={isActive ? "rgba(0,212,255,0.45)" : "rgba(0,212,255,0.14)"} stroke="#00d4ff" strokeWidth={isActive ? 3 : 1.5} />
              <circle cx={sx} cy={sy} r={3} fill="#67e8f9" />
              {destination.label !== "PACKING-ZONE" && destination.label !== "DISPATCH-ZONE" && <text
                x={sx}
                y={sy - markerSize - 5}
                textAnchor="middle"
                fontSize={compact ? 9 : 11}
                fontWeight={700}
                fill={isActive ? "#a5f3fc" : "#67e8f9"}
                style={{ paintOrder: "stroke", stroke: "#0d1117", strokeWidth: 3 }}
              >
                {destination.zone_id?.replace("DELIVERY-ZONE-", "DZ-") || destination.label}
              </text>}
            </g>
          )
        })}

        {/* Active destination from the delivery form */}
        {activeDestination && (() => {
          const { sx, sy } = cellToSvg(activeDestination.row, activeDestination.col)
          return (
            <g pointerEvents="none">
              <circle cx={sx} cy={sy} r={markerSize + 4} fill="none" stroke="#fbbf24" strokeWidth={2.5} strokeDasharray="5 4" />
              <text x={sx} y={sy + markerSize + 18} textAnchor="middle" fontSize={compact ? 10 : 12} fontWeight={700} fill="#fbbf24" style={{ paintOrder: "stroke", stroke: "#0d1117", strokeWidth: 3 }}>
                {activeDestination.label}
              </text>
            </g>
          )
        })()}
        {activePickup && (() => {
          const { sx, sy } = cellToSvg(activePickup.row, activePickup.col)
          return <circle cx={sx} cy={sy} r={markerSize + 5} fill="none" stroke="#fbbf24" strokeWidth={2.5} strokeDasharray="5 4" pointerEvents="none" />
        })()}

        {/* Navigation routes (real backend paths) */}
        {robotNodes.map(({ robot, color, isSelected, points }) => {
          if (!showPaths && !isSelected) return null
          if (points.length < 2) return null
          return (
            <polyline
              key={`route-${robot.robot_id}`}
              points={points.map((p) => `${p.sx},${p.sy}`).join(" ")}
              fill="none"
              stroke={color}
              strokeWidth={isSelected ? 3 : 1.75}
              strokeOpacity={isSelected ? 0.95 : 0.4}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray={isSelected ? undefined : "7 5"}
              pointerEvents="none"
            />
          )
        })}

        {/* Robots */}
        {robotNodes.map(({ robot, sx, sy, color, accent, angle, isSelected }) => (
          <g
            key={robot.robot_id}
            transform={`translate(${sx} ${sy})`}
            style={{ transition: "transform 320ms linear", cursor: "pointer" }}
            onClick={() => pickRobot(robot.robot_id)}
          >
            {isSelected && <circle r={compact ? 24 : 30} fill={color} opacity={0.16} />}
            {(robot.state === "WAITING" || robot.state === "FAILED" || robot.state === "OFFLINE") && (
              <circle r={compact ? 22 : 27} fill="none" stroke={accent} strokeWidth={2} strokeDasharray="4 4" opacity={0.85} />
            )}
            <circle r={compact ? 13 : 16} fill={color} opacity={0.22} />
            <circle r={compact ? 9 : 11} fill={color} stroke="#0d1117" strokeWidth={2} />
            <g transform={`rotate(${angle})`}>
              <path d="M 0 -16 L 5 -7 L -5 -7 Z" fill={color} stroke="#0d1117" strokeWidth={1.5} />
            </g>
            <circle r={2.4} fill="#0d1117" />
            {robot.state === "FAILED" || robot.state === "OFFLINE" ? (
              <g stroke="#fecaca" strokeWidth={2}>
                <line x1={-5} y1={-5} x2={5} y2={5} />
                <line x1={5} y1={-5} x2={-5} y2={5} />
              </g>
            ) : null}
            {showLabels && (
              <text
                x={0}
                y={compact ? 25 : 30}
                textAnchor="middle"
                fontSize={compact ? 10 : 12}
                fontWeight={700}
                fill="#e2e8f0"
                style={{ paintOrder: "stroke", stroke: "#0d1117", strokeWidth: 3 }}
              >
                {robot.robot_id}
              </text>
            )}
          </g>
        ))}
      </svg>

      {/* Orientation legend */}
      {showLegend && (
        <div className="pointer-events-none absolute bottom-2 left-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded border border-steel/40 bg-graphite/85 px-2.5 py-1.5 text-[9px] text-gray-400 backdrop-blur">
          <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm" style={{ background: "#334155" }} /> Rack</span>
          <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm" style={{ background: "rgba(16,185,129,0.6)" }} /> Pickup</span>
          <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm" style={{ background: "rgba(0,212,255,0.6)" }} /> Delivery</span>
          <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm" style={{ background: "rgba(168,85,247,0.6)" }} /> Charging</span>
          <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm" style={{ background: "rgba(239,68,68,0.6)" }} /> Restricted</span>
        </div>
      )}

      {/* Live map counters */}
      <div className="pointer-events-none absolute right-2 top-2 flex items-center gap-2 rounded border border-steel/40 bg-graphite/85 px-2.5 py-1.5 text-[10px] text-gray-400 backdrop-blur">
        <span className="font-mono text-gray-200">{robots.length}/5</span> robots
        {waiting > 0 && <span className="text-amber-400">{waiting} waiting</span>}
        {failed > 0 && <span className="text-rose-400">{failed} failed</span>}
      </div>

      {robots.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="rounded-lg border border-steel/40 bg-graphite/90 px-4 py-2 text-xs text-gray-400">
            Waiting for live robot telemetry…
          </div>
        </div>
      )}
    </div>
  )
}

export function RobotTelemetry({ robot }: { robot: Robot }) {
  const direction = robot.direction || "—"
  const speed = (robot.actual_speed ?? robot.speed ?? 0).toFixed(2)
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
      <span className="text-gray-500">Position</span>
      <span className="font-mono text-gray-300 text-right">R{robot.row} · C{robot.col}</span>
      <span className="text-gray-500">World</span>
      <span className="font-mono text-gray-300 text-right">{robot.x.toFixed(1)}, {robot.z.toFixed(1)}</span>
      <span className="text-gray-500">Heading</span>
      <span className="font-mono text-gray-300 text-right">{direction}</span>
      <span className="text-gray-500">Speed</span>
      <span className="font-mono text-gray-300 text-right">{speed}</span>
      <span className="text-gray-500">Battery</span>
      <span className="font-mono text-gray-300 text-right">{robot.battery.toFixed(1)}%</span>
      <span className="text-gray-500">State</span>
      <span className="font-mono text-right" style={{ color: stateAccent(robot.state) }}>{robot.state}</span>
    </div>
  )
}
