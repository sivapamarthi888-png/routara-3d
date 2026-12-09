import { useEffect, useState } from "react"
import { useSimStore } from "@/store/simulation"
import { getLogs } from "@/services/api"
import { Panel, SectionTitle, Badge } from "@/components/ui"
import { Bot, Wifi, Radio } from "lucide-react"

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
}

export default function CommunicationPage() {
  const { robots, sim, connected } = useSimStore()
  const [events, setEvents] = useState<Ev[]>([])

  // Primary source: live events pushed in every WebSocket state snapshot.
  useEffect(() => {
    const live = (sim?.recent_events || []) as Ev[]
    if (live.length) setEvents([...live].reverse())
  }, [sim?.recent_events])

  // Fallback for a fresh page load before the next tick arrives.
  useEffect(() => {
    if (events.length) return
    getLogs(120)
      .then((rows: any[]) => setEvents(rows.map((r) => ({
        timestamp: r.timestamp,
        event_type: r.event_type,
        robot_id: r.robot_id,
        task_id: r.task_id,
        description: r.description,
      }))))
      .catch(() => {})
  }, [events.length])

  const online = robots.filter((r) => r.communication_status === "online").length
  const busy = robots.filter((r) => r.current_task_id).length

  return (
    <div className="h-full w-full overflow-y-auto p-6">
      <div className="flex items-end justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-white">Communication Network</h1>
          <p className="text-sm text-gray-400">Peer-to-peer traffic, task bids, collision negotiation and work handoffs.</p>
        </div>
        <Badge className={connected ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30" : "bg-rose-600/20 text-rose-400 border border-rose-600/30"}>
          {connected ? "WS CONNECTED" : "WS OFFLINE"}
        </Badge>
      </div>

      <div className="grid lg:grid-cols-3 gap-6">
        <div className="lg:col-span-1 space-y-4">
          <Panel className="p-5">
            <SectionTitle>Network Summary</SectionTitle>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded bg-black/30 border border-steel/30 p-3">
                <div className="text-gray-500">Online agents</div>
                <div className="text-xl font-bold text-emerald-400">{online}/{robots.length}</div>
              </div>
              <div className="rounded bg-black/30 border border-steel/30 p-3">
                <div className="text-gray-500">Carrying work</div>
                <div className="text-xl font-bold text-cyan-400">{busy}</div>
              </div>
              <div className="rounded bg-black/30 border border-steel/30 p-3">
                <div className="text-gray-500">Conflicts avoided</div>
                <div className="text-xl font-bold text-amber-400">{sim?.metrics?.collision_events ?? 0}</div>
              </div>
              <div className="rounded bg-black/30 border border-steel/30 p-3">
                <div className="text-gray-500">Task handoffs</div>
                <div className="text-xl font-bold text-rose-400">{sim?.metrics?.tasks_interrupted ?? 0}</div>
              </div>
            </div>
          </Panel>

          <Panel className="p-5">
            <SectionTitle>Robot Nodes</SectionTitle>
            <div className="grid grid-cols-2 gap-2">
              {robots.map((r) => (
                <div key={r.robot_id} className="p-2.5 rounded bg-black/30 border border-steel/30 flex items-center gap-2">
                  <div className="w-8 h-8 rounded-full border-2 flex items-center justify-center text-cyan-400 border-cyan-500/30 shrink-0">
                    <Bot size={16} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white truncate">{r.robot_id}</div>
                    <div className="text-[10px] text-gray-500 truncate">
                      {r.state}{r.current_task_id ? " · busy" : ""}
                    </div>
                  </div>
                  <span className={`ml-auto w-2 h-2 rounded-full shrink-0 ${r.communication_status === "online" ? "bg-emerald-400 shadow-[0_0_8px_#10b981]" : "bg-rose-500"}`} />
                </div>
              ))}
            </div>
          </Panel>
        </div>

        <Panel className="lg:col-span-2 p-5">
          <div className="flex items-center gap-2 mb-3">
            <Radio size={16} className="text-cyan-400" />
            <SectionTitle>Live Messages</SectionTitle>
            <span className="ml-auto text-[10px] text-gray-500">{events.length} messages</span>
          </div>
          <div className="max-h-[560px] overflow-y-auto space-y-1 font-mono text-[11px] bg-black/30 p-3 rounded border border-steel/30">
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
