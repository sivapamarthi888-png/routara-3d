import { useEffect, useState } from "react"
import { useNavigate } from "react-router-dom"
import { useSimStore } from "@/store/simulation"
import { listTasks, createDelivery, cancelTask, listLocations, simStart, simState } from "@/services/api"
import { Panel, SectionTitle, Divider, Btn, Badge, InputField } from "@/components/ui"
import { Truck, Package, Clock, AlertCircle, RefreshCw, Bot, Plus, X } from "lucide-react"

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

type Location = { zone_id: string; label: string; x: number; z: number; row: number; col: number }

export default function DeliveryPage() {
  const navigate = useNavigate()
  const { tasks, setTasks, setSelectedTask } = useSimStore()
  const [list, setList] = useState<any[]>([])
  const [open, setOpen] = useState(false)
  const [locations, setLocations] = useState<Location[]>([])
  const [creating, setCreating] = useState(false)
  const [form, setForm] = useState({
    cargo_name: "Electronics Carton",
    cargo_type: "package",
    quantity: "1",
    weight: "1.0",
    priority: "3",
    zone_id: "",
  })

  const load = async () => {
    try {
      const d = await listTasks()
      setList(d)
      setTasks(d)
    } catch {}
  }

  useEffect(() => {
    load()
  }, [])

  useEffect(() => {
    if (tasks.length) setList(tasks)
  }, [tasks])

  useEffect(() => {
    listLocations()
      .then((locs: Location[]) => {
        const valid = Array.isArray(locs) ? locs : []
        setLocations(valid)
        if (valid.length) setForm((f) => ({ ...f, zone_id: f.zone_id || valid[0].zone_id }))
      })
      .catch(() => {})
  }, [])

  const selectedZone = locations.find((l) => l.zone_id === form.zone_id) || locations[0]

  const handleCreate = async () => {
    if (!selectedZone) {
      alert("No valid delivery zones available from the backend.")
      return
    }
    setCreating(true)
    try {
      const res = await createDelivery({
        cargo_name: form.cargo_name,
        cargo_type: form.cargo_type,
         quantity: Math.max(1, Number(form.quantity) || 0),
         weight: Math.max(0, Number(form.weight) || 0),
         priority: Math.min(5, Math.max(1, Number(form.priority) || 1)),
        destination_x: selectedZone.x,
        destination_z: selectedZone.z,
        destination_row: selectedZone.row,
        destination_col: selectedZone.col,
        destination_label: selectedZone.label,
        destination_method: "predefined",
      } as any)

      setSelectedTask(res.task_id)
      setOpen(false)
      await load()

      // Make sure the fleet is actually executing this delivery, then take the
      // operator straight to the Failure Lab so they can watch the robot stream.
      try {
        const st = await simState()
        if (!st?.running) await simStart(st?.mode || "DECENTRALIZED")
      } catch {}
      navigate("/failure-lab")
    } catch (e: any) {
      alert("Could not create delivery: " + (e?.message || e))
    } finally {
      setCreating(false)
    }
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
          <Btn onClick={() => setOpen(true)} variant="primary" icon={<Truck size={16} />}>+ New Delivery</Btn>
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
                <tr><td colSpan={8} className="py-8 text-center text-gray-500 text-xs">No deliveries yet. Create one above.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </Panel>

      {/* New delivery modal */}
      {open && (
        <div className="fixed inset-0 z-50">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setOpen(false)} />
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[460px] max-h-[85vh] overflow-y-auto bg-graphite-light border border-steel/50 rounded-2xl shadow-2xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-white flex items-center gap-2">
                <Plus size={20} className="text-cyan-400" /> New Delivery
              </h3>
              <button onClick={() => setOpen(false)} className="text-gray-500 hover:text-white">
                <X size={18} />
              </button>
            </div>
            <Divider />
            <div className="grid gap-3">
              <div>
                <label className="text-xs text-gray-400 block mb-1">Cargo Name</label>
                <InputField value={form.cargo_name} onChange={(e) => setForm({ ...form, cargo_name: e.target.value })} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-gray-400 block mb-1">Cargo Type</label>
                  <select className="input-field" value={form.cargo_type} onChange={(e) => setForm({ ...form, cargo_type: e.target.value })}>
                    <option>package</option>
                    <option>pallet</option>
                    <option>carton</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs text-gray-400 block mb-1">Priority</label>
                  <select className="input-field" value={form.priority} onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value }))}>
                    {[1, 2, 3, 4, 5].map((p) => <option key={p} value={p}>{p}</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-xs text-gray-400 block mb-1">Quantity</label>
                  <InputField type="number" min="1" value={form.quantity} onChange={(e) => setForm((f) => ({ ...f, quantity: e.target.value }))} />
                </div>
                <div>
                  <label className="text-xs text-gray-400 block mb-1">Weight (kg)</label>
                  <InputField type="number" min="0" value={form.weight} onChange={(e) => setForm((f) => ({ ...f, weight: e.target.value }))} />
                </div>
              </div>
              <div>
                <label className="text-xs text-gray-400 block mb-1">Destination</label>
                <select className="input-field" value={form.zone_id} onChange={(e) => setForm({ ...form, zone_id: e.target.value })}>
                  {locations.map((l) => (
                    <option key={l.zone_id} value={l.zone_id}>
                      {l.label} (R{l.row} C{l.col})
                    </option>
                  ))}
                </select>
              </div>
              <div className="rounded-lg border border-cyan-500/30 bg-cyan-500/5 p-3 text-[11px] text-gray-400">
                After confirming, the Failure Resilience Lab opens automatically with the live 2D delivery
                and the robot-to-robot communication feed.
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <Btn onClick={() => setOpen(false)} variant="ghost">Cancel</Btn>
                <Btn onClick={handleCreate} variant="primary" disabled={creating || !selectedZone}>
                  {creating ? "Dispatching…" : "Confirm & Watch Delivery"}
                </Btn>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
