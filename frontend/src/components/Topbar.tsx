import { useLocation } from "react-router-dom"
import { useSimStore } from "@/store/simulation"
import { Server, Database, HelpCircle, Maximize2, Menu as MenuIcon, Pause, Play, Rocket } from "lucide-react"
import { connectWebSocket, simStart, simPause, simResume, simSpeed as apiSetSpeed } from "@/services/api"
import NotificationCenter from "@/components/NotificationCenter"

export default function Topbar({ pages, active }: { pages: any[]; active: string }) {
  const {
    connected,
    connectionState,
    setConnected,
    simSpeed,
    setSpeed,
    toggleFullscreen,
    fullscreen,
    sidebarOpen,
    setSidebarOpen,
  } = useSimStore()
  const location = useLocation()

  const connectionMeta = {
    connected: { label: "LIVE — WS Connected", dot: "bg-emerald-400", text: "text-emerald-400" },
    connecting: { label: "CONNECTING — WS", dot: "bg-amber-400", text: "text-amber-400" },
    reconnecting: { label: "RECONNECTING — WS", dot: "bg-amber-400", text: "text-amber-400" },
    disconnected: { label: "OFFLINE — WS Disconnected", dot: "bg-rose-500", text: "text-rose-400" },
  }[connectionState]

  const handleSpeed = (v: number) => {
    setSpeed(v)
    apiSetSpeed(v).catch(() => {})
  }

  return (
    <header className="h-16 border-b border-steel/40 bg-graphite/80 backdrop-blur flex items-center justify-between px-5 z-20">
      <div className="flex items-center gap-4">
        <button
          onClick={() => setSidebarOpen(!sidebarOpen)}
          className="md:hidden p-2 text-gray-400 hover:text-white"
        >
          <MenuIcon size={20} />
        </button>
        <div className="hidden md:flex items-center gap-1">
          <div className={`w-2 h-2 rounded-full ${connectionMeta.dot} ${connected ? "animate-pulse" : ""}`} />
          <span className="text-xs font-medium text-gray-300">ROUTARA System</span>
          <span className="w-px h-3 bg-steel mx-2" />
          <span className={`text-xs ${connectionMeta.text}`}>{connectionMeta.label}</span>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2 bg-steel/30 px-3 py-1.5 rounded-lg border border-steel/40">
          <span className="text-[10px] text-gray-400 font-medium uppercase">Speed</span>
          {[0.5, 1, 2, 4].map((v) => (
            <button
              key={v}
              onClick={() => handleSpeed(v)}
              className={`w-6 h-6 rounded text-xs font-bold transition-all ${
                simSpeed === v ? "bg-cyan-500 text-graphite" : "text-gray-400 hover:text-white hover:bg-steel/50"
              }`}
            >
              {v}x
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 bg-steel/30 px-3 py-1.5 rounded-lg border border-steel/40">
          <button
            onClick={() => simPause()}
            className="text-gray-300 hover:text-white px-2"
            title="Pause simulation"
          >
            <Pause size={15} className="opacity-80" />
          </button>
          <button
            onClick={() => simResume()}
            className="text-gray-300 hover:text-white px-2"
            title="Resume simulation"
          >
            <Play size={15} className="opacity-80" />
          </button>
          <button
            onClick={() => simStart("DECENTRALIZED")}
            className="text-gray-300 hover:text-cyan-400 px-2"
            title="Restart simulation (decentralized)"
          >
            <Rocket size={15} className="opacity-80" />
          </button>
        </div>

        <button
          onClick={toggleFullscreen}
          className="p-2 text-gray-400 hover:text-white hover:bg-steel/30 rounded-lg transition-colors"
          title="Fullscreen Warehouse"
        >
          <Maximize2 size={18} />
        </button>
        <NotificationCenter />
      </div>
    </header>
  )
}
