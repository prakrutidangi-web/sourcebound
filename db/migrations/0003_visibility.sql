-- THE visibility rule: which documents may this user see?
--
-- This is the only place the rule is written. Every list, search, answer,
-- summary and agent tool must join to it:
--
--   select c.*
--   from chunks c
--   join visible_documents($1) v on v.document_id = c.document_id
--
-- A document is visible when BOTH of these are true:
--   1. The user is currently a member of the document's workspace.
--   2. At least one of these holds:
--        - the document's visibility is 'workspace'
--        - the user uploaded it
--        - the user has a row in document_grants for it
--
-- Workspace owners get no special access (docs/decisions/0001).
-- Each document must appear at most once, or joins would return duplicates.

create function visible_documents(p_user_id uuid)
returns table (document_id uuid)
language sql
stable
as $$
  select d.id
  from documents d
  join workspace_members m
    on m.workspace_id = d.workspace_id
   and m.user_id = p_user_id
  where d.visibility = 'workspace'
     or d.uploaded_by = p_user_id
     or exists (
       select 1
       from document_grants g
       where g.document_id = d.id
         and g.user_id = p_user_id
     )
$$;
