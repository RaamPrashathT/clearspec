import * as React from "react"
import { ChevronDownIcon, ClockIcon, PanelLeftCloseIcon, PanelLeftOpenIcon, PinIcon, PlusIcon, SearchIcon } from "lucide-react"
import { cn } from "cn"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Input } from "@/components/ui/input"
import { ContextMenu, ContextMenuTrigger, Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu"
import { AccountMenu } from "@/components/app/account-menu"
import { ChatRow } from "@/components/app/chat-row"
import { DevicePicker } from "@/components/app/device-picker"
import { IconGrid, IconSubmenu } from "@/components/app/icon-picker"
import { MeContext } from "@/components/app/run-header"
import type { ChatQuery } from "@/lib/api"
import { ICONS } from "@/lib/icons"
import { useRefreshTick } from "@/lib/refresh"
import { useStored } from "@/lib/stored"
import { useChatPages } from "@/lib/use-chat-pages"
import { useWorkspace, type Chat, type Environment } from "@/lib/workspace"

/** Waits until the value stops changing, so typing in search does not query on every key. */
function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = React.useState(value)
  React.useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return debounced
}

type RowProps = { activeChatId: string | null; onNavigate?: () => void }

type ListProps = RowProps & {
  query: ChatQuery
  /** Client-side filter applied after the query (e.g. chats with no environment). */
  filter?: (c: Chat) => boolean
  /** How many rows to show at first, and per "Show more". */
  pageSize: number
  tick: number
  emptyText: string
}

/** Lines up with the chat titles: past the row padding and the icon slot. */
const note = "py-1 ps-8 pe-2 text-xs text-muted-foreground"
const list = "grid grid-cols-[minmax(0,1fr)] gap-0.5"

function ChatList({ query, filter, pageSize, tick, activeChatId, onNavigate, emptyText }: ListProps) {
  const { items, next, loading, error, more } = useChatPages(query, tick)
  const [visible, setVisible] = React.useState(pageSize)
  const shown = items ? (filter ? items.filter(filter) : items) : []
  const rows = shown.slice(0, visible)
  const hasMore = shown.length > visible || next !== null

  if (items === null) return <p className={note}>{error || "Loading…"}</p>

  return (
    <ul className={list}>
      {rows.map((c) => (
        <li key={c.id}><ChatRow chat={c} activeChatId={activeChatId} onNavigate={onNavigate} /></li>
      ))}
      {rows.length === 0 && !hasMore && <li className={note}>{error || emptyText}</li>}
      {rows.length > 0 && error && <li className={note}>{error}</li>}
      {hasMore && (
        <li>
          <Button
            type="button"
            variant="ghost"
            className="w-full justify-start ps-8 pe-2"
            disabled={loading}
            onClick={() => {
              setVisible((v) => v + pageSize)
              if (shown.length < visible + pageSize && next) void more()
            }}
          >
            Show more
          </Button>
        </li>
      )}
    </ul>
  )
}

type Folding = { isOpen: (id: string) => boolean; setOpen: (id: string, open: boolean) => void }

type SectionProps = {
  id: string
  title: string
  folding: Folding
  /** The 32px square before the title. */
  icon: React.ReactNode
  /** Right-click menu of the title, if the section has one. */
  menu?: React.ReactNode
  /** A button after the title. */
  action?: React.ReactNode
  selected?: boolean
  children: React.ReactNode
}

/** A titled group of chats that folds away. The arrow turns, and the list drops down from 97% size, without fading. */
function Section({ id, title, folding, icon, menu, action, selected, children }: SectionProps) {
  const open = folding.isOpen(id)
  const trigger = (
    <CollapsibleTrigger className={cn("flex h-8 min-w-0 flex-1 items-center gap-1 rounded-md text-left text-xs font-semibold hover:text-foreground", selected ? "text-foreground" : "text-muted-foreground")}>
      <span className="truncate" title={title}>{title}</span>
      <ChevronDownIcon className={cn("size-4 shrink-0 transition-transform duration-200 ease-out motion-reduce:transition-none", !open && "-rotate-90")} aria-hidden="true" />
    </CollapsibleTrigger>
  )
  return (
    <Collapsible open={open} onOpenChange={(o) => folding.setOpen(id, o)} render={<section />}>
      <div className="group/section flex h-8 min-w-0 items-center rounded-md hover:bg-muted">
        {icon}
        {menu ? (
          <ContextMenu>
            <ContextMenuTrigger render={<div className="flex min-w-0 flex-1" />}>{trigger}</ContextMenuTrigger>
            <MenuContent align="start">{menu}</MenuContent>
          </ContextMenu>
        ) : trigger}
        {action}
      </div>
      {/* The padding and negative margin leave room for focus halos inside the clipped panel. */}
      <CollapsibleContent keepMounted className="-mx-1 h-(--collapsible-panel-height) origin-top overflow-hidden transition-[height,scale] duration-200 ease-out data-ending-style:h-0 data-ending-style:scale-[0.97] data-starting-style:h-0 data-starting-style:scale-[0.97] motion-reduce:transition-none">
        <div className="px-1 py-0.5">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  )
}

const sectionGlyph = "grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground [&_svg]:size-4"

function EnvSection({ env, tick, folding, activeChatId, onNavigate }: RowProps & { env: Environment; tick: number; folding: Folding }) {
  const ws = useWorkspace()
  const value = env.icon && ICONS[env.icon] ? env.icon : "folder"
  const Icon = ICONS[value]
  const pick = (icon: string) => void ws.saveEnvironment({ ...env, icon }).catch(() => {})
  const startHere = () => { ws.setEnvId(env.id); ws.newChat(); onNavigate?.() }

  return (
    <Section
      id={env.id}
      title={env.name}
      folding={folding}
      selected={ws.envId === env.id}
      icon={
        <Menu>
          <MenuTrigger render={<button type="button" aria-label={`Change icon for ${env.name}`} title="Change icon" className={cn(sectionGlyph, "hover:text-foreground")} />}>
            <Icon />
          </MenuTrigger>
          <MenuContent align="start"><IconGrid value={value} onPick={pick} /></MenuContent>
        </Menu>
      }
      menu={
        <>
          <MenuItem onClick={startHere}><PlusIcon /> New chat here</MenuItem>
          <IconSubmenu value={value} onPick={pick} />
        </>
      }
      action={
        <Button type="button" variant="ghost" size="icon-sm" aria-label={`New chat in ${env.name}`} title="New chat here" onClick={startHere} className="me-0.5 opacity-0 group-hover/section:opacity-100 focus-visible:opacity-100">
          <PlusIcon />
        </Button>
      }
    >
      <ChatList query={{ env: env.id, pinned: false, limit: 8 }} pageSize={8} tick={tick} activeChatId={activeChatId} onNavigate={onNavigate} emptyText="No chats yet" />
    </Section>
  )
}

/** Pinned chats, above everything else. Hidden until something is pinned. */
function PinnedSection({ tick, folding, activeChatId, onNavigate }: RowProps & { tick: number; folding: Folding }) {
  const { items } = useChatPages({ pinned: true, limit: 100 }, tick)
  if (!items?.length) return null
  return (
    <Section id="pinned" title="Pinned" folding={folding} icon={<span className={sectionGlyph} aria-hidden="true"><PinIcon /></span>}>
      <ul className={list}>
        {items.map((c) => (
          <li key={c.id}><ChatRow chat={c} activeChatId={activeChatId} onNavigate={onNavigate} /></li>
        ))}
      </ul>
    </Section>
  )
}

type SidebarProps = RowProps & {
  /** Present on wide screens: collapses the sidebar to its rail. */
  onCollapse?: () => void
  /** Put the cursor in Search when the sidebar appears. */
  focusSearch?: boolean
}

/** Left column: computer picker, New chat, Search, Pinned, environments, Recent, and the account at the bottom. */
export function Sidebar({ activeChatId, onNavigate, onCollapse, focusSearch }: SidebarProps) {
  const ws = useWorkspace()
  const me = React.useContext(MeContext)
  const tick = useRefreshTick()
  const [text, setText] = React.useState("")
  const term = useDebounced(text.trim(), 250)
  const envIds = React.useMemo(() => new Set(ws.environments.map((e) => e.id)), [ws.environments])
  const [closed, setClosed] = useStored<string[]>(`clearspec:closed-sections:${me?.login ?? ""}`, [])
  const folding: Folding = {
    isOpen: (id) => !closed.includes(id),
    setOpen: (id, open) => setClosed((cur) => (open ? cur.filter((x) => x !== id) : [...cur.filter((x) => x !== id), id])),
  }
  const rows = { activeChatId, onNavigate }

  return (
    <div className="app-sidebar flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="sidebar-head flex shrink-0 items-center gap-2 border-b p-2">
        <div className="min-w-0 flex-1"><DevicePicker /></div>
        {onCollapse && (
          <Button type="button" variant="ghost" size="icon" aria-label="Collapse sidebar" title="Collapse sidebar (Ctrl+B)" onClick={onCollapse}>
            <PanelLeftCloseIcon />
          </Button>
        )}
      </div>
      <div className="grid shrink-0 gap-2 p-2">
        <Button type="button" variant="outline" className="new-chat w-full justify-start" onClick={() => { ws.newChat(); onNavigate?.() }}>
          <PlusIcon /> New chat
        </Button>
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            autoFocus={focusSearch}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Search chats"
            aria-label="Search chats"
            className="chat-search ps-8"
          />
        </div>
      </div>

      {/* A flex column with clipped x-overflow: long titles truncate instead of widening the list. */}
      <nav aria-label="Chats" className="flex min-h-0 flex-1 flex-col gap-2 overflow-x-hidden overflow-y-auto px-2 pb-4 *:shrink-0">
        {term ? (
          <ChatList {...rows} query={{ q: term, limit: 20 }} pageSize={20} tick={tick} emptyText="No chats match" />
        ) : (
          <>
            <PinnedSection {...rows} tick={tick} folding={folding} />
            {ws.environments.length > 0 && <p className="px-2 pt-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Folders</p>}
            {ws.environments.map((env) => (
              <EnvSection key={env.id} {...rows} env={env} tick={tick} folding={folding} />
            ))}
            <Section id="recent" title="Other chats" folding={folding} icon={<span className={sectionGlyph} aria-hidden="true"><ClockIcon /></span>}>
              <ChatList {...rows} query={{ pinned: false, limit: 50 }} filter={(c) => !c.envId || !envIds.has(c.envId)} pageSize={8} tick={tick} emptyText="No recent chats" />
            </Section>
          </>
        )}
      </nav>

      <div className="shrink-0 border-t p-2">
        <AccountMenu {...rows} />
      </div>
    </div>
  )
}

/** The collapsed sidebar: a narrow strip with expand, New chat, Search and the account. */
export function SidebarRail({ activeChatId, onExpand }: { activeChatId: string | null; onExpand: (search: boolean) => void }) {
  const ws = useWorkspace()
  return (
    <div className="app-sidebar flex min-h-0 w-12 shrink-0 flex-col items-center gap-2 py-2">
      <Button type="button" variant="outline" size="icon" aria-label="Expand sidebar" title="Expand sidebar (Ctrl+B)" onClick={() => onExpand(false)}>
        <PanelLeftOpenIcon />
      </Button>
      <Button type="button" variant="outline" size="icon" aria-label="New chat" title="New chat" onClick={() => ws.newChat()}>
        <PlusIcon />
      </Button>
      <Button type="button" variant="outline" size="icon" aria-label="Search chats" title="Search chats" onClick={() => onExpand(true)}>
        <SearchIcon />
      </Button>
      <div className="mt-auto flex w-full justify-center border-t pt-2">
        <AccountMenu activeChatId={activeChatId} compact />
      </div>
    </div>
  )
}
