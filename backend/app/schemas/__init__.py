"""Pydantic schemas for API request/response validation."""

from datetime import datetime
from typing import Optional, List, Dict, Any
from pydantic import BaseModel, Field, ConfigDict


# --- Robots ---
class RobotBase(BaseModel):
    robot_id: str
    name: str = ""
    x: float = 0.0
    y: float = 0.0
    z: float = 0.0
    grid_row: int = 0
    grid_col: int = 0
    state: str = "IDLE"
    battery: float = 100.0
    speed: float = 2.0
    cargo_id: Optional[str] = None
    cargo_quantity: int = 0
    current_task_id: Optional[str] = None
    target_x: Optional[float] = None
    target_z: Optional[float] = None
    target_row: Optional[int] = None
    target_col: Optional[int] = None
    health: str = "healthy"
    communication_status: str = "online"
    last_heartbeat: Optional[datetime] = None
    distance_travelled: float = 0.0
    color: str = "#00d4ff"


class RobotOut(RobotBase):
    id: int
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


# --- Tasks ---
class TaskBase(BaseModel):
    task_id: str
    cargo_name: str
    cargo_type: str = "package"
    quantity: int = 1
    weight: float = 1.0
    priority: int = 1
    deadline: Optional[datetime] = None
    special_instructions: Optional[str] = None
    status: str = "PENDING"
    pickup_x: Optional[float] = None
    pickup_z: Optional[float] = None
    pickup_row: Optional[int] = None
    pickup_col: Optional[int] = None
    pickup_rack_id: Optional[str] = None
    pickup_level: Optional[int] = None
    destination_x: Optional[float] = None
    destination_z: Optional[float] = None
    destination_row: Optional[int] = None
    destination_col: Optional[int] = None
    destination_label: Optional[str] = None
    assigned_robot_id: Optional[str] = None
    route_distance: float = 0.0
    estimated_time: float = 0.0


class TaskOut(TaskBase):
    id: int
    created_at: Optional[datetime] = None
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


# --- Inventory ---
class InventoryItemBase(BaseModel):
    item_id: str
    name: str
    category: str = "package"
    quantity: int = 0
    available: int = 0
    rack_id: str
    level: int = 1
    x: float = 0.0
    y: float = 0.0
    z: float = 0.0
    grid_row: int = 0
    grid_col: int = 0
    weight_per_unit: float = 1.0


class InventoryItemOut(InventoryItemBase):
    id: int
    created_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


# --- Delivery Request (frontend creates) ---
class DeliveryCreate(BaseModel):
    cargo_name: str = Field(..., min_length=1)
    cargo_type: str = "package"
    quantity: int = Field(1, ge=1)
    priority: int = Field(1, ge=1, le=5)
    weight: Optional[float] = Field(1.0, ge=0)
    deadline: Optional[datetime] = None
    special_instructions: Optional[str] = None
    # Destination selection
    destination_x: Optional[float] = None
    destination_z: Optional[float] = None
    destination_row: Optional[int] = None
    destination_col: Optional[int] = None
    destination_label: Optional[str] = None  # e.g. "DELIVERY-ZONE-01"
    destination_method: str = "manual"  # manual, predefined, coordinates
    pickup_location_id: Optional[str] = None
    pickup_item_id: Optional[str] = None
    pickup_rack_id: Optional[str] = None
    # Optional explicit inventory item chosen by the operator. When omitted the
    # engine keeps its existing category/availability lookup.
    item_id: Optional[str] = None


# --- Simulation / experiment control bodies ---
# These endpoints also accept the same values as query parameters, so both
# `POST /api/simulation/speed?speed=2` and `{"speed": 2}` work.
class SimulationStartIn(BaseModel):
    mode: str = "DECENTRALIZED"


class SimulationSpeedIn(BaseModel):
    speed: float = Field(..., gt=0)


class ExperimentCreate(BaseModel):
    mode: str = "DECENTRALIZED"
    robot_count: int = Field(5, ge=1)
    task_count: int = Field(5, ge=1)



# --- Bidding ---
class Bid(BaseModel):
    robot_id: str
    task_id: str
    bid_score: float
    distance_to_pickup: float
    distance_to_delivery: float
    battery_level: float
    energy_consumption: float
    estimated_completion_time: float
    feasible: bool


# --- WebSocket message types ---
class WSMessage(BaseModel):
    type: str
    payload: Dict[str, Any]
    timestamp: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


# --- Experiment ---
class ExperimentBase(BaseModel):
    experiment_id: str
    mode: str
    status: str = "idle"
    robot_count: int = 5
    task_count: int = 0


class ExperimentOut(ExperimentBase):
    id: int
    failure_type: Optional[str] = None
    failed_component: Optional[str] = None
    detection_time_ms: Optional[float] = None
    recovery_time_ms: Optional[float] = None
    tasks_interrupted: int = 0
    tasks_recovered: int = 0
    completed_deliveries: int = 0
    throughput: float = 0.0
    avg_delivery_time: float = 0.0
    total_distance: float = 0.0
    energy_consumption: float = 0.0
    collision_events: int = 0
    deadlock_events: int = 0
    created_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


# --- Dashboard stats ---
class DashboardStats(BaseModel):
    total_robots: int
    active_robots: int
    idle_robots: int
    moving_robots: int
    delivering_robots: int
    waiting_robots: int
    charging_robots: int
    failed_robots: int
    active_tasks: int
    completed_tasks: int
    pending_tasks: int
    average_battery: float
    warehouse_traffic: str
    system_health: str
