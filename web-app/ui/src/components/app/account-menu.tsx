import * as React from "react"
import { ArchiveIcon, ArchiveRestoreIcon, ChevronsUpDownIcon, LogOutIcon, MonitorIcon, MoonIcon, SunIcon, Trash2Icon } from "lucide-react"
import { cn } from "cn"
import { Menu, MenuContent, MenuItem, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuSub, MenuSubContent, MenuSubTrigger, MenuTrigger } from "@/components/ui/menu"
import { DeleteChatDialog } from "@/components/app/delete-chat-dialog"
import { MeContext } from "@/components/app/run-header"
import { updateChat } from "@/lib/api"
import { requestRefresh, useRefreshTick } from "@/lib/refresh"
import { setTheme, useTheme, type ThemeChoice } from "@/lib/theme"
import type { Me } from "@/lib/types"
import { useChatPages } from "@/lib/use-chat-pages"
import { useWorkspace, type Chat } from "@/lib/workspace"

function Avatar({ me }: { me: Me }) {
  return (
    <span className="account-avatar relative grid size-8 shrink-0 place-items-center overflow-hidden rounded-full bg-secondary text-xs font-semibold uppercase" aria-hidden="true">
      {(me.name || me.login).slice(0, 1)}
      {me.avatar && <img src={me.avatar} alt="" className="absolute inset-0 size-full object-cover" onError={(e) => { e.currentTarget.hidden = true }} />}
    </span>
  )
}

/** The archived chats, in a panel beside the account menu: open one, bring it back, or delete it. */
function ArchivedList({ activeChatId, onNavigate, onDelete }: { activeChatId: string | null; onNavigate?: () => void; onDelete: (c: Chat) => void }) {
  const ws = useWorkspace()
  const tick = useRefreshTick()
  const { items, next, loading, error, more } = useChatPages({ archived: true, limit: 20 }, tick)

  async function restore(c: Chat) {
    await updateChat(c.id, { archived: false }).catch(() => {})
    requestRefresh()
  }

  if (!items?.length) {
    return <p className="px-2 py-1 text-xs text-muted-foreground">{error || (items ? "No archived chats" : "Loading…")}</p>
  }

  return (
    <>
      {items.map((c) => {
        const label = c.title.trim() || "Untitled chat"
        return (
          <div key={c.id} className="flex min-w-0 items-center gap-0.5">
            <MenuItem className={cn("min-w-0 flex-1", c.id === activeChatId && "font-medium")} onClick={() => { ws.openChat(c.id); onNavigate?.() }}>
              <span className="truncate" title={label}>{label}</span>
            </MenuItem>
            <MenuItem className="w-8 justify-center px-0 text-muted-foreground" closeOnClick={false} label={`Unarchive ${label}`} aria-label={`Unarchive ${label}`} title="Unarchive" onClick={() => void restore(c)}>
              <ArchiveRestoreIcon />
            </MenuItem>
            <MenuItem destructive className="w-8 justify-center px-0" label={`Delete ${label}`} aria-label={`Delete ${label}`} title="Delete" onClick={() => onDelete(c)}>
              <Trash2Icon />
            </MenuItem>
          </div>
        )
      })}
      {next && (
        <MenuItem closeOnClick={false} disabled={loading} className="text-muted-foreground" onClick={() => void more()}>Show more</MenuItem>
      )}
    </>
  )
}

/** Bottom of the sidebar: who is signed in. Opens theme, archived chats and sign out. `compact` shows the avatar only. */
export function AccountMenu({ activeChatId, onNavigate, compact }: { activeChatId: string | null; onNavigate?: () => void; compact?: boolean }) {
  const me = React.useContext(MeContext)
  const theme = useTheme()
  const [deleting, setDeleting] = React.useState<Chat | null>(null)
  if (!me) return null
  const name = me.name || me.login
  const detail = me.email || `@${me.login}`

  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <button
              type="button"
              aria-label={`Account: ${name}`}
              title={compact ? `${name} · ${detail}` : undefined}
              className={cn("flex h-12 min-w-0 items-center gap-2 rounded-lg text-left hover:bg-muted data-popup-open:bg-muted", compact ? "w-8 justify-center" : "w-full px-2")}
            />
          }
        >
          <Avatar me={me} />
          {!compact && (
            <>
              <span className="grid min-w-0 flex-1">
                <span className="truncate text-sm font-medium">{name}</span>
                <span className="truncate text-xs text-muted-foreground" title={detail}>{detail}</span>
              </span>
              <ChevronsUpDownIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </>
          )}
        </MenuTrigger>
        <MenuContent side="top" align="start" className="w-[248px]">
          <p className="px-2 pt-1 text-xs font-semibold text-muted-foreground">Theme</p>
          <MenuRadioGroup value={theme} onValueChange={(v) => setTheme(v as ThemeChoice)}>
            <MenuRadioItem value="light"><SunIcon /> Light</MenuRadioItem>
            <MenuRadioItem value="dark"><MoonIcon /> Dark</MenuRadioItem>
            <MenuRadioItem value="system"><MonitorIcon /> System</MenuRadioItem>
          </MenuRadioGroup>
          <MenuSeparator />
          <MenuSub>
            <MenuSubTrigger><ArchiveIcon /> Archived</MenuSubTrigger>
            <MenuSubContent align="end" className="w-[272px] max-h-[min(320px,var(--available-height))]">
              <ArchivedList activeChatId={activeChatId} onNavigate={onNavigate} onDelete={setDeleting} />
            </MenuSubContent>
          </MenuSub>
          <MenuSeparator />
          <MenuItem render={<a href="/auth/logout" />}><LogOutIcon /> Sign out</MenuItem>
        </MenuContent>
      </Menu>
      <DeleteChatDialog chat={deleting} activeChatId={activeChatId} onClose={() => setDeleting(null)} />
    </>
  )
}
