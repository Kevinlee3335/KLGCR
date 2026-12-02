-- Additive profile completion; preserve legacy RPCs for the deployment overlap.
-- Public requests stage details until existing Admin approval commits them.
alter table public.memberships
 add column phone_number text check(phone_number is null or phone_number ~ '^\+?[0-9]{7,15}$'),
 add column student_card_path text;
alter table public.membership_requests
 add column phone_number text check(phone_number is null or phone_number ~ '^\+?[0-9]{7,15}$'),
 add column student_card_path text;

create function public.register_membership_with_details(p_member jsonb,p_receipt text)
returns uuid language plpgsql security invoker set search_path='' as $$
declare mid uuid; phone text := nullif(trim(p_member->>'phone_number'),''); card text := nullif(trim(p_member->>'student_card_path'),'');
begin
 if phone is null or phone !~ '^\+?[0-9]{7,15}$' then raise exception 'Own phone number required'; end if;
 if p_member->>'member_type'='outsider' and (card is null or card not like (p_member->>'id')||'/%') then raise exception 'Student card photo required'; end if;
 mid := public.register_membership(p_member,p_receipt);
 update public.memberships set phone_number=phone,student_card_path=case when member_type='outsider' then card else null end where id=mid;
 return mid;
end $$;
revoke all on function public.register_membership_with_details(jsonb,text) from public,anon,authenticated;
grant execute on function public.register_membership_with_details(jsonb,text) to service_role;

create function public.submit_membership_receipt_with_details(p_hash text,p_receipt text,p_period date,p_phone_number text,p_student_card_path text)
returns uuid language plpgsql security invoker set search_path='' as $$
declare member public.memberships; phone text; card text; pid uuid;
begin
 select * into member from public.memberships where token_hash=p_hash for update;
 if member.id is null or member.status not in ('active','pending') then raise exception 'Membership is not available for renewal'; end if;
 phone := coalesce(nullif(trim(member.phone_number),''),nullif(trim(p_phone_number),''));
 card := coalesce(nullif(trim(member.student_card_path),''),nullif(trim(p_student_card_path),''));
 if phone is null or phone !~ '^\+?[0-9]{7,15}$' then raise exception 'Own phone number required'; end if;
 if member.member_type='outsider' and (card is null or card not like member.id::text||'/%') then raise exception 'Student card photo required'; end if;
 update public.memberships set phone_number=phone,student_card_path=case when member_type='outsider' then card else student_card_path end where id=member.id;
 -- Existing lock, correct-month, cancellation and duplicate-receipt behavior stays intact.
 pid := public.submit_membership_receipt(p_hash,p_receipt,p_period);
 if member.phone_number is distinct from phone or (member.member_type='outsider' and member.student_card_path is distinct from card) then
  insert into public.membership_activity(member_id,event,details) values(member.id,'membership_details_completed',jsonb_build_object('phone_added',member.phone_number is distinct from phone,'student_card_added',member.member_type='outsider' and member.student_card_path is distinct from card));
 end if;
 return pid;
end $$;
revoke all on function public.submit_membership_receipt_with_details(text,text,date,text,text) from public,anon,authenticated;
grant execute on function public.submit_membership_receipt_with_details(text,text,date,text,text) to service_role;

create function public.complete_membership_request_details() returns trigger
language plpgsql security invoker set search_path='' as $$
declare member public.memberships; phone text; card text;
begin
 if new.status<>'approved' or old.status='approved' or new.request_type<>'renew' then return new; end if;
 select * into member from public.memberships where id=new.member_id for update;
 if member.id is null then raise exception 'Member details must be resolved before approval'; end if;
 phone:=coalesce(nullif(trim(member.phone_number),''),nullif(trim(new.phone_number),''));
 card:=coalesce(nullif(trim(member.student_card_path),''),nullif(trim(new.student_card_path),''));
 if phone is null or phone !~ '^\+?[0-9]{7,15}$' then raise exception 'Own phone number required before renewal approval'; end if;
 if member.member_type='outsider' and (card is null or card not like member.id::text||'/%') then raise exception 'Student card photo required before renewal approval'; end if;
 update public.memberships set phone_number=phone,student_card_path=case when member_type='outsider' then card else student_card_path end where id=member.id;
 if member.phone_number is distinct from phone or (member.member_type='outsider' and member.student_card_path is distinct from card) then
  insert into public.membership_activity(member_id,event,actor_id,details) values(member.id,'membership_details_completed',new.reviewed_by,jsonb_build_object('request_id',new.id,'phone_added',member.phone_number is distinct from phone,'student_card_added',member.member_type='outsider' and member.student_card_path is distinct from card));
 end if;
 return new;
end $$;
revoke all on function public.complete_membership_request_details() from public,anon,authenticated;
grant execute on function public.complete_membership_request_details() to service_role;
create trigger membership_request_details_approval after update of status on public.membership_requests
for each row execute function public.complete_membership_request_details();
