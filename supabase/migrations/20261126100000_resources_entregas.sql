-- Groupy — recursos (Word / PowerPoint / GitHub) + entregas por bloque +
-- plantillas bloqueadas.
--
-- Direction change (CLAUDE.md, 2026-11-26): the teacher's plantilla is the
-- backbone of a class group. Three things land here:
--
-- 1. RECURSOS. A shared work tool the teacher declares in the plantilla
--    (a Word document, a PowerPoint, a GitHub repo). Stored as a `tasks` row
--    of type 'resource' — title = name, doc_type = kind ('doc' = Word,
--    'slides' = PowerPoint, 'code' = GitHub), `url` = the shared link one
--    student pastes after the guided setup. Tasks point at their resource via
--    `resource_id`; a block (milestone row) lists the resources its entrega
--    box asks for in `deliverables`. Like block_id/depends_on these are plain
--    uuids with NO FK: dangling refs are normalized on read.
--
-- 2. LOCKS. Rows copied from a plantilla carry `locked = true`. A trigger
--    refuses deleting them and changing their structure (title, description,
--    type, block, deps, resource link, deliverables). Students keep status,
--    assignees, checklist, dates, importance, map positions and the resource
--    url — and may add their own (unlocked) extra tasks. Deleting the whole
--    group (cascade) is still allowed.
--
-- 3. ENTREGAS. `block_submissions` holds one frozen delivery per (group,
--    block) — latest wins — written ONLY through `submit_block_delivery`.
--    Static copies of Word/PPT live in the private `entregas` Storage bucket
--    under <group_id>/<block_id>/<file>. The teacher reads a submission (and
--    exactly the files it references) as soon as it exists: an entrega is
--    something the group explicitly hands over, so the hard rule holds.

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------

alter table tasks
  add column url          text check (url is null or char_length(url) <= 2000),
  add column resource_id  uuid,
  add column deliverables uuid[] not null default '{}',
  add column locked       boolean not null default false;

-- `tasks` keeps table-level write grants (see realtime_sync), so the new
-- columns need no extra grant; `locked` itself is guarded by the trigger.

-- ---------------------------------------------------------------------------
-- 2. Lock trigger
-- ---------------------------------------------------------------------------

create or replace function app.guard_locked_task()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    -- Cascade from a deleted group: the parent row is already gone.
    if old.locked and exists (select 1 from groups where id = old.group_id) then
      raise exception 'LOCKED';
    end if;
    return old;
  end if;

  if old.locked and (
       new.locked       is distinct from old.locked
    or new.group_id     is distinct from old.group_id
    or new.title        is distinct from old.title
    or new.description  is distinct from old.description
    or new.type         is distinct from old.type
    or new.block_id     is distinct from old.block_id
    or new.depends_on   is distinct from old.depends_on
    or new.resource_id  is distinct from old.resource_id
    or new.deliverables is distinct from old.deliverables
    or new.doc_type     is distinct from old.doc_type
    -- A block's place in the "En orden" chain is part of the plantilla.
    or (old.type = 'milestone' and new.sort_order is distinct from old.sort_order)
  ) then
    raise exception 'LOCKED';
  end if;
  return new;
end;
$$;

create trigger tasks_guard_locked
  before update or delete on tasks
  for each row execute function app.guard_locked_task();

-- ---------------------------------------------------------------------------
-- 3. Spawn copies the new columns and locks every copied row
-- ---------------------------------------------------------------------------

create or replace function public.create_group_from_template(
  p_code text,
  p_members jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_tpl       projects%rowtype;
  v_tpl_group uuid;
  v_project_id uuid;
  v_group_id   uuid;
  v_join_code  text;
  v_members    jsonb := '[]'::jsonb;
  v_member_id  uuid;
  m jsonb;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED';
  end if;

  select * into v_tpl
  from projects
  where join_code = upper(trim(p_code)) and is_template;
  if not found then
    raise exception 'TEMPLATE_NOT_FOUND';
  end if;

  if jsonb_typeof(p_members) is distinct from 'array'
     or jsonb_array_length(p_members) < 1
     or jsonb_array_length(p_members) > 20 then
    raise exception 'MEMBERS_INVALID';
  end if;

  select g.id into v_tpl_group
  from groups g
  where g.project_id = v_tpl.id
  order by g.created_at
  limit 1;
  if v_tpl_group is null then
    raise exception 'TEMPLATE_EMPTY';
  end if;

  insert into projects (template_id, teacher_id, title, description,
                        start_date, due_at, status)
  values (v_tpl.id, v_tpl.teacher_id, v_tpl.title, v_tpl.description,
          v_tpl.start_date, v_tpl.due_at, 'active')
  returning id, join_code into v_project_id, v_join_code;

  insert into groups (project_id, name)
  values (v_project_id, v_tpl.title)
  returning id into v_group_id;

  for m in select * from jsonb_array_elements(p_members) loop
    insert into group_members (group_id, display_name, color_key)
    values (
      v_group_id,
      left(coalesce(nullif(trim(m->>'name'), ''), 'Miembro'), 100),
      left(coalesce(m->>'color_key', ''), 40)
    )
    returning id into v_member_id;
    v_members := v_members || jsonb_build_object(
      'id', v_member_id,
      'name', left(coalesce(nullif(trim(m->>'name'), ''), 'Miembro'), 100)
    );
  end loop;

  -- Copy every template row in one statement. The CTE mints one new id per
  -- source row and is referenced several times (rows, deps, block, resource,
  -- deliverables) — volatile gen_random_uuid() forces materialization, so all
  -- of them see the SAME map.
  with map as (
    select t.id as old_id, gen_random_uuid() as new_id
    from tasks t
    where t.group_id = v_tpl_group
  )
  insert into tasks (id, group_id, title, description, type, status,
                     due_date, sort_order, checklist, assignees,
                     depends_on, block_id, importance, doc_type, map_x, map_y,
                     url, resource_id, deliverables, locked)
  select
    m2.new_id,
    v_group_id,
    t.title,
    t.description,
    t.type,
    'todo',
    t.due_date,
    t.sort_order,
    -- Checklist steps travel, their ticks don't.
    (select coalesce(jsonb_agg(
       case when jsonb_typeof(item) = 'object'
            then jsonb_set(item, '{done}', 'false'::jsonb)
            else item end), '[]'::jsonb)
     from jsonb_array_elements(t.checklist) item),
    '{}',
    (select coalesce(array_agg(dm.new_id), '{}')
     from unnest(t.depends_on) dep
     join map dm on dm.old_id = dep),
    (select bm.new_id from map bm where bm.old_id = t.block_id),
    t.importance,
    t.doc_type,
    t.map_x,
    t.map_y,
    -- A teacher may pre-fill a resource (e.g. a starter repo); usually null.
    t.url,
    (select rm.new_id from map rm where rm.old_id = t.resource_id),
    (select coalesce(array_agg(dlm.new_id), '{}')
     from unnest(t.deliverables) dl
     join map dlm on dlm.old_id = dl),
    true
  from tasks t
  join map m2 on m2.old_id = t.id
  where t.group_id = v_tpl_group;

  return jsonb_build_object(
    'project_id', v_project_id,
    'group_id',   v_group_id,
    'join_code',  v_join_code,
    'members',    v_members
  );
end;
$$;

revoke execute on function public.create_group_from_template(text, jsonb) from public, anon;
grant  execute on function public.create_group_from_template(text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. block_submissions
-- ---------------------------------------------------------------------------

create table block_submissions (
  id           uuid primary key default gen_random_uuid(),
  project_id   uuid not null references projects (id) on delete cascade,
  group_id     uuid not null references groups (id) on delete cascade,
  -- The block's tasks row. No FK: a submission outlives a later block edit.
  block_id     uuid not null,
  submitted_by uuid references group_members (id) on delete set null,
  submitted_at timestamptz not null default now(),
  payload      jsonb not null,
  unique (group_id, block_id)
);

create index block_submissions_project_id_idx on block_submissions (project_id);

alter table block_submissions enable row level security;

create policy block_submissions_student_select on block_submissions
  for select to authenticated
  using (group_id in (select app.current_group_ids()));

-- Same shape as reports_teacher_select: every group spawned from a template
-- carries the template's teacher_id.
create policy block_submissions_teacher_select on block_submissions
  for select to authenticated
  using (project_id in (select id from projects where teacher_id = auth.uid()));

-- No insert/update/delete policies: writes go through the RPC only.
revoke insert, update, delete on block_submissions from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. submit_block_delivery
-- ---------------------------------------------------------------------------
-- p_items: one entry per deliverable resource of the block —
--   { "resource_id": uuid,
--     "file":   { "path": "<group>/<block>/<name>", "name": text,
--                 "size": int, "mime": text },          -- Word / PowerPoint
--     "commit": { "sha": text, "message": text, "author": text,
--                 "date": text, "url": text } }         -- GitHub
-- Everything else in the snapshot (block name + due date, resource name,
-- kind and link) is read from the rows here, never taken from the client.

create or replace function public.submit_block_delivery(
  p_group_id uuid,
  p_block_id uuid,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_member_id uuid;
  v_project   projects%rowtype;
  v_block     tasks%rowtype;
  v_res       tasks%rowtype;
  v_item      jsonb;
  v_items     jsonb := '[]'::jsonb;
  v_prefix    text;
  v_path      text;
  v_sha       text;
  v_at        timestamptz := now();
  v_rid       uuid;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED';
  end if;

  select gm.id into v_member_id
  from group_members gm
  where gm.group_id = p_group_id and gm.auth_uid = v_uid
  order by gm.created_at
  limit 1;
  if v_member_id is null then
    raise exception 'NOT_A_MEMBER';
  end if;

  select p.* into v_project
  from projects p join groups g on g.project_id = p.id
  where g.id = p_group_id;

  if v_project.is_template
     or not exists (
       select 1 from auth.users u
       where u.id = v_project.teacher_id
         and not coalesce(u.is_anonymous, false)
     ) then
    raise exception 'NO_TEACHER';
  end if;

  select * into v_block
  from tasks
  where id = p_block_id and group_id = p_group_id and type = 'milestone';
  if not found then
    raise exception 'BLOCK_NOT_FOUND';
  end if;
  if coalesce(array_length(v_block.deliverables, 1), 0) = 0 then
    raise exception 'NOTHING_TO_DELIVER';
  end if;

  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'ITEMS_INVALID';
  end if;

  v_prefix := p_group_id::text || '/' || p_block_id::text || '/';

  foreach v_rid in array v_block.deliverables loop
    select * into v_res
    from tasks
    where id = v_rid and group_id = p_group_id and type = 'resource';
    -- A deliverable whose resource was removed is simply not asked for.
    continue when not found;

    select i into v_item
    from jsonb_array_elements(p_items) i
    where i->>'resource_id' = v_rid::text
    limit 1;
    if v_item is null then
      raise exception 'MISSING_ITEM';
    end if;

    if v_res.doc_type = 'code' then
      if v_res.url is null then
        raise exception 'RESOURCE_NOT_SET_UP';
      end if;
      v_sha := lower(coalesce(v_item->'commit'->>'sha', ''));
      if v_sha !~ '^[0-9a-f]{7,40}$' then
        raise exception 'COMMIT_INVALID';
      end if;
      v_items := v_items || jsonb_build_object(
        'resource_id', v_res.id,
        'kind',        'github',
        'name',        v_res.title,
        'url',         v_res.url,
        'commit', jsonb_build_object(
          'sha',     v_sha,
          'message', left(coalesce(v_item->'commit'->>'message', ''), 2000),
          'author',  left(coalesce(v_item->'commit'->>'author', ''), 200),
          'date',    left(coalesce(v_item->'commit'->>'date', ''), 40),
          'url',     left(coalesce(v_item->'commit'->>'url', ''), 500)
        )
      );
    else
      v_path := coalesce(v_item->'file'->>'path', '');
      if left(v_path, char_length(v_prefix)) <> v_prefix
         or char_length(v_path) <= char_length(v_prefix)
         or v_path like '%..%' then
        raise exception 'FILE_INVALID';
      end if;
      v_items := v_items || jsonb_build_object(
        'resource_id', v_res.id,
        'kind',        case v_res.doc_type when 'slides' then 'powerpoint' else 'word' end,
        'name',        v_res.title,
        'url',         v_res.url,
        'file', jsonb_build_object(
          'path', v_path,
          'name', left(coalesce(v_item->'file'->>'name', ''), 300),
          'size', coalesce((v_item->'file'->>'size')::bigint, 0),
          'mime', left(coalesce(v_item->'file'->>'mime', ''), 200)
        )
      );
    end if;
    v_item := null;
  end loop;

  insert into block_submissions (project_id, group_id, block_id,
                                 submitted_by, submitted_at, payload)
  values (
    v_project.id, p_group_id, p_block_id, v_member_id, v_at,
    jsonb_build_object(
      'version',    1,
      'block_name', v_block.title,
      'due_date',   v_block.due_date,
      'items',      v_items
    )
  )
  on conflict (group_id, block_id)
  do update set payload      = excluded.payload,
                submitted_at = excluded.submitted_at,
                submitted_by = excluded.submitted_by;

  insert into activity_log (group_id, actor_member, action, note)
  values (p_group_id, v_member_id, 'block_submitted',
          left('Entrega: ' || v_block.title, 300));

  return jsonb_build_object('submitted_at', v_at);
end;
$$;

revoke execute on function public.submit_block_delivery(uuid, uuid, jsonb) from public, anon;
grant  execute on function public.submit_block_delivery(uuid, uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Storage: private bucket for the static copies
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'entregas', 'entregas', false, 26214400,  -- 25 MB
  array[
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/msword',
    'application/vnd.ms-powerpoint'
  ]
)
on conflict (id) do nothing;

-- Members upload into (and read) their own group's folder.
create policy entregas_member_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'entregas'
    and (storage.foldername(name))[1] in (select g::text from app.current_group_ids() g)
  );

create policy entregas_member_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'entregas'
    and (storage.foldername(name))[1] in (select g::text from app.current_group_ids() g)
  );

-- The teacher reads exactly the files a submission of one of their groups
-- references — never a file uploaded but not (yet) delivered.
create or replace function app.teacher_can_read_entrega(p_path text)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select auth.uid() is not null
     and not coalesce((auth.jwt()->>'is_anonymous')::boolean, true)
     and exists (
       select 1
       from block_submissions s
       join projects p on p.id = s.project_id
       where p.teacher_id = auth.uid()
         and s.payload->'items' @> jsonb_build_array(
               jsonb_build_object('file', jsonb_build_object('path', p_path)))
     );
$$;

grant execute on function app.teacher_can_read_entrega(text) to authenticated;

create policy entregas_teacher_select on storage.objects
  for select to authenticated
  using (bucket_id = 'entregas' and app.teacher_can_read_entrega(name));
