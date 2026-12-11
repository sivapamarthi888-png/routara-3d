"""Time-based reservation table for Multi-Agent Path Finding (MAPF).

Robots reserve (row, col, time_step) cells along their planned route.
Prevents same-cell, head-on, and edge-swap conflicts between agents.
"""

from __future__ import annotations
from typing import Dict, Set, Tuple, Optional
from datetime import datetime, timedelta, timezone
import threading

Cell = Tuple[int, int]
ReservationKey = Tuple[int, int, int]  # (row, col, time_step)


class ReservationTable:
    def __init__(self, horizon: int = 200):
        self._reservations: Dict[ReservationKey, str] = {}  # key -> robot_id
        self._horizon = horizon
        self._lock = threading.RLock()

    def request(
        self,
        robot_id: str,
        row: int,
        col: int,
        time_step: int,
        task_id: Optional[str] = None,
    ) -> bool:
        """Try to reserve a cell at a time step. Returns True if granted."""
        with self._lock:
            key = (row, col, time_step)
            holder = self._reservations.get(key)
            if holder is None:
                self._reservations[key] = robot_id
                return True
            if holder == robot_id:
                return True  # re-reserving own cell is fine
            return False  # conflict

    def release(self, robot_id: str, row: int, col: int, time_step: int) -> None:
        with self._lock:
            key = (row, col, time_step)
            if self._reservations.get(key) == robot_id:
                del self._reservations[key]

    def release_all_for_robot(self, robot_id: str) -> int:
        """Release every reservation held by robot_id. Returns count released."""
        with self._lock:
            keys = [k for k, v in self._reservations.items() if v == robot_id]
            for k in keys:
                del self._reservations[k]
            return len(keys)

    def get_robot_reservations(self, robot_id: str) -> Set[ReservationKey]:
        """Return a snapshot used by bid scoring; callers cannot mutate the table."""
        with self._lock:
            return {key for key, holder in self._reservations.items() if holder == robot_id}

    def is_reserved(self, row: int, col: int, time_step: int) -> Optional[str]:
        """Return holding robot_id or None."""
        with self._lock:
            return self._reservations.get((row, col, time_step))

    def check_path_conflicts(
        self,
        robot_id: str,
        path: List[Tuple[int, int]],
        start_time: int,
    ) -> List[Tuple[int, int, int]]:
        """Return list of (row, col, time_step) cells on path that are reserved by others."""
        conflicts = []
        with self._lock:
            for i, (r, c) in enumerate(path):
                t = start_time + i
                holder = self._reservations.get((r, c, t))
                if holder is not None and holder != robot_id:
                    conflicts.append((r, c, t))
        return conflicts

    def reserve_path(
        self,
        robot_id: str,
        path: List[Tuple[int, int]],
        start_time: int,
    ) -> bool:
        """Reserve every cell of path. Returns False if any cell unavailable."""
        # First pass: check availability
        for i, (r, c) in enumerate(path):
            t = start_time + i
            if not self.request(robot_id, r, c, t):
                # rollback what we've reserved so far
                for j in range(i):
                    rr, cc = path[j]
                    self.release(robot_id, rr, cc, start_time + j)
                return False
        return True

    def head_on_conflict(
        self,
        robot_id: str,
        path_a: List[Tuple[int, int]],
        path_b: List[Tuple[int, int]],
        start_time: int,
    ) -> bool:
        """Detect if two robots traverse the same edge in opposite directions
        during the same time interval (edge-swap / head-on conflict)."""
        for i in range(len(path_a) - 1):
            a_from = path_a[i]
            a_to = path_a[i + 1]
            t_a = start_time + i
            for j in range(len(path_b) - 1):
                b_from = path_b[j]
                b_to = path_b[j + 1]
                t_b = start_time + j
                if t_a != t_b:
                    continue
                # A moves a_from->a_to while B moves b_from->b_to during [t, t+1)
                if a_from == b_to and a_to == b_from:
                    return True
        return False

    def clear_expired(self, before_time: int) -> None:
        with self._lock:
            keys = [k for k in self._reservations if k[2] < before_time]
            for k in keys:
                del self._reservations[k]

    def snapshot(self) -> Dict[str, List[List[int]]]:
        """Serializable snapshot: robot_id -> [[row,col,t], ...]."""
        with self._lock:
            out: Dict[str, List[List[int]]] = {}
            for (r, c, t), rid in self._reservations.items():
                out.setdefault(rid, []).append([r, c, t])
            return out
