import type { ReactNode } from "react"
import { ContextMenu as ContextMenuPrimitive } from "@base-ui/react/context-menu"
import { Menu as MenuPrimitive } from "@base-ui/react/menu"
import { CheckIcon, ChevronRightIcon } from "lucide-react"
import { cn } from "cn"

const Menu = MenuPrimitive.Root
const MenuTrigger = MenuPrimitive.Trigger
const MenuSub = MenuPrimitive.SubmenuRoot
const MenuRadioGroup = MenuPrimitive.RadioGroup
/** Right-click (long-press on touch) menu. Its contents are an ordinary MenuContent. */
const ContextMenu = ContextMenuPrimitive.Root
const ContextMenuTrigger = ContextMenuPrimitive.Trigger

const ITEM = "flex h-8 shrink-0 cursor-default items-center gap-2 rounded-md px-2 text-sm outline-none select-none data-highlighted:bg-muted [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"

type ContentProps = {
  className?: string
  side?: MenuPrimitive.Positioner.Props["side"]
  align?: MenuPrimitive.Positioner.Props["align"]
  sideOffset?: number
  finalFocus?: MenuPrimitive.Popup.Props["finalFocus"]
  children: ReactNode
}

function MenuContent({ className, side, align = "end", sideOffset = 4, finalFocus, children }: ContentProps) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner side={side} align={align} sideOffset={sideOffset} className="z-50 outline-none">
        <MenuPrimitive.Popup
          data-slot="menu-content"
          finalFocus={finalFocus}
          className={cn("popup-motion flex max-h-(--available-height) min-w-40 flex-col gap-0.5 overflow-x-hidden overflow-y-auto rounded-xl bg-popover p-1 text-popover-foreground shadow-float-lg outline-none", className)}
        >
          {children}
        </MenuPrimitive.Popup>
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  )
}

function MenuItem({ className, destructive, ...props }: MenuPrimitive.Item.Props & { destructive?: boolean }) {
  return <MenuPrimitive.Item data-slot="menu-item" className={cn(ITEM, destructive ? "text-destructive" : "text-foreground", className)} {...props} />
}

function MenuSubTrigger({ className, children, ...props }: MenuPrimitive.SubmenuTrigger.Props) {
  return (
    <MenuPrimitive.SubmenuTrigger data-slot="menu-sub-trigger" className={cn(ITEM, "text-foreground data-popup-open:bg-muted", className)} {...props}>
      {children}
      <ChevronRightIcon className="ms-auto text-muted-foreground" aria-hidden="true" />
    </MenuPrimitive.SubmenuTrigger>
  )
}

/** A submenu opens to the side of its trigger. */
function MenuSubContent(props: ContentProps) {
  return <MenuContent side="inline-end" align="start" sideOffset={8} {...props} />
}

function MenuRadioItem({ className, children, ...props }: MenuPrimitive.RadioItem.Props) {
  return (
    <MenuPrimitive.RadioItem data-slot="menu-radio-item" closeOnClick={false} className={cn(ITEM, "text-foreground", className)} {...props}>
      {children}
      <MenuPrimitive.RadioItemIndicator className="ms-auto text-primary"><CheckIcon className="size-4" /></MenuPrimitive.RadioItemIndicator>
    </MenuPrimitive.RadioItem>
  )
}

function MenuSeparator() {
  return <div role="separator" className="my-1 h-px shrink-0 bg-border" />
}

export { Menu, MenuTrigger, MenuContent, MenuItem, MenuSub, MenuSubTrigger, MenuSubContent, MenuRadioGroup, MenuRadioItem, MenuSeparator, ContextMenu, ContextMenuTrigger }
