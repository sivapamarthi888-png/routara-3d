import { useEffect, useState } from "react"
import { useSimStore } from "@/store/simulation"
import { listRobots, listTasks } from "@/services/api"
import { Panel, SectionTitle, Divider, Badge } from "@/components/ui"
import { Activity, Network, Bot, ShieldCheck, Cpu } from "lucide-react"

export default function CoordinationPage() {
  const { robots, tasks } = useSimStore()
  const [events, setEvents] = useState<string[]>([])

  useEffect(() => {
    const t = setInterval(() => {
      const now = new Date().toLocaleTimeString()
      const active = robots.filter((r) => r.state !== "IDLE" && r.state !== "OFFLINE")
      setEvents((old) => [
        `[${now}] Coordination cycle: ${active.length} agents active`,
        ...old
      ].slice(0, 30))
    }, 2000)
    return () => clearInterval(t)
  }, [robots])

  return (
    <div className="h-full w-full overflow-y-auto p-6">
      <h1 className="text-2xl font-bold text-white mb-6">AI Coordination Center</h1>
      <div className="grid lg:grid-cols-3 gap-6">
        <Panel className="lg:col-span-2 p-5">
          <SectionTitle>Live Coordination Events</SectionTitle>
          <div className="max-h-[500px] overflow-y-auto space-y-1 font-mono text-xs bg-black/30 p-3 rounded border border-steel/30">
            {events.map((e, i) => <div key={i}>{e}</div>)}
            {events.length === 0 && <div className="text-gray-500">Waiting for coordination events...</div>}
          </div>
        </Panel>

        <Panel className="lg:col-span-1 p-5">
          <SectionTitle>Coordination Mechanisms</SectionTitle>
          <div className="space-y-4">
            <div className="p-3 rounded bg-black/30 border border-steel/30">
              <div className="flex items-center gap-2 mb-2"><Bot size={18} className="text-cyan-400" /><span className="font-semibold text-sm">Distributed Task Bidding</span></div>
              <p className="text-xs text-gray-400">Robots independently compute bids using distance, battery, energy, workload.</p>
            </div>
            <div className="p-3 rounded bg-black/30 border border-steel/30">
              <div className="flex items-center gap-2 mb-2"><Activity size={18} className="text-cyan-400" /><span className="font-semibold text-sm">MAPF Time Reservations</span></div>
              <p className="text-xs text-gray-400">Time-based reservation table prevents same-cell and head-on conflicts.</p>
            </div>
            <div className="p-3 rounded bg-black/30 border border-steel/30">
              <div className="flex items-center gap-2 mb-2"><ShieldCheck size={18} className="text-cyan-400" /><span className="font-semibold text-sm">Deadlock Detection</span></div>
              <p className="text-xs text-gray-400">Circular wait detection with automatic recovery.</p>
            </div>
            <div className="p-3 rounded bg-black/30 border border-steel/30">
              <div className="flex items-center gap-2 mb-2"><Cpu size={18} className="text-cyan-400" /><span className="font-semibold text-sm">Dynamic Rerouting</span></div>
              <p className="text-xs text-gray-400">Routes recalculated on reservation conflicts.</p>
            </div>
          </div>
        </Panel>
      </div>
    </div>
  )
}
