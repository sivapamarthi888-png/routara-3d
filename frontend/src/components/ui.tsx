import * as React from "react"

export function Panel({ children, className = "", onClick }: { children?: React.ReactNode; className?: string; onClick?: () => void }) {
  return (
    <div onClick={onClick} className={`bg-graphite-light border border-steel/40 rounded-xl shadow-lg ${className}`}>{children}</div>
  )
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 mb-3">
      <div className="w-px h-3 bg-cyan-500" />
      <span className="text-xs font-bold text-gray-400 uppercase tracking-wider">{children}</span>
    </div>
  )
}

export function Divider({ label }: { label?: string }) {
  return (
    <div className="relative my-3">
      <div className="border-t border-steel/30" />
      {label && (
        <span className="absolute -top-2.5 left-3 bg-graphite-light px-2 text-[10px] font-semibold text-gray-500 uppercase">
          {label}
        </span>
      )}
    </div>
  )
}

export function Badge({ className = "", children }: { className?: string; children?: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border ${className}`}>
      {children}
    </span>
  )
}

export function StatCard({ title, value, sub, color = "cyan", trend }: { title: string; value: React.ReactNode; sub?: string; color?: "cyan" | "emerald" | "amber" | "rose"; trend?: "up" | "down" }) {
  const colors: Record<string, string> = {
    cyan: "border-cyan-500/40 bg-cyan-500/5 text-cyan-400",
    emerald: "border-emerald-500/40 bg-emerald-500/5 text-emerald-400",
    amber: "border-amber-500/40 bg-amber-500/5 text-amber-400",
    rose: "border-rose-600/40 bg-rose-600/5 text-rose-400",
  }
  return (
    <div className={`p-4 rounded-xl border border-steel/40 bg-black/30 ${colors[color]}`}>
      <div className="flex justify-between items-start mb-1">
        <span className="text-xs text-gray-500">{title}</span>
        {trend && (
          <span className={`text-[10px] font-bold ${trend === "up" ? "text-emerald-400" : "text-rose-400"}`}>
            {trend === "up" ? "▲" : "▼"}
          </span>
        )}
      </div>
      <div className="text-2xl font-bold">{value}</div>
      {sub && <div className="text-xs text-gray-500 mt-1">{sub}</div>}
    </div>
  )
}

export function InputField({ value, onChange, type = "text", className = "", min, max }: { value: string | number; onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => void; type?: string; className?: string; min?: string | number; max?: string | number }) {
  return (
    <input
      type={type}
      min={min}
      max={max}
      value={value == null ? "" : value}
      onChange={onChange as any}
      className={`w-full bg-graphite/60 border border-steel/50 rounded-lg px-3 py-2 text-sm text-gray-100 focus:outline-none focus:border-cyan-500 focus:ring-1 focus:ring-cyan-500 transition-colors ${className}`}
    />
  )
}

export type BtnVariant = "primary" | "ghost" | "danger" | "success"
export type BtnSize = "small" | "medium"

export function Btn({
  children,
  onClick,
  variant = "primary",
  size = "medium",
  disabled = false,
  full = false,
  icon,
  className = "",
}: {
  children?: React.ReactNode
  onClick?: () => void
  variant?: BtnVariant
  size?: BtnSize
  disabled?: boolean
  full?: boolean
  icon?: React.ReactNode
  className?: string
}) {
  const base = "inline-flex items-center justify-center gap-2 rounded-lg text-sm font-medium transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed"
  const styles: Record<BtnVariant, string> = {
    primary: "bg-cyan-500 text-graphite hover:bg-cyan-400 shadow-[0_0_15px_rgba(0,212,255,0.35)]",
    ghost: "bg-steel/30 text-gray-300 hover:bg-steel/50 hover:text-white border border-steel/40",
    danger: "bg-rose-600 text-white hover:bg-rose-500 shadow-[0_0_15px_rgba(239,68,68,0.35)]",
    success: "bg-emerald-500 text-white hover:bg-emerald-400",
  }
  const sz = size === "small" ? "px-2.5 py-1.5 text-xs" : "px-4 py-2"
  return (
    <button onClick={onClick} disabled={disabled} className={`${base} ${styles[variant]} ${sz} ${className}`} style={full ? { width: "100%" } : undefined}>
      {icon && <span>{icon}</span>}
      {children}
    </button>
  )
}

export function StatRow({ label, value, color = "gray" }: { label: string; value: React.ReactNode; color?: string }) {
  const c: Record<string, string> = { gray: "text-gray-400", cyan: "text-cyan-400", emerald: "text-emerald-400", amber: "text-amber-400", rose: "text-rose-400", purple: "text-purple-400" }
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[10px] text-gray-500 uppercase tracking-wider">{label}</span>
      <span className={`text-sm font-semibold ${c[color]}`}>{value}</span>
    </div>
  )
}
