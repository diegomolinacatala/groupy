-- Groupy — overview/preview after the resources slice.
--
-- 1. Fix: `task_count` counted every non-milestone row, so the RECURSOS
--    (type 'resource') showed up as tasks. Now it counts type 'task' only.
-- 2. Both payloads gain `tools`: the doc_type of each resource row in order
--    ('doc' = Word, 'slides' = PowerPoint, 'code' = GitHub). The teacher home
--    and the class-code landing draw them as app logos. Template rows only —
--    a spawned group's tools (and their links) stay invisible, as before.
--
-- Bodies are otherwise identical to 20260706100000_teacher_templates.sql.

create or replace function public.get_teacher_overview()
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
  select case
    when auth.uid() is null
         or coalesce((auth.jwt()->>'is_anonymous')::boolean, true)
    then null
    else coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',          p.id,
        'title',       p.title,
        'description', p.description,
        'join_code',   p.join_code,
        'start_date',  p.start_date,
        'due_date',    p.due_at::date,
        'created_at',  p.created_at,
        'task_count', (
          select count(*)
          from tasks t
          join groups g on g.id = t.group_id
          where g.project_id = p.id and t.type = 'task'
        ),
        'tools', (
          select coalesce(jsonb_agg(t.doc_type order by t.sort_order, t.created_at), '[]'::jsonb)
          from tasks t
          join groups g on g.id = t.group_id
          where g.project_id = p.id and t.type = 'resource' and t.doc_type is not null
        ),
        'groups', coalesce((
          select jsonb_agg(jsonb_build_object(
            'join_code',  sp.join_code,
            'created_at', sp.created_at,
            'members', (
              select coalesce(jsonb_agg(jsonb_build_object(
                'display_name', gm.display_name,
                'color_key',    gm.color_key,
                'claimed',      gm.auth_uid is not null
              ) order by gm.created_at, gm.id), '[]'::jsonb)
              from group_members gm
              join groups g2 on g2.id = gm.group_id
              where g2.project_id = sp.id
            )
          ) order by sp.created_at desc)
          from projects sp
          where sp.template_id = p.id and not sp.is_template
        ), '[]'::jsonb)
      ) order by p.created_at desc)
      from projects p
      where p.teacher_id = auth.uid() and p.is_template
    ), '[]'::jsonb)
  end;
$$;

create or replace function public.get_project_by_code(p_code text)
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
  select case
    when p.is_template then jsonb_build_object(
      'kind', 'template',
      'template', jsonb_build_object(
        'id',          p.id,
        'title',       p.title,
        'description', p.description,
        'join_code',   p.join_code,
        'start_date',  p.start_date,
        'due_date',    p.due_at::date,
        'task_count', (
          select count(*)
          from tasks t
          join groups g on g.id = t.group_id
          where g.project_id = p.id and t.type = 'task'
        ),
        'tools', (
          select coalesce(jsonb_agg(t.doc_type order by t.sort_order, t.created_at), '[]'::jsonb)
          from tasks t
          join groups g on g.id = t.group_id
          where g.project_id = p.id and t.type = 'resource' and t.doc_type is not null
        )
      ),
      'is_owner', p.teacher_id = auth.uid()
        and coalesce((auth.jwt()->>'is_anonymous')::boolean, true) = false,
      'groups', coalesce((
        select jsonb_agg(jsonb_build_object(
          'join_code',  sp.join_code,
          'created_at', sp.created_at,
          'members', (
            select coalesce(jsonb_agg(jsonb_build_object(
              'display_name', gm.display_name,
              'color_key',    gm.color_key,
              'claimed',      gm.auth_uid is not null
            ) order by gm.created_at, gm.id), '[]'::jsonb)
            from group_members gm
            join groups g2 on g2.id = gm.group_id
            where g2.project_id = sp.id
          )
        ) order by sp.created_at)
        from projects sp
        where sp.template_id = p.id and not sp.is_template
      ), '[]'::jsonb),
      'my_group_code', (
        select sp.join_code
        from projects sp
        join groups g3 on g3.project_id = sp.id
        join group_members gm2 on gm2.group_id = g3.id
        where sp.template_id = p.id
          and not sp.is_template
          and gm2.auth_uid = auth.uid()
        order by gm2.created_at desc
        limit 1
      )
    )
    else jsonb_build_object(
      'kind', 'group',
      'project', jsonb_build_object(
        'id',          p.id,
        'title',       p.title,
        'description', p.description,
        'status',      p.status,
        'join_code',   p.join_code
      ),
      'members', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id',             gm.id,
          'display_name',   gm.display_name,
          'role',           gm.role,
          'color_key',      gm.color_key,
          'is_coordinator', gm.is_coordinator,
          'claimed',        gm.auth_uid is not null,
          'is_self',        gm.auth_uid is not distinct from auth.uid()
                            and gm.auth_uid is not null
        ) order by gm.created_at)
        from group_members gm
        join groups g on g.id = gm.group_id
        where g.project_id = p.id
      ), '[]'::jsonb),
      'my_member_id', (
        select gm.id
        from group_members gm
        join groups g on g.id = gm.group_id
        where g.project_id = p.id and gm.auth_uid = auth.uid()
        limit 1
      )
    )
  end
  from projects p
  where p.join_code = upper(trim(p_code));
$$;
