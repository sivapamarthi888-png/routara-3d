import { useEffect, useState, useCallback } from "react"
import { useSimStore } from "@/store/simulation"
import { useNavigate } from "react-router-dom"
import InteractiveWarehouse, { type RobotDiagnostic } from "@/warehouse/WarehouseScene"
import CameraButtons from "@/warehouse/CameraButtons"
import { createDelivery, listLocations } from "@/services/api"
import { robotColor } from "@/lib/robotVisuals"
import {
  Panel,
  Badge,
  InputField,
  Btn,
  SectionTitle,
  Divider,
} from "@/components/ui"
import { Plus, MapPin, ShieldAlert, Bot as BotIcon } from "lucide-react"

type DeliveryFormState = {
  cargo_name: string
  cargo_type: string
  quantity: number
  weight: number
  priority: number
  destination_x: number | null
  destination_z: number | null
  destination_row: number | null
  destination_col: number | null
  destination_label: string
  destination_method: "manual" | "predefined" | "coordinates"
}

export default function WarehousePage() {
  const navigate = useNavigate()
  const {
    robots, simSpeed, setSpeed, connected,
    setSelectedRobot, selectedRobot, showPaths, togglePaths,
    showLabels, toggleLabels, showHeatmap, toggleHeatmap,
    sim,
  } = useSimStore()
  const [dest, setDest] = useState<{ x: number; z: number; row: number; col: number; valid: boolean; reason?: string } | null>(null)
  const [locations, setLocations] = useState<any[]>([])
  const [deliveryOpen, setDeliveryOpen] = useState(false)
  const [deliveryForm, setDeliveryForm] = useState<DeliveryFormState>({
    cargo_name: "Electronics Carton",
    cargo_type: "package",
    quantity: 1,
    weight: 1.0,
    priority: 3,
    destination_x: null,
    destination_z: null,
    destination_row: null,
    destination_col: null,
    destination_label: "DELIVERY-ZONE-01",
    destination_method: "predefined",
  })
  const [creating, setCreating] = useState(false)
  const [lastCreated, setLastCreated] = useState<string | null>(null)
  const [manual, setManual] = useState({ x: "", z: "", row: "", col: "" })
  const [diagnostics, setDiagnostics] = useState<RobotDiagnostic[]>([])
  const [diagOpen, setDiagOpen] = useState(false)

  useEffect(() => {
    listLocations().then(setLocations).catch(() => {})
  }, [])

  const onConfirmDest = useCallback((e: CustomEvent) => {
    const { x, z, row, col } = e.detail as any
    setDest({ x, z, row, col, valid: true })
    setDeliveryForm((f) => ({
      ...f,
      destination_x: x,
      destination_z: z,
      destination_row: row,
      destination_col: col,
      destination_label: `Grid(${row},${col})`,
      destination_method: "manual",
    }))
    setDeliveryOpen(true)
  }, [])

  useEffect(() => {
    window.addEventListener("routara-destination-confirmed", onConfirmDest as any)
    return () => window.removeEventListener("routara-destination-confirmed", onConfirmDest as any)
  }, [onConfirmDest])

  const selectLocation = (loc: any) => {
    const { x, z } = loc
    const row = loc.row ?? 2
    const col = loc.col ?? 5
    setDest({ x, z, row, col, valid: true })
    setDeliveryForm((f) => ({
      ...f,
      destination_x: x,
      destination_z: z,
      destination_row: row,
      destination_col: col,
      destination_label: loc.label,
      destination_method: "predefined",
    }))
    setDeliveryOpen(true)
  }

  const handleCreate = async () => {
    setCreating(true)
    try {
      const res = await createDelivery(deliveryForm)
      setLastCreated(res.task_id)
      setDeliveryOpen(false)
      setDest(null)
      navigate("/delivery")
    } catch (e: any) {
      alert("Failed to create delivery: " + e.message)
    } finally {
      setCreating(false)
    }
  }

  const selected = robots.find((r) => r.robot_id === selectedRobot)
  const comms = (sim?.recent_events || []).slice(-45).reverse()
  const collisionCount = Number(sim?.metrics?.collision_events || 0)
  const commsColor = (type: string) => {
    if (type.includes("COLLISION") || type.includes("FAIL")) return "text-rose-400"
    if (type.includes("REDISTRIBUT") || type.includes("CANCEL")) return "text-amber-400"
    if (type.includes("ASSIGNED") || type.includes("APPROV") || type.includes("COMPLETED")) return "text-emerald-400"
    if (type.includes("BID") || type.includes("DISPATCH")) return "text-cyan-400"
    return "text-gray-400"
  }

  const robotCardColor = (state: string) => {
    switch (state) {
      case "IDLE": return "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
      case "MOVING_TO_PICKUP":
      case "MOVING_TO_DELIVERY":
      case "DELIVERING":
      case "PICKING": return "bg-cyan-500/20 text-cyan-400 border border-cyan-500/30"
      case "WAITING": return "bg-amber-500/20 text-amber-400 border border-amber-500/30"
      case "CHARGING": return "bg-purple-500/20 text-purple-400 border border-purple-500/30"
      case "FAILED":
      case "OFFLINE": return "bg-rose-600/20 text-rose-400 border border-rose-600/30"
      default: return "bg-gray-500/20 text-gray-400 border border-gray-500/30"
    }
  }

  const stateTextColor = (state: string) => {
    switch (state) {
      case "IDLE": return "text-emerald-400"
      case "MOVING_TO_PICKUP":
      case "MOVING_TO_DELIVERY":
      case "DELIVERING":
      case "PICKING": return "text-cyan-400"
      case "WAITING": return "text-amber-400"
      case "CHARGING": return "text-purple-400"
      case "FAILED":
      case "OFFLINE": return "text-rose-400"
      default: return "text-gray-400"
    }
  }

  return (
    <div className="h-full w-full relative overflow-hidden bg-graphite">
      {/* Full-screen warehouse canvas layer */}
      <div className="layer-canvas">
        <InteractiveWarehouse onDiagnostics={setDiagnostics} />
      </div>

      {/* Robot visibility diagnostic — every row comes from real backend telemetry. */}
      <div className="absolute left-4 top-10 z-30 w-[22rem] max-w-[calc(100%-2rem)]">
        <button
          onClick={() => setDiagOpen((v) => !v)}
          className="mb-1 flex items-center gap-2 rounded border border-steel/50 bg-graphite/90 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-gray-300 backdrop-blur-md hover:border-cyan-500/50"
        >
          <span className={`h-1.5 w-1.5 rounded-full ${diagnostics.length === 5 && diagnostics.every((d) => d.model === "ready") ? "bg-emerald-400" : "bg-amber-400"}`} />
          Robot visibility ({diagnostics.filter((d) => d.visible).length}/{diagnostics.length || 5} on screen)
          <span className="text-gray-500">{diagOpen ? "▾" : "▸"}</span>
        </button>
        {diagOpen && (
          <div className="rounded-lg border border-steel/50 bg-graphite/95 p-2 backdrop-blur-md shadow-xl">
            <div className="grid grid-cols-[1.1fr_0.9fr_0.7fr_1fr_0.8fr_0.9fr] gap-1 border-b border-steel/40 px-1 pb-1 text-[9px] uppercase tracking-wide text-gray-500">
              <span>Robot</span><span>Model</span><span>Visible</span><span>World</span><span>Grid</span><span>State</span>
            </div>
            {diagnostics.length === 0 && (
              <div className="px-1 py-2 text-[10px] text-gray-500">Waiting for the 3D scene…</div>
            )}
            {diagnostics.map((d) => (
              <div key={d.robot_id} className="grid grid-cols-[1.1fr_0.9fr_0.7fr_1fr_0.8fr_0.9fr] items-center gap-1 px-1 py-1 font-mono text-[9px] text-gray-300">
                <span className="flex items-center gap-1 font-sans font-semibold">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: robotColor({ robot_id: d.robot_id }) }} />
                  {d.robot_id}
                </span>
                <span className={d.model === "ready" ? "text-emerald-400" : "text-rose-400"}>{d.model}</span>
                <span className={d.visible ? "text-emerald-400" : "text-amber-400"}>{d.visible ? "yes" : "no"}</span>
                <span>{Number.isFinite(d.x) ? `${d.x.toFixed(1)}, ${d.z.toFixed(1)}` : "—"}</span>
                <span>{d.row >= 0 ? `R${d.row} C${d.col}` : "—"}</span>
                <span className="truncate">{d.state}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Right control panel */}
      <div className="absolute top-0 right-0 h-full w-full md:w-80 z-40 flex flex-col border-l border-steel/40 bg-graphite/90 backdrop-blur-md shadow-xl transform transition-transform duration-300">
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          <div className="flex items-center gap-2 mb-2">
            <div className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
            <span className="text-xs font-bold text-cyan-400 tracking-wider uppercase">Live Warehouse</span>
          </div>

          <SectionTitle>Destination Selection</SectionTitle>
          <div className="grid gap-2">
            <Btn onClick={() => setDeliveryOpen(true)} full variant="primary" icon={<MapPin size={16} />}>
              + New Delivery
            </Btn>
            <Divider label="Or pick predefined" />
            <div className="grid grid-cols-2 gap-2">
              {locations.map((loc) => (
                <Btn key={loc.zone_id} onClick={() => selectLocation(loc)} variant="ghost" size="small" className="text-left">
                  {loc.label}
                </Btn>
              ))}
            </div>
          </div>

          {dest && (
            <Panel className="p-3 border border-cyan-500/40 bg-cyan-500/5">
              <div className="flex items-center gap-2 mb-1">
                <div className={`w-2 h-2 rounded-full ${dest.valid ? "bg-emerald-400" : "bg-rose-500"}`} />
                <span className="text-xs font-medium">{dest.valid ? "Valid destination" : "Invalid destination"}</span>
              </div>
              <div className="text-xs text-gray-400 font-mono">
                X {dest.x.toFixed(1)} · Z {dest.z.toFixed(1)} · Row {dest.row} · Col {dest.col}
              </div>
              {!dest.valid && dest.reason && <div className="text-[10px] text-rose-400 mt-1">{dest.reason}</div>}
            </Panel>
          )}

          <SectionTitle>Fleet Status</SectionTitle>
          <div className="grid gap-2">
            {robots.map((r) => (
              <div
                key={r.robot_id}
                onClick={() => setSelectedRobot(r.robot_id)}
                className={`flex items-center gap-3 p-2 rounded-lg border cursor-pointer transition-colors hover:bg-steel/40 ${
                  selectedRobot === r.robot_id ? "border-cyan-500 bg-cyan-500/10" : "border-steel/30 bg-black/20"
                }`}
              >
                <div
                  className="w-10 h-6 rounded bg-black/40 flex items-center justify-center text-[10px] font-bold border"
                  style={{ color: robotColor(r), borderColor: `${robotColor(r)}66` }}
                >
                  {r.robot_id.replace("AMR-", "")}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-medium text-gray-200 truncate">{r.robot_id}</div>
                  <div className={`text-[10px] truncate ${stateTextColor(r.state)}`}>{r.state}</div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className={`w-2 h-2 rounded-full ${robotCardColor(r.state).split(" ")[0]}`} />
                  <span className="text-[10px] text-gray-500 font-mono">B {r.battery.toFixed(0)}%</span>
                </div>
              </div>
            ))}
          </div>

          {selected && (
            <>
              <Divider label={`Selected · ${selected.robot_id}`} />
              <Panel className="p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-white">{selected.robot_id}</span>
                  <span className="text-[10px] font-mono text-cyan-400">{selected.state}</span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div className="text-gray-500">Battery <span className="text-gray-300 font-mono">{selected.battery.toFixed(1)}%</span></div>
                  <div className="text-gray-500">GRID <span className="text-gray-300 font-mono">R{selected.row} C{selected.col}</span></div>
                  <div className="text-gray-500">Task <span className="text-gray-300 font-mono">{selected.current_task_id || "—"}</span></div>
                  <div className="text-gray-500">Dist <span className="text-gray-300 font-mono">{selected.distance_travelled.toFixed(1)}m</span></div>
                  <div className="text-gray-500">Comms <span className={selected.communication_status === "online" ? "text-emerald-400" : "text-rose-400"}>{selected.communication_status}</span></div>
                  <div className="text-gray-500">Health <span className={selected.health === "healthy" ? "text-emerald-400" : "text-rose-400"}>{selected.health}</span></div>
                </div>
                {selected.delivery_label && (
                  <div className="text-[11px] text-gray-400">Delivering to <span className="text-cyan-400 font-mono">{selected.delivery_label}</span></div>
                )}
              </Panel>
            </>
          )}

          <Divider label="Robot Communication" />
          <div className="flex items-center justify-between text-[10px] text-gray-500">
            <span>Peer-to-peer feed</span>
            <span className={collisionCount > 0 ? "text-amber-400" : "text-emerald-400"}>
              {collisionCount} conflict{collisionCount === 1 ? "" : "s"} avoided
            </span>
          </div>
          <div className="max-h-56 overflow-y-auto rounded-lg border border-steel/30 bg-black/30 p-2 space-y-1 font-mono text-[10px]">
            {comms.map((e, i) => (
              <div key={`${e.timestamp}-${i}`} className="leading-snug">
                <span className="text-gray-600">[{new Date(e.timestamp).toLocaleTimeString()}]</span>{" "}
                <span className={commsColor(e.event_type)}>{e.event_type}</span>{" "}
                <span className="text-gray-400">{e.description}</span>
              </div>
            ))}
            {comms.length === 0 && <div className="text-gray-500">Waiting for robot traffic…</div>}
          </div>

          <Divider label="Simulation" />
          <div className="grid gap-2">
            <Btn onClick={() => togglePaths()} variant="ghost" size="small">
              {showPaths ? "Hide" : "Show"} Navigation Paths
            </Btn>
            <Btn onClick={() => toggleLabels()} variant="ghost" size="small">
              {showLabels ? "Hide" : "Show"} Robot Labels
            </Btn>
            <Btn onClick={() => toggleHeatmap()} variant="ghost" size="small">
              {showHeatmap ? "Hide" : "Show"} Heatmap
            </Btn>
          </div>

          <div className="mt-3 flex items-center gap-2">
            <span className="text-xs text-gray-400">Speed</span>
            {[0.5, 1, 2, 4].map((v) => (
              <Btn key={v} onClick={() => setSpeed(v)} size="small" variant={simSpeed === v ? "primary" : "ghost"}>
                {v}x
              </Btn>
            ))}
          </div>
        </div>
      </div>

      {/* Camera help + explicit orbit controls */}
      <div className="absolute bottom-16 left-3 z-30">
        <CameraButtons />
      </div>
      <div className="absolute bottom-16 left-1/2 -translate-x-1/2 z-30 pointer-events-none">
        <div className="rounded-full border border-steel/40 bg-graphite/85 backdrop-blur px-3 py-1 text-[10px] text-gray-400">
          Drag or scroll to orbit 360° · Ctrl + scroll to zoom · Right-drag to pan
        </div>
      </div>

      {/* Bottom control bar */}
      <div className="absolute bottom-0 left-0 right-0 h-14 z-40 bg-graphite/90 backdrop-blur border-t border-steel/40 flex items-center justify-between px-6">
        <div className="flex items-center gap-4">
          <div className={`w-2 h-2 rounded-full ${connected ? "bg-emerald-400" : "bg-rose-500"} animate-pulse`} />
          <span className="text-xs text-gray-400 font-mono">Backend: {connected ? "Connected" : "Disconnected"}</span>
        </div>
        <div className="flex items-center gap-3">
          <Btn onClick={() => navigate("/failure-lab")} icon={<ShieldAlert size={16} />}>
            Failure Resilience Lab
          </Btn>
          <Btn variant="ghost" onClick={() => navigate("/fleet")} icon={<BotIcon size={16} />}>
            Fleet Detail
          </Btn>
        </div>
      </div>

      {/* Delivery creation modal */}
      <div className="fixed inset-0 z-50" aria-hidden={deliveryOpen ? "false" : "true"}>
        {deliveryOpen && (
          <>
            <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setDeliveryOpen(false)} />
            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[470px] bg-graphite-light border border-steel/50 rounded-2xl shadow-2xl p-6 flex flex-col gap-4 max-h-[85vh] overflow-y-auto">
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-bold text-white flex items-center gap-2">
                  <Plus size={22} className="text-cyan-400" /> New Delivery
                </h3>
                <Btn onClick={() => setDeliveryOpen(false)} size="small" variant="ghost">
                  ✕
                </Btn>
              </div>
              <Divider label="Manual destination selection required" />

              <div className="grid gap-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs text-gray-400 block mb-1">Cargo Name</label>
                    <InputField value={deliveryForm.cargo_name} onChange={(e) => setDeliveryForm({ ...deliveryForm, cargo_name: e.target.value })} />
                  </div>
                  <div>
                    <label className="text-xs text-gray-400 block mb-1">Cargo Type</label>
                    <select className="input-field" value={deliveryForm.cargo_type} onChange={(e) => setDeliveryForm({ ...deliveryForm, cargo_type: e.target.value })}>
                      <option>package</option>
                      <option>pallet</option>
                      <option>carton</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-xs text-gray-400 block mb-1">Quantity</label>
                    <InputField type="number" value={deliveryForm.quantity} onChange={(e) => setDeliveryForm({ ...deliveryForm, quantity: Number(e.target.value) || 1 })} />
                  </div>
                  <div>
                    <label className="text-xs text-gray-400 block mb-1">Priority</label>
                    <select className="input-field" value={deliveryForm.priority} onChange={(e) => setDeliveryForm({ ...deliveryForm, priority: Number(e.target.value) })}>
                      <option>1</option>
                      <option>2</option>
                      <option>3</option>
                      <option>4</option>
                      <option>5</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-xs text-gray-400 block mb-1">Weight (kg)</label>
                    <InputField type="number" value={deliveryForm.weight} onChange={(e) => setDeliveryForm({ ...deliveryForm, weight: Number(e.target.value) || 1 })} />
                  </div>
                </div>

                <div className="border border-steel/40 rounded-lg p-3 bg-black/30">
                  <div className="text-xs font-bold text-gray-300 mb-2 uppercase tracking-wider">Delivery Destination</div>
                  <div className="grid gap-2">
                    <label className="flex items-center gap-2 cursor-pointer p-2 rounded border border-transparent hover:border-cyan-500/50 hover:bg-cyan-500/5">
                      <input type="radio" name="destMethod" checked={deliveryForm.destination_method === "manual"} onChange={() => setDeliveryForm({ ...deliveryForm, destination_method: "manual" })} className="accent-cyan-500" />
                      <span>Method A — Click in 3D Warehouse (active: {dest ? `${dest.row},${dest.col}` : "none"})</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer p-2 rounded border border-transparent hover:border-cyan-500/50 hover:bg-cyan-500/5">
                      <input type="radio" name="destMethod" checked={deliveryForm.destination_method === "predefined"} onChange={() => setDeliveryForm({ ...deliveryForm, destination_method: "predefined" })} className="accent-cyan-500" />
                      <span>Method B — Predefined Location</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer p-2 rounded border border-transparent hover:border-cyan-500/50 hover:bg-cyan-500/5">
                      <input type="radio" name="destMethod" checked={deliveryForm.destination_method === "coordinates"} onChange={() => setDeliveryForm({ ...deliveryForm, destination_method: "coordinates" })} className="accent-cyan-500" />
                      <span>Method C — Manual Coordinates</span>
                    </label>
                  </div>

                  {deliveryForm.destination_method === "coordinates" && (
                    <div className="mt-3 grid grid-cols-2 gap-3">
                      <div>
                        <label className="text-xs text-gray-400 block mb-1">X</label>
                        <InputField value={manual.x} onChange={(e) => { setManual({ ...manual, x: e.target.value }); setDeliveryForm({ ...deliveryForm, destination_x: Number(e.target.value) || null, destination_method: "coordinates" }) }} />
                      </div>
                      <div>
                        <label className="text-xs text-gray-400 block mb-1">Z</label>
                        <InputField value={manual.z} onChange={(e) => { setManual({ ...manual, z: e.target.value }); setDeliveryForm({ ...deliveryForm, destination_z: Number(e.target.value) || null, destination_method: "coordinates" }) }} />
                      </div>
                      <div>
                        <label className="text-xs text-gray-400 block mb-1">Row</label>
                        <InputField value={manual.row} onChange={(e) => { setManual({ ...manual, row: e.target.value }); setDeliveryForm({ ...deliveryForm, destination_row: Number(e.target.value) || null, destination_method: "coordinates" }) }} />
                      </div>
                      <div>
                        <label className="text-xs text-gray-400 block mb-1">Col</label>
                        <InputField value={manual.col} onChange={(e) => { setManual({ ...manual, col: e.target.value }); setDeliveryForm({ ...deliveryForm, destination_col: Number(e.target.value) || null, destination_method: "coordinates" }) }} />
                      </div>
                    </div>
                  )}

                  {deliveryForm.destination_method === "predefined" && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {locations.map((loc) => (
                        <Btn key={loc.zone_id} onClick={() => selectLocation(loc)} size="small" variant={deliveryForm.destination_label === loc.label ? "primary" : "ghost"}>
                          {loc.label}
                        </Btn>
                      ))}
                    </div>
                  )}
                </div>

                {lastCreated && (
                  <div className="p-3 rounded border border-emerald-500/40 bg-emerald-500/10">
                    <div className="text-xs text-emerald-400 font-mono mb-1">Created: {lastCreated}</div>
                    <div className="text-xs text-gray-300">Robot auto-assigned via distributed bidding.</div>
                  </div>
                )}

                <div className="pt-2 flex justify-end gap-2">
                  <Btn onClick={() => setDeliveryOpen(false)} variant="ghost">Cancel</Btn>
                  <Btn onClick={handleCreate} variant="primary" disabled={creating || !deliveryForm.destination_x || (deliveryForm.destination_method === "manual" && !dest)}>
                    {creating ? "Creating..." : "Confirm Delivery"}
                  </Btn>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
