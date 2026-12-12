import { useEffect, useMemo, useRef, useState } from "react"
import { useSimStore } from "@/store/simulation"
import {
  getScenario, startScenario, resetScenario, listWarehouseLocations,
} from "@/services/api"
import { Panel, SectionTitle, Divider, Btn, Badge } from "@/components/ui"
import InteractiveWarehouse from "@/warehouse/WarehouseScene"
import CameraButtons from "@/warehouse/CameraButtons"
import {
  AlertTriangle, Play, RefreshCw, Bot, Truck, Activity, CheckCircle2, XCircle,
} from "lucide-react"

type Def = { name: string; description: string; method?: string }

const FALLBACK_DEFS: Record<string, Def> = {
  centralized_normal: {
    name: "Normal Centralized",
    description: "One central controller evaluates every available robot and dispatches the delivery to exactly one suitable robot.",
  },
  centralized_problematic: {
    name: "Problematic Centralized — Duplicate Assignment",
    description: "Two equally eligible robots both receive the same task ID and converge on the same pickup, producing a collision and an undelivered product.",
  },
  decentralized_normal: {
    name: "Normal Decentralized",
    description: "Robots exchange bids and collectively select one suitable robot to complete the delivery.",
  },
  decentralized_multi_assignment: {
    name: "Coordinated Decentralized — Multiple Assignment",
    description: "Two robots receive the same task, coordinate priority and route choice, and avoid collision through waiting and yielding.",
  },
}

const SCENARIO_IDS = [
  "centralized_normal",
  "centralized_problematic",
  "decentralized_normal",
  "decentralized_multi_assignment",
]

export default function ScenarioPage() {
  const { sim, robots, tasks } = useSimStore()
  const [server, setServer] = useState<any>(null)
  const [defs, setDefs] = useState<Record<string, Def>>(FALLBACK_DEFS)
  const [pickupItems, setPickupItems] = useState<any[]>([])
  const [destinations, setDestinations] = useState<any[]>([])
  const [productId, setProductId] = useState("")
  const [pickupId, setPickupId] = useState("")
  const [destId, setDestId] = useState("")
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [collisionShot, setCollisionShot] = useState(false)
  const refreshing = useRef(false)

  const refresh = () => {
    if (refreshing.current) return
    refreshing.current = true
    getScenario().then((d: any) => {
      if (d?.definitions) setDefs(d.definitions)
      setServer(d)
    }).catch(() => {}).finally(() => {
      refreshing.current = false
    })
  }

  useEffect(() => {
    refresh()
    listWarehouseLocations().then((d: any) => {
      const pickup = d?.pickup || []
      const dest = d?.destinations || []
      setPickupItems(pickup)
      setDestinations(dest)
      if (pickup.length) {
        setPickupId((v) => v || pickup[0].item_id)
        setProductId((v) => v || pickup[0].item_id)
      }
      if (dest.length) setDestId((v) => v || (dest[0].location_id || dest[0].zone_id))
    }).catch(() => {})
    const t = setInterval(refresh, 3000)
    return () => clearInterval(t)
  }, [])

  const scenarioState = (sim?.scenario as any) || server
  const live = scenarioState?.scenario || null
  const activeId = live?.id as string | undefined
  const events = (scenarioState?.events || []) as any[]
  const comparison = scenarioState?.comparison || {}
  const duplicate = scenarioState?.duplicate || null
  const collision = live?.collision || duplicate?.collision || null
  const activeTask = (tasks || []).find((t: any) => t.task_id === live?.task_id) || null
  const activeComparison = activeId ? comparison?.[activeId] : null
  const assignedIds: string[] = useMemo(() => {
    if (duplicate?.robot_ids?.length) return duplicate.robot_ids
    if (activeTask?.assigned_robot_ids?.length) return activeTask.assigned_robot_ids
    if (activeTask?.assigned_robot_id) return [activeTask.assigned_robot_id]
    return activeComparison?.assigned_robots || []
  }, [duplicate, activeTask, activeComparison])

  useEffect(() => {
    if (collision) setCollisionShot(true)
    if (!activeId) setCollisionShot(false)
  }, [collision, activeId])

  const selectedProduct = pickupItems.find((p) => p.item_id === productId)
    || pickupItems.find((p) => p.item_id === pickupId)
    || pickupItems[0]
  const selectedPickup = pickupItems.find((p) => p.item_id === pickupId)
    || selectedProduct
  const selectedDest = destinations.find((d) => (d.location_id || d.zone_id) === destId)
    || destinations[0]

  const chooseProduct = (itemId: string) => {
    setProductId(itemId)
    setPickupId(itemId)
  }
  const choosePickup = (itemId: string) => {
    setPickupId(itemId)
    const item = pickupItems.find((p) => p.item_id === itemId)
    if (item?.item_id) setProductId(item.item_id)
  }

  const start = async (id: string) => {
    if (!selectedPickup || !selectedDest) {
      setMessage("Select a product, pickup location and destination before starting.")
      return
    }
    setBusy(id)
    setMessage(null)
    try {
      await startScenario(id, {
        cargo_name: selectedPickup.name || selectedPickup.label || "Selected Product",
        cargo_type: selectedPickup.category || "package",
        quantity: 1,
        weight: 1,
        priority: 3,
        destination_x: selectedDest.x,
        destination_z: selectedDest.z,
        destination_row: selectedDest.row,
        destination_col: selectedDest.col,
        destination_label: selectedDest.label,
        destination_method: "predefined",
        pickup_location_id: selectedPickup.item_id,
        pickup_item_id: selectedPickup.item_id,
        pickup_rack_id: selectedPickup.rack_id,
        item_id: selectedPickup.item_id,
      })
      setMessage(`${defs[id]?.name || id} started with ${selectedPickup.name || selectedPickup.label}.`)
      refresh()
    } catch (e: any) {
      setMessage(e?.message || String(e))
    } finally {
      setBusy(null)
    }
  }

  const reset = async (id: string) => {
    setBusy(id)
    setMessage(null)
    try {
      await resetScenario(id)
      setServer(null)
      setCollisionShot(false)
      setMessage("Scenario reset. Robot positions, statuses and task register restored.")
      refresh()
    } catch (e: any) {
      setMessage(e?.message || String(e))
    } finally {
      setBusy(null)
    }
  }

  const isActive = (id: string) => activeId === id
  const statusBadge = (id: string) => {
    if (!isActive(id)) return null
    const status = live?.status || "running"
    const cls = status === "collision"
      ? "bg-rose-500/20 text-rose-400 border border-rose-500/30"
      : status === "paused"
        ? "bg-amber-500/20 text-amber-400 border border-amber-500/30"
        : status === "stopped"
          ? "bg-gray-500/20 text-gray-400 border border-gray-500/30"
          : "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
    return <Badge className={cls}>{status.toUpperCase()}</Badge>
  }

  const cmp = (id: string, key: string, fallback = "—") => {
    const value = comparison?.[id]?.[key]
    return value === undefined || value === null || value === "" ? fallback : String(value)
  }

  const comparisonRows = [
    { label: "Robots assigned to the task", normal: cmp("centralized_normal", "robots_assigned"), problematic: cmp("centralized_problematic", "robots_assigned") },
    { label: "Task assignment", normal: cmp("centralized_normal", "task_assignment"), problematic: cmp("centralized_problematic", "task_assignment") },
    { label: "Robot movement", normal: cmp("centralized_normal", "robot_movement"), problematic: cmp("centralized_problematic", "robot_movement") },
    { label: "Collision", normal: cmp("centralized_normal", "collision"), problematic: cmp("centralized_problematic", "collision") },
    { label: "Delivery result", normal: cmp("centralized_normal", "delivery_result"), problematic: cmp("centralized_problematic", "delivery_result") },
    { label: "Final robot state", normal: cmp("centralized_normal", "final_state"), problematic: cmp("centralized_problematic", "final_state") },
  ]

  return (
    <div className="h-full w-full overflow-y-auto p-6">
      <div className="flex flex-wrap items-end justify-between gap-3 mb-5">
        <div>
          <h1 className="text-2xl font-bold text-white mb-1">Scenario Simulator</h1>
          <p className="text-sm text-gray-400">
            Centralized and decentralized delivery scenarios driven by the real simulation engine.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge className={collision
            ? "bg-rose-500/20 text-rose-400 border border-rose-500/30"
            : live
              ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
              : "bg-gray-500/20 text-gray-400 border border-gray-500/30"}>
            {collision ? "COLLISION" : live ? (live.status || "RUNNING").toUpperCase() : "IDLE"}
          </Badge>
          <Btn variant="ghost" size="small" onClick={refresh} icon={<RefreshCw size={14} />}>Refresh</Btn>
        </div>
      </div>

      {message && (
        <div className="mb-4 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-200">
          {message}
        </div>
      )}

      <Panel className="p-5 mb-6">
        <SectionTitle>Delivery Request</SectionTitle>
        <p className="text-[11px] text-gray-500 mt-1 mb-3">
          The operator selects the product, its pickup location and the destination. Robot allocation stays automatic.
        </p>
        <div className="grid md:grid-cols-3 gap-3">
          <label className="block">
            <span className="block text-[10px] uppercase tracking-wider text-gray-500 mb-1">Product</span>
            <select className="input-field text-xs w-full" value={selectedProduct?.item_id || ""} onChange={(e) => chooseProduct(e.target.value)}>
              {pickupItems.map((p) => (
                <option key={p.item_id} value={p.item_id}>
                  {p.name || p.label} {p.available != null ? `· ${p.available} avail` : ""}
                </option>
              ))}
              {pickupItems.length === 0 && <option value="">No products available</option>}
            </select>
          </label>
          <label className="block">
            <span className="block text-[10px] uppercase tracking-wider text-gray-500 mb-1">Pickup Location</span>
            <select className="input-field text-xs w-full" value={selectedPickup?.item_id || ""} onChange={(e) => choosePickup(e.target.value)}>
              {pickupItems.map((p) => (
                <option key={p.item_id} value={p.item_id}>
                  {p.short_label || p.label} · R{p.row} C{p.col}
                </option>
              ))}
              {pickupItems.length === 0 && <option value="">No pickup locations</option>}
            </select>
          </label>
          <label className="block">
            <span className="block text-[10px] uppercase tracking-wider text-gray-500 mb-1">Destination</span>
            <select className="input-field text-xs w-full" value={selectedDest ? (selectedDest.location_id || selectedDest.zone_id) : ""} onChange={(e) => setDestId(e.target.value)}>
              {destinations.map((d) => (
                <option key={d.location_id || d.zone_id} value={d.location_id || d.zone_id}>
                  {d.label} · R{d.row} C{d.col}
                </option>
              ))}
              {destinations.length === 0 && <option value="">No destinations</option>}
            </select>
          </label>
        </div>
      </Panel>

      <div className="grid lg:grid-cols-2 gap-4 mb-6">
        {SCENARIO_IDS.map((id) => {
          const def = defs[id] || FALLBACK_DEFS[id]
          const active = isActive(id)
          const item = comparison?.[id]
          return (
            <Panel key={id} className={`p-5 ${active ? "border-cyan-500/50" : ""}`}>
              <div className="flex items-start gap-2">
                <div className="flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-sm font-bold text-white">{def?.name || id}</h2>
                    {statusBadge(id)}
                  </div>
                  <p className="text-[11px] text-gray-400 mt-1 leading-snug">{def?.description}</p>
                </div>
                {id.includes("multi_assignment") || id === "centralized_problematic"
                  ? <AlertTriangle size={18} className="text-amber-400 shrink-0" />
                  : <CheckCircle2 size={18} className="text-emerald-400 shrink-0" />}
              </div>

              {item && (
                <div className="mt-3 grid grid-cols-2 gap-2 text-[10px]">
                  <div className="rounded border border-steel/30 bg-black/30 p-2">
                    <div className="text-gray-500 uppercase tracking-wider">Assigned</div>
                    <div className="font-mono text-cyan-300">{item.robots_assigned ?? 0} robot(s)</div>
                  </div>
                  <div className="rounded border border-steel/30 bg-black/30 p-2">
                    <div className="text-gray-500 uppercase tracking-wider">Result</div>
                    <div className={`font-mono ${item.collision === "Yes" ? "text-rose-400" : "text-emerald-300"}`}>{item.delivery_result || "—"}</div>
                  </div>
                </div>
              )}

              {id === "centralized_problematic" && duplicate?.eligibility?.length > 0 && (
                <div className="mt-3 rounded border border-amber-500/30 bg-amber-500/5 p-2 text-[10px] text-amber-200/90">
                  <div className="uppercase tracking-wider text-amber-500 mb-1">Identical eligibility</div>
                  {duplicate.eligibility.map((e: any) => (
                    <div key={e.robot_id} className="font-mono leading-relaxed">
                      {e.robot_id}: distance {e.distance_cells} cells · battery {e.battery}% · {e.health}
                    </div>
                  ))}
                </div>
              )}

              <div className="mt-4 flex gap-2">
                <Btn onClick={() => start(id)} variant={id === "centralized_problematic" ? "danger" : "primary"}
                  disabled={!!busy} icon={<Play size={14} />} full>
                  {busy === id ? "Starting…" : "Start Simulation"}
                </Btn>
                <Btn onClick={() => reset(id)} variant="ghost" disabled={!!busy} icon={<RefreshCw size={14} />} full>
                  Reset Simulation
                </Btn>
              </div>
            </Panel>
          )
        })}
      </div>

      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 space-y-4">
          <Panel className="p-4">
            <SectionTitle>Live 3D Warehouse</SectionTitle>
            <div className="relative mt-2 h-[360px] bg-black/40 rounded-lg border border-steel/40 overflow-hidden">
              <InteractiveWarehouse />
              <div className="absolute bottom-2 left-2 z-10">
                <CameraButtons />
              </div>
              {collisionShot && collision && (
                <div className="absolute top-2 left-2 right-2 z-10 rounded-lg border border-rose-500/60 bg-rose-950/80 px-3 py-2 text-[11px] text-rose-200 shadow-lg">
                  <div className="flex items-center gap-2 font-bold text-rose-300">
                    <AlertTriangle size={14} /> COLLISION — BOTH ROBOTS STOPPED
                  </div>
                  <div className="mt-1 font-mono">
                    {(collision.robot_ids || []).join(" + ")} · {collision.task_id}
                  </div>
                  <div className="text-rose-300/80">Product not delivered. Reset the scenario to restore the fleet.</div>
                </div>
              )}
            </div>
            <div className="mt-2 text-[10px] text-gray-500">
              The 3D view is driven directly by backend telemetry. Collided robots stay frozen at their final positions.
            </div>
          </Panel>

          <Panel className="p-4">
            <div className="flex items-center gap-2 mb-2">
              <Activity size={15} className="text-cyan-400" />
              <SectionTitle>Simulation Event Log</SectionTitle>
              <span className="ml-auto text-[10px] text-gray-500">{events.length} events</span>
            </div>
            <div className="max-h-64 overflow-y-auto rounded border border-steel/30 bg-black/30 p-2 font-mono text-[10px] space-y-1">
              {[...events].reverse().map((e, i) => (
                <div key={`${e.timestamp}-${i}`} className="leading-snug">
                  <span className="text-gray-600">[{e.timestamp ? new Date(e.timestamp).toLocaleTimeString() : "--:--:--"}]</span>{" "}
                  <span className={e.severity === "critical" ? "text-rose-400" : e.severity === "warning" ? "text-amber-400" : e.severity === "success" ? "text-emerald-400" : "text-gray-400"}>
                    {e.description}
                  </span>
                </div>
              ))}
              {events.length === 0 && <div className="text-gray-500">Start a centralized scenario to generate real event history.</div>}
            </div>
          </Panel>
        </div>

        <div className="lg:col-span-7 space-y-4">
          <Panel className="p-4">
            <div className="flex items-center gap-2 mb-3">
              <Bot size={15} className="text-cyan-400" />
              <SectionTitle>Robot Status</SectionTitle>
              <span className="ml-auto text-[10px] text-gray-500">{robots.length} robots</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[11px]">
                <thead className="text-[9px] uppercase tracking-wider text-gray-500 border-b border-steel/30">
                  <tr>
                    <th className="pb-1.5">Robot</th>
                    <th className="pb-1.5">State</th>
                    <th className="pb-1.5">Battery</th>
                    <th className="pb-1.5">Task</th>
                    <th className="pb-1.5">Position</th>
                  </tr>
                </thead>
                <tbody>
                  {robots.map((r: any) => {
                    const assigned = assignedIds.includes(r.robot_id)
                    return (
                      <tr key={r.robot_id} className={`border-b border-steel/10 ${r.state === "COLLIDED" ? "bg-rose-500/10" : assigned ? "bg-cyan-500/5" : ""}`}>
                        <td className="py-1.5 font-mono text-gray-200">
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: r.color || "#00d4ff" }} />
                            {r.robot_id}
                          </span>
                        </td>
                        <td className={`py-1.5 font-mono ${r.state === "COLLIDED" ? "text-rose-400" : r.state === "IDLE" ? "text-gray-400" : "text-cyan-300"}`}>
                          {r.state}
                        </td>
                        <td className="py-1.5 font-mono text-gray-400">{Math.round(r.battery ?? 0)}%</td>
                        <td className="py-1.5 font-mono text-[10px] text-gray-400">{r.current_task_id || "—"}</td>
                        <td className="py-1.5 font-mono text-[10px] text-gray-500">R{r.row} C{r.col}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </Panel>

          <Panel className="p-4">
            <div className="flex items-center gap-2 mb-3">
              <Truck size={15} className="text-cyan-400" />
              <SectionTitle>Task Assignment</SectionTitle>
              {activeId && <span className="ml-auto text-[10px] text-gray-500">{defs[activeId]?.name || activeId}</span>}
            </div>
            {activeId || activeTask ? (
              <div className="grid sm:grid-cols-2 gap-2 text-[11px]">
                <Info label="Task ID" value={live?.task_id || activeTask?.task_id || "—"} mono />
                <Info label="Task status" value={activeTask?.status || activeComparison?.delivery_result || "—"} />
                <Info label="Assigned robot(s)" value={assignedIds.length ? assignedIds.join(", ") : "—"} mono />
                <Info label="Assignment" value={activeComparison?.task_assignment || (duplicate ? "Duplicate assignment" : "—")} />
                <Info label="Pickup" value={activeTask?.pickup_row != null ? `R${activeTask.pickup_row} C${activeTask.pickup_col}` : "—"} mono />
                <Info label="Destination" value={activeTask?.destination_label || activeComparison?.destination_label || "—"} />
              </div>
            ) : (
              <div className="text-xs text-gray-500">Start a scenario to see the central controller's assignment.</div>
            )}
            {assignedIds.length > 1 && (
              <div className="mt-3 flex items-center gap-2 rounded border border-rose-500/40 bg-rose-500/10 px-2 py-1.5 text-[11px] text-rose-300">
                <XCircle size={14} /> Duplicate assignment: both robots hold the same task ID.
              </div>
            )}
          </Panel>

          <Panel className="p-4">
            <SectionTitle>Comparison — Actual Simulation Data</SectionTitle>
            <div className="overflow-x-auto mt-2">
              <table className="w-full text-left text-[11px] border-collapse">
                <thead className="border-b border-steel/40">
                  <tr>
                    <th className="pb-2 text-gray-500 uppercase text-[9px]">Metric</th>
                    <th className="pb-2 text-gray-500 uppercase text-[9px]">Normal Centralized</th>
                    <th className="pb-2 text-gray-500 uppercase text-[9px]">Problematic Centralized</th>
                  </tr>
                </thead>
                <tbody>
                  {comparisonRows.map((m) => (
                    <tr key={m.label} className="border-b border-steel/10">
                      <td className="py-2 text-gray-300">{m.label}</td>
                      <td className={`py-2 font-mono ${m.normal === "Yes" ? "text-rose-400" : "text-gray-300"}`}>{m.normal}</td>
                      <td className={`py-2 font-mono ${m.problematic === "Yes" ? "text-rose-400" : "text-gray-300"}`}>{m.problematic}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Divider label="Evidence" />
            <div className="text-[10px] text-gray-500">
              Values are measured from the backend task register and robot state — no synthetic metrics. Run each scenario to populate its column.
            </div>
          </Panel>
        </div>
      </div>
    </div>
  )
}

function Info({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="rounded border border-steel/30 bg-black/30 px-2 py-1.5">
      <div className="text-[9px] uppercase tracking-wider text-gray-500">{label}</div>
      <div className={`text-xs text-cyan-300 ${mono ? "font-mono" : ""}`}>{value}</div>
    </div>
  )
}
