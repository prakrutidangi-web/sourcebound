# 0007: Owners add members by email address

Status: accepted, 2026-12-28

## Problem

People need a way into a workspace someone else created.

## Options

1. **Email invitations.** What most products do. Needs an email service, expiring
   invitation links and a way to accept them.
2. **Share links.** No email service, but anyone who gets the link can join.
3. **An owner adds an existing account by email.**

## Choice

Option 3. It keeps the project runnable without outside services.

## Tradeoffs

- An owner can find out whether an email has an account. Sign-up reveals this too.
- People are added without being asked, though they can leave.
- Email addresses are not verified, so an owner cannot be sure that the person behind
  an address really controls it.
