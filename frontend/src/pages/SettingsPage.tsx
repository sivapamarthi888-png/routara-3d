import { useState } from "react"
import { Panel, SectionTitle, Divider, Btn } from "@/components/ui"
import { Settings, Bot, Truck, ShieldAlert, Palette, Monitor } from "lucide-react"

export default function SettingsPage() {
  const [theme, setTheme] = useState("dark")

  return (
    <div className="h-full w-full overflow-y-auto p-6">
      <h1 className="text-2xl font-bold text-white mb-6">Settings</h1>
      <Panel className="p-5">
        <SectionTitle>General</SectionTitle>
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-sm text-gray-300">Theme</span>
            <select className="input-field w-40" value={theme} onChange={(e) => setTheme(e.target.value)}>
              <option>dark</option>
              <option>light</option>
            </select>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-sm text-gray-300">Simulation Backend</span>
            <span className="text-xs text-gray-400 font-mono">http://127.0.0.1:8000</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-sm text-gray-300">WebSocket</span>
            <span className="text-xs text-gray-400 font-mono">ws://127.0.0.1:8000/ws</span>
          </div>
        </div>
        <Divider label="Simulation Defaults" />
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-sm text-gray-300">Default Speed</span>
            <select className="input-field w-40">
              <option>1x</option>
              <option>2x</option>
              <option>4x</option>
            </select>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-sm text-gray-300">Navigation Paths</span>
            <Btn variant="ghost" size="small">Enabled</Btn>
          </div>
        </div>
      </Panel>

      <div className="mt-6 grid grid-cols-3 gap-4">
        <Btn variant="ghost" icon={<Bot size={16} />}>Fleet Presets</Btn>
        <Btn variant="ghost" icon={<Truck size={16} />}>Delivery Templates</Btn>
        <Btn variant="ghost" icon={<ShieldAlert size={16} />}>Failure Lab Config</Btn>
      </div>
    </div>
  )
}
