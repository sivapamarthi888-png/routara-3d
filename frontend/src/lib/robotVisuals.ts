/**
 * Canonical robot identity colours (mirrors backend app/simulation/fleet.py).
 *
 * Both the 2D warehouse and the fleet dashboard read from this map, so a robot
 * always has the same identity colour in every view.
 */
export const ROBOT_COLORS: Record<string, string> = {
  "AMR-01": "#00d4ff", // Electric Blue
  "AMR-02": "#ff7a00", // Safety Orange
  "AMR-03": "#10b981", // Emerald Green
  "AMR-04": "#facc15", // Industrial Yellow
  "AMR-05": "#8b5cf6", // Violet
}

export const FLEET_IDS = ["AMR-01", "AMR-02", "AMR-03", "AMR-04", "AMR-05"]

export function robotColor(robot: { robot_id: string; color?: string | null }): string {
  return ROBOT_COLORS[robot.robot_id] || robot.color || "#00d4ff"
}

/** Status colour used for LEDs / badges, distinct from the identity colour. */
export function robotStatusColor(state: string): string {
  if (state === "FAILED" || state === "OFFLINE" || state === "COLLIDED") return "#ef4444"
  if (state === "WAITING") return "#f59e0b"
  if (state === "CHARGING") return "#a855f7"
  if (state === "IDLE") return "#10b981"
  return "#00d4ff"
}
