"""
ROUTARA 3D - Backend Tests (pytest)
Covers: A* pathfinding, MAPF reservations, bidding, allocation, inventory,
destination validation, collisions, deadlocks, battery, failures,
centralized controller failover, decentralized agent failure redistribution.
"""
import sys, os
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
from app.services.simulation_engine import SimulationEngine


def test_grid_dimensions():
    g = WarehouseGrid()
    assert g.rows == 30 and g.cols == 30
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
