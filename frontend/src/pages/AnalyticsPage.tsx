import { useEffect, useState } from "react"
import { useSimStore } from "@/store/simulation"
import { getDashboardStats } from "@/services/api"
import { Panel, SectionTitle, Divider, StatCard, Badge } from "@/components/ui"
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell } from "recharts"
import { Activity, Bot, Truck, AlertCircle } from "lucide-react"

export default function AnalyticsPage() {
  const { stats } = useSimStore()
  const [s, setS] = useState<any>(null)

  useEffect(() => {
    getDashboardStats().then(setS).catch(() => {})
    if (stats) setS(stats)
  }, [stats])

  if (!s) return <div className="h-full flex items-center justify-center text-gray-500">Loading analytics...</div>

  const data = [
    { name: "Completed", value: s.completed_tasks },
    { name: "Active", value: s.active_tasks },
    { name: "Pending", value: s.pending_tasks },
  ]

  return (
    <div className="h-full w-full overflow-y-auto p-6">
      <h1 className="text-2xl font-bold text-white mb-6">Analytics & Reports</h1>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <StatCard title="Total Deliveries" value={s.completed_tasks + s.active_tasks + s.pending_tasks} color="cyan" />
        <StatCard title="Completed" value={s.completed_tasks} color="emerald" />
        <StatCard title="Pending" value={s.pending_tasks} color="amber" />
        <StatCard title="Avg Battery" value={`${s.average_battery}%`} color="amber" />
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <Panel className="p-5 lg:col-span-1">
          <SectionTitle>Task Status Distribution</SectionTitle>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={data}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  outerRadius={90}
                  fill="#8884d8"
                  label
                >
                  {data.map((entry, index) => (
                    <Cell key={`cell-${index}`} color={index === 0 ? "#00d4ff" : index === 1 ? "#10b981" : "#f59e0b"} />
                  ))}
                </Pie>
              </PieChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel className="p-5 lg:col-span-1">
          <SectionTitle>Fleet State</SectionTitle>
          <div className="space-y-3">
            {[["IDLE", s.idle_robots], ["MOVING", s.moving_robots], ["DELIVERING", s.delivering_robots], ["WAITING", s.waiting_robots], ["CHARGING", s.charging_robots], ["FAILED", s.failed_robots]].map(([k, v]) => (
              <div key={k} className="flex items-center justify-between p-2 rounded bg-black/30 border border-steel/30">
                <span className="text-xs text-gray-400">{k}</span>
                <Badge className={k === "FAILED" ? "bg-rose-600/20 text-rose-400" : "bg-cyan-500/20 text-cyan-400 border border-cyan-500/30"}>{v}</Badge>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      <Panel className="p-5 mt-6">
        <SectionTitle>Delivery Volume</SectionTitle>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#334155" />
              <XAxis dataKey="name" stroke="#334155" tick={{ fill: "#94a3b8", fontSize: 12 }} />
              <YAxis stroke="#334155" tick={{ fill: "#94a3b8", fontSize: 12 }} />
              <Tooltip />
              <Bar dataKey="value" fill="#00d4ff" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <Divider label="Export" />
        <div className="flex gap-2">
          <button className="px-4 py-2 bg-steel/40 border border-steel/50 rounded-lg text-xs text-gray-300 hover:text-white hover:bg-steel/50 transition-colors">Export CSV</button>
          <button className="px-4 py-2 bg-steel/40 border border-steel/50 rounded-lg text-xs text-gray-300 hover:text-white hover:bg-steel/50 transition-colors">Export JSON</button>
        </div>
      </Panel>
    </div>
  )
}
