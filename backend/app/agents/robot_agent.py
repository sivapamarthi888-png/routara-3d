"""Decentralized robot agent.

Each robot is an independent logical agent that:
- maintains position, battery, task, route, reservations
- computes bids for tasks
- communicates state (simulated peer-to-peg via the coordination bus)
- decides whether to accept/reject tasks and when to charge
"""

from __future__ import annotations
from typing import Optional, List, Dict, Any, Tuple
from datetime import datetime, timezone
from dataclasses import dataclass, field
import math
import time

from app.pathfinding.astar import astar, Cell
from app.reservations.reservation_table import ReservationTable
from app.simulation.grid import WarehouseGrid


@dataclass
class RouteWaypoint:
    row: int
    col: int
    x: float
    z: float
    time_step: int


@dataclass
class RobotAgent:
    robot_id: str
    name: str
    color: str
    grid: WarehouseGrid
    reservation_table: ReservationTable

    # State
    x: float = 0.0
    y: float = 0.0
    z: float = 0.0
    row: int = 0
    col: int = 0
    state: str = "IDLE"
    battery: float = 100.0
    speed: float = 2.0  # cells per second
    health: str = "healthy"
    communication_status: str = "online"
    last_heartbeat: float = field(default_factory=time.time)

    # Task / cargo
    current_task_id: Optional[str] = None
    assignment_versions: Dict[str, int] = field(default_factory=dict)
    cargo_id: Optional[str] = None
    cargo_quantity: int = 0
    pickup_row: Optional[int] = None
    pickup_col: Optional[int] = None
    delivery_row: Optional[int] = None
    delivery_col: Optional[int] = None
    delivery_label: Optional[str] = None

    # Route
    route: List[RouteWaypoint] = field(default_factory=list)
    route_index: int = 0
    target_row: Optional[int] = None
    target_col: Optional[int] = None
    target_x: Optional[float] = None
    target_z: Optional[float] = None

    # Metrics
    distance_travelled: float = 0.0
    total_energy_consumed: float = 0.0
    tasks_completed: int = 0
    failures: int = 0

    # Live movement telemetry
    actual_speed: float = 0.0
    direction: str = "—"
    last_x: float = 0.0
    last_z: float = 0.0

    # Network telemetry (updated by the simulation bus)
    messages_sent: int = 0
    messages_received: int = 0
    messages_failed: int = 0
    messages_delayed: int = 0
    latency_ms: float = 0.0
    comm_mode: str = "online"

    # Timing
    state_entered_at: float = field(default_factory=time.time)
    activity_timeline: List[str] = field(default_factory=list)

    # Configuration
    battery_drain_per_cell: float = 0.15
    battery_drain_per_second_idle: float = 0.02
    low_battery_threshold: float = 25.0
    critical_battery_threshold: float = 10.0
    charging_rate: float = 5.0  # percent per second while charging
    load_capacity: float = 25.0
    delivery_battery_reserve: float = 15.0

    def __post_init__(self):
        self._log(f"Robot {self.robot_id} initialized at grid ({self.row},{self.col})")

    # ---------------- timeline / logging ----------------
    def _log(self, message: str) -> None:
        ts = datetime.now().strftime("%H:%M:%S")
        entry = f"{ts} — {message}"
        self.activity_timeline.append(entry)
        # keep timeline bounded
        if len(self.activity_timeline) > 200:
            self.activity_timeline = self.activity_timeline[-200:]

    def set_state(self, new_state: str) -> None:
        if self.state != new_state:
            old = self.state
            self.state = new_state
            self.state_entered_at = time.time()
            self._log(f"Entered {new_state} state" + (f" (from {old})" if old else ""))

    # ---------------- position ----------------
    def set_position(self, row: int, col: int) -> None:
        self.last_x, self.last_z = self.x, self.z
        self.row, self.col = row, col
        self.x, self.z = self.grid.grid_to_world(row, col)
        self.y = 0.0

    def record_motion(self, dx: float, dz: float, dt: float) -> None:
        """Track real direction/speed from the distance actually moved."""
        dist = math.hypot(dx, dz)
        if dist < 1e-6 or dt <= 0:
            self.actual_speed = max(0.0, self.actual_speed - 2.0 * dt)
            return
        self.actual_speed = dist / dt
        angle = math.degrees(math.atan2(dx, dz))
        if -22.5 <= angle < 22.5:
            self.direction = "N"
        elif 22.5 <= angle < 67.5:
            self.direction = "NE"
        elif 67.5 <= angle < 112.5:
            self.direction = "E"
        elif 112.5 <= angle < 157.5:
            self.direction = "SE"
        elif angle >= 157.5 or angle < -157.5:
            self.direction = "S"
        elif -157.5 <= angle < -112.5:
            self.direction = "SW"
        elif -112.5 <= angle < -67.5:
            self.direction = "W"
        else:
            self.direction = "NW"

    def remaining_distance(self) -> float:
        """Distance left along the current route in world metres."""
        if not self.route or self.route_index >= len(self.route):
            return 0.0
        total = 0.0
        px, pz = self.x, self.z
        for wp in self.route[self.route_index:]:
            total += math.hypot(wp.x - px, wp.z - pz)
            px, pz = wp.x, wp.z
        return total

    def activity_text(self) -> str:
        return {
            "IDLE": "ROBOT IDLE — WAITING FOR TASK",
            "BIDDING": "BIDDING — EVALUATING TASK",
            "ASSIGNED": "ASSIGNED — PREPARING ROUTE",
            "MOVING_TO_PICKUP": "MOVING TO PICKUP — EN ROUTE",
            "PICKING": "PICKING — LOADING CARGO",
            "MOVING_TO_DELIVERY": "MOVING TO DELIVERY — CARGO ONBOARD",
            "DELIVERING": "DELIVERING — MOVING TOWARD DESTINATION",
            "WAITING": "WAITING — ROUTE RESERVATION CONFLICT",
            "REROUTING": "REROUTING — RECALCULATING PATH",
            "CHARGING": "CHARGING — BATTERY RECOVERY",
            "FAILED": "FAILED — AWAITING RECOVERY",
            "OFFLINE": "OFFLINE — NO HEARTBEAT",
        }.get(self.state, self.state)


    def world_position(self) -> Tuple[float, float, float]:
        return (self.x, self.y, self.z)

    # ---------------- battery ----------------
    def consume_battery(self, cells_moved: float, carrying_cargo: bool = False) -> None:
        drain = cells_moved * self.battery_drain_per_cell
        if carrying_cargo:
            drain *= 1.4  # loaded robot uses more energy
        self.battery = max(0.0, self.battery - drain)
        self.total_energy_consumed += drain
        if self.battery <= self.critical_battery_threshold and self.state not in ("CHARGING", "FAILED", "OFFLINE"):
            self._log(f"CRITICAL battery ({self.battery:.1f}%)")

    def idle_drain(self, dt: float) -> None:
        self.battery = max(0.0, self.battery - self.battery_drain_per_second_idle * dt)

    def charge(self, dt: float) -> float:
        """Charge for dt seconds. Returns new battery level."""
        self.battery = min(100.0, self.battery + self.charging_rate * dt)
        return self.battery

    def needs_charging(self) -> bool:
        return self.battery <= self.low_battery_threshold

    # ---------------- task bidding ----------------
    def acknowledge_assignment(self, task_id: str, version: int) -> bool:
        if version <= self.assignment_versions.get(task_id, 0):
            return False
        self.assignment_versions[task_id] = version
        return True

    def compute_bid(
        self,
        task: Dict[str, Any],
        grid: WarehouseGrid,
    ) -> Dict[str, Any]:
        """Compute a bid for a delivery task. Returns bid dict with feasibility."""
        identity = {"robot_id": self.robot_id, "task_id": task["task_id"]}
        weight = float(task.get("weight", 1) or 0)
        reason = None
        if self.health != "healthy" or self.communication_status == "offline":
            reason = "Robot is not operational"
        elif self.current_task_id:
            reason = "Robot already committed to another task"
        elif self.state != "IDLE":
            reason = f"Robot unavailable ({self.state})"
        elif weight > self.load_capacity:
            reason = f"Load {weight:g} kg exceeds capacity {self.load_capacity:g} kg"
        if reason:
            return {**identity, "feasible": False, "reason": reason}

        pickup = (task["pickup_row"], task["pickup_col"])
        delivery = (task["delivery_row"], task["delivery_col"])
        blocked = grid.obstacles | grid.restricted

        # Path from current position to pickup
        path_to_pickup = astar((self.row, self.col), pickup, grid.rows, grid.cols, blocked)
        if not path_to_pickup:
            return {**identity, "feasible": False, "reason": "No path to pickup"}

        # Path from pickup to delivery
        path_to_delivery = astar(pickup, delivery, grid.rows, grid.cols, blocked)
        if not path_to_delivery:
            return {**identity, "feasible": False, "reason": "No path to delivery"}

        dist_pickup = len(path_to_pickup) - 1
        dist_delivery = len(path_to_delivery) - 1
        total_dist = dist_pickup + dist_delivery

        # Energy estimate
        eta_seconds = total_dist / max(self.speed, 0.5) + 10
        energy = (dist_pickup + 1.5 * dist_delivery) * self.battery_drain_per_cell
        energy += eta_seconds * self.battery_drain_per_second_idle

        # Feasibility: availability, load capacity, route reachability, and
        # battery reserve. Charging/committed robots never enter an auction.
        required_battery = energy + self.delivery_battery_reserve
        if self.battery < required_battery:
            reason = f"Battery reserve required ({required_battery:.1f}%), available {self.battery:.1f}%"
        feasible = reason is None

        # Cost = .45 distance (fraction of grid cells) + .25 energy (fraction
        # of full battery) + .15 workload (completed deliveries, capped at 10)
        # + .15 congestion (fraction of planned waypoints reserved by peers).
        path = path_to_pickup + path_to_delivery[1:]
        conflicts = self.reservation_table.check_path_conflicts(self.robot_id, path, int(time.time() * 10))
        normalized_distance = min(1.0, total_dist / max(1.0, grid.rows * grid.cols))
        normalized_energy = min(1.0, energy / 100.0)
        normalized_workload = min(1.0, self.tasks_completed / 10)
        normalized_congestion = len(conflicts) / len(path)
        bid_score = (
            normalized_distance * 0.45
            + normalized_energy * 0.25
            + normalized_workload * 0.15
            + normalized_congestion * 0.15
        )

        return {
            "feasible": feasible,
            "reason": reason,
            "robot_id": self.robot_id,
            "task_id": task["task_id"],
            "bid_score": round(bid_score, 4),
            "distance_to_pickup": dist_pickup,
            "distance_to_delivery": dist_delivery,
            "total_distance": total_dist,
            "battery_level": round(self.battery, 2),
            "energy_consumption": round(energy, 4),
            "bid_factors": {
                "distance": round(normalized_distance, 4),
                "energy": round(normalized_energy, 4),
                "workload": round(normalized_workload, 4),
                "congestion": round(normalized_congestion, 4),
            },
            "estimated_completion_time": round(eta_seconds, 2),
            "path_to_pickup": path_to_pickup,
            "path_to_delivery": path_to_delivery,
        }

    # ---------------- route execution ----------------
    def assign_route(self, path: List[Cell], start_time_step: int = 0) -> None:
        """Convert a cell path into timed waypoints and reserve cells."""
        self.route = []
        t = start_time_step
        for i, (r, c) in enumerate(path):
            wx, wz = self.grid.grid_to_world(r, c)
            self.route.append(RouteWaypoint(r, c, wx, wz, t))
            t += 1
        self.route_index = 0
        if self.route:
            first = self.route[0]
            self.target_row, self.target_col = first.row, first.col
            self.target_x, self.target_z = first.x, first.z

    def next_waypoint(self) -> Optional[RouteWaypoint]:
        if self.route_index < len(self.route):
            return self.route[self.route_index]
        return None

    def advance_route(self) -> None:
        self.route_index += 1
        if self.route_index < len(self.route):
            wp = self.route[self.route_index]
            self.target_row, self.target_col = wp.row, wp.col
            self.target_x, self.target_z = wp.x, wp.z
        else:
            self.target_row = self.target_col = None
            self.target_x = self.target_z = None

    def has_route(self) -> bool:
        return self.route_index < len(self.route)

    def clear_route(self) -> None:
        self.route = []
        self.route_index = 0
        self.target_row = self.target_col = None
        self.target_x = self.target_z = None

    # ---------------- heartbeat ----------------
    def heartbeat(self) -> None:
        self.last_heartbeat = time.time()
        self.communication_status = "online"

    def is_heartbeat_stale(self, threshold: float = 10.0) -> bool:
        return (time.time() - self.last_heartbeat) > threshold

    def to_dict(self) -> Dict[str, Any]:
        return {
            "robot_id": self.robot_id,
            "name": self.name,
            "x": self.x,
            "y": self.y,
            "z": self.z,
            "row": self.row,
            "col": self.col,
            "state": self.state,
            "battery": round(self.battery, 2),
            "speed": self.speed,
            "cargo_id": self.cargo_id,
            "cargo_quantity": self.cargo_quantity,
            "current_task_id": self.current_task_id,
            "pickup_row": self.pickup_row,
            "pickup_col": self.pickup_col,
            "delivery_row": self.delivery_row,
            "delivery_col": self.delivery_col,
            "delivery_label": self.delivery_label,
            "target_row": self.target_row,
            "target_col": self.target_col,
            "target_x": self.target_x,
            "target_z": self.target_z,
            "health": self.health,
            "communication_status": self.communication_status,
            "last_heartbeat": self.last_heartbeat,
            "distance_travelled": round(self.distance_travelled, 3),
            "total_energy_consumed": round(self.total_energy_consumed, 3),
            "tasks_completed": self.tasks_completed,
            "failures": self.failures,
            "actual_speed": round(self.actual_speed, 3),
            "direction": self.direction,
            "remaining_distance": round(self.remaining_distance(), 3),
            "eta_seconds": round(self.remaining_distance() / max(self.actual_speed, self.speed * self.grid.cell_size, 0.5), 1),
            "activity": self.activity_text(),
            "state_since": round(time.time() - self.state_entered_at, 1),
            "messages_sent": self.messages_sent,
            "messages_received": self.messages_received,
            "messages_failed": self.messages_failed,
            "messages_delayed": self.messages_delayed,
            "latency_ms": round(self.latency_ms, 1),
            "comm_mode": self.comm_mode,
            "route": [{"row": w.row, "col": w.col, "x": w.x, "z": w.z, "t": w.time_step} for w in self.route],
            "route_index": self.route_index,
            "activity_timeline": list(self.activity_timeline),
            "color": self.color,
        }
