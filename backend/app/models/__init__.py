"""SQLAlchemy ORM models - single source of truth for persisted simulation state."""

from sqlalchemy import Column, Integer, String, Float, Boolean, DateTime, ForeignKey, Text, Enum
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
import enum
from app.database import Base


class RobotState(str, enum.Enum):
    IDLE = "IDLE"
    BIDDING = "BIDDING"
    ASSIGNED = "ASSIGNED"
    MOVING_TO_PICKUP = "MOVING_TO_PICKUP"
    PICKING = "PICKING"
    MOVING_TO_DELIVERY = "MOVING_TO_DELIVERY"
    DELIVERING = "DELIVERING"
    WAITING = "WAITING"
    REROUTING = "REROUTING"
    CHARGING = "CHARGING"
    FAILED = "FAILED"
    OFFLINE = "OFFLINE"


class TaskStatus(str, enum.Enum):
    PENDING = "PENDING"
    WAITING_FOR_INVENTORY = "WAITING_FOR_INVENTORY"
    BIDDING = "BIDDING"
    ASSIGNED = "ASSIGNED"
    MOVING_TO_PICKUP = "MOVING_TO_PICKUP"
    PICKING = "PICKING"
    MOVING_TO_DELIVERY = "MOVING_TO_DELIVERY"
    DELIVERING = "DELIVERING"
    COMPLETED = "COMPLETED"
    CANCELLED = "CANCELLED"
    FAILED = "FAILED"


class ExperimentMode(str, enum.Enum):
    CENTRALIZED = "CENTRALIZED"
    DECENTRALIZED = "DECENTRALIZED"


class Robot(Base):
    __tablename__ = "robots"

    id = Column(Integer, primary_key=True, index=True)
    robot_id = Column(String, unique=True, index=True, nullable=False)
    name = Column(String, default="")
    x = Column(Float, default=0.0)
    y = Column(Float, default=0.0)
    z = Column(Float, default=0.0)
    grid_row = Column(Integer, default=0)
    grid_col = Column(Integer, default=0)
    state = Column(Enum(RobotState), default=RobotState.IDLE)
    battery = Column(Float, default=100.0)
    speed = Column(Float, default=2.0)
    cargo_id = Column(Integer, nullable=True)
    cargo_quantity = Column(Integer, default=0)
    current_task_id = Column(Integer, ForeignKey("tasks.id", ondelete="SET NULL"), nullable=True)
    target_x = Column(Float, nullable=True)
    target_z = Column(Float, nullable=True)
    target_row = Column(Integer, nullable=True)
    target_col = Column(Integer, nullable=True)
    charging_station_id = Column(Integer, nullable=True)
    health = Column(String, default="healthy")
    communication_status = Column(String, default="online")
    last_heartbeat = Column(DateTime(timezone=True), server_default=func.now())
    distance_travelled = Column(Float, default=0.0)
    color = Column(String, default="#00d4ff")
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    current_task = relationship("Task", foreign_keys=[current_task_id], backref="assigned_robot", uselist=False)


class Task(Base):
    __tablename__ = "tasks"

    id = Column(Integer, primary_key=True, index=True)
    task_id = Column(String, unique=True, index=True, nullable=False)
    cargo_name = Column(String, nullable=False)
    cargo_type = Column(String, default="package")
    quantity = Column(Integer, default=1)
    weight = Column(Float, default=1.0)
    priority = Column(Integer, default=1)
    deadline = Column(DateTime(timezone=True), nullable=True)
    special_instructions = Column(Text, nullable=True)
    status = Column(Enum(TaskStatus), default=TaskStatus.PENDING)
    pickup_x = Column(Float, nullable=True)
    pickup_z = Column(Float, nullable=True)
    pickup_row = Column(Integer, nullable=True)
    pickup_col = Column(Integer, nullable=True)
    pickup_rack_id = Column(String, nullable=True)
    pickup_level = Column(Integer, nullable=True)
    destination_x = Column(Float, nullable=True)
    destination_z = Column(Float, nullable=True)
    destination_row = Column(Integer, nullable=True)
    destination_col = Column(Integer, nullable=True)
    destination_label = Column(String, nullable=True)
    assigned_robot_id = Column(Integer, ForeignKey("robots.id", ondelete="SET NULL"), nullable=True)
    route = Column(Text, nullable=True)  # JSON string of waypoints
    route_distance = Column(Float, default=0.0)
    estimated_time = Column(Float, default=0.0)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    started_at = Column(DateTime(timezone=True), nullable=True)
    completed_at = Column(DateTime(timezone=True), nullable=True)


class InventoryItem(Base):
    __tablename__ = "inventory"

    id = Column(Integer, primary_key=True, index=True)
    item_id = Column(String, unique=True, index=True, nullable=False)
    name = Column(String, nullable=False)
    category = Column(String, default="package")
    quantity = Column(Integer, default=0)
    available = Column(Integer, default=0)
    rack_id = Column(String, nullable=False)
    level = Column(Integer, default=1)
    x = Column(Float, default=0.0)
    y = Column(Float, default=0.0)
    z = Column(Float, default=0.0)
    grid_row = Column(Integer, default=0)
    grid_col = Column(Integer, default=0)
    weight_per_unit = Column(Float, default=1.0)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class ChargingStation(Base):
    __tablename__ = "charging_stations"

    id = Column(Integer, primary_key=True, index=True)
    station_id = Column(String, unique=True, index=True, nullable=False)
    x = Column(Float, default=0.0)
    z = Column(Float, default=0.0)
    grid_row = Column(Integer, default=0)
    grid_col = Column(Integer, default=0)
    is_occupied = Column(Boolean, default=False)
    occupied_by_robot_id = Column(Integer, nullable=True)


class Zone(Base):
    __tablename__ = "zones"

    id = Column(Integer, primary_key=True, index=True)
    zone_id = Column(String, unique=True, index=True, nullable=False)
    zone_type = Column(String, nullable=False)  # pickup, delivery, restricted, charging, loading
    label = Column(String, nullable=False)
    x = Column(Float, default=0.0)
    z = Column(Float, default=0.0)
    width = Column(Float, default=4.0)
    depth = Column(Float, default=4.0)
    grid_row_min = Column(Integer, default=0)
    grid_row_max = Column(Integer, default=0)
    grid_col_min = Column(Integer, default=0)
    grid_col_max = Column(Integer, default=0)
    is_navigable = Column(Boolean, default=True)


class EventLog(Base):
    __tablename__ = "event_logs"

    id = Column(Integer, primary_key=True, index=True)
    timestamp = Column(DateTime(timezone=True), server_default=func.now())
    event_type = Column(String, nullable=False)
    robot_id = Column(String, nullable=True)
    task_id = Column(String, nullable=True)
    severity = Column(String, default="info")
    description = Column(Text, nullable=False)
    data = Column(Text, nullable=True)  # JSON


class Experiment(Base):
    __tablename__ = "experiments"

    id = Column(Integer, primary_key=True, index=True)
    experiment_id = Column(String, unique=True, index=True, nullable=False)
    mode = Column(Enum(ExperimentMode), nullable=False)
    status = Column(String, default="idle")  # idle, running, paused, completed, failed
    robot_count = Column(Integer, default=5)
    task_count = Column(Integer, default=0)
    failure_type = Column(String, nullable=True)
    failed_component = Column(String, nullable=True)
    detection_time_ms = Column(Float, nullable=True)
    recovery_time_ms = Column(Float, nullable=True)
    tasks_interrupted = Column(Integer, default=0)
    tasks_recovered = Column(Integer, default=0)
    completed_deliveries = Column(Integer, default=0)
    throughput = Column(Float, default=0.0)
    avg_delivery_time = Column(Float, default=0.0)
    total_distance = Column(Float, default=0.0)
    energy_consumption = Column(Float, default=0.0)
    collision_events = Column(Integer, default=0)
    deadlock_events = Column(Integer, default=0)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    completed_at = Column(DateTime(timezone=True), nullable=True)
    metrics = Column(Text, nullable=True)  # JSON


class Reservation(Base):
    __tablename__ = "reservations"

    id = Column(Integer, primary_key=True, index=True)
    robot_id = Column(String, nullable=False, index=True)
    cell_row = Column(Integer, nullable=False)
    cell_col = Column(Integer, nullable=False)
    time_step = Column(Integer, nullable=False)
    task_id = Column(String, nullable=True)
    expires_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (
        {"sqlite_autoincrement": True},
    )

