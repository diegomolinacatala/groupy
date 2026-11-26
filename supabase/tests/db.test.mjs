// Groupy database tests — run with `npm run test:db`.
//
// Applies EVERY migration in supabase/migrations to an in-memory Postgres
// (PGlite, no Docker, no hosted project) with minimal Supabase stand-ins
// (auth.users, auth.uid(), auth.jwt(), anon/authenticated roles), then plays
// teacher / students / strangers against the RLS policies and RPCs.
// Run it before `supabase db push`: a failing migration or a broken guard
// shows up here instead of in production.

import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MIG = path.join(HERE, '..', 'migrations');

const STUBS = `
create role anon nologin; create role authenticated nologin; create role service_role nologin;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, is_anonymous boolean not null default false);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
grant usage on schema auth to anon, authenticated;
grant execute on all functions in schema auth to anon, authenticated;
grant usage on schema public to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid default auth.uid());
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
grant usage on schema storage to anon, authenticated;
grant select, insert on storage.objects to authenticated;
grant execute on all functions in schema storage to anon, authenticated;
`;

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra); }
};

await (async () => {
  const db = new PGlite();
  await db.exec(STUBS);
  for (const f of fs.readdirSync(MIG).filter((f) => f.endsWith('.sql')).sort()) {
    const sql = fs.readFileSync(path.join(MIG, f), 'utf8').replace(/create extension if not exists pgcrypto;/g, '');
    try { await db.exec(sql); console.log('migrated', f); }
    catch (e) { console.log('MIGRATION FAILED', f, e.message); process.exit(1); }
  }

  const users = {};
  for (const [k, anon] of [['T', false], ['T2', false], ['S1', true], ['S2', true], ['S3', true]]) {
    const r = await db.query('insert into auth.users (email, is_anonymous) values ($1, $2) returning id', [k + '@x.test', anon]);
    users[k] = { id: r.rows[0].id, anon };
  }
  // Run SQL as a user (or as the anon role when who === null).
  const as = async (who, sql, params = []) => {
    await db.exec('reset role');
    if (who === null) {
      await db.query("select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '', false)");
      await db.exec('set role anon');
    } else {
      const u = users[who];
      await db.query("select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)",
        [u.id, JSON.stringify({ sub: u.id, is_anonymous: u.anon })]);
      await db.exec('set role authenticated');
    }
    try { return { rows: (await db.query(sql, params)).rows }; }
    catch (e) { return { error: e.message }; }
    finally { await db.exec('reset role'); }
  };

  // 1. Teacher creates a template, adds two tasks.
  const tpl = (await as('T', 'select public.create_template() as r')).rows[0].r;
  ok('teacher creates template', !!tpl.join_code);
  let r = await as('T', "insert into tasks (group_id, title, type, status, sort_order) values ($1,'Investigar','task','todo',1),($1,'Redactar','task','todo',2) returning id", [tpl.group_id]);
  ok('teacher adds template tasks', r.rows?.length === 2, r.error);

  // 2. Student S1 spawns a group from the class code and claims "Ana".
  r = await as('S1', 'select public.create_group_from_template($1, $2::jsonb) as r',
    [tpl.join_code, JSON.stringify([{ name: 'Ana', color_key: 'indigo' }, { name: 'Beto', color_key: 'teal' }])]);
  ok('student spawns group', !!r.rows?.[0]?.r?.group_id, r.error);
  const spawn = r.rows[0].r;
  r = await as('S1', 'select public.claim_member($1) as r', [spawn.members[0].id]);
  ok('student claims seat', !r.error, r.error);

  // 3. Student works: marks a task done, assigns it.
  r = await as('S1', "update tasks set status='done', assignees=array[$2::uuid] where group_id=$1 and title='Investigar' returning id", [spawn.group_id, spawn.members[0].id]);
  ok('student edits own group task', r.rows?.length === 1, r.error);

  // 4. Before delivery the teacher sees no report and no live tasks.
  r = await as('T', 'select count(*)::int n from reports');
  ok('teacher sees no report before delivery', r.rows?.[0].n === 0, JSON.stringify(r));
  r = await as('T', 'select count(*)::int n from tasks where group_id=$1', [spawn.group_id]);
  ok('teacher cannot read live tasks (hard rule)', r.rows?.[0].n === 0, JSON.stringify(r));

  // 5. Guards.
  r = await as('S2', 'select public.submit_group_report($1)', [spawn.group_id]);
  ok('stranger cannot deliver', /NOT_A_MEMBER/.test(r.error || ''), JSON.stringify(r));
  r = await as('T', 'select public.submit_group_report($1)', [spawn.group_id]);
  ok('teacher cannot deliver', /NOT_A_MEMBER/.test(r.error || ''), JSON.stringify(r));
  r = await as(null, 'select public.submit_group_report($1)', [spawn.group_id]);
  ok('no-session (anon role) cannot call', /permission denied/.test(r.error || ''), JSON.stringify(r));

  // 6. Delivery.
  r = await as('S1', 'select public.submit_group_report($1) as r', [spawn.group_id]);
  ok('member delivers report', !!r.rows?.[0]?.r?.submitted_at, r.error);

  r = await as('T', 'select r.generated_at, r.payload, p.join_code from reports r join projects p on p.id = r.project_id');
  ok('teacher reads delivered report', r.rows?.length === 1, JSON.stringify(r).slice(0, 300));
  const payload = r.rows?.[0]?.payload;
  ok('payload has project/group/members/tasks',
    payload && payload.version === 1 && payload.project?.id && payload.group?.id && payload.members?.length === 2 && payload.tasks?.length >= 3,
    JSON.stringify(payload).slice(0, 200));
  ok('payload strips auth_uid', payload && payload.members.every((m) => !('auth_uid' in m)));
  ok('payload carries the done task', payload && payload.tasks.some((t) => t.title === 'Investigar' && t.status === 'done'));
  ok('teacher maps report to group code', r.rows?.[0]?.join_code === spawn.join_code);

  r = await as('S1', 'select status from projects where id = $1', [spawn.project_id]);
  ok('project status moves to in_review', r.rows?.[0]?.status === 'in_review', JSON.stringify(r));

  r = await as('T', 'select count(*)::int n from tasks where group_id=$1', [spawn.group_id]);
  ok('teacher still cannot read live tasks', r.rows?.[0].n === 0);

  // 7. Visibility of the report row.
  r = await as('S1', 'select count(*)::int n from reports');
  ok('member sees own report row', r.rows?.[0].n === 1, JSON.stringify(r));
  r = await as('S2', 'select count(*)::int n from reports');
  ok('stranger sees no report', r.rows?.[0].n === 0, JSON.stringify(r));
  r = await as('T2', 'select count(*)::int n from reports');
  ok('other teacher sees no report', r.rows?.[0].n === 0, JSON.stringify(r));

  // 8. Re-delivery upserts.
  r = await as('S1', 'select public.submit_group_report($1) as r', [spawn.group_id]);
  ok('re-delivery succeeds', !r.error, r.error);
  r = await as('T', 'select count(*)::int n from reports');
  ok('re-delivery keeps one row', r.rows?.[0].n === 1);

  // 9. Direct writes to reports stay impossible for students.
  r = await as('S1', "insert into reports (project_id, group_id, payload) values ($1,$2,'{}') returning id", [spawn.project_id, spawn.group_id]);
  ok('student cannot insert reports directly', !!r.error, JSON.stringify(r));
  r = await as('S1', "update reports set payload='{}' returning id");
  ok('student cannot tamper with delivered report', r.error ? true : r.rows.length === 0, JSON.stringify(r));

  // 10. Wizard project (no teacher) → NO_TEACHER.
  const wizardPayload = {
    title: 'Solo', description: '', startDate: null, dueDate: null,
    members: [{ id: '11111111-1111-4111-8111-111111111111', name: 'Caro', email: '', role: '', colorKey: 'amber', isCoordinator: false }],
    blocks: [], modules: [],
  };
  r = await as('S3', 'select public.create_project_with_group($1::jsonb) as r', [JSON.stringify(wizardPayload)]);
  ok('wizard project created', !!r.rows?.[0]?.r, r.error);
  const wiz = r.rows?.[0]?.r;
  if (wiz) {
    const g = await db.query('select gm.id, gm.group_id from group_members gm join groups g on g.id=gm.group_id where g.project_id=$1', [wiz.project_id]);
    await as('S3', 'select public.claim_member($1)', [g.rows[0].id]);
    r = await as('S3', 'select public.submit_group_report($1)', [g.rows[0].group_id]);
    ok('wizard project cannot deliver (no teacher)', /NO_TEACHER/.test(r.error || ''), JSON.stringify(r));
  }

  // 11. Changing devices: release_member frees a seat for re-claiming.
  for (const [k, anon] of [['S1b', true]]) {
    const u = await db.query('insert into auth.users (email, is_anonymous) values ($1, $2) returning id', [k + '@x.test', anon]);
    users[k] = { id: u.rows[0].id, anon };
  }
  const ana = spawn.members[0].id;
  const beto = spawn.members[1].id;
  r = await as('S1b', 'select public.claim_member($1)', [ana]);
  ok('second device cannot take a claimed seat', /ALREADY_CLAIMED/.test(r.error || ''), JSON.stringify(r));
  r = await as('S2', 'select public.release_member($1)', [ana]);
  ok('outsider cannot release a seat', /NOT_A_MEMBER/.test(r.error || ''), JSON.stringify(r));
  r = await as('T', 'select public.release_member($1)', [ana]);
  ok('teacher cannot release a seat', /NOT_A_MEMBER/.test(r.error || ''), JSON.stringify(r));
  r = await as(null, 'select public.release_member($1)', [ana]);
  ok('no-session cannot release', /permission denied/.test(r.error || ''), JSON.stringify(r));
  r = await as('S1', 'select public.release_member($1) as r', [ana]);
  ok('member releases own seat', !r.error, r.error);
  r = await as('S1', 'select count(*)::int n from tasks where group_id=$1', [spawn.group_id]);
  ok('released device loses group access', r.rows?.[0].n === 0, JSON.stringify(r));
  r = await as('S1b', 'select public.claim_member($1)', [ana]);
  ok('new device claims the freed seat', !r.error, r.error);
  r = await as('S1b', 'select count(*)::int n from tasks where group_id=$1', [spawn.group_id]);
  ok('new device sees the group work', r.rows?.[0].n >= 3, JSON.stringify(r));
  // A teammate (now S1b as Ana) frees Beto's seat after S3 claims it.
  r = await as('S3', 'select public.claim_member($1)', [beto]);
  ok('teammate claims Beto', !r.error, r.error);
  r = await as('S1b', 'select public.release_member($1)', [beto]);
  ok('teammate can release another seat', !r.error, r.error);
  r = await as('S1b', "select (select auth_uid from group_members where id=$1) is null as freed", [beto]);
  ok('released seat is unclaimed', r.rows?.[0]?.freed === true, JSON.stringify(r));
  r = await db.query("select action, note from activity_log where group_id=$1 and action='seat_released' order by created_at", [spawn.group_id]);
  ok('every release is audited', r.rows.length === 2 && r.rows[0].note === 'Cambio de dispositivo' && r.rows[1].note === 'Acceso liberado: Beto', JSON.stringify(r.rows));
  r = await as('S1', 'select public.release_member($1)', ['00000000-0000-4000-8000-000000000000']);
  ok('unknown member id is reported', /MEMBER_NOT_FOUND/.test(r.error || ''), JSON.stringify(r));

  // 13. Recursos + entregas por bloque + plantillas bloqueadas.
  const tpl2 = (await as('T', 'select public.create_template() as r')).rows[0].r;
  r = await as('T', "select id from tasks where group_id=$1 and type='milestone'", [tpl2.group_id]);
  const tplBlock = r.rows[0].id;
  r = await as('T', `insert into tasks (group_id, title, type, status, sort_order, doc_type) values
      ($1,'Memoria','resource','todo',0,'doc'),($1,'Repositorio','resource','todo',1,'code') returning id, title`, [tpl2.group_id]);
  ok('teacher declares resources', r.rows?.length === 2, r.error);
  const tplDoc = r.rows.find((x) => x.title === 'Memoria').id;
  const tplRepo = r.rows.find((x) => x.title === 'Repositorio').id;
  r = await as('T', "insert into tasks (group_id, title, type, status, sort_order, block_id, resource_id) values ($1,'Redactar intro','task','todo',2,$2,$3) returning id", [tpl2.group_id, tplBlock, tplDoc]);
  ok('teacher links a task to a resource', r.rows?.length === 1, r.error);
  r = await as('T', 'update tasks set deliverables=array[$2::uuid,$3::uuid], due_date=$4 where id=$1 returning id', [tplBlock, tplDoc, tplRepo, '2026-12-15']);
  ok('teacher defines the block entrega', r.rows?.length === 1, r.error);
  r = await as('T', "update tasks set title='Memoria' where id=$1 returning id", [tplDoc]);
  ok('template rows stay editable (unlocked)', r.rows?.length === 1, r.error);

  r = await as('S2', 'select public.create_group_from_template($1, $2::jsonb) as r',
    [tpl2.join_code, JSON.stringify([{ name: 'Carla', color_key: 'rose' }])]);
  const g2 = r.rows?.[0]?.r;
  ok('student spawns resource group', !!g2?.group_id, r.error);
  await as('S2', 'select public.claim_member($1)', [g2.members[0].id]);
  r = await as('S2', 'select id, type::text as type, title, locked, resource_id, deliverables, block_id from tasks where group_id=$1', [g2.group_id]);
  const rows2 = r.rows || [];
  const gBlock = rows2.find((x) => x.type === 'milestone');
  const gDoc = rows2.find((x) => x.title === 'Memoria');
  const gRepo = rows2.find((x) => x.title === 'Repositorio');
  const gTask = rows2.find((x) => x.title === 'Redactar intro');
  ok('spawn copies resources', !!gDoc && !!gRepo && gDoc.id !== tplDoc, JSON.stringify(rows2));
  ok('spawn locks every copied row', rows2.length === 4 && rows2.every((x) => x.locked), JSON.stringify(rows2));
  ok('spawn remaps resource_id', gTask?.resource_id === gDoc?.id && gTask?.block_id === gBlock?.id, JSON.stringify(gTask));
  ok('spawn remaps deliverables', gBlock?.deliverables?.length === 2 && gBlock.deliverables.includes(gDoc.id) && gBlock.deliverables.includes(gRepo.id), JSON.stringify(gBlock));

  r = await as('S2', "update tasks set title='Otra cosa' where id=$1", [gTask.id]);
  ok('student cannot rename a locked task', /LOCKED/.test(r.error || ''), JSON.stringify(r));
  r = await as('S2', 'delete from tasks where id=$1', [gTask.id]);
  ok('student cannot delete a locked task', /LOCKED/.test(r.error || ''), JSON.stringify(r));
  r = await as('S2', 'update tasks set locked=false where id=$1', [gTask.id]);
  ok('student cannot unlock a row', /LOCKED/.test(r.error || ''), JSON.stringify(r));
  r = await as('S2', 'update tasks set deliverables=$2 where id=$1', [gBlock.id, '{}']);
  ok('student cannot change the entrega box', /LOCKED/.test(r.error || ''), JSON.stringify(r));
  r = await as('S2', "update tasks set status='done', assignees=array[$2::uuid], importance=8, map_x=0.5 where id=$1 returning id", [gTask.id, g2.members[0].id]);
  ok('student still works on a locked task', r.rows?.length === 1, r.error);
  r = await as('S2', "update tasks set url='https://upvedues-my.sharepoint.com/:w:/g/x' where id=$1 returning id", [gDoc.id]);
  ok('student sets up a locked resource (url)', r.rows?.length === 1, r.error);
  r = await as('S2', "insert into tasks (group_id, title, type, status, sort_order, block_id) values ($1,'Extra mía','task','todo',9,$2) returning id", [g2.group_id, gBlock.id]);
  ok('student adds an extra task', r.rows?.length === 1, r.error);
  r = await as('S2', 'delete from tasks where id=$1 returning id', [r.rows?.[0]?.id]);
  ok('student deletes own extra task', r.rows?.length === 1, r.error);

  // Entrega.
  const prefix = `${g2.group_id}/${gBlock.id}/`;
  r = await as('S2', "insert into storage.objects (bucket_id, name) values ('entregas', $1) returning id", [prefix + 'memoria.pdf']);
  ok('member uploads into own group folder', r.rows?.length === 1, r.error);
  r = await as('S1b', "insert into storage.objects (bucket_id, name) values ('entregas', $1) returning id", [prefix + 'intruso.pdf']);
  ok('outsider cannot upload into the folder', !!r.error, JSON.stringify(r));

  const goodItems = [
    { resource_id: gDoc.id, file: { path: prefix + 'memoria.pdf', name: 'memoria.pdf', size: 1234, mime: 'application/pdf' } },
    { resource_id: gRepo.id, commit: { sha: 'abc1234def', message: 'Primera version', author: 'carla', date: '2026-12-01T10:00:00Z', url: 'https://github.com/o/r/commit/abc1234def' } },
  ];
  r = await as('T', 'select count(*)::int n from storage.objects');
  ok('teacher cannot see undelivered uploads', r.rows?.[0].n === 0, JSON.stringify(r));
  r = await as('S2', 'select public.submit_block_delivery($1,$2,$3::jsonb)', [g2.group_id, gBlock.id, JSON.stringify(goodItems)]);
  ok('repo not set up is refused', /RESOURCE_NOT_SET_UP/.test(r.error || ''), JSON.stringify(r));
  await as('S2', "update tasks set url='https://github.com/o/r' where id=$1", [gRepo.id]);
  r = await as('S2', 'select public.submit_block_delivery($1,$2,$3::jsonb)', [g2.group_id, gBlock.id, JSON.stringify([goodItems[0]])]);
  ok('missing deliverable is refused', /MISSING_ITEM/.test(r.error || ''), JSON.stringify(r));
  r = await as('S2', 'select public.submit_block_delivery($1,$2,$3::jsonb)', [g2.group_id, gBlock.id,
    JSON.stringify([{ ...goodItems[0], file: { path: 'otro/grupo/x.pdf' } }, goodItems[1]])]);
  ok('file outside the folder is refused', /FILE_INVALID/.test(r.error || ''), JSON.stringify(r));
  r = await as('S2', 'select public.submit_block_delivery($1,$2,$3::jsonb)', [g2.group_id, gBlock.id,
    JSON.stringify([goodItems[0], { ...goodItems[1], commit: { sha: 'nope' } }])]);
  ok('bad commit sha is refused', /COMMIT_INVALID/.test(r.error || ''), JSON.stringify(r));
  r = await as('T', 'select public.submit_block_delivery($1,$2,$3::jsonb)', [g2.group_id, gBlock.id, JSON.stringify(goodItems)]);
  ok('teacher cannot submit an entrega', /NOT_A_MEMBER/.test(r.error || ''), JSON.stringify(r));
  r = await as('S2', 'select public.submit_block_delivery($1,$2,$3::jsonb) as r', [g2.group_id, gBlock.id, JSON.stringify(goodItems)]);
  ok('member submits the block entrega', !!r.rows?.[0]?.r?.submitted_at, r.error);

  r = await as('T', 'select payload from block_submissions where group_id=$1', [g2.group_id]);
  const sp = r.rows?.[0]?.payload;
  ok('teacher reads the entrega', !!sp?.block_name, JSON.stringify(r).slice(0, 300));
  ok('entrega snapshots resource links from rows', sp?.items?.length === 2
    && sp.items.find((i) => i.kind === 'github')?.url === 'https://github.com/o/r'
    && sp.items.find((i) => i.kind === 'word')?.url?.includes('sharepoint'), JSON.stringify(sp));
  ok('entrega keeps the due date', String(sp?.due_date || '').startsWith('2026-12-15'), JSON.stringify(sp));
  r = await as('T', 'select name from storage.objects');
  ok('teacher reads exactly the delivered file', r.rows?.length === 1 && r.rows[0].name === prefix + 'memoria.pdf', JSON.stringify(r));
  r = await as('T2', 'select count(*)::int n from block_submissions');
  ok('other teacher sees no entrega', r.rows?.[0].n === 0);
  r = await as('T2', 'select count(*)::int n from storage.objects');
  ok('other teacher reads no file', r.rows?.[0].n === 0);
  r = await as('S1b', 'select count(*)::int n from block_submissions where group_id=$1', [g2.group_id]);
  ok('stranger sees no entrega', r.rows?.[0].n === 0);
  r = await as('S2', "insert into block_submissions (project_id, group_id, block_id, payload) values ($1,$2,$3,'{}') returning id", [g2.project_id, g2.group_id, gBlock.id]);
  ok('student cannot write block_submissions directly', !!r.error, JSON.stringify(r));
  r = await as('S2', 'select public.submit_block_delivery($1,$2,$3::jsonb) as r', [g2.group_id, gBlock.id, JSON.stringify(goodItems)]);
  r = await as('S2', 'select count(*)::int n from block_submissions where group_id=$1', [g2.group_id]);
  ok('re-submission keeps one row', r.rows?.[0].n === 1, JSON.stringify(r));
  r = await as('T', 'select count(*)::int n from tasks where group_id=$1', [g2.group_id]);
  ok('teacher still cannot read live tasks of a resource group', r.rows?.[0].n === 0);

  // 14. Overview/preview count tasks only and list the template's tools.
  r = await as('T', 'select public.get_teacher_overview() as r');
  const ov2 = r.rows?.[0]?.r?.find((t) => t.join_code === tpl2.join_code);
  ok('overview task_count excludes resources', ov2?.task_count === 1, JSON.stringify(ov2).slice(0, 200));
  ok('overview lists template tools', JSON.stringify(ov2?.tools) === JSON.stringify(['doc', 'code']), JSON.stringify(ov2?.tools));
  r = await as('S3', 'select public.get_project_by_code($1) as r', [tpl2.join_code]);
  ok('class-code preview lists tools', JSON.stringify(r.rows?.[0]?.r?.template?.tools) === JSON.stringify(['doc', 'code']) && r.rows[0].r.template.task_count === 1, JSON.stringify(r).slice(0, 300));

  // 12. Existing behaviour still intact.
  r = await as('T', 'select public.get_teacher_overview() as r');
  ok('teacher overview still works', Array.isArray(r.rows?.[0]?.r) && r.rows[0].r.some((t) => t.groups.length === 1), JSON.stringify(r).slice(0, 200));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
