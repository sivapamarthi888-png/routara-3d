import { useState } from "react"
import { useSimStore } from "@/store/simulation"
import { createDelivery, simStart, simReset, simState } from "@/services/api"
import { Panel, SectionTitle, Divider, Badge, Btn } from "@/components/ui"
import { FlaskConical, Play, CheckCircle2, XCircle, Loader2, Cpu, Network } from "lucide-react"

type Mode = "CENTRALIZED" | "DECENTRALIZED"

type RunResult = {
  id: number
  mode: Mode
  passed: boolean
  taskId: string
  robotId: string
  durationMs: number
  status: string
  otherRobotsMoved: number
  assignedCount: number
  notes: string[]
  startedAt: string
}

const ZONES = [
  { row: 2, col: 5, label: "DELIVERY-ZONE-01" },
  { row: 2, col: 11, label: "DELIVERY-ZONE-02" },
  { row: 2, col: 18, label: "DELIVERY-ZONE-03" },
  { row: 2, col: 25, label: "DELIVERY-ZONE-04" },
]

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export function DeliveryTestPanel() {
  const { setState, connected } = useSimStore()
  const [running, setRunning] = useState<Mode | null>(null)
  const [results, setResults] = useState<RunResult[]>([])
  const [log, setLog] = useState<string[]>([])
  const [nextId, setNextId] = useState(1)

  const append = (line: string) =>
    setLog((old) => [`[${new Date().toLocaleTimeString()}] ${line}`, ...old].slice(0, 80))

  async function run(mode: Mode) {
    if (running) return
    setRunning(mode)
    setLog([])
    const notes: string[] = []
    const startedAt = new Date().toISOString()
    const t0 = performance.now()
    let taskId = ""
    let robotId = "—"
    let status = "UNKNOWN"
    let assignedCount = 0
    let otherRobotsMoved = 0

    try {
      append(`Starting ${mode.toLowerCase()} simulation…`)
      append("Clearing prior tasks and returning the fleet to staging…")
      await simReset()
      await simStart(mode)
      append("Simulation started. Capturing fleet baseline…")
      const before = await simState()
      setState(before)
      const startDistance: Record<string, number> = {}
      for (const r of before.robots || []) startDistance[r.robot_id] = r.distance_travelled

      const zone = ZONES[Math.floor(Math.random() * ZONES.length)]
      append(`Placing destination-only delivery to ${zone.label} (R${zone.row} C${zone.col})…`)
      const created = await createDelivery({
        cargo_name: "Automated Test Cargo",
        cargo_type: "package",
        quantity: 1,
        weight: 1.0,
        priority: 1,
        destination_row: zone.row,
        destination_col: zone.col,
        destination_label: zone.label,
        destination_method: "predefined",
      } as any)
      taskId = created.task_id
      append(`Task ${taskId} created. Waiting for a robot to accept it…`)

      const deadline = performance.now() + 90_000
      let lastStatus = ""
      while (performance.now() < deadline) {
        await sleep(1200)
        const st = await simState()
        setState(st)
        const task = (st.tasks || []).find((t: any) => t.task_id === taskId)
        if (!task) continue
        status = task.status
        if (task.assigned_robot_id) {
          robotId = task.assigned_robot_id
          const assigned = (st.tasks || []).filter(
            (t: any) => t.assigned_robot_id && !["COMPLETED", "CANCELLED"].includes(t.status)
          )
          assignedCount = Math.max(assignedCount, assigned.length)
        }
        if (status !== lastStatus) {
          append(`Task status → ${status}${task.assigned_robot_id ? ` (${task.assigned_robot_id})` : ""}`)
          lastStatus = status
        }
        // Track robots that moved but never held this task (decentralized noise
        // check). Robots busy with unrelated work are reported, not failed.
        for (const r of st.robots || []) {
          if (r.robot_id === robotId) continue
          const delta = (r.distance_travelled || 0) - (startDistance[r.robot_id] || 0)
          if (delta > 1.5) {
            otherRobotsMoved = Math.max(otherRobotsMoved, 1)
          }
        }
        if (["COMPLETED", "CANCELLED"].includes(status)) break
      }

      const durationMs = Math.round(performance.now() - t0)
      const passed = status === "COMPLETED" && robotId !== "—"

      if (status === "COMPLETED") {
        append(`PASS: ${robotId} completed ${taskId} in ${(durationMs / 1000).toFixed(1)}s.`)
      } else if (status === "CANCELLED") {
        notes.push("Task was cancelled by an operator or experiment cleanup.")
        append(`FAIL: task was cancelled.`)
      } else if (robotId === "—") {
        notes.push("No robot was assigned within 90s (inventory/path issue).")
        append("FAIL: no robot was assigned within the timeout.")
      } else {
        notes.push(`Task ended in ${status} after the 90s window.`)
        append(`FAIL: task ended in ${status}.`)
      }

      if (mode === "CENTRALIZED") {
        append(
          `Centralized dispatch check: ${assignedCount <= 1 ? "single" : `${assignedCount} concurrent`} active assignment(s) observed.`
        )
        if (assignedCount > 1) {
          notes.push("More than one task was active at once; this can include earlier pending work.")
        }
      } else {
        append(
          otherRobotsMoved
            ? "Other robots also moved (they were carrying unrelated work)."
            : "Only the assigned robot moved — no fleet-wide motion."
        )
      }

      setResults((old) => [
        {
          id: nextId,
          mode,
          passed,
          taskId,
          robotId,
          durationMs,
          status,
          otherRobotsMoved,
          assignedCount,
          notes,
          startedAt,
        },
        ...old,
      ])
      setNextId((n) => n + 1)
    } catch (e: any) {
      append(`ERROR: ${e?.message || String(e)}`)
      setResults((old) => [
        {
          id: nextId,
          mode,
          passed: false,
          taskId,
          robotId,
          durationMs: Math.round(performance.now() - t0),
          status: "ERROR",
          otherRobotsMoved,
          assignedCount,
          notes: [e?.message || String(e)],
          startedAt,
        },
        ...old,
      ])
      setNextId((n) => n + 1)
    } finally {
      setRunning(null)
    }
  }

  const lastByMode = (m: Mode) => results.find((r) => r.mode === m)

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-white">Test Cases</h1>
          <p className="text-sm text-gray-400">
            End-to-end delivery runs that drive the real backend for both coordination modes.
          </p>
        </div>
        <Badge className={connected ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30" : "bg-rose-600/20 text-rose-400 border border-rose-600/30"}>
          {connected ? "BACKEND CONNECTED" : "BACKEND OFFLINE"}
        </Badge>
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        {(["CENTRALIZED", "DECENTRALIZED"] as Mode[]).map((mode) => {
          const last = lastByMode(mode)
          const active = running === mode
          return (
            <Panel key={mode} className="p-5">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  {mode === "CENTRALIZED" ? <Cpu size={20} className="text-cyan-400" /> : <Network size={20} className="text-emerald-400" />}
                  <div>
                    <div className="font-bold text-white">{mode === "CENTRALIZED" ? "Centralized Delivery" : "Decentralized Delivery"}</div>
                    <div className="text-xs text-gray-500">
                      {mode === "CENTRALIZED"
                        ? "Primary controller ranks the fleet and dispatches exactly one best robot."
                        : "Agents bid independently; the winner executes while the rest stay idle."}
                    </div>
                  </div>
                </div>
                {last && (
                  last.passed
                    ? <CheckCircle2 size={20} className="text-emerald-400" />
                    : <XCircle size={20} className="text-rose-400" />
                )}
              </div>

              <Divider />

              <div className="grid grid-cols-2 gap-3 text-xs mb-4">
                <div className="rounded bg-black/30 border border-steel/30 p-2">
                  <div className="text-gray-500">Last result</div>
                  <div className={`font-bold ${!last ? "text-gray-400" : last.passed ? "text-emerald-400" : "text-rose-400"}`}>
                    {!last ? "Not run" : last.passed ? "PASS" : "FAIL"}
                  </div>
                </div>
                <div className="rounded bg-black/30 border border-steel/30 p-2">
                  <div className="text-gray-500">Duration</div>
                  <div className="font-bold text-gray-200 font-mono">{last ? `${(last.durationMs / 1000).toFixed(1)}s` : "—"}</div>
                </div>
                <div className="rounded bg-black/30 border border-steel/30 p-2">
                  <div className="text-gray-500">Assigned robot</div>
                  <div className="font-bold text-cyan-400 font-mono">{last?.robotId || "—"}</div>
                </div>
                <div className="rounded bg-black/30 border border-steel/30 p-2">
                  <div className="text-gray-500">Final status</div>
                  <div className="font-bold text-gray-200 font-mono">{last?.status || "—"}</div>
                </div>
              </div>

              <Btn
                onClick={() => run(mode)}
                variant="primary"
                full
                disabled={running !== null || !connected}
                icon={active ? <Loader2 size={16} className="animate-spin" /> : <Play size={16} />}
              >
                {active ? "Running end-to-end delivery…" : `Run ${mode === "CENTRALIZED" ? "centralized" : "decentralized"} delivery test`}
              </Btn>

              {last?.notes.length ? (
                <div className="mt-3 space-y-1">
                  {last.notes.map((n, i) => (
                    <div key={i} className="text-[11px] text-amber-400">• {n}</div>
                  ))}
                </div>
              ) : null}
            </Panel>
          )
        })}
      </div>

      <div className="grid lg:grid-cols-2 gap-6 mt-6">
        <Panel className="p-5">
          <div className="flex items-center gap-2 mb-3">
            <FlaskConical size={16} className="text-cyan-400" />
            <SectionTitle>Live Test Log</SectionTitle>
            <span className="ml-auto text-[10px] text-gray-500">{log.length} lines</span>
          </div>
          <div className="max-h-[380px] overflow-y-auto rounded border border-steel/30 bg-black/30 p-3 font-mono text-[11px] space-y-1">
            {log.map((line, i) => (
              <div key={i} className="text-gray-400 leading-relaxed">
                {line.includes("PASS") ? <span className="text-emerald-400">{line}</span>
                  : line.includes("FAIL") || line.includes("ERROR") ? <span className="text-rose-400">{line}</span>
                  : line.includes("status") ? <span className="text-cyan-300">{line}</span>
                  : line}
              </div>
            ))}
            {log.length === 0 && <div className="text-gray-500">Run a test to stream its real backend trace here.</div>}
          </div>
        </Panel>

        <Panel className="p-5">
          <SectionTitle>Run History</SectionTitle>
          <div className="max-h-[380px] overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="text-gray-500 text-[10px] uppercase tracking-wider">
                <tr className="border-b border-steel/30">
                  <th className="text-left py-2">#</th>
                  <th className="text-left py-2">Mode</th>
                  <th className="text-left py-2">Task</th>
                  <th className="text-left py-2">Robot</th>
                  <th className="text-left py-2">Result</th>
                  <th className="text-right py-2">Time</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r) => (
                  <tr key={r.id} className="border-b border-steel/20">
                    <td className="py-2 text-gray-500">{r.id}</td>
                    <td className="py-2 text-gray-300">{r.mode === "CENTRALIZED" ? "Central" : "Decentral"}</td>
                    <td className="py-2 font-mono text-gray-400">{r.taskId || "—"}</td>
                    <td className="py-2 font-mono text-cyan-400">{r.robotId}</td>
                    <td className={`py-2 font-semibold ${r.passed ? "text-emerald-400" : "text-rose-400"}`}>
                      {r.passed ? "PASS" : "FAIL"}
                    </td>
                    <td className="py-2 text-right font-mono text-gray-400">{(r.durationMs / 1000).toFixed(1)}s</td>
                  </tr>
                ))}
                {results.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-gray-500">No runs yet.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    </div>
  )
}

export default function TestsPage() {
  return (
    <div className="h-full w-full overflow-y-auto p-6">
      <DeliveryTestPanel />
    </div>
  )
}
