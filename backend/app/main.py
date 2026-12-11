"""ROUTARA 3D - FastAPI backend.

Server-authoritative decentralized warehouse simulation with:
- A* pathfinding, MAPF time-based reservations
- Decentralized robot agents + distributed task bidding
- Centralized mode with backup controller + failure lab
- Battery management, charging, failure detection/recovery
- WebSocket real-time state broadcast
- SQLite persistence
"""

from __future__ import annotations

import asyncio
import json
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Optional, Dict, Any, List

from fastapi import FastAPI, WebSocket, WebSocketDisconnect, HTTPException, Depends, Body
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
import csv
import io
from sqlalchemy.orm import Session

from app.database import SessionLocal, init_db
from app.websocket.manager import manager
from app.services.simulation_engine import SimulationEngine
from app.models import Robot, Task, InventoryItem, EventLog, Experiment
from app.schemas import (
    RobotOut, TaskOut, InventoryItemOut, DeliveryCreate, DashboardStats,
    ExperimentOut, SimulationStartIn, SimulationSpeedIn, ExperimentCreate,
)
from app.simulation.grid import WarehouseGrid
from app.simulation.fleet import FLEET_IDS

# ---------------------------------------------------------------------------
# Global simulation engine (single authoritative instance)
# ---------------------------------------------------------------------------
sim_engine: Optional[SimulationEngine] = None


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def get_engine() -> SimulationEngine:
    if sim_engine is None:
        raise HTTPException(status_code=503, detail="Simulation engine not initialized")
    return sim_engine


# ---------------------------------------------------------------------------
# App lifecycle
# ---------------------------------------------------------------------------
@asynccontextmanager
async def lifespan(app: FastAPI):
    global sim_engine
    sim_engine = SimulationEngine(mode="DECENTRALIZED")

    # The simulation loop runs in a worker thread, so broadcasts must be handed
    # to the main event loop in a thread-safe way. Calling asyncio.create_task()
    # from that thread raises "no running event loop" and silently kills the feed.
    loop = asyncio.get_running_loop()

    def _schedule_broadcast(state: Dict[str, Any]) -> None:
        try:
            asyncio.run_coroutine_threadsafe(_broadcast(state), loop)
        except RuntimeError:
            pass  # event loop already shutting down

    sim_engine.broadcast_callback = _schedule_broadcast
    yield
    sim_engine.stop()


async def _broadcast(state: Dict[str, Any]):
    await manager.broadcast({"type": "simulation_state", "payload": state, "timestamp": state.get("timestamp")})


app = FastAPI(title="ROUTARA 3D Backend", version="1.0.0", lifespan=lifespan)

ALLOWED_ORIGINS = [
    "https://routara-3d.vercel.app",
    "https://routara-3d-c9irq7c48-smart-crop-advisory.vercel.app",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:5174",
    "http://127.0.0.1:5174",
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    # Vercel creates immutable deployment URLs for each production build.
    # Restrict the pattern to this exact project slug; do not use "*".
    allow_origin_regex=r"https://routara-3d-[a-z0-9]+-smart-crop-advisory\.vercel\.app",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------------------------------------------------------------------------
# Root / health
# ---------------------------------------------------------------------------
@app.get("/")
async def root():
    return {
        "project": "ROUTARA 3D",
        "project_id": "SIH26123",
        "status": "running",
        "mode": sim_engine.mode if sim_engine else "idle",
        "robots": len(sim_engine.agents) if sim_engine else 0,
    }


@app.get("/health")
async def health():
    return {"status": "healthy"}

# ---------------------------------------------------------------------------
# Robots
# ---------------------------------------------------------------------------
def _agent_to_robot_out(agent, index: int) -> Dict[str, Any]:
    """Serialize a live simulation agent using the REST robot contract.

    The DB rows are a seed/registry and are never updated while the simulation
    runs, so reading them directly returned stale coordinates. The in-memory
    agent is authoritative, exactly like the WebSocket feed.
    """
    return {
        "id": index + 1,
        "robot_id": agent.robot_id,
        "name": agent.name,
        "x": agent.x,
        "y": agent.y,
        "z": agent.z,
        "grid_row": agent.row,
        "grid_col": agent.col,
        "state": agent.state,
        "battery": agent.battery,
        "speed": agent.speed,
        "cargo_id": agent.cargo_id,
        "cargo_quantity": agent.cargo_quantity,
        "current_task_id": agent.current_task_id,
        "target_x": agent.target_x,
        "target_z": agent.target_z,
        "target_row": agent.target_row,
        "target_col": agent.target_col,
        "health": agent.health,
        "communication_status": agent.communication_status,
        "last_heartbeat": datetime.fromtimestamp(agent.last_heartbeat, tz=timezone.utc),
        "distance_travelled": agent.distance_travelled,
        "color": agent.color,
    }


@app.get("/api/robots", response_model=List[RobotOut])
async def list_robots(db: Session = Depends(get_db)):
    eng = sim_engine
    if eng is not None and eng.agents:
        return [_agent_to_robot_out(eng.agents[rid], i)
                for i, rid in enumerate(FLEET_IDS) if rid in eng.agents]
    return db.query(Robot).all()


@app.get("/api/robots/{robot_id}", response_model=RobotOut)
async def get_robot(robot_id: str, db: Session = Depends(get_db)):
    eng = sim_engine
    if eng is not None and robot_id in eng.agents:
        return _agent_to_robot_out(eng.agents[robot_id], FLEET_IDS.index(robot_id))
    robot = db.query(Robot).filter(Robot.robot_id == robot_id).first()
    if not robot:
        raise HTTPException(status_code=404, detail="Robot not found")
    return robot

# ---------------------------------------------------------------------------
# Tasks
# ---------------------------------------------------------------------------
@app.get("/api/tasks")
async def list_tasks():
    """Authoritative task register.

    Previously this read the SQLite rows, which were only written on creation and
    therefore reported every order as PENDING forever (even after completion or
    cancellation). The in-memory engine is the source of truth for status/robot,
    so the UI now reflects live state.
    """
    eng = get_engine()
    tasks = list(eng.tasks.values())
    tasks.sort(key=lambda t: t.get("created_at") or "", reverse=True)
    return tasks


@app.post("/api/tasks", response_model=TaskOut)
async def create_task(delivery: DeliveryCreate, db: Session = Depends(get_db)):
    task_id = sim_engine.add_delivery({
        "cargo_name": delivery.cargo_name,
        "cargo_type": delivery.cargo_type,
        "quantity": delivery.quantity,
        "weight": delivery.weight or 1.0,
        "priority": delivery.priority,
        "deadline": delivery.deadline,
        "special_instructions": delivery.special_instructions,
        "destination_x": delivery.destination_x,
        "destination_z": delivery.destination_z,
        "destination_row": delivery.destination_row,
        "destination_col": delivery.destination_col,
        "destination_label": delivery.destination_label,
        "destination_method": delivery.destination_method,
        "pickup_location_id": delivery.pickup_location_id,
        "pickup_item_id": delivery.pickup_item_id,
        "pickup_rack_id": delivery.pickup_rack_id,
        "item_id": delivery.item_id,
    })
    task = sim_engine.tasks.get(task_id)
    # persist
    orm = Task(
        task_id=task_id,
        cargo_name=task["cargo_name"],
        cargo_type=task["cargo_type"],
        quantity=task["quantity"],
        weight=task["weight"],
        priority=task["priority"],
        status=task["status"],
        destination_x=task["destination_x"],
        destination_z=task["destination_z"],
        destination_row=task["destination_row"],
        destination_col=task["destination_col"],
        destination_label=task["destination_label"],
        pickup_x=task.get("pickup_x"),
        pickup_z=task.get("pickup_z"),
        pickup_row=task.get("pickup_row"),
        pickup_col=task.get("pickup_col"),
        pickup_rack_id=task.get("pickup_rack_id"),
        pickup_level=task.get("pickup_level"),
    )
    db.add(orm)
    db.commit()
    db.refresh(orm)
    return orm


@app.delete("/api/tasks/{task_id}")
async def cancel_task_endpoint(task_id: str):
    ok = sim_engine.cancel_task(task_id)
    if not ok:
        raise HTTPException(status_code=400, detail="Task cannot be cancelled")
    return {"success": True, "task_id": task_id}

# ---------------------------------------------------------------------------
# Inventory
# ---------------------------------------------------------------------------
@app.get("/api/inventory", response_model=List[InventoryItemOut])
async def list_inventory(db: Session = Depends(get_db)):
    return db.query(InventoryItem).all()

# ---------------------------------------------------------------------------
# Simulation control
# ---------------------------------------------------------------------------
@app.post("/api/simulation/start")
async def sim_start(
    mode: str = "DECENTRALIZED",
    payload: Optional[SimulationStartIn] = Body(None),
):
    if payload is not None:
        mode = payload.mode
    eng = get_engine()
    eng.start(mode=mode)
    return {"status": "started", "mode": mode}


@app.post("/api/simulation/pause")
async def sim_pause():
    get_engine().pause()
    return {"status": "paused"}


@app.post("/api/simulation/resume")
async def sim_resume():
    get_engine().resume()
    return {"status": "resumed"}


@app.post("/api/simulation/stop")
async def sim_stop():
    get_engine().stop()
    return {"status": "stopped"}


@app.post("/api/simulation/reset")
async def sim_reset():
    """Clear live tasks and return every robot to the staging row."""
    get_engine().reset()
    return {"status": "reset"}


@app.post("/api/simulation/speed")
async def sim_speed(
    speed: Optional[float] = None,
    payload: Optional[SimulationSpeedIn] = Body(None),
):
    value = payload.speed if payload is not None else speed
    if value is None or value <= 0:
        raise HTTPException(status_code=422, detail="speed must be a positive number")
    get_engine().set_speed(value)
    return {"status": "ok", "speed": value}


@app.get("/api/simulation/state")
async def sim_state():
    return get_engine().get_state()

# ---------------------------------------------------------------------------
# Delivery creation (manual destination)
# ---------------------------------------------------------------------------
@app.post("/api/delivery")
async def create_delivery(delivery: DeliveryCreate):
    task_id = sim_engine.add_delivery({
        "cargo_name": delivery.cargo_name,
        "cargo_type": delivery.cargo_type,
        "quantity": delivery.quantity,
        "weight": delivery.weight or 1.0,
        "priority": delivery.priority,
        "deadline": delivery.deadline,
        "special_instructions": delivery.special_instructions,
        "destination_x": delivery.destination_x,
        "destination_z": delivery.destination_z,
        "destination_row": delivery.destination_row,
        "destination_col": delivery.destination_col,
        "destination_label": delivery.destination_label,
        "destination_method": delivery.destination_method,
        "pickup_location_id": delivery.pickup_location_id,
        "pickup_item_id": delivery.pickup_item_id,
        "pickup_rack_id": delivery.pickup_rack_id,
        "item_id": delivery.item_id,
    })
    return {"task_id": task_id, "status": "created"}

# ---------------------------------------------------------------------------
from pydantic import BaseModel

class DestinationValidate(BaseModel):
    row: int
    col: int

# Destination validation (raycast result from frontend)
# ---------------------------------------------------------------------------
@app.post("/api/destination/validate")
async def validate_destination(body: DestinationValidate):
    eng = get_engine()
    result = eng.grid.validate_destination(body.row, body.col)
    return result

# ---------------------------------------------------------------------------
# Predefined locations
# ---------------------------------------------------------------------------
@app.get("/api/locations")
async def list_locations():
    eng = get_engine()
    return eng.grid.get_valid_destinations()


@app.get("/api/warehouse/locations")
async def list_warehouse_locations(db: Session = Depends(get_db)):
    """Return real inventory-backed pickup and validated destination locations."""
    eng = get_engine()
    pickup = []
    for item in db.query(InventoryItem).filter(InventoryItem.available > 0).all():
        rack = str(item.rack_id or "STAGING").replace("RACK-", "Rack ")
        pickup.append({
            "location_id": item.item_id,
            "location_type": "pickup",
            "item_id": item.item_id,
            "label": f"Storage {rack} · {item.name}",
            "short_label": f"Storage {rack}",
            "name": item.name,
            "category": item.category,
            "x": item.x,
            "z": item.z,
            "row": item.grid_row,
            "col": item.grid_col,
            "rack_id": item.rack_id,
            "available": item.available,
        })
    destinations = [
        {**zone, "location_id": zone["zone_id"], "location_type": "destination",
         "short_label": zone["label"]}
        for zone in eng.grid.get_valid_destinations()
    ]
    return {"pickup": pickup, "destinations": destinations}

# ---------------------------------------------------------------------------
# Robot failure / recovery (Failure Lab)
# ---------------------------------------------------------------------------
@app.post("/api/failure/robot/{robot_id}")
async def inject_robot_failure(robot_id: str):
    ok = get_engine().inject_robot_failure(robot_id)
    if not ok:
        raise HTTPException(status_code=400, detail="Cannot inject failure")
    return {"robot_id": robot_id, "status": "failed", "time": __import__("time").time()}


@app.post("/api/failure/robot/{robot_id}/recover")
async def recover_robot(robot_id: str):
    ok = get_engine().recover_robot(robot_id)
    if not ok:
        raise HTTPException(status_code=400, detail="Cannot recover robot")
    return {"robot_id": robot_id, "status": "recovered"}

# ---------------------------------------------------------------------------
# Centralized controller failure lab
# ---------------------------------------------------------------------------
@app.post("/api/failure/controller/crash")
async def crash_controller():
    eng = get_engine()
    eng.crash_primary_controller()
    return {"status": "crashed", "component": "primary_controller", "time": __import__("time").time()}


@app.post("/api/failure/controller/failover")
async def controller_failover():
    eng = get_engine()
    eng.complete_failover()
    return {"status": "failover_complete", "component": "backup_controller"}

# ---------------------------------------------------------------------------
# Experiment endpoints
# ---------------------------------------------------------------------------
@app.get("/api/experiments", response_model=List[ExperimentOut])
async def list_experiments(db: Session = Depends(get_db)):
    return db.query(Experiment).all()


@app.post("/api/experiments")
async def create_experiment(
    mode: Optional[str] = None,
    robot_count: Optional[int] = None,
    task_count: Optional[int] = None,
    payload: Optional[ExperimentCreate] = Body(None),
):
    if payload is not None:
        mode = payload.mode
        robot_count = payload.robot_count
        task_count = payload.task_count
    mode = mode or "DECENTRALIZED"
    robot_count = robot_count or 5
    task_count = task_count or 5

    eng = get_engine()
    exp_id = f"EXP-{uuid_hex()}"
    experiment = Experiment(
        experiment_id=exp_id,
        mode=mode,
        status="running",
        robot_count=robot_count,
        task_count=task_count,
    )
    db = SessionLocal()
    db.add(experiment)
    db.commit()
    db.refresh(experiment)
    db.close()
    eng.experiment = {
        "experiment_id": exp_id,
        "mode": mode,
        "start_time": __import__("time").time(),
    }
    eng.experiment_start_time = __import__("time").time()
    # start simulation in this mode
    eng.start(mode=mode)
    # Seed the experiment with real delivery work so that injected failures
    # actually interrupt in-flight tasks and the metrics have something to measure.
    zones = eng.grid.delivery_zones or []
    for i in range(task_count):
        z = zones[i % len(zones)] if zones else None
        if not z:
            break
        eng.add_delivery({
            "cargo_name": f"Experiment Cargo {i + 1}",
            "cargo_type": "package",
            "quantity": 1 + (i % 3),
            "weight": 1.0 + (i % 4) * 0.5,
            "priority": 1 + (i % 5),
            "destination_x": z["x"],
            "destination_z": z["z"],
            "destination_row": z["row"],
            "destination_col": z["col"],
            "destination_label": z["label"],
            "destination_method": "predefined",
        })
    return experiment


@app.post("/api/experiments/{experiment_id}/complete")
async def complete_experiment(experiment_id: str, db: Session = Depends(get_db)):
    exp = db.query(Experiment).filter(Experiment.experiment_id == experiment_id).first()
    if not exp:
        raise HTTPException(status_code=404, detail="Experiment not found")
    exp.status = "completed"
    metrics = get_engine().get_metrics()
    exp.completed_deliveries = metrics["completed_deliveries"]
    exp.avg_delivery_time = metrics["average_delivery_time"]
    exp.total_distance = metrics["total_distance"]
    exp.energy_consumption = metrics["total_energy"]
    exp.collision_events = metrics["collision_events"]
    exp.deadlock_events = metrics["deadlock_events"]
    exp.metrics = json.dumps(metrics)
    from datetime import datetime
    exp.completed_at = datetime.utcnow()
    db.commit()
    return {"status": "completed", "metrics": metrics}

# ---------------------------------------------------------------------------
# Logs
# ---------------------------------------------------------------------------
@app.get("/api/logs")
async def get_logs(limit: int = 200, db: Session = Depends(get_db)):
    return db.query(EventLog).order_by(EventLog.id.desc()).limit(limit).all()

# ---------------------------------------------------------------------------
# Dashboard stats
# ---------------------------------------------------------------------------
@app.get("/api/dashboard/stats", response_model=DashboardStats)
async def dashboard_stats():
    eng = get_engine()
    robots = eng.agents.values()
    total = len(robots)
    states = {}
    for r in robots:
        states[r.state] = states.get(r.state, 0) + 1
    tasks = eng.tasks.values()
    return DashboardStats(
        total_robots=total,
        active_robots=states.get("MOVING_TO_PICKUP", 0) + states.get("MOVING_TO_DELIVERY", 0) + states.get("DELIVERING", 0),
        idle_robots=states.get("IDLE", 0),
        moving_robots=states.get("MOVING_TO_PICKUP", 0) + states.get("MOVING_TO_DELIVERY", 0),
        delivering_robots=states.get("DELIVERING", 0) + states.get("PICKING", 0),
        waiting_robots=states.get("WAITING", 0),
        charging_robots=states.get("CHARGING", 0),
        failed_robots=states.get("FAILED", 0) + states.get("OFFLINE", 0),
        active_tasks=sum(1 for t in tasks if t["status"] in ("ASSIGNED", "MOVING_TO_PICKUP", "PICKING", "MOVING_TO_DELIVERY", "DELIVERING")),
        completed_tasks=sum(1 for t in tasks if t["status"] == "COMPLETED"),
        pending_tasks=sum(1 for t in tasks if t["status"] in ("PENDING", "BIDDING", "WAITING_FOR_INVENTORY")),
        average_battery=round(sum(r.battery for r in robots) / max(total, 1), 2),
        warehouse_traffic="normal",
        system_health="healthy",
    )

# ---------------------------------------------------------------------------
# Network monitoring / controls
# ---------------------------------------------------------------------------
@app.get("/api/network")
async def network_state():
    return get_engine().get_network_state()


@app.post("/api/network/{robot_id}/{mode}")
async def network_set_mode(robot_id: str, mode: str,
                           payload: Optional[Dict[str, str]] = Body(None)):
    if payload and payload.get("mode"):
        mode = payload["mode"]
    if mode not in ("online", "offline", "delayed", "lossy"):
        raise HTTPException(status_code=422, detail="mode must be online, offline, delayed or lossy")
    ok = get_engine().set_communication(robot_id, mode)
    if not ok:
        raise HTTPException(status_code=404, detail="Robot not found")
    return {"robot_id": robot_id, "mode": mode}


# ---------------------------------------------------------------------------
# Scenario simulator
# ---------------------------------------------------------------------------
@app.get("/api/scenarios")
async def scenarios():
    return get_engine().get_scenario_state()


@app.post("/api/scenarios/{scenario_id}/start")
async def scenario_start(scenario_id: str, config: Optional[Dict[str, Any]] = Body(None)):
    try:
        return get_engine().start_scenario(scenario_id, config)
    except KeyError:
        raise HTTPException(status_code=404, detail="Unknown scenario")


@app.post("/api/scenarios/{scenario_id}/pause")
async def scenario_pause(scenario_id: str):
    return {"paused": get_engine().pause_scenario()}


@app.post("/api/scenarios/{scenario_id}/resume")
async def scenario_resume(scenario_id: str):
    return {"resumed": get_engine().resume_scenario()}


@app.post("/api/scenarios/{scenario_id}/stop")
async def scenario_stop(scenario_id: str):
    return {"stopped": get_engine().stop_scenario()}


@app.post("/api/scenarios/{scenario_id}/reset")
async def scenario_reset(scenario_id: str):
    get_engine().reset()
    return {"reset": True}


# ---------------------------------------------------------------------------
# Analytics
# ---------------------------------------------------------------------------
@app.get("/api/analytics")
async def analytics():
    return get_engine().get_analytics()


@app.get("/api/analytics/export")
async def analytics_export(format: str = "json"):
    eng = get_engine()
    data = eng.get_analytics()
    stamp = __import__("datetime").datetime.utcnow().strftime("%Y%m%d-%H%M%S")
    if format.lower() == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(["timestamp", "completed", "pending", "avg_delivery_time",
                         "distance", "energy", "avg_battery", "utilization",
                         "collisions", "deadlocks", "network_reliability", "throughput"])
        for row in data["history"]:
            writer.writerow([row.get("timestamp"), row.get("completed"), row.get("pending"),
                             row.get("avg_delivery_time"), row.get("distance"), row.get("energy"),
                             row.get("avg_battery"), row.get("utilization"), row.get("collisions"),
                             row.get("deadlocks"), row.get("network_reliability"), row.get("throughput")])
        return Response(content=buf.getvalue(), media_type="text/csv",
                        headers={"Content-Disposition": f'attachment; filename="routara-analytics-{stamp}.csv"'})
    return Response(content=json.dumps(data, default=str), media_type="application/json",
                    headers={"Content-Disposition": f'attachment; filename="routara-analytics-{stamp}.json"'})


@app.get("/api/robots/{robot_id}/telemetry")
async def robot_telemetry(robot_id: str):
    agent = get_engine().agents.get(robot_id)
    if not agent:
        raise HTTPException(status_code=404, detail="Robot not found")
    return agent.to_dict()


@app.get("/api/experiments/comparison")
async def experiments_comparison():
    return get_engine().get_experiment_comparison()


# ---------------------------------------------------------------------------
# WebSocket
# ---------------------------------------------------------------------------
@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await manager.connect(websocket)
    try:
        # send initial state immediately
        if sim_engine:
            await websocket.send_text(json.dumps({
                "type": "simulation_state",
                "payload": sim_engine.get_state(),
                "timestamp": __import__("time").time(),
            }, default=str))
        while True:
            data = await websocket.receive_text()
            try:
                msg = json.loads(data)
            except Exception:
                msg = {"type": "ping"}
            if msg.get("type") == "ping":
                await websocket.send_text(json.dumps({"type": "pong"}))
    except WebSocketDisconnect:
        await manager.disconnect(websocket)


def uuid_hex() -> str:
    import uuid
    return uuid.uuid4().hex[:8].upper()


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("app.main:app", host="0.0.0.0", port=8000, reload=False)
