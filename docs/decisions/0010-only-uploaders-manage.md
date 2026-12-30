# 0010: Only the uploader can share or delete a document

Status: accepted, 2026-12-30

## Problem

Who may change who sees a document, or delete it?

## Options

1. **The uploader only,** while they are still an editor or owner.
2. **The uploader and workspace owners.** Better for cleaning up, but an owner could
   open up or delete a document a colleague shared with them.
3. **Any editor who can see it.** Anyone given a restricted document could share it
   with everyone.

## Choice

Option 1. It matches decision 0001, where owners get no special access.

## Tradeoffs

- If the uploader leaves or becomes a viewer, nobody can delete or re-share the
  document. Deleting the whole workspace would remove it, but the app has no button for
  that yet.
