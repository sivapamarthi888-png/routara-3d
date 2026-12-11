/**
 * Static top-down warehouse layout, mirrored from the backend navigation grid
 * (backend/app/simulation/grid.py). Only the fixed building geometry lives
 * here — robot positions, routes, zones and telemetry always come from the
 * live backend feed.
 */

export const GRID_ROWS = 30
export const GRID_COLS = 30
export const CELL_PX = 40
export const GRID_PX = GRID_ROWS * CELL_PX
export const WORLD_MIN = -30
export const WORLD_MAX = 30

export type ZoneKind = "pickup" | "delivery" | "charging" | "loading" | "restricted" | "staging"

export interface LayoutRect {
  rowMin: number
  rowMax: number
  colMin: number
  colMax: number
}

export interface LayoutZone extends LayoutRect {
  id: string
  label: string
  kind: ZoneKind
  /** Label anchor in grid cells (defaults to the rect centre). */
  labelRow?: number
  labelCol?: number
  /** Layout zones are drawn for orientation only; real clickable targets come
   *  from GET /api/locations. */
  subtle?: boolean
}

/** Convert backend world coordinates into SVG pixels. */
export function worldToSvg(x: number, z: number): { sx: number; sy: number } {
  const span = WORLD_MAX - WORLD_MIN
  return {
    sx: ((x - WORLD_MIN) / span) * GRID_PX,
    sy: ((z - WORLD_MIN) / span) * GRID_PX,
  }
}

/** Convert a backend grid cell into SVG pixels (cell centre). */
export function cellToSvg(row: number, col: number): { sx: number; sy: number } {
  return { sx: (col + 0.5) * CELL_PX, sy: (row + 0.5) * CELL_PX }
}

export function rectPx(rect: LayoutRect) {
  return {
    x: rect.colMin * CELL_PX,
    y: rect.rowMin * CELL_PX,
    width: (rect.colMax - rect.colMin + 1) * CELL_PX,
    height: (rect.rowMax - rect.rowMin + 1) * CELL_PX,
  }
}

/** Four rack blocks, split by the horizontal cross-aisle (rows 13-15). */
export const RACK_BLOCKS: Array<{ id: string; rect: LayoutRect }> = [
  { id: "RACK-A", rect: { rowMin: 4, rowMax: 12, colMin: 2, colMax: 6 } },
  { id: "RACK-A", rect: { rowMin: 16, rowMax: 24, colMin: 2, colMax: 6 } },
  { id: "RACK-B", rect: { rowMin: 4, rowMax: 12, colMin: 9, colMax: 13 } },
  { id: "RACK-B", rect: { rowMin: 16, rowMax: 24, colMin: 9, colMax: 13 } },
  { id: "RACK-C", rect: { rowMin: 4, rowMax: 12, colMin: 16, colMax: 20 } },
  { id: "RACK-C", rect: { rowMin: 16, rowMax: 24, colMin: 16, colMax: 20 } },
  { id: "RACK-D", rect: { rowMin: 4, rowMax: 12, colMin: 23, colMax: 27 } },
  { id: "RACK-D", rect: { rowMin: 16, rowMax: 24, colMin: 23, colMax: 27 } },
]

/** Steel support columns in the vertical aisles. */
export const SUPPORT_COLUMNS: Array<{ row: number; col: number }> = [6, 12, 18].flatMap((row) =>
  [7, 14, 21].map((col) => ({ row, col }))
)

/** Visual zone rectangles from the backend grid definition. */
export const LAYOUT_ZONES: LayoutZone[] = [
  { id: "PICKUP-ZONE", label: "Pickup / Staging", kind: "staging", rowMin: 26, rowMax: 28, colMin: 2, colMax: 27, labelRow: 26, labelCol: 9, subtle: true },
  { id: "PACKING-ZONE", label: "Packing", kind: "pickup", rowMin: 26, rowMax: 28, colMin: 2, colMax: 7, labelRow: 28, labelCol: 4 },
  { id: "DISPATCH-ZONE", label: "Dispatch", kind: "delivery", rowMin: 26, rowMax: 28, colMin: 23, colMax: 28, labelRow: 28, labelCol: 25 },
  { id: "CHARGING-ZONE", label: "Charging", kind: "charging", rowMin: 27, rowMax: 28, colMin: 12, colMax: 15, labelRow: 27, labelCol: 13 },
  { id: "DELIVERY-ZONE-01", label: "DZ-01", kind: "delivery", rowMin: 2, rowMax: 2, colMin: 4, colMax: 6, labelRow: 1, labelCol: 5 },
  { id: "DELIVERY-ZONE-02", label: "DZ-02", kind: "delivery", rowMin: 2, rowMax: 2, colMin: 10, colMax: 12, labelRow: 1, labelCol: 11 },
  { id: "DELIVERY-ZONE-03", label: "DZ-03", kind: "delivery", rowMin: 2, rowMax: 2, colMin: 17, colMax: 19, labelRow: 1, labelCol: 18 },
  { id: "DELIVERY-ZONE-04", label: "DZ-04", kind: "delivery", rowMin: 2, rowMax: 2, colMin: 24, colMax: 26, labelRow: 1, labelCol: 25 },
  { id: "LOADING-DOCK-01", label: "Loading dock", kind: "loading", rowMin: 12, rowMax: 17, colMin: 0, colMax: 2, labelRow: 14, labelCol: 1 },
  { id: "LOADING-DOCK-02", label: "Loading dock", kind: "loading", rowMin: 12, rowMax: 17, colMin: 27, colMax: 29, labelRow: 14, labelCol: 28 },
  { id: "RESTRICTED-HV", label: "High voltage", kind: "restricted", rowMin: 2, rowMax: 4, colMin: 2, colMax: 4 },
]

export const CHARGING_STATIONS: Array<{ id: string; row: number; col: number }> = [
  { id: "CS-01", row: 27, col: 13 },
  { id: "CS-02", row: 27, col: 14 },
]

export const ZONE_STYLE: Record<ZoneKind, { fill: string; stroke: string; text: string }> = {
  pickup: { fill: "rgba(16,185,129,0.10)", stroke: "rgba(16,185,129,0.45)", text: "#34d399" },
  delivery: { fill: "rgba(0,212,255,0.10)", stroke: "rgba(0,212,255,0.45)", text: "#22d3ee" },
  charging: { fill: "rgba(168,85,247,0.12)", stroke: "rgba(168,85,247,0.50)", text: "#c084fc" },
  loading: { fill: "rgba(148,163,184,0.10)", stroke: "rgba(148,163,184,0.35)", text: "#94a3b8" },
  restricted: { fill: "rgba(239,68,68,0.12)", stroke: "rgba(239,68,68,0.45)", text: "#f87171" },
  staging: { fill: "rgba(245,158,11,0.06)", stroke: "rgba(245,158,11,0.28)", text: "#fbbf24" },
}

const DIRECTION_ANGLE: Record<string, number> = {
  N: 0,
  NE: 45,
  E: 90,
  SE: 135,
  S: 180,
  SW: 225,
  W: 270,
  NW: 315,
}

export function directionAngle(direction?: string | null): number {
  return DIRECTION_ANGLE[(direction || "").toUpperCase()] ?? 0
}

export function stateAccent(state: string): string {
  if (state === "FAILED" || state === "OFFLINE") return "#ef4444"
  if (state === "WAITING") return "#f59e0b"
  if (state === "CHARGING") return "#a855f7"
  if (state === "IDLE") return "#10b981"
  return "#00d4ff"
}
