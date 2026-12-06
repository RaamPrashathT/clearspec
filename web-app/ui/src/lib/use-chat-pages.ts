import * as React from "react"
import { listChats, type ChatQuery } from "@/lib/api"
import type { Chat } from "@/lib/workspace"

/** One page of chats for a query, merged as "Show more" loads the next cursor. Keeps the last list on failure. */
export function useChatPages(query: ChatQuery, tick: number) {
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
