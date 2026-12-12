-- 只读核对 0001–0007 的最终结构。仅返回计数和摘要，不读取用户档案。
with t as (
  select oid,relname,relrowsecurity,relforcerowsecurity from pg_class
  where relnamespace='public'::regnamespace and relkind='r'
), items(k,v) as (
  select 'tables',concat_ws('|',relname,relrowsecurity,relforcerowsecurity) from t
  union all select 'fields',concat_ws('|',relname,attname,format_type(atttypid,atttypmod),attnotnull,pg_get_expr(adbin,adrelid))
    from t join pg_attribute on attrelid=t.oid left join pg_attrdef on adrelid=t.oid and adnum=attnum where attnum>0 and not attisdropped
  union all select 'constraints',concat_ws('|',relname,conname,pg_get_constraintdef(c.oid))
    from t join pg_constraint c on conrelid=t.oid where contype<>'n'
  union all select 'indexes',pg_get_indexdef(indexrelid) from t join pg_index on indrelid=t.oid
  union all select 'policies',concat_ws('|',tablename,policyname,permissive,roles,cmd,qual,with_check)
    from pg_policies where schemaname='public'
  union all select 'triggers',pg_get_triggerdef(g.oid)||tgenabled::text from pg_trigger g
    where not tgisinternal and (tgrelid in (select oid from t) or tgrelid='auth.users'::regclass)
  union all select 'functions',concat_ws('|',nspname,proname,pg_get_function_identity_arguments(p.oid),
    pg_get_function_result(p.oid),prosecdef,provolatile,proconfig,replace(prosrc,chr(13),''),
    has_function_privilege('anon',p.oid,'execute'),has_function_privilege('authenticated',p.oid,'execute'))
    from pg_proc p join pg_namespace n on n.oid=pronamespace where nspname in ('public','app_private')
    and not exists(select 1 from pg_depend where classid='pg_proc'::regclass and objid=p.oid and deptype='e')
  -- information_schema.column_privileges 只展示当前角色可见的授权。直接展开表、列 ACL，
  -- 使只读 CLI 用户与建表用户看到同一组显式授权。
  union all select 'grants',concat_ws('|',relname,grantee,privilege_type,attname)
    from (
      select distinct c.relname,coalesce(r.rolname,'PUBLIC') as grantee,x.privilege_type,a.attname
      from t join pg_class c on c.oid=t.oid join pg_attribute a on a.attrelid=c.oid
      cross join lateral aclexplode(coalesce(c.relacl,'{}') || coalesce(a.attacl,'{}')) x
      left join pg_roles r on r.oid=x.grantee
      where a.attnum>0 and not a.attisdropped and (x.grantee=0 or r.rolname in ('anon','authenticated'))
        and x.privilege_type in ('SELECT','INSERT','UPDATE','REFERENCES')
    ) privileges
  union all select 'enums',concat_ws('|',typname,enumsortorder,enumlabel) from pg_enum join pg_type on enumtypid=pg_type.oid where typnamespace='public'::regnamespace
  union all select 'seed',name::text from public.roles
  union all select 'seed',code from public.modules
  union all select 'seed',name from public.skill_tags where pack_requirement is not null
  union all select 'seed',code from public.invitations where code in ('STU2026','MEN2026','ADM2026','SUP2026') and expires_at<=now()
)
select k,count(*)::int as n,md5(string_agg(v,chr(10) order by v collate "C")) as signature from items group by k
union all select 'history',0,coalesce(to_regclass('supabase_migrations.schema_migrations')::text,'absent') order by 1;
