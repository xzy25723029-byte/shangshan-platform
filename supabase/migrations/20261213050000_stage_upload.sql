-- Storage 在签发上传地址时校验 INSERT 权限。登记文件时仍须按实际对象、大小和当前阶段复核。
create function app_private.can_upload_stage_object(object_name text)
returns boolean language plpgsql stable strict security definer set search_path = '' as $$
declare
  parts text[] := string_to_array(object_name, '/');
  uuid_pattern constant text := '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$';
begin
  if cardinality(parts) <> 6 or parts[1] <> 'stage-materials'
     or parts[2] !~ uuid_pattern or parts[4] !~ uuid_pattern
     or parts[5] is distinct from auth.uid()::text or parts[6] !~ '^[0-9]{13}_material$' then
    return false;
  end if;
  return app_private.can_upload_stage_materials(parts[2]::uuid, parts[3])
    and exists (select from storage.buckets where id = 'shangshan-files' and public is false)
    and not exists (select from public.project_stage_files where id = parts[4]::uuid);
end;
$$;
revoke execute on function app_private.can_upload_stage_object(text) from public, anon, authenticated;
grant execute on function app_private.can_upload_stage_object(text) to authenticated;

-- 只开放私有桶中的阶段材料目录。即使同一桶存在其他上传策略，也不能绕过阶段权限或替换已有对象。
create policy stage_attachment_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'shangshan-files' and name like 'stage-materials/%');
create policy stage_attachment_check on storage.objects as restrictive for insert to authenticated
  with check (bucket_id <> 'shangshan-files' or name not like 'stage-materials/%'
    or app_private.can_upload_stage_object(name));
create policy stage_attachment_no_guest on storage.objects as restrictive for insert to anon
  with check (bucket_id <> 'shangshan-files' or name not like 'stage-materials/%');
create policy stage_attachment_no_replace on storage.objects as restrictive for update to authenticated, anon
  using (bucket_id <> 'shangshan-files' or name not like 'stage-materials/%');
create policy stage_attachment_no_delete on storage.objects as restrictive for delete to authenticated, anon
  using (bucket_id <> 'shangshan-files' or name not like 'stage-materials/%');

-- 读取仍以阶段文件记录的可见性为准。限制仅针对当前目录，不影响其他业务文件。
create policy stage_attachment_no_guest_read on storage.objects as restrictive for select to anon
  using (bucket_id <> 'shangshan-files' or name not like 'stage-materials/%');
create policy stage_attachment_read_check on storage.objects as restrictive for select to authenticated
  using (bucket_id <> 'shangshan-files' or name not like 'stage-materials/%'
    or exists (select from public.project_stage_files f where f.file_path = storage.objects.name));
