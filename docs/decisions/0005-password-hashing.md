# 0005: Passwords are hashed with Argon2id

Status: accepted, 2026-12-28

## Problem

If the database leaks, stored passwords should be as expensive as possible to guess.

## Options

1. **scrypt, built into Node.** Memory-hard and needs no dependency. We would have to
   design how the salt and costs are stored next to the hash.
2. **Argon2, built into Node.** Recent Node versions include the algorithm, with the
   same storage problem as scrypt.
3. **Argon2id through `@node-rs/argon2`.** Returns one standard string holding the
   algorithm, costs, salt and hash, and can verify it.

## Choice

Option 3, with the minimum costs from the
[OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html):
19 MiB of memory, 2 passes, 1 lane.

## Tradeoffs

- One more dependency, containing compiled code.
- Every sign-in uses 19 MiB for a moment, so many at once cost real memory.
- Costs can be raised later because each hash records its own. Old hashes would only
  be upgraded when their owner next signs in, and that is not built.
