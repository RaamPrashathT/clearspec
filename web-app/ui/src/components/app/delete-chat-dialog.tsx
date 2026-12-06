import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { deleteChat } from "@/lib/api"
import { requestRefresh } from "@/lib/refresh"
import { useWorkspace, type Chat } from "@/lib/workspace"

/** Confirms deleting `chat`; closed while it is null. */
export function DeleteChatDialog({ chat, activeChatId, onClose }: { chat: Chat | null; activeChatId: string | null; onClose: () => void }) {
  const ws = useWorkspace()
  const deviceName = ws.devices?.find((d) => d.id === chat?.deviceId)?.name ?? "that computer"

  async function remove(target: Chat) {
    onClose()
    await deleteChat(target.id).catch(() => {})
    if (target.id === activeChatId) ws.newChat()
    requestRefresh()
  }

  return (
    <Dialog open={chat !== null} onOpenChange={(o) => { if (!o) onClose() }}>
      {chat && (
        <DialogContent>
          <DialogTitle className="text-base font-semibold">Delete this chat?</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            “{chat.title.trim() || "Untitled chat"}” is removed from clearspec, along with its transcript. A running chat stops. This can't be undone.
            Project files on {deviceName} stay where they are.
          </DialogDescription>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="button" variant="destructive" onClick={() => void remove(chat)}>Delete chat</Button>
          </div>
        </DialogContent>
      )}
    </Dialog>
  )
}
