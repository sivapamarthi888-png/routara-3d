import { useState } from "react"
import {
  ChevronDown, ChevronUp, Crosshair, Maximize2, Pause, Play,
  RotateCcw, RotateCw, Video, ZoomIn, ZoomOut,
} from "lucide-react"
import { sendCamera } from "@/warehouse/camera"

const BTN =
  "h-7 w-7 rounded-md border border-steel/50 bg-graphite/85 backdrop-blur text-gray-300 " +
  "flex items-center justify-center hover:text-white hover:border-cyan-500/70 hover:bg-cyan-500/15 transition-colors"

const MODES = [
  { id: "free", label: "Free" },
  { id: "cinematic", label: "Cinematic" },
  { id: "isometric", label: "Isometric" },
  { id: "top", label: "Top-down" },
  { id: "follow", label: "Follow" },
] as const

/** Explicit camera controls so 360° orbit never depends on a mouse gesture. */
export default function CameraButtons() {
  const [auto, setAuto] = useState(false)
  const [mode, setMode] = useState<string>("free")
  return (
    <div className="flex flex-wrap items-center gap-1 rounded-lg border border-steel/40 bg-graphite/85 backdrop-blur px-1.5 py-1 shadow-lg">
      <div className="flex items-center gap-1 mr-1">
        <Video size={11} className="text-cyan-400" />
        <select
          value={mode}
          title="Camera mode"
          onChange={(e) => {
            const next = e.target.value
            setMode(next)
            setAuto(next === "cinematic")
            sendCamera(next as any)
          }}
          className="bg-transparent text-[10px] text-gray-300 border border-steel/40 rounded px-1 py-0.5 focus:outline-none"
        >
          {MODES.map((m) => (
            <option key={m.id} value={m.id} className="bg-graphite text-gray-200">{m.label}</option>
          ))}
        </select>
      </div>
      <button className={BTN} title="Rotate left 360°" onClick={() => { setMode("free"); sendCamera("left") }}>
        <RotateCcw size={13} />
      </button>
      <button className={BTN} title="Rotate right 360°" onClick={() => { setMode("free"); sendCamera("right") }}>
        <RotateCw size={13} />
      </button>
      <button className={BTN} title="Tilt up" onClick={() => { setMode("free"); sendCamera("up") }}>
        <ChevronUp size={13} />
      </button>
      <button className={BTN} title="Tilt down" onClick={() => { setMode("free"); sendCamera("down") }}>
        <ChevronDown size={13} />
      </button>
      <span className="w-px h-4 bg-steel/50 mx-0.5" />
      <button className={BTN} title="Zoom in" onClick={() => sendCamera("zoomIn")}>
        <ZoomIn size={13} />
      </button>
      <button className={BTN} title="Zoom out" onClick={() => sendCamera("zoomOut")}>
        <ZoomOut size={13} />
      </button>
      <button
        className={`${BTN} ${auto ? "text-cyan-400 border-cyan-500/70 bg-cyan-500/15" : ""}`}
        title={auto ? "Stop auto 360° orbit" : "Auto 360° orbit"}
        onClick={() => {
          sendCamera("auto")
          setAuto((v) => !v)
        }}
      >
        {auto ? <Pause size={13} /> : <Play size={13} />}
      </button>
      <button
        className={`${BTN} ${mode === "follow" ? "text-cyan-400 border-cyan-500/70 bg-cyan-500/15" : ""}`}
        title="Follow selected robot"
        onClick={() => { setMode("follow"); setAuto(false); sendCamera("follow") }}
      >
        <Crosshair size={13} />
      </button>
      <button className={BTN} title="Reset view" onClick={() => { setMode("free"); setAuto(false); sendCamera("reset") }}>
        <Maximize2 size={13} />
      </button>
    </div>
  )
}
