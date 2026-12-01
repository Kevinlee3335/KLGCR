// Shared isolated PostgreSQL fixture for responsibility integration tests.
export const checkoutResponsibilityFixture=String.raw`
create role anon;create role authenticated;create schema auth;create schema storage;
create function auth.uid() returns uuid language sql as $$select nullif(current_setting('app.uid',true),'')::uuid$$;
create table profiles(id uuid primary key,full_name text,role text,username text,is_active boolean default true,deleted_at timestamptz);
create function public.is_super_admin() returns boolean language sql as $$select auth.uid()='00000000-0000-4000-8000-000000000001'::uuid$$;
create type checkout_status as enum('second_inspection','rectification','cleaning','verification','ready_for_occupancy');
create type checkout_defect_status as enum('open','rectified');
create function public.is_admin() returns boolean language sql as $$select exists(select 1 from public.profiles where id=auth.uid() and role='admin')$$;
create function public.is_management() returns boolean language sql as $$select exists(select 1 from public.profiles where id=auth.uid() and role in ('admin','management_viewer'))$$;
create table blocks(id integer primary key,code text);
create table checkout_rooms(id uuid primary key default gen_random_uuid(),reference_no text default 'TEST',block_id integer,room_no text,assigned_to uuid,cleaner_id uuid,created_by uuid,status checkout_status default 'second_inspection',created_at timestamptz default now(),ready_at timestamptz,deleted_at timestamptz,utmspace_defects text,inspection_notes text,deletion_reason text,utmspace_pdf_source jsonb,inspection_checklist jsonb,occupancy_pax smallint);
create table checkout_defects(id uuid primary key default gen_random_uuid(),checkout_room_id uuid,description text,status checkout_defect_status default 'open',source text default 'utmspace',utmspace_pdf_source jsonb,created_by uuid,rectified_by uuid,rectified_at timestamptz,created_at timestamptz default now());
create table checkout_history(id bigint generated always as identity primary key,checkout_room_id uuid,actor_id uuid,action text,notes text,from_status checkout_status,to_status checkout_status,created_at timestamptz default now());
create table checkout_photos(id uuid primary key default gen_random_uuid(),checkout_room_id uuid,defect_id uuid,kind text,uploaded_by uuid,storage_path text,utmspace_pdf_source jsonb,created_at timestamptz default now());
create table checkout_paint_tasks(id uuid primary key default gen_random_uuid(),checkout_room_id uuid,created_by uuid,status text,worker_name text,completed_at timestamptz,created_at timestamptz default now());
create table inventory_items(id uuid primary key,item_code text,description text,unit text,inventory_group text,balance_qty numeric,is_active boolean default true,quantity_unverified boolean default false);
create type inventory_adjustment_type as enum('stock_in','correction_add','correction_remove');
create table inventory_adjustment_history(id bigint generated always as identity primary key,inventory_item_id uuid,adjustment_type inventory_adjustment_type,qty numeric,balance_before numeric,balance_after numeric,note text,adjusted_by uuid,adjusted_at timestamptz default now());
create table material_requests(id uuid primary key default gen_random_uuid(),checkout_room_id uuid,request_no text default 'MR-1',requested_by uuid,reviewed_by uuid,issued_by uuid,status text,created_at timestamptz default now());
create table material_request_items(id uuid primary key default gen_random_uuid(),request_id uuid,inventory_item_id uuid,requested_qty numeric,approved_qty numeric,issued_qty numeric,other_item_name text,line_status text default 'active',approved_by uuid,decided_by uuid);
create table material_request_item_history(id bigint generated always as identity primary key,request_id uuid,actor_id uuid,created_at timestamptz default now());
create table inventory_issue_history(id bigint generated always as identity primary key,checkout_room_id uuid,inventory_item_id uuid,qty numeric,staff_id uuid,issued_by uuid,issued_at timestamptz default now());
create table system_documents(id uuid primary key,file_name text,storage_path text,size_bytes bigint,uploaded_by uuid,category text);
create table storage.objects(bucket_id text,name text,metadata jsonb);
alter table storage.objects enable row level security;
create policy "management delete document files" on storage.objects for delete using(true);
create function public.amend_material_request_item(uuid,uuid,text,text,uuid,numeric,numeric) returns void language plpgsql as $$begin
 update public.material_request_items set line_status='cancelled' where id=$2;
 update public.material_requests set status='rejected' where id=$1;
end$$;

create table super_admin_audit(actor_id uuid,operation text,entity_type text,entity_id uuid,previous_data jsonb,new_data jsonb,reason text);
insert into profiles(id,full_name,role,username,is_active,deleted_at) values
('00000000-0000-4000-8000-000000000001','Kevin','admin','kevinlee3335',true,null),
('00000000-0000-4000-8000-000000000002','Fikri','admin','fikri',true,null),
('00000000-0000-4000-8000-000000000003','Cleaner','cleaner','cleaner',true,null),
('00000000-0000-4000-8000-000000000004','Other Cleaner','cleaner','other',true,null),
('00000000-0000-4000-8000-000000000005','General Worker','maintenance_staff','general',true,null),
('00000000-0000-4000-8000-000000000006','Inactive Worker','maintenance_staff','inactive',false,null),
('00000000-0000-4000-8000-000000000007','Viewer','management_viewer','viewer',true,null),
('00000000-0000-4000-8000-000000000008','Deleted Worker','maintenance_staff','deleted',true,now()),
('00000000-0000-4000-8000-000000000009','Inactive Cleaner','cleaner','inactivecleaner',false,null),
('5ef5b933-d80a-46c5-b91b-50e13fae78fe','Abdullah','maintenance_staff','abdullah',true,null);
insert into blocks values(1,'A'),(2,'B'),(3,'C'),(4,'D');
`;
