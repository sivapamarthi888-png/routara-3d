import { useEffect, useState } from "react"
import { useSimStore } from "@/store/simulation"
import { listTasks, createTask, cancelTask } from "@/services/api"
import { Panel, SectionTitle, Divider, Btn, Badge } from "@/components/ui"
import { Truck, Package, Clock, AlertCircle, RefreshCw, Bot } from "lucide-react"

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

export default function DeliveryPage() {
  const { tasks, setTasks } = useSimStore()
  const [list, setList] = useState<any[]>([])

  useEffect(() => {
    load()
  }, [])
  useEffect(() => {
    if (tasks.length) setList(tasks)
  }, [tasks])

  const load = async () => {
    try { const d = await listTasks(); setList(d); setTasks(d) } catch {}
  }

  const handleCreate = async () => {
    const name = prompt("Cargo name:")
    if (!name) return
    const type = prompt("Cargo type (package/pallet):", "package") || "package"
    const qty = Number(prompt("Quantity:", "1")) || 1
    const prio = Number(prompt("Priority (1-5):", "3")) || 3
    try {
      await createTask({ cargo_name: name, cargo_type: type, quantity: qty, priority: prio, destination_label: "DELIVERY-ZONE-01", destination_method: "predefined", destination_row: 2, destination_col: 5, destination_x: -22, destination_z: -26 })
      load()
    } catch (e: any) { alert(e.message) }
  }

  const handleCancel = async (id: string) => {
    if (!confirm("Cancel this delivery?")) return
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
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-white">Delivery Requests</h1>
          <p className="text-sm text-gray-400">Create and track warehouse deliveries. Operator picks the destination; robots handle the rest.</p>
        </div>
        <div className="flex gap-2">
          <Btn onClick={handleCreate} variant="primary" icon={<Truck size={16} />}>+ New Delivery</Btn>
          <Btn variant="ghost" onClick={load} icon={<RefreshCw size={16} />}>Refresh</Btn>
        </div>
      </div>

      <Panel className="p-5">
        <SectionTitle>All Deliveries</SectionTitle>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-steel/40">
                <th className="pb-2 text-xs text-gray-500 font-medium uppercase">Task ID</th>
                <th className="pb-2 text-xs text-gray-500 font-medium uppercase">Cargo</th>
                <th className="pb-2 text-xs text-gray-500 font-medium uppercase">Qty</th>
                <th className="pb-2 text-xs text-gray-500 font-medium uppercase">Pri.</th>
                <th className="pb-2 text-xs text-gray-500 font-medium uppercase">Destination</th>
                <th className="pb-2 text-xs text-gray-500 font-medium uppercase">Robot</th>
                <th className="pb-2 text-xs text-gray-500 font-medium uppercase">Status</th>
                <th className="pb-2 text-xs text-gray-500 font-medium uppercase text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {[...list].reverse().map((t) => (
                <tr key={t.task_id} className="border-b border-steel/10 hover:bg-black/20 transition-colors">
                  <td className="py-3 text-xs font-mono text-gray-300">{t.task_id}</td>
                  <td className="py-3 text-xs text-gray-300">{t.cargo_name}</td>
                  <td className="py-3 text-xs text-gray-300">{t.quantity}</td>
                  <td className="py-3 text-xs text-gray-300">{t.priority}</td>
                  <td className="py-3 text-xs text-gray-300 font-mono">{t.destination_label || "—"}</td>
                  <td className="py-3 text-xs text-gray-300 font-mono">{t.assigned_robot_id || "—"}</td>
                  <td className="py-3">
                    <Badge className={STATUS_COLOR[t.status] || "bg-gray-500/20 text-gray-400 border border-gray-500/30"}>{t.status}</Badge>
                  </td>
                  <td className="py-3 text-right">
                    {cancellable(t.status) && (
                      <Btn onClick={() => handleCancel(t.task_id)} size="small" variant="danger">Cancel</Btn>
                    )}
                  </td>
                </tr>
              ))}
              {list.length === 0 && (
                <tr><td colSpan={8} className="py-8 text-center text-gray-500 text-xs">No deliveries yet. Create one from the Warehouse page.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  )
}
