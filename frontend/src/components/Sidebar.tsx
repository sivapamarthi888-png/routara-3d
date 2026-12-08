import { NavLink, useLocation } from "react-router-dom"
import { useSimStore } from "@/store/simulation"
import { Menu, X, ChevronRight } from "lucide-react"

type Page = { id: string; label: string; icon: React.ElementType; path: string }

export default function Sidebar({ pages, active }: { pages: Page[]; active: string }) {
  const { sidebarOpen, setSidebarOpen } = useSimStore()

  return (
    <>
      <aside
        className={`fixed inset-y-0 left-0 z-30 w-64 border-r border-steel/40 transform transition-transform duration-300 ease-in-out ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        } md:relative md:translate-x-0 md:w-64 md:shadow-none md:border-r md:border-steel/40`}
      >
        <div className="flex h-full flex-col">
          <div className="flex items-center gap-3 h-14 px-5 border-b border-steel/40 bg-graphite/60">
            <div className="w-7 h-7 rounded bg-gradient-to-br from-cyan-500 to-blue-600 flex items-center justify-center text-white font-bold text-xs shadow-[0_0_12px_rgba(0,212,255,0.5)]">
              R
            </div>
            <div>
              <div className="font-bold text-sm tracking-tight text-white">ROUTARA 3D</div>
              <div className="text-[10px] text-cyan-400/70 tracking-wider uppercase">SIH26123</div>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-1">
            <div className="mx-3 mb-2 mt-2 text-[10px] font-semibold text-gray-500 uppercase tracking-wider">Navigation</div>
            {pages.map((p) => {
              const isActive = active === p.path || (p.path !== "/" && active.startsWith(p.path))
              return (
                <NavLink
                  key={p.id}
                  to={p.path}
                  className={({ isActive }) =>
                    `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-all ${
                      isActive
                        ? "bg-cyan-500/20 text-cyan-400 border-r-2 border-cyan-500 shadow-[0_0_10px_rgba(0,212,255,0.15)]"
                        : "text-gray-400 hover:bg-steel/30 hover:text-white"
                    }`
                  }
                >
                  <p.icon size={18} />
                  <span className="font-medium">{p.label}</span>
                </NavLink>
              )
            })}
          </div>

          <div className="p-4 border-t border-steel/40 space-y-2">
            <button
              onClick={() => setSidebarOpen(false)}
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm text-gray-400 hover:bg-steel/30 hover:text-white transition-colors"
            >
              <X size={18} /> Collapse
            </button>
            <div className="flex items-center gap-3 px-3 py-2">
              <div className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span className="text-xs text-emerald-400 font-medium">System Online</span>
            </div>
          </div>
        </div>
      </aside>

      {sidebarOpen && (
        <div
          className="fixed inset-0 z-20 bg-black/40 md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}
    </>
  )
}
