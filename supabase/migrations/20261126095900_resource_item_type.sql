-- Groupy — a RECURSO (Word / PowerPoint / GitHub) is stored as a `tasks` row
-- of type 'resource', the same piggyback blocks use with 'milestone'.
--
-- Its own migration on purpose: a new enum value cannot be USED inside the
-- transaction that adds it, and the next migration (resources + entregas)
-- does use it.

alter type item_type add value if not exists 'resource';
