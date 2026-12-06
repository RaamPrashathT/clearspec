import * as React from "react"
import { ArchiveIcon, EllipsisIcon, PencilIcon, PinIcon, PinOffIcon, Trash2Icon } from "lucide-react"
import { cn } from "cn"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ContextMenu, ContextMenuTrigger, Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu"
import { DeleteChatDialog } from "@/components/app/delete-chat-dialog"
import { IconSubmenu } from "@/components/app/icon-picker"
import { updateChat } from "@/lib/api"
import { ICONS } from "@/lib/icons"
import { requestRefresh } from "@/lib/refresh"
import { useWorkspace, type Chat } from "@/lib/workspace"

/** A chat in the list: opens it, shows "Needs you" as text, and has the same actions on right-click and on its "…" button. */
export function ChatRow({ chat, activeChatId, onNavigate }: { chat: Chat; activeChatId: string | null; onNavigate?: () => void }) {
  const ws = useWorkspace()
  const [editing, setEditing] = React.useState(false)
  const [title, setTitle] = React.useState(chat.title)
  const [confirmDelete, setConfirmDelete] = React.useState(false)
  const finished = React.useRef(false)
  const renaming = React.useRef(false)
  const input = React.useRef<HTMLInputElement>(null)
  const active = chat.id === activeChatId
  const label = chat.title.trim() || "Untitled chat"
  const Icon = ICONS[chat.icon]

  function startRename() {
    finished.current = false
    renaming.current = true
    setTitle(chat.title)
    setEditing(true)
  }

  // Closing a menu normally returns focus to its trigger. After "Rename" it must go to the title field instead,
  // or the field would blur (and close) as soon as it appeared.
  function focusAfterMenu() {
    if (!renaming.current) return true
    renaming.current = false
    return input.current ?? false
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

  async function patch(change: Parameters<typeof updateChat>[1]) {
    await updateChat(chat.id, change).catch(() => {})
    requestRefresh()
  }

  const actions = (
    <>
      <MenuItem onClick={() => void patch({ pinned: !chat.pinned })}>
        {chat.pinned ? <PinOffIcon /> : <PinIcon />} {chat.pinned ? "Unpin" : "Pin"}
      </MenuItem>
      <MenuItem onClick={startRename}><PencilIcon /> Rename</MenuItem>
      <IconSubmenu value={chat.icon} onPick={(icon) => void patch({ icon })} none />
      <MenuItem onClick={() => void patch({ archived: true })}><ArchiveIcon /> Archive</MenuItem>
      <MenuSeparator />
      <MenuItem destructive onClick={() => setConfirmDelete(true)}><Trash2Icon /> Delete</MenuItem>
    </>
  )

  const iconSlot = (
    <span className="grid size-4 shrink-0 place-items-center text-muted-foreground" aria-hidden="true">
      {Icon && <Icon className="size-4" />}
    </span>
  )

  return (
    <div className={cn("group flex h-8 min-w-0 items-center gap-1 rounded-md", active ? "bg-muted" : "hover:bg-muted")}>
      {editing ? (
        <div className="flex min-w-0 flex-1 items-center gap-2 ps-2 pe-1">
          {iconSlot}
          <Input
            ref={input}
            autoFocus
            value={title}
            aria-label="Chat title"
            onChange={(e) => setTitle(e.target.value)}
            onFocus={(e) => e.target.select()}
            onKeyDown={(e) => {
              if (e.key === "Enter") void finishRename(true)
              if (e.key === "Escape") { e.stopPropagation(); void finishRename(false) }
            }}
            onBlur={() => void finishRename(true)}
            className="h-7"
          />
        </div>
      ) : (
        <ContextMenu>
          <ContextMenuTrigger
            render={
              <button
                type="button"
                onClick={() => { ws.openChat(chat.id); onNavigate?.() }}
                aria-current={active ? "page" : undefined}
                className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md ps-2 text-left"
              />
            }
          >
            {iconSlot}
            <span className={cn("min-w-0 flex-1 truncate text-sm", active && "font-medium")} title={label}>{label}</span>
            {chat.status === "waiting" && <span className="shrink-0 text-xs font-medium text-primary">Needs you</span>}
          </ContextMenuTrigger>
          <MenuContent align="start" finalFocus={focusAfterMenu}>{actions}</MenuContent>
        </ContextMenu>
      )}

      {!editing && (
        <Menu>
          <MenuTrigger
            render={<Button variant="ghost" size="icon-sm" aria-label={`Actions for ${label}`} className="me-0.5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100" />}
          >
            <EllipsisIcon />
          </MenuTrigger>
          <MenuContent finalFocus={focusAfterMenu}>{actions}</MenuContent>
        </Menu>
      )}

      <DeleteChatDialog chat={confirmDelete ? chat : null} activeChatId={activeChatId} onClose={() => setConfirmDelete(false)} />
    </div>
  )
}
