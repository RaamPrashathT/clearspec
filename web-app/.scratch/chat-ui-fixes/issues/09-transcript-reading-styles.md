# Agent text is readable: size, measure, contrast

Status: ready-for-agent
Type: task
Findings: F12, F38, F39, F40

## Problem

- **Size:** the user bubble is `text-sm` (14px) and agent markdown is `text-[13px]` (`timeline.tsx` ~548 vs ~596).
- **Measure:** `.prose-chat` (`index.css` ~194) has no measure, so lines run about 115 characters.
- **Contrast:** step text uses `text-muted-foreground/70` (`components/ui/trace.tsx` ~76), 3.2:1 on white, below AA.
- **Stragglers:** paragraphs end on single words.

## Change

- **One chat body size:** 14px / 20px line height for user and agent.
- **`.prose-chat`:** `max-width: 70ch` on p/li/blockquote and `text-wrap: pretty`. Headings inside prose step up by size, not only weight (h3 15px).
- **Step text:** drop the `/70` opacity in `trace.tsx`, using the muted token as is.

## Acceptance

- **Detector:** `impeccable detect --json http://localhost:8787 --viewport 1917x967` on a chat with a long answer reports no line-length, low-contrast or straggler findings from app code.
- **Browser:** user and agent text look the same size. Checked in both themes.
- **Done line:** passes.
