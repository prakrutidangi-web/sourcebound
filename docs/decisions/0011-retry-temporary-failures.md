# 0011: Only temporary failures are retried

Status: accepted, 2026-12-30

## Problem

Processing can fail because of the file (damaged, password-protected) or because of the
surroundings (lost connection, crashed worker).

## Options

1. **Retry everything.** One rule, but people wait through several pointless attempts
   before learning that their file is unreadable.
2. **Retry only what could succeed next time.**

## Choice

Option 2. Problems we recognise in the file fail at once with a reason. Anything
unexpected is tried up to 5 times, waiting 10, 20, 40 and 80 seconds.

A worker that dies cannot report anything, so each claim has a 3 minute lease. When it
runs out, another worker may take the job.

## Tradeoffs

- After a crash, a document waits up to 3 minutes before it is retried.
- An unrecognised problem with a file is retried pointlessly before it fails.
- A file that takes too long is treated as unreadable, even if the machine was just
  busy.
