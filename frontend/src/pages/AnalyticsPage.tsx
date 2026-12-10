import { useEffect, useMemo, useState } from "react"
import { useSimStore } from "@/store/simulation"
import { getAnalytics, analyticsExportUrl } from "@/services/api"
import { Panel, SectionTitle, Divider, StatCard, Badge, Btn } from "@/components/ui"
import {
  ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  BarChart, Bar, PieChart, Pie, Cell, AreaChart, Area,
} from "recharts"
import { Activity, RefreshCw, Download, Truck, Route, Zap, Radio } from "lucide-react"

const COLORS = ["#00d4ff", "#10b981", "#f59e0b", "#f43f5e", "#a855f7"]

export default function AnalyticsPage() {
  const { sim } = useSimStore()
  const [data, setData] = useState<any>(null)
  const [refreshing, setRefreshing] = useState(false)

  const refresh = () => {
    setRefreshing(true)
    getAnalytics()
      .then(setData)
      .catch(() => {})
      .finally(() => setRefreshing(false))
  }

  useEffect(() => {
    refresh()
    const t = setInterval(refresh, 6000)
    return () => clearInterval(t)
  }, [])

  const live = data?.summary
  const history = useMemo(() => (data?.history || []).map((h: any, i: number) => ({
    ...h,
    label: h.timestamp ? new Date(h.timestamp).toLocaleTimeString([], { minute: "2-digit", second: "2-digit" }) : `#${i}`,
  })), [data?.history])

  if (!data) {
    return <div className="h-full flex items-center justify-center text-gray-500">Loading analytics from simulation…</div>
  }

  const taskData = [
    { name: "Completed", value: live.completed_deliveries },
    { name: "Pending", value: live.pending_deliveries },
    { name: "Failed", value: live.failed_deliveries },
  ]

  const stateData = Object.entries(
    (data.robots || []).reduce((acc: Record<string, number>, r: any) => {
      acc[r.state] = (acc[r.state] || 0) + 1
      return acc
    }, {})
  ).map(([name, value]) => ({ name, value }))

  const deliveryTimes = (live.delivery_times || []).map((t: number, i: number) => ({ name: `#${i + 1}`, seconds: t }))

  return (
    <div className="h-full w-full overflow-y-auto p-6">
      <div className="flex flex-wrap items-end justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-white">Analytics &amp; Reports</h1>
          <p className="text-sm text-gray-400">Measured throughput, delivery times, utilization and network reliability from the live simulation.</p>
        </div>
        <div className="flex items-center gap-2">
          {sim?.running && <Badge className="bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">SIM RUNNING</Badge>}
          <Btn variant="ghost" size="small" onClick={refresh} icon={<RefreshCw size={14} className={refreshing ? "animate-spin" : ""} />}>Refresh</Btn>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 mb-6">
        <StatCard title="Requests" value={live.total_requests} color="cyan" />
        <StatCard title="Completed" value={live.completed_deliveries} color="emerald" />
        <StatCard title="Pending" value={live.pending_deliveries} color="amber" />
        <StatCard title="Failed" value={live.failed_deliveries} color="rose" />
        <StatCard title="Avg delivery" value={`${live.average_delivery_time}s`} color="cyan" />
        <StatCard title="Utilization" value={`${live.robot_utilization}%`} color="emerald" />
      </div>

      <div className="grid xl:grid-cols-3 gap-6">
        <Panel className="p-5 xl:col-span-2">
          <SectionTitle>Throughput Over Time</SectionTitle>
          <div className="h-64 mt-2">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={history}>
                <defs>
                  <linearGradient id="completed" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#00d4ff" stopOpacity={0.4} />
                    <stop offset="95%" stopColor="#00d4ff" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#334155" />
                <XAxis dataKey="label" stroke="#334155" tick={{ fill: "#94a3b8", fontSize: 10 }} />
                <YAxis stroke="#334155" tick={{ fill: "#94a3b8", fontSize: 10 }} allowDecimals={false} />
                <Tooltip contentStyle={{ background: "#0f172a", border: "1px solid #334155", fontSize: 11 }} />
                <Area type="monotone" dataKey="completed" stroke="#00d4ff" fill="url(#completed)" name="Completed" />
                <Line type="monotone" dataKey="pending" stroke="#f59e0b" dot={false} name="Pending" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          {history.length === 0 && <div className="text-center text-xs text-gray-500 -mt-36">No history yet — run the simulation to collect samples.</div>}
        </Panel>

        <Panel className="p-5">
          <SectionTitle>Task Status</SectionTitle>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={taskData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={82} label={{ fontSize: 10 }}>
                  {taskData.map((_, index) => <Cell key={index} fill={COLORS[index % COLORS.length]} />)}
                </Pie>
                <Tooltip contentStyle={{ background: "#0f172a", border: "1px solid #334155", fontSize: 11 }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      <div className="grid xl:grid-cols-3 gap-6 mt-6">
        <Panel className="p-5">
          <SectionTitle>Delivery Times</SectionTitle>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={deliveryTimes}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#334155" />
                <XAxis dataKey="name" stroke="#334155" tick={{ fill: "#94a3b8", fontSize: 10 }} />
                <YAxis stroke="#334155" tick={{ fill: "#94a3b8", fontSize: 10 }} />
                <Tooltip contentStyle={{ background: "#0f172a", border: "1px solid #334155", fontSize: 11 }} />
                <Bar dataKey="seconds" fill="#10b981" radius={[4, 4, 0, 0]} name="Seconds" />
              </BarChart>
            </ResponsiveContainer>
          </div>
          {deliveryTimes.length === 0 && <div className="text-center text-xs text-gray-500 -mt-32">Completed deliveries will appear here.</div>}
        </Panel>

        <Panel className="p-5">
          <SectionTitle>Fleet State Mix</SectionTitle>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stateData} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#334155" />
                <XAxis type="number" stroke="#334155" tick={{ fill: "#94a3b8", fontSize: 10 }} allowDecimals={false} />
                <YAxis type="category" dataKey="name" stroke="#334155" tick={{ fill: "#94a3b8", fontSize: 10 }} width={110} />
                <Tooltip contentStyle={{ background: "#0f172a", border: "1px solid #334155", fontSize: 11 }} />
                <Bar dataKey="value" fill="#00d4ff" radius={[0, 4, 4, 0]} name="Robots" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel className="p-5">
          <SectionTitle>System Health</SectionTitle>
          <div className="space-y-2 mt-2 text-xs">
            <HealthRow icon={<Truck size={13} />} label="Throughput" value={`${live.throughput}/min`} />
            <HealthRow icon={<Route size={13} />} label="Distance" value={`${live.total_distance} m`} />
            <HealthRow icon={<Zap size={13} />} label="Energy" value={`${live.total_energy} kWh`} />
            <HealthRow icon={<Radio size={13} />} label="Network reliability" value={`${live.network_reliability}%`} good={live.network_reliability >= 95} />
            <HealthRow icon={<Activity size={13} />} label="Rerouting events" value={String(live.rerouting_events)} />
            <HealthRow icon={<Activity size={13} />} label="Collisions avoided" value={String(live.collision_prevention_events)} />
            <HealthRow icon={<Activity size={13} />} label="Deadlock recoveries" value={String(live.deadlock_recovery_events)} />
            <HealthRow icon={<Activity size={13} />} label="Avg battery" value={`${live.average_battery}%`} />
          </div>
        </Panel>
      </div>

      <Panel className="p-5 mt-6">
        <div className="flex flex-wrap items-center gap-2">
          <SectionTitle>Export</SectionTitle>
          <span className="text-[10px] text-gray-500">
            Samples every 2 s · {history.length} rows buffered
          </span>
          <div className="ml-auto flex gap-2">
            <a href={analyticsExportUrl("csv")} target="_blank" rel="noreferrer">
              <Btn size="small" variant="ghost" icon={<Download size={12} />}>CSV</Btn>
            </a>
            <a href={analyticsExportUrl("json")} target="_blank" rel="noreferrer">
              <Btn size="small" variant="ghost" icon={<Download size={12} />}>JSON</Btn>
            </a>
          </div>
        </div>
        <Divider />
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-[11px]">
          <Mini label="Peak completed" value={String(Math.max(0, ...history.map((h: any) => h.completed || 0)))} />
          <Mini label="Peak utilization" value={`${Math.max(0, ...history.map((h: any) => h.utilization || 0))}%`} />
          <Mini label="Lowest reliability" value={`${history.length ? Math.min(...history.map((h: any) => h.network_reliability ?? 100)) : 100}%`} />
          <Mini label="Samples" value={String(history.length)} />
        </div>
      </Panel>
    </div>
  )
}

function HealthRow({ icon, label, value, good }: { icon: React.ReactNode; label: string; value: string; good?: boolean }) {
  return (
    <div className="flex items-center gap-2 rounded bg-black/30 border border-steel/30 px-2 py-1.5">
      <span className="text-gray-500">{icon}</span>
      <span className="text-gray-400">{label}</span>
      <span className={`ml-auto font-mono ${good === false ? "text-amber-400" : "text-cyan-300"}`}>{value}</span>
    </div>
  )
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border border-steel/30 bg-black/30 p-2">
      <div className="text-[9px] uppercase tracking-wider text-gray-500">{label}</div>
      <div className="font-mono text-sm text-gray-200">{value}</div>
    </div>
  )
}
