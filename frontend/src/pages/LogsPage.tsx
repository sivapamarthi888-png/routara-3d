import { useEffect, useState } from "react"
import { useSimStore } from "@/store/simulation"
import { getLogs } from "@/services/api"
import { Panel, SectionTitle, Divider, Badge } from "@/components/ui"
import { FileText, Search, AlertCircle, Activity } from "lucide-react"

const SEV_COLOR: Record<string, string> = {
  info: "bg-cyan-500/20 text-cyan-400 border border-cyan-500/30",
  warning: "bg-amber-500/20 text-amber-400 border border-amber-500/30",
  error: "bg-rose-600/20 text-rose-400 border border-rose-600/30",
  critical: "bg-rose-600 text-white",
}

export default function LogsPage() {
  const [logs, setLogs] = useState<any[]>([])
  const [filter, setFilter] = useState("")

  useEffect(() => {
    getLogs(200).then(setLogs).catch(() => {})
  }, [])

  const filtered = logs.filter((l) => !filter || l.description.toLowerCase().includes(filter.toLowerCase()) || (l.robot_id || "").includes(filter))

  return (
    <div className="h-full w-full overflow-y-auto p-6">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2">
            <FileText size={24} className="text-cyan-400" /> System Logs
          </h1>
          <p className="text-sm text-gray-400">Authoritative simulation event log from the backend.</p>
        </div>
      </div>

      <Panel className="p-5">
        <SectionTitle>Logs</SectionTitle>
        <div className="mb-4">
          <input className="input-field w-full max-w-md" placeholder="Search events..." value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-steel/40">
                <th className="pb-2 text-xs text-gray-500 uppercase w-24">Timestamp</th>
                <th className="pb-2 text-xs text-gray-500 uppercase w-20">Type</th>
                <th className="pb-2 text-xs text-gray-500 uppercase w-16">Robot</th>
                <th className="pb-2 text-xs text-gray-500 uppercase w-16">Task</th>
                <th className="pb-2 text-xs text-gray-500 uppercase">Severity</th>
                <th className="pb-2 text-xs text-gray-500 uppercase">Description</th>
              </tr>
            </thead>
            <tbody>
              {[...filtered].reverse().map((l) => (
                <tr key={l.id} className="border-b border-steel/10 hover:bg-black/10 transition-colors">
                  <td className="py-2 text-xs font-mono text-gray-400">{new Date(l.timestamp).toLocaleTimeString()}</td>
                  <td className="py-2 text-xs text-gray-300 font-mono">{l.event_type}</td>
                  <td className="py-2 text-xs text-gray-300 font-mono">{l.robot_id || "—"}</td>
                  <td className="py-2 text-xs text-gray-300 font-mono">{l.task_id || "—"}</td>
                  <td className="py-2"><Badge className={SEV_COLOR[l.severity] || "bg-gray-500/20 text-gray-400"}>{l.severity}</Badge></td>
                  <td className="py-2 text-xs text-gray-300">{l.description}</td>
                </tr>
              ))}
              {filtered.length === 0 && <tr><td colSpan={6} className="py-8 text-center text-gray-500 text-xs">No logs.</td></tr>}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  )
}
