# 0006: Sign-ins are database sessions that last 7 days

Status: accepted, 2026-12-28

## Problem

The server needs to recognise a signed-in browser, and to be able to end a sign-in.

## Options

1. **Signed tokens (JWT).** No database read per request. A token stays valid until it
   expires, so signing out needs a list of cancelled tokens, which is a database read.
2. **Random tokens stored in the database.** One indexed read per request, and
   deleting the row ends the session at once.

## Choice

Option 2. The cookie holds 256 random bits and the database stores only their SHA-256
hash. A fast hash is safe here because random tokens cannot be guessed the way
passwords can. Sessions end 7 days after sign-in.

## Tradeoffs

- Every request reads the database.
- The 7 days are fixed, so active users are signed out weekly.
- A stolen cookie works until it expires or its owner signs out in that browser.
  There is no "sign out everywhere" yet.
