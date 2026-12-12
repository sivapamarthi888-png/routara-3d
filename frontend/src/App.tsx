import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom"
import { lazy, Suspense, useEffect } from "react"
import { useSimStore } from "@/store/simulation"
import { connectWebSocket, simStart, simState } from "@/services/api"
import Sidebar from "@/components/Sidebar"
import Topbar from "@/components/Topbar"
import { Truck, Bot, Package, Activity, Network, ShieldAlert, LayoutDashboard, BarChart, FileText, Settings, AlertTriangle, MapPinned } from "lucide-react"

const PAGES: { id: string; label: string; icon: React.ElementType; path: string }[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard, path: "/" },
  { id: "warehouse", label: "Live 2D Warehouse", icon: MapPinned, path: "/warehouse" },
  { id: "fleet", label: "Fleet Management", icon: Bot, path: "/fleet" },
  { id: "delivery", label: "Delivery Requests", icon: Truck, path: "/delivery" },
  { id: "tasks", label: "Task Management", icon: Package, path: "/tasks" },
  { id: "coordination", label: "AI Coordination", icon: Activity, path: "/coordination" },
  { id: "communication", label: "Communication Network", icon: Network, path: "/communication" },
  { id: "failure-lab", label: "Failure Resilience Lab", icon: ShieldAlert, path: "/failure-lab" },
  { id: "scenario", label: "Scenario Simulator", icon: AlertTriangle, path: "/scenario" },
  { id: "analytics", label: "Analytics", icon: BarChart, path: "/analytics" },
  { id: "logs", label: "System Logs", icon: FileText, path: "/logs" },
  { id: "settings", label: "Settings", icon: Settings, path: "/settings" },
]

export default function App() {
  return (
    <BrowserRouter>
      <Shell />
    </BrowserRouter>
  )
}

function Shell() {
  const { connected, sim, setState, theme } = useSimStore()
  const location = useLocation()

  useEffect(() => {
    const root = document.documentElement
    root.classList.toggle("theme-light", theme === "light")
    root.style.colorScheme = theme
  }, [theme])

  useEffect(() => {
    // `connected` is owned by the WebSocket lifecycle — an HTTP health check
    // must not paint the topbar green when the live feed is down.
    connectWebSocket()
  }, [])

  useEffect(() => {
    let active = true
    let refreshing = false
    const refresh = () => {
      if (refreshing) return
      refreshing = true
      simState().then((s) => {
        if (active) setState(s)
      }).catch(() => {}).finally(() => {
        refreshing = false
      })
    }
    const timer = window.setInterval(refresh, connected ? 5000 : 2500)
    if (!connected) {
      refresh()
      return () => {
        active = false
        window.clearInterval(timer)
      }
    }
    // Use this one snapshot for both hydration and the idle-start decision.
    // Avoid issuing a duplicate GET every time the WebSocket connects.
    if (refreshing) return () => {
      active = false
      window.clearInterval(timer)
    }
    refreshing = true
    simState()
      .then((s) => {
        if (!active) return
        setState(s)
        if (!s.running) return simStart("DECENTRALIZED").catch(() => {})
      })
      .catch(() => {})
      .finally(() => {
        refreshing = false
      })
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [connected, setState])

  return (
    <div className="h-full w-full flex overflow-hidden">
      <Sidebar pages={PAGES} active={location.pathname} />
      <div className="flex-1 flex flex-col h-full overflow-hidden relative">
        <Topbar pages={PAGES} active={location.pathname} />
        <main className="flex-1 overflow-hidden relative">
          <Suspense fallback={<div className="h-full flex items-center justify-center text-gray-500">Loading...</div>}>
            <Routes>
              {PAGES.map((p) => (
                <Route key={p.id} path={p.path} element={<PageStub id={p.id} />} />
              ))}
              {/* Legacy 3D warehouse entry points now resolve to the 2D map. */}
              <Route path="/warehouse/3d" element={<Navigate to="/warehouse" replace />} />
              <Route path="/live-3d" element={<Navigate to="/warehouse" replace />} />
              <Route path="/3d-warehouse" element={<Navigate to="/warehouse" replace />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </main>
      </div>
    </div>
  )
}

function PageStub({ id }: { id: string }) {
  switch (id) {
    case "overview": return <OverviewPage />
    case "warehouse": return <WarehousePage />
    case "fleet": return <FleetPage />
    case "delivery": return <DeliveryPage />
    case "tasks": return <TasksPage />
    case "coordination": return <CoordinationPage />
    case "communication": return <CommunicationPage />
    case "failure-lab": return <FailureLabPage />
    case "scenario": return <ScenarioPage />
    case "analytics": return <AnalyticsPage />
    case "logs": return <LogsPage />
    case "settings": return <SettingsPage />
    default: return <OverviewPage />
  }
}

// Lazy-load heavy pages to keep bundle small
const OverviewPage = lazy(() => import("@/pages/OverviewPage"))
const WarehousePage = lazy(() => import("@/pages/WarehousePage"))
const FleetPage = lazy(() => import("@/pages/FleetPage"))
const DeliveryPage = lazy(() => import("@/pages/DeliveryPage"))
const TasksPage = lazy(() => import("@/pages/TasksPage"))
const CoordinationPage = lazy(() => import("@/pages/CoordinationPage"))
const CommunicationPage = lazy(() => import("@/pages/CommunicationPage"))
const FailureLabPage = lazy(() => import("@/pages/FailureLabPage"))
const ScenarioPage = lazy(() => import("@/pages/ScenarioPage"))
const AnalyticsPage = lazy(() => import("@/pages/AnalyticsPage"))
const LogsPage = lazy(() => import("@/pages/LogsPage"))
const SettingsPage = lazy(() => import("@/pages/SettingsPage"))
