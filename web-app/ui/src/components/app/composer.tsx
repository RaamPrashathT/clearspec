import * as React from "react"
import { ArrowUpIcon, PaperclipIcon, SquareIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { ModelPicker } from "@/components/app/model-picker"
import { ATTACH_TYPES, checkAttachments, fmtSize } from "@/lib/api"
import type { ModelOption } from "@/lib/types"

export type ComposerProps = {
  placeholder: string
  sendLabel: string
  onSend: (text: string, files: File[]) => void | Promise<void>
  disabled?: boolean
  value?: string
  onValueChange?: (v: string) => void
  models?: ModelOption[] | null
  modelsLoading?: boolean
  model?: string
  onModelChange?: (v: string) => void
  efforts?: string[] | null
  effort?: string
  onEffortChange?: (v: string) => void
  budget?: string
  onBudgetChange?: (v: string) => void
  /** The agent is working: with nothing typed, the Send button becomes Stop. */
  running?: boolean
  onStop?: () => void
}

export function Composer(p: ComposerProps) {
  const [own, setOwn] = React.useState("")
  const value = p.value ?? own
  const setValue = p.onValueChange ?? setOwn
  const ref = React.useRef<HTMLTextAreaElement>(null)
  const picker = React.useRef<HTMLInputElement>(null)
  const [files, setFiles] = React.useState<File[]>([])
  const [fileError, setFileError] = React.useState("")

  const addFiles = (picked: FileList | null) => {
    if (!picked?.length) return
    const next = [...files, ...Array.from(picked)]
    const why = checkAttachments(next)
    setFileError(why)
    if (!why) setFiles(next)
    if (picker.current) picker.current.value = ""
  }
  React.useEffect(() => { ref.current?.focus() }, [])

  const submit = async () => {
    const text = value.trim()
    if (!text || p.disabled) return
    const sent = files
    setValue("")
    setFiles([])
    setFileError("")
    await p.onSend(text, sent)
  }

  const effortItems = [{ value: "", label: "Effort: default" }, ...(p.efforts ?? []).map((e) => ({ value: e, label: `Effort: ${e}` }))]

  return (
    <form
      className="w-full rounded-2xl border bg-card p-2 shadow-sm focus-within:ring-2 focus-within:ring-ring/30"
      onSubmit={(e) => { e.preventDefault(); submit() }}
    >
      <Textarea
        ref={ref}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit() } }}
        placeholder={p.placeholder}
        rows={2}
        className="max-h-48 min-h-14 resize-none border-0 bg-transparent shadow-none focus-visible:ring-0 dark:bg-transparent"
      />
      {(files.length > 0 || fileError) && (
        <div className="flex flex-wrap items-center gap-1.5 px-1 pb-1">
          {files.map((f, i) => (
            <span key={`${f.name}-${i}`} className="inline-flex items-center gap-1 rounded-full border bg-muted/50 py-0.5 ps-2.5 pe-1 text-xs">
              <span className="max-w-40 truncate">{f.name}</span>
              <span className="text-muted-foreground">{fmtSize(f.size)}</span>
              <button type="button" aria-label={`Remove ${f.name}`} className="rounded-full p-0.5 hover:bg-muted" onClick={() => setFiles(files.filter((_, k) => k !== i))}><XIcon className="size-3" /></button>
            </span>
          ))}
          {fileError && <span role="alert" className="text-xs text-destructive">{fileError}</span>}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1.5 px-1 pt-1">
        <input ref={picker} type="file" multiple hidden accept={ATTACH_TYPES.join(",")} onChange={(e) => addFiles(e.target.files)} />
        <Button type="button" size="icon-sm" variant="ghost" aria-label="Attach files" title="Attach files (png, jpg, pdf, md, txt, csv; up to 5, 10 MB each)" disabled={p.disabled} onClick={() => picker.current?.click()}>
          <PaperclipIcon />
        </Button>
        {p.modelsLoading && (
          <span className="inline-flex items-center gap-1.5 px-2 text-xs text-muted-foreground"><Spinner className="size-3" /> Loading models…</span>
        )}
        {!p.modelsLoading && (p.models ?? []).length > 0 && p.onModelChange && (
          <ModelPicker models={p.models ?? []} value={p.model ?? ""} onChange={p.onModelChange} />
        )}
        {p.efforts && p.efforts.length > 0 && p.onEffortChange && (
          <Select items={effortItems} value={p.effort ?? ""} onValueChange={(v) => p.onEffortChange!(String(v ?? ""))}>
            <SelectTrigger size="sm" aria-label="Reasoning effort"><SelectValue /></SelectTrigger>
            <SelectContent>
              {effortItems.map((e) => <SelectItem key={e.value || "default"} value={e.value}>{e.label}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        {p.onBudgetChange && (
          <label className="inline-flex items-center gap-1 text-xs text-muted-foreground" title="The run stops when it reaches this. Not needed on a subscription login.">
            Limit $
            <Input
              type="number" min={0} step={0.5} inputMode="decimal" placeholder="none"
              value={p.budget ?? ""} onChange={(e) => p.onBudgetChange!(e.target.value)}
              aria-label="Budget limit in US dollars" className="h-7 w-20"
            />
          </label>
        )}
        <span className="flex-1" />
        {p.running && p.onStop && !value.trim() ? (
          <Button type="button" size="sm" variant="outline" onClick={p.onStop} aria-label="Stop the run">
            <SquareIcon /> Stop
          </Button>
        ) : (
          <Button type="submit" size="sm" disabled={p.disabled || !value.trim()}>
            {p.sendLabel} <ArrowUpIcon />
          </Button>
        )}
      </div>
    </form>
  )
}
