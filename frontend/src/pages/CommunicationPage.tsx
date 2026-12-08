import { useEffect, useState } from "react"
import { useSimStore } from "@/store/simulation"
import { Panel, SectionTitle, Divider, Badge } from "@/components/ui"
import { Network, Bot, Wifi, Activity, Link } from "lucide-react"

export default function CommunicationPage() {
  const { robots } = useSimStore()
  const [msgs, setMsgs] = useState<string[]>([])

  useEffect(() => {
    const t = setInterval(() => {
      const now = new Date().toLocaleTimeString()
      const r = robots[Math.floor(Math.random() * robots.length)]
      const types = ["heartbeat", "position_update", "task_bid", "reservation_request", "reservation_approval"]
      const type = types[Math.floor(Math.random() * types.length)]
      setMsgs((old) => [`[${now}] ${r.robot_id} → ${type}`, ...old].slice(0, 40))
    }, 1500)
    return () => clearInterval(t)
  }, [robots])

  return (
    <div className="h-full w-full overflow-y-auto p-6">
      <h1 className="text-2xl font-bold text-white mb-6">Communication Network</h1>
      <div className="grid lg:grid-cols-3 gap-6">
        <Panel className="lg:col-span-2 p-5">
          <SectionTitle>Robot Nodes</SectionTitle>
          <div className="grid grid-cols-3 gap-3">
            {robots.map((r) => (
              <div key={r.robot_id} className="p-3 rounded bg-black/30 border border-steel/30 flex flex-col items-center gap-2">
                <div className="w-10 h-10 rounded-full border-2 flex items-center justify-center text-cyan-400 font-bold border-cyan-500/30">
                  <Bot size={20} />
                </div>
                <div className="text-xs font-bold text-white">{r.robot_id}</div>
                <div className="text-[10px] text-gray-400">{r.communication_status.toUpperCase()}</div>
                <span
                  className={`w-2.5 h-2.5 rounded-full ${
                    r.communication_status === "online" ? "bg-emerald-400 shadow-[0_0_8px_#10b981]" : "bg-rose-500"
                  }`}
                />
              </div>
            ))}
          </div>
        </Panel>

        <Panel className="lg:col-span-1 p-5">
          <SectionTitle>Live Messages</SectionTitle>
          <div className="max-h-[400px] overflow-y-auto space-y-1 font-mono text-xs bg-black/30 p-3 rounded border border-steel/30">
            {msgs.map((m, i) => <div key={i}>{m}</div>)}
            {msgs.length === 0 && <div className="text-gray-500">No traffic.</div>}
          </div>
        </Panel>
      </div>
    </div>
  )
}
