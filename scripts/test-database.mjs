// 在临时 PostgreSQL 里模拟 Auth 表和请求角色。全程不访问网络或真实项目。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { migrationSQL } from "./database.mjs";
import { verifySchema } from "./deploy-database.mjs";

const auth = `
  create role anon;
  create role authenticated;
  create role service_role bypassrls;
  create schema auth;
  create table auth.users(id uuid primary key, email text unique, raw_user_meta_data jsonb,
    email_confirmed_at timestamptz, email_change text default '', phone_change text default '',
    is_anonymous boolean not null default false, banned_until timestamptz, deleted_at timestamptz);
  create table auth.sessions(id uuid primary key, user_id uuid references auth.users(id) on delete cascade,
    not_after timestamptz);
  create function auth.jwt() returns jsonb language sql stable as
    $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role;
  create schema storage;
  create table storage.buckets(id text primary key, name text, public boolean);
  create table storage.objects(id uuid primary key default gen_random_uuid(),
    bucket_id text, name text, metadata jsonb, unique (bucket_id, name));
  alter table storage.objects enable row level security;
  grant usage on schema storage to anon, authenticated, service_role;
  grant all on all tables in schema storage to anon, authenticated, service_role;
`;
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [student, other, mentor, admin, pending, stranger, rejected, unregistered, platform] =
  [1,2,3,4,5,6,7,8,9].map(id);
const axes = '{"curiosity":50,"rigor":50,"critique":50,"hands":50,"express":50,"persist":50}';
let checks = 0;
const operation = (file) => readFileSync(new URL(`../supabase/operations/${file}.sql`, import.meta.url), "utf8");

async function check(db) {
  const exec = (sql) => db.exec(sql);
  const as = (uid) => exec(`reset role; set request.jwt.claim.sub = '${uid || ""}';
    set role ${uid ? "authenticated" : "anon"}`);
  async function equal(sql, expected) {
    const { rows } = await db.query(sql);
    assert.equal(Object.values(rows[0])[0], expected, sql);
    checks++;
  }
  async function denied(sql, code = "42501") {
    await assert.rejects(exec(sql), (error) => error.code === code, sql);
    checks++;
  }
  await equal("select count(*)::int from pg_tables where schemaname = 'public' and not rowsecurity", 0);
  await equal("select count(*)::int from pg_tables where schemaname = 'public'", 35);
  await equal("select count(*)::int from pg_proc where pronamespace='public'::regnamespace and prosecdef", 0);
  await equal("select count(*)::int from public.invitations where expires_at > now() or expires_at is null", 0);
  await exec(`insert into auth.users(id,email,email_confirmed_at) values ('${id(40)}','staff@example.org',now())`);
  await exec(operation("provision_staff").replace("在这里填写工作人员的 Auth UID", id(40)));
  await equal(`select role from public.profiles where id='${id(40)}' and status='approved'`, "super_admin");
  const [issue] = await exec(operation("create_student_invites"));
  assert.match(issue.rows[0].code, /^[A-F0-9]{32}$/);
  await equal("select count(*)::int from invitations where role='student' and expires_at>now()", 1);
  await exec(`
    insert into auth.users(id,email) values ${[student,other,mentor,admin,stranger,rejected,unregistered,platform]
      .map((uid) => `('${uid}','${uid}@example.org')`).join(",")};
    insert into profiles(id, real_name, role, status) values
      ('${mentor}', '导师甲', 'mentor', 'approved'), ('${stranger}', '导师乙', 'mentor', 'approved'),
      ('${admin}', '内容管理员', 'admin', 'approved'), ('${platform}', '平台管理员', 'super_admin', 'approved'),
      ('${student}', '甲', 'student', 'approved'), ('${other}', '乙', 'student', 'approved'),
      ('${rejected}', '丙', 'student', 'rejected');
    update profiles set mentor_id='${mentor}' where id='${student}';
    insert into invitations(code, role, expires_at) values ('TEST-ONCE','student',now()+interval '1 day'),
      ('EXPIRED','student',now()-interval '1 day'), ('STAFF','mentor',null);
    insert into modules(code,layer,name,status) values ('DRAFT',1,'未发布','draft');
    insert into module_videos(module_id,title,url) select id,'草稿视频','https://example.org' from modules where code='DRAFT';
  `);
  const signup = (uid, code) => `insert into auth.users(id,email,raw_user_meta_data)
    values ('${uid}', '${uid}@example.org', '{"invite_code":"${code}","role":"super_admin","status":"approved"}')`;
  const [studentRequest, mentorRequest, deniedMentor, invalidRequest] = [10,11,12,13].map(id);
  const apply = (uid, account_type, options = {}, email = uid + "@example.org") => `
    insert into auth.users(id,email,raw_user_meta_data) values ('${uid}', '${email}', '${JSON.stringify({
      account_type, role: "super_admin", status: "approved", mentor_id: mentor, username: "forged", ...options,
    })}')`;
  for (const accountType of ["admin", "super_admin", "teacher", "", null, ["mentor"]]) {
    await denied(apply(invalidRequest, accountType), "22023");
  }
  await denied(apply(invalidRequest, "student", {}, " "), "22023");
  await denied(apply(invalidRequest, "mentor", { invite_code: "TEST-ONCE" }), "22023");
  await equal(`select count(*)::int from auth.users where id='${invalidRequest}'`, 0);
  await equal("select count(*)::int from invitations where code='TEST-ONCE' and used_by is null", 1);
  await exec(apply(studentRequest, "student", { real_name: "  新同学  " }, "STUDENT@example.org"));
  await exec(apply(mentorRequest, "mentor", {}, "Mentor@example.org"));
  await exec(apply(deniedMentor, "mentor"));
  await equal(`select role::text||':'||status||':'||real_name||':'||username from profiles
    where id='${studentRequest}' and mentor_id is null and invited_code is null`, "student:pending:新同学:student@example.org");
  await exec(`update auth.users set raw_user_meta_data='{"account_type":"super_admin","status":"approved"}'
    where id='${mentorRequest}'`);
  await equal(`select role::text||':'||status||':'||real_name||':'||username from profiles
    where id='${mentorRequest}' and mentor_id is null and invited_code is null`, "mentor:pending:mentor:mentor@example.org");
  await equal("select has_function_privilege('authenticated','app_private.register_account()','execute')", false);
  await equal("select has_function_privilege('anon','app_private.register_account()','execute')", false);

  // 尚未升级的客户端仍能使用有效的旧学生码。
  for (const code of ["STU2026","SUP2026","EXPIRED","STAFF","NONE"]) await denied(signup(pending, code), "P0001");
  await exec(signup(pending, " test-once "));
  await denied(signup(id(99), "TEST-ONCE"), "P0001");
  await equal(`select count(*)::int from auth.users where id='${id(99)}'`, 0);
  await equal(`select used_by from invitations where code='TEST-ONCE'`, pending);
  await as(null);
  await denied("select * from roles");
  await denied("select * from invitations");
  await denied("select * from profiles");
  await denied("select * from my_origin_archive()");
  for (const uid of [unregistered, pending, rejected, studentRequest, mentorRequest]) {
    await as(uid);
    await equal("select count(*)::int from modules", 0);
    await equal("select count(*)::int from profiles", uid === unregistered ? 0 : 1);
    await denied(`insert into thought_notes(student_id, title, content) values ('${uid}','标题','内容')`);
    await denied("update profiles set role='super_admin'");
    await equal("with changed as (update profiles set status='approved' returning id) select count(*)::int from changed", 0);
  }
  await as(admin);
  await equal(`select role::text||':'||status from profiles where id='${pending}'`, "student:pending");
  await denied("update profiles set role='mentor'");
  const review = (uid, status) => `with changed as (update profiles set status='${status}' where id='${uid}'
    returning id) select count(*)::int from changed`;
  await equal("select count(*)::int from profiles where role='mentor'", 0);
  await equal(review(mentorRequest, "approved"), 0);
  await equal(review(deniedMentor, "rejected"), 0);
  await equal(review(studentRequest, "approved"), 1);
  await equal(`with changed as (update profiles set status='approved' where id='${pending}' returning id)
    select count(*)::int from changed`, 1);
  await equal("select count(*)::int from audit_logs", 0);
  await as(mentor);
  await equal(review(mentorRequest, "approved"), 0);
  await as(platform);
  await equal(`select actor_id from audit_logs where entity_id='${pending}'`, admin);
  await equal("select count(*)::int from profiles where role='mentor' and status='pending'", 2);
  await denied("update profiles set role='admin'");
  await equal(review(mentorRequest, "approved"), 1);
  await equal(review(deniedMentor, "rejected"), 1);
  await equal(review(deniedMentor, "approved"), 0);
  await equal(review(mentorRequest, "rejected"), 0);
  await equal(`select actor_id from audit_logs where entity_id='${mentorRequest}'`, platform);
  await as(deniedMentor);
  await equal("select count(*)::int from modules", 0);
  await equal("select app_private.auth_role()", null);
  await as(mentorRequest);
  await equal("select app_private.auth_role()", "mentor");
  await equal("select count(*)::int from profiles", 1);
  await as(studentRequest);
  await equal("select app_private.auth_role()", "student");
  await as(pending);
  await equal("select count(*)::int from modules", 30);
  await as(student);
  await equal("select count(*)::int from module_videos", 0);
  await equal("select count(*)::int from profiles", 1);
  await denied("select * from invitations");
  await denied("update profiles set mentor_id=null");
  await denied(`insert into voice_wall_quotes(quote,submitted_by,status) values ('冒名','${student}','published')`);
  await denied(`insert into voice_wall_quotes(quote,submitted_by) values ('冒名','${other}')`);
  await exec(`insert into voice_wall_quotes(quote,submitted_by) values ('待审核','${student}')`);
  await equal("select count(*)::int from voice_wall_quotes", 2);
  await exec(`
    insert into thought_notes(student_id,title,content) values ('${student}','问题','内容');
    insert into hard_bone_records(student_id,outcome,content) values ('${student}','换路子','过程');
    insert into oath_signatures(student_id,rules_agreed) values ('${student}','["确认"]');
    insert into origin_archives(student_id,content) values ('${student}','给未来的自己');
    insert into energy_flow_answers(student_id,case_key,answer) values ('${student}','biomass','思路');
    insert into module_progress(student_id,module_id,checked_items)
      select '${student}',id,array['自查'] from modules where code='1-1';
    insert into submissions(student_id,title) values ('${student}','练习');
  `);
  await denied("select content from origin_archives");
  await equal("select content from my_origin_archive()", null);
  await denied("delete from oath_signatures");
  await denied(`insert into thought_notes(student_id,title,content,status) values ('${student}','伪造','批改','reviewed')`);
  await equal("with changed as (update thought_notes set verdict='ok' returning id) select count(*)::int from changed", 0);
  await denied("update submissions set status='reviewed'");
  const save = (json) => `insert into cognitive_profiles(student_id,current) values ('${student}','${json}')
    on conflict(student_id) do update set student_id=excluded.student_id,current=excluded.current`;
  await exec(save(axes));
  await exec(save(axes.replace("50","80")));
  await equal("select baseline->>'curiosity'||'/'||(current->>'curiosity') from cognitive_profiles", "50/80");
  await denied(save("{}"), "23514");
  await denied("update cognitive_profiles set baseline='{}'");
  const grant = (actor) => `insert into mentor_skill_grants(student_id, pack_id, granted_by)
    select '${student}',id,'${actor}' from skill_tags limit 1`;
  await denied(grant(student));
  await denied("insert into skill_tag_sources default values");

  for (const uid of [other, stranger, admin]) {
    await as(uid);
    for (const table of ["thought_notes","hard_bone_records","cognitive_profiles","submissions","my_origin_archive()"]) {
      await equal(`select count(*)::int from ${table}`, 0);
    }
    await denied(grant(uid));
  }
  await as(mentor);
  await equal("select count(*)::int from profiles", 2);
  await equal("select count(*)::int from cognitive_profiles", 1);
  await equal("select count(*)::int from energy_flow_answers", 0);
  await denied("update thought_notes set content='改正文'");
  await denied("update thought_notes set verdict='warm'", "23514");
  await exec(`update thought_notes set verdict='warm',feedback='再看看';
    insert into reviews(submission_id,mentor_id,verdict) select id,'${mentor}','ok' from submissions`);
  await denied(grant(stranger));
  await exec(grant(mentor));
  await as(student);
  await equal("select mentor_id from thought_notes where status='reviewed' and verdict='warm'", mentor);
  await equal("select status from submissions", "reviewed");
  await equal("select verdict from reviews", "ok");
  await equal("select granted_by from skill_tag_sources", mentor);
  await exec(`
    insert into projects(owner_id,name) values ('${student}','研究');
    insert into project_members(project_id,student_id) select id,'${other}' from projects;
    insert into project_tasks(project_id,title) select id,'任务' from projects;
    insert into project_milestones(project_id,name) select id,'进展' from projects;
    insert into graduation_projects(student_id,title) values ('${student}','毕设');
    insert into graduation_logs(project_id,kind,content) select id,'卡点','记录' from graduation_projects;
  `);
  const link = `insert into deliverables(student_id,direction,title,source_type,source_id)
    select '${student}','A',title,'graduation',id from graduation_projects`;
  await exec(link);
  await denied(link, "23505");
  await denied(`insert into project_members(project_id,student_id) select id,'${mentor}' from projects`, "23514");
  await denied(`insert into project_tasks(project_id,title,assignee_id) select id,'任务','${stranger}' from projects`, "23514");
  await equal("select count(*)::int from team_people()", 3);
  await equal("select count(*)::int from profiles", 1);
  const graduation = (await db.query("select id from graduation_projects")).rows[0].id;
  await as(other);
  await equal("select count(*)::int from team_people()", 2);
  await denied(`insert into deliverables(student_id,direction,title,source_type,source_id)
    values ('${other}','B','冒用','graduation','${graduation}')`);
  await denied("insert into project_tasks(project_id,title) select id,'改计划' from projects");
  for (const uid of [other, mentor, stranger]) {
    await as(uid);
    for (const table of ["projects","project_members","project_tasks","project_milestones"]) {
      await equal(`select count(*)::int from ${table}`, uid === stranger ? 0 : 1);
    }
    await equal("select count(*)::int from graduation_logs", uid === mentor ? 1 : 0);
  }
  await exec("reset role; update origin_archives set sealed_at=now()-interval '4 years 1 day'");
  await as(student);
  await equal("select content from my_origin_archive()", "给未来的自己");
  await exec(`reset role;
    alter table public.submissions validate constraint submissions_project_fk;
    alter table public.deliverables validate constraint deliverable_source_required;
    alter table public.deliverables validate constraint deliverable_graduation_fk;
    alter table public.deliverables validate constraint deliverable_innovation_fk;`);
}

const signupVersion = 20261213010000;

async function checkLatest(db) {
  const scalar = async (sql) => Object.values((await db.query(sql)).rows[0])[0];
  assert.equal(await scalar("select count(*)::int from pg_tables where schemaname = 'public' and not rowsecurity"), 0);
  assert.equal(await scalar("select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and prosecdef"), 0);
  assert.equal(await scalar(`select count(*)::int from pg_proc where pronamespace = 'app_private'::regnamespace
    and proname <> 'list_registration_mentors' and has_function_privilege('anon', oid, 'execute')`), 0);
  assert.equal(await scalar(`select count(*)::int from pg_class where relnamespace = 'public'::regnamespace
    and relkind = 'r' and (has_table_privilege('anon', oid, 'select')
      or has_table_privilege('authenticated', oid, 'truncate'))`), 0);
}

async function checkUpgrade(db, upgrade) {
  await db.exec("reset role; reset request.jwt.claim.sub");
  await db.exec(`insert into auth.users(id) values ('${id(51)}');
    insert into profiles(id,real_name,role,status) values ('${id(51)}','未审核的旧管理员','super_admin','pending');
    insert into project_tasks(project_id,title,done) select id,'已完成任务',true from projects where name='研究';`);
  await db.exec(migrationSQL(signupVersion));
  await checkLatest(db);
  const flags = async (uid) => (await db.query(`select role, status, can_manage_platform, is_platform_owner
    from public.profiles where id = '${uid}'`)).rows[0];
  for (const uid of [admin, platform, id(40)]) {
    assert.deepEqual(await flags(uid), {
      role: "mentor", status: "approved", can_manage_platform: uid !== admin, is_platform_owner: false,
    });
  }
  if (upgrade) assert.equal((await flags(id(50))).status, "pending");
  assert.deepEqual(await flags(id(51)), {
    role: "mentor", status: "pending", can_manage_platform: false, is_platform_owner: false,
  });
  assert.equal((await flags(rejected)).status, "rejected");
  assert.equal((await flags(student)).role, "student");
  assert.equal((await db.query("select used_by from invitations where code='TEST-ONCE'")).rows[0].used_by, pending);
  assert.equal((await db.query(`select mentor_id from profiles where id='${student}'`)).rows[0].mentor_id, mentor);
  // 原课题负责人和成员不变，不把个人导师自动指定为课题指导导师。
  assert.deepEqual((await db.query("select owner_id, mentor_id from projects where name='研究'")).rows,
    [{ owner_id: student, mentor_id: null }]);
  assert.equal((await db.query(`select 1 from project_members where student_id='${other}'`)).rows.length, 1);
  assert.deepEqual((await db.query("select status, done from project_tasks order by done")).rows,
    [{ status: "todo", done: false }, { status: "done", done: true }]);
  assert.equal((await db.query(`select 1 from project_milestones m
    join project_stages s using (project_id, id, name)
    where m.name='进展' and s.kind='milestone'`)).rows.length, 1);
  assert.equal((await db.query(`select id from graduation_projects where student_id='${student}'`)).rows.length, 1);
  await db.exec(`set request.jwt.claim.sub = '${student}'; set role authenticated`);
  assert.equal((await db.query(`select * from profiles where id='${student}'`)).rows.length, 1);
  assert.equal((await db.query("select content from my_origin_archive()")).rows[0].content, "给未来的自己");
  await db.exec("reset role; reset request.jwt.claim.sub");
}

for (const mode of ["baseline", "upgrade", "fresh"]) {
  const db = new PGlite({ extensions: { pgcrypto } });
  try {
    await db.exec(auth);
    if (mode === "fresh") {
      await db.exec(migrationSQL());
      await checkLatest(db);
      for (const name of ["account-signup", "innovation-management", "innovation-lifecycle", "opening-feedback", "wecom-binding", "platform-owner",
        "project-abstract", "stage-upload", "platform-access", "registration-review"]) {
        await db.exec(readFileSync(new URL(`test-${name}.sql`, import.meta.url), "utf8"));
        console.log("通过", name);
      }
      continue;
    }
    if (mode === "upgrade") {
      // 旧项目可能默认授予表和函数权限，增量迁移需显式收回。
      await db.exec(`alter default privileges in schema public grant all on tables to anon, authenticated;
        alter default privileges in schema public grant execute on functions to anon, authenticated;`);
      await db.exec(migrationSQL(0,4));
      await db.exec(`insert into auth.users(id) values ('${id(50)}');
        insert into profiles(id,real_name) values ('${id(50)}','原有待审核学生')`);
      await db.exec(migrationSQL(4, signupVersion));
      assert.equal((await db.query("select status from profiles")).rows[0].status, "pending");
      await check(db);
      await checkUpgrade(db, true);
      console.log(`0004 升级通过，保留待审核状态。两种环境共完成 ${checks} 项数据库断言`);
    } else {
      await db.exec(migrationSQL(0, 7));
      const { rows } = await db.query(operation("audit_baseline"));
      verifySchema(rows);
      await db.exec("create role audit_reader bypassrls; grant pg_read_all_data to audit_reader; set role audit_reader");
      verifySchema((await db.query(operation("audit_baseline"))).rows);
      await db.exec("reset role");
      if (process.argv.includes("--audit")) console.table(rows);
      await db.exec(migrationSQL(7, signupVersion));
      await check(db);
      await checkUpgrade(db, false);
      console.log(`全新安装通过，完成 ${checks} 项数据库断言`);
    }
  } catch (e) {
    const pos = Number(e.position);
    console.error(e.message, e.code, e.detail || "", e.where || "",
      pos ? e.query?.slice(Math.max(0, pos - 100), pos + 100) : e.query?.slice(-350));
    process.exitCode = 1;
    break;
  } finally {
    await db.close();
  }
}
