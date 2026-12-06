import { cn } from "cn"

/** The clearspec mark: two lines of a spec and the tick that says it is clear. The favicon in index.html draws the same. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={cn("size-8 shrink-0", className)}>
      <rect width="32" height="32" rx="9" className="fill-primary" />
      <g fill="none" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="stroke-white">
        <path d="M9 10h14" />
        <path d="M9 16h6" opacity="0.64" />
        <path d="M12.5 21.5l3 3 8-8.5" />
      </g>
    </svg>
  )
}
