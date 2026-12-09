import { useEffect, useState } from "react"
import { useSimStore } from "@/store/simulation"
import { useNavigate } from "react-router-dom"
import { listRobots, getDashboardStats, simState } from "@/services/api"
import { Panel, SectionTitle, Divider, StatCard, Btn, Badge, StatRow } from "@/components/ui"
import { Bot, Activity, Battery, MapPin, Clock, AlertCircle, Wifi, Package, RefreshCw } from "lucide-react"

export default function FleetPage() {
  const { robots, selectedRobot, setSelectedRobot, setState } = useSimStore()
  const navigate = useNavigate()
  const [stats, setStats] = useState<any>(null)

  const refresh = () => {
    getDashboardStats().then(setStats).catch(() => {})
    simState().then(setState).catch(() => {})
  }

  useEffect(() => {
    refresh()
  }, [])

  const robotCardColor = (state: string) => {
    switch (state) {
      case "IDLE": return "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
      case "MOVING_TO_PICKUP":
      case "MOVING_TO_DELIVERY":
      case "DELIVERING":
      case "PICKING": return "bg-cyan-500/20 text-cyan-400 border border-cyan-500/30"
      case "WAITING": return "bg-amber-500/20 text-amber-400 border border-amber-500/30"
      case "CHARGING": return "bg-purple-500/20 text-purple-400 border border-purple-500/30"
      case "FAILED":
      case "OFFLINE": return "bg-rose-600/20 text-rose-400 border border-rose-600/30"
      default: return "bg-gray-500/20 text-gray-400 border border-gray-500/30"
    }
  }

  return (
    <div className="h-full w-full overflow-y-auto p-6">
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-white mb-1">Fleet Management</h1>
          <p className="text-sm text-gray-400">Autonomous Mobile Robot fleet — real-time monitoring</p>
        </div>
        <div className="flex gap-2">
          <Btn onClick={refresh} variant="ghost" icon={<RefreshCw size={16} />}>
            Refresh
          </Btn>
        </div>
      </div>

      {stats && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          <StatCard title="Total Robots" value={stats.total_robots} color="cyan" />
          <StatCard title="Active" value={stats.active_robots} color="cyan" />
          <StatCard title="Idle" value={stats.idle_robots} color="emerald" />
          <StatCard title="Failed / Offline" value={stats.failed_robots} color="rose" />
          <StatCard title="Avg Battery" value={`${stats.average_battery}%`} color="amber" trend={stats.average_battery > 50 ? "up" : "down"} />
          <StatCard title="Active Tasks" value={stats.active_tasks} color="cyan" />
          <StatCard title="Completed" value={stats.completed_tasks} color="emerald" />
          <StatCard title="Pending" value={stats.pending_tasks} color="amber" />
        </div>
      )}

      <Divider label="Robots" />
      <div className="grid gap-3">
        {robots.map((r) => (
          <Panel key={r.robot_id} className="p-4 cursor-pointer group hover:border-cyan-500/50 transition-colors" onClick={() => setSelectedRobot(r.robot_id)}>
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-black/40 flex items-center justify-center text-cyan-400 font-bold border border-cyan-500/30">
                  <Bot size={24} />
                </div>
                <div>
                  <div className="font-bold text-white">{r.robot_id}</div>
                  <div className="text-xs text-gray-400">{r.name}</div>
                </div>
              </div>
              <div className="flex items-center gap-4 text-xs">
                <StatRow label="State" value={r.state} color={r.state === "IDLE" ? "emerald" : r.state.includes("FAILED") || r.state === "OFFLINE" ? "rose" : "cyan"} />
                <StatRow label="Battery" value={`${r.battery.toFixed(0)}%`} color={r.battery < 25 ? "rose" : "amber"} />
                <StatRow label="Task" value={r.current_task_id || "—"} color="gray" />
                <StatRow label="Dist." value={`${r.distance_travelled.toFixed(1)}m`} color="gray" />
              </div>
            </div>
            <div className="mt-3 flex items-center gap-2">
              <Badge className={robotCardColor(r.state)}>{r.state}</Badge>
              <Badge className={`border-transparent px-2 ${r.communication_status === "online" ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30" : "bg-rose-600/20 text-rose-400 border border-rose-600/30"}`}>
                {r.communication_status.toUpperCase()}
              </Badge>
              <Badge className={`border-transparent ${r.health === "healthy" ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30" : "bg-rose-600/20 text-rose-400 border border-rose-600/30"}`}>
                {r.health.toUpperCase()}
              </Badge>
            </div>
            {r.current_task_id && (
              <div className="mt-2 text-xs text-gray-400 font-mono">
                Cargo: {r.cargo_id || "—"} · Qty: {r.cargo_quantity} · Dest: {r.delivery_label || "—"}
              </div>
            )}
          </Panel>
        ))}
      </div>

      {selectedRobot && (
        <div className="mt-6">
          <RobotMonitor robotId={selectedRobot} onClose={() => setSelectedRobot(null)} />
        </div>
      )}
    </div>
  )
}

function RobotMonitor({ robotId, onClose }: { robotId: string; onClose: () => void }) {
  const robot = useSimStore((s) => s.robots.find((r) => r.robot_id === robotId))
  if (!robot) {
    return (
      <Panel className="p-5">
        <div className="flex items-center justify-between">
          <span className="font-bold text-white">Robot Detail — {robotId}</span>
          <Btn onClick={onClose} size="small" variant="ghost">Close</Btn>
        </div>
        <div className="text-sm text-gray-400 mt-2">No telemetry for this robot yet.</div>
      </Panel>
    )
  }

  const route = robot.route || []
  const progress = route.length > 1 ? Math.min(100, (robot.route_index / (route.length - 1)) * 100) : 0
  return (
    <Panel className="p-5">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <Activity size={20} className="text-cyan-400" />
          <div>
            <div className="font-bold text-white">Robot Detail — {robot.robot_id}</div>
            <div className="text-xs text-gray-500">{robot.name}</div>
          </div>
        </div>
        <Btn onClick={onClose} size="small" variant="ghost">Close</Btn>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
        <InfoTile label="State" value={robot.state} />
        <InfoTile label="Battery" value={`${robot.battery.toFixed(1)}%`} />
        <InfoTile label="Grid cell" value={`R${robot.row} C${robot.col}`} />
        <InfoTile label="Distance" value={`${robot.distance_travelled.toFixed(1)} m`} />
        <InfoTile label="Current task" value={robot.current_task_id || "—"} />
        <InfoTile label="Cargo" value={robot.cargo_id || "—"} />
        <InfoTile label="Destination" value={robot.delivery_label || "—"} />
        <InfoTile label="Comms" value={robot.communication_status} />
        <InfoTile label="Health" value={robot.health} />
        <InfoTile label="Completed" value={String(robot.tasks_completed)} />
        <InfoTile label="Failures" value={String(robot.failures)} />
        <InfoTile label="Energy" value={`${robot.total_energy_consumed.toFixed(2)} kWh`} />
      </div>

      <div className="mb-4">
        <div className="flex justify-between text-[10px] text-gray-500 uppercase tracking-wider mb-1">
          <span>Route progress</span>
          <span>{route.length ? `${Math.min(robot.route_index + 1, route.length)} / ${route.length}` : "idle"}</span>
        </div>
        <div className="h-2 rounded bg-steel/30 overflow-hidden">
          <div className="h-full bg-cyan-500 transition-all" style={{ width: `${progress}%` }} />
        </div>
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        <div>
          <div className="text-[10px] text-gray-500 uppercase tracking-wider mb-1">Battery</div>
          <div className="h-3 rounded bg-steel/30 overflow-hidden">
            <div
              className={`h-full ${robot.battery < 25 ? "bg-rose-500" : robot.battery < 55 ? "bg-amber-500" : "bg-emerald-500"}`}
              style={{ width: `${robot.battery}%` }}
            />
          </div>
          <div className="mt-3 text-[10px] text-gray-500 uppercase tracking-wider mb-1">Recent activity</div>
          <div className="max-h-40 overflow-y-auto rounded border border-steel/30 bg-black/30 p-2 font-mono text-[10px] text-gray-400 space-y-1">
            {(robot.activity_timeline || []).slice(-12).reverse().map((line, i) => (
              <div key={i}>{line}</div>
            ))}
            {(!robot.activity_timeline || robot.activity_timeline.length === 0) && <div>No activity yet.</div>}
          </div>
        </div>
        <div>
          <div className="text-[10px] text-gray-500 uppercase tracking-wider mb-1">Next waypoints</div>
          <div className="max-h-[196px] overflow-y-auto rounded border border-steel/30 bg-black/30 p-2 font-mono text-[10px] text-gray-400 space-y-1">
            {route.slice(robot.route_index, robot.route_index + 14).map((wp, i) => (
              <div key={i} className={i === 0 ? "text-cyan-400" : ""}>
                t{wp.t} → R{wp.row} C{wp.col} ({wp.x.toFixed(1)}, {wp.z.toFixed(1)})
              </div>
            ))}
            {route.length === 0 && <div>No active route.</div>}
          </div>
        </div>
      </div>
    </Panel>
  )
}

function InfoTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-steel/30 bg-black/30 p-2">
      <div className="text-[10px] text-gray-500 uppercase tracking-wider">{label}</div>
      <div className="text-sm font-semibold text-gray-200 font-mono truncate" title={value}>{value}</div>
    </div>
  )
}
