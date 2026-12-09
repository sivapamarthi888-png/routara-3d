"""One-off maintenance: restore inventory availability to full stock.

Earlier builds over-deducted stock because the inventory lookup merged its
`quantity` (available units) into the task's `quantity` (units ordered). That is
fixed; this script repairs the demo database rows written by the old code.
"""
from app.database import SessionLocal
from app.models import InventoryItem

db = SessionLocal()
try:
    items = db.query(InventoryItem).all()
    for item in items:
        item.available = item.quantity
    db.commit()
    print(f"restocked {len(items)} inventory items")
finally:
    db.close()
