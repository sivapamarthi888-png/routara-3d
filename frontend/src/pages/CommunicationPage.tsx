import { useEffect, useState } from "react"
import { useSimStore } from "@/store/simulation"
import { getLogs, getNetwork, setNetworkMode } from "@/services/api"
import { Panel, SectionTitle, Badge, Btn } from "@/components/ui"
import { Bot, Wifi, Radio, Activity, RefreshCw, AlertTriangle, ArrowUp, ArrowDown } from "lucide-react"

type Ev = {
  timestamp?: string
  event_type: string
  robot_id?: string | null
  task_id?: string | null
  description: string
}

const COLOR: Record<string, string> = {
  COLLISION_AVOIDED: "text-amber-400",
  TASK_REDISTRIBUTED: "text-amber-400",
  TASK_HANDOFF: "text-amber-400",
  BID_SUBMITTED: "text-cyan-400",
  CENTRAL_DISPATCH: "text-cyan-400",
  TASK_ASSIGNED: "text-emerald-400",
  TASK_COMPLETED: "text-emerald-400",
  DELIVERY_COMPLETED: "text-emerald-400",
  ROBOT_FAILURE_INJECTED: "text-rose-400",
  ROBOT_FAILED: "text-rose-400",
  TASK_CANCELLED: "text-rose-400",
  COMMUNICATION_LOST: "text-rose-400",
  COMMUNICATION_RESTORED: "text-emerald-400",
  NETWORK_DELAY: "text-amber-400",
  PACKET_LOSS: "text-amber-400",
}

const MODES = ["online", "offline", "delayed", "lossy"] as const

function latencyClass(ms: number) {
  if (ms >= 900) return "text-rose-400"
  if (ms >= 200) return "text-amber-400"
  return "text-emerald-400"
}

export default function CommunicationPage() {
  const { robots, sim, connected, setState } = useSimStore()
  const [events, setEvents] = useState<Ev[]>([])
  const [network, setNetwork] = useState<any>(null)
  const [busy, setBusy] = useState<string | null>(null)

  // Network state is owned by the backend; the live snapshot is the fast path,
  // the REST endpoint is the authoritative fallback.
  useEffect(() => {
    if (sim?.network) setNetwork(sim.network)
  }, [sim?.network])

  const refresh = () => {
    getNetwork().then(setNetwork).catch(() => {})
    getLogs(120)
      .then((rows: any[]) => setEvents(rows.map((r) => ({
        timestamp: r.timestamp,
        event_type: r.event_type,
        robot_id: r.robot_id,
        task_id: r.task_id,
        description: r.description,
      }))))
      .catch(() => {})
  }

  useEffect(() => {
    refresh()
    const t = setInterval(refresh, 4000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    const live = (sim?.recent_events || []) as Ev[]
    if (live.length) setEvents([...live].reverse())
  }, [sim?.recent_events])

  const applyMode = async (robotId: string, mode: string) => {
    setBusy(`${robotId}:${mode}`)
    try {
      await setNetworkMode(robotId, mode)
      const next = await getNetwork().catch(() => null)
      if (next) setNetwork(next)
    } finally {
      setBusy(null)
    }
  }

  const online = network?.online ?? robots.filter((r) => r.communication_status === "online").length
  const total = network?.total ?? robots.length
  const reliability = network ? (network.reliability * 100).toFixed(1) : "100.0"
  const health = network?.health || "healthy"
  const healthCls = health === "healthy"
    ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
    : health === "degraded"
      ? "bg-amber-500/20 text-amber-400 border border-amber-500/30"
      : "bg-rose-600/20 text-rose-400 border border-rose-600/30"

  return (
    <div className="h-full w-full overflow-y-auto p-6">
      <div className="flex flex-wrap items-end justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-white">Communication Network</h1>
          <p className="text-sm text-gray-400">Peer-to-peer traffic, message delivery, latency, packet loss and live connectivity controls.</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge className={healthCls}>NETWORK {health.toUpperCase()}</Badge>
          <Badge className={connected ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30" : "bg-rose-600/20 text-rose-400 border border-rose-600/30"}>
            {connected ? "WS CONNECTED" : "WS OFFLINE"}
          </Badge>
          <Btn variant="ghost" size="small" onClick={refresh} icon={<RefreshCw size={14} />}>Refresh</Btn>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-6 gap-3 mb-5">
        <MetricTile label="Online agents" value={`${online}/${total}`} accent="text-emerald-400" />
        <MetricTile label="Messages sent" value={String(network?.sent ?? 0)} accent="text-cyan-400" icon={<ArrowUp size={12} />} />
        <MetricTile label="Delivered" value={String(network?.received ?? 0)} accent="text-emerald-400" icon={<ArrowDown size={12} />} />
        <MetricTile label="Failed" value={String(network?.failed ?? 0)} accent="text-rose-400" />
        <MetricTile label="Delayed" value={String(network?.delayed ?? 0)} accent="text-amber-400" />
        <MetricTile label="Reliability" value={`${reliability}%`} accent="text-cyan-300" />
      </div>

      <div className="grid lg:grid-cols-3 gap-6">
        <div className="lg:col-span-1 space-y-4">
          <Panel className="p-5">
            <SectionTitle>Network Summary</SectionTitle>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <Summary label="Carrying work" value={String(robots.filter((r) => r.current_task_id).length)} cls="text-cyan-400" />
              <Summary label="Conflicts avoided" value={String(sim?.metrics?.collision_events ?? 0)} cls="text-amber-400" />
              <Summary label="Task handoffs" value={String(sim?.metrics?.tasks_interrupted ?? 0)} cls="text-rose-400" />
              <Summary label="Heartbeat window" value="2.0 s" cls="text-gray-300" />
            </div>
          </Panel>

          <Panel className="p-5">
            <SectionTitle>Robot Nodes &amp; Link Control</SectionTitle>
            <div className="space-y-2">
              {(network?.agents || []).map((a: any) => {
                const robot = robots.find((r) => r.robot_id === a.robot_id)
                const isBusy = busy?.startsWith(a.robot_id)
                return (
                  <div key={a.robot_id} className="rounded-lg bg-black/30 border border-steel/30 p-2.5">
                    <div className="flex items-center gap-2">
                      <div className="w-7 h-7 rounded-full border-2 flex items-center justify-center text-cyan-400 border-cyan-500/30 shrink-0">
                        <Bot size={14} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-white">{a.robot_id}</div>
                        <div className="text-[10px] text-gray-500 truncate">
                          {robot?.state || a.state} · hb {a.heartbeat_age}s · {a.latency_ms} ms
                        </div>
                      </div>
                      <span className={`w-2 h-2 rounded-full shrink-0 ${
                        a.communication_status === "online" ? "bg-emerald-400 shadow-[0_0_8px_#10b981]"
                          : a.communication_status === "offline" ? "bg-rose-500"
                          : "bg-amber-400"
                      }`} />
                    </div>
                    <div className="grid grid-cols-4 gap-1 mt-2 text-[9px] font-mono">
                      <span className="text-cyan-400">↑{a.messages_sent}</span>
                      <span className="text-emerald-400">↓{a.messages_received}</span>
                      <span className={a.messages_failed ? "text-rose-400" : "text-gray-500"}>✕{a.messages_failed}</span>
                      <span className={a.messages_delayed ? "text-amber-400" : "text-gray-500"}>⌛{a.messages_delayed}</span>
                    </div>
                    <div className="flex gap-1 mt-2">
                      {MODES.map((m) => (
                        <button
                          key={m}
                          disabled={isBusy || a.comm_mode === m}
                          onClick={() => applyMode(a.robot_id, m)}
                          className={`flex-1 px-1 py-1 rounded text-[9px] font-semibold border transition-colors disabled:opacity-40 ${
                            a.comm_mode === m
                              ? m === "online" ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/50"
                                : "bg-rose-500/20 text-rose-300 border-rose-500/50"
                              : "border-steel/40 text-gray-400 hover:text-white hover:border-cyan-500/50"
                          }`}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                  </div>
                )
              })}
              {(!network?.agents || network.agents.length === 0) && (
                <div className="text-xs text-gray-500">Waiting for network telemetry…</div>
              )}
            </div>
          </Panel>
        </div>

        <Panel className="lg:col-span-2 p-5">
          <div className="flex items-center gap-2 mb-3">
            <Radio size={16} className="text-cyan-400" />
            <SectionTitle>Live Messages</SectionTitle>
            <span className="ml-auto text-[10px] text-gray-500">{events.length} messages</span>
          </div>
          <div className="max-h-[640px] overflow-y-auto space-y-1 font-mono text-[11px] bg-black/30 p-3 rounded border border-steel/30">
            {events.map((e, i) => (
              <div key={`${e.timestamp || ""}-${i}`} className="leading-relaxed">
                <span className="text-gray-600">[{e.timestamp ? new Date(e.timestamp).toLocaleTimeString() : "--:--:--"}]</span>{" "}
                <span className={COLOR[e.event_type] || "text-gray-400"}>{e.event_type}</span>{" "}
                {e.robot_id && <span className="text-cyan-300">{e.robot_id}</span>}{" "}
                <span className="text-gray-400">{e.description}</span>
              </div>
            ))}
            {events.length === 0 && <div className="text-gray-500">No traffic yet — start the simulation or place a delivery.</div>}
          </div>
        </Panel>
      </div>
    </div>
  )
}

function MetricTile({ label, value, accent, icon }: { label: string; value: string; accent: string; icon?: React.ReactNode }) {
  return (
    <Panel className="p-3">
      <div className="flex items-center gap-1 text-[9px] uppercase tracking-wider text-gray-500">
        {icon}{label}
      </div>
      <div className={`text-xl font-bold font-mono ${accent}`}>{value}</div>
    </Panel>
  )
}

function Summary({ label, value, cls }: { label: string; value: string; cls: string }) {
  return (
    <div className="rounded bg-black/30 border border-steel/30 p-3">
      <div className="text-gray-500">{label}</div>
      <div className={`text-xl font-bold ${cls}`}>{value}</div>
    </div>
  )
}
