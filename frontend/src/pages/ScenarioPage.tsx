import { useEffect, useMemo, useState } from "react"
import { useSimStore } from "@/store/simulation"
import {
  getScenario, startScenario, pauseScenario, resumeScenario, stopScenario,
  resetScenario, listLocations, createDelivery, injectRobotFailure, simSpeed,
} from "@/services/api"
import { Panel, SectionTitle, Divider, Btn, Badge } from "@/components/ui"
import {
  AlertTriangle, Play, Pause, RefreshCw, Square, Truck, Bot, Plus,
  Download, Activity, Clock, Gauge, Route, Zap,
} from "lucide-react"

type Def = { name: string; description: string }

const FALLBACK: Record<string, Def> = {
  normal: { name: "Normal Operations", description: "Standard decentralized delivery flow." },
  high_traffic: { name: "High Traffic", description: "Extra demand stresses bidding and navigation." },
  congestion: { name: "Multiple Robot Congestion", description: "Several orders target one zone." },
  blocked_aisle: { name: "Blocked Aisle", description: "An aisle is blocked and routes must adapt." },
  robot_failure: { name: "Robot Failure", description: "A robot fails and its work is redistributed." },
  network_failure: { name: "Network Failure", description: "Agents lose connectivity and recover." },
  low_battery: { name: "Low Battery Emergency", description: "Low batteries trigger charging." },
  charging_congestion: { name: "Charging Station Congestion", description: "Limited charging capacity." },
  deadlock: { name: "Deadlock Situation", description: "Opposing traffic must be resolved." },
  dynamic_obstacle: { name: "Dynamic Obstacle", description: "A new obstacle blocks a live route." },
  multi_delivery: { name: "Multiple Simultaneous Deliveries", description: "Six orders released together." },
  stress_test: { name: "Full Fleet Stress Test", description: "Ten orders at double speed." },
}

export default function ScenarioPage() {
  const { sim, robots, setState } = useSimStore()
  const [defs, setDefs] = useState<Record<string, Def>>(FALLBACK)
  const [selected, setSelected] = useState("normal")
  const [serverScenario, setServerScenario] = useState<any>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [zones, setZones] = useState<any[]>([])
  const [zoneId, setZoneId] = useState("")

  const live = sim?.scenario?.scenario || serverScenario?.scenario || null
  const events = (sim?.scenario?.events || serverScenario?.events || []) as any[]
  const results = sim?.scenario?.results || serverScenario?.results || null
  const summary = sim?.analytics?.summary || sim?.metrics || {}
  const running = Boolean(live && live.status === "running")
  const paused = Boolean(live && live.status === "paused")
  const active = Boolean(live)
  const activeId = live?.id
  const activeName = live?.name || (defs[selected]?.name ?? selected)

  const refresh = () => {
    getScenario().then((d) => {
      if (d?.definitions) setDefs(d.definitions)
      setServerScenario(d)
    }).catch(() => {})
  }

  useEffect(() => {
    refresh()
    listLocations().then((locs: any[]) => {
      setZones(locs || [])
      if (locs?.length) setZoneId((z) => z || locs[0].zone_id)
    }).catch(() => {})
    const t = setInterval(refresh, 2500)
    return () => clearInterval(t)
  }, [])

  const action = async (label: string, fn: () => Promise<any>) => {
    setBusy(label)
    setMessage(null)
    try {
      await fn()
      refresh()
      const st = await getScenario().catch(() => null)
      if (st) setServerScenario(st)
      if (st?.scenario) setSelected(st.scenario.id)
    } catch (e: any) {
      setMessage(e?.message || String(e))
    } finally {
      setBusy(null)
    }
  }

  const start = () => action("start", () => startScenario(selected))
  const pause = () => action("pause", () => pauseScenario(activeId || selected))
  const resume = () => action("resume", () => resumeScenario(activeId || selected))
  const stop = () => action("stop", () => stopScenario(activeId || selected))
  const reset = () => action("reset", async () => {
    await resetScenario(activeId || selected)
    setServerScenario(null)
  })

  const addDelivery = async () => {
    const zone = zones.find((z) => z.zone_id === zoneId) || zones[0]
    if (!zone) {
      setMessage("No delivery zones available.")
      return
    }
    await action("delivery", () => createDelivery({
      cargo_name: "Scenario Ad-hoc Delivery",
      cargo_type: "package",
      quantity: 1,
      weight: 1,
      priority: 3,
      destination_x: zone.x,
      destination_z: zone.z,
      destination_row: zone.row,
      destination_col: zone.col,
      destination_label: zone.label,
      destination_method: "predefined",
    }))
    setMessage("Delivery added to the running simulation.")
  }

  const triggerFailure = async () => {
    const target = robots.find((r) => r.state !== "FAILED" && r.state !== "OFFLINE")
    if (!target) {
      setMessage("No healthy robot available.")
      return
    }
    await action("failure", () => injectRobotFailure(target.robot_id))
    setMessage(`Failure injected into ${target.robot_id}.`)
  }

  const exportScenario = (format: "json" | "csv") => {
    const payload = {
      scenario: live,
      results,
      summary,
      events: events.map((e) => ({ timestamp: e.timestamp, severity: e.severity, description: e.description })),
    }
    let content = JSON.stringify(payload, null, 2)
    let mime = "application/json"
    let ext = "json"
    if (format === "csv") {
      const rows = [["timestamp", "severity", "description"]]
      for (const e of payload.events) rows.push([e.timestamp || "", e.severity || "", e.description || ""])
      content = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n")
      mime = "text/csv"
      ext = "csv"
    }
    const blob = new Blob([content], { type: mime })
    const a = document.createElement("a")
    a.href = URL.createObjectURL(blob)
    a.download = `routara-scenario-${live?.id || selected}.${ext}`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const stateCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const r of robots) counts[r.state] = (counts[r.state] || 0) + 1
    return counts
  }, [robots])

  return (
    <div className="h-full w-full overflow-y-auto p-6">
      <div className="flex flex-wrap items-end justify-between gap-3 mb-5">
        <div>
          <h1 className="text-2xl font-bold text-white mb-1">Scenario Simulator</h1>
          <p className="text-sm text-gray-400">
            Twelve operational scenarios driven by the real simulation engine — live events and measured results.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge className={running ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
            : paused ? "bg-amber-500/20 text-amber-400 border border-amber-500/30"
            : "bg-gray-500/20 text-gray-400 border border-gray-500/30"}>
            {running ? "RUNNING" : paused ? "PAUSED" : active ? "STOPPED" : "IDLE"}
          </Badge>
          <Btn variant="ghost" size="small" onClick={refresh} icon={<RefreshCw size={14} />}>Refresh</Btn>
        </div>
      </div>

      {message && (
        <div className="mb-4 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-200">
          {message}
        </div>
      )}

      <div className="grid lg:grid-cols-3 gap-6">
        <Panel className="lg:col-span-2 p-5">
          <SectionTitle>Scenarios</SectionTitle>
          <div className="grid sm:grid-cols-2 gap-2 mt-2">
            {Object.entries(defs).map(([id, d]) => {
              const isSelected = selected === id
              const isActive = activeId === id
              return (
                <button
                  key={id}
                  onClick={() => setSelected(id)}
                  className={`text-left p-3 rounded-lg border transition-colors ${
                    isSelected ? "border-cyan-500/60 bg-cyan-500/10" : "border-steel/30 hover:border-steel/60 bg-black/20"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-gray-200">{d.name}</span>
                    {isActive && (
                      <Badge className={running ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30" : "bg-amber-500/20 text-amber-400 border border-amber-500/30"}>
                        {live?.status || "active"}
                      </Badge>
                    )}
                  </div>
                  <div className="text-[10px] text-gray-500 mt-1 leading-snug">{d.description}</div>
                </button>
              )
            })}
          </div>
        </Panel>

        <div className="space-y-4">
          <Panel className="p-5">
            <SectionTitle>Live Monitoring</SectionTitle>
            <div className="text-xs text-gray-400 mb-3">
              Active: <span className="text-cyan-300 font-semibold">{activeName}</span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <Stat label="Robots active" value={`${Object.entries(stateCounts).filter(([k]) => !["IDLE", "FAILED", "OFFLINE"].includes(k)).reduce((a, [, v]) => a + v, 0)}/${robots.length}`} />
              <Stat label="Completed" value={String(summary.completed_deliveries ?? summary.completed_tasks ?? 0)} />
              <Stat label="Pending" value={String(summary.pending_tasks ?? 0)} />
              <Stat label="Collisions avoided" value={String(summary.collision_events ?? 0)} />
              <Stat label="Deadlocks" value={String(summary.deadlock_events ?? 0)} />
              <Stat label="Network" value={`${summary.network_reliability ?? 100}%`} />
            </div>
            <div className="mt-3 flex flex-wrap gap-1">
              {Object.entries(stateCounts).map(([state, count]) => (
                <span key={state} className="text-[9px] px-1.5 py-0.5 rounded border border-steel/40 text-gray-400">
                  {state} {count}
                </span>
              ))}
            </div>
          </Panel>

          <Panel className="p-5">
            <SectionTitle>Scenario Control</SectionTitle>
            <div className="grid grid-cols-2 gap-2">
              <Btn onClick={start} variant="primary" disabled={!!busy} icon={<Play size={14} />} full>
                {busy === "start" ? "Starting…" : "Start"}
              </Btn>
              <Btn onClick={pause} variant="ghost" disabled={!running || !!busy} icon={<Pause size={14} />} full>Pause</Btn>
              <Btn onClick={resume} variant="ghost" disabled={!paused || !!busy} icon={<Play size={14} />} full>Resume</Btn>
              <Btn onClick={stop} variant="ghost" disabled={!active || !!busy} icon={<Square size={14} />} full>Stop</Btn>
              <Btn onClick={reset} variant="ghost" disabled={!!busy} icon={<RefreshCw size={14} />} full>Reset</Btn>
              <Btn onClick={() => simSpeed(1)} variant="ghost" disabled={!!busy} icon={<Gauge size={14} />} full>1x Speed</Btn>
            </div>
          </Panel>
        </div>
      </div>

      <div className="grid lg:grid-cols-3 gap-6 mt-6">
        <Panel className="lg:col-span-2 p-5">
          <div className="flex items-center gap-2 mb-3">
            <Activity size={15} className="text-cyan-400" />
            <SectionTitle>Event History</SectionTitle>
            <span className="ml-auto text-[10px] text-gray-500">{events.length} events</span>
          </div>
          <div className="max-h-80 overflow-y-auto rounded border border-steel/30 bg-black/30 p-2 font-mono text-[10px] space-y-1">
            {[...events].reverse().map((e, i) => (
              <div key={`${e.timestamp}-${i}`} className="leading-snug">
                <span className="text-gray-600">[{e.timestamp ? new Date(e.timestamp).toLocaleTimeString() : "--:--:--"}]</span>{" "}
                <span className={e.severity === "critical" ? "text-rose-400" : e.severity === "warning" ? "text-amber-400" : e.severity === "success" ? "text-emerald-400" : "text-gray-400"}>
                  {e.description}
                </span>
              </div>
            ))}
            {events.length === 0 && <div className="text-gray-500">Start a scenario to generate real event history.</div>}
          </div>
        </Panel>

        <div className="space-y-4">
          <Panel className="p-5">
            <SectionTitle>Add During Run</SectionTitle>
            <div className="space-y-2">
              <select
                value={zoneId}
                onChange={(e) => setZoneId(e.target.value)}
                className="input-field text-xs"
              >
                {zones.map((z) => <option key={z.zone_id} value={z.zone_id}>{z.label}</option>)}
              </select>
              <Btn onClick={addDelivery} variant="ghost" full icon={<Truck size={14} />}>Add Delivery</Btn>
              <Btn onClick={triggerFailure} variant="ghost" full icon={<Bot size={14} />}>Trigger Robot Failure</Btn>
            </div>
          </Panel>

          <Panel className="p-5">
            <SectionTitle>Final Results</SectionTitle>
            {results ? (
              <div className="space-y-1.5 text-xs">
                <ResultRow icon={<Truck size={12} />} label="Completed" value={String(results.completed)} />
                <ResultRow icon={<Clock size={12} />} label="Avg delivery time" value={`${results.avg_delivery_time}s`} />
                <ResultRow icon={<Route size={12} />} label="Distance" value={`${results.distance} m`} />
                <ResultRow icon={<Zap size={12} />} label="Energy" value={`${results.energy} kWh`} />
                <ResultRow icon={<AlertTriangle size={12} />} label="Collisions avoided" value={String(results.collisions)} />
                <ResultRow icon={<AlertTriangle size={12} />} label="Deadlock recoveries" value={String(results.deadlocks)} />
                <ResultRow icon={<Activity size={12} />} label="Throughput" value={`${results.throughput}/min`} />
              </div>
            ) : (
              <div className="text-xs text-gray-500">Run a scenario to see measured results.</div>
            )}
            <Divider label="Export" />
            <div className="flex gap-2">
              <Btn size="small" variant="ghost" onClick={() => exportScenario("csv")} icon={<Download size={12} />}>CSV</Btn>
              <Btn size="small" variant="ghost" onClick={() => exportScenario("json")} icon={<Download size={12} />}>JSON</Btn>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border border-steel/30 bg-black/30 p-2">
      <div className="text-[9px] uppercase tracking-wider text-gray-500">{label}</div>
      <div className="text-sm font-mono font-bold text-cyan-300">{value}</div>
    </div>
  )
}

function ResultRow({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="flex items-center gap-2 rounded border border-steel/30 bg-black/30 px-2 py-1.5">
      <span className="text-gray-500">{icon}</span>
      <span className="text-gray-400">{label}</span>
      <span className="ml-auto font-mono text-cyan-300">{value}</span>
    </div>
  )
}
