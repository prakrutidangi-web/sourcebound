# 0001: Workspace owners do not automatically see restricted documents

Status: accepted, 2026-12-28

## Problem

A restricted document is shared with chosen people. Should workspace owners see it
anyway?

## Options

1. **Owners see everything.** Easy to administer. "Restricted" then has a hidden
   exception that uploaders may not expect.
2. **Owners see only what they uploaded or were given.** "Restricted" means what it
   says, and the rule has no special cases.

## Choice

Option 2.

## Tradeoffs

- If the uploader leaves and nobody else has access, the document is stranded:
  nobody can open it.
- This protects against other *users* of the app. Someone who runs the server or
  the database can still read everything.
