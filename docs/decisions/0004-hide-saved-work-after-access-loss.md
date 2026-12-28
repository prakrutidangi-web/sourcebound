# 0004: Saved work is hidden when access to a source is lost

Status: accepted, 2026-12-28

## Problem

A saved answer or report can quote a restricted document. What happens when its
reader later loses access to that document?

## Options

1. **Keep showing it.** The person already read it once, but the app would keep
   serving restricted text to someone who no longer has permission.
2. **Remove only the citations.** The wording can still reveal the content.
3. **Hide the whole item while any source is not visible.**

## Choice

Option 3. "Source" means every document given to the model, not only the cited ones,
because uncited text can also shape an answer.

A deleted document counts as not visible. That is why `answer_sources` and
`agent_sources` store a document ID without a foreign key: cascading the delete would
erase the evidence that the document was used and make the answer readable again.

## Tradeoffs

- People can lose sight of their own work.
- Deleting one document hides every saved answer that used it.
- The app cannot take back what someone already read or copied.
