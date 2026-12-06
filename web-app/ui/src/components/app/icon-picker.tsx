import { BanIcon, SmilePlusIcon } from "lucide-react"
import { cn } from "cn"
import { MenuItem, MenuSub, MenuSubContent, MenuSubTrigger } from "@/components/ui/menu"
import { ICONS } from "@/lib/icons"

/** A grid of icons inside a menu. `none` adds a "no icon" choice that picks "". */
export function IconGrid({ value, onPick, none }: { value: string; onPick: (name: string) => void; none?: boolean }) {
  const cell = (name: string) => cn("size-8 justify-center px-0", name === value && "bg-primary-soft text-primary-ink data-highlighted:bg-primary-soft")
  return (
    <div className="grid grid-cols-6 gap-0.5">
      {Object.entries(ICONS).map(([name, Icon]) => (
        <MenuItem key={name} label={name} aria-label={name} title={name} aria-current={name === value || undefined} className={cell(name)} onClick={() => onPick(name)}>
          <Icon />
        </MenuItem>
      ))}
      {none && (
        <MenuItem label="No icon" className="col-span-6 mt-1" onClick={() => onPick("")}>
          <BanIcon /> No icon
        </MenuItem>
      )}
    </div>
  )
}

/** The "Icon" row of a context menu: opens the grid to the side. */
export function IconSubmenu({ value, onPick, none }: { value: string; onPick: (name: string) => void; none?: boolean }) {
  return (
    <MenuSub>
      <MenuSubTrigger><SmilePlusIcon /> Icon</MenuSubTrigger>
      <MenuSubContent><IconGrid value={value} onPick={onPick} none={none} /></MenuSubContent>
    </MenuSub>
  )
}
