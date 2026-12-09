import { useState } from "react"
import {
  ChevronDown, ChevronUp, Maximize2, Pause, Play,
  RotateCcw, RotateCw, ZoomIn, ZoomOut,
} from "lucide-react"
import { sendCamera } from "@/warehouse/camera"

const BTN =
  "h-7 w-7 rounded-md border border-steel/50 bg-graphite/85 backdrop-blur text-gray-300 " +
  "flex items-center justify-center hover:text-white hover:border-cyan-500/70 hover:bg-cyan-500/15 transition-colors"

/** Explicit camera controls so 360° orbit never depends on a mouse gesture. */
export default function CameraButtons() {
  const [auto, setAuto] = useState(false)
  return (
    <div className="flex items-center gap-1 rounded-lg border border-steel/40 bg-graphite/85 backdrop-blur px-1.5 py-1 shadow-lg">
      <button className={BTN} title="Rotate left 360°" onClick={() => sendCamera("left")}>
        <RotateCcw size={13} />
      </button>
      <button className={BTN} title="Rotate right 360°" onClick={() => sendCamera("right")}>
        <RotateCw size={13} />
      </button>
      <button className={BTN} title="Tilt up" onClick={() => sendCamera("up")}>
        <ChevronUp size={13} />
      </button>
      <button className={BTN} title="Tilt down" onClick={() => sendCamera("down")}>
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
      <button className={BTN} title="Reset view" onClick={() => sendCamera("reset")}>
        <Maximize2 size={13} />
      </button>
    </div>
  )
}
