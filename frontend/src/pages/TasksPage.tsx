import { useCallback, useEffect, useState } from "react"
import { useSimStore } from "@/store/simulation"
import { listTasks, cancelTask } from "@/services/api"
import { Panel, SectionTitle, Divider, Btn, Badge } from "@/components/ui"
import { Package, RefreshCw, Clock, Bot } from "lucide-react"

const STATUS_COLOR: Record<string, string> = {
  PENDING: "bg-amber-500/20 text-amber-400 border border-amber-500/30",
  WAITING_FOR_INVENTORY: "bg-amber-500/20 text-amber-400 border border-amber-500/30",
  BIDDING: "bg-cyan-500/20 text-cyan-400 border border-cyan-500/30",
  ASSIGNED: "bg-cyan-500/20 text-cyan-400 border border-cyan-500/30",
  MOVING_TO_PICKUP: "bg-cyan-500/20 text-cyan-400 border border-cyan-500/30",
  PICKING: "bg-cyan-500/20 text-cyan-400 border border-cyan-500/30",
  MOVING_TO_DELIVERY: "bg-cyan-500/20 text-cyan-400 border border-cyan-500/30",
  DELIVERING: "bg-cyan-500/20 text-cyan-400 border border-cyan-500/30",
  COMPLETED: "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30",
  CANCELLED: "bg-gray-500/20 text-gray-400 border border-gray-500/30",
  FAILED: "bg-rose-600/20 text-rose-400 border border-rose-600/30",
}

export default function TasksPage() {
  const { tasks, setTasks } = useSimStore()
  const [list, setList] = useState<any[]>([])

  const load = useCallback(async () => {
    try {
      const d = await listTasks()
      setList(d)
      setTasks(d)
    } catch {}
  }, [setTasks])

  useEffect(() => {
    load()
  }, [load])

  // WebSocket state is authoritative — reflect live status/robot changes.
  useEffect(() => {
    if (tasks.length) setList(tasks)
  }, [tasks])

  const cancel = async (id: string) => {
    try {
      await cancelTask(id)
      const d = await listTasks()
      setList(d)
      setTasks(d)
    } catch (e: any) {
      alert("Could not cancel: " + e.message)
    }
  }

  const cancellable = (status: string) => !["COMPLETED", "CANCELLED"].includes(status)

  return (
    <div className="h-full w-full overflow-y-auto p-6">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-white">Task Management</h1>
          <p className="text-sm text-gray-400">All delivery tasks from the backend simulation.</p>
        </div>
        <Btn onClick={load} variant="ghost" icon={<RefreshCw size={16} />}>Refresh</Btn>
      </div>

      <Panel className="p-5">
        <SectionTitle>Task Register</SectionTitle>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-steel/40">
                <th className="pb-2 text-xs text-gray-500 uppercase">Task ID</th>
                <th className="pb-2 text-xs text-gray-500 uppercase">Cargo</th>
                <th className="pb-2 text-xs text-gray-500 uppercase">Qty</th>
                <th className="pb-2 text-xs text-gray-500 uppercase">Pickup Rack</th>
                <th className="pb-2 text-xs text-gray-500 uppercase">Destination</th>
                <th className="pb-2 text-xs text-gray-500 uppercase">Assigned Robot</th>
                <th className="pb-2 text-xs text-gray-500 uppercase">Status</th>
                <th className="pb-2 text-xs text-gray-500 uppercase text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {[...list].reverse().map((t) => (
                <tr key={t.task_id} className="border-b border-steel/10 hover:bg-black/20 transition-colors">
                  <td className="py-3 text-xs font-mono text-gray-300">{t.task_id}</td>
                  <td className="py-3 text-xs text-gray-300">{t.cargo_name}</td>
                  <td className="py-3 text-xs text-gray-300">{t.quantity}</td>
                  <td className="py-3 text-xs text-gray-300 font-mono">{t.pickup_rack_id || "—"}</td>
                  <td className="py-3 text-xs text-gray-300 font-mono">{t.destination_label || "—"}</td>
                  <td className="py-3 text-xs text-gray-300 font-mono">{t.assigned_robot_id || "—"}</td>
                  <td className="py-3"><Badge className={STATUS_COLOR[t.status] || "bg-gray-500/20 text-gray-400 border border-gray-500/30"}>{t.status}</Badge></td>
                  <td className="py-3 text-right">
                    {cancellable(t.status) && <Btn onClick={() => cancel(t.task_id)} size="small" variant="danger">Cancel</Btn>}
                  </td>
                </tr>
              ))}
              {list.length === 0 && <tr><td colSpan={8} className="py-8 text-center text-gray-500 text-xs">No tasks yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  )
}
