import { useEffect, useState } from "react"
import { useSimStore } from "@/store/simulation"
import { useNavigate } from "react-router-dom"
import { listRobots, getDashboardStats } from "@/services/api"
import { Panel, SectionTitle, Divider, StatCard, Btn, Badge, StatRow } from "@/components/ui"
import { Bot, Activity, Battery, MapPin, Clock, AlertCircle, Wifi, Package, RefreshCw } from "lucide-react"

export default function FleetPage() {
  const { robots, selectedRobot, setSelectedRobot } = useSimStore()
  const navigate = useNavigate()
  const [stats, setStats] = useState<any>(null)

  useEffect(() => {
    getDashboardStats().then(setStats).catch(() => {})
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
          <Btn onClick={() => listRobots().then(() => {})} variant="ghost" icon={<RefreshCw size={16} />}>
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
  const robot = (window as any).__ROBOT_CACHE__ || null
  return (
    <Panel className="p-5">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <Activity size={20} className="text-cyan-400" />
          <span className="font-bold text-white">Robot Detail — {robotId}</span>
        </div>
        <Btn onClick={onClose} size="small" variant="ghost">Close</Btn>
      </div>
      <div className="text-sm text-gray-400">Live monitoring panel. Click a robot row above to load detailed telemetry.</div>
    </Panel>
  )
}
