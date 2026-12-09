import { useSimStore } from "@/store/simulation"
import { Panel, SectionTitle, Divider, Btn } from "@/components/ui"
import { Bot, Truck, ShieldAlert, Palette, Monitor, Check } from "lucide-react"

export default function SettingsPage() {
  const { theme, setTheme } = useSimStore()
  const apiBase = import.meta.env.VITE_API_BASE || "http://127.0.0.1:8000"
  const wsUrl = import.meta.env.VITE_WS_URL || "ws://127.0.0.1:8000/ws"

  return (
    <div className="h-full w-full overflow-y-auto p-6">
      <h1 className="text-2xl font-bold text-white mb-6">Settings</h1>
      <Panel className="p-5">
        <SectionTitle>Appearance</SectionTitle>
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Palette size={16} className="text-cyan-400" />
              <div>
                <div className="text-sm text-gray-200">Theme</div>
                <div className="text-xs text-gray-500">Light or dark UI chrome (the 3D warehouse stays industrial)</div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {(["dark", "light"] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setTheme(t)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize border transition-colors flex items-center gap-1.5 ${
                    theme === t
                      ? "bg-cyan-500 text-graphite border-cyan-400"
                      : "bg-steel/30 text-gray-300 border-steel/40 hover:text-white"
                  }`}
                >
                  {theme === t && <Check size={12} />}
                  {t}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-sm text-gray-300">Simulation Backend</span>
            <span className="text-xs text-gray-400 font-mono break-all max-w-[55%] text-right">{apiBase}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-sm text-gray-300">WebSocket</span>
            <span className="text-xs text-gray-400 font-mono break-all max-w-[55%] text-right">{wsUrl}</span>
          </div>
        </div>
        <Divider label="Simulation Defaults" />
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-sm text-gray-300">Navigation Paths</span>
            <Btn variant="ghost" size="small">Enabled</Btn>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-sm text-gray-300">Robot Labels</span>
            <Btn variant="ghost" size="small">Enabled</Btn>
          </div>
        </div>
      </Panel>

      <div className="mt-6 grid grid-cols-1 md:grid-cols-3 gap-4">
        <Btn variant="ghost" icon={<Bot size={16} />}>Fleet Presets</Btn>
        <Btn variant="ghost" icon={<Truck size={16} />}>Delivery Templates</Btn>
        <Btn variant="ghost" icon={<ShieldAlert size={16} />}>Failure Lab Config</Btn>
      </div>
    </div>
  )
}
