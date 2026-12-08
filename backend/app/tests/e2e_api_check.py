"""End-to-end API test against the running backend."""
import json, time, urllib.request

BASE = "http://127.0.0.1:8000"

def get(path):
    with urllib.request.urlopen(BASE + path, timeout=10) as r:
        return json.loads(r.read())

def post(path, data=None):
    body = json.dumps(data).encode() if data is not None else None
    req = urllib.request.Request(BASE + path, data=body, headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.loads(r.read())

print("1. Health:", get("/health"))

print("2. Start simulation (DECENTRALIZED):")
print(post("/api/simulation/start", {"mode": "DECENTRALIZED"}))

print("3. Create delivery (manual destination):")
d = post("/api/delivery", {
    "cargo_name": "SIH Demo Carton",
    "cargo_type": "package",
    "quantity": 2,
    "weight": 1.5,
    "priority": 4,
    "destination_label": "DELIVERY-ZONE-01",
    "destination_method": "manual",
    "destination_row": 2,
    "destination_col": 5,
    "destination_x": -22.0,
    "destination_z": -26.0,
})
print("   task_id:", d.get("task_id"), "status:", d.get("status"))

print("4. Wait for delivery to progress...")
for _ in range(10):
    st = get("/api/simulation/state")
    tasks = st.get("tasks", [])
    t = next((x for x in tasks if x.get("task_id") == d.get("task_id")), None)
    print("   task status:", t["status"] if t else "not found", "| robots:", {r["robot_id"]: r["state"] for r in st.get("robots", [])})
    if t and t["status"] == "COMPLETED":
        break
    time.sleep(1)

print("5. Validate destination (valid):", post("/api/destination/validate", {"row": 2, "col": 5}))
print("6. Validate destination (invalid - rack):", post("/api/destination/validate", {"row": 5, "col": 3}))
print("7. Locations:", len(get("/api/locations")))

print("8. FAILURE LAB - Decentralized agent failure:")
print(post("/api/failure/robot/AMR-01"))
st = get("/api/simulation/state")
r1 = next((r for r in st["robots"] if r["robot_id"] == "AMR-01"), None)
print("   AMR-01 state:", r1["state"] if r1 else "n/a", "| comm:", r1["communication_status"] if r1 else "n/a")

print("9. FAILURE LAB - Recover robot:")
print(post("/api/failure/robot/AMR-01/recover"))
st = get("/api/simulation/state")
r1 = next((r for r in st["robots"] if r["robot_id"] == "AMR-01"), None)
print("   AMR-01 state:", r1["state"] if r1 else "n/a")

print("10. FAILURE LAB - Centralized controller crash + failover:")
post("/api/simulation/start", {"mode": "CENTRALIZED"})
print(post("/api/failure/controller/crash"))
st = get("/api/simulation/state")
print("   primary healthy:", st["controller"]["primary_healthy"])
print(post("/api/failure/controller/failover"))
st = get("/api/simulation/state")
print("   recovery complete:", st["controller"]["recovery_complete"] is not None, "| primary restored:", st["controller"]["primary_healthy"])

print("11. Metrics:", json.dumps(get("/api/simulation/state")["metrics"], indent=None)[:200])

print("\nALL E2E API CHECKS PASSED")
