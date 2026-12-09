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


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class SimulationEngine:
    def __init__(self, mode: str = "DECENTRALIZED"):
        self.mode = mode  # "CENTRALIZED" or "DECENTRALIZED"
        self.grid = WarehouseGrid(rows=30, cols=30, cell_size=CELL_SIZE)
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

        # Initialize database + seed data
        init_db()
        self._seed_database()

    # ---------------- seeding ----------------
    def _seed_database(self) -> None:
        db = SessionLocal()
        try:
            # Seed 5 robots if not present
            if db.query(Robot).count() == 0:
                robot_colors = ["#00d4ff", "#ff6b6b", "#4ecdc4", "#feca57", "#ff9ff3"]
                # Front staging row 28, spread across navigable aisle columns
                start_positions = [
                    (28, 4), (28, 11), (28, 18), (28, 25), (28, 7),
                ]
                for i in range(5):
                    r, c = start_positions[i]
                    x, z = self.grid.grid_to_world(r, c)
                    rb = Robot(
                        robot_id=f"AMR-{i+1:02d}",
                        name=f"Autonomous Mobile Robot {i+1}",
                        x=x, y=0.0, z=z,
                        grid_row=r, grid_col=c,
                        state="IDLE",
                        battery=100.0,
                        speed=ROBOT_SPEED_CELLS_PER_SEC,
                        color=robot_colors[i],
                    )
                    db.add(rb)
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
                # (rack_id, level, qty, pickup_row, pickup_col) -> pickup cells are navigable aisle cells
                rack_cells = [
                    ("RACK-A-01", 2, 1, 27, 7),
                    ("RACK-B-01", 2, 2, 27, 14),
                    ("RACK-C-01", 2, 3, 27, 21),
                    ("RACK-D-01", 2, 4, 27, 28),
                    ("RACK-A-02", 3, 1, 26, 7),
                    ("RACK-B-02", 3, 2, 26, 14),
                ]
                idx = 0
                for rack_id, level, qty, prow, pcol in rack_cells:
                    if idx >= len(cargo_list):
                        break
                    name, cat, _, total_qty, wpu = cargo_list[idx]
                    # world position at the pickup (aisle) cell
                    x, z = self.grid.grid_to_world(prow, pcol)
                    item = InventoryItem(
                        item_id=f"ITEM-{idx+1:03d}",
                        name=name,
                        category=cat,
                        quantity=total_qty,
                        available=total_qty,
                        rack_id=rack_id,
                        level=level,
                        x=x, y=0.25, z=z,
                        grid_row=prow, grid_col=pcol,
                        weight_per_unit=wpu,
                    )
                    db.add(item)
                    idx += 1
                db.commit()

            # Seed charging stations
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
        """Hydrate in-memory robot agents from the authoritative DB table."""
        db = SessionLocal()
        try:
            rows = db.query(Robot).all()
        finally:
            db.close()
        self.agents = {}
        robot_colors = ["#00d4ff", "#ff6b6b", "#4ecdc4", "#feca57", "#ff9ff3"]
        for idx, row in enumerate(rows):
            color = robot_colors[idx % len(robot_colors)]
            agent = RobotAgent(
                robot_id=row.robot_id,
                name=row.name,
                color=color,
                grid=self.grid,
                reservation_table=self.reservation_table,
                x=row.x, y=row.y, z=row.z,
                row=row.grid_row, col=row.grid_col,
                state=row.state,
                battery=row.battery,
                speed=row.speed,
                health=row.health,
                communication_status=row.communication_status,
            )
            # sync persisted task/cargo fields
            agent.current_task_id = row.current_task_id
            agent.cargo_id = row.cargo_id
            agent.cargo_quantity = row.cargo_quantity
            agent.delivery_row, agent.delivery_col = row.target_row, row.target_col
            agent.delivery_label = None
            agent.distance_travelled = row.distance_travelled
            agent.target_row, agent.target_col = row.target_row, row.target_col
            agent.target_x, agent.target_z = row.target_x, row.target_z
            agent.set_position(row.grid_row, row.grid_col)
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
        """Return the fleet to its staging row and drop all live tasks.

        Used by the automated test runner so each centralized/decentralized run
        starts from an identical, empty workload instead of inheriting tasks from
        earlier experiments (which made "one order" look like fleet-wide motion).
        """
        start_positions = [(28, 4), (28, 11), (28, 18), (28, 25), (28, 7)]
        with self._lock:
            for idx, (robot_id, agent) in enumerate(sorted(self.agents.items())):
                row, col = start_positions[idx % len(start_positions)]
                agent.set_position(row, col)
                agent.battery = 100.0
                agent.health = "healthy"
                agent.communication_status = "online"
                agent.current_task_id = None
                agent.cargo_id = None
                agent.cargo_quantity = 0
                agent.pickup_row = agent.pickup_col = None
                agent.delivery_row = agent.delivery_col = None
                agent.delivery_label = None
                agent.clear_route()
                agent.set_state("IDLE")
                self.reservation_table.release_all_for_robot(robot_id)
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
        self._log_event("FLEET_RESET", description="Fleet returned to staging; task register cleared")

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
                "pickup_row": None,
                "pickup_col": None,
                "pickup_x": None,
                "pickup_z": None,
                "pickup_rack_id": None,
                "pickup_level": None,
                "item_id": None,
                "assigned_robot_id": None,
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

            robot_id = task.get("assigned_robot_id")
            if robot_id and robot_id in self.agents:
                agent = self.agents[robot_id]
                if agent.current_task_id == task_id:
                    agent.current_task_id = None
                    agent.cargo_id = None
                    agent.cargo_quantity = 0
                    agent.pickup_row = agent.pickup_col = None
                    agent.delivery_row = agent.delivery_col = None
                    agent.delivery_label = None
                    agent.clear_route()
                    agent.set_state("IDLE")
                self.reservation_table.release_all_for_robot(robot_id)

            task["status"] = "CANCELLED"
            task["assigned_robot_id"] = None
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
        finally:
            db.close()

    # ---------------- task lifecycle ----------------
    def _process_pending_tasks(self) -> None:
        now = time.time()
        for task in list(self.tasks.values()):
            status = task["status"]

            if status == "WAITING_FOR_INVENTORY":
                # Stock can be replenished later; retry on a slow cadence instead
                # of leaving the task stalled forever.
                if now < task.get("inventory_retry_at", 0.0):
                    continue
                task["inventory_retry_at"] = now + 2.0
                task["status"] = "PENDING"
            elif status == "BIDDING":
                self._run_bidding_round(task)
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
        if previous_robot and len(agents) > 1:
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
        else:
            # Log bids (decentralized decision trace)
            for b in all_bids:
                self._log_event("BID_SUBMITTED", robot_id=b["robot_id"], task_id=task["task_id"],
                                description=f"{b['robot_id']} bid score={b['bid_score']} dist={b['total_distance']} batt={b['battery_level']}% feasible={b['feasible']}",
                                data=json.dumps(b))

        if winner is None:
            task["status"] = "WAITING_FOR_INVENTORY"  # no feasible robot
            task["waiting_for_inventory"] = True
            self._log_event("NO_FEASIBLE_ROBOT", task_id=task["task_id"],
                            description=f"Task {task['task_id']}: no feasible robot bid")
            return

        # Assign
        task["status"] = "ASSIGNED"
        task["assigned_robot_id"] = winner.robot_id
        task["started_at"] = now_iso()
        task["pickup_rack_id"] = task.get("pickup_rack_id") or task.get("rack_id")
        task["pickup_level"] = task.get("pickup_level") or task.get("level")

        # Build full route: current -> pickup -> delivery
        path_to_pickup = winning_bid["path_to_pickup"]
        path_to_delivery = winning_bid["path_to_delivery"]
        full_path = path_to_pickup + path_to_delivery[1:]  # avoid duplicating pickup

        # Reserve path in MAPF table
        start_t = int(time.time() * 10)  # coarse time step
        reserved = self.reservation_table.reserve_path(winner.robot_id, full_path, start_t)

        winner.current_task_id = task["task_id"]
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
                        description=f"Task {task['task_id']} assigned to {winner.robot_id} (bid score {winning_bid['bid_score']})")
        if previous_robot and previous_robot != winner.robot_id:
            self._log_event("TASK_REDISTRIBUTED", robot_id=winner.robot_id, task_id=task["task_id"],
                            description=f"Work for {task['task_id']} handed from {previous_robot} to {winner.robot_id}")

    def _update_robots(self) -> None:
        for agent in list(self.agents.values()):
            if agent.state in ("OFFLINE", "FAILED"):
                # failure handling: if blocking an aisle, mark obstacle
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
            if agent.needs_charging() and agent.state not in ("CHARGING",) and agent.current_task_id is None:
                self._send_to_charging(agent)
                continue

            # Execute current task
            self._execute_task_step(agent)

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
            agent.set_state("WAITING")
            self._log_event("CHARGING_WAIT", robot_id=agent.robot_id,
                            description=f"{agent.robot_id} waiting for charging station")
            return
        best["is_occupied"] = True
        agent.charging_station_id = best["station_id"]
        path = astar((agent.row, agent.col), (best["grid_row"], best["grid_col"]),
                     self.grid.rows, self.grid.cols, self.grid.obstacles)
        if path:
            agent.assign_route(path, int(time.time() * 10))
        agent.set_state("CHARGING")
        self._log_event("ROBOT_CHARGING", robot_id=agent.robot_id,
                        description=f"{agent.robot_id} heading to charging station {best['station_id']}")

    def _execute_task_step(self, agent: RobotAgent) -> None:
        task_id = agent.current_task_id
        if not task_id or task_id not in self.tasks:
            agent.set_state("IDLE")
            return

        task = self.tasks[task_id]

        # Not yet at pickup
        if task["status"] in ("ASSIGNED", "MOVING_TO_PICKUP"):
            if agent.has_route():
                self._move_along_route(agent)
                # check arrival at pickup
                if agent.route_index >= len(agent.route):
                    # reached end of route (delivery done)
                    self._complete_delivery(agent)
                    return
                # are we at pickup cell?
                if (agent.row, agent.col) == (agent.pickup_row, agent.pickup_col) and task["status"] != "PICKING":
                    agent.set_state("PICKING")
                    task["status"] = "PICKING"
                    agent.clear_route()
                    self._log_event("ARRIVED_PICKUP", robot_id=agent.robot_id, task_id=task_id,
                                    description=f"{agent.robot_id} reached pickup for {task_id}")
                    # simulate pickup dwell via state timer
                    agent.state_entered_at = time.time()
            return

        if task["status"] == "PICKING":
            if time.time() - agent.state_entered_at >= PICKUP_DWELL_SEC:
                # deduct inventory
                self._deduct_inventory(task)
                agent.set_state("MOVING_TO_DELIVERY")
                task["status"] = "MOVING_TO_DELIVERY"
                # route pickup -> delivery
                path = astar((agent.row, agent.col), (agent.delivery_row, agent.delivery_col),
                             self.grid.rows, self.grid.cols, self.grid.obstacles)
                if path:
                    agent.assign_route(path, int(time.time() * 10))
                self._log_event("PICKUP_COMPLETE", robot_id=agent.robot_id, task_id=task_id,
                                description=f"{agent.robot_id} picked up cargo for {task_id}")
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
            agent.x += (dx / dist) * step
            agent.z += (dz / dist) * step
            agent.distance_travelled += step
            self.total_distance += step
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
        agent.current_task_id = None
        agent.pickup_row = agent.pickup_col = None
        agent.delivery_row = agent.delivery_col = None
        agent.delivery_label = None
        agent.tasks_completed += 1
        agent.clear_route()
        agent.set_state("IDLE")
        # release reservations
        self.reservation_table.release_all_for_robot(agent.robot_id)
        self._log_event("DELIVERY_COMPLETED", robot_id=agent.robot_id, task_id=task_id,
                        description=f"{agent.robot_id} completed delivery {task_id}")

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
                "robots": [a.to_dict() for a in self.agents.values()],
                "tasks": list(self.tasks.values()),
                "inventory": list(self.inventory.values()),
                "charging_stations": self.charging_stations,
                "zones": self.zones,
                "reservations": self.reservation_table.snapshot(),
                "metrics": self.get_metrics(),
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
        self._process_pending_tasks()
        self._update_robots()
        self._detect_deadlocks()
        for agent in self.agents.values():
            self._maybe_reroute(agent)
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
