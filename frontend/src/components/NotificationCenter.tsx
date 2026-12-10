import { useEffect, useMemo, useRef, useState } from "react"
import { useSimStore } from "@/store/simulation"
import { Bell, X, CheckCheck, AlertTriangle, CheckCircle2, Info, ShieldAlert } from "lucide-react"

type Severity = "INFO" | "SUCCESS" | "WARNING" | "CRITICAL"

type Note = {
  key: string
  timestamp: string
  event_type: string
  robot_id: string | null
  description: string
  severity: Severity
}

const IGNORED = new Set([
  "PEER_UPDATE", "INVENTORY_RESERVED", "INVENTORY_UNAVAILABLE", "FLEET_RESET",
])

const CRITICAL = new Set([
  "ROBOT_FAILED", "ROBOT_FAILURE_INJECTED", "COMMUNICATION_LOST", "CONTROLLER_CRASH",
  "DEADLOCK_DETECTED", "NO_PATH", "NO_FEASIBLE_ROBOT",
])
const WARNING = new Set([
  "COLLISION_AVOIDED", "TASK_HANDOFF", "TASK_REDISTRIBUTED", "REROUTING",
  "NETWORK_DELAY", "PACKET_LOSS", "CHARGING_WAIT", "TASK_CANCELLED",
])
const SUCCESS = new Set([
  "DELIVERY_COMPLETED", "TASK_COMPLETED", "ROBOT_RECOVERED", "FAILOVER_COMPLETE",
  "COMMUNICATION_RESTORED", "CHARGING_COMPLETE", "ARRIVED_DELIVERY",
])

function severityOf(type: string): Severity {
  if (CRITICAL.has(type)) return "CRITICAL"
  if (WARNING.has(type)) return "WARNING"
  if (SUCCESS.has(type)) return "SUCCESS"
  return "INFO"
}

const STYLE: Record<Severity, { icon: any; cls: string; badge: string }> = {
  INFO: { icon: Info, cls: "text-cyan-400", badge: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30" },
  SUCCESS: { icon: CheckCircle2, cls: "text-emerald-400", badge: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" },
  WARNING: { icon: AlertTriangle, cls: "text-amber-400", badge: "bg-amber-500/15 text-amber-300 border-amber-500/30" },
  CRITICAL: { icon: ShieldAlert, cls: "text-rose-400", badge: "bg-rose-600/15 text-rose-300 border-rose-600/30" },
}

export default function NotificationCenter() {
  const events = useSimStore((s) => s.sim?.recent_events || [])
  const [notes, setNotes] = useState<Note[]>([])
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState<"ALL" | Severity>("ALL")
  const seen = useRef<Set<string>>(new Set())
  const mountedAt = useRef(Date.now())

  useEffect(() => {
    const fresh: Note[] = []
    for (const e of events as any[]) {
      const key = `${e.timestamp}|${e.event_type}|${e.robot_id || ""}|${e.description || ""}`
      if (seen.current.has(key)) continue
      seen.current.add(key)
      if (IGNORED.has(e.event_type)) continue
      const at = e.timestamp ? new Date(e.timestamp).getTime() : Date.now()
      if (Number.isNaN(at) || at < mountedAt.current - 1500) continue
      fresh.push({
        key,
        timestamp: e.timestamp || new Date().toISOString(),
        event_type: e.event_type,
        robot_id: e.robot_id || null,
        description: e.description || e.event_type,
        severity: (e.severity || "").toUpperCase() === "CRITICAL" ? "CRITICAL" : severityOf(e.event_type),
      })
    }
    if (fresh.length) setNotes((old) => [...fresh.reverse(), ...old].slice(0, 120))
  }, [events])

  const visible = useMemo(
    () => (filter === "ALL" ? notes : notes.filter((n) => n.severity === filter)),
    [notes, filter]
  )
  const unread = notes.length

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className="relative p-2 text-gray-400 hover:text-white hover:bg-steel/30 rounded-lg transition-colors"
        title="Robot activity notifications"
      >
        <Bell size={18} />
        {unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-cyan-500 text-graphite text-[9px] font-bold flex items-center justify-center">
            {unread > 99 ? "99" : unread}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-11 z-50 w-[420px] max-w-[calc(100vw-24px)] rounded-xl border border-steel/50 bg-graphite-light shadow-2xl overflow-hidden">
            <div className="flex items-center gap-2 px-3 py-2 border-b border-steel/40">
              <Bell size={14} className="text-cyan-400" />
              <span className="text-xs font-bold text-white">Live Notifications</span>
              <span className="text-[10px] text-gray-500">{notes.length}</span>
              <button
                onClick={() => { setNotes([]); setOpen(false) }}
                className="ml-auto flex items-center gap-1 text-[10px] text-gray-400 hover:text-white"
                title="Clear notifications"
              >
                <CheckCheck size={12} /> Clear
              </button>
              <button onClick={() => setOpen(false)} className="text-gray-500 hover:text-white">
                <X size={14} />
              </button>
            </div>

            <div className="flex gap-1 px-3 py-2 border-b border-steel/30">
              {(["ALL", "CRITICAL", "WARNING", "SUCCESS", "INFO"] as const).map((f) => (
                <button
                  key={f}
                  onClick={() => setFilter(f)}
                  className={`px-2 py-1 rounded text-[9px] font-semibold border ${
                    filter === f ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/50" : "text-gray-500 border-steel/30 hover:text-gray-300"
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>

            <div className="max-h-[420px] overflow-y-auto divide-y divide-steel/20">
              {visible.map((n) => {
                const s = STYLE[n.severity]
                const Icon = s.icon
                return (
                  <div key={n.key} className="px-3 py-2 flex gap-2 hover:bg-black/20">
                    <Icon size={13} className={`${s.cls} mt-0.5 shrink-0`} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className={`px-1.5 py-0.5 rounded border text-[8px] font-bold ${s.badge}`}>{n.severity}</span>
                        <span className="text-[10px] font-mono text-cyan-300">{n.event_type}</span>
                        {n.robot_id && <span className="text-[10px] text-gray-400">{n.robot_id}</span>}
                        <span className="ml-auto text-[9px] text-gray-600">
                          {new Date(n.timestamp).toLocaleTimeString()}
                        </span>
                      </div>
                      <div className="text-[10px] text-gray-400 leading-snug mt-0.5">{n.description}</div>
                    </div>
                  </div>
                )
              })}
              {visible.length === 0 && (
                <div className="px-3 py-10 text-center text-xs text-gray-500">
                  No notifications for this filter yet. Robot events appear here as they happen.
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
