import * as React from "react"
import { cn } from "cn"

const MIN = 25
const MAX = 75
const clamp = (n: number) => Math.min(MAX, Math.max(MIN, n))

/**
 * Two panes side by side with a divider that can be dragged, or moved with the arrow keys; double-click evens them out.
 * The width is remembered. On narrow screens one pane shows at a time, chosen by `showRight`.
 */
export function Split({ left, right, showRight, storageKey = "clearspec.split", initial = 40 }: {
  left: React.ReactNode
  right: React.ReactNode
  showRight: boolean
  /** Where this view remembers its width, and the left pane's share (percent) before it has been dragged. */
  storageKey?: string
  initial?: number
}) {
  const box = React.useRef<HTMLDivElement>(null)
  const [width, setWidth] = React.useState(() => clamp(Number(localStorage.getItem(storageKey)) || initial))
  const [dragging, setDragging] = React.useState(false)
  const set = (n: number) => { const next = clamp(n); setWidth(next); localStorage.setItem(storageKey, String(Math.round(next))) }
  const open = Boolean(right)

  return (
    <div ref={box} className={cn("flex min-h-0 min-w-0 flex-1", dragging && "cursor-col-resize select-none [&_iframe]:pointer-events-none")}>
      <section
        style={{ "--split": `${width}%` } as React.CSSProperties}
        className={cn("min-h-0 min-w-0 flex-1 flex-col", open && "lg:grow-0 lg:basis-(--split)", open && showRight ? "hidden lg:flex" : "flex")}
      >
        {left}
      </section>
      {open && (
        <>
          <div
            role="separator" tabIndex={0} aria-orientation="vertical" aria-label="Resize the split view"
            aria-valuenow={Math.round(width)} aria-valuemin={MIN} aria-valuemax={MAX}
            title="Drag to resize. Double-click to even out."
            className="split-handle group hidden w-2 shrink-0 cursor-col-resize touch-none justify-center rounded-full lg:flex"
            onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setDragging(true) }}
            onPointerMove={(e) => {
              if (!dragging || !box.current) return
              const r = box.current.getBoundingClientRect()
              set((100 * (e.clientX - r.left)) / r.width)
            }}
            onLostPointerCapture={() => setDragging(false)}
            onDoubleClick={() => set(50)}
            onKeyDown={(e) => {
              if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return
              // Keeps the arrows from also moving between questions.
              e.preventDefault(); e.stopPropagation()
              set(width + (e.key === "ArrowLeft" ? -5 : 5))
            }}
          >
            <span aria-hidden="true" className={cn("split-line h-full w-px transition-colors group-hover:w-0.5 group-hover:bg-primary", dragging ? "w-0.5 bg-primary" : "bg-border")} />
          </div>
          <section className={cn("min-h-0 min-w-0 flex-1 flex-col lg:min-w-72", showRight ? "flex" : "hidden lg:flex")}>{right}</section>
        </>
      )}
    </div>
  )
}
