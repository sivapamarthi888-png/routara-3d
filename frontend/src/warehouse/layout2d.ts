/**
 * Static top-down warehouse layout, mirrored from the backend navigation grid
 * (backend/app/simulation/grid.py). Only the fixed building geometry lives
 * here — robot positions, routes, zones and telemetry always come from the
 * live backend feed.
 */

export const GRID_ROWS = 30
export const GRID_COLS = 45
export const CELL_PX = 40
export const GRID_PX = GRID_ROWS * CELL_PX
export const GRID_WIDTH_PX = GRID_COLS * CELL_PX
export const WORLD_MIN = -45
export const WORLD_MAX = 45

export type ZoneKind = "pickup" | "delivery" | "charging" | "buffer" | "restricted" | "staging"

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
  return {
    sx: (x + GRID_COLS) * CELL_PX / 2,
    sy: (z + GRID_ROWS) * CELL_PX / 2,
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

/** Six rack blocks, split by the horizontal cross-aisle (rows 13-15). */
export const RACK_BLOCKS: Array<{ id: string; rect: LayoutRect }> = [
  { id: "A-01", rect: { rowMin: 4, rowMax: 12, colMin: 2, colMax: 6 } },
  { id: "A-02", rect: { rowMin: 16, rowMax: 24, colMin: 2, colMax: 6 } },
  { id: "B-01", rect: { rowMin: 4, rowMax: 12, colMin: 9, colMax: 13 } },
  { id: "B-02", rect: { rowMin: 16, rowMax: 24, colMin: 9, colMax: 13 } },
  { id: "C-01", rect: { rowMin: 4, rowMax: 12, colMin: 16, colMax: 20 } },
  { id: "C-02", rect: { rowMin: 16, rowMax: 24, colMin: 16, colMax: 20 } },
  { id: "D-01", rect: { rowMin: 4, rowMax: 12, colMin: 23, colMax: 27 } },
  { id: "D-02", rect: { rowMin: 16, rowMax: 24, colMin: 23, colMax: 27 } },
  { id: "E-01", rect: { rowMin: 4, rowMax: 12, colMin: 30, colMax: 34 } },
  { id: "E-02", rect: { rowMin: 16, rowMax: 24, colMin: 30, colMax: 34 } },
  { id: "F-01", rect: { rowMin: 4, rowMax: 12, colMin: 37, colMax: 41 } },
  { id: "F-02", rect: { rowMin: 16, rowMax: 24, colMin: 37, colMax: 41 } },
]

/** Steel support columns in the vertical aisles. */
export const SUPPORT_COLUMNS: Array<{ row: number; col: number }> = [6, 12, 18].flatMap((row) =>
  [7, 14, 21, 28, 35].map((col) => ({ row, col }))
)

/** Visual zone rectangles from the backend grid definition. */
export const LAYOUT_ZONES: LayoutZone[] = [
  { id: "PACKING-ZONE", label: "PACKING", kind: "pickup", rowMin: 26, rowMax: 28, colMin: 2, colMax: 7, labelRow: 25, labelCol: 4 },
  { id: "DISPATCH-ZONE", label: "DISPATCH", kind: "delivery", rowMin: 26, rowMax: 28, colMin: 23, colMax: 28, labelRow: 25, labelCol: 25 },
  { id: "CHARGING-ZONE", label: "CHARGING", kind: "charging", rowMin: 12, rowMax: 14, colMin: 19, colMax: 24, labelRow: 11, labelCol: 21 },
  { id: "BUFFER-LEFT", label: "LEFT BUFFER", kind: "buffer", rowMin: 13, rowMax: 15, colMin: 1, colMax: 2, labelRow: 14, labelCol: 1.5 },
  { id: "BUFFER-RIGHT", label: "RIGHT BUFFER", kind: "buffer", rowMin: 13, rowMax: 15, colMin: 42, colMax: 43, labelRow: 14, labelCol: 42.5 },
  { id: "RESTRICTED-HV", label: "RESTRICTED", kind: "restricted", rowMin: 2, rowMax: 4, colMin: 2, colMax: 4 },
]

export const CHARGING_STATIONS: Array<{ id: string; row: number; col: number }> = [
  { id: "CS-01", row: 13, col: 21 },
  { id: "CS-02", row: 13, col: 22 },
]

export const ZONE_STYLE: Record<ZoneKind, { fill: string; stroke: string; text: string }> = {
  pickup: { fill: "rgba(16,185,129,0.10)", stroke: "rgba(16,185,129,0.45)", text: "#34d399" },
  delivery: { fill: "rgba(0,212,255,0.10)", stroke: "rgba(0,212,255,0.45)", text: "#22d3ee" },
  charging: { fill: "rgba(168,85,247,0.12)", stroke: "rgba(168,85,247,0.50)", text: "#c084fc" },
  buffer: { fill: "rgba(245,158,11,0.12)", stroke: "rgba(245,158,11,0.50)", text: "#fbbf24" },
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
