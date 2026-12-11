export interface Robot {
  robot_id: string
  name: string
  x: number
  y: number
  z: number
  row: number
  col: number
  state: string
  battery: number
  speed: number
  cargo_id: string | null
  cargo_quantity: number
  current_task_id: string | null
  pickup_row: number | null
  pickup_col: number | null
  delivery_row: number | null
  delivery_col: number | null
  delivery_label: string | null
  target_row: number | null
  target_col: number | null
  target_x: number | null
  target_z: number | null
  health: string
  communication_status: string
  last_heartbeat: number | null
  distance_travelled: number
  total_energy_consumed: number
  tasks_completed: number
  failures: number
  actual_speed?: number
  direction?: string
  remaining_distance?: number
  eta_seconds?: number
  activity?: string
  state_since?: number
  messages_sent?: number
  messages_received?: number
  messages_failed?: number
  messages_delayed?: number
  latency_ms?: number
  comm_mode?: string
  route: RouteWaypoint[]
  route_index: number
  activity_timeline: string[]
  color: string
}

export interface RouteWaypoint {
  row: number
  col: number
  x: number
  z: number
  t: number
}

export interface Task {
  id?: number
  task_id: string
  cargo_name: string
  cargo_type: string
  quantity: number
  weight: number
  priority: number
  deadline: string | null
  special_instructions: string | null
  status: string
  pickup_x: number | null
  pickup_z: number | null
  pickup_row: number | null
  pickup_col: number | null
  pickup_rack_id: string | null
  pickup_level: number | null
  destination_x: number | null
  destination_z: number | null
  delivery_row: number | null
  delivery_col: number | null
  destination_row: number | null
  destination_col: number | null
  destination_label: string | null
  assigned_robot_id: string | null
  assigned_robot_ids?: string[] | null
  ownership?: { task_id: string; owner_robot_id: string; version: number; acknowledged_by: string[] }
  bids?: { robot_id: string; feasible: boolean; reason?: string; bid_score?: number; bid_factors?: Record<string, number> }[]
  allocation_reason?: string | null
  package_collected_at?: string
  collision?: boolean
  duplicate_assignment?: boolean
  route: number[][] | string | null
  route_distance: number
  estimated_time: number
  created_at: string | null
  started_at: string | null
  completed_at: string | null
  waiting_for_inventory: boolean
}

export interface InventoryItem {
  id?: number
  item_id: string
  name: string
  category: string
  quantity: number
  available: number
  rack_id: string
  level: number
  x: number
  y: number
  z: number
  grid_row: number
  grid_col: number
  weight_per_unit: number
}

export interface DashboardStats {
  total_robots: number
  active_robots: number
  idle_robots: number
  moving_robots: number
  delivering_robots: number
  waiting_robots: number
  charging_robots: number
  failed_robots: number
  active_tasks: number
  completed_tasks: number
  pending_tasks: number
  average_battery: number
  warehouse_traffic: string
  system_health: string
}

export interface SimState {
  mode: string
  running: boolean
  paused: boolean
  speed: number
  robots: Robot[]
  tasks: Task[]
  inventory: InventoryItem[]
  charging_stations: any[]
  zones: any[]
  reservations: any
  metrics: any
  controller: any
  network?: any
  scenario?: any
  analytics?: any
  recent_events?: LogEntry[]
  timestamp: string
}

export interface DeliveryCreate {
  cargo_name: string
  cargo_type?: string
  quantity?: number
  priority?: number
  weight?: number
  deadline?: string | null
  special_instructions?: string | null
  destination_x?: number | null
  destination_z?: number | null
  destination_row?: number | null
  destination_col?: number | null
  destination_label?: string | null
  destination_method?: "manual" | "predefined" | "coordinates"
  pickup_location_id?: string | null
  pickup_item_id?: string | null
  pickup_rack_id?: string | null
  item_id?: string | null
}

export interface LogEntry {
  id: number
  timestamp: string
  event_type: string
  robot_id: string | null
  task_id: string | null
  severity: string
  description: string
  data: string | null
}
