-- 仅用于 scripts/test-database.mjs 的临时 Storage 环境，模拟另一条已存在的宽松桶策略。
begin;
set local plpgsql.check_asserts = on;
create policy existing_bucket_access on storage.objects for all to authenticated, anon
  using (bucket_id = 'shangshan-files') with check (bucket_id = 'shangshan-files');

do $test$
declare
  student uuid := gen_random_uuid();
  mate uuid := gen_random_uuid();
  mentor uuid := gen_random_uuid();
  other_student uuid := gen_random_uuid();
  pending uuid := gen_random_uuid();
  pid uuid := gen_random_uuid();
  archived uuid := gen_random_uuid();
  fid uuid := gen_random_uuid();
  bucket text := 'shangshan-files';
  path text := 'stage-materials/' || pid || '/opening/' || fid || '/' || student || '/1800000000000_material';
  candidate text;
  actor uuid;
begin
  insert into auth.users(id) values (student), (mate), (mentor), (other_student), (pending);
  insert into public.profiles(id, real_name, role, status) values
    (mentor, '导师', 'mentor', 'approved'),
    (student, '负责人', 'student', 'approved'),
    (mate, '课题成员', 'student', 'approved'),
    (other_student, '其他学生', 'student', 'approved'),
    (pending, '待审学生', 'student', 'pending');
  insert into public.projects(id,name,owner_id,mentor_id,phase,status) values
    (pid,'材料上传',student,mentor,'opening','active'),
    (archived,'已归档项目',student,mentor,'opening','archived');
  insert into public.project_members(project_id, student_id) values (pid, mate);

  set local role anon;
  begin
    insert into storage.objects(bucket_id,name) values (bucket,path);
    raise exception '匿名用户可以上传';
  exception when insufficient_privilege then null;
  end;
  set local role authenticated;
  foreach actor in array array[mentor, pending, other_student] loop
    perform set_config('request.jwt.claim.sub',actor::text,true);
    begin
      insert into storage.objects(bucket_id,name) values (bucket,replace(path,student::text,actor::text));
      raise exception '未获授权的用户可以上传';
    exception when insufficient_privilege then null;
    end;
  end loop;
  perform set_config('request.jwt.claim.sub',student::text,true);
  foreach candidate in array array[
    replace(path,student::text,mate::text), replace(path,pid::text,archived::text),
    replace(path,'opening','midterm'), replace(path,'opening','other'),
    replace(path,pid::text,'bad'), replace(path,fid::text,'invalid'),
    replace(path,'1800000000000','abc'), path || '.pdf', path || '/extra'
  ] loop
    begin
      insert into storage.objects(bucket_id,name) values (bucket,candidate);
      raise exception '上传接受了错误路径 %', candidate;
    exception when insufficient_privilege then null;
    end;
  end loop;
  begin
    insert into storage.objects(bucket_id,name) values ('another-bucket',path);
    raise exception '允许上传到其他桶';
  exception when insufficient_privilege then null;
  end;
  insert into storage.objects(bucket_id,name,metadata) values (bucket,path,'{"size":42}');
  assert not exists (select from storage.objects where bucket_id = bucket and name = path);
  begin
    insert into storage.objects(bucket_id,name) values (bucket,path);
    raise exception '允许重复写入相同路径';
  exception when unique_violation then null;
  end;
  perform public.register_stage_file(fid,pid,'opening','原文.pdf',path);
  perform public.register_stage_file(fid,pid,'opening','原文.pdf',path);
  assert (select count(*) from public.project_stage_files where id = fid) = 1;
  assert exists (select from storage.objects where bucket_id = bucket and name = path);
  update storage.objects set metadata = '{"size":0}' where bucket_id = bucket and name = path;
  assert not found;
  delete from storage.objects where bucket_id = bucket and name = path;
  assert not found;
  foreach actor in array array[mentor, pending, other_student] loop
    perform set_config('request.jwt.claim.sub',actor::text,true);
    assert not exists (select from storage.objects where bucket_id = bucket and name = path);
  end loop;
  set local role anon;
  assert not exists (select from storage.objects where bucket_id = bucket and name = path);
  reset role;
  drop policy existing_bucket_access on storage.objects;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',mate::text,true);
  assert exists (select from storage.objects where bucket_id = bucket and name = path);
  candidate := replace(replace(path,student::text,mate::text),fid::text,gen_random_uuid()::text);
  insert into storage.objects(bucket_id,name) values (bucket,candidate);
  reset role;
  update storage.buckets set public = true where id = bucket;
  set local role authenticated;
  begin
    insert into storage.objects(bucket_id,name) values (bucket,replace(candidate,'1800000000000','1800000000001'));
    raise exception '接受了公开桶上传';
  exception when insufficient_privilege then null;
  end;
  reset role;
end $test$;
rollback;
