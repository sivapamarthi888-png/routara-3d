"""Warehouse navigation grid and layout definition.

45 x 30 cells. Each cell represents a navigable floor position.
3D world coordinates <-> grid cell conversion is handled here.

Layout design (rows x cols = 30 x 45):
  - Perimeter walls at row 0, row 29, col 0, col 29.
  - Four rack blocks separated by clear vertical aisles.
  - One horizontal cross-aisle across the middle.
  - Front staging area (rows 27-28) where robots wait / charge.
  - Delivery zones in the back aisle (row 2) and front staging.
  - Restricted zones (high voltage) kept off the aisles.
"""

from __future__ import annotations
from typing import Set, List, Tuple, Dict, Optional
from dataclasses import dataclass


@dataclass
class ZoneDef:
    zone_id: str
    zone_type: str  # pickup | delivery | restricted | charging | loading
    label: str
    x: float
    z: float
    width: float = 4.0
    depth: float = 4.0
    grid_row_min: int = 0
    grid_row_max: int = 0
    grid_col_min: int = 0
    grid_col_max: int = 0
    is_navigable: bool = True


@dataclass
class RackDef:
    rack_id: str
    x: float
    z: float
    width: float
    depth: float
    levels: int = 4
    grid_row_min: int = 0
    grid_row_max: int = 0
    grid_col_min: int = 0
    grid_col_max: int = 0


class WarehouseGrid:
    def __init__(self, rows: int = 30, cols: int = 45, cell_size: float = 2.0):
        self.rows = rows
        self.cols = cols
        self.cell_size = cell_size
        # World origin so grid maps to a centered warehouse.
        self.origin_x = -((cols * cell_size) / 2.0)
        self.origin_z = -((rows * cell_size) / 2.0)

        self.obstacles: Set[Tuple[int, int]] = set()
        self.restricted: Set[Tuple[int, int]] = set()
        self.navigable: Set[Tuple[int, int]] = set()
        self.zones: Dict[str, ZoneDef] = {}
        self.racks: List[RackDef] = []
        self.charging_stations: List[Dict] = []
        self.delivery_zones: List[Dict] = []
        self.pickup_zones: List[Dict] = []

        self._build_default_layout()

    # ---------------- coordinate conversion ----------------
    def world_to_grid(self, x: float, z: float) -> Tuple[int, int]:
        import math
        row = int(math.floor((z - self.origin_z) / self.cell_size))
        col = int(math.floor((x - self.origin_x) / self.cell_size))
        row = max(0, min(self.rows - 1, row))
        col = max(0, min(self.cols - 1, col))
        return (row, col)

    def grid_to_world(self, row: int, col: int) -> Tuple[float, float]:
        x = self.origin_x + col * self.cell_size + self.cell_size / 2.0
        z = self.origin_z + row * self.cell_size + self.cell_size / 2.0
        return (x, z)

    def is_navigable_cell(self, row: int, col: int) -> bool:
        if not (0 <= row < self.rows and 0 <= col < self.cols):
            return False
        if (row, col) in self.obstacles:
            return False
        if (row, col) in self.restricted:
            return False
        return True

    def rack_pickup(self, rack_id: str) -> Dict[str, object]:
        """Return the canonical aisle interaction point for a rack."""
        if rack_id not in self.rack_pickup_points:
            raise KeyError(f"Unknown rack {rack_id}")
        row, col = self.rack_pickup_points[rack_id]
        x, z = self.grid_to_world(row, col)
        return {"rack_id": rack_id, "row": row, "col": col, "x": x, "z": z}

    # ---------------- layout helpers ----------------
    def _add_rack(self, rack: RackDef) -> None:
        self.racks.append(rack)
        for r in range(rack.grid_row_min, rack.grid_row_max + 1):
            for c in range(rack.grid_col_min, rack.grid_col_max + 1):
                if 0 <= r < self.rows and 0 <= c < self.cols:
                    self.obstacles.add((r, c))

    def _add_zone(self, zone: ZoneDef) -> None:
        self.zones[zone.zone_id] = zone
        for r in range(zone.grid_row_min, zone.grid_row_max + 1):
            for c in range(zone.grid_col_min, zone.grid_col_max + 1):
                if 0 <= r < self.rows and 0 <= c < self.cols:
                    if not zone.is_navigable:
                        self.restricted.add((r, c))
                    else:
                        self.navigable.add((r, c))

    # ---------------- layout building ----------------
    def _build_default_layout(self) -> None:
        rows, cols = self.rows, self.cols

        # Perimeter walls
        for c in range(cols):
            self.obstacles.add((0, c))
            self.obstacles.add((rows - 1, c))
        for r in range(rows):
            self.obstacles.add((r, 0))
            self.obstacles.add((r, cols - 1))

        # Six vertical rack blocks, separated by two-column aisles.
        rack_blocks = [
            ("RACK-A", 2, 6),   # cols 2-6
            ("RACK-B", 9, 13),  # cols 9-13
            ("RACK-C", 16, 20), # cols 16-20
            ("RACK-D", 23, 27), # cols 23-27
            ("RACK-E", 30, 34), # cols 30-34
            ("RACK-F", 37, 41), # cols 37-41
        ]
        for block_id, c0, c1 in rack_blocks:
            # each block has a front half (rows 4-12) and back half (rows 16-24)
            # with a gap at rows 13-15 forming a horizontal cross-aisle
            self._add_rack(RackDef(f"{block_id}-01", 0.0, 0.0, 5.0, 10.0, 4, 4, 12, c0, c1))
            self._add_rack(RackDef(f"{block_id}-02", 0.0, 0.0, 5.0, 10.0, 4, 16, 24, c0, c1))

        # Canonical aisle interaction point for every rack. These points are
        # shared by inventory, API task creation, bidding, routing and UI
        # telemetry; they are never inferred from an item/index position.
        rack_centres = (("A", 5), ("B", 11), ("C", 18), ("D", 25), ("E", 32), ("F", 39))
        self.rack_pickup_points: Dict[str, Tuple[int, int]] = {
            f"RACK-{letter}-01": (3, col) for letter, col in rack_centres
        }
        self.rack_pickup_points.update({
            f"RACK-{letter}-02": (25, col) for letter, col in rack_centres
        })

        # Interior steel support columns in aisles (sparse)
        for r in range(6, 24, 6):
            for c in (7, 14, 21, 28, 35):
                if (r, c) not in self.obstacles:
                    self.obstacles.add((r, c))

        # --- Zones ---
        # Front staging / pickup zone (row 26-28, aisles)
        self._add_zone(ZoneDef("PICKUP-ZONE", "pickup", "Pickup / Staging", 0.0, 26.0, 16.0, 6.0,
                               26, 28, 2, 27, is_navigable=True))

        # Charging zone (front center)
        self._add_zone(ZoneDef("CHARGING-ZONE", "charging", "Charging Zone", 0.0, -1.0, 6.0, 4.0,
                               13, 14, 21, 22, is_navigable=True))

        # Delivery zones in the back aisle (row 2), one per rack block aisle
        self._add_zone(ZoneDef("DELIVERY-ZONE-01", "delivery", "Delivery Zone 01", -22.0, -26.0, 6.0, 4.0,
                               2, 2, 4, 6, is_navigable=True))
        self._add_zone(ZoneDef("DELIVERY-ZONE-02", "delivery", "Delivery Zone 02", -6.0, -26.0, 6.0, 4.0,
                               2, 2, 10, 12, is_navigable=True))
        self._add_zone(ZoneDef("DELIVERY-ZONE-03", "delivery", "Delivery Zone 03", 10.0, -26.0, 6.0, 4.0,
                               2, 2, 17, 19, is_navigable=True))
        self._add_zone(ZoneDef("DELIVERY-ZONE-04", "delivery", "Delivery Zone 04", 26.0, -26.0, 6.0, 4.0,
                               2, 2, 24, 26, is_navigable=True))

        # Packing & dispatch zones (front-left / front-right staging)
        self._add_zone(ZoneDef("PACKING-ZONE", "pickup", "Packing Zone", -26.0, 24.0, 8.0, 6.0,
                               26, 28, 2, 7, is_navigable=True))
        self._add_zone(ZoneDef("DISPATCH-ZONE", "delivery", "Dispatch Zone", 26.0, 24.0, 8.0, 6.0,
                               26, 28, 23, 28, is_navigable=True))

        # Buffer zones at the far left/right. Robots wait here after delivery.
        self._add_zone(ZoneDef("BUFFER-LEFT", "buffer", "Left Buffer", -41.0, -1.0, 4.0, 6.0,
                               13, 15, 1, 2, is_navigable=True))
        self._add_zone(ZoneDef("BUFFER-RIGHT", "buffer", "Right Buffer", 41.0, -1.0, 4.0, 6.0,
                               13, 15, 42, 43, is_navigable=True))

        # Restricted zone (high voltage) - off the aisles
        self._add_zone(ZoneDef("RESTRICTED-HV", "restricted", "Restricted - High Voltage", -38.0, -30.0, 6.0, 6.0,
                               2, 4, 2, 4, is_navigable=False))

        # Charging station coordinates (world + grid)
        self.charging_stations = [
            {"station_id": "CS-01", "x": 0.0, "z": -1.0, "grid_row": 13, "grid_col": 21},
            {"station_id": "CS-02", "x": 2.0, "z": -1.0, "grid_row": 13, "grid_col": 22},
        ]

        # Delivery zone destination list (valid unloading locations) - world coords
        # These are the exact centres of the navigable grid cells, so clicking a
        # zone marker in the 3D scene always resolves back to the same (row, col).
        self.delivery_zones = [
            {"zone_id": "DELIVERY-ZONE-01", "x": -34.0, "z": -25.0, "row": 2, "col": 5, "label": "DELIVERY-ZONE-01"},
            {"zone_id": "DELIVERY-ZONE-02", "x": -22.0, "z": -25.0, "row": 2, "col": 11, "label": "DELIVERY-ZONE-02"},
            {"zone_id": "DELIVERY-ZONE-03", "x": -8.0, "z": -25.0, "row": 2, "col": 18, "label": "DELIVERY-ZONE-03"},
            {"zone_id": "DELIVERY-ZONE-04", "x": 6.0, "z": -25.0, "row": 2, "col": 25, "label": "DELIVERY-ZONE-04"},
        ]

        # Pickup zones
        self.pickup_zones = [
            {"zone_id": "PICKUP-ZONE", "x": 0.0, "z": 26.0, "row": 27, "col": 14, "label": "PICKUP-ZONE"},
            {"zone_id": "PACKING-ZONE", "x": -26.0, "z": 24.0, "row": 27, "col": 4, "label": "PACKING-ZONE"},
        ]
        self.dispatch_zone = {"zone_id": "DISPATCH-ZONE", "x": 0.0, "z": 25.0, "row": 27, "col": 25, "label": "DISPATCH-ZONE"}
        self.dispatch_zone["x"], self.dispatch_zone["z"] = self.grid_to_world(27, 25)
        for location in self.delivery_zones + self.pickup_zones:
            location["x"], location["z"] = self.grid_to_world(location["row"], location["col"])

        # All non-obstacle interior cells are navigable
        for r in range(1, rows - 1):
            for c in range(1, cols - 1):
                if (r, c) not in self.obstacles and (r, c) not in self.restricted:
                    self.navigable.add((r, c))

    def get_valid_destinations(self) -> List[Dict]:
        return [*self.delivery_zones, self.dispatch_zone]

    def validate_destination(self, row: int, col: int) -> Dict:
        """Validate whether a grid cell is a legal delivery destination."""
        valid = self.is_navigable_cell(row, col)
        reason = ""
        if not valid:
            if (row, col) in self.obstacles:
                reason = "Location inside storage rack or wall"
            elif (row, col) in self.restricted:
                reason = "Location inside restricted zone"
            else:
                reason = "Out of bounds"
        else:
            # Must be within 2 cells of a delivery zone
            in_zone = False
            for z in self.delivery_zones:
                if abs(row - z["row"]) <= 2 and abs(col - z["col"]) <= 2:
                    in_zone = True
                    break
            if not in_zone:
                valid = False
                reason = "Not a permitted unloading location"
        return {"valid": valid, "row": row, "col": col, "reason": reason}
