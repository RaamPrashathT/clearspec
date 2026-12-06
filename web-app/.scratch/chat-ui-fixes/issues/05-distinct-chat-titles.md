# Chats get short, distinct names

Status: ready-for-agent
Type: task
Findings: F7

## Problem

`chatTitle()` in `worker/src/user-hub.ts` uses the first 80 characters of the idea. `nameChat()` replaces it only when the agent sends a `title` event, which many runs never do. The 264px sidebar cuts titles at about 26 characters, so seven chats read "I have 10 react applicatio…".

## Change

- **Worker:** when the first agent turn ends (status goes idle or waiting) and the chat still has its automatic title, derive a fallback title of at most 40 characters:
  - drop leading filler ("I have", "we need to", "please", "can you", "I want to");
  - keep the first meaningful noun phrase;
  - sentence case;
  - fall back to the first 40 characters if the result is shorter than 8.

  Same rule as `nameChat`: never replace a title the developer typed, and an agent title arriving later still wins over the fallback.
- **UI** (`chat-row.tsx`): show the relative last-activity time on hover (tooltip or trailing muted text), so two similar names can be told apart.

## Acceptance

- **e2e:** with the mock agent set to skip its title event, the idea "I have 10 react applications each in their own github repo…" becomes a title of at most 40 characters that doesn't start with "I have". A developer-renamed chat keeps its name.
- **Browser:** hovering a chat row shows its last activity time.
- **Done line:** passes.
