import { useSimStore } from "@/store/simulation"
import type { Task, DeliveryCreate } from "@/types"

const API_BASE = import.meta.env.VITE_API_BASE || "http://127.0.0.1:8000"
const WS_URL = import.meta.env.VITE_WS_URL || "ws://127.0.0.1:8000/ws"

let ws: WebSocket | null = null
let wsReconnectTimer: any = null
let wsListeners: Array<(msg: any) => void> = []

export function connectWebSocket(): void {
  if (ws && ws.readyState === WebSocket.OPEN) return
  try {
    ws = new WebSocket(WS_URL)
    ws.binaryType = "arraybuffer"
    ws.onopen = () => {
      useSimStore.getState().setConnected(true)
      wsReconnectTimer = null
    }
    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data)
        wsListeners.forEach((fn) => fn(data))
        if (data.type === "simulation_state" && data.payload) {
          useSimStore.getState().setState(data.payload)
        }
        if (data.type === "pong") {
          // heartbeat ack
        }
      } catch (e) {
        console.warn("WS parse error", e)
      }
    }
    ws.onclose = () => {
      useSimStore.getState().setConnected(false)
      ws = null
      scheduleReconnect()
    }
    ws.onerror = () => {
      useSimStore.getState().setConnected(false)
    }
  } catch (e) {
    useSimStore.getState().setConnected(false)
    scheduleReconnect()
  }
}

function scheduleReconnect(): void {
  if (wsReconnectTimer) return
  wsReconnectTimer = setTimeout(() => {
    wsReconnectTimer = null
    connectWebSocket()
  }, 3000)
}

export function disconnectWebSocket(): void {
  if (wsReconnectTimer) {
    clearTimeout(wsReconnectTimer)
    wsReconnectTimer = null
  }
  if (ws) {
    ws.close()
    ws = null
  }
  useSimStore.getState().setConnected(false)
}

export function onWSMessage(fn: (msg: any) => void): () => void {
  wsListeners.push(fn)
  return () => {
    wsListeners = wsListeners.filter((f) => f !== fn)
  }
}

export function sendWS(msg: any): void {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg))
  }
}

async function request(path: string, opts: RequestInit = {}): Promise<any> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { "Content-Type": "application/json", ...opts.headers },
    ...opts,
  })
  if (!res.ok) {
    const text = await res.text().catch(() => "")
    throw new Error(text || `Request failed ${res.status}`)
  }
  return res.json()
}

// ---------- Robots ----------
export const listRobots = () => request("/api/robots")
export const getRobot = (id: string) => request(`/api/robots/${id}`)

// ---------- Tasks ----------
export const listTasks = () => request("/api/tasks")
export const createTask = (body: DeliveryCreate) => request("/api/tasks", { method: "POST", body: JSON.stringify(body) })
export const cancelTask = (id: string) => request(`/api/tasks/${id}`, { method: "DELETE" })

// ---------- Delivery (alias) ----------
export const createDelivery = (body: DeliveryCreate) => request("/api/delivery", { method: "POST", body: JSON.stringify(body) })

// ---------- Inventory ----------
export const listInventory = () => request("/api/inventory")

// ---------- Simulation control ----------
export const simStart = (mode: string) => request("/api/simulation/start", { method: "POST", body: JSON.stringify({ mode }) })
export const simPause = () => request("/api/simulation/pause", { method: "POST" })
export const simResume = () => request("/api/simulation/resume", { method: "POST" })
export const simStop = () => request("/api/simulation/stop", { method: "POST" })
export const simReset = () => request("/api/simulation/reset", { method: "POST" })
export const simSpeed = (speed: number) => request("/api/simulation/speed", { method: "POST", body: JSON.stringify({ speed }) })
export const simState = () => request("/api/simulation/state")

// ---------- Destination ----------
export const validateDestination = (row: number, col: number) =>
  request("/api/destination/validate", { method: "POST", body: JSON.stringify({ row, col }) })
export const listLocations = () => request("/api/locations")

// ---------- Failure lab ----------
export const injectRobotFailure = (robotId: string) =>
  request(`/api/failure/robot/${robotId}`, { method: "POST" })
export const recoverRobot = (robotId: string) =>
  request(`/api/failure/robot/${robotId}/recover`, { method: "POST" })
export const crashController = () => request("/api/failure/controller/crash", { method: "POST" })
export const controllerFailover = () => request("/api/failure/controller/failover", { method: "POST" })

// ---------- Experiments ----------
export const createExperiment = (mode: string, robotCount = 5, taskCount = 5) =>
  request("/api/experiments", { method: "POST", body: JSON.stringify({ mode, robot_count: robotCount, task_count: taskCount }) })
export const listExperiments = () => request("/api/experiments")
export const completeExperiment = (id: string) => request(`/api/experiments/${id}/complete`, { method: "POST" })

// ---------- Logs / dashboard ----------
export const getLogs = (limit = 200) => request(`/api/logs?limit=${limit}`)
export const getDashboardStats = () => request("/api/dashboard/stats")

// ---------- Health ----------
export const health = () => request("/health")
