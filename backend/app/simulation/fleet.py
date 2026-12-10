"""Canonical fleet registry for the five ROUTARA AMRs.

This module is the single source of truth for robot identity, colour and home
staging cell. The database seed, the in-memory agents and the REST snapshot all
derive from it so the fleet can never silently shrink to a subset of robots.

The home cells are in the front staging aisles (row 28) and are verified at
runtime: if a cell is an obstacle / restricted / already taken, the nearest free
navigable cell is used instead. That keeps every spawn legal and unique even if
the warehouse layout changes later.
"""

from __future__ import annotations

from typing import Dict, List, Tuple

from app.simulation.grid import WarehouseGrid

Cell = Tuple[int, int]


# robot_id, display name, identity colour, canonical home cell (row, col)
FLEET_SPEC: List[Dict[str, object]] = [
    {
        "robot_id": "AMR-01",
        "name": "Autonomous Mobile Robot 1",
        "color": "#00d4ff",  # Electric Blue
        "home": (28, 4),
    },
    {
        "robot_id": "AMR-02",
        "name": "Autonomous Mobile Robot 2",
        "color": "#ff7a00",  # Safety Orange
        "home": (28, 11),
    },
    {
        "robot_id": "AMR-03",
        "name": "Autonomous Mobile Robot 3",
        "color": "#10b981",  # Emerald Green
        "home": (28, 18),
    },
    {
        "robot_id": "AMR-04",
        "name": "Autonomous Mobile Robot 4",
        "color": "#facc15",  # Industrial Yellow
        "home": (28, 25),
    },
    {
        "robot_id": "AMR-05",
        "name": "Autonomous Mobile Robot 5",
        "color": "#8b5cf6",  # Violet
        "home": (28, 7),
    },
]

FLEET_IDS: List[str] = [str(spec["robot_id"]) for spec in FLEET_SPEC]
FLEET_BY_ID: Dict[str, Dict[str, object]] = {str(spec["robot_id"]): spec for spec in FLEET_SPEC}


def canonical_color(robot_id: str) -> str:
    spec = FLEET_BY_ID.get(robot_id)
    return str(spec["color"]) if spec else "#00d4ff"


def canonical_name(robot_id: str) -> str:
    spec = FLEET_BY_ID.get(robot_id)
    return str(spec["name"]) if spec else robot_id


def safe_home_cells(grid: WarehouseGrid) -> Dict[str, Cell]:
    """Return one unique, navigable staging cell per canonical robot.

    Canonical homes are used when legal; otherwise the nearest free navigable
    cell (Manhattan rings) is chosen. The result is always five distinct cells
    that are not obstacles or restricted zones.
    """
    taken: set[Cell] = set()
    result: Dict[str, Cell] = {}

    def nearest_free(preferred: Cell) -> Cell:
        pr, pc = preferred
        candidates = []
        max_radius = max(grid.rows, grid.cols)
        for radius in range(0, max_radius + 1):
            for dr in range(-radius, radius + 1):
                for dc in range(-radius, radius + 1):
                    if max(abs(dr), abs(dc)) != radius:
                        continue
                    r, c = pr + dr, pc + dc
                    if not (0 <= r < grid.rows and 0 <= c < grid.cols):
                        continue
                    if (r, c) in taken:
                        continue
                    if grid.is_navigable_cell(r, c):
                        candidates.append((abs(dr) + abs(dc), r, c))
            if candidates:
                candidates.sort()
                _, r, c = candidates[0]
                return (r, c)
        # Extremely defensive fallback: first navigable cell in the grid.
        for r in range(grid.rows):
            for c in range(grid.cols):
                if (r, c) not in taken and grid.is_navigable_cell(r, c):
                    return (r, c)
        return preferred

    for spec in FLEET_SPEC:
        robot_id = str(spec["robot_id"])
        preferred: Cell = spec["home"]  # type: ignore[assignment]
        if preferred in taken or not grid.is_navigable_cell(*preferred):
            preferred = nearest_free(preferred)
        taken.add(preferred)
        result[robot_id] = preferred
    return result
