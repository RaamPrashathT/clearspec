import * as React from "react"
import type { OutputFile } from "@/lib/types"

export const fileUrl = (runId: string, rel: string) => `/files/${runId}/${rel.split("/").map(encodeURIComponent).join("/")}`

/** A markdown file served from the run, re-read whenever its mtime changes. Keeps the last text while a new one loads. */
export function useFile(runId: string, file: OutputFile | null) {
  const [text, setText] = React.useState("")
  const path = file?.path
  const mtime = file?.mtime
  React.useEffect(() => {
    if (!path) return setText("")
    let off = false
    fetch(fileUrl(runId, path)).then((r) => (r.ok ? r.text() : "")).then((t) => { if (!off) setText(t) }).catch(() => {})
    return () => { off = true }
  }, [runId, path, mtime])
  return text
}
