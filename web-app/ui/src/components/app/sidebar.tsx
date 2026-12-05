import * as React from "react"
import { ArchiveIcon, ArchiveRestoreIcon, ChevronRightIcon, EllipsisIcon, PencilIcon, PlusIcon, SearchIcon, Trash2Icon } from "lucide-react"
import { cn } from "cn"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { DevicePicker } from "@/components/app/device-picker"
import { deleteChat, listChats, updateChat, type ChatQuery } from "@/lib/api"
import { requestRefresh, useRefreshTick } from "@/lib/refresh"
import { useWorkspace, type Chat } from "@/lib/workspace"

/** Waits until the value stops changing, so typing in search does not query on every key. */
function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = React.useState(value)
  React.useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return debounced
}

/** One page of chats for a query, merged as "Show more" loads the next cursor. Keeps the last list on failure. */
function useChatPages(query: ChatQuery, tick: number) {
  const [items, setItems] = React.useState<Chat[] | null>(null)
  const [next, setNext] = React.useState<string | null>(null)
  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState("")
  const key = JSON.stringify(query)

  React.useEffect(() => {
    let alive = true
    listChats(JSON.parse(key) as ChatQuery)
      .then((p) => { if (alive) { setItems(p.items); setNext(p.next); setError("") } })
      .catch(() => { if (alive) setError("Couldn't load chats") })
    return () => { alive = false }
  }, [key, tick])

  const more = async () => {
    if (!next || loading) return
    setLoading(true)
    try {
      const p = await listChats({ ...(JSON.parse(key) as ChatQuery), cursor: next })
      setItems((cur) => {
        const have = new Set((cur ?? []).map((c) => c.id))
        return [...(cur ?? []), ...p.items.filter((c) => !have.has(c.id))]
      })
      setNext(p.next)
    } catch {
      setError("Couldn't load more chats")
    } finally {
      setLoading(false)
    }
  }

  return { items, next, loading, error, more }
}

type ListProps = {
  query: ChatQuery
  /** Client-side filter applied after the query (e.g. chats with no environment). */
  filter?: (c: Chat) => boolean
  /** How many rows to show at first, and per "Show more". */
  pageSize: number
  tick: number
  activeChatId: string | null
  onNavigate?: () => void
  emptyText: string
}

function ChatList({ query, filter, pageSize, tick, activeChatId, onNavigate, emptyText }: ListProps) {
  const { items, next, loading, error, more } = useChatPages(query, tick)
  const [visible, setVisible] = React.useState(pageSize)
  const shown = items ? (filter ? items.filter(filter) : items) : []
  const rows = shown.slice(0, visible)
  const hasMore = shown.length > visible || next !== null

  if (items === null) {
    return <p className="px-2 py-1 text-xs text-muted-foreground">{error || "Loading…"}</p>
  }

  return (
    <ul className="grid gap-0.5">
      {rows.map((c) => (
        <li key={c.id}>
          <ChatRow chat={c} active={c.id === activeChatId} onNavigate={onNavigate} />
        </li>
      ))}
      {rows.length === 0 && !hasMore && <li className="px-2 py-1 text-xs text-muted-foreground">{error || emptyText}</li>}
      {rows.length > 0 && error && <li className="px-2 py-1 text-xs text-muted-foreground">{error}</li>}
      {hasMore && (
        <li>
          <Button
            type="button"
            variant="ghost"
            className="w-full justify-start px-2 text-muted-foreground"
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

/** A chat in the list: opens it, shows "Needs you" as text, and has a row menu on hover. */
function ChatRow({ chat, active, onNavigate }: { chat: Chat; active: boolean; onNavigate?: () => void }) {
  const ws = useWorkspace()
  const [editing, setEditing] = React.useState(false)
  const [title, setTitle] = React.useState(chat.title)
  const [confirmDelete, setConfirmDelete] = React.useState(false)
  const finished = React.useRef(false)
  const deviceName = ws.devices?.find((d) => d.id === chat.deviceId)?.name ?? "that computer"
  const label = chat.title.trim() || "Untitled chat"

  function startRename() {
    finished.current = false
    setTitle(chat.title)
    setEditing(true)
  }

  // Enter saves, Escape or an empty title cancels. `finished` stops the blur after Enter from saving twice.
  async function finishRename(save: boolean) {
    if (finished.current) return
    finished.current = true
    setEditing(false)
    const next = title.trim()
    if (!save || !next || next === chat.title) return
    await updateChat(chat.id, { title: next }).catch(() => {})
    requestRefresh()
  }

  async function toggleArchive() {
    await updateChat(chat.id, { archived: !chat.archived }).catch(() => {})
    requestRefresh()
  }

  async function remove() {
    setConfirmDelete(false)
    await deleteChat(chat.id).catch(() => {})
    if (active) ws.newChat()
    requestRefresh()
  }

  return (
    <div className={cn("group flex min-h-8 items-center gap-1 rounded-md", active ? "bg-muted" : "hover:bg-muted")}>
      {editing ? (
        <Input
          autoFocus
          value={title}
          aria-label="Chat title"
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void finishRename(true)
            if (e.key === "Escape") void finishRename(false)
          }}
          onBlur={() => void finishRename(true)}
          className="mx-1 my-0.5"
        />
      ) : (
        <button
          type="button"
          onClick={() => { ws.openChat(chat.id); onNavigate?.() }}
          aria-current={active ? "page" : undefined}
          className="flex min-h-8 min-w-0 flex-1 items-center gap-2 ps-2 text-left"
        >
          <span className={cn("min-w-0 flex-1 truncate text-sm", active && "font-medium")} title={label}>{label}</span>
          {chat.status === "waiting" && <span className="shrink-0 text-xs font-medium text-primary">Needs you</span>}
        </button>
      )}

      {!editing && (
        <Menu>
          <MenuTrigger
            render={<Button variant="ghost" size="icon" aria-label={`Actions for ${label}`} className="shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100" />}
          >
            <EllipsisIcon />
          </MenuTrigger>
          <MenuContent>
            <MenuItem onClick={startRename}><PencilIcon /> Rename</MenuItem>
            <MenuItem onClick={() => void toggleArchive()}>
              {chat.archived ? <ArchiveRestoreIcon /> : <ArchiveIcon />} {chat.archived ? "Unarchive" : "Archive"}
            </MenuItem>
            <MenuItem destructive onClick={() => setConfirmDelete(true)}><Trash2Icon /> Delete</MenuItem>
          </MenuContent>
        </Menu>
      )}

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent>
          <DialogTitle className="text-base font-semibold">Delete this chat?</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            “{label}” is removed from clearspec, along with its transcript. A running chat stops. This can't be undone.
            Project files on {deviceName} stay where they are.
          </DialogDescription>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setConfirmDelete(false)}>Cancel</Button>
            <Button type="button" variant="destructive" onClick={() => void remove()}>Delete chat</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function EnvSection({ env, tick, activeChatId, onNavigate }: { env: { id: string; name: string }; tick: number; activeChatId: string | null; onNavigate?: () => void }) {
  const ws = useWorkspace()
  const selected = ws.envId === env.id
  return (
    <section className="grid gap-0.5">
      <button
        type="button"
        onClick={() => ws.setEnvId(env.id)}
        aria-pressed={selected}
        className={cn("flex min-h-8 items-center rounded-md px-2 text-xs font-semibold hover:text-foreground", selected ? "text-foreground" : "text-muted-foreground")}
      >
        <span className="truncate">{env.name}</span>
      </button>
      <ChatList query={{ env: env.id, limit: 8 }} pageSize={8} tick={tick} activeChatId={activeChatId} onNavigate={onNavigate} emptyText="No chats yet" />
    </section>
  )
}

function ArchivedSection({ tick, activeChatId, onNavigate }: { tick: number; activeChatId: string | null; onNavigate?: () => void }) {
  const [open, setOpen] = React.useState(false)
  return (
    <section className="grid gap-0.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-8 items-center gap-1 rounded-md px-2 text-xs font-semibold text-muted-foreground hover:text-foreground"
      >
        <ChevronRightIcon className={cn("size-4 transition-transform", open && "rotate-90")} aria-hidden="true" />
        Archived
      </button>
      {open && <ChatList query={{ archived: true, limit: 20 }} pageSize={20} tick={tick} activeChatId={activeChatId} onNavigate={onNavigate} emptyText="No archived chats" />}
    </section>
  )
}

/** Left column: device picker, New chat, Search, environments with their chats, Recent, Archived. */
export function Sidebar({ activeChatId, onNavigate }: { activeChatId: string | null; onNavigate?: () => void }) {
  const ws = useWorkspace()
  const tick = useRefreshTick()
  const [text, setText] = React.useState("")
  const term = useDebounced(text.trim(), 250)
  const envIds = React.useMemo(() => new Set(ws.environments.map((e) => e.id)), [ws.environments])

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <DevicePicker />
      <div className="grid gap-2 p-2">
        <Button type="button" variant="outline" className="w-full justify-start" onClick={() => { ws.newChat(); onNavigate?.() }}>
          <PlusIcon /> New chat
        </Button>
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Search chats"
            aria-label="Search chats"
            className="ps-8"
          />
        </div>
      </div>

      <nav aria-label="Chats" className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto px-2 pb-4">
        {term ? (
          <ChatList query={{ q: term, limit: 20 }} pageSize={20} tick={tick} activeChatId={activeChatId} onNavigate={onNavigate} emptyText="No chats match" />
        ) : (
          <>
            {ws.environments.map((env) => (
              <EnvSection key={env.id} env={env} tick={tick} activeChatId={activeChatId} onNavigate={onNavigate} />
            ))}
            <section className="grid gap-0.5 border-t pt-2">
              <h2 className="flex min-h-8 items-center px-2 text-xs font-semibold text-muted-foreground">Recent</h2>
              <ChatList
                query={{ limit: 50 }}
                filter={(c) => !c.envId || !envIds.has(c.envId)}
                pageSize={8}
                tick={tick}
                activeChatId={activeChatId}
                onNavigate={onNavigate}
                emptyText="No recent chats"
              />
            </section>
            <div className="border-t pt-2">
              <ArchivedSection tick={tick} activeChatId={activeChatId} onNavigate={onNavigate} />
            </div>
          </>
        )}
      </nav>
    </div>
  )
}
