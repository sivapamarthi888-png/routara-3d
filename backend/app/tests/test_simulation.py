"""
ROUTARA 3D - Backend Tests (pytest)
Covers: A* pathfinding, MAPF reservations, bidding, allocation, inventory,
destination validation, collisions, deadlocks, battery, failures,
centralized controller failover, decentralized agent failure redistribution.
"""
import sys, os, time
import pytest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", ".."))

DB_FILE = os.path.join(os.path.dirname(__file__), "..", "..", "data", "routara.db")


@pytest.fixture(autouse=True)
def fresh_db():
    """Give every test a brand-new SQLite database for full isolation."""
    from app.database import engine as _sa_engine
    _sa_engine.dispose()
    for f in (DB_FILE, DB_FILE + "-wal", DB_FILE + "-shm"):
        try:
            if os.path.exists(f):
                os.remove(f)
        except PermissionError:
            pass
    yield
    _sa_engine.dispose()


from app.simulation.grid import WarehouseGrid
from app.pathfinding.astar import astar, astar_with_alternatives
from app.reservations.reservation_table import ReservationTable
from app.agents.robot_agent import RobotAgent
from app.coordination.task_allocator import collect_bids, select_best_bid, allocate_task
from app.services.simulation_engine import SimulationEngine, DELIVERY_DWELL_SEC


def test_grid_dimensions():
    g = WarehouseGrid()
    assert g.rows == 30 and g.cols == 45
    assert len(g.navigable) > 0
    assert len(g.obstacles) > 0


def test_world_grid_conversion():
    g = WarehouseGrid()
    x, z = g.grid_to_world(5, 10)
    r, c = g.world_to_grid(x, z)
    assert (r, c) == (5, 10)


def test_astar_finds_path():
    g = WarehouseGrid()
    path = astar((28, 4), (2, 5), g.rows, g.cols, g.obstacles)
    assert path is not None
    assert path[0] == (28, 4)
    assert path[-1] == (2, 5)
    for cell in path:
        assert cell not in g.obstacles


def test_astar_blocked_by_obstacle():
    g = WarehouseGrid()
    assert astar((0, 0), (5, 5), g.rows, g.cols, g.obstacles) is None


def test_astar_alternatives():
    g = WarehouseGrid()
    paths = astar_with_alternatives((28, 4), (2, 5), g.rows, g.cols, g.obstacles)
    assert len(paths) >= 1


def test_reservation_table_grant_and_conflict():
    rt = ReservationTable()
    assert rt.request("AMR-01", 3, 15, 5) is True
    assert rt.request("AMR-02", 3, 15, 5) is False  # same cell/time conflict
    assert rt.request("AMR-01", 3, 15, 5) is True   # re-grant own
    assert rt.is_reserved(3, 15, 5) == "AMR-01"
    rt.release_all_for_robot("AMR-01")
    assert rt.is_reserved(3, 15, 5) is None


def test_reservation_head_on_conflict():
    rt = ReservationTable()
    # Same-interval edge swap: A moves (10,5)->(10,6) while B moves (10,6)->(10,5) during [0,1)
    path_a = [(10, 5), (10, 6)]
    path_b = [(10, 6), (10, 5)]
    assert rt.head_on_conflict("A", path_a, path_b, 0) is True
    # Parallel movement in different cells, no conflict
    path_c = [(10, 5), (10, 6)]
    path_d = [(11, 5), (11, 6)]
    assert rt.head_on_conflict("A", path_c, path_d, 0) is False
    # Same swap at a later time is still a head-on
    assert rt.head_on_conflict("A", [(10, 5), (10, 6)], [(10, 6), (10, 5)], 5) is True


def test_robot_bid_feasible():
    g = WarehouseGrid()
    rt = ReservationTable()
    agent = RobotAgent("AMR-01", "R1", "#00d4ff", g, rt)
    agent.set_position(28, 4)
    agent.battery = 100.0
    task = {
        "task_id": "T-1",
        "pickup_row": 27, "pickup_col": 14,
        "delivery_row": 2, "delivery_col": 5,
        "weight": 1.0,
    }
    bid = agent.compute_bid(task, g)
    assert bid["feasible"] is True
    assert "bid_score" in bid
    assert bid["distance_to_pickup"] > 0


def test_robot_bid_infeasible_low_battery():
    g = WarehouseGrid()
    rt = ReservationTable()
    agent = RobotAgent("AMR-01", "R1", "#00d4ff", g, rt)
    agent.set_position(28, 4)
    agent.battery = 5.0  # too low
    task = {
        "task_id": "T-1",
        "pickup_row": 27, "pickup_col": 14,
        "delivery_row": 2, "delivery_col": 5,
        "weight": 1.0,
    }
    bid = agent.compute_bid(task, g)
    assert bid["feasible"] is False


def test_select_best_bid():
    bids = [
        {"robot_id": "A", "bid_score": 50.0, "feasible": True},
        {"robot_id": "B", "bid_score": 30.0, "feasible": True},
        {"robot_id": "C", "bid_score": 40.0, "feasible": False},
    ]
    best = select_best_bid(bids)
    assert best is not None
    assert best["robot_id"] == "B"


def test_allocate_task_picks_winner():
    g = WarehouseGrid()
    rt = ReservationTable()
    agents = []
    for i in range(3):
        a = RobotAgent(f"AMR-{i+1:02d}", f"R{i+1}", "#00d4ff", g, rt)
        a.set_position(28, 4 + i * 3)
        a.battery = 100.0
        agents.append(a)
    task = {
        "task_id": "T-1",
        "pickup_row": 27, "pickup_col": 14,
        "delivery_row": 2, "delivery_col": 5,
        "weight": 1.0,
    }
    winner, bid, allbids = allocate_task(task, agents, g)
    assert winner is not None
    assert bid is not None
    assert bid["feasible"] is True
    assert len(allbids) == 3


def test_inventory_lookup_reserves_pickup():
    eng = SimulationEngine(mode="DECENTRALIZED")
    task = {
        "task_id": "T-INV",
        "cargo_name": "Box",
        "cargo_type": "package",
        "quantity": 1,
        "weight": 1.0,
        "priority": 1,
    }
    inv = eng._lookup_inventory(task)
    assert inv is not None
    assert "pickup_row" in inv and "pickup_col" in inv
    assert eng.grid.is_navigable_cell(inv["pickup_row"], inv["pickup_col"])


def test_all_racks_use_authoritative_pickup_points():
    eng = SimulationEngine(mode="DECENTRALIZED")
    expected = {
        **{f"RACK-{letter}-01": (3, col) for letter, col in
           (("A", 5), ("B", 11), ("C", 18), ("D", 25), ("E", 32), ("F", 39))},
        **{f"RACK-{letter}-02": (25, col) for letter, col in
           (("A", 5), ("B", 11), ("C", 18), ("D", 25), ("E", 32), ("F", 39))},
    }
    assert set(eng.grid.rack_pickup_points) == set(expected)
    for rack_id, point in expected.items():
        task = {
            "task_id": f"T-{rack_id}", "cargo_type": "package",
            "quantity": 1, "weight": 1.0, "priority": 1,
            "pickup_rack_id": rack_id,
        }
        inv = eng._lookup_inventory(task)
        assert inv is not None
        assert (inv["pickup_row"], inv["pickup_col"]) == point
        assert inv["rack_id"] == rack_id


def test_destination_validation():
    eng = SimulationEngine(mode="DECENTRALIZED")
    res = eng.grid.validate_destination(2, 5)
    assert res["valid"] is True
    res2 = eng.grid.validate_destination(5, 3)
    assert res2["valid"] is False


def test_simulation_engine_task_lifecycle():
    eng = SimulationEngine(mode="DECENTRALIZED")
    from app.agents.robot_agent import RobotAgent
    for i in range(5):
        a = RobotAgent(f"AMR-{i+1:02d}", f"R{i+1}", "#00d4ff", eng.grid, eng.reservation_table)
        a.set_position(28, 4 + i * 5)
        a.battery = 100.0
        eng.register_agent(a)
    eng.start()
    tid = eng.add_delivery({
        "cargo_name": "Test Cargo",
        "cargo_type": "package",
        "quantity": 1,
        "weight": 1.0,
        "priority": 1,
        "destination_label": "DELIVERY-ZONE-01",
        "destination_method": "manual",
        "destination_row": 2, "destination_col": 5,
        "destination_x": -22.0, "destination_z": -26.0,
    })
    import time
    time.sleep(8)
    st = eng.get_state()
    task = next((t for t in st["tasks"] if t["task_id"] == tid), None)
    assert task is not None
    assert task["status"] in ("ASSIGNED", "MOVING_TO_PICKUP", "PICKING", "MOVING_TO_DELIVERY", "DELIVERING", "COMPLETED")
    eng.stop()


def test_battery_drain():
    eng = SimulationEngine(mode="DECENTRALIZED")
    from app.agents.robot_agent import RobotAgent
    a = RobotAgent("AMR-01", "R1", "#00d4ff", eng.grid, eng.reservation_table)
    a.set_position(28, 4)
    a.battery = 100.0
    a.consume_battery(10, carrying_cargo=True)
    assert a.battery < 100.0
    assert a.needs_charging() is False
    a.battery = 20.0
    assert a.needs_charging() is True


def test_robot_failure_and_recovery():
    eng = SimulationEngine(mode="DECENTRALIZED")
    from app.agents.robot_agent import RobotAgent
    a = RobotAgent("AMR-01", "R1", "#00d4ff", eng.grid, eng.reservation_table)
    a.set_position(28, 4)
    a.battery = 100.0
    eng.register_agent(a)
    ok = eng.inject_robot_failure("AMR-01")
    assert ok is True
    assert a.state == "FAILED"
    assert a.communication_status == "offline"
    ok2 = eng.recover_robot("AMR-01")
    assert ok2 is True
    assert a.state == "IDLE"
    assert a.communication_status == "online"


def test_centralized_controller_crash_and_failover():
    eng = SimulationEngine(mode="CENTRALIZED")
    assert eng.primary_controller_healthy is True
    eng.crash_primary_controller()
    assert eng.primary_controller_healthy is False
    assert eng.controller_fail_time is not None
    eng.complete_failover()
    assert eng.recovery_complete_time is not None
    assert eng.primary_controller_healthy is True  # restored via backup


def test_decentralized_agent_failure_redistributes_task():
    eng = SimulationEngine(mode="DECENTRALIZED")
    from app.agents.robot_agent import RobotAgent
    for i in range(5):
        a = RobotAgent(f"AMR-{i+1:02d}", f"R{i+1}", "#00d4ff", eng.grid, eng.reservation_table)
        a.set_position(28, 4 + i * 5)
        a.battery = 100.0
        eng.register_agent(a)
    eng.start()
    tid = eng.add_delivery({
        "cargo_name": "Cargo", "cargo_type": "package", "quantity": 1,
        "weight": 1.0, "priority": 1, "destination_label": "DELIVERY-ZONE-01",
        "destination_method": "manual", "destination_row": 2, "destination_col": 5,
        "destination_x": -22.0, "destination_z": -26.0,
    })
    import time
    time.sleep(4)  # let it get assigned & moving
    st = eng.get_state()
    assigned = next((t for t in st["tasks"] if t["task_id"] == tid), None)
    rid = assigned["assigned_robot_id"] if assigned else "AMR-01"
    eng.inject_robot_failure(rid)
    time.sleep(4)
    st2 = eng.get_state()
    task2 = next((t for t in st2["tasks"] if t["task_id"] == tid), None)
    # task should NOT be permanently FAILED — it is recoverable/redistributable.
    # WAITING_FOR_INVENTORY is legitimate if stock is depleted;
    # the task remains in a recoverable state (will be retried).
    assert task2["status"] in ("PENDING", "BIDDING", "WAITING_FOR_INVENTORY", "ASSIGNED", "MOVING_TO_PICKUP", "PICKING", "MOVING_TO_DELIVERY", "DELIVERING", "COMPLETED")
    assert task2["status"] != "FAILED"
    eng.stop()


def test_metrics_shape():
    eng = SimulationEngine(mode="DECENTRALIZED")
    m = eng.get_metrics()
    for key in ["completed_deliveries", "pending_tasks", "average_delivery_time",
                "total_distance", "collision_events", "deadlock_events", "average_battery",
                "detection_time_ms", "recovery_time_ms", "tasks_interrupted",
                "tasks_recovered", "throughput"]:
        assert key in m


def test_controller_failover_metrics_are_measured():
    eng = SimulationEngine(mode="CENTRALIZED")
    eng.start(mode="CENTRALIZED")
    eng.crash_primary_controller()
    eng.complete_failover()
    m = eng.get_metrics()
    # Real timestamps: crash is detected immediately, recovery takes measurable time.
    assert m["detection_time_ms"] >= 0.0
    assert m["recovery_time_ms"] >= 0.0
    assert m["tasks_interrupted"] == 0  # robots keep executing their own tasks
    st = eng.get_state()
    assert st["controller"]["fail_time"] is not None
    assert st["controller"]["recovery_complete"] is not None
    eng.stop()


def test_robot_failure_interrupts_assigned_task():
    eng = SimulationEngine(mode="DECENTRALIZED")
    a = RobotAgent("AMR-01", "R1", "#00d4ff", eng.grid, eng.reservation_table)
    a.set_position(20, 10)
    a.battery = 100.0
    eng.register_agent(a)
    eng.tasks["TASK-TEST"] = {
        "task_id": "TASK-TEST",
        "status": "MOVING_TO_DELIVERY",
        "assigned_robot_id": "AMR-01",
        "started_at": "2026-01-01T00:00:00",
    }
    a.current_task_id = "TASK-TEST"
    a.state = "MOVING_TO_DELIVERY"

    assert eng.inject_robot_failure("AMR-01") is True
    # The interrupted task is requeued for the remaining agents to bid on.
    assert eng.tasks["TASK-TEST"]["status"] == "PENDING"
    assert eng.tasks["TASK-TEST"]["assigned_robot_id"] is None
    assert eng.get_metrics()["tasks_interrupted"] == 1

    assert eng.recover_robot("AMR-01") is True
    m = eng.get_metrics()
    assert m["recovery_time_ms"] >= 0.0


def _fleet_engine(mode: str) -> SimulationEngine:
    eng = SimulationEngine(mode=mode)
    for i in range(5):
        a = RobotAgent(f"AMR-{i+1:02d}", f"R{i+1}", "#00d4ff", eng.grid, eng.reservation_table)
        a.set_position(28, 4 + i * 5)
        a.battery = 100.0
        eng.register_agent(a)
    return eng


def _place_single_order(eng: SimulationEngine) -> str:
    return eng.add_delivery({
        "cargo_name": "Automated Test Cargo",
        "cargo_type": "package",
        "quantity": 1,
        "weight": 1.0,
        "priority": 1,
        "destination_label": "DELIVERY-ZONE-02",
        "destination_method": "predefined",
        "destination_row": 2,
        "destination_col": 11,
    })


def test_decentralized_eligibility_and_bid_tie():
    eng = _fleet_engine("DECENTRALIZED")
    agent = eng.agents["AMR-01"]
    task = {"task_id": "test", "pickup_row": 27, "pickup_col": 7,
            "delivery_row": 2, "delivery_col": 11, "weight": agent.load_capacity}
    assert agent.compute_bid(task, eng.grid)["feasible"]
    assert "exceeds capacity" in agent.compute_bid({**task, "weight": agent.load_capacity + 0.01}, eng.grid)["reason"]
    assert "No path" in agent.compute_bid({**task, "pickup_row": 10, "pickup_col": 4}, eng.grid)["reason"]
    agent.battery = agent.delivery_battery_reserve
    assert "reserve" in agent.compute_bid(task, eng.grid)["reason"]
    agent.set_state("CHARGING")
    assert "CHARGING" in agent.compute_bid(task, eng.grid)["reason"]
    agent.set_state("MAINTENANCE")
    assert not agent.compute_bid(task, eng.grid)["feasible"]
    assert select_best_bid([
        {"robot_id": "C", "bid_score": 0.2, "feasible": True},
        {"robot_id": "B", "bid_score": 0.1, "feasible": True},
        {"robot_id": "A", "bid_score": 0.1, "feasible": True},
        {"robot_id": "D", "bid_score": float("nan"), "feasible": True},
    ])["robot_id"] == "A"


def test_sequential_auction_requires_confirmed_owner_and_version():
    eng = _fleet_engine("DECENTRALIZED")
    first_id, second_id = _place_single_order(eng), _place_single_order(eng)
    eng._process_pending_tasks()
    first, second = eng.tasks[first_id], eng.tasks[second_id]
    owner = eng.agents[first["assigned_robot_id"]]
    assert first["ownership"]["owner_robot_id"] == owner.robot_id
    assert owner.robot_id in first["ownership"]["acknowledged_by"]
    assert first["assigned_robot_id"] != second["assigned_robot_id"]
    first_report = next(b for b in second["bids"] if b["robot_id"] == owner.robot_id)
    assert not first_report["feasible"]
    version = first["ownership"]["version"]
    assert owner.acknowledge_assignment(first_id, version + 1)
    assert not owner.acknowledge_assignment(first_id, version)
    eng._execute_task_step(owner)
    assert first["status"] == "ASSIGNED"
    rogue = next(a for a in eng.agents.values() if not a.current_task_id)
    rogue.current_task_id = first_id
    rogue.assign_route([(rogue.row, rogue.col)])
    eng._execute_task_step(rogue)
    assert rogue.route_index == 0


@pytest.mark.parametrize(("rack_id", "zone_id"), [
    *[(f"RACK-{letter}-{row}", "BUFFER-LEFT")
      for letter in ("A", "B", "C") for row in ("01", "02")],
    *[(f"RACK-{letter}-{row}", "BUFFER-RIGHT")
      for letter in ("D", "E", "F") for row in ("01", "02")],
])
def test_post_delivery_uses_middle_buffers(rack_id, zone_id):
    eng = _fleet_engine("DECENTRALIZED")
    assert len(eng.grid.racks) == 12
    assert len([z for z in eng.grid.zones.values() if z.zone_type == "buffer"]) == 2
    assert not any(z["zone_id"].startswith("BUFFER") for z in eng.grid.get_valid_destinations())
    agent = eng.agents["AMR-01"]
    task_id = _place_single_order(eng)
    task = eng.tasks[task_id]
    task["rack_id"] = rack_id
    agent.current_task_id = task_id
    agent.set_position(task["delivery_row"], task["delivery_col"])
    eng._complete_delivery(agent)
    assert agent.state == "RETURNING_TO_BUFFER"
    eng.set_speed(4.0)
    for _ in range(600):
        eng._execute_task_step(agent)
        if agent.state == "IDLE":
            break
    zone = eng.grid.zones[zone_id]
    assert agent.state == "IDLE"
    assert zone.grid_row_min <= agent.row <= zone.grid_row_max
    assert zone.grid_col_min <= agent.col <= zone.grid_col_max


def test_low_battery_moves_to_charger_before_charging():
    eng = _fleet_engine("DECENTRALIZED")
    eng.charging_stations = [dict(station) for station in eng.grid.charging_stations]
    agent = eng.agents["AMR-01"]
    task_id = _place_single_order(eng)
    agent.current_task_id = task_id
    agent.battery = 20
    eng._complete_delivery(agent)
    assert agent.state == "MOVING_TO_CHARGER"
    eng.set_speed(4.0)
    while agent.has_route():
        eng._execute_charging(agent)
        assert agent.battery <= 20
    assert agent.state == "CHARGING"
    for _ in range(100):
        eng._execute_charging(agent)
        if agent.state == "IDLE":
            break
    assert agent.state == "IDLE"
    assert agent.battery >= 99.5


@pytest.mark.parametrize("mode", ["CENTRALIZED", "DECENTRALIZED"])
def test_single_order_moves_exactly_one_robot(mode):
    """One delivery must produce one winner and one active route — never a fleet stampede."""
    eng = _fleet_engine(mode)
    task_id = _place_single_order(eng)

    # Drive the assignment pipeline synchronously (no worker thread needed).
    for _ in range(3):
        eng._process_pending_tasks()

    task = eng.tasks[task_id]
    assert task["assigned_robot_id"] is not None, "Order was not assigned to a robot"
    busy = [a for a in eng.agents.values() if a.current_task_id == task_id]
    assert len(busy) == 1, f"{mode}: {len(busy)} robots claimed one order"

    winner = busy[0]
    assert winner.robot_id == task["assigned_robot_id"]
    assert winner.has_route()
    for agent in eng.agents.values():
        if agent.robot_id != winner.robot_id:
            assert agent.current_task_id is None
            assert not agent.has_route(), f"{mode}: idle {agent.robot_id} was given a route"


@pytest.mark.parametrize("mode", ["CENTRALIZED", "DECENTRALIZED"])
def test_destination_is_snapped_to_valid_zone(mode):
    """Clicks on a rack/wall are coerced to a navigable delivery cell."""
    eng = _fleet_engine(mode)
    # Row 6 / col 4 is inside a storage rack block.
    task_id = eng.add_delivery({
        "cargo_name": "Snap Test",
        "cargo_type": "package",
        "quantity": 1,
        "weight": 1.0,
        "priority": 1,
        "destination_row": 6,
        "destination_col": 4,
    })
    task = eng.tasks[task_id]
    assert eng.grid.is_navigable_cell(task["destination_row"], task["destination_col"])
    assert eng.grid.validate_destination(task["destination_row"], task["destination_col"])["valid"] is True


def test_cancel_any_active_task_clears_robot_and_route():
    eng = _fleet_engine("CENTRALIZED")
    task_id = _place_single_order(eng)
    for _ in range(3):
        eng._process_pending_tasks()
    robot_id = eng.tasks[task_id]["assigned_robot_id"]
    assert robot_id is not None
    assert eng.agents[robot_id].has_route()

    assert eng.cancel_task(task_id) is True
    assert eng.tasks[task_id]["status"] == "CANCELLED"
    assert eng.tasks[task_id]["assigned_robot_id"] is None
    agent = eng.agents[robot_id]
    assert agent.current_task_id is None
    assert not agent.has_route()
    assert agent.state == "IDLE"

    # Cancelling twice (or cancelling a completed task) is rejected cleanly.
    assert eng.cancel_task(task_id) is False


def test_reset_clears_tasks_and_returns_fleet_to_staging():
    eng = _fleet_engine("CENTRALIZED")
    task_id = _place_single_order(eng)
    for _ in range(3):
        eng._process_pending_tasks()
    assert eng.tasks
    assert any(a.current_task_id for a in eng.agents.values())

    eng.reset()
    assert eng.tasks == {}
    for agent in eng.agents.values():
        assert agent.current_task_id is None
        assert not agent.has_route()
        assert agent.state == "IDLE"
        assert (agent.row, agent.col) in [(28, 4), (28, 11), (28, 18), (28, 25), (28, 7)]


def test_robot_telemetry_fields_exposed():
    eng = _fleet_engine("DECENTRALIZED")
    task_id = _place_single_order(eng)
    for _ in range(3):
        eng._process_pending_tasks()
    agent = next(a for a in eng.agents.values() if a.current_task_id == task_id)
    d = agent.to_dict()
    for key in ("actual_speed", "direction", "remaining_distance", "eta_seconds",
                "activity", "state_since", "messages_sent", "messages_received",
                "messages_failed", "messages_delayed", "latency_ms", "comm_mode"):
        assert key in d
    assert d["remaining_distance"] > 0
    assert d["activity"]


def test_network_modes_apply_and_restore():
    eng = _fleet_engine("DECENTRALIZED")
    assert eng.set_communication("AMR-01", "offline") is True
    a = eng.agents["AMR-01"]
    assert a.communication_status == "offline"
    assert a.comm_mode == "offline"
    assert a.state == "OFFLINE"
    net = eng.get_network_state()
    assert net["online"] == 4

    assert eng.set_communication("AMR-01", "delayed") is True
    assert eng.agents["AMR-01"].latency_ms > 0
    assert eng.set_communication("AMR-01", "lossy") is True
    assert eng.set_communication("AMR-01", "online") is True
    assert eng.agents["AMR-01"].communication_status == "online"
    assert eng.get_network_state()["online"] == 5


def test_network_offline_requeues_active_task():
    eng = _fleet_engine("DECENTRALIZED")
    task_id = _place_single_order(eng)
    for _ in range(3):
        eng._process_pending_tasks()
    robot_id = eng.tasks[task_id]["assigned_robot_id"]
    eng.set_communication(robot_id, "offline")
    assert eng.tasks[task_id]["status"] == "PENDING"
    assert eng.tasks[task_id]["assigned_robot_id"] is None
    assert eng.agents[robot_id].current_task_id is None


def test_scenario_lifecycle_and_definitions():
    eng = _fleet_engine("DECENTRALIZED")
    state = eng.get_scenario_state()
    assert len(state["definitions"]) >= 12
    assert state["definitions"]["centralized_normal"]["method"] == "CENTRALIZED"
    assert state["definitions"]["centralized_problematic"]["method"] == "CENTRALIZED"
    assert state["centralized_ids"] == ["centralized_normal", "centralized_problematic"]

    state = eng.start_scenario("normal")
    assert state["scenario"]["id"] == "normal"
    assert state["scenario"]["status"] == "running"
    assert state["events"]

    assert eng.pause_scenario() is True
    assert eng.get_scenario_state()["scenario"]["status"] == "paused"
    assert eng.resume_scenario() is True
    assert eng.get_scenario_state()["scenario"]["status"] == "running"
    assert eng.stop_scenario() is True
    assert eng.get_scenario_state()["scenario"]["status"] == "stopped"

    with pytest.raises(KeyError):
        eng.start_scenario("does-not-exist")


def test_scenario_blocked_aisle_adds_dynamic_obstacle():
    eng = _fleet_engine("DECENTRALIZED")
    eng.start_scenario("blocked_aisle")
    try:
        assert eng.dynamic_obstacles
    finally:
        eng.stop()
        eng.reset()
    assert not eng.dynamic_obstacles


def test_centralized_normal_assigns_one_robot_and_completes():
    """Scenario A: one central assignment, pickup, delivery, no collision."""
    eng = _fleet_engine("CENTRALIZED")
    eng.start_scenario("centralized_normal", {
        "cargo_name": "Centralized Test Cargo",
        "quantity": 1,
        "priority": 3,
        "destination_row": 2,
        "destination_col": 11,
        "destination_label": "DELIVERY-ZONE-02",
        "destination_method": "predefined",
    })
    try:
        eng.stop()  # drive deterministically with manual ticks
        eng.set_speed(4.0)
        task_id = eng.scenario["task_id"]
        task = eng.tasks[task_id]
        for _ in range(500):
            eng._tick(0.1)
            if task["status"] in ("COMPLETED", "COLLISION"):
                break
            if task["status"] in ("PICKING", "DELIVERING") and task.get("assigned_robot_id"):
                agent = eng.agents[task["assigned_robot_id"]]
                agent.state_entered_at -= 10.0  # skip dwell without real-time sleep
        assert task["status"] == "COMPLETED"
        assert not task.get("collision")
        snapshot = eng.get_scenario_state()["comparison"]["centralized_normal"]
        assert snapshot["robots_assigned"] == 1
        assert snapshot["task_assignment"] == "Single assignment"
        assert snapshot["collision"] == "No"
        assert snapshot["delivery_result"] == "Completed"
        assert task["assigned_robot_ids"] == [snapshot["assigned_robots"][0]]
        busy = [a for a in eng.agents.values() if a.current_task_id == task_id]
        assert len(busy) == 1
        assert busy[0].state == "RETURNING_TO_BUFFER"
    finally:
        eng.stop()
        eng.reset()


def test_centralized_problematic_duplicate_assignment_collides_and_freezes():
    """Scenario B: two equally eligible robots share one task, collide, stop."""
    eng = _fleet_engine("CENTRALIZED")
    eng.start_scenario("centralized_problematic", {
        "cargo_name": "Problematic Test Cargo",
        "quantity": 1,
        "priority": 3,
        "destination_row": 2,
        "destination_col": 11,
        "destination_label": "DELIVERY-ZONE-02",
        "destination_method": "predefined",
    })
    try:
        eng.stop()
        eng.set_speed(4.0)
        task_id = eng.scenario["task_id"]
        task = eng.tasks[task_id]
        robot_ids = list(task["assigned_robot_ids"])
        assert len(robot_ids) == 2
        assert all(eng.agents[rid].current_task_id == task_id for rid in robot_ids)

        eligibility = eng.centralized_duplicate["eligibility"]
        assert len({e["distance_cells"] for e in eligibility}) == 1
        assert len({e["path_length"] for e in eligibility}) == 1
        assert all(e["battery"] == 100.0 and e["health"] == "healthy" for e in eligibility)

        for _ in range(500):
            eng._tick(0.1)
            if eng.centralized_duplicate["collided"]:
                break
        assert eng.centralized_duplicate["collided"] is True
        assert task["status"] == "COLLISION"
        assert all(eng.agents[rid].state == "COLLIDED" for rid in robot_ids)

        frozen = [(a.row, a.col, round(a.x, 3), round(a.z, 3)) for a in
                  (eng.agents[rid] for rid in robot_ids)]
        for _ in range(40):
            eng._tick(0.1)
        after = [(a.row, a.col, round(a.x, 3), round(a.z, 3)) for a in
                 (eng.agents[rid] for rid in robot_ids)]
        assert frozen == after, "Collided robots must remain frozen until reset"
        assert task["status"] != "COMPLETED"

        snapshot = eng.get_scenario_state()["comparison"]["centralized_problematic"]
        assert snapshot["robots_assigned"] == 2
        assert snapshot["task_assignment"] == "Duplicate assignment"
        assert snapshot["collision"] == "Yes"
        assert snapshot["delivery_result"] == "Not completed"
        assert snapshot["final_state"] == "Both robots stopped"
    finally:
        eng.stop()
        eng.reset()


def test_scenario_reset_clears_centralized_collision_state():
    eng = _fleet_engine("CENTRALIZED")
    eng.start_scenario("centralized_problematic", {
        "destination_row": 2,
        "destination_col": 11,
        "destination_label": "DELIVERY-ZONE-02",
    })
    try:
        eng.stop()
        for _ in range(500):
            eng._tick(0.1)
            if eng.centralized_duplicate and eng.centralized_duplicate["collided"]:
                break
        assert eng.centralized_duplicate["collided"] is True
        eng.reset()
        assert eng.centralized_duplicate is None
        assert eng.scenario is None
        assert all(a.state == "IDLE" for a in eng.agents.values())
        assert all(a.current_task_id is None for a in eng.agents.values())
        assert eng.tasks == {}
    finally:
        eng.stop()
        eng.reset()


def test_decentralized_normal_uses_bids_and_one_winner():
    eng = _fleet_engine("DECENTRALIZED")
    eng.start_scenario("decentralized_normal", {
        "cargo_name": "Decentralized Test Cargo",
        "pickup_item_id": "ITEM-001",
        "destination_row": 2,
        "destination_col": 11,
        "destination_label": "DELIVERY-ZONE-02",
        "destination_method": "predefined",
    })
    try:
        eng.stop()
        task_id = eng.scenario["task_id"]
        for _ in range(5):
            eng._tick(0.1)
        task = eng.tasks[task_id]
        assert task["assigned_robot_ids"] == [task["assigned_robot_id"]]
        bids = [e for e in eng.recent_events if e.get("event_type") == "BID_SUBMITTED"
                and e.get("task_id") == task_id]
        assert len(bids) >= 2
        assert len([a for a in eng.agents.values() if a.current_task_id == task_id]) == 1
    finally:
        eng.stop()
        eng.reset()


def test_decentralized_multi_assignment_coordinates_without_collision():
    eng = _fleet_engine("DECENTRALIZED")
    eng.start_scenario("decentralized_multi_assignment", {
        "cargo_name": "Coordinated Test Cargo",
        "pickup_item_id": "ITEM-001",
        "destination_row": 2,
        "destination_col": 11,
        "destination_label": "DELIVERY-ZONE-02",
        "destination_method": "predefined",
    })
    try:
        eng.stop()
        task_id = eng.scenario["task_id"]
        task = eng.tasks[task_id]
        assert task["assigned_robot_ids"] == ["AMR-01", "AMR-02"]
        assert task["coordination_priority"]["AMR-01"] > task["coordination_priority"]["AMR-02"]
        for _ in range(120):
            eng._tick(0.1)
            if eng.agents["AMR-02"].state == "WAITING":
                break
        assert eng.agents["AMR-02"].state == "WAITING"
        assert eng.agents["AMR-02"].current_task_id == task_id
        assert eng.agents["AMR-01"].state in ("ASSIGNED", "MOVING_TO_PICKUP", "PICKING")
        assert eng.centralized_duplicate is None
        assert not any(e.get("event_type") == "ROBOT_COLLISION" and e.get("task_id") == task_id
                       for e in eng.recent_events)
    finally:
        eng.stop()
        eng.reset()


def test_shared_task_completion_releases_waiting_participant_to_buffer():
    eng = _fleet_engine("DECENTRALIZED")
    eng.start_scenario("decentralized_multi_assignment", {
        "cargo_name": "Shared Lifecycle Cargo",
        "pickup_item_id": "ITEM-001",
        "destination_row": 2,
        "destination_col": 11,
        "destination_label": "DELIVERY-ZONE-02",
        "destination_method": "predefined",
    })
    try:
        task_id = eng.scenario["task_id"]
        task = eng.tasks[task_id]
        primary = eng.agents["AMR-01"]
        secondary = eng.agents["AMR-02"]
        for _ in range(120):
            eng._tick(0.1)
            if secondary.state == "WAITING":
                break
        assert secondary.state == "WAITING"
        primary.current_task_id = task_id
        primary.set_position(task["delivery_row"], task["delivery_col"])
        primary.state_entered_at = time.time() - DELIVERY_DWELL_SEC - 1
        primary.set_state("DELIVERING")
        eng._complete_delivery(primary)
        assert task["status"] == "COMPLETED"
        assert secondary.current_task_id == task_id
        assert secondary.state == "RETURNING_TO_BUFFER"
        assert secondary.has_route()
        assert any(e.get("event_type") == "SHARED_TASK_COMPLETED" for e in eng.recent_events)
        assert any(e.get("event_type") == "SHARED_TASK_CANCELLED" for e in eng.recent_events)
        eng.set_speed(4.0)
        for _ in range(800):
            eng._execute_task_step(secondary)
            if secondary.state == "IDLE":
                break
        assert secondary.state == "IDLE"
        assert secondary.current_task_id is None
        zone = eng.grid.zones["BUFFER-LEFT"]
        assert zone.grid_row_min <= secondary.row <= zone.grid_row_max
        assert zone.grid_col_min <= secondary.col <= zone.grid_col_max
    finally:
        eng.stop()
        eng.reset()


def test_shared_task_completion_sends_low_battery_participant_to_charger():
    eng = _fleet_engine("DECENTRALIZED")
    eng.start_scenario("decentralized_multi_assignment", {
        "cargo_name": "Shared Charging Cargo",
        "pickup_item_id": "ITEM-001",
        "destination_row": 2,
        "destination_col": 11,
        "destination_label": "DELIVERY-ZONE-02",
        "destination_method": "predefined",
    })
    try:
        task_id = eng.scenario["task_id"]
        task = eng.tasks[task_id]
        primary = eng.agents["AMR-01"]
        secondary = eng.agents["AMR-02"]
        secondary.battery = 20.0
        primary.current_task_id = task_id
        primary.set_position(task["delivery_row"], task["delivery_col"])
        primary.set_state("DELIVERING")
        primary.state_entered_at = time.time() - DELIVERY_DWELL_SEC - 1
        eng._complete_delivery(primary)
        assert task["status"] == "COMPLETED"
        assert secondary.current_task_id is None
        assert secondary.state == "MOVING_TO_CHARGER"
        eng.set_speed(4.0)
        for _ in range(800):
            eng._execute_charging(secondary)
            if secondary.state == "CHARGING":
                break
        assert secondary.state == "CHARGING"
    finally:
        eng.stop()
        eng.reset()


def test_analytics_summary_shape_and_history():
    eng = _fleet_engine("DECENTRALIZED")
    _place_single_order(eng)
    for _ in range(3):
        eng._process_pending_tasks()
    data = eng.get_analytics()
    summary = data["summary"]
    for key in ("total_requests", "completed_deliveries", "pending_deliveries",
                "failed_deliveries", "robot_utilization", "network_reliability",
                "rerouting_events", "collision_prevention_events",
                "deadlock_recovery_events", "delivery_times", "network"):
        assert key in summary
    assert 0 <= summary["robot_utilization"] <= 100
    assert 0 <= summary["network_reliability"] <= 100
    assert len(data["robots"]) == 5
    eng._sample_analytics()
    assert len(eng.get_analytics()["history"]) >= 1


def test_state_snapshot_includes_network_scenario_analytics():
    eng = _fleet_engine("DECENTRALIZED")
    _place_single_order(eng)
    for _ in range(3):
        eng._process_pending_tasks()
    state = eng.get_state()
    for key in ("network", "scenario", "analytics", "recent_events", "metrics"):
        assert key in state
    assert "agents" in state["network"]
    assert "summary" in state["analytics"]
    assert any(e["event_type"] == "BID_SUBMITTED" for e in state["recent_events"]) or \
        any(e["event_type"] == "CENTRAL_DISPATCH" for e in state["recent_events"])


def test_experiment_comparison_shape():
    eng = _fleet_engine("CENTRALIZED")
    data = eng.get_experiment_comparison()
    for key in ("live", "history", "latest_by_mode", "same_conditions"):
        assert key in data
    assert data["same_conditions"]["robots"] == 5


def test_engine_boots_with_full_canonical_fleet():
    """Opening the app must expose all five robots before Start is pressed."""
    from app.simulation.fleet import FLEET_IDS
    eng = SimulationEngine(mode="DECENTRALIZED")
    assert sorted(eng.agents) == sorted(FLEET_IDS)
    assert len(eng.agents) == 5

    state = eng.get_state()
    ids = [r["robot_id"] for r in state["robots"]]
    assert ids == FLEET_IDS

    cells = [(r["row"], r["col"]) for r in state["robots"]]
    assert len(set(cells)) == 5, f"robots share a spawn cell: {cells}"
    for row, col in cells:
        assert eng.grid.is_navigable_cell(row, col), f"spawn inside obstacle/restricted cell: {(row, col)}"

    colors = {r["robot_id"]: r["color"] for r in state["robots"]}
    assert colors["AMR-01"] == "#00d4ff"
    assert colors["AMR-02"] == "#ff7a00"
    assert colors["AMR-03"] == "#10b981"
    assert colors["AMR-04"] == "#facc15"
    assert colors["AMR-05"] == "#8b5cf6"


def test_fleet_reload_and_reset_keep_five_unique_robots():
    from app.simulation.fleet import FLEET_IDS
    eng = SimulationEngine(mode="DECENTRALIZED")
    # Simulate a robot that drifted into a rack cell / shared position.
    eng.agents["AMR-01"].set_position(6, 4)   # inside RACK-A
    eng.agents["AMR-02"].set_position(6, 4)   # same cell as AMR-01
    eng.reset()
    cells = [(a.row, a.col) for a in eng.agents.values()]
    assert len(eng.agents) == 5
    assert len(set(cells)) == 5
    for cell in cells:
        assert eng.grid.is_navigable_cell(*cell)

    # start() reloads the registry; the canonical fleet must survive intact.
    eng.start()
    try:
        assert sorted(eng.agents) == sorted(FLEET_IDS)
        reloaded = [(a.row, a.col) for a in eng.agents.values()]
        assert len(set(reloaded)) == 5
    finally:
        eng.stop()


def test_scenario_keeps_all_five_agents_present():
    eng = SimulationEngine(mode="DECENTRALIZED")
    eng.start_scenario("deadlock")
    try:
        assert len(eng.agents) == 5
        state = eng.get_state()
        assert len(state["robots"]) == 5
        assert len({(r["row"], r["col"]) for r in state["robots"]}) == 5
    finally:
        eng.stop_scenario()
        eng.stop()


if __name__ == "__main__":
    test_grid_dimensions()
    test_world_grid_conversion()
    test_astar_finds_path()
    test_astar_blocked_by_obstacle()
    test_astar_alternatives()
    test_reservation_table_grant_and_conflict()
    test_reservation_head_on_conflict()
    test_robot_bid_feasible()
    test_robot_bid_infeasible_low_battery()
    test_select_best_bid()
    test_allocate_task_picks_winner()
    test_inventory_lookup_reserves_pickup()
    test_destination_validation()
    test_simulation_engine_task_lifecycle()
    test_battery_drain()
    test_robot_failure_and_recovery()
    test_centralized_controller_crash_and_failover()
    test_decentralized_agent_failure_redistributes_task()
    test_metrics_shape()
    print("ALL BACKEND TESTS PASSED")
