import { useState } from "react"
import { useSimStore } from "@/store/simulation"
import { Panel, SectionTitle, Divider, Btn, Badge } from "@/components/ui"
import { AlertCircle, Play, Pause, RefreshCw, Bot, Network, Battery, Zap } from "lucide-react"

const SCENARIOS = [
  { id: "normal", label: "Normal Operations" },
  { id: "high_traffic", label: "High Traffic" },
  { id: "congestion", label: "Multiple Robot Congestion" },
  { id: "blocked_aisle", label: "Blocked Aisle" },
  { id: "robot_failure", label: "Robot Failure" },
  { id: "network_failure", label: "Network Failure" },
  { id: "low_battery", label: "Low Battery Emergency" },
  { id: "charging_congestion", label: "Charging Station Congestion" },
  { id: "deadlock", label: "Deadlock Situation" },
  { id: "dynamic_obstacle", label: "Dynamic Obstacle" },
  { id: "multi_delivery", label: "Multiple Simultaneous Deliveries" },
  { id: "stress_test", label: "Full Fleet Stress Test" },
]

export default function ScenarioPage() {
  const [scenario, setScenario] = useState("normal")
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<any>(null)

  const start = () => {
    setRunning(true)
    setResult(null)
  }

  return (
    <div className="h-full w-full overflow-y-auto p-6">
      <h1 className="text-2xl font-bold text-white mb-6">Scenario Simulator</h1>
      <div className="grid lg:grid-cols-3 gap-6">
        <Panel className="lg:col-span-2 p-5">
          <SectionTitle>Scenarios</SectionTitle>
          <div className="space-y-2">
            {SCENARIOS.map((s) => (
              <div key={s.id} className="flex items-center justify-between p-3 rounded border cursor-pointer transition-colors" onClick={() => setScenario(s.id)}>
                <span className="text-sm font-medium text-gray-200">{s.label}</span>
                <Badge className={scenario === s.id ? "bg-cyan-500/20 text-cyan-400 border border-cyan-500/30" : "bg-gray-500/20 text-gray-500 border border-gray-500/30"}>{scenario === s.id ? "Selected" : "Ready"}</Badge>
              </div>
            ))}
          </div>
        </Panel>

        <Panel className="p-5 lg:col-span-1">
          <SectionTitle>Control</SectionTitle>
          <div className="space-y-3">
            <Btn onClick={start} variant="primary" disabled={running} full>{running ? "Running..." : "Start Scenario"}</Btn>
            <Btn variant="ghost" onClick={() => setRunning(false)} size="small" disabled={!running}>Pause</Btn>
            <Btn variant="ghost" onClick={() => { setRunning(false); setResult(null) }} size="small">Reset</Btn>
            <Divider label="Add During Run" />
            <Btn variant="ghost" size="small" full>Add Delivery</Btn>
            <Btn variant="ghost" size="small" full>Add Obstacle</Btn>
            <Btn variant="ghost" size="small" full>Trigger Robot Failure</Btn>
          </div>
          <Divider label="Results" />
          <div className="space-y-2 text-xs">
            {result ? (
              <>
                <div className="flex justify-between p-2 rounded bg-black/30 border border-steel/30"><span className="text-gray-400">Deliveries</span><span className="font-mono text-cyan-400">{result.completed}</span></div>
                <div className="flex justify-between p-2 rounded bg-black/30 border border-steel/30"><span className="text-gray-400">Avg Time</span><span className="font-mono text-cyan-400">{result.avgTime}s</span></div>
                <div className="flex justify-between p-2 rounded bg-black/30 border border-steel/30"><span className="text-gray-400">Collisions</span><span className="font-mono text-gray-300">{result.collisions}</span></div>
              </>
            ) : (
              <div className="text-gray-500 text-center pt-4">Run a scenario to see results.</div>
            )}
          </div>
        </Panel>
      </div>
    </div>
  )
}
