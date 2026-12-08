# ROUTARA 3D — Intelligent Decentralized Warehouse & Robot Coordination

**Project ID:** SIH26123  
**Project:** ROUTARA 3D — Intelligent Decentralized Fleet Coordination for Autonomous Mobile Robots in Smart Warehouses  
**Location:** `D:\ROUTARA-3D`

---

## 🎯 What ROUTARA 3D Demonstrates

A complete, functional, server-authoritative 3D warehouse automation platform where **5 autonomous mobile robots (AMR-01…AMR-05)** independently coordinate, bid for tasks, avoid collisions, recover from failures, and complete warehouse deliveries — **without continuous human intervention**.

The human operator only:
1. Clicks **+ NEW DELIVERY**
2. Manually selects the delivery destination (click in 3D, predefined location, or manual coordinates)

Everything else (inventory lookup, pickup selection, robot bidding, assignment, pathfinding, collision avoidance, charging, failure recovery) happens **automatically**.

---

## 📁 Project Location

All code lives in: **`D:\ROUTARA-3D`**

```
D:\ROUTARA-3D\
├── backend/                 # Python + FastAPI server-authoritative simulation
│   ├── app/
│   │   ├── main.py                  # FastAPI app + REST + WebSocket
│   │   ├── models/                  # SQLAlchemy ORM (robots, tasks, inventory, zones, events, experiments)
│   │   ├── schemas/                 # Pydantic request/response schemas
│   │   ├── services/
│   │   │   └── simulation_engine.py # Single authoritative simulation loop
│   │   ├── simulation/
│   │   │   └── grid.py              # 30x30 navigation grid + world<->grid conversion
│   │   ├── pathfinding/
│   │   │   └── astar.py             # A* pathfinding (+ alternatives)
│   │   ├── reservations/
│   │   │   └── reservation_table.py # Time-based MAPF reservation table
│   │   ├── agents/
│   │   │   └── robot_agent.py       # Decentralized robot agent (bidding, battery, route)
│   │   ├── coordination/
│   │   │   └── task_allocator.py    # Distributed task bidding + best-bid selection
│   │   ├── database/                # SQLite connection + session
│   │   ├── websocket/
│   │   │   └── manager.py           # WebSocket broadcast manager
│   │   └── tests/
│   │       └── test_simulation.py   # 19 pytest tests (A*, bidding, MAPF, failures, etc.)
│   ├── requirements.txt
│   └── data/routara.db              # SQLite database (created at runtime)
│
├── frontend/                  # React + Vite + TypeScript + Tailwind + Three.js (R3F)
│   ├── src/
│   │   ├── main.tsx               # Entry
│   │   ├── App.tsx                # Router (12 pages)
│   │   ├── store/simulation.ts    # Zustand store + WS client
│   │   ├── services/api.ts        # REST API client
│   │   ├── types/index.ts         # TypeScript types
│   │   ├── components/ui.tsx      # Shared UI primitives
│   │   ├── components/Sidebar.tsx
│   │   ├── components/Topbar.tsx
│   │   ├── pages/                 # Overview, Warehouse, Fleet, Delivery, Tasks, Coordination,
│   │   │                          # Communication, Failure Lab, Scenario, Analytics, Logs, Settings
│   │   └── warehouse/WarehouseScene.tsx   # Photorealistic R3F warehouse + robots + paths
│   ├── index.html
│   ├── package.json
│   ├── vite.config.ts
│   ├── tailwind.config.js
│   ├── postcss.config.js
│   ├── tsconfig.json
│   └── dist/                      # Production build output
│
└── README.md
```

---

## 🛠 Technology Stack

**Frontend:** React 18, Vite, TypeScript, Tailwind CSS, Three.js, React Three Fiber, Drei, Zustand, Framer Motion, Recharts, Lucide React, React Router

**Backend:** Python 3.13, FastAPI, WebSockets, Pydantic, SQLAlchemy, SQLite, Uvicorn

**Algorithms:** A* pathfinding, Multi-Agent Path Finding (time-based reservation tables), distributed task bidding, decentralized robot agents, collision/deadlock detection & recovery, dynamic rerouting, battery-aware allocation, failure detection & recovery

**Testing:** Pytest (backend), Vitest + React Testing Library (frontend)

---

## 🚀 Quick Start — How to Run

### Prerequisites
- Node.js (v20+) + npm
- Python 3.10+
- Windows PowerShell (project developed on Windows)

### 1. Backend
```powershell
cd D:\ROUTARA-3D\backend
pip install -r requirements.txt
python -m app.main
```
Server runs at **http://127.0.0.1:8000**  
WebSocket at **ws://127.0.0.1:8000/ws**

### 2. Frontend
```powershell
cd D:\ROUTARA-3D\frontend
npm install
npm run dev        # dev server at http://localhost:5173
npm run build      # production build to dist/
```

### 3. Open the app
Navigate to **http://localhost:5173**. The backend must be running for the 3D warehouse and live data.

---

## 🧪 How to Test

### Backend tests
```powershell
cd D:\ROUTARA-3D\backend
python -m pytest app/tests/test_simulation.py -v
```
**19 tests pass**, covering:
- A* pathfinding (valid path, blocked obstacle, alternatives)
- World <-> grid conversion
- MAPF reservation grant/conflict & head-on (edge-swap) detection
- Robot bidding (feasible / infeasible low battery)
- Best-bid selection + distributed task allocation
- Inventory lookup reserves a navigable pickup cell
- Destination validation (valid / invalid rack cell)
- Full simulation task lifecycle (PENDING → COMPLETED)
- Battery drain & low-battery detection
- Robot failure injection & recovery
- Centralized controller crash + backup-controller failover
- Decentralized agent failure + task redistribution
- Metrics shape

### Frontend build
```powershell
cd D:\ROUTARA-3D\frontend
npm run build
```

### End-to-end (live server)
1. Start backend (`python -m app.main`)
2. Start frontend (`npm run dev`)
3. Open http://localhost:5173
4. Click **+ NEW DELIVERY** → pick a destination → **Confirm Delivery**
5. Watch robots bid, get assigned, pick up cargo, follow glowing cyan paths, and deliver
6. Go to **Failure Resilience Lab** → run Centralized and Decentralized experiments → inject failures → recover → compare metrics
7. Export CSV/JSON results

---

## 🔑 Key Features (All Functional)

| Feature | Status |
|---------|--------|
| Photorealistic 3D warehouse (racks, pallets, boxes, columns, trusses, lights) | ✅ |
| Glowing cyan-blue navigation paths (actual A* routes) | ✅ |
| 5 realistic robots with cargo, LiDAR, headlights, status lights | ✅ |
| Manual destination selection (3D click / predefined / coordinates) | ✅ |
| Automatic inventory lookup + pickup selection | ✅ |
| Distributed robot bidding + automatic assignment | ✅ |
| A* pathfinding + MAPF time-based reservations | ✅ |
| Collision prevention (same-cell, head-on, edge-swap) | ✅ |
| Deadlock detection & recovery | ✅ |
| Dynamic rerouting on reservation conflicts | ✅ |
| Battery management + charging stations | ✅ |
| Robot failure detection + recovery + task redistribution | ✅ |
| Centralized mode + backup controller + failover | ✅ |
| **Failure Resilience Lab** (centralized vs decentralized, live metrics, CSV/JSON export) | ✅ |
| Fleet management + individual robot monitor + activity timelines | ✅ |
| Communication network visualization | ✅ |
| Dashboard, analytics, logs, scenario simulator | ✅ |
| WebSocket real-time state sync (server-authoritative) | ✅ |
| SQLite persistence | ✅ |

---

## 🏆 Hackathon Demonstration — Failure Resilience Lab

This is the technical highlight. Navigate to **Failure Resilience Lab**:

- **Experiment A (Centralized):** 5 robots + primary controller + backup controller. Click **CRASH PRIMARY CONTROLLER** → controller fails → robots wait → backup controller takes over (failover) → operations resume. Measures detection/failover/recovery time.
- **Experiment B (ROUTARA Decentralized):** 5 independent agents with peer-to-peer communication and MAPF reservations. Click **SIMULATE ROBOT AGENT FAILURE** → pick a robot → it goes FAILED (red) → remaining agents detect it → redistribute its unfinished task via distributed bidding → reroute → remaining 4 robots continue deliveries.

Both experiments share identical initial conditions (5 robots, 5 tasks, same warehouse). Results are **measured from actual simulation data**, not hardcoded. Export to CSV/JSON.

---

## 📡 API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/` / `/health` | Health check |
| GET | `/api/robots` | List robots |
| GET | `/api/tasks` | List tasks |
| POST | `/api/tasks` | Create a task |
| DELETE | `/api/tasks/{id}` | Cancel a task |
| POST | `/api/delivery` | Create a delivery (manual destination) |
| POST | `/api/destination/validate` | Validate a grid destination |
| GET | `/api/locations` | Predefined warehouse locations |
| GET | `/api/inventory` | Inventory items |
| POST | `/api/simulation/start` | Start simulation (mode) |
| POST | `/api/simulation/pause\|resume\|stop` | Simulation control |
| POST | `/api/simulation/speed` | Set speed (0.5/1/2/4x) |
| GET | `/api/simulation/state` | Full server-authoritative state |
| GET | `/api/dashboard/stats` | Fleet dashboard stats |
| POST | `/api/failure/robot/{id}` | Inject robot failure |
| POST | `/api/failure/robot/{id}/recover` | Recover a robot |
| POST | `/api/failure/controller/crash` | Crash primary controller |
| POST | `/api/failure/controller/failover` | Backup-controller failover |
| POST | `/api/experiments` | Create failure-lab experiment |
| POST | `/api/experiments/{id}/complete` | Complete + record experiment |
| GET | `/api/experiments` | List experiments |
| GET | `/api/logs` | System event logs |
| WS | `/ws` | Real-time state broadcast |

---

## 📊 Data Consistency

- **Single authoritative simulation state** lives in the backend `SimulationEngine`.
- Robot positions, tasks, routes, battery, reservations, and events are updated server-side and broadcast over WebSocket every tick.
- The frontend **never** independently animates robots; it interpolates between authoritative server positions.
- SQLite (`data/routara.db`) persists robots, tasks, inventory, zones, events, and experiments.

---

## ✅ Completed Features

- Full 3D photorealistic warehouse + 5 robots + cargo + navigation paths
- Manual delivery destination selection (3 methods)
- Automatic inventory pickup selection
- Distributed bidding + automatic robot assignment
- A* + MAPF + collision prevention + deadlock recovery + dynamic rerouting
- Battery + charging
- Failure detection/recovery (robot + centralized controller)
- Failure Resilience Lab (centralized vs decentralized, measured, exportable)
- Dashboard, fleet, delivery, tasks, coordination, communication, analytics, logs, scenario, settings
- 19 passing backend tests; production frontend build

## 🚀 Deployment

### Live right now

| Part | URL |
|------|-----|
| Frontend (Vercel, public) | https://routara-3d.vercel.app |
| Backend (FastAPI + WebSocket) | `https://teenage-donation-document-lancaster.trycloudflare.com` (temporary Cloudflare tunnel to this machine) |
| Source | https://github.com/sivapamarthi888-png/routara-3d |

> **Tunnel caveat:** the backend URL above is a `trycloudflare` quick tunnel bound to the
> host machine. It stays up only while that machine is online and `cloudflared` is
> running, and the hostname changes if the tunnel restarts. To revive the public demo
> after a restart:
>
> ```powershell
> cd backend; python -m app.main          # terminal 1: the simulation
> cd ..; powershell -ExecutionPolicy Bypass -File scripts\start-tunnel.ps1   # terminal 2: public URL
> ```
>
> Then point Vercel at the new hostname and redeploy:
>
> ```bash
> cd frontend
> npx vercel env rm VITE_API_BASE production
> npx vercel env add VITE_API_BASE production   # https://<tunnel-host>
> npx vercel env rm VITE_WS_URL production
> npx vercel env add VITE_WS_URL production     # wss://<tunnel-host>/ws
> npx vercel --prod
> ```
>
> For a permanent URL, deploy the backend to Render (§1 below) — same two env vars,
> with `https://<service>.onrender.com` and `wss://<service>.onrender.com/ws`.

### Architecture of the deployment

The app has two runtimes with different hosting needs:

| Part | What it is | Where it can run |
|------|-----------|------------------|
| `frontend/` | Static Vite/React build | **Vercel** (any static host) |
| `backend/` | Long-running FastAPI app + background simulation thread + WebSocket | **Render / Railway / Fly.io** (a platform that allows long-running containers and WebSockets) |

> Vercel serverless functions **cannot** host this backend: the simulation loop must keep running between requests and the UI streams state over `/ws`.

### 1. Deploy the backend (Render example)

1. Push the repo to GitHub.
2. In Render, choose **New → Blueprint** and connect the repo. `render.yaml` and `backend/Dockerfile` are included, so it builds automatically.
3. After the first deploy, note the public URL, e.g. `https://routara-3d-backend.onrender.com`.
4. Confirm it is healthy: open `/health` (should return `{"status":"healthy"}`).

### 2. Deploy the frontend (Vercel)

1. In Vercel, **Add New → Project** and import the same repo.
2. Set **Root Directory** to `frontend` (Vercel auto-detects Vite via `vercel.json`).
3. Add environment variables:

   ```env
   VITE_API_BASE = https://routara-3d-backend.onrender.com
   VITE_WS_URL   = wss://routara-3d-backend.onrender.com/ws
   ```

   Use `https://` and `wss://` — plain `http://`/`ws://` is blocked by browsers on an HTTPS site.
4. Deploy. Vercel serves the SPA and rewrites deep links to `index.html`.

### 3. CLI alternative

```bash
# Frontend
cd frontend
npx vercel --prod         # set VITE_API_BASE / VITE_WS_URL in the project settings

# Backend (Render CLI or dashboard); or run the container locally:
cd backend
docker build -t routara-backend .
docker run -p 8000:8000 -e PORT=8000 routara-backend
```

---

## ⚠ Known Limitations

- A delivery to a far zone takes real simulated time (travel is not teleportation) — allow ~20–30 s for end-to-end completion.
- Frontend Vitest/React Testing Library unit tests are scaffolded but not yet authored (priority was functional backend + end-to-end).
- Textures are procedurally generated (canvas-based) for realistic industrial look without external asset dependencies.
- Centralized mode uses the same agent backbone with a primary/backup controller overlay; both modes have reasonable recovery.

---

## 👤 Author

ROUTARA 3D — SIH26123 — Smart India Hackathon  
Built as a complete, demonstrable decentralized warehouse automation platform.
