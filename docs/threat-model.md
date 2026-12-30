# Threat model

What an attacker might try, what stops them, and what does not. It grows with each
stage. "Tested" means an automated test covers it.

## Stolen or misused sessions

| Threat | Defence | Tested |
|---|---|---|
| A script injected into the page reads the session cookie | `HttpOnly` cookie | Yes |
| Someone reads the `sessions` table | Only token hashes are stored | Yes |
| A copied cookie is used after sign-out | Signing out deletes the session on the server | Yes |
| Another website sends requests as the signed-in user | `SameSite=Lax`, plus a check of `Sec-Fetch-Site` or `Origin` on every change | Yes |
| The cookie is read on the network | `Secure` cookie with a `__Host-` name, on unless turned off for local use | Yes |
| The browser sends a false user ID | The user comes only from the session | Yes |

**Not covered:** a cookie stolen from the device works until it expires (7 days) or its
owner signs out in that browser. A script injected into the page could still act as the
user while the page is open.

## Guessing passwords

| Threat | Defence | Tested |
|---|---|---|
| Many guesses against one account | 5 failures per email and address in 15 minutes | Yes |
| One address tries many accounts | 30 failures per address in 15 minutes | Yes |
| Many addresses attack one account | 100 failures per email in 15 minutes | No |
| A burst of parallel guesses | Attempts are recorded before they are counted | Yes |
| Learning who has an account from sign-in | Same reply, and similar work, either way | Reply only, not timing |

**Not covered:** sign-up reveals whether an email is taken, and sign-up itself is not
rate limited. Email addresses are not verified. An attacker with many addresses can
lock an account's owner out for up to 15 minutes at a time.

## Getting into someone else's workspace

| Threat | Defence | Tested |
|---|---|---|
| Opening a workspace by guessing its ID | `requireRole` on every workspace route | Yes |
| Learning that a workspace exists | Outsiders get the same 404 as for an invented ID | Yes |
| A viewer calls an owner's route directly | The server checks the role; hidden buttons are only a convenience | Yes |
| A removed member keeps working | The role is read from the database on every request | Yes |

## Still to come

Permission leaks through search and answers, malicious uploads (stage 3) and prompt
injection (stages 5 and 6).
