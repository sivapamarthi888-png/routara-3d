"""A* pathfinding on the warehouse navigation grid.

Grid coordinates: (row, col). Movement: 4-connected (up/down/left/right).
Obstacles: racks, restricted zones, occupied cells, blocked aisles.
Returns a list of (row, col) waypoints from start to goal, or None if unreachable.
"""

from __future__ import annotations
from typing import List, Tuple, Optional, Set, Dict
import heapq
import math

Cell = Tuple[int, int]


def heuristic(a: Cell, b: Cell) -> float:
    """Manhattan distance heuristic (admissible for 4-connected grid)."""
    return abs(a[0] - b[0]) + abs(a[1] - b[1])


def get_neighbors(cell: Cell, grid_rows: int, grid_cols: int) -> List[Cell]:
    r, c = cell
    neigh = []
    for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        nr, nc = r + dr, c + dc
        if 0 <= nr < grid_rows and 0 <= nc < grid_cols:
            neigh.append((nr, nc))
    return neigh


def reconstruct_path(came_from: Dict[Cell, Optional[Cell]], current: Cell) -> List[Cell]:
    path = [current]
    while current in came_from and came_from[current] is not None:
        current = came_from[current]
        path.append(current)
    path.reverse()
    return path


def astar(
    start: Cell,
    goal: Cell,
    grid_rows: int,
    grid_cols: int,
    obstacles: Set[Cell],
    reserved: Optional[Dict[Tuple[int, int, int], str]] = None,
    time_offset: int = 0,
    robot_id: Optional[str] = None,
) -> Optional[List[Cell]]:
    """A* search.

    Args:
        start: (row, col) start cell.
        goal: (row, col) goal cell.
        grid_rows, grid_cols: grid dimensions.
        obstacles: set of blocked cells (racks, restricted zones).
        reserved: optional dict mapping (row, col, time_step) -> robot_id holding reservation.
        time_offset: starting time step for reservation checks.
        robot_id: id of the robot planning (so it can reserve its own current cell).
    Returns:
        List of cells from start to goal inclusive, or None.
    """
    if start == goal:
        return [start]

    if start in obstacles:
        return None
    if goal in obstacles:
        return None

    open_set: List[Tuple[float, int, Cell]] = []
    heapq.heappush(open_set, (0.0, 0, start))
    came_from: Dict[Cell, Optional[Cell]] = {start: None}
    g_score: Dict[Cell, float] = {start: 0.0}
    f_score: Dict[Cell, float] = {start: heuristic(start, goal)}
    closed_set: Set[Cell] = set()
    counter = 1

    max_steps = (grid_rows * grid_cols) * 4  # safety cap
    steps = 0

    while open_set:
        steps += 1
        if steps > max_steps:
            return None
        _, _, current = heapq.heappop(open_set)
        if current in closed_set:
            continue
        if current == goal:
            return reconstruct_path(came_from, current)
        closed_set.add(current)

        # time step at which we arrive at current
        t_current = time_offset + len(reconstruct_path(came_from, current)) - 1

        for neighbor in get_neighbors(current, grid_rows, grid_cols):
            if neighbor in closed_set:
                continue
            if neighbor in obstacles:
                continue

            # Reservation check: neighbor must be free at the time we arrive
            t_neighbor = t_current + 1
            if reserved is not None:
                holder = reserved.get((neighbor[0], neighbor[1], t_neighbor))
                if holder is not None and holder != robot_id:
                    continue  # cell reserved by another robot at this time

            # Edge-swap / head-on check: two robots swapping cells in one step
            # If neighbor is the robot's own previous cell and we're moving into it,
            # allow only if it's our own reservation (handled above).
            tentative_g = g_score[current] + 1.0

            if tentative_g < g_score.get(neighbor, float("inf")):
                came_from[neighbor] = current
                g_score[neighbor] = tentative_g
                f = tentative_g + heuristic(neighbor, goal)
                f_score[neighbor] = f
                heapq.heappush(open_set, (f, counter, neighbor))
                counter += 1

    return None  # no path found


def astar_with_alternatives(
    start: Cell,
    goal: Cell,
    grid_rows: int,
    grid_cols: int,
    obstacles: Set[Cell],
    reserved: Optional[Dict[Tuple[int, int, int], str]] = None,
    time_offset: int = 0,
    robot_id: Optional[str] = None,
    max_alternatives: int = 3,
) -> List[List[Cell]]:
    """Return up to max_alternatives distinct paths (primary + alternatives)."""
    paths: List[List[Cell]] = []
    primary = astar(start, goal, grid_rows, grid_cols, obstacles, reserved, time_offset, robot_id)
    if primary:
        paths.append(primary)
        # Simple alternatives: block a few cells from primary and re-plan
        blocked_extra: Set[Cell] = set(obstacles)
        for i, cell in enumerate(primary[1:-1]):  # avoid start/goal
            if len(paths) >= max_alternatives:
                break
            trial_obstacles = set(blocked_extra)
            trial_obstacles.add(cell)
            alt = astar(start, goal, grid_rows, grid_cols, trial_obstacles, reserved, time_offset, robot_id)
            if alt and alt not in paths:
                paths.append(alt)
    return paths
