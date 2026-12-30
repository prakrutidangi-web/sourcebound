-- Turns a question into a full-text query that matches passages containing ANY of its
-- words. PostgreSQL's own plainto_tsquery requires every word, so one word missing
-- from a passage would hide it.
--
--   any_word_query('How long do keys last?')  ->  'key' | 'last' | 'long'
--
-- Common words such as "how" and "do" are dropped. If nothing is left, the result is an
-- empty query, which matches nothing.
--
-- The words come from to_tsvector, so they are already in the form chunks.search_vector
-- uses. They are quoted before the cast, so nothing in a question can act as query syntax.
create function any_word_query(p_question text)
returns tsquery
language sql
stable
as $$
  select coalesce(
    string_agg(
      '''' || replace(replace(lexeme, '\', '\\'), '''', '''''') || '''', ' | ' order by lexeme
    ), ''
  )::tsquery
  from unnest(to_tsvector('english'::regconfig, p_question))
$$;
