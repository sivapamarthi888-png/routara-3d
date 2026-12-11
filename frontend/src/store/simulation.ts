import { create } from "zustand"
import { persist } from "zustand/middleware"
import type { Robot, Task, SimState, InventoryItem, DashboardStats, LogEntry } from "@/types"

export type ConnectionState = "connecting" | "connected" | "reconnecting" | "disconnected"

interface SimulationStore {
  // connection
  connected: boolean
  connectionState: ConnectionState
  wsUrl: string
  // state
  sim: SimState | null
  stats: DashboardStats | null
  robots: Robot[]
  tasks: Task[]
  inventory: InventoryItem[]
  logs: LogEntry[]
  selectedRobot: string | null
  selectedTask: string | null
  // ui
  sidebarOpen: boolean
  fullscreen: boolean
  activePage: string
  showPaths: boolean
  showLabels: boolean
  showHeatmap: boolean
  simSpeed: number
  theme: "dark" | "light"
  // actions
  setConnected: (v: boolean) => void
  setConnectionState: (v: ConnectionState) => void
  setState: (s: SimState) => void
  setStats: (s: DashboardStats) => void
  setSelectedRobot: (id: string | null) => void
  setTasks: (tasks: Task[]) => void
  setSelectedTask: (id: string | null) => void
  setSidebarOpen: (v: boolean) => void
  toggleFullscreen: () => void
  setActivePage: (p: string) => void
  togglePaths: () => void
  toggleLabels: () => void
  toggleHeatmap: () => void
  setSpeed: (v: number) => void
  setTheme: (t: "dark" | "light") => void
  addLog: (l: LogEntry) => void
  setLogs: (logs: LogEntry[]) => void
}

export const useSimStore = create<SimulationStore>()(
  persist(
    (set) => ({
      connected: false,
      connectionState: "connecting",
      wsUrl: "ws://127.0.0.1:8000/ws",
      sim: null,
      stats: null,
      robots: [],
      tasks: [],
      inventory: [],
      logs: [],
      selectedRobot: null,
      selectedTask: null,
      sidebarOpen: true,
      fullscreen: false,
      activePage: "overview",
      showPaths: true,
      showLabels: true,
      showHeatmap: false,
      simSpeed: 1,
      theme: "dark",
      setConnected: (v) => set({ connected: v }),
      setConnectionState: (v) => set({ connectionState: v, connected: v === "connected" }),
      setState: (s) =>
        set((state) => {
          const robots = s.robots || []
          const tasks = s.tasks || []
          return {
            sim: s,
            robots,
            tasks,
            inventory: s.inventory || [],
          }
        }),
      setStats: (s) => set({ stats: s }),
      setSelectedRobot: (id) => set({ selectedRobot: id }),
      setTasks: (tasks) => set({ tasks }),
      setSelectedTask: (id) => set({ selectedTask: id }),
      setSidebarOpen: (v) => set({ sidebarOpen: v }),
      toggleFullscreen: () => set((s) => ({ fullscreen: !s.fullscreen })),
      setActivePage: (p) => set({ activePage: p }),
      togglePaths: () => set((s) => ({ showPaths: !s.showPaths })),
      toggleLabels: () => set((s) => ({ showLabels: !s.showLabels })),
      toggleHeatmap: () => set((s) => ({ showHeatmap: !s.showHeatmap })),
      setSpeed: (v) => set({ simSpeed: v }),
      setTheme: (t) => set({ theme: t }),
      addLog: (l) => set((s) => ({ logs: [l, ...s.logs].slice(0, 500) })),
      setLogs: (logs) => set({ logs }),
    }),
    {
      name: "routara-ui",
      // Only UI preferences survive a reload. Simulation state must always come
      // from the live backend, never from stale localStorage.
      partialize: (s) => ({
        sidebarOpen: s.sidebarOpen,
        fullscreen: s.fullscreen,
        activePage: s.activePage,
        showPaths: s.showPaths,
        showLabels: s.showLabels,
        showHeatmap: s.showHeatmap,
        simSpeed: s.simSpeed,
        theme: s.theme,
        selectedRobot: s.selectedRobot,
      }),
    }
  )
)
