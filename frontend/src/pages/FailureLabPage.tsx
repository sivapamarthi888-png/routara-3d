/**
 * Failure Resilience Lab
 * Centralized vs Decentralized failure experiments with live metrics.
 */
import { useEffect, useState, useCallback } from "react"
import { useSimStore } from "@/store/simulation"
import {
  createExperiment, listExperiments, completeExperiment,
  injectRobotFailure, recoverRobot, crashController, controllerFailover,
  simState, simPause, simResume, simStop, simSpeed,
} from "@/services/api"
import { Panel, SectionTitle, Divider, StatCard, Btn } from "@/components/ui"
import InteractiveWarehouse from "@/warehouse/WarehouseScene"
import CameraButtons from "@/warehouse/CameraButtons"
import { DeliveryTestPanel } from "@/pages/TestsPage"
import {
  ShieldAlert, Play, Pause, RefreshCw, AlertCircle, ShieldCheck,
  Download, BarChart, Activity, Monitor, Cpu, Network, Radio, Truck, X, MessageSquare,
} from "lucide-react"

type Mode = "CENTRALIZED" | "DECENTRALIZED"

const NODE_POSITIONS = [
  { x: 20, y: 10 }, { x: 80, y: 10 }, { x: 140, y: 10 },
  { x: 50, y: 70 }, { x: 110, y: 70 },
]

export default function FailureLabPage() {
  const { setSpeed, simSpeed, setSelectedRobot, robots, sim, tasks, selectedTask, setSelectedTask } = useSimStore()
  const [mode, setMode] = useState<Mode>("DECENTRALIZED")
  const [trackOnly, setTrackOnly] = useState(true)
  const [expA, setExpA] = useState<any>(null)
  const [expB, setExpB] = useState<any>(null)
  const [currentExp, setCurrentExp] = useState<any>(null)
  const [currentMode, setCurrentMode] = useState<Mode>("DECENTRALIZED")
  const [running, setRunning] = useState(false)
  const [nodes, setNodes] = useState<any[]>([])
  const [links, setLinks] = useState<any[]>([])
  const [logs, setLogs] = useState<string[]>([])
  const [pollTimer, setPollTimer] = useState<any>(null)

  const log = (m: string) => {
    const t = new Date().toLocaleTimeString()
    setLogs((old) => [`[${t}] ${m}`, ...old].slice(0, 80))
  }

  // Keep a live topology visible even before an experiment is started: mirror
  // the real fleet from telemetry, and refresh node status as robots move.
  useEffect(() => {
    if (running || robots.length === 0) return
    setNodes((prev) => {
      if (prev.length === 0) {
        return robots.map((r, i) => ({
          id: r.robot_id,
          label: r.robot_id,
          type: "agent",
          status: r.health === "failed" ? "failed" : r.state === "IDLE" ? "healthy" : "active",
          pos: NODE_POSITIONS[i % NODE_POSITIONS.length],
        }))
      }
      return prev.map((n) => {
        const r = robots.find((x) => x.robot_id === n.id)
        if (!r) return n
        return {
          ...n,
          status: r.health === "failed" ? "failed" : r.state === "IDLE" ? "healthy" : "active",
        }
      })
    })
  }, [robots, running])

  useEffect(() => {
    if (links.length > 0 || nodes.length < 2) return
    const mesh: { from: string; to: string }[] = []
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        mesh.push({ from: nodes[i].id, to: nodes[j].id })
      }
    }
    setLinks(mesh)
  }, [nodes, links.length])

  const startExp = async (m: Mode) => {
    setCurrentMode(m)
    setRunning(true)
    setNodes([])
    setLinks([])
    setLogs([])
    setCurrentExp(null)
    try {
      const res = await createExperiment(m, 5, 5)
      setCurrentExp(res)
      log(`Experiment started: ${m} mode (5 robots, 5 tasks)`)
      initNodes(m)
      startPolling()
    } catch (e: any) {
      log(`Failed to start: ${e.message}`)
      setRunning(false)
    }
  }

  const initNodes = (m: Mode) => {
    if (m === "CENTRALIZED") {
      setNodes([
        { id: "PRIMARY", label: "Primary Controller", type: "controller", status: "healthy" },
        { id: "BACKUP", label: "Backup Controller", type: "controller", status: "healthy" },
        ...[1, 2, 3, 4, 5].map((i) => ({ id: `AMR-${String(i).padStart(2, "0")}`, label: `AMR-${String(i).padStart(2, "0")}`, type: "robot", status: "idle" })),
      ])
      setLinks([
        { from: "PRIMARY", to: "BACKUP" },
        ...[1, 2, 3, 4, 5].map((i) => ({ from: "PRIMARY", to: `AMR-${String(i).padStart(2, "0")}` })),
      ])
    } else {
      setNodes([1, 2, 3, 4, 5].map((i, idx) => ({
        id: `AMR-${String(i).padStart(2, "0")}`,
        label: `AMR-${String(i).padStart(2, "0")}`,
        type: "agent",
        status: "idle",
        pos: NODE_POSITIONS[idx],
      })))
      const newLinks: any[] = []
      const ids = [1, 2, 3, 4, 5]
      for (let i = 0; i < ids.length; i++) {
        for (let j = i + 1; j < ids.length; j++) {
          newLinks.push({ from: `AMR-${String(ids[i]).padStart(2, "0")}`, to: `AMR-${String(ids[j]).padStart(2, "0")}` })
        }
      }
      setLinks(newLinks)
    }
  }

  const startPolling = useCallback(() => {
    if (pollTimer) clearInterval(pollTimer)
    const t = setInterval(async () => {
      try {
        const st = await simState()
        const m = st.metrics || {}
        const c = st.controller || {}
        if (currentMode === "CENTRALIZED") {
          setNodes((old) => old.map((n) => {
            if (n.id === "PRIMARY") return { ...n, status: c.primary_healthy ? "healthy" : "failed" }
            if (n.id === "BACKUP") return { ...n, status: c.primary_healthy ? "healthy" : "recovering" }
            return n
          }))
        }
        setCurrentExp((prev: any) => ({ ...prev, ...m, controller: c }))
      } catch {}
    }, 1000)
    setPollTimer(t)
  }, [pollTimer, currentMode])

  useEffect(() => () => { if (pollTimer) clearInterval(pollTimer) }, [pollTimer])

  const injectFailure = async () => {
    if (currentMode === "DECENTRALIZED") {
      // Prefer an agent that is actually carrying work, so the injected failure
      // is a real test of task redistribution rather than a no-op.
      const busy = robots.find((r) => r.current_task_id && r.state !== "FAILED" && r.health !== "failed")
      const target =
        busy?.robot_id ||
        robots.find((r) => r.state !== "FAILED")?.robot_id ||
        nodes.find((n) => n.type === "robot" && n.status !== "failed")?.id ||
        "AMR-03"
      await injectRobotFailure(target)
      setNodes((old) => old.map((n) => n.id === target ? { ...n, status: "failed" } : n))
      log(`Injected agent failure: ${target}`)
    } else {
      await crashController()
      setNodes((old) => old.map((n) => n.id === "PRIMARY" ? { ...n, status: "failed" } : n))
      log("Crashed primary controller")
    }
  }

  const recoverSystem = async () => {
    if (currentMode === "DECENTRALIZED") {
      const failed = nodes.find((n) => n.status === "failed")?.id
      if (failed) {
        await recoverRobot(failed)
        setNodes((old) => old.map((n) => n.id === failed ? { ...n, status: "idle" } : n))
        log(`Recovered agent: ${failed}`)
      }
    } else {
      await controllerFailover()
      setNodes((old) => old.map((n) => n.id === "BACKUP" ? { ...n, status: "healthy" } : n))
      log("Backup controller failover complete")
    }
  }

  const complete = async () => {
    if (!currentExp?.experiment_id) return
    try {
      const res = await completeExperiment(currentExp.experiment_id)
      // The endpoint returns { status, metrics }; flatten so the comparison
      // table can read detection_time_ms, recovery_time_ms, throughput, etc.
      const captured = { ...res, ...(res.metrics || {}) }
      if (currentMode === "CENTRALIZED") setExpA(captured)
      else setExpB(captured)
      log(`Experiment ${currentMode} completed.`)
      setRunning(false)
      if (pollTimer) clearInterval(pollTimer)
    } catch (e: any) { log(`Complete failed: ${e.message}`) }
  }

  const exportCSV = () => {
    const fields = [
      "mode", "detection_time_ms", "recovery_time_ms", "tasks_interrupted",
      "tasks_recovered", "completed_deliveries", "avg_delivery_time",
      "throughput", "total_distance", "collision_events", "deadlock_events",
    ]
    const rows: any[] = []
    if (expA) rows.push({ experiment: "A", ...Object.fromEntries(fields.map((f) => [f, expA[f] ?? ""])) })
    if (expB) rows.push({ experiment: "B", ...Object.fromEntries(fields.map((f) => [f, expB[f] ?? ""])) })
    const headers = ["experiment", ...fields]
    const csv = [headers.join(","), ...rows.map((r) => headers.map((h) => r[h] ?? "").join(","))].join("\n")
    const blob = new Blob([csv], { type: "text/csv" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = "routara-failure-lab-results.csv"
    a.click()
    log("Exported CSV")
  }

  const exportJSON = () => {
    const data = { experimentA: expA, experimentB: expB, generated: new Date().toISOString() }
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = "routara-failure-lab-results.json"
    a.click()
    log("Exported JSON")
  }

  const nodeXY = (n: any) => {
    if (currentMode === "CENTRALIZED") {
      if (n.id === "PRIMARY") return { x: 200, y: 42 }
      if (n.id === "BACKUP") return { x: 420, y: 42 }
      const idx = Number(String(n.id).replace("AMR-", "")) - 1
      return { x: 70 + idx * 105, y: 190 }
    }
    const p = n.pos || { x: 50, y: 40 }
    return { x: 40 + p.x * 3.6, y: 25 + p.y * 2.6 }
  }

  // Live robot-to-robot traffic, straight from the WebSocket state snapshot.
  const events = sim?.recent_events || []
  const tracked = tasks.find((t) => t.task_id === selectedTask)
  const feed = (selectedTask && trackOnly
    ? events.filter((e) => e.task_id === selectedTask)
    : events
  ).slice(-80).reverse()
  const commColor = (type: string) => {
    if (type.includes("COLLISION") || type.includes("FAIL")) return "text-rose-400"
    if (type.includes("HANDOFF") || type.includes("REDISTRIBUT") || type.includes("CANCEL")) return "text-amber-400"
    if (type.includes("ASSIGNED") || type.includes("COMPLETED") || type.includes("PICKUP")) return "text-emerald-400"
    if (type.includes("BID") || type.includes("DISPATCH") || type.includes("PEER")) return "text-cyan-400"
    return "text-gray-400"
  }

  return (
    <div className="h-full w-full overflow-y-auto p-4 lg:p-6">
      <div className="mb-4">
        <h1 className="text-2xl font-bold text-white flex items-center gap-2">
          <ShieldAlert size={24} className="text-cyan-400" /> Failure Resilience Lab
        </h1>
        <p className="text-sm text-gray-400">Centralized controller failure vs ROUTARA decentralized agent failure — live, measured comparison.</p>
      </div>

      <div className="grid lg:grid-cols-12 gap-6">
        {/* Left: 3D warehouse + experiment selection */}
        <div className="lg:col-span-5 space-y-4">
          <Panel className="p-4 h-[520px] flex flex-col">
            <SectionTitle>Live 3D Warehouse</SectionTitle>
            <div className="flex-1 relative bg-black/40 rounded-lg border border-steel/40 overflow-hidden">
              <InteractiveWarehouse />
              <div className="absolute bottom-2 left-2 z-10">
                <CameraButtons />
              </div>
            </div>
            <div className="mt-3 flex gap-2">
              <Btn onClick={() => setMode("CENTRALIZED")} size="small" variant={mode === "CENTRALIZED" ? "primary" : "ghost"}>
                Centralized
              </Btn>
              <Btn onClick={() => setMode("DECENTRALIZED")} size="small" variant={mode === "DECENTRALIZED" ? "primary" : "ghost"}>
                ROUTARA Decentralized
              </Btn>
            </div>
          </Panel>

          <Panel className="p-4">
            <div className="flex items-center gap-2 mb-2">
              <Radio size={16} className="text-cyan-400" />
              <SectionTitle>Robot Communication</SectionTitle>
              <span className="ml-auto text-[10px] text-gray-500">live</span>
            </div>

            {tracked && (
              <div className="mb-2 rounded-lg border border-cyan-500/40 bg-cyan-500/10 p-2">
                <div className="flex items-center gap-2">
                  <Truck size={13} className="text-cyan-400" />
                  <span className="text-[11px] font-mono text-cyan-300">{tracked.task_id}</span>
                  <span className="text-[10px] text-gray-400">{tracked.status}</span>
                  <span className="text-[10px] text-gray-400">
                    {tracked.assigned_robot_id ? `· ${tracked.assigned_robot_id}` : "· awaiting bid"}
                  </span>
                  <button
                    onClick={() => setSelectedTask(null)}
                    className="ml-auto text-gray-500 hover:text-white"
                    title="Stop tracking this delivery"
                  >
                    <X size={13} />
                  </button>
                </div>
                <div className="mt-1 text-[10px] text-gray-500">
                  Destination {tracked.destination_label || `R${tracked.destination_row} C${tracked.destination_col}`}
                  {tracked.assigned_robot_id ? ` · robot en route` : ""}
                </div>
                <label className="mt-2 flex items-center gap-2 text-[10px] text-gray-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={trackOnly}
                    onChange={(e) => setTrackOnly(e.target.checked)}
                    className="accent-cyan-500"
                  />
                  Show only this delivery's robot messages
                </label>
              </div>
            )}

            <div className="max-h-64 overflow-y-auto rounded-lg border border-steel/30 bg-black/40 p-2 space-y-1 font-mono text-[10px]">
              {feed.map((e, i) => (
                <div key={`${e.timestamp}-${i}`} className="leading-snug">
                  <span className="text-gray-600">[{new Date(e.timestamp).toLocaleTimeString()}]</span>{" "}
                  <span className={commColor(e.event_type)}>{e.event_type}</span>{" "}
                  {e.robot_id && <span className="text-cyan-300">{e.robot_id}</span>}{" "}
                  <span className="text-gray-400">{e.description}</span>
                </div>
              ))}
              {feed.length === 0 && (
                <div className="text-gray-500">
                  {selectedTask ? "Waiting for this delivery's robot traffic…" : "Start a delivery to see live robot messages."}
                </div>
              )}
            </div>
          </Panel>

          <Panel className="p-4">
            <SectionTitle>Experiment Control</SectionTitle>
            <div className="space-y-3">
              <Btn onClick={() => startExp(mode)} variant="primary" disabled={running} full>
                {running ? "Experiment Running..." : `Start ${mode} Experiment`}
              </Btn>
              <div className="flex gap-2">
                <Btn onClick={() => simPause()} size="small" variant="ghost" disabled={!running}>Pause</Btn>
                <Btn onClick={() => simResume()} size="small" variant="ghost" disabled={!running}>Resume</Btn>
              </div>
              <div className="flex gap-2">
                <Btn onClick={injectFailure} size="small" variant="danger" disabled={!running}>
                  Inject Failure
                </Btn>
                <Btn onClick={recoverSystem} size="small" variant="success" disabled={!running}>
                  Recover System
                </Btn>
              </div>
              <div className="flex gap-2">
                <Btn onClick={complete} size="small" variant="ghost" disabled={!running || !currentExp}>Complete</Btn>
                <Btn onClick={() => simStop()} size="small" variant="ghost">Stop Sim</Btn>
              </div>
              <Divider label="Export" />
              <div className="flex gap-2">
                <Btn onClick={exportCSV} size="small" variant="ghost" icon={<Download size={14} />}>CSV</Btn>
                <Btn onClick={exportJSON} size="small" variant="ghost" icon={<Download size={14} />}>JSON</Btn>
              </div>
            </div>
          </Panel>
        </div>

        {/* Right: node visualization + metrics */}
        <div className="lg:col-span-7 space-y-4">
          <Panel className="p-4">
            <SectionTitle>Coordination Topology</SectionTitle>
            <div className="relative w-full h-[300px] bg-black/40 rounded-lg border border-steel/40">
              {/* links */}
              <svg className="absolute inset-0 w-full h-full" pointerEvents="none">
                {links.map((l, i) => {
                  const from = nodes.find((n) => n.id === l.from)
                  const to = nodes.find((n) => n.id === l.to)
                  if (!from || !to) return null
                  const a = nodeXY(from)
                  const b = nodeXY(to)
                  return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={currentMode === "CENTRALIZED" ? "#7f8c8d" : "#00d4ff"} strokeWidth={1.5} opacity={0.35} />
                })}
              </svg>
              {/* nodes */}
              {nodes.map((n) => {
                const pos = nodeXY(n)
                return (
                  <div
                    key={n.id}
                    className="absolute flex flex-col items-center gap-1 cursor-pointer group"
                    style={{ left: pos.x, top: pos.y, transform: "translate(-50%, -50%)" }}
                  >
                    <div
                      className={`w-10 h-10 rounded-full border-2 flex items-center justify-center text-[10px] font-bold shadow-lg transition-all ${
                        n.status === "healthy" ? "border-emerald-400 bg-emerald-500/20 text-emerald-400" :
                        n.status === "failed" ? "border-rose-500 bg-rose-600/20 text-rose-400" :
                        n.status === "recovering" ? "border-purple-500 bg-purple-500/20 text-purple-400" :
                        "border-cyan-500 bg-cyan-500/20 text-cyan-400"
                      }`}
                      title={`${n.label} — ${n.status}`}
                    >
                      {n.type === "controller" ? (n.id === "PRIMARY" ? "C" : "B") : n.label.replace("AMR-", "")}
                    </div>
                    <span className={`text-[10px] ${n.status === "failed" ? "text-rose-400" : n.status === "recovering" ? "text-purple-400" : "text-gray-400"}`}>{n.label}</span>
                  </div>
                )
              })}
            </div>
            <div className="mt-3 flex gap-2 text-xs text-gray-400">
              <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-400" /> Healthy</span>
              <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-cyan-400" /> Active</span>
              <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-rose-500" /> Failed</span>
              <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-purple-500" /> Recovering</span>
            </div>
          </Panel>

          <Panel className="p-4">
            <SectionTitle>Live Metrics</SectionTitle>
            <div className="grid grid-cols-3 gap-3 mb-4">
              <StatCard title="Detection Time" value={(currentExp?.detection_time_ms ?? 0).toFixed(0) + " ms"} color="cyan" />
              <StatCard title="Recovery Time" value={(currentExp?.recovery_time_ms ?? 0).toFixed(0) + " ms"} color="emerald" />
              <StatCard title="Tasks Interrupted" value={currentExp?.tasks_interrupted ?? 0} color="amber" />
              <StatCard title="Tasks Recovered" value={currentExp?.tasks_recovered ?? 0} color="emerald" />
              <StatCard title="Completed Deliveries" value={currentExp?.completed_deliveries ?? 0} color="cyan" />
              <StatCard title="Throughput" value={currentExp?.throughput?.toFixed(2) ?? 0} color="amber" />
            </div>
            <div className="space-y-2">
              <div className="flex justify-between text-xs p-2 rounded bg-black/30 border border-steel/30">
                <span className="text-gray-400">Avg Delivery Time</span>
                <span className="font-mono text-cyan-400">{currentExp?.avg_delivery_time?.toFixed(2) ?? 0}s</span>
              </div>
              <div className="flex justify-between text-xs p-2 rounded bg-black/30 border border-steel/30">
                <span className="text-gray-400">Total Distance</span>
                <span className="font-mono text-gray-300">{currentExp?.total_distance?.toFixed(1) ?? 0}m</span>
              </div>
              <div className="flex justify-between text-xs p-2 rounded bg-black/30 border border-steel/30">
                <span className="text-gray-400">Collision Events</span>
                <span className="font-mono text-gray-300">{currentExp?.collision_events ?? 0}</span>
              </div>
              <div className="flex justify-between text-xs p-2 rounded bg-black/30 border border-steel/30">
                <span className="text-gray-400">Deadlock Events</span>
                <span className="font-mono text-gray-300">{currentExp?.deadlock_events ?? 0}</span>
              </div>
            </div>
          </Panel>

          <Panel className="p-4">
            <SectionTitle>Event Log</SectionTitle>
            <div className="max-h-64 overflow-y-auto space-y-1 font-mono text-xs bg-black/30 p-3 rounded border border-steel/30">
              {logs.map((l, i) => <div key={i}>{l}</div>)}
              {logs.length === 0 && <div className="text-gray-500">Waiting for experiment...</div>}
            </div>
          </Panel>

          {expA || expB ? (
            <Panel className="p-4">
              <SectionTitle>Comparison Dashboard</SectionTitle>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="border-b border-steel/40">
                    <tr>
                      <th className="pb-2 text-gray-500 uppercase">Metric</th>
                      <th className="pb-2 text-gray-500 uppercase">A — Centralized</th>
                      <th className="pb-2 text-gray-500 uppercase">B — Decentralized</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      { label: "Failure Detection Time", a: expA?.detection_time_ms, b: expB?.detection_time_ms, unit: "ms" },
                      { label: "Recovery Time", a: expA?.recovery_time_ms, b: expB?.recovery_time_ms, unit: "ms" },
                      { label: "Tasks Interrupted", a: expA?.tasks_interrupted, b: expB?.tasks_interrupted, unit: "" },
                      { label: "Tasks Recovered", a: expA?.tasks_recovered, b: expB?.tasks_recovered, unit: "" },
                      { label: "Completed Deliveries", a: expA?.completed_deliveries, b: expB?.completed_deliveries, unit: "" },
                      { label: "Avg Delivery Time", a: expA?.avg_delivery_time, b: expB?.avg_delivery_time, unit: "s" },
                      { label: "Throughput", a: expA?.throughput, b: expB?.throughput, unit: "" },
                      { label: "Total Distance", a: expA?.total_distance, b: expB?.total_distance, unit: "m" },
                      { label: "Collision Events", a: expA?.collision_events, b: expB?.collision_events, unit: "" },
                      { label: "Deadlock Events", a: expA?.deadlock_events, b: expB?.deadlock_events, unit: "" },
                    ].map((m) => (
                      <tr key={m.label} className="border-b border-steel/10">
                        <td className="py-2 text-gray-300">{m.label}</td>
                        <td className="py-2 font-mono text-gray-300">{m.a != null ? m.a + m.unit : "—"}</td>
                        <td className="py-2 font-mono text-gray-300">{m.b != null ? m.b + m.unit : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          ) : null}
        </div>
      </div>

      <div className="mt-6">
        <DeliveryTestPanel />
      </div>
    </div>
  )
}
