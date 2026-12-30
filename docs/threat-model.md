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

## Reading documents without permission

| Threat | Defence | Tested |
|---|---|---|
| Opening a restricted document by its ID | Every read goes through `visible_documents` | Yes: list, details, text and file |
| Learning that a restricted document exists | Same 404 as for an invented ID | Yes |
| Keeping access after a share is removed | Checked on every request | Yes |
| Old shares returning when a document is restricted again | Names are deleted when it is opened to everyone | Yes |
| Changing sharing without being the uploader | Checked on the server | Yes |

**Not covered:** the app cannot take back what someone already read or downloaded.

## Malicious uploads

| Threat | Defence | Tested |
|---|---|---|
| A file that lies about its type | Type comes from the name and content, not the browser's claim | Yes |
| Huge files | 10 MB limit in the API and the database; role checked before reading | Limit yes, order no |
| A PDF that hangs the parser | 60 second limit | Yes |
| A small PDF that expands to use all memory | 1 GB limit per file, on Linux only | By hand, in the container |
| A PDF that exploits the parser | Pure Python parser in a separate process without secrets | Secrets yes |
| A file that keeps crashing the worker | At most 5 attempts | Yes |
| HTML or scripts in a document running on our site | Shown as plain text; originals only as sandboxed downloads | Headers yes, page by hand |

**Not covered:** files are not scanned for viruses, so someone could share an infected
PDF. There is no limit on how many files a person uploads. The parsing process can still
use the network and read files in its container.

## Still to come

Permission leaks through search and answers (stages 4 and 5) and prompt injection
(stages 5 and 6).
