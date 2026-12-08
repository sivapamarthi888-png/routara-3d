import { useEffect, useState } from "react"
import { useSimStore } from "@/store/simulation"
import { getDashboardStats, listRobots, listTasks, listInventory, getLogs } from "@/services/api"
import { StatCard, Panel, SectionTitle, Divider, Btn, Badge } from "@/components/ui"
import { LayoutDashboard, Bot, Truck, Package, Activity, AlertCircle, Battery, RefreshCw } from "lucide-react"

export default function OverviewPage() {
  const { setStats, robots, tasks, setSpeed, simSpeed } = useSimStore()
  const [stats, setLocalStats] = useState<any>(null)
  const [recentLogs, setRecentLogs] = useState<any[]>([])

  useEffect(() => {
    getDashboardStats().then((s) => { setLocalStats(s); setStats(s) }).catch(() => {})
    listRobots().catch(() => {})
    listTasks().catch(() => {})
    getLogs(10).then(setRecentLogs).catch(() => {})
  }, [setStats])

  if (!stats) return <div className="h-full flex items-center justify-center text-gray-500">Loading...</div>

  return (
    <div className="h-full w-full overflow-y-auto p-6">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-white">Overview</h1>
        <p className="text-sm text-gray-400">Real-time warehouse operations dashboard</p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <StatCard title="Total Robots" value={stats.total_robots} color="cyan" />
        <StatCard title="Active Robots" value={stats.active_robots} color="cyan" />
        <StatCard title="Idle Robots" value={stats.idle_robots} color="emerald" />
        <StatCard title="Failed / Offline" value={stats.failed_robots} color="rose" />
        <StatCard title="Active Tasks" value={stats.active_tasks} color="cyan" />
        <StatCard title="Completed" value={stats.completed_tasks} color="emerald" trend="up" />
        <StatCard title="Pending" value={stats.pending_tasks} color="amber" />
        <StatCard title="Avg Battery" value={`${stats.average_battery}%`} color="amber" />
      </div>

      <div className="grid lg:grid-cols-3 gap-6">
        <Panel className="lg:col-span-2 p-5">
          <SectionTitle>Fleet State</SectionTitle>
          <div className="grid grid-cols-5 gap-2 mb-4">
            {[
              { label: "Idle", key: "IDLE", color: "emerald" },
              { label: "Moving", key: "MOVING", color: "cyan" },
              { label: "Delivering", key: "DELIVERING", color: "cyan" },
              { label: "Waiting", key: "WAITING", color: "amber" },
              { label: "Charging", key: "CHARGING", color: "purple" },
              { label: "Failed", key: "FAILED", color: "rose" },
            ].map((s) => (
              <div key={s.label} className="flex items-center justify-between p-2 rounded bg-black/30 border border-steel/30">
                <span className="text-xs text-gray-400">{s.label}</span>
                <Badge className={`border-transparent ${s.color === "emerald" ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30" : s.color === "cyan" ? "bg-cyan-500/20 text-cyan-400 border border-cyan-500/30" : s.color === "amber" ? "bg-amber-500/20 text-amber-400 border border-amber-500/30" : s.color === "purple" ? "bg-purple-500/20 text-purple-400 border border-purple-500/30" : "bg-rose-600/20 text-rose-400 border border-rose-600/30"}`}>
                  {robots.filter((r) => r.state.startsWith(s.key)).length}
                </Badge>
              </div>
            ))}
          </div>
          <div className="flex items-center gap-3">
            <Btn onClick={() => setSpeed(1)} size="small" variant={simSpeed === 1 ? "primary" : "ghost"}>1x</Btn>
            <Btn onClick={() => setSpeed(2)} size="small" variant={simSpeed === 2 ? "primary" : "ghost"}>2x</Btn>
            <Btn onClick={() => setSpeed(4)} size="small" variant={simSpeed === 4 ? "primary" : "ghost"}>4x</Btn>
            <Btn variant="ghost" size="small" icon={<RefreshCw size={16} />} />
          </div>
        </Panel>

        <Panel className="p-5">
          <SectionTitle>System Health</SectionTitle>
          <div className="space-y-4">
            <div className="flex items-center justify-between p-3 rounded bg-black/30 border border-steel/30">
              <span className="text-sm text-gray-300">Backend API</span>
              <Badge className="bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">Online</Badge>
            </div>
            <div className="flex items-center justify-between p-3 rounded bg-black/30 border border-steel/30">
              <span className="text-sm text-gray-300">WebSocket</span>
              <Badge className="bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">Connected</Badge>
            </div>
            <div className="flex items-center justify-between p-3 rounded bg-black/30 border border-steel/30">
              <span className="text-sm text-gray-300">Simulation Mode</span>
              <Badge className="bg-cyan-500/20 text-cyan-400 border border-cyan-500/30">Decentralized</Badge>
            </div>
            <div className="flex items-center justify-between p-3 rounded bg-black/30 border border-steel/30">
              <span className="text-sm text-gray-300">Traffic</span>
              <Badge className="bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">Normal</Badge>
            </div>
          </div>
          <Divider label="Recent Events" />
          <div className="space-y-2 max-h-60 overflow-y-auto">
            {recentLogs.length > 0 ? (
              recentLogs.map((l) => (
                <div key={l.id} className="flex items-center gap-2 text-xs">
                  <span className="w-8 font-mono text-gray-500">{new Date(l.timestamp).toLocaleTimeString()}</span>
                  <span className="text-gray-300">{l.description}</span>
                </div>
              ))
            ) : (
              <div className="text-xs text-gray-500">No events yet.</div>
            )}
          </div>
        </Panel>
      </div>
    </div>
  )
}
