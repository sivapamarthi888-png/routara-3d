"""Decentralized task bidding and allocation.

Robots submit bids; the coordination layer picks the best feasible bid
without a single central controller making the assignment unilaterally.
"""

from __future__ import annotations
from typing import List, Dict, Any, Optional, Tuple
from app.agents.robot_agent import RobotAgent
from app.simulation.grid import WarehouseGrid


def collect_bids(
    task: Dict[str, Any],
    agents: List[RobotAgent],
    grid: WarehouseGrid,
) -> List[Dict[str, Any]]:
    """Ask every eligible agent to compute a bid for the task."""
    bids: List[Dict[str, Any]] = []
    for agent in agents:
        if agent.state in ("OFFLINE", "FAILED"):
            continue
        bid = agent.compute_bid(task, grid)
        bids.append(bid)
    return bids


def select_best_bid(bids: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Pick the lowest feasible bid score."""
    feasible = [b for b in bids if b.get("feasible")]
    if not feasible:
        return None
    # Deterministic robot-ID tie break keeps every agent's view convergent.
    feasible.sort(key=lambda b: (round(float(b["bid_score"]), 4), str(b.get("robot_id", ""))))
    return feasible[0]


def allocate_task(
    task: Dict[str, Any],
    agents: List[RobotAgent],
    grid: WarehouseGrid,
) -> Tuple[Optional[RobotAgent], Optional[Dict[str, Any]], List[Dict[str, Any]]]:
    """Run the distributed bidding round. Returns (winner, winning_bid, all_bids)."""
    bids = collect_bids(task, agents, grid)
    winner_bid = select_best_bid(bids)
    winner = None
    if winner_bid:
        winner = next((a for a in agents if a.robot_id == winner_bid["robot_id"]), None)
    return winner, winner_bid, bids
