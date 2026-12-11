"""Core simulation engine.

Server-authoritative simulation loop:
- ticks at fixed interval
- moves robots along reserved routes
- handles task lifecycle (bidding -> assignment -> pickup -> delivery)
- handles battery, charging, failures, deadlock detection, rerouting
- supports both CENTRALIZED and DECENTRALIZED modes
- broadcasts full state over WebSocket
"""

from __future__ import annotations
import threading
import time
import json
import math
import uuid
from collections import deque
from datetime import datetime, timezone
from typing import Dict, List, Optional, Tuple, Any

from app.database import SessionLocal, init_db
from app.models import (
    Base, Robot, Task, InventoryItem, ChargingStation, Zone, EventLog, Experiment, Reservation
)
from app.simulation.grid import WarehouseGrid
from app.simulation.fleet import FLEET_SPEC, FLEET_IDS, FLEET_BY_ID, canonical_color, canonical_name, safe_home_cells
from app.agents.robot_agent import RobotAgent, RouteWaypoint
from app.reservations.reservation_table import ReservationTable
from app.pathfinding.astar import astar, Cell
from app.coordination.task_allocator import collect_bids, select_best_bid, allocate_task

# ---- Simulation constants ----
TICK_HZ = 10.0
DT = 1.0 / TICK_HZ
CELL_SIZE = 2.0
ROBOT_SPEED_CELLS_PER_SEC = 2.0
PICKUP_DWELL_SEC = 3.0
DELIVERY_DWELL_SEC = 3.0

CENTRALIZED_SCENARIO_IDS = ("centralized_normal", "centralized_problematic")
DECENTRALIZED_SCENARIO_IDS = ("decentralized_normal", "decentralized_multi_assignment")

SCENARIO_DEFS = {
    "centralized_normal": {
        "name": "Normal Centralized",
        "description": "One central controller evaluates every available robot and dispatches the delivery to exactly one suitable robot.",
        "method": "CENTRALIZED",
    },
    "centralized_problematic": {
        "name": "Problematic Centralized — Duplicate Assignment",
        "description": "Two equally eligible robots both receive the same task ID and converge on the same pickup, producing a collision and an undelivered product.",
        "method": "CENTRALIZED",
    },
    "decentralized_normal": {
        "name": "Normal Decentralized",
        "description": "Robots exchange bids and independently select one suitable winner for the delivery.",
        "method": "DECENTRALIZED",
    },
    "decentralized_multi_assignment": {
        "name": "Coordinated Decentralized — Multiple Assignment",
        "description": "Two robots receive the same task, coordinate priority and routes, and avoid collision through waiting and yielding.",
        "method": "DECENTRALIZED",
    },
    "normal": {"name": "Normal Operations", "description": "Five agents run the standard decentralized delivery flow."},
    "high_traffic": {"name": "High Traffic", "description": "Extra delivery demand and faster operations stress the bidding loop."},
    "congestion": {"name": "Multiple Robot Congestion", "description": "Several orders target the same delivery zone, forcing reservation negotiation."},
    "blocked_aisle": {"name": "Blocked Aisle", "description": "A navigable aisle cell is blocked; active robots must replan."},
    "robot_failure": {"name": "Robot Failure", "description": "AMR-03 fails mid-operation and its work is redistributed."},
    "network_failure": {"name": "Network Failure", "description": "AMR-02 and AMR-04 lose connectivity; peers continue without them."},
    "low_battery": {"name": "Low Battery Emergency", "description": "Two agents hit low battery and are dispatched to charging."},
    "charging_congestion": {"name": "Charging Station Congestion", "description": "Charging capacity is reduced while multiple robots need power."},
    "deadlock": {"name": "Deadlock Situation", "description": "Opposing traffic creates a reservation cycle that deadlock recovery must break."},
    "dynamic_obstacle": {"name": "Dynamic Obstacle", "description": "A new obstacle appears directly on the busiest robot's route."},
    "multi_delivery": {"name": "Multiple Simultaneous Deliveries", "description": "Six deliveries are released at once across all zones."},
    "stress_test": {"name": "Full Fleet Stress Test", "description": "Ten deliveries at 2x speed exercise the whole fleet and network."},
}


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class SimulationEngine:
    def __init__(self, mode: str = "DECENTRALIZED"):
        self.mode = mode  # "CENTRALIZED" or "DECENTRALIZED"
        self.grid = WarehouseGrid(cell_size=CELL_SIZE)
        self.reservation_table = ReservationTable(horizon=300)

        self.agents: Dict[str, RobotAgent] = {}
        self.tasks: Dict[str, Dict[str, Any]] = {}
        self.inventory: Dict[str, Dict[str, Any]] = {}
        self.charging_stations: List[Dict[str, Any]] = []
        self.zones: List[Dict[str, Any]] = []

        self.running = False
        self.paused = False
        self.speed_multiplier = 1.0
        self._thread: Optional[threading.Thread] = None
        self._lock = threading.RLock()

        # WebSocket broadcast callback (set by main app)
        self.broadcast_callback = None

        # Centralized mode state
        self.primary_controller_healthy = True
        self.backup_controller_healthy = True
        self.controller_fail_time: Optional[float] = None
        self.failover_start_time: Optional[float] = None
        self.recovery_complete_time: Optional[float] = None

        # Experiment tracking
        self.experiment: Optional[Dict[str, Any]] = None
        self.experiment_start_time: Optional[float] = None
        self.failure_injected_at: Optional[float] = None
        self.failure_detected_at: Optional[float] = None
        self.last_recovery_at: Optional[float] = None
        # Tasks whose robot died (or was cut off with the controller) and that had
        # to be handed to another agent -- the basis of the interruption metrics.
        self.interrupted_task_ids: set = set()

        # Metrics
        self.collision_events = 0
        self.deadlock_events = 0
        self.total_distance = 0.0
        self.total_energy = 0.0
        # Snapshot taken when a run starts, so per-experiment metrics are deltas.
        self._baseline: Dict[str, float] = {"completed": 0.0, "distance": 0.0, "energy": 0.0}

        # Live coordination/comms feed (also broadcast in every state snapshot so
        # the operator can watch bids, reservations, collisions and handoffs).
        self.recent_events: deque = deque(maxlen=120)

        # Dynamic environment / scenario state. _base_obstacles preserves the
        # static warehouse layout so scenario obstacles can always be removed.
        self._base_obstacles = set(self.grid.obstacles)
        self.dynamic_obstacles: set = set()
        self.scenario: Optional[Dict[str, Any]] = None
        self.scenario_events: deque = deque(maxlen=240)
        # Centralized scenario evidence: the duplicate-assignment run state and
        # the last measured snapshot for each of the two centralized scenarios.
        self.centralized_duplicate: Optional[Dict[str, Any]] = None
        self.centralized_comparison: Dict[str, Dict[str, Any]] = {}
        self._scheduled_actions: List[Dict[str, Any]] = []
        self.analytics_history: deque = deque(maxlen=600)
        self._last_analytics_sample = 0.0

        # Aggregate network counters (derived from real simulation events).
        self.network_sent = 0
        self.network_received = 0
        self.network_failed = 0
        self.network_delayed = 0

        # Initialize database + seed data
        init_db()
        self._seed_database()
        # Hydrate the canonical fleet immediately. Without this the engine has
        # zero agents until someone presses Start, so the first WebSocket
        # snapshot (and the 3D warehouse) showed no robots at all.
        self._load_robots_from_db()

    # ---------------- seeding ----------------
    def _seed_database(self) -> None:
        db = SessionLocal()
        try:
            # Upsert the canonical fleet. The old code only seeded when the table
            # was completely empty, so a partially-populated registry stayed
            # permanently short of robots.
            homes = safe_home_cells(self.grid)
            for spec in FLEET_SPEC:
                robot_id = str(spec["robot_id"])
                row, col = homes[robot_id]
                x, z = self.grid.grid_to_world(row, col)
                rb = db.query(Robot).filter(Robot.robot_id == robot_id).first()
                if rb is None:
                    rb = Robot(
                        robot_id=robot_id,
                        name=canonical_name(robot_id),
                        x=x, y=0.0, z=z,
                        grid_row=row, grid_col=col,
                        state="IDLE",
                        battery=100.0,
                        speed=ROBOT_SPEED_CELLS_PER_SEC,
                        color=canonical_color(robot_id),
                    )
                    db.add(rb)
                else:
                    # Repair stale identity data (older seeds used a different
                    # palette) and park the robot on its canonical home cell.
                    rb.name = canonical_name(robot_id)
                    rb.color = canonical_color(robot_id)
                    rb.x, rb.y, rb.z = x, 0.0, z
                    rb.grid_row, rb.grid_col = row, col
            db.commit()

            # Seed inventory items at rack-adjacent pickup-adjacent cells
            if db.query(InventoryItem).count() == 0:
                cargo_list = [
                    ("CARTON-ELECTRONICS-01", "Electronics", "carton", 24, 1.2),
                    ("CARTON-AUTO-PARTS-02", "Auto Parts", "carton", 18, 2.5),
                    ("CARTON-FOOD-BEV-03", "Food & Beverage", "carton", 30, 0.8),
                    ("CARTON-PHARMA-04", "Pharma", "carton", 12, 0.5),
                    ("CARTON-TEXTILE-05", "Textiles", "carton", 40, 0.6),
                    ("PALLET-MACHINERY-06", "Machinery", "pallet", 6, 15.0),
                    ("PALLET-CONSUMER-07", "Consumer Goods", "pallet", 22, 3.0),
                ]
                # rack IDs are resolved through the authoritative grid mapping.
                rack_cells = [
                    ("RACK-A-01", 2, 1), ("RACK-B-01", 2, 2),
                    ("RACK-C-01", 2, 3), ("RACK-D-01", 2, 4),
                    ("RACK-A-02", 3, 1), ("RACK-B-02", 3, 2),
                ]
                idx = 0
                for rack_id, level, _ in rack_cells:
                    if idx >= len(cargo_list):
                        break
                    name, cat, _, total_qty, wpu = cargo_list[idx]
                    point = self.grid.rack_pickup(rack_id)
                    item = InventoryItem(
                        item_id=f"ITEM-{idx+1:03d}",
                        name=name,
                        category=cat,
                        quantity=total_qty,
                        available=total_qty,
                        rack_id=rack_id,
                        level=level,
                        x=point["x"], y=0.25, z=point["z"],
                        grid_row=point["row"], grid_col=point["col"],
                        weight_per_unit=wpu,
                    )
                    db.add(item)
                    idx += 1
                db.commit()

            # Every physical rack is a valid pickup location. Older databases
            # were seeded with only six inventory rows; fill the remaining
            # rack cells without duplicating existing item IDs.
            existing_racks = {str(item.rack_id) for item in db.query(InventoryItem).all()}
            extra_racks = [
                "RACK-C-01", "RACK-D-01", "RACK-E-01", "RACK-F-01",
                "RACK-C-02", "RACK-D-02", "RACK-E-02", "RACK-F-02",
            ]
            next_item = db.query(InventoryItem).count() + 1
            for rack_id in extra_racks:
                if rack_id in existing_racks:
                    continue
                point = self.grid.rack_pickup(rack_id)
                db.add(InventoryItem(
                    item_id=f"ITEM-{next_item:03d}", name=f"Rack {rack_id} Stock",
                    category="package", quantity=20, available=20, rack_id=rack_id,
                    level=2, x=point["x"], y=0.25, z=point["z"],
                    grid_row=point["row"], grid_col=point["col"],
                    weight_per_unit=1.0,
                ))
                next_item += 1
            db.commit()

            # Seed charging stations
            for item in db.query(InventoryItem).all():
                point = self.grid.rack_pickup(str(item.rack_id))
                item.x, item.z = point["x"], point["z"]
                item.grid_row, item.grid_col = point["row"], point["col"]
            db.commit()

            if db.query(ChargingStation).count() == 0:
                for cs in self.grid.charging_stations:
                    db.add(ChargingStation(**cs))
                db.commit()

            # Seed zones (dedupe by zone_id)
            if db.query(Zone).count() == 0:
                seen = set()
                zone_rows = []
                for z in self.grid.delivery_zones + self.grid.pickup_zones:
                    if z["zone_id"] in seen:
                        continue
                    seen.add(z["zone_id"])
                    zone_rows.append(Zone(
                        zone_id=z["zone_id"],
                        zone_type="delivery" if "DELIVERY" in z["zone_id"] or "DISPATCH" in z["zone_id"] or "LOADING" in z["zone_id"] else "pickup",
                        label=z["label"],
                        x=z["x"], z=z["z"],
                        width=8.0, depth=6.0,
                        grid_row_min=z["row"], grid_row_max=z["row"],
                        grid_col_min=z["col"], grid_col_max=z["col"],
                        is_navigable=True,
                    ))
                # restricted zones
                zone_rows.append(Zone(zone_id="RESTRICTED-HIGH-VOLTAGE", zone_type="restricted", label="Restricted - High Voltage",
                                      x=-38.0, z=-30.0, width=6, depth=6,
                                      grid_row_min=2, grid_row_max=4, grid_col_min=2, grid_col_max=4, is_navigable=False))
                db.add_all(zone_rows)
                db.commit()
        finally:
            db.close()

    # ---------------- public control API ----------------
    def _load_robots_from_db(self) -> None:
        """Hydrate the canonical five-agent fleet from the DB registry.

        Only the canonical AMR-01..AMR-05 rows are used, and every agent is
        placed on a unique navigable staging cell. This guarantees the fleet can
        never be missing robots, duplicated, or spawned inside a rack/wall.
        """
        db = SessionLocal()
        try:
            rows = db.query(Robot).all()
        finally:
            db.close()
        by_id = {row.robot_id: row for row in rows}
        homes = safe_home_cells(self.grid)

        self.agents = {}
        for spec in FLEET_SPEC:
            robot_id = str(spec["robot_id"])
            row = by_id.get(robot_id)
            row_cell = homes[robot_id]
            x, z = self.grid.grid_to_world(*row_cell)
            agent = RobotAgent(
                robot_id=robot_id,
                name=canonical_name(robot_id),
                color=canonical_color(robot_id),
                grid=self.grid,
                reservation_table=self.reservation_table,
                x=x, y=0.0, z=z,
                row=row_cell[0], col=row_cell[1],
                state=row.state if row is not None else "IDLE",
                battery=row.battery if row is not None else 100.0,
                speed=row.speed if row is not None else ROBOT_SPEED_CELLS_PER_SEC,
                health=row.health if row is not None else "healthy",
                communication_status=row.communication_status if row is not None else "online",
            )
            if row is not None:
                # sync persisted task/cargo fields (read-only mirrors of the DB)
                agent.current_task_id = row.current_task_id
                agent.cargo_id = row.cargo_id
                agent.cargo_quantity = row.cargo_quantity
                agent.delivery_row, agent.delivery_col = row.target_row, row.target_col
                agent.delivery_label = None
                agent.distance_travelled = row.distance_travelled
                agent.target_row, agent.target_col = row.target_row, row.target_col
                agent.target_x, agent.target_z = row.target_x, row.target_z
            agent.set_position(*row_cell)
            agent.last_x, agent.last_z = agent.x, agent.z
            agent.heartbeat()
            self.agents[agent.robot_id] = agent
        # Sync derived lookup tables from grid/DB
        self.charging_stations = list(self.grid.charging_stations)
        self.zones = [
            {"zone_id": z.zone_id, "zone_type": z.zone_type, "label": z.label,
             "x": z.x, "z": z.z, "row": z.grid_row_min, "col": z.grid_col_min,
             "type": z.zone_type} for z in self.grid.zones.values()
        ]
        db = SessionLocal()
        try:
            items = db.query(InventoryItem).all()
            self.inventory = {
                it.item_id: {
                    "item_id": it.item_id, "name": it.name, "category": it.category,
                    "quantity": it.quantity, "available": it.available,
                    "rack_id": it.rack_id, "level": it.level,
                    "x": it.x, "y": it.y, "z": it.z,
                    "grid_row": it.grid_row, "grid_col": it.grid_col,
                    "weight_per_unit": it.weight_per_unit,
                } for it in items
            }
        finally:
            db.close()

    def start(self, mode: str = "DECENTRALIZED") -> None:
        with self._lock:
            self.mode = mode
            self.running = True
            self.paused = False
            self.primary_controller_healthy = True
            self.backup_controller_healthy = True
            self.controller_fail_time = None
            self.failover_start_time = None
            self.recovery_complete_time = None
            self.experiment_start_time = time.time()
            self.collision_events = 0
            self.deadlock_events = 0
            # Fresh failure-lab window for this run
            self.failure_injected_at = None
            self.failure_detected_at = None
            self.last_recovery_at = None
            self.interrupted_task_ids = set()
            self._baseline = {
                "completed": float(sum(1 for t in self.tasks.values() if t["status"] == "COMPLETED")),
                "distance": float(self.total_distance),
                "energy": float(self.total_energy),
            }
        # Hydrate agents from DB (authoritative robot registry)
        self._load_robots_from_db()
        if self._thread is None or not self._thread.is_alive():
            self._thread = threading.Thread(target=self._run_loop, daemon=True)
            self._thread.start()

    def pause(self) -> None:
        with self._lock:
            self.paused = True

    def resume(self) -> None:
        with self._lock:
            self.paused = False

    def stop(self) -> None:
        with self._lock:
            self.running = False
        # Wait for the simulation thread to finish so DB connections are released.
        if self._thread is not None and self._thread.is_alive():
            self._thread.join(timeout=5.0)

    def reset(self) -> None:
        """Full operator reset: fleet, tasks, network and scenario environment."""
        self._reset_fleet()
        with self._lock:
            for cell in list(self.dynamic_obstacles):
                self.grid.obstacles.discard(cell)
            self.dynamic_obstacles.clear()
            self.grid.obstacles = set(self._base_obstacles)
            self.scenario = None
            self.scenario_events.clear()
            self.centralized_duplicate = None
            self._scheduled_actions.clear()
            self.analytics_history.clear()
            for cs in self.charging_stations:
                cs["is_occupied"] = False
        self._log_event("FLEET_RESET", description="Fleet returned to staging; task register and scenario cleared")

    def _persist_fleet(self, homes: Optional[Dict[str, Tuple[int, int]]] = None) -> None:
        """Write live staging positions/identity back to the robot registry."""
        homes = homes or safe_home_cells(self.grid)
        db = SessionLocal()
        try:
            for robot_id in FLEET_IDS:
                row = db.query(Robot).filter(Robot.robot_id == robot_id).first()
                if row is None:
                    continue
                r, c = homes[robot_id]
                x, z = self.grid.grid_to_world(r, c)
                row.x, row.y, row.z = x, 0.0, z
                row.grid_row, row.grid_col = r, c
                row.name = canonical_name(robot_id)
                row.color = canonical_color(robot_id)
            db.commit()
        except Exception:
            db.rollback()
        finally:
            db.close()

    def _reset_fleet(self) -> None:
        """Return the canonical fleet to unique staging cells and drop live tasks.

        Positions are persisted back to the DB so a backend restart (or the
        start() reload) cannot resurrect stale, overlapping coordinates.
        """
        homes = safe_home_cells(self.grid)
        with self._lock:
            for robot_id in FLEET_IDS:
                agent = self.agents.get(robot_id)
                if agent is None:
                    continue
                row, col = homes[robot_id]
                agent.set_position(row, col)
                agent.color = canonical_color(robot_id)
                agent.name = canonical_name(robot_id)
                agent.battery = 100.0
                agent.health = "healthy"
                agent.communication_status = "online"
                agent.comm_mode = "online"
                agent.latency_ms = 0.0
                agent.current_task_id = None
                agent.cargo_id = None
                agent.cargo_quantity = 0
                agent.pickup_row = agent.pickup_col = None
                agent.delivery_row = agent.delivery_col = None
                agent.delivery_label = None
                agent.target_row = agent.target_col = None
                agent.target_x = agent.target_z = None
                agent.actual_speed = 0.0
                agent.direction = "—"
                agent.last_x, agent.last_z = agent.x, agent.z
                agent.clear_route()
                agent.set_state("IDLE")
                agent.activity_timeline.clear()
                agent._log(f"Robot {agent.robot_id} reset to staging")
                self.reservation_table.release_all_for_robot(robot_id)
            self._persist_fleet(homes)
            self.tasks.clear()
            self.interrupted_task_ids.clear()
            self.collision_events = 0
            self.deadlock_events = 0
            self.failure_injected_at = None
            self.failure_detected_at = None
            self.last_recovery_at = None
            self._baseline = {
                "completed": 0.0,
                "distance": float(self.total_distance),
                "energy": float(self.total_energy),
            }

    def set_speed(self, multiplier: float) -> None:
        with self._lock:
            self.speed_multiplier = max(0.1, min(4.0, multiplier))

    def _resolve_destination(self, delivery: Dict[str, Any]) -> Dict[str, Any]:
        """Return a guaranteed-valid delivery destination.

        The operator may click anywhere in the 3D scene; clicks that land on a
        rack, wall or aisle outside the allowed unloading band are snapped to the
        nearest legal delivery zone instead of creating an impossible route.
        """
        zones = [z for z in (self.grid.delivery_zones or [])
                 if self.grid.is_navigable_cell(z["row"], z["col"])]
        if not zones:
            zones = list(self.grid.delivery_zones or [])

        raw_row = delivery.get("destination_row")
        raw_col = delivery.get("destination_col")
        if raw_row is None or raw_col is None:
            x, z = delivery.get("destination_x"), delivery.get("destination_z")
            if x is not None and z is not None:
                raw_row, raw_col = self.grid.world_to_grid(float(x), float(z))

        if raw_row is not None and raw_col is not None:
            row, col = int(raw_row), int(raw_col)
            check = self.grid.validate_destination(row, col)
            if check.get("valid"):
                x, z = self.grid.grid_to_world(row, col)
                return {
                    "x": x, "z": z, "row": row, "col": col,
                    "label": delivery.get("destination_label") or f"Grid({row},{col})",
                }
            if zones:
                best = min(zones, key=lambda zn: abs(zn["row"] - row) + abs(zn["col"] - col))
                return {"x": best["x"], "z": best["z"], "row": best["row"],
                        "col": best["col"], "label": best["label"]}

        if zones:
            best = zones[0]
            return {"x": best["x"], "z": best["z"], "row": best["row"],
                    "col": best["col"], "label": best["label"]}
        return {"x": 0.0, "z": 0.0, "row": 2, "col": 5, "label": "DELIVERY-ZONE-01"}

    def add_delivery(self, delivery: Dict[str, Any]) -> str:
        """Create a new delivery task (manual destination selection by operator)."""
        task_id = f"TASK-{uuid.uuid4().hex[:8].upper()}"
        dest = self._resolve_destination(delivery)
        with self._lock:
            task = {
                "task_id": task_id,
                "cargo_name": delivery.get("cargo_name", "Package"),
                "cargo_type": delivery.get("cargo_type", "package"),
                "quantity": delivery.get("quantity", 1),
                "weight": delivery.get("weight", 1.0),
                "priority": delivery.get("priority", 1),
                "deadline": delivery.get("deadline"),
                "special_instructions": delivery.get("special_instructions"),
                "status": "PENDING",
                "destination_x": dest["x"],
                "destination_z": dest["z"],
                "destination_row": dest["row"],
                "destination_col": dest["col"],
                "delivery_row": dest["row"],
                "delivery_col": dest["col"],
                "destination_label": dest["label"],
                "destination_method": delivery.get("destination_method", "manual"),
                "pickup_location_id": delivery.get("pickup_location_id"),
                "pickup_item_id": delivery.get("pickup_item_id"),
                "pickup_rack_id": delivery.get("pickup_rack_id"),
                "pickup_row": None,
                "pickup_col": None,
                "pickup_x": None,
                "pickup_z": None,
                "pickup_rack_id": None,
                "pickup_level": None,
                "item_id": delivery.get("item_id"),
                "assigned_robot_id": None,
                "assigned_robot_ids": [],
                "assignment_version": 0,
                "bids": [],
                "last_robot_id": None,
                "created_at": now_iso(),
                "started_at": None,
                "completed_at": None,
                "route": [],
                "route_distance": 0.0,
                "estimated_time": 0.0,
                "waiting_for_inventory": False,
            }
            self.tasks[task_id] = task
        self._log_event("TASK_CREATED", task_id=task_id,
                        description=f"New delivery {task_id}: {task['cargo_name']} x{task['quantity']} -> {task['destination_label']}")
        return task_id

    def cancel_task(self, task_id: str) -> bool:
        with self._lock:
            task = self.tasks.get(task_id)
            if task is None:
                return False
            if task["status"] in ("COMPLETED", "CANCELLED"):
                return False

            robot_ids = list(task.get("assigned_robot_ids") or [])
            if not robot_ids and task.get("assigned_robot_id"):
                robot_ids = [task["assigned_robot_id"]]
            robot_id = robot_ids[0] if robot_ids else None
            for assigned_id in robot_ids:
                if assigned_id not in self.agents:
                    continue
                agent = self.agents[assigned_id]
                if agent.current_task_id == task_id:
                    agent.current_task_id = None
                    agent.cargo_id = None
                    agent.cargo_quantity = 0
                    agent.pickup_row = agent.pickup_col = None
                    agent.delivery_row = agent.delivery_col = None
                    agent.delivery_label = None
                    agent.clear_route()
                    agent.set_state("IDLE")
                self.reservation_table.release_all_for_robot(assigned_id)

            task["status"] = "CANCELLED"
            task["assigned_robot_id"] = None
            task["assigned_robot_ids"] = []
            task["waiting_for_inventory"] = False
            self.interrupted_task_ids.discard(task_id)
            self._log_event("TASK_CANCELLED", task_id=task_id,
                            robot_id=robot_id,
                            description=f"Task {task_id} cancelled by operator")

        # Keep the persisted row consistent so the DB never reports a cancelled
        # order as still pending.
        db = SessionLocal()
        try:
            row = db.query(Task).filter(Task.task_id == task_id).first()
            if row:
                row.status = "CANCELLED"
                row.assigned_robot_id = None
                db.commit()
        except Exception:
            db.rollback()
        finally:
            db.close()
        return True


    # ---------------- inventory lookup ----------------
    def _lookup_inventory(self, task: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        """Find best inventory location for the cargo. Returns pickup details or None."""
        db = SessionLocal()
        try:
            # Operator selected a specific product: honour it when it still has
            # enough stock, otherwise fall through to the normal allocation.
            requested_rack = task.get("pickup_rack_id")
            if requested_rack:
                item = db.query(InventoryItem).filter(
                    InventoryItem.rack_id == requested_rack,
                    InventoryItem.available >= task["quantity"],
                ).first()
                if item is not None:
                    return self._inventory_payload(item)

            preferred_id = task.get("pickup_item_id") or task.get("pickup_location_id") or task.get("item_id")
            if preferred_id:
                item = db.query(InventoryItem).filter(
                    InventoryItem.item_id == preferred_id,
                    InventoryItem.available >= task["quantity"],
                ).first()
                if item is not None:
                    return self._inventory_payload(item)
            items = db.query(InventoryItem).filter(
                InventoryItem.available >= task["quantity"],
                InventoryItem.category == task.get("cargo_type", "package"),
            ).order_by(InventoryItem.quantity.desc()).all()
            if not items:
                # Fall back: any item with enough quantity regardless of category
                items = db.query(InventoryItem).filter(InventoryItem.available >= task["quantity"]).all()
            if not items:
                return None
            # Pick the accessible one nearest to a pickup zone (simplified: first available)
            best = None
            best_cost = float("inf")
            for item in items:
                pickup_cell = (item.grid_row, item.grid_col)
                # cost = distance to nearest pickup zone
                for pz in self.grid.pickup_zones:
                    cost = abs(pickup_cell[0] - pz["row"]) + abs(pickup_cell[1] - pz["col"])
                    if cost < best_cost:
                        best_cost = cost
                        best = item
            if best is None:
                best = items[0]
            return self._inventory_payload(best)
        finally:
            db.close()

    @staticmethod
    def _inventory_payload(best: InventoryItem) -> Dict[str, Any]:
        return {
            "item_id": best.item_id,
            "name": best.name,
            "rack_id": best.rack_id,
            "level": best.level,
            # NOTE: deliberately not "quantity" -- task.update(inv) would
            # overwrite the delivery quantity with the stock level.
            "available_quantity": best.available,
            "weight_per_unit": best.weight_per_unit,
            "pickup_row": best.grid_row,
            "pickup_col": best.grid_col,
            "pickup_x": best.x,
            "pickup_z": best.z,
        }

    # ---------------- task lifecycle ----------------
    def _process_pending_tasks(self) -> None:
        now = time.time()
        # Higher priority deliveries claim constrained routes first. Equal
        # priorities are deterministic by task ID.
        pending_tasks = sorted(
            self.tasks.values(),
            key=lambda task: (
                -int(task.get("priority", 1)),
                str(task.get("created_at", "")),
                str(task.get("task_id", "")),
            ),
        )
        for task in pending_tasks:
            status = task["status"]

            if status == "WAITING_FOR_INVENTORY":
                # Stock can be replenished later; retry on a slow cadence instead
                # of leaving the task stalled forever.
                if now < task.get("inventory_retry_at", 0.0):
                    continue
                task["inventory_retry_at"] = now + 2.0
                task["status"] = "PENDING"
            elif status == "BIDDING":
                if now >= task.get("bid_retry_at", 0):
                    task["status"] = "PENDING"
                else:
                    continue

            if task["status"] != "PENDING":
                continue

            was_waiting = status == "WAITING_FOR_INVENTORY"
            # 1. Inventory lookup
            inv = self._lookup_inventory(task)
            if inv is None:
                task["status"] = "WAITING_FOR_INVENTORY"
                task["waiting_for_inventory"] = True
                if not was_waiting:
                    self._log_event("INVENTORY_UNAVAILABLE", task_id=task["task_id"],
                                    description=f"Task {task['task_id']} waiting for inventory")
                continue
            task.update(inv)
            task["pickup_row"] = inv["pickup_row"]
            task["pickup_col"] = inv["pickup_col"]
            task["status"] = "BIDDING"
            task["waiting_for_inventory"] = False
            self._log_event("INVENTORY_RESERVED", task_id=task["task_id"],
                            description=f"Task {task['task_id']} inventory at {inv['rack_id']} L{inv['level']}")
            self._run_bidding_round(task)

    def _run_bidding_round(self, task: Dict[str, Any]) -> None:
        agents = list(self.agents.values())

        # Centralized mode: the primary controller ranks all robots and
        # dispatches the single best one. Decentralized mode: each agent bids
        # independently. Either way exactly one robot wins a single order.
        previous_robot = task.get("last_robot_id")
        decentralized = self.mode == "DECENTRALIZED"
        if decentralized and not task.get("announced"):
            task["announced"] = True
            self._log_event("TASK_ANNOUNCED", task_id=task["task_id"], description=(
                f"Pickup R{task['pickup_row']} C{task['pickup_col']} → {task['destination_label']}; "
                f"priority {task['priority']}, load {task['weight']} kg"
                + (f", deadline {task['deadline']}" if task.get("deadline") else "")
            ))
        if not decentralized and previous_robot and len(agents) > 1:
            # After a failure or collision handoff, prefer a *different* robot so
            # the operator can see the work actually being received elsewhere.
            others = [a for a in agents if a.robot_id != previous_robot]
            winner, winning_bid, all_bids = allocate_task(task, others, self.grid)
            if winner is None:
                winner, winning_bid, all_bids = allocate_task(task, agents, self.grid)
        else:
            winner, winning_bid, all_bids = allocate_task(task, agents, self.grid)

        if self.mode == "CENTRALIZED" and winner is not None:
            self._log_event("CENTRAL_DISPATCH", task_id=task["task_id"],
                            description=f"Primary controller dispatched {task['task_id']} to {winner.robot_id}")
        elif decentralized:
            reports = [{k: v for k, v in bid.items() if not k.startswith("path_")} for bid in all_bids]
            changed = reports != task.get("bids")
            task["bids"] = reports
            # Log bids (decentralized decision trace)
            for b in reports if changed else []:
                detail = (f"estimated cost {b['bid_score']} · {b['bid_factors']}"
                          if b["feasible"] else b["reason"])
                self._log_event("BID_SUBMITTED", robot_id=b["robot_id"], task_id=task["task_id"],
                                description=f"{b['robot_id']}: {detail}",
                                data=json.dumps(b))

        if winner is None:
            task["status"] = "BIDDING" if decentralized else "WAITING_FOR_INVENTORY"
            task["bid_retry_at"] = time.time() + 2
            task["waiting_for_inventory"] = not decentralized
            if not task.get("allocation_reason"):
                self._log_event("NO_FEASIBLE_ROBOT", task_id=task["task_id"],
                                description=f"Task {task['task_id']}: no feasible robot bid")
            task["allocation_reason"] = "No eligible robot. Waiting to retry."
            return

        task["allocation_reason"] = None
        # Assign
        task["status"] = "ASSIGNED"
        task["assignment_version"] = int(task.get("assignment_version", 0)) + 1
        task["assigned_robot_id"] = winner.robot_id
        task["assigned_robot_ids"] = [winner.robot_id]
        if decentralized:
            version = task["assignment_version"]
            acknowledged = [a.robot_id for a in agents
                            if a.communication_status != "offline" and a.state not in ("OFFLINE", "FAILED")
                            and a.acknowledge_assignment(task["task_id"], version)]
            task["ownership"] = {"task_id": task["task_id"], "owner_robot_id": winner.robot_id,
                                 "version": version, "acknowledged_by": acknowledged}
            self._log_event("ASSIGNMENT_ACKNOWLEDGED", robot_id=winner.robot_id, task_id=task["task_id"],
                            description=f"Assignment v{version} acknowledged by {', '.join(acknowledged)}")
        task["started_at"] = now_iso()
        task["pickup_rack_id"] = task.get("pickup_rack_id") or task.get("rack_id")
        task["pickup_level"] = task.get("pickup_level") or task.get("level")

        # Build full route: current -> pickup -> delivery
        path_to_pickup = winning_bid["path_to_pickup"]
        path_to_delivery = winning_bid["path_to_delivery"]
        full_path = path_to_pickup + path_to_delivery[1:]  # avoid duplicating pickup

        # Reserve the entire constrained route before ownership becomes active.
        # A lower-priority task waits behind an existing reservation rather than
        # entering the same aisle at the same time.
        base_t = int(time.time() * 10)
        reservation_start = None
        for delay in range(0, self.reservation_table._horizon):
            candidate = base_t + delay
            if self.reservation_table.reserve_path(winner.robot_id, full_path, candidate):
                reservation_start = candidate
                break
        if reservation_start is None:
            task["status"] = "BIDDING"
            task["assigned_robot_id"] = None
            task["assigned_robot_ids"] = []
            task["ownership"] = None
            task["bid_retry_at"] = time.time() + 1.0
            self._log_event(
                "PATH_WAIT",
                task_id=task["task_id"],
                robot_id=winner.robot_id,
                severity="warning",
                description=(
                    f"{winner.robot_id} waits: no safe reserved route for priority "
                    f"{task['priority']} delivery {task['task_id']}"
                ),
            )
            return
        start_t = reservation_start
        if reservation_start > base_t:
            self._log_event(
                "PATH_RESERVED_WAIT",
                task_id=task["task_id"],
                robot_id=winner.robot_id,
                severity="warning",
                description=(
                    f"Priority {task['priority']} delivery reserved a delayed "
                    f"shared-path entry for {winner.robot_id} (wait {reservation_start - base_t} ticks)"
                ),
            )
        else:
            self._log_event(
                "PATH_RESERVED",
                task_id=task["task_id"],
                robot_id=winner.robot_id,
                description=f"Reserved shared route for priority {task['priority']} delivery",
            )

        winner.current_task_id = task["task_id"]
        if not decentralized:
            winner.cargo_id = task.get("cargo_name")
            winner.cargo_quantity = task["quantity"]
        winner.pickup_row, winner.pickup_col = task["pickup_row"], task["pickup_col"]
        winner.delivery_row, winner.delivery_col = task["delivery_row"], task["delivery_col"]
        winner.delivery_label = task["destination_label"]
        winner.assign_route(full_path, start_t)
        winner.set_state("ASSIGNED")

        task["route"] = full_path
        task["route_distance"] = float(len(full_path) - 1)
        task["estimated_time"] = winning_bid["estimated_completion_time"]

        self._log_event("TASK_ASSIGNED", robot_id=winner.robot_id, task_id=task["task_id"],
                        description=f"Task {task['task_id']} assignment v{task['assignment_version']} confirmed for {winner.robot_id} (estimated cost {winning_bid['bid_score']})")
        if self._is_centralized_scenario() and task["task_id"] == self.scenario.get("task_id"):
            self._scenario_log(
                f"Central controller assigned {task['task_id']} to exactly one robot: {winner.robot_id}",
                "success",
            )
            self._scenario_log(
                f"{winner.robot_id} is moving to pickup R{task['pickup_row']} C{task['pickup_col']}"
            )
        if previous_robot and previous_robot != winner.robot_id:
            self._log_event("TASK_REDISTRIBUTED", robot_id=winner.robot_id, task_id=task["task_id"],
                            description=f"Work for {task['task_id']} handed from {previous_robot} to {winner.robot_id}")

    def _update_robots(self) -> None:
        for agent in list(self.agents.values()):
            if agent.state in ("OFFLINE", "FAILED", "COLLIDED"):
                # A collided robot is intentionally frozen until the operator
                # resets the scenario; it must never recover on its own.
                if agent.state == "COLLIDED":
                    continue
                if agent.is_heartbeat_stale(threshold=8.0) and agent.state != "FAILED":
                    agent.set_state("FAILED")
                    agent.failures += 1
                    self.reservation_table.release_all_for_robot(agent.robot_id)
                    self._log_event("ROBOT_FAILED", robot_id=agent.robot_id,
                                    description=f"{agent.robot_id} failure detected (stale heartbeat)")
                continue

            # battery idle drain
            agent.idle_drain(DT * self.speed_multiplier)

            # low battery -> seek charging
            if agent.needs_charging() and agent.state not in ("CHARGING", "MOVING_TO_CHARGER") and agent.current_task_id is None:
                self._send_to_charging(agent)
                continue

            if agent.state in ("CHARGING", "MOVING_TO_CHARGER"):
                self._execute_charging(agent)
                agent.heartbeat()
                continue

            # Execute current task
            self._execute_task_step(agent)
            if agent.state not in ("ASSIGNED", "MOVING_TO_PICKUP", "MOVING_TO_DELIVERY", "PICKING", "DELIVERING", "REROUTING", "RETURNING_TO_BUFFER"):
                agent.record_motion(0.0, 0.0, DT)

            # heartbeat
            agent.heartbeat()

    def _send_to_charging(self, agent: RobotAgent) -> None:
        # find nearest free charging station
        best = None
        best_dist = float("inf")
        for cs in self.charging_stations:
            if cs.get("is_occupied"):
                continue
            d = abs(agent.row - cs["grid_row"]) + abs(agent.col - cs["grid_col"])
            if d < best_dist:
                best_dist = d
                best = cs
        if best is None:
            if agent.state == "WAITING":
                return
            agent.set_state("WAITING")
            self._log_event("CHARGING_WAIT", robot_id=agent.robot_id,
                            description=f"{agent.robot_id} waiting for charging station")
            return
        path = astar((agent.row, agent.col), (best["grid_row"], best["grid_col"]),
                     self.grid.rows, self.grid.cols, self.grid.obstacles | self.grid.restricted)
        if not path:
            return
        best["is_occupied"] = True
        agent.charging_station_id = best["station_id"]
        agent.assign_route(path, int(time.time() * 10))
        agent.set_state("MOVING_TO_CHARGER")
        self._log_event("ROBOT_HEADING_TO_CHARGER", robot_id=agent.robot_id,
                        description=f"{agent.robot_id} heading to charging station {best['station_id']}")

    def _execute_charging(self, agent: RobotAgent) -> None:
        if agent.state == "MOVING_TO_CHARGER":
            self._move_along_route(agent)
            if not agent.has_route():
                agent.clear_route()
                agent.set_state("CHARGING")
                self._log_event("ROBOT_CHARGING", robot_id=agent.robot_id,
                                description=f"{agent.robot_id} arrived at {agent.charging_station_id}")
            return
        agent.charge(DT * self.speed_multiplier)
        agent.record_motion(0.0, 0.0, DT)
        if agent.battery >= 99.5:
            station_id = getattr(agent, "charging_station_id", None)
            for cs in self.charging_stations:
                if cs["station_id"] == station_id:
                    cs["is_occupied"] = False
            agent.charging_station_id = None
            agent.set_state("IDLE")
            self._log_event("CHARGING_COMPLETE", robot_id=agent.robot_id,
                            description=f"{agent.robot_id} charged to {agent.battery:.1f}%")

    def _execute_task_step(self, agent: RobotAgent) -> None:
        task_id = agent.current_task_id
        if not task_id or task_id not in self.tasks:
            agent.set_state("IDLE")
            return

        task = self.tasks[task_id]

        # Completion is reported immediately, but the robot remains occupied
        # until it physically reaches its side-specific buffer (or charger).
        if task["status"] == "COMPLETED" and agent.state == "RETURNING_TO_BUFFER":
            if agent.has_route():
                self._move_along_route(agent)
                return
            if not self._route_to_buffer(agent, task):
                return
            self.reservation_table.release_all_for_robot(agent.robot_id)
            agent.current_task_id = None
            agent.set_state("IDLE")
            self._log_event("BUFFER_REACHED", robot_id=agent.robot_id, task_id=task_id,
                            description=f"{agent.robot_id} reached its post-delivery buffer and is available")
            return

        ownership = task.get("ownership")
        if ownership and (
            task.get("assigned_robot_id") != agent.robot_id
            or ownership["owner_robot_id"] != agent.robot_id
            or ownership["version"] != agent.assignment_versions.get(task_id)
        ):
            return

        if task.get("multi_assignment"):
            # The higher-priority robot owns the delivery lifecycle. The second
            # robot still receives the same task and moves on its real route,
            # then waits before the shared pickup rather than entering it.
            if agent.robot_id != task.get("assigned_robot_id"):
                if agent.has_route():
                    self._move_along_route(agent)
                if not agent.has_route() and agent.state != "WAITING":
                    agent.set_state("WAITING")
                    self._scenario_log_for_task(
                        task_id,
                        f"{agent.robot_id} yielded at R{agent.row} C{agent.col}; "
                        "higher-priority robot has right of way",
                        "warning",
                    )
                    self._log_event(
                        "DECENTRALIZED_WAIT",
                        robot_id=agent.robot_id,
                        task_id=task_id,
                        description=f"{agent.robot_id} is waiting to avoid a shared-path conflict",
                    )
                return

        # Problematic centralized scenario: both robots share the same task and
        # move independently toward the pickup. Global task status is not
        # advanced here; collision detection stops both before any pickup.
        if task.get("duplicate_assignment"):
            if agent.state == "COLLIDED":
                return
            if agent.has_route():
                self._move_along_route(agent)
            return

        # Not yet at pickup
        if task["status"] in ("ASSIGNED", "MOVING_TO_PICKUP"):
            if agent.has_route():
                task["status"] = "MOVING_TO_PICKUP"
                if agent.state == "ASSIGNED":
                    agent.set_state("MOVING_TO_PICKUP")
                self._move_along_route(agent)
                # check arrival at pickup
                # are we at pickup cell?
                if (agent.row, agent.col) == (agent.pickup_row, agent.pickup_col) and task["status"] != "PICKING":
                    agent.set_state("PICKING")
                    task["status"] = "PICKING"
                    agent.clear_route()
                    self._log_event("ARRIVED_PICKUP", robot_id=agent.robot_id, task_id=task_id,
                                    description=f"{agent.robot_id} reached pickup for {task_id}")
                    self._scenario_log_for_task(
                        task_id, f"{agent.robot_id} reached the pickup location"
                    )
                    # simulate pickup dwell via state timer
                    agent.state_entered_at = time.time()
            return

        if task["status"] == "PICKING":
            if time.time() - agent.state_entered_at >= PICKUP_DWELL_SEC:
                # deduct inventory
                self._deduct_inventory(task)
                agent.cargo_id = task["cargo_name"]
                agent.cargo_quantity = task["quantity"]
                task["package_collected_at"] = now_iso()
                agent.set_state("MOVING_TO_DELIVERY")
                task["status"] = "MOVING_TO_DELIVERY"
                # route pickup -> delivery
                path = astar((agent.row, agent.col), (agent.delivery_row, agent.delivery_col),
                              self.grid.rows, self.grid.cols, self.grid.obstacles | self.grid.restricted)
                if path:
                    agent.assign_route(path, int(time.time() * 10))
                self._log_event("PICKUP_COMPLETE", robot_id=agent.robot_id, task_id=task_id,
                                description=f"{agent.robot_id} picked up cargo for {task_id}")
                self._scenario_log_for_task(
                    task_id, f"{agent.robot_id} collected the product; moving to destination", "success"
                )
            return

        if task["status"] == "MOVING_TO_DELIVERY":
            if agent.has_route():
                self._move_along_route(agent)
                if (agent.row, agent.col) == (agent.delivery_row, agent.delivery_col):
                    agent.set_state("DELIVERING")
                    task["status"] = "DELIVERING"
                    agent.clear_route()
                    agent.state_entered_at = time.time()
                    self._log_event("ARRIVED_DELIVERY", robot_id=agent.robot_id, task_id=task_id,
                                    description=f"{agent.robot_id} arrived at delivery for {task_id}")
                    self._scenario_log_for_task(
                        task_id, f"{agent.robot_id} reached the destination"
                    )
            return

        if task["status"] == "DELIVERING":
            if time.time() - agent.state_entered_at >= DELIVERY_DWELL_SEC:
                self._complete_delivery(agent)
            return

    def _move_along_route(self, agent: RobotAgent) -> None:
        """Move agent one tick toward current waypoint, checking reservations."""
        if not agent.has_route():
            return
        wp = agent.next_waypoint()
        if wp is None:
            return
        # Compute movement this tick
        dx = wp.x - agent.x
        dz = wp.z - agent.z
        dist = math.hypot(dx, dz)
        max_step = ROBOT_SPEED_CELLS_PER_SEC * CELL_SIZE * DT * self.speed_multiplier
        if dist < 0.05:
            # arrived at waypoint
            agent.set_position(wp.row, wp.col)
            agent.distance_travelled += 0.0
            agent.advance_route()
            return
        step = min(max_step, dist)
        if step > 0:
            before_x, before_z = agent.x, agent.z
            agent.x += (dx / dist) * step
            agent.z += (dz / dist) * step
            agent.distance_travelled += step
            self.total_distance += step
            agent.record_motion(agent.x - before_x, agent.z - before_z, DT)
        # Real peer telemetry: while a robot is driving, broadcast its live
        # position/progress so the operator can watch inter-robot comms.
        now_ts = time.time()
        if now_ts - getattr(agent, "_last_peer_broadcast", 0.0) > 2.5:
            agent._last_peer_broadcast = now_ts
            total = max(1, len(agent.route))
            pct = int(min(100, (agent.route_index / total) * 100))
            goal = agent.delivery_label or (f"pickup R{agent.pickup_row}" if agent.pickup_row is not None else "route")
            self._log_event(
                "PEER_UPDATE", robot_id=agent.robot_id, task_id=agent.current_task_id,
                description=(f"{agent.robot_id} → fleet: at R{agent.row} C{agent.col}, "
                             f"{pct}% en route to {goal}"),
            )
        # cell-level reservation check for target
        agent.consume_battery(step / CELL_SIZE, carrying_cargo=agent.cargo_id is not None)

    def _complete_delivery(self, agent: RobotAgent) -> None:
        task_id = agent.current_task_id
        if not task_id or task_id not in self.tasks:
            return
        task = self.tasks[task_id]
        task["status"] = "COMPLETED"
        task["completed_at"] = now_iso()
        agent.cargo_id = None
        agent.cargo_quantity = 0
        agent.pickup_row = agent.pickup_col = None
        agent.delivery_row = agent.delivery_col = None
        agent.delivery_label = None
        agent.tasks_completed += 1
        # Robots on racks A-C return to the left buffer; D-F return right.
        # Keep the task attached until arrival so UI status and assignment
        # availability reflect the actual movement.
        agent.clear_route()
        if agent.needs_charging():
            agent.current_task_id = None
            self._send_to_charging(agent)
        else:
            agent.set_state("RETURNING_TO_BUFFER")
            self._route_to_buffer(agent, task)
        if task.get("multi_assignment"):
            self._release_shared_participants(task, agent.robot_id)
        # release reservations
        self.reservation_table.release_all_for_robot(agent.robot_id)
        self._log_event("DELIVERY_COMPLETED", robot_id=agent.robot_id, task_id=task_id,
                        description=f"{agent.robot_id} completed delivery {task_id}")
        self._scenario_log_for_task(
            task_id,
            f"Delivery {task_id} completed by {agent.robot_id}",
            "success",
        )
        if self._is_centralized_scenario() and not task.get("duplicate_assignment"):
            with self._lock:
                if self.scenario:
                    self.scenario["status"] = "completed"

    def _release_shared_participants(self, task: Dict[str, Any], executor_id: str) -> None:
        """Cancel stale duplicate movement after one shared-task completion."""
        task_id = task["task_id"]
        task["completion_broadcast"] = {
            "task_id": task_id,
            "executor_robot_id": executor_id,
            "completed_at": task.get("completed_at"),
        }
        self._log_event(
            "SHARED_TASK_COMPLETED",
            task_id=task_id,
            robot_id=executor_id,
            description=f"{task_id} completed by {executor_id}; completion broadcast to all participants",
        )
        for robot_id in task.get("assigned_robot_ids", []):
            if robot_id == executor_id or robot_id not in self.agents:
                continue
            participant = self.agents[robot_id]
            if participant.current_task_id != task_id:
                continue
            participant.clear_route()
            self.reservation_table.release_all_for_robot(robot_id)
            participant.actual_speed = 0.0
            participant.set_state("RETURNING_TO_BUFFER")
            participant_role = task.setdefault("participant_roles", {}).get(robot_id, "WAITING_PARTICIPANT")
            self._log_event(
                "SHARED_TASK_CANCELLED",
                task_id=task_id,
                robot_id=robot_id,
                severity="warning",
                description=f"Cancelled stale {participant_role.lower()} movement for completed {task_id}; reservations released",
            )
            if participant.needs_charging():
                participant.current_task_id = None
                participant.set_state("IDLE")
                self._send_to_charging(participant)
                task.setdefault("participant_roles", {})[robot_id] = "CHARGING_RELEASE"
            else:
                self._route_to_buffer(participant, task)
                task.setdefault("participant_roles", {})[robot_id] = "RETURNING_RELEASE"

    def _route_to_buffer(self, agent: RobotAgent, task: Dict[str, Any]) -> bool:
        rack_id = str(task.get("pickup_rack_id") or task.get("rack_id") or task.get("pickup_rack_id") or "")
        # A-C always use the middle-left buffer; D-F use middle-right. This is
        # based on the source rack, never the destination or robot identity.
        left = rack_id.upper().startswith(("RACK-A", "RACK-B", "RACK-C"))
        if not rack_id:
            left = int(task.get("pickup_col") or 0) <= 21
        zone = self.grid.zones["BUFFER-LEFT" if left else "BUFFER-RIGHT"]
        cells = [(row, col) for row in range(zone.grid_row_min, zone.grid_row_max + 1)
                 for col in range(zone.grid_col_min, zone.grid_col_max + 1)]
        here = (agent.row, agent.col)
        if here in cells:
            return True
        occupied = {(other.row, other.col) for other in self.agents.values() if other is not agent}
        occupied.update((other.route[-1].row, other.route[-1].col) for other in self.agents.values()
                        if other is not agent and other.state == "RETURNING_TO_BUFFER" and other.has_route())
        for cell in sorted(cells, key=lambda pos: (abs(pos[0] - 14), abs(pos[1] - (1 if left else 43)))):
            if cell not in occupied:
                route = astar(here, cell, self.grid.rows, self.grid.cols,
                              self.grid.obstacles | self.grid.restricted | (occupied & set(cells)))
                if route:
                    base_t = int(time.time() * 10)
                    reservation_start = None
                    for delay in range(self.reservation_table._horizon):
                        candidate = base_t + delay
                        if self.reservation_table.reserve_path(agent.robot_id, route, candidate):
                            reservation_start = candidate
                            break
                    if reservation_start is None:
                        continue
                    agent.assign_route(route, reservation_start)
                    self._log_event(
                        "BUFFER_ROUTE_RESERVED",
                        robot_id=agent.robot_id,
                        task_id=task.get("task_id"),
                        description=(
                            f"{agent.robot_id} reserved a {('left' if left else 'right')} "
                            f"buffer route from rack {rack_id or 'unknown'}"
                        ),
                    )
                    break
        return False

    def _deduct_inventory(self, task: Dict[str, Any]) -> None:
        db = SessionLocal()
        try:
            item = db.query(InventoryItem).filter(InventoryItem.item_id == task.get("item_id")).first()
            if item:
                item.available = max(0, item.available - task["quantity"])
                db.commit()
        finally:
            db.close()

    # ---------------- deadlock detection ----------------
    def _detect_deadlocks(self) -> None:
        """Simple deadlock: robots waiting on each other's reserved cells cyclically."""
        waiting_robots = [a for a in self.agents.values() if a.state == "WAITING"]
        if len(waiting_robots) < 2:
            return
        # crude: if multiple robots waiting at adjacent cells for > 5s, flag deadlock
        now = time.time()
        stalled = [a for a in waiting_robots if now - a.state_entered_at > 5.0]
        if len(stalled) >= 2:
            self.deadlock_events += 1
            self._log_event("DEADLOCK_DETECTED", description=f"Deadlock among {[a.robot_id for a in stalled]}")
            # recover: release reservations of the lowest-priority (highest battery) robot? release the one with least progress
            stalled.sort(key=lambda a: a.battery)  # lowest battery yields
            victim = stalled[0]
            self.reservation_table.release_all_for_robot(victim.robot_id)
            victim.set_state("REROUTING")
            victim.clear_route()
            self._log_event("DEADLOCK_RECOVERY", robot_id=victim.robot_id,
                            description=f"Released {victim.robot_id} reservations; rerouting")

    # ---------------- dynamic rerouting ----------------
    def _maybe_reroute(self, agent: RobotAgent) -> None:
        """If current route blocked by obstacle/reservation, replan."""
        if agent.state == "COLLIDED":
            return
        # The problematic duplicate-assignment run deliberately bypasses the
        # reservation/reroute safety net so the two robots actually converge.
        if (self.centralized_duplicate
                and agent.robot_id in self.centralized_duplicate.get("robot_ids", [])):
            return
        if not agent.has_route():
            return
        # check next cell reservation held by someone else
        wp = agent.next_waypoint()
        if wp is None:
            return
        holder = self.reservation_table.is_reserved(wp.row, wp.col, wp.time_step)
        if holder is not None and holder != agent.robot_id:
            # Two agents wanted the same cell at the same time. Count it as a
            # prevented collision and show the negotiation on the comms feed.
            now_ts = time.time()
            if now_ts - getattr(agent, "_last_conflict_log", 0.0) > 2.0:
                agent._last_conflict_log = now_ts
                self.collision_events += 1
                self._log_event("COLLISION_AVOIDED", robot_id=agent.robot_id,
                                description=f"{agent.robot_id} yielded cell {wp.row},{wp.col} to {holder}; replanning")

            # Repeated conflicts on the same cell: hand the job to a peer rather
            # than deadlocking. This is real work transfer, not a cosmetic log.
            if now_ts - getattr(agent, "_conflict_window", 0.0) > 5.0:
                agent._conflict_count = 0
                agent._conflict_window = now_ts
            agent._conflict_count = getattr(agent, "_conflict_count", 0) + 1
            task_id = agent.current_task_id
            if (agent._conflict_count >= 2 and task_id and task_id in self.tasks
                    and now_ts - getattr(agent, "_last_handoff", 0.0) > 8.0):
                task = self.tasks[task_id]
                if task["status"] not in ("COMPLETED", "CANCELLED"):
                    agent._last_handoff = now_ts
                    task["last_robot_id"] = agent.robot_id
                    task["assigned_robot_id"] = None
                    task["status"] = "PENDING"
                    task["started_at"] = None
                    agent.current_task_id = None
                    agent.cargo_id = None
                    agent.cargo_quantity = 0
                    agent.pickup_row = agent.pickup_col = None
                    agent.delivery_row = agent.delivery_col = None
                    agent.delivery_label = None
                    agent.clear_route()
                    agent.set_state("IDLE")
                    self.reservation_table.release_all_for_robot(agent.robot_id)
                    self._log_event(
                        "TASK_HANDOFF", robot_id=agent.robot_id, task_id=task_id,
                        severity="warning",
                        description=(f"{agent.robot_id} could not pass {holder} at cell "
                                     f"{wp.row},{wp.col}; released {task_id} for a peer to accept"),
                    )
                    return

            # blocked: try alternative
            agent.set_state("REROUTING")
            agent.clear_route()
            self.reservation_table.release_all_for_robot(agent.robot_id)
            # determine goal
            task_id = agent.current_task_id
            if task_id and task_id in self.tasks:
                task = self.tasks[task_id]
                goal = (agent.pickup_row, agent.pickup_col) if task["status"] in ("ASSIGNED", "MOVING_TO_PICKUP") else (agent.delivery_row, agent.delivery_col)
            else:
                goal = (agent.row, agent.col)
            path = astar((agent.row, agent.col), goal, self.grid.rows, self.grid.cols, self.grid.obstacles,
                         self.reservation_table._reservations, int(time.time() * 10), agent.robot_id)
            if path:
                agent.assign_route(path, int(time.time() * 10))
                self._log_event("REROUTING", robot_id=agent.robot_id,
                                description=f"{agent.robot_id} rerouted due to reservation conflict")
            else:
                agent.set_state("WAITING")

    # ---------------- failure injection (for Failure Lab) ----------------
    def inject_robot_failure(self, robot_id: str) -> bool:
        with self._lock:
            agent = self.agents.get(robot_id)
            if not agent or agent.state in ("OFFLINE", "FAILED"):
                return False
            self.failure_injected_at = time.time()
            agent.set_state("FAILED")
            agent.communication_status = "offline"
            agent.health = "failed"
            self.reservation_table.release_all_for_robot(robot_id)
            # if robot holds a task, requeue it
            if agent.current_task_id and agent.current_task_id in self.tasks:
                task = self.tasks[agent.current_task_id]
                task["last_robot_id"] = robot_id
                task["status"] = "PENDING"
                task["assigned_robot_id"] = None
                task["started_at"] = None
                self.interrupted_task_ids.add(task["task_id"])
                self._log_event("TASK_REDISTRIBUTED", robot_id=robot_id, task_id=task["task_id"],
                                description=f"{robot_id} failed mid-task; {task['task_id']} released for re-bidding")
            self._log_event("ROBOT_FAILURE_INJECTED", robot_id=robot_id,
                            description=f"Failure injected into {robot_id}")
            return True

    def recover_robot(self, robot_id: str) -> bool:
        with self._lock:
            agent = self.agents.get(robot_id)
            if not agent:
                return False
            agent.set_state("IDLE")
            agent.communication_status = "online"
            agent.health = "healthy"
            agent.battery = max(agent.battery, 30.0)
            agent.heartbeat()
            self.last_recovery_at = time.time()
            self._log_event("ROBOT_RECOVERED", robot_id=robot_id,
                            description=f"{robot_id} recovered and returned to IDLE")
            return True

    def crash_primary_controller(self) -> None:
        with self._lock:
            if not self.primary_controller_healthy:
                return
            self.primary_controller_healthy = False
            self.controller_fail_time = time.time()
            self.failover_start_time = self.controller_fail_time
            # The crash itself is the injected failure; the engine observes it at
            # once, and recovery time is measured until failover completes.
            self.failure_injected_at = self.controller_fail_time
            self.failure_detected_at = self.controller_fail_time
            self._log_event("CONTROLLER_CRASH", description="Primary central controller crashed")

    def complete_failover(self) -> None:
        with self._lock:
            if not self.backup_controller_healthy:
                return
            self.failover_start_time = self.failover_start_time or time.time()
            self.recovery_complete_time = time.time()
            self.primary_controller_healthy = True  # restored via backup
            self._log_event("FAILOVER_COMPLETE", description="Backup controller recovered operations")

    # ---------------- network simulation ----------------
    def set_communication(self, robot_id: str, mode: str) -> bool:
        """Apply a real connectivity mode to one agent.

        offline — excluded from bidding, heartbeat goes stale, task is re-queued
        delayed — keeps working but messages accrue latency
        lossy   — keeps working, a share of messages fails
        online  — restored
        """
        with self._lock:
            agent = self.agents.get(robot_id)
            if not agent:
                return False
            mode = mode.lower()
            agent.comm_mode = mode
            if mode == "offline":
                agent.communication_status = "offline"
                agent.health = "unreachable"
                agent.latency_ms = 999.0
                if agent.current_task_id and agent.current_task_id in self.tasks:
                    task = self.tasks[agent.current_task_id]
                    task["last_robot_id"] = robot_id
                    task["status"] = "PENDING"
                    task["assigned_robot_id"] = None
                    task["started_at"] = None
                    self.interrupted_task_ids.add(task["task_id"])
                agent.current_task_id = None
                agent.cargo_id = None
                agent.cargo_quantity = 0
                agent.clear_route()
                agent.set_state("OFFLINE")
                self.reservation_table.release_all_for_robot(robot_id)
                self.failure_injected_at = self.failure_injected_at or time.time()
                self.failure_detected_at = time.time()
                self._log_event("COMMUNICATION_LOST", robot_id=robot_id, severity="critical",
                                description=f"{robot_id} disconnected from the fleet network")
            elif mode == "delayed":
                agent.communication_status = "delayed"
                agent.health = "healthy"
                agent.latency_ms = 320.0
                self._log_event("NETWORK_DELAY", robot_id=robot_id, severity="warning",
                                description=f"{robot_id} link delayed (~320 ms)")
            elif mode == "lossy":
                agent.communication_status = "lossy"
                agent.health = "healthy"
                agent.latency_ms = 140.0
                self._log_event("PACKET_LOSS", robot_id=robot_id, severity="warning",
                                description=f"{robot_id} link experiencing packet loss")
            else:
                was_offline = agent.communication_status != "online"
                agent.communication_status = "online"
                agent.comm_mode = "online"
                agent.health = "healthy"
                agent.latency_ms = 0.0
                if was_offline:
                    agent.set_state("IDLE")
                    agent.heartbeat()
                    self.last_recovery_at = time.time()
                    self._log_event("COMMUNICATION_RESTORED", robot_id=robot_id,
                                    severity="success",
                                    description=f"{robot_id} reconnected to the fleet network")
            return True

    def get_network_state(self) -> Dict[str, Any]:
        agents = []
        for a in sorted(self.agents.values(), key=lambda x: x.robot_id):
            total = max(1, a.messages_sent)
            agents.append({
                "robot_id": a.robot_id,
                "state": a.state,
                "communication_status": a.communication_status,
                "comm_mode": a.comm_mode,
                "last_heartbeat": a.last_heartbeat,
                "heartbeat_age": round(time.time() - a.last_heartbeat, 1),
                "messages_sent": a.messages_sent,
                "messages_received": a.messages_received,
                "messages_failed": a.messages_failed,
                "messages_delayed": a.messages_delayed,
                "latency_ms": a.latency_ms,
                "reliability": round((total - a.messages_failed) / total, 3),
            })
        total = self.network_received + self.network_failed
        reliability = (self.network_received / total) if total else 1.0
        online = sum(1 for a in self.agents.values() if a.communication_status == "online")
        return {
            "agents": agents,
            "sent": self.network_sent,
            "received": self.network_received,
            "failed": self.network_failed,
            "delayed": self.network_delayed,
            "reliability": round(reliability, 4),
            "online": online,
            "total": len(self.agents),
            "health": "healthy" if reliability >= 0.95 and online == len(self.agents) else
                      ("degraded" if online > 0 else "critical"),
        }

    # ---------------- scenario simulator ----------------
    def _scenario_log(self, description: str, severity: str = "info") -> None:
        self.scenario_events.append({
            "timestamp": now_iso(), "description": description, "severity": severity,
        })

    def _spawn_delivery(self, index: int, zone: Optional[Dict[str, Any]] = None,
                        cargo: Optional[str] = None) -> Optional[str]:
        zones = self.grid.delivery_zones or []
        if zone is None and zones:
            zone = zones[index % len(zones)]
        if zone is None:
            return None
        return self.add_delivery({
            "cargo_name": cargo or f"Scenario Cargo {index + 1}",
            "cargo_type": "package",
            "quantity": 1 + (index % 3),
            "weight": 1.0 + (index % 4) * 0.5,
            "priority": 1 + (index % 5),
            "destination_x": zone["x"], "destination_z": zone["z"],
            "destination_row": zone["row"], "destination_col": zone["col"],
            "destination_label": zone["label"], "destination_method": "predefined",
        })

    def _block_cell(self, row: int, col: int) -> None:
        self.dynamic_obstacles.add((row, col))
        self.grid.obstacles.add((row, col))

    def _force_replan_all(self, reason: str) -> None:
        for agent in self.agents.values():
            if agent.state in ("IDLE", "FAILED", "OFFLINE", "CHARGING") or not agent.current_task_id:
                continue
            task = self.tasks.get(agent.current_task_id)
            if not task:
                continue
            goal = ((agent.pickup_row, agent.pickup_col)
                    if task["status"] in ("ASSIGNED", "MOVING_TO_PICKUP", "PICKING")
                    else (agent.delivery_row, agent.delivery_col))
            self.reservation_table.release_all_for_robot(agent.robot_id)
            path = astar((agent.row, agent.col), goal, self.grid.rows, self.grid.cols,
                         self.grid.obstacles)
            if path:
                agent.assign_route(path, int(time.time() * 10))
                agent.set_state("REROUTING")
                self._log_event("REROUTING", robot_id=agent.robot_id, task_id=task["task_id"],
                                description=f"{agent.robot_id} replanned after {reason}")
            else:
                agent.set_state("WAITING")
                self._log_event("NO_PATH", robot_id=agent.robot_id, task_id=task["task_id"],
                                severity="warning",
                                description=f"{agent.robot_id} has no path after {reason}; waiting")

    # ---------------- centralized method scenarios ----------------
    def _is_centralized_scenario(self) -> bool:
        return bool(self.scenario and self.scenario.get("id") in CENTRALIZED_SCENARIO_IDS)

    def _scenario_log_for_task(self, task_id: Optional[str], description: str,
                               severity: str = "info") -> None:
        """Mirror real task events into the scenario log for the active run."""
        if self._is_centralized_scenario() and task_id == self.scenario.get("task_id"):
            self._scenario_log(description, severity)

    def _equal_distance_positions(self, pickup_row: int, pickup_col: int) -> Optional[Dict[str, Any]]:
        """Find two navigable cells with exactly the same BFS distance to pickup.

        This makes the two robots equally suitable for the duplicate-assignment
        demonstration: same route length, same battery and same health.
        """
        start = (int(pickup_row), int(pickup_col))
        if not self.grid.is_navigable_cell(*start):
            return None
        dist: Dict[Tuple[int, int], int] = {start: 0}
        q = deque([start])
        while q:
            r, c = q.popleft()
            for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                nxt = (r + dr, c + dc)
                if nxt in dist or not self.grid.is_navigable_cell(*nxt):
                    continue
                dist[nxt] = dist[(r, c)] + 1
                q.append(nxt)

        by_distance: Dict[int, List[Tuple[int, int]]] = {}
        for cell, d in dist.items():
            if 5 <= d <= 14:
                by_distance.setdefault(d, []).append(cell)

        best: Optional[Tuple[int, int, Tuple[int, int], Tuple[int, int]]] = None
        for d in sorted(by_distance):
            cells = by_distance[d]
            for i in range(len(cells)):
                for j in range(i + 1, len(cells)):
                    a, b = cells[i], cells[j]
                    separation = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2
                    if best is None or separation > best[0]:
                        best = (separation, d, a, b)
        if best is None:
            return None

        _, d, a, b = best
        path_a = astar(a, start, self.grid.rows, self.grid.cols, self.grid.obstacles)
        path_b = astar(b, start, self.grid.rows, self.grid.cols, self.grid.obstacles)
        if not path_a or not path_b or len(path_a) != len(path_b):
            return None
        return {
            "distance_cells": d,
            "path_length": len(path_a) - 1,
            "positions": [a, b],
            "paths": [path_a, path_b],
        }

    def _setup_duplicate_assignment(self, task_id: str) -> None:
        """Deliberately assign the same order to two equally eligible robots.

        This is the only code path that creates duplicate assignments. It is
        never used by the normal centralized scenario or the Live 2D warehouse.
        """
        task = self.tasks.get(task_id)
        if task is None:
            return
        pickup = self._lookup_inventory(task)
        if pickup is None:
            task["status"] = "WAITING_FOR_INVENTORY"
            task["waiting_for_inventory"] = True
            self._scenario_log(
                f"No stock available for {task['cargo_name']}; duplicate assignment aborted",
                "critical",
            )
            return

        task.update(pickup)
        task["pickup_row"] = pickup["pickup_row"]
        task["pickup_col"] = pickup["pickup_col"]
        task["pickup_rack_id"] = pickup["rack_id"]
        task["pickup_level"] = pickup["level"]
        task["status"] = "DUPLICATE_ASSIGNED"
        task["duplicate_assignment"] = True
        task["assigned_robot_id"] = None
        task["assigned_robot_ids"] = []

        candidate_ids = [rid for rid in ("AMR-01", "AMR-02") if rid in self.agents]
        for rid in FLEET_IDS:
            if len(candidate_ids) >= 2:
                break
            if rid not in candidate_ids and rid in self.agents:
                candidate_ids.append(rid)
        if len(candidate_ids) < 2:
            self._scenario_log("Fewer than two robots available for duplicate assignment", "critical")
            return

        plan = self._equal_distance_positions(pickup["pickup_row"], pickup["pickup_col"])
        if plan is None:
            # Safe deterministic fallback: opposite sides of the pickup aisle.
            pr, pc = pickup["pickup_row"], pickup["pickup_col"]
            plan = {
                "distance_cells": 0,
                "path_length": 0,
                "positions": [(pr, max(1, pc - 5)), (pr, min(self.grid.cols - 2, pc + 5))],
                "paths": [None, None],
            }

        start_t = int(time.time() * 10)
        robots = []
        eligibility = []
        for idx, rid in enumerate(candidate_ids[:2]):
            agent = self.agents[rid]
            pos = plan["positions"][idx]
            agent.set_position(pos[0], pos[1])
            agent.battery = 100.0
            agent.health = "healthy"
            agent.communication_status = "online"
            agent.comm_mode = "online"
            agent.latency_ms = 0.0
            agent.current_task_id = task_id
            agent.cargo_id = None
            agent.cargo_quantity = 0
            agent.pickup_row, agent.pickup_col = task["pickup_row"], task["pickup_col"]
            agent.delivery_row, agent.delivery_col = task["delivery_row"], task["delivery_col"]
            agent.delivery_label = task["destination_label"]
            path = astar(pos, (task["pickup_row"], task["pickup_col"]),
                         self.grid.rows, self.grid.cols, self.grid.obstacles)
            agent.assign_route(path or [], start_t)
            agent.set_state("MOVING_TO_PICKUP")
            robots.append(rid)
            eligibility.append({
                "robot_id": rid,
                "start_row": pos[0],
                "start_col": pos[1],
                "distance_cells": plan["distance_cells"],
                "path_length": len(path) - 1 if path else 0,
                "battery": round(agent.battery, 2),
                "health": agent.health,
            })

        task["assigned_robot_ids"] = robots
        task["route"] = list(plan.get("paths") or [])
        task["route_distance"] = float(plan.get("distance_cells") or 0)
        task["started_at"] = now_iso()
        self.centralized_duplicate = {
            "task_id": task_id,
            "robot_ids": robots,
            "eligibility": eligibility,
            "pickup_row": task["pickup_row"],
            "pickup_col": task["pickup_col"],
            "collided": False,
            "collision": None,
        }
        self._scenario_log(
            f"Problematic controller assigned {task_id} to BOTH {robots[0]} and {robots[1]}",
            "critical",
        )
        self._scenario_log(
            "Both robots are equally eligible: "
            f"distance={plan['distance_cells']} cells, battery=100%, health=healthy",
            "warning",
        )
        self._scenario_log(
            f"Both robots are now moving toward the same pickup R{task['pickup_row']} C{task['pickup_col']}",
            "warning",
        )
        self._log_event(
            "DUPLICATE_ASSIGNMENT", robot_id=robots[0], task_id=task_id, severity="critical",
            description=(f"Problematic controller gave {task_id} to both {robots[0]} and "
                         f"{robots[1]} (identical eligibility)"),
        )

    def _start_centralized_scenario(self, scenario_id: str,
                                    config: Dict[str, Any]) -> Dict[str, Any]:
        meta = SCENARIO_DEFS[scenario_id]
        self.stop()
        self.reset()
        self.start(mode="CENTRALIZED")
        # Build the scenario and delivery while the tick loop is paused, so the
        # problematic scenario cannot be pre-empted by a normal allocation.
        self.pause()
        with self._lock:
            self.scenario = {
                "id": scenario_id,
                "name": meta["name"],
                "description": meta["description"],
                "method": "CENTRALIZED",
                "status": "running",
                "started_at": now_iso(),
                "started_ts": time.time(),
                "task_id": None,
                "collision": None,
            }
            self.scenario_events.clear()
            self._scenario_log(f"Centralized method started: {meta['name']}")
            self._scenario_log("Operator selected product, pickup location and destination")

        pickup_id = (config.get("pickup_item_id") or config.get("pickup_location_id")
                     or config.get("item_id"))
        cargo_name = config.get("cargo_name") or "Selected Product"
        quantity = int(config.get("quantity") or 1)
        task_id = self.add_delivery({
            "cargo_name": cargo_name,
            "cargo_type": config.get("cargo_type") or "package",
            "quantity": max(1, quantity),
            "weight": float(config.get("weight") or 1.0),
            "priority": int(config.get("priority") or 3),
            "destination_x": config.get("destination_x"),
            "destination_z": config.get("destination_z"),
            "destination_row": config.get("destination_row"),
            "destination_col": config.get("destination_col"),
            "destination_label": config.get("destination_label"),
            "destination_method": config.get("destination_method") or "predefined",
            "pickup_location_id": pickup_id,
            "pickup_item_id": pickup_id,
            "item_id": pickup_id,
        })
        with self._lock:
            self.scenario["task_id"] = task_id
            self.scenario["product"] = cargo_name
            self.scenario["pickup_location_id"] = pickup_id
            self.scenario["destination_label"] = config.get("destination_label")
            self._scenario_log(
                f"Delivery request {task_id} confirmed: {cargo_name} ×{max(1, quantity)}", "info"
            )

        if scenario_id == "centralized_normal":
            self._scenario_log(
                "Central controller is evaluating every available robot for a single assignment"
            )
        else:
            self._setup_duplicate_assignment(task_id)
        self.resume()
        return self.get_scenario_state()

    def _detect_centralized_collision(self) -> None:
        """Collision detection used only by the problematic centralized run.

        No reservation-based avoidance is applied to these two robots on
        purpose. As soon as their bodies overlap/come within one cell, both are
        stopped permanently until the operator resets the scenario.
        """
        dup = self.centralized_duplicate
        if not dup or dup.get("collided"):
            return
        agents = [self.agents.get(rid) for rid in dup.get("robot_ids", [])]
        if len(agents) != 2 or not all(agents):
            return
        a, b = agents
        if a.state == "COLLIDED" or b.state == "COLLIDED":
            return
        dist = math.hypot(a.x - b.x, a.z - b.z)
        same_cell = (a.row, a.col) == (b.row, b.col)
        if not (same_cell or dist <= CELL_SIZE * 0.9):
            return

        dup["collided"] = True
        self.collision_events += 1
        task = self.tasks.get(dup["task_id"])
        if task is not None:
            task["status"] = "COLLISION"
            task["collision"] = True
            task["assigned_robot_ids"] = list(dup["robot_ids"])
            task["completed_at"] = None
        for agent in agents:
            agent.clear_route()
            agent.actual_speed = 0.0
            agent.target_row = agent.target_col = None
            agent.target_x = agent.target_z = None
            agent.record_motion(0.0, 0.0, DT)
            agent.set_state("COLLIDED")
            self.reservation_table.release_all_for_robot(agent.robot_id)

        payload = {
            "robot_ids": list(dup["robot_ids"]),
            "task_id": dup["task_id"],
            "row": a.row,
            "col": a.col,
            "x": round(a.x, 2),
            "z": round(a.z, 2),
            "distance": round(dist, 3),
            "timestamp": now_iso(),
        }
        dup["collision"] = payload
        with self._lock:
            if self.scenario:
                self.scenario["collision"] = payload
                self.scenario["status"] = "collision"
        self._scenario_log(
            f"COLLISION DETECTED: {a.robot_id} and {b.robot_id} collided while both "
            f"executing {dup['task_id']} — both robots stopped, product not delivered",
            "critical",
        )
        self._log_event(
            "ROBOT_COLLISION", robot_id=a.robot_id, task_id=dup["task_id"], severity="critical",
            description=(f"Collision between {a.robot_id} and {b.robot_id}: both were "
                         f"assigned {dup['task_id']}; both stopped at R{a.row} C{a.col}"),
        )

    def _record_centralized_snapshot(self) -> None:
        if not self._is_centralized_scenario():
            return
        sid = self.scenario.get("id")
        task = self.tasks.get(self.scenario.get("task_id") or "")
        if task is None:
            return
        assigned = list(task.get("assigned_robot_ids") or [])
        if not assigned and task.get("assigned_robot_id"):
            assigned = [task["assigned_robot_id"]]
        status = task.get("status")
        collision = bool(self.scenario.get("collision") or task.get("collision")
                         or status == "COLLISION")
        if status == "COMPLETED":
            delivery_result = "Completed"
            final_state = "Delivery completed"
        elif collision:
            delivery_result = "Not completed"
            final_state = "Both robots stopped"
        elif self.scenario.get("status") in ("stopped", "paused"):
            delivery_result = "Not completed"
            final_state = "Stopped"
        else:
            delivery_result = "In progress"
            final_state = "Running"
        self.centralized_comparison[sid] = {
            "scenario_id": sid,
            "task_id": task.get("task_id"),
            "robots_assigned": len(assigned),
            "assigned_robots": assigned,
            "task_assignment": ("Duplicate assignment" if len(assigned) > 1
                                else "Single assignment" if len(assigned) == 1
                                else "Awaiting assignment"),
            "robot_movement": ("Two robots move toward the same pickup" if len(assigned) > 1
                               else "One robot moves" if len(assigned) == 1
                               else "—"),
            "collision": "Yes" if collision else "No",
            "delivery_result": delivery_result,
            "final_state": final_state,
            "pickup_row": task.get("pickup_row"),
            "pickup_col": task.get("pickup_col"),
            "destination_label": task.get("destination_label"),
            "updated_at": now_iso(),
        }

    def _start_decentralized_scenario(self, scenario_id: str,
                                      config: Dict[str, Any]) -> Dict[str, Any]:
        """Start one of the two delivery-focused decentralized demonstrations."""
        meta = SCENARIO_DEFS[scenario_id]
        self.stop()
        self.reset()
        self.start(mode="DECENTRALIZED")
        self.pause()
        with self._lock:
            self.scenario = {
                "id": scenario_id,
                "name": meta["name"],
                "description": meta["description"],
                "method": "DECENTRALIZED",
                "status": "running",
                "started_at": now_iso(),
                "started_ts": time.time(),
                "task_id": None,
                "collision": None,
                "priority_rule": "Higher numeric priority proceeds first; equal priorities choose different routes.",
            }
            self.scenario_events.clear()
            self._scenario_log(f"Decentralized method started: {meta['name']}")
            self._scenario_log("Robots exchange bids and coordinate from live telemetry")

        pickup_id = (config.get("pickup_item_id") or config.get("pickup_location_id")
                     or config.get("item_id"))
        task_id = self.add_delivery({
            "cargo_name": config.get("cargo_name") or "Selected Product",
            "cargo_type": config.get("cargo_type") or "package",
            "quantity": max(1, int(config.get("quantity") or 1)),
            "weight": float(config.get("weight") or 1.0),
            "priority": int(config.get("priority") or 3),
            "destination_x": config.get("destination_x"),
            "destination_z": config.get("destination_z"),
            "destination_row": config.get("destination_row"),
            "destination_col": config.get("destination_col"),
            "destination_label": config.get("destination_label"),
            "destination_method": config.get("destination_method") or "predefined",
            "pickup_location_id": pickup_id,
            "pickup_item_id": pickup_id,
            "item_id": pickup_id,
        })
        with self._lock:
            self.scenario["task_id"] = task_id
            self.scenario["product"] = config.get("cargo_name") or "Selected Product"
            self.scenario["pickup_location_id"] = pickup_id
            self.scenario["destination_label"] = config.get("destination_label")
            self._scenario_log(f"Delivery request {task_id} confirmed")

        if scenario_id == "decentralized_normal":
            self._scenario_log("All robots submitted bids; one winner will execute the task", "info")
            self.resume()
            return self.get_scenario_state()

        task = self.tasks[task_id]
        pickup = self._lookup_inventory(task)
        if pickup is None:
            task["status"] = "WAITING_FOR_INVENTORY"
            self.resume()
            return self.get_scenario_state()
        task.update(pickup)
        task["pickup_row"] = pickup["pickup_row"]
        task["pickup_col"] = pickup["pickup_col"]
        task["status"] = "ASSIGNED"
        task["multi_assignment"] = True
        task["task_group_id"] = task_id
        task["assigned_robot_id"] = "AMR-01"
        task["assigned_robot_ids"] = ["AMR-01", "AMR-02"]
        task["coordination_priority"] = {"AMR-01": 2, "AMR-02": 1}
        task["participant_roles"] = {
            "AMR-01": "EXECUTOR",
            "AMR-02": "WAITING_PARTICIPANT",
        }
        task["waiting_robot_ids"] = ["AMR-02"]

        primary = self.agents["AMR-01"]
        secondary = self.agents["AMR-02"]
        plan = self._equal_distance_positions(task["pickup_row"], task["pickup_col"])
        positions = plan["positions"] if plan else [
            (task["pickup_row"], max(1, task["pickup_col"] - 6)),
            (task["pickup_row"], min(self.grid.cols - 2, task["pickup_col"] + 6)),
        ]
        for agent, pos in ((primary, positions[0]), (secondary, positions[1])):
            agent.set_position(*pos)
            agent.battery = 100.0
            agent.health = "healthy"
            agent.current_task_id = task_id
            agent.pickup_row, agent.pickup_col = task["pickup_row"], task["pickup_col"]
            agent.delivery_row, agent.delivery_col = task["delivery_row"], task["delivery_col"]
            agent.delivery_label = task["destination_label"]

        primary_path = astar(positions[0], (task["pickup_row"], task["pickup_col"]),
                             self.grid.rows, self.grid.cols, self.grid.obstacles) or []
        delivery_path = astar((task["pickup_row"], task["pickup_col"]),
                              (task["delivery_row"], task["delivery_col"]),
                              self.grid.rows, self.grid.cols, self.grid.obstacles) or []
        secondary_path = astar(positions[1], (task["pickup_row"], task["pickup_col"]),
                               self.grid.rows, self.grid.cols, self.grid.obstacles) or []
        # The lower-priority robot deliberately waits one cell before the shared
        # pickup, while still moving on its actual route and telemetry.
        secondary_path = secondary_path[:-1] if len(secondary_path) > 1 else secondary_path
        primary.assign_route(primary_path + delivery_path[1:], int(time.time() * 10))
        secondary.assign_route(secondary_path, int(time.time() * 10))
        primary.set_state("ASSIGNED")
        secondary.set_state("MOVING_TO_PICKUP")
        task["route"] = primary.route
        task["route_distance"] = float(max(0, len(primary.route) - 1))
        self._scenario_log(
            "Bids received: AMR-01 priority=2, AMR-02 priority=1; higher numeric priority proceeds first",
            "info",
        )
        self._scenario_log("AMR-02 selected a different approach and will yield before the shared pickup", "warning")
        self._log_event(
            "DECENTRALIZED_PRIORITY",
            task_id=task_id,
            robot_id="AMR-01",
            description="AMR-01 proceeds first because priority 2 is higher than AMR-02 priority 1",
        )
        self._log_event(
            "DECENTRALIZED_ROUTE_CHOICE",
            task_id=task_id,
            robot_id="AMR-02",
            description="AMR-02 chose a different route and will wait one cell before the pickup",
        )
        self.resume()
        return self.get_scenario_state()

    def start_scenario(self, scenario_id: str, config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        if scenario_id not in SCENARIO_DEFS:
            raise KeyError(scenario_id)
        if scenario_id in CENTRALIZED_SCENARIO_IDS:
            return self._start_centralized_scenario(scenario_id, config or {})
        if scenario_id in DECENTRALIZED_SCENARIO_IDS:
            return self._start_decentralized_scenario(scenario_id, config or {})
        meta = SCENARIO_DEFS[scenario_id]
        # Deterministic start for every scenario.
        self.stop()
        self.reset()
        self.start(mode="DECENTRALIZED")
        with self._lock:
            self.scenario = {
                "id": scenario_id,
                "name": meta["name"],
                "description": meta["description"],
                "status": "running",
                "started_at": now_iso(),
                "started_ts": time.time(),
            }
            self.scenario_events.clear()
            self._scenario_log(f"Scenario started: {meta['name']}")

        if scenario_id in ("high_traffic", "stress_test", "multi_delivery"):
            count = 10 if scenario_id == "stress_test" else 6
            for i in range(count):
                self._spawn_delivery(i, cargo=f"{meta['name']} order {i + 1}")
            if scenario_id in ("high_traffic", "stress_test"):
                self.set_speed(2.0)
            self._scenario_log(f"Released {count} simultaneous deliveries")
        elif scenario_id == "congestion":
            zones = self.grid.delivery_zones or []
            target = zones[0] if zones else None
            for i in range(5):
                self._spawn_delivery(i, zone=target, cargo=f"Congestion order {i + 1}")
            self._scenario_log("Five deliveries target the same unloading zone")
        elif scenario_id == "blocked_aisle":
            cell = next(((r, c) for r in range(5, 26) for c in range(5, 26)
                         if self.grid.is_navigable_cell(r, c)), (15, 15))
            self._block_cell(*cell)
            self._scenario_log(f"Aisle cell {cell} blocked by a fallen pallet", "warning")
            self._force_replan_all("blocked aisle")
        elif scenario_id == "robot_failure":
            self._spawn_delivery(0)
            self.inject_robot_failure("AMR-03")
            self._scenario_log("AMR-03 failed; unfinished work re-queued for peers", "critical")
        elif scenario_id == "network_failure":
            self._spawn_delivery(0)
            self.set_communication("AMR-02", "offline")
            self.set_communication("AMR-04", "offline")
            self._scenario_log("AMR-02 and AMR-04 disconnected; remaining agents continue", "critical")
            self._scheduled_actions.append({"at": time.time() + 12.0, "action": "restore_network"})
        elif scenario_id == "low_battery":
            for rid in ("AMR-01", "AMR-03"):
                if rid in self.agents:
                    self.agents[rid].battery = 12.0
            self._scenario_log("AMR-01 and AMR-03 at critical battery; charging dispatched", "warning")
        elif scenario_id == "charging_congestion":
            for idx, cs in enumerate(self.charging_stations):
                cs["is_occupied"] = idx > 0
            for rid in ("AMR-01", "AMR-02", "AMR-04"):
                if rid in self.agents:
                    self.agents[rid].battery = 18.0
            self._scenario_log("Only one charging bay available for three low-battery agents", "warning")
        elif scenario_id == "deadlock":
            ids = sorted(self.agents)
            if len(ids) >= 2:
                a, b = self.agents[ids[0]], self.agents[ids[1]]
                a.set_position(14, 14)
                b.set_position(14, 15)
                a.set_state("WAITING")
                b.set_state("WAITING")
                a.state_entered_at = time.time() - 8.0
                b.state_entered_at = time.time() - 8.0
                self._scenario_log("Opposing agents stalled nose-to-nose; deadlock watchdog armed", "warning")
        elif scenario_id == "dynamic_obstacle":
            busy = max(self.agents.values(), key=lambda a: a.distance_travelled)
            self._spawn_delivery(0)
            wp = busy.next_waypoint()
            row, col = (wp.row, wp.col) if wp else (busy.row + 1, busy.col)
            self._block_cell(row, col)
            self._scenario_log(f"Dynamic obstacle appeared at {row},{col} on {busy.robot_id}'s route", "warning")
            self._force_replan_all("dynamic obstacle")
        elif scenario_id == "normal":
            self._spawn_delivery(0)
            self._scenario_log("Nominal operations: one order dispatched through normal bidding")

        return self.get_scenario_state()

    def pause_scenario(self) -> bool:
        if not self.scenario:
            return False
        self.pause()
        self.scenario["status"] = "paused"
        self._scenario_log("Scenario paused")
        return True

    def resume_scenario(self) -> bool:
        if not self.scenario:
            return False
        self.resume()
        self.scenario["status"] = "running"
        self._scenario_log("Scenario resumed")
        return True

    def stop_scenario(self) -> bool:
        if not self.scenario:
            return False
        self.stop()
        self.scenario["status"] = "stopped"
        self._scenario_log("Scenario stopped")
        return True

    def get_scenario_state(self) -> Dict[str, Any]:
        self._record_centralized_snapshot()
        meta = dict(self.scenario) if self.scenario else None
        results = None
        if meta:
            m = self.get_metrics()
            results = {
                "completed": m["completed_deliveries"],
                "pending": m["pending_tasks"],
                "avg_delivery_time": m["average_delivery_time"],
                "distance": m["total_distance"],
                "energy": m["total_energy"],
                "collisions": m["collision_events"],
                "deadlocks": m["deadlock_events"],
                "throughput": m["throughput"],
            }
        return {
            "scenario": meta,
            "events": list(self.scenario_events),
            "results": results,
            "definitions": SCENARIO_DEFS,
            "centralized_ids": list(CENTRALIZED_SCENARIO_IDS),
            "comparison": {
                sid: self.centralized_comparison.get(sid) for sid in CENTRALIZED_SCENARIO_IDS
            },
            "duplicate": self.centralized_duplicate,
        }

    # ---------------- analytics ----------------
    def get_analytics(self) -> Dict[str, Any]:
        m = self.get_metrics()
        network = self.get_network_state()
        total = len(self.agents)
        busy = sum(1 for a in self.agents.values()
                   if a.state not in ("IDLE", "FAILED", "OFFLINE"))
        utilization = (busy / total * 100.0) if total else 0.0
        tasks = list(self.tasks.values())
        completed_times = []
        for t in tasks:
            if t.get("started_at") and t.get("completed_at"):
                try:
                    completed_times.append((
                        datetime.fromisoformat(t["completed_at"]) -
                        datetime.fromisoformat(t["started_at"])
                    ).total_seconds())
                except ValueError:
                    pass
        summary = {
            **m,
            "total_requests": len(tasks),
            "completed_deliveries": sum(1 for t in tasks if t["status"] == "COMPLETED"),
            "pending_deliveries": sum(1 for t in tasks if t["status"] in ("PENDING", "BIDDING", "WAITING_FOR_INVENTORY")),
            "failed_deliveries": sum(1 for t in tasks if t["status"] in ("FAILED", "CANCELLED")),
            "robot_utilization": round(utilization, 1),
            "network_reliability": round(network["reliability"] * 100.0, 1),
            "rerouting_events": sum(1 for e in self.recent_events if e["event_type"] == "REROUTING"),
            "collision_prevention_events": self.collision_events,
            "deadlock_recovery_events": self.deadlock_events,
            "delivery_times": [round(x, 1) for x in completed_times],
            "network": network,
        }
        return {
            "summary": summary,
            "history": list(self.analytics_history),
            "robots": [a.to_dict() for a in sorted(self.agents.values(), key=lambda x: x.robot_id)],
        }

    def _sample_analytics(self) -> None:
        now = time.time()
        if now - self._last_analytics_sample < 2.0:
            return
        self._last_analytics_sample = now
        m = self.get_metrics()
        network = self.get_network_state()
        total = max(len(self.agents), 1)
        busy = sum(1 for a in self.agents.values()
                   if a.state not in ("IDLE", "FAILED", "OFFLINE"))
        self.analytics_history.append({
            "timestamp": now_iso(),
            "ts": now,
            "completed": m["completed_deliveries"],
            "pending": m["pending_tasks"],
            "avg_delivery_time": m["average_delivery_time"],
            "distance": m["total_distance"],
            "energy": m["total_energy"],
            "avg_battery": m["average_battery"],
            "utilization": round(busy / total * 100.0, 1),
            "collisions": self.collision_events,
            "deadlocks": self.deadlock_events,
            "network_reliability": round(network["reliability"] * 100.0, 1),
            "throughput": m["throughput"],
        })

    # ---------------- experiment comparison ----------------
    def get_experiment_comparison(self) -> Dict[str, Any]:
        db = SessionLocal()
        try:
            rows = db.query(Experiment).order_by(Experiment.id.desc()).limit(20).all()
            history = [{
                "experiment_id": r.experiment_id,
                "mode": r.mode,
                "status": r.status,
                "completed_deliveries": r.completed_deliveries,
                "avg_delivery_time": r.avg_delivery_time,
                "total_distance": r.total_distance,
                "energy_consumption": r.energy_consumption,
                "collision_events": r.collision_events,
                "deadlock_events": r.deadlock_events,
                "created_at": r.created_at.isoformat() if r.created_at else None,
            } for r in rows]
        finally:
            db.close()
        latest: Dict[str, Any] = {}
        for row in history:
            latest.setdefault(row["mode"], row)
        live = self.get_metrics()
        return {
            "live": live,
            "history": history,
            "latest_by_mode": latest,
            "same_conditions": {
                "robots": len(self.agents),
                "layout": "30x30 industrial warehouse",
                "workload": sum(1 for t in self.tasks.values()),
                "speed": self.speed_multiplier,
            },
        }

    # ---------------- experiment metrics ----------------
    def get_metrics(self) -> Dict[str, Any]:
        completed = [t for t in self.tasks.values() if t["status"] == "COMPLETED"]
        baseline = self._baseline or {"completed": 0.0, "distance": 0.0, "energy": 0.0}
        completed_run = max(0, len(completed) - int(baseline.get("completed", 0)))
        distance_run = max(0.0, self.total_distance - float(baseline.get("distance", 0.0)))
        energy_run = max(0.0, self.total_energy - float(baseline.get("energy", 0.0)))

        avg_time = 0.0
        if completed:
            times = []
            for t in completed:
                if t.get("started_at") and t.get("completed_at"):
                    a = datetime.fromisoformat(t["started_at"])
                    b = datetime.fromisoformat(t["completed_at"])
                    times.append((b - a).total_seconds())
            if times:
                avg_time = sum(times) / len(times)

        # --- Failure Lab measurements (all derived from real timestamps) ---
        detection_ms = 0.0
        if self.failure_injected_at and self.failure_detected_at:
            detection_ms = max(0.0, (self.failure_detected_at - self.failure_injected_at) * 1000.0)

        recovered_at = self.recovery_complete_time or self.last_recovery_at
        recovery_ms = 0.0
        if self.failure_injected_at and recovered_at and recovered_at >= self.failure_injected_at:
            recovery_ms = (recovered_at - self.failure_injected_at) * 1000.0

        in_flight = {"ASSIGNED", "MOVING_TO_PICKUP", "PICKING", "MOVING_TO_DELIVERY", "DELIVERING", "COMPLETED"}
        tasks_interrupted = len(self.interrupted_task_ids)
        tasks_recovered = sum(
            1 for tid in self.interrupted_task_ids
            if self.tasks.get(tid, {}).get("status") in in_flight
        )

        elapsed_min = 0.0
        if self.experiment_start_time:
            elapsed_min = max((time.time() - self.experiment_start_time) / 60.0, 1e-6)
        throughput = (completed_run / elapsed_min) if elapsed_min > 0 else 0.0

        active_robots = [a for a in self.agents.values() if a.state not in ("IDLE", "CHARGING", "FAILED", "OFFLINE")]
        return {
            "mode": self.mode,
            "total_robots": len(self.agents),
            "completed_deliveries": completed_run,
            "pending_tasks": sum(1 for t in self.tasks.values() if t["status"] in ("PENDING", "BIDDING", "WAITING_FOR_INVENTORY")),
            "completed_tasks": completed_run,
            "failed_tasks": sum(1 for t in self.tasks.values() if t["status"] == "FAILED"),
            "average_delivery_time": round(avg_time, 2),
            "avg_delivery_time": round(avg_time, 2),
            "total_distance": round(distance_run, 3),
            "total_energy": round(energy_run, 3),
            "energy_consumption": round(energy_run, 3),
            "collision_events": self.collision_events,
            "deadlock_events": self.deadlock_events,
            "detection_time_ms": round(detection_ms, 1),
            "recovery_time_ms": round(recovery_ms, 1),
            "tasks_interrupted": tasks_interrupted,
            "tasks_recovered": tasks_recovered,
            "throughput": round(throughput, 3),
            "active_robots": len(active_robots),
            "average_battery": round(sum(a.battery for a in self.agents.values()) / max(len(self.agents), 1), 2),
        }

    # ---------------- state snapshot ----------------
    def get_state(self) -> Dict[str, Any]:
        with self._lock:
            return {
                "mode": self.mode,
                "running": self.running,
                "paused": self.paused,
                "speed": self.speed_multiplier,
                "robots": [self.agents[rid].to_dict() for rid in FLEET_IDS if rid in self.agents],
                "tasks": list(self.tasks.values()),
                "inventory": list(self.inventory.values()),
                "charging_stations": self.charging_stations,
                "zones": self.zones,
                "reservations": self.reservation_table.snapshot(),
                "metrics": self.get_metrics(),
                "network": self.get_network_state(),
                "scenario": self.get_scenario_state(),
                "analytics": {
                    "summary": self.get_analytics()["summary"],
                    "history": list(self.analytics_history)[-120:],
                },
                "recent_events": list(self.recent_events),
                "controller": {
                    "primary_healthy": self.primary_controller_healthy,
                    "backup_healthy": self.backup_controller_healthy,
                    "fail_time": self.controller_fail_time,
                    "failover_start": self.failover_start_time,
                    "recovery_complete": self.recovery_complete_time,
                },
                "timestamp": now_iso(),
            }

    # ---------------- main loop ----------------
    def _run_loop(self) -> None:
        last = time.time()
        while self.running:
            now = time.time()
            elapsed = now - last
            if not self.paused and elapsed >= DT:
                with self._lock:
                    self._tick(elapsed)
                last = now
            time.sleep(0.005)

    def _tick(self, elapsed: float) -> None:
        # sync agents from DB (single source of truth) - simplified: keep in-memory authoritative
        # Peer monitoring: a dead agent is noticed on the next control cycle, and that
        # latency is what the Failure Lab's detection time measures.
        if self.failure_injected_at and self.failure_detected_at is None:
            if any(a.state in ("FAILED", "OFFLINE") for a in self.agents.values()):
                self.failure_detected_at = time.time()
        # Time-based scenario actions (e.g. network restoration).
        now = time.time()
        due = [a for a in self._scheduled_actions if a["at"] <= now]
        for action in due:
            self._scheduled_actions.remove(action)
            if action["action"] == "restore_network":
                for agent in self.agents.values():
                    if agent.communication_status == "offline":
                        self.set_communication(agent.robot_id, "online")
                if self.scenario:
                    self._scenario_log("Network link restored; fleet communications re-established", "success")
        self._process_pending_tasks()
        self._update_robots()
        self._detect_centralized_collision()
        self._detect_deadlocks()
        collided_duplicate_ids = set(
            (self.centralized_duplicate or {}).get("robot_ids", [])
        )
        for agent in self.agents.values():
            if agent.robot_id in collided_duplicate_ids:
                continue
            self._maybe_reroute(agent)
        self._sample_analytics()
        # broadcast
        if self.broadcast_callback:
            try:
                self.broadcast_callback(self.get_state())
            except Exception:
                pass

    # ---------------- agent registry ----------------
    def register_agent(self, agent: RobotAgent) -> None:
        self.agents[agent.robot_id] = agent
        self.charging_stations = list(self.grid.charging_stations)
        self.zones = [{"zone_id": z.zone_id, "zone_type": z.zone_type, "label": z.label,
                       "x": z.x, "z": z.z, "row": z.grid_row_min, "col": z.grid_col_min,
                       "type": z.zone_type} for z in self.grid.zones.values()]
        # inventory snapshot
        db = SessionLocal()
        try:
            items = db.query(InventoryItem).all()
            self.inventory = {
                it.item_id: {
                    "item_id": it.item_id, "name": it.name, "category": it.category,
                    "quantity": it.quantity, "available": it.available,
                    "rack_id": it.rack_id, "level": it.level,
                    "x": it.x, "y": it.y, "z": it.z,
                    "grid_row": it.grid_row, "grid_col": it.grid_col,
                    "weight_per_unit": it.weight_per_unit,
                } for it in items
            }
        finally:
            db.close()

    def _log_event(self, event_type: str, robot_id: Optional[str] = None,
                   task_id: Optional[str] = None, severity: str = "info",
                   description: str = "", data: Optional[str] = None) -> None:
        entry = {
            "event_type": event_type,
            "robot_id": robot_id,
            "task_id": task_id,
            "severity": severity,
            "description": description,
            "data": data,
            "timestamp": now_iso(),
        }
        try:
            self.recent_events.append(entry)
        except Exception:
            pass
        # ---- real network accounting ----
        if robot_id:
            self.network_sent += 1
            agent = self.agents.get(robot_id)
            if agent is not None:
                agent.messages_sent += 1
                if agent.comm_mode == "lossy" and agent.messages_sent % 3 == 0:
                    agent.messages_failed += 1
                    self.network_failed += 1
                elif agent.comm_mode == "delayed":
                    agent.messages_delayed += 1
                    self.network_delayed += 1
                for other in self.agents.values():
                    if other.robot_id == robot_id:
                        continue
                    if other.communication_status in ("online", "delayed", "lossy"):
                        other.messages_received += 1
                        self.network_received += 1
        db = SessionLocal()
        try:
            ev = EventLog(event_type=event_type, robot_id=robot_id, task_id=task_id,
                          severity=severity, description=description, data=data)
            db.add(ev)
            db.commit()
        except Exception:
            db.rollback()
        finally:
            db.close()
