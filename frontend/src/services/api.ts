import { useSimStore } from "@/store/simulation"
import type { Task, DeliveryCreate } from "@/types"

const API_BASE = import.meta.env.VITE_API_BASE || "http://127.0.0.1:8000"
const WS_URL = import.meta.env.VITE_WS_URL || "ws://127.0.0.1:8000/ws"

let ws: WebSocket | null = null
let wsReconnectTimer: any = null
let wsPingTimer: any = null
let wsPongTimer: any = null
let wsListeners: Array<(msg: any) => void> = []
let wsEverConnected = false
let wsAttempt = 0

// Retry delays are short at first (the common case: a cold Render instance is
// still booting) and back off so a long outage does not hammer the backend.
const RECONNECT_DELAYS_MS = [2500, 4000, 7000, 12000, 20000, 30000]
const REQUEST_TIMEOUT_MS = 15000
const GET_RETRY_DELAYS_MS = [350, 1000]

function clearSocketTimers(): void {
  if (wsPingTimer) { clearInterval(wsPingTimer); wsPingTimer = null }
  if (wsPongTimer) { clearTimeout(wsPongTimer); wsPongTimer = null }
}

function setConnectionState(state: "connecting" | "connected" | "reconnecting" | "disconnected"): void {
  useSimStore.getState().setConnectionState(state)
}

function scheduleReconnect(): void {
  if (wsReconnectTimer) return
  const delay = RECONNECT_DELAYS_MS[Math.min(wsAttempt, RECONNECT_DELAYS_MS.length - 1)]
  wsAttempt += 1
  wsReconnectTimer = setTimeout(() => {
    wsReconnectTimer = null
    connectWebSocket()
  }, delay)
}

export function connectWebSocket(force = false): void {
  if (!force && ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return
  if (force && ws) {
    try { ws.close() } catch { /* ignore */ }
    ws = null
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    setConnectionState("disconnected")
    scheduleReconnect()
    return
  }
  setConnectionState(wsEverConnected ? "reconnecting" : "connecting")
  let socket: WebSocket
  try {
    socket = new WebSocket(WS_URL)
  } catch {
    setConnectionState("disconnected")
    scheduleReconnect()
    return
  }
  ws = socket
  socket.binaryType = "arraybuffer"

  const isCurrent = () => ws === socket

  socket.onopen = () => {
    if (!isCurrent()) return
    wsEverConnected = true
    wsAttempt = 0
    setConnectionState("connected")
    useSimStore.getState().setConnected(true)
    if (wsReconnectTimer) { clearTimeout(wsReconnectTimer); wsReconnectTimer = null }
    // Application-level heartbeat: a quick tunnel can silently drop an idle
    // socket. Ping every 20 s and force a reconnect when the pong is missing.
    clearSocketTimers()
    const sendPing = () => {
      if (!isCurrent() || socket.readyState !== WebSocket.OPEN) return
      try { socket.send(JSON.stringify({ type: "ping" })) } catch { /* ignore */ }
      if (wsPongTimer) clearTimeout(wsPongTimer)
      wsPongTimer = setTimeout(() => {
        if (isCurrent()) {
          try { socket.close() } catch { /* ignore */ }
        }
      }, 10000)
    }
    sendPing()
    wsPingTimer = setInterval(sendPing, 20000)
  }

  socket.onmessage = (event) => {
    if (!isCurrent()) return
    try {
      const data = JSON.parse(event.data)
      if (data.type === "pong") {
        if (wsPongTimer) { clearTimeout(wsPongTimer); wsPongTimer = null }
        return
      }
      wsListeners.forEach((fn) => fn(data))
      if (data.type === "simulation_state" && data.payload) {
        useSimStore.getState().setState(data.payload)
      }
    } catch (e) {
      console.warn("WS parse error", e)
    }
  }

  socket.onclose = () => {
    if (!isCurrent()) return
    clearSocketTimers()
    setConnectionState(wsEverConnected ? "reconnecting" : "disconnected")
    useSimStore.getState().setConnected(false)
    ws = null
    scheduleReconnect()
  }

  socket.onerror = () => {
    if (!isCurrent()) return
    useSimStore.getState().setConnected(false)
    setConnectionState(wsEverConnected ? "reconnecting" : "disconnected")
    // Let onclose drive reconnect; force it if the socket never closes.
    try { socket.close() } catch { /* ignore */ }
  }
}

// A suspended tab or a sleeping Render instance can drop the socket while the
// page is in the background; reconnect as soon as the operator returns instead
// of waiting for the next timer tick.
if (typeof window !== "undefined") {
  window.addEventListener("online", () => connectWebSocket())
  window.addEventListener("offline", () => setConnectionState("disconnected"))
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") connectWebSocket()
  })
}

export function disconnectWebSocket(): void {
  if (wsReconnectTimer) {
    clearTimeout(wsReconnectTimer)
    wsReconnectTimer = null
  }
  clearSocketTimers()
  if (ws) {
    ws.close()
    ws = null
  }
  wsAttempt = 0
  setConnectionState("disconnected")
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
  const method = (opts.method || "GET").toUpperCase()
  const retryable = method === "GET" || method === "HEAD"
  let lastError: unknown
  for (let attempt = 0; attempt <= (retryable ? GET_RETRY_DELAYS_MS.length : 0); attempt += 1) {
    if (attempt > 0) {
      await new Promise((resolve) => window.setTimeout(resolve, GET_RETRY_DELAYS_MS[attempt - 1]))
    }
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    try {
      const res = await fetch(`${API_BASE}${path}`, {
        headers: { "Content-Type": "application/json", ...opts.headers },
        ...opts,
        signal: controller.signal,
      })
      window.clearTimeout(timeout)
      if (res.ok) return res.json()
      const text = await res.text().catch(() => "")
      // Retry only transient server/rate-limit responses for idempotent reads.
      if (!retryable || ![408, 429, 500, 502, 503, 504].includes(res.status)) {
        throw new Error(text || `Request failed ${res.status}`)
      }
      lastError = new Error(text || `Request failed ${res.status}`)
    } catch (error) {
      window.clearTimeout(timeout)
      lastError = error
      if (error instanceof Error && error.message.startsWith("Request failed")) {
        throw error
      }
      if (!retryable) {
        useSimStore.getState().setConnectionState("reconnecting")
        throw error
      }
      useSimStore.getState().setConnectionState("reconnecting")
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Request failed")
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
export const listWarehouseLocations = () => request("/api/warehouse/locations")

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

// ---------- Network monitoring ----------
export const getNetwork = () => request("/api/network")
export const setNetworkMode = (robotId: string, mode: string) =>
  request(`/api/network/${robotId}/${mode}`, { method: "POST" })

// ---------- Scenarios ----------
export const getScenario = () => request("/api/scenarios")
export const startScenario = (id: string, config?: Record<string, unknown>) =>
  request(`/api/scenarios/${id}/start`, { method: "POST", body: JSON.stringify(config || {}) })
export const pauseScenario = (id: string) => request(`/api/scenarios/${id}/pause`, { method: "POST" })
export const resumeScenario = (id: string) => request(`/api/scenarios/${id}/resume`, { method: "POST" })
export const stopScenario = (id: string) => request(`/api/scenarios/${id}/stop`, { method: "POST" })
export const resetScenario = (id: string) => request(`/api/scenarios/${id}/reset`, { method: "POST" })

// ---------- Analytics / experiments ----------
export const getAnalytics = () => request("/api/analytics")
export const getExperimentComparison = () => request("/api/experiments/comparison")
export const analyticsExportUrl = (format: "csv" | "json") =>
  `${API_BASE}/api/analytics/export?format=${format}`

// ---------- Health ----------
export const health = () => request("/health")
