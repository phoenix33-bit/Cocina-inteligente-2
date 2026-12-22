-- Transactional regression checks for Kitchen Stock Control - Test only.
begin;
do $checks$
declare
 a uuid; e uuid; p uuid; sid uuid:=gen_random_uuid(); oid uuid:=gen_random_uuid();
 tok uuid:=gen_random_uuid(); picture text; doc jsonb; invalid jsonb; plan jsonb; result jsonb;
 before_key text; line jsonb; ev jsonb; full_copy jsonb; original_count int;
begin
 select id into strict a from public.profiles where role='admin' and access_status='approved' limit 1;
 select id into strict e from public.profiles where role='editor' and access_status='approved' limit 1;
 select id into strict p from public.profiles where access_status='pending' limit 1;
 if has_function_privilege('anon','public.kitchen_v0910_restore(jsonb,text)','execute')
 or has_function_privilege('anon','private.kitchen_v0910_restore(jsonb,text)','execute')
 or has_function_privilege('authenticated','private.kitchen_v0910_order(private.kitchen_orders,jsonb,boolean)','execute')
 then raise exception 'acl';end if;
 select count(*) into original_count from public.inventory_snapshots;
 picture:=replace(encode(decode('ffd8ff'||repeat('01',103)||'ffd9','hex'),'base64'),chr(10),'');
 line:=jsonb_build_object('id',oid,'product','recover-a','name','A','qty',3,'unit','kg','note','',
     'received',0,'state','requested','version',1,'count_id',sid,'updated_at',now());
 ev:=jsonb_build_object('token',tok,'actor',a,'command',jsonb_build_object('action','request','token',tok,
    'product','recover-a','qty',3,'unit','kg','count_id',sid),'order_id',oid,'version',1,'at',now(),
    'state','requested','qty',3,'unit','kg','received',0);
 doc:=jsonb_build_object('format','KSC-TEST-1','legacy',false,'cats','["TEST-restore"]'::jsonb,
   'products','[{"id":"recover-a","name":"KSC recover A","cat":"TEST-restore","type":"quantity","unit":"kg","min":0,"active":true,"controlEvery":7},
               {"id":"recover-b","name":"KSC recover B","cat":"TEST-restore","type":"percent","unit":"%","min":20,"active":false,"controlEvery":3}]'::jsonb,
   'snapshots',jsonb_build_array(jsonb_build_object('id',sid,'date','2026-10-01','savedAt',1790856000000,
     'values','{"recover-a":0,"recover-b":null}'::jsonb,'createdBy',a)),
   'checks','[{"date":"2026-10-01","id":"recover-a","at":1790856000000}]'::jsonb,
   'recipes','[{"id":"recover-r","name":"Restore","out":"recover-a","yq":1,"yu":"kg","archived":false,
     "items":[{"pid":"recover-a","n":"A","q":1.5,"u":"kg","note":"test"}]}]'::jsonb,
   'photos',jsonb_build_array(jsonb_build_object('kind','recipe','id','recover-r','thumb',picture,'image',picture)),
   'orders',jsonb_build_array(line),'events',jsonb_build_array(ev),'buyers',jsonb_build_array(jsonb_build_object('user_id',p)));
 set local role authenticated;
 perform set_config('request.jwt.claim.sub',p::text,true);
 begin perform public.kitchen_v0910_restore(doc,null);raise exception 'pending';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',e::text,true);
 begin perform public.kitchen_v0910_restore(doc,null);raise exception 'editor preview';exception when insufficient_privilege then null;end;
 begin perform public.kitchen_v0910_restore(doc,'test');raise exception 'editor apply';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',a::text,true);
 before_key:=public.kitchen_v0910_restore(null,null)->>'stamp';
 plan:=public.kitchen_v0910_restore(doc,null);
 if plan->>'stamp'<>before_key or plan->>'applied'<>'false' or plan->'add'<>
  '{"cats":1,"products":2,"snapshots":1,"values":2,"checks":1,"recipes":1,"photos":1,"orders":1,"events":1}'::jsonb
   or exists(select 1 from public.products where id='recover-a') then raise exception 'bad preview %',plan;end if;
 foreach invalid in array array[
   jsonb_set(doc,'{products,1,id}','"recover-a"'),
   jsonb_set(doc,'{snapshots,0,values,recover-a}','-1'),
   jsonb_set(doc,'{snapshots,0,values,recover-b}','101'),
   jsonb_set(doc,'{snapshots}',(doc->'snapshots')||(doc->'snapshots')),
   jsonb_set(doc,'{snapshots,0,values,missing}','1'),
   jsonb_set(doc,'{recipes,0,items,0,pid}','"missing"'),
   jsonb_set(doc,'{photos,0,thumb}','"AA=="'),
   jsonb_set(doc,'{orders,0,qty}','6'),
   jsonb_set(doc,'{events,0,command,action}','"grant"'),
   jsonb_set(doc,'{events}','[]')
 ] loop
   begin perform public.kitchen_v0910_restore(invalid,null); raise exception 'corrupt preview';
   exception when invalid_parameter_value then null;end;
 end loop;
 begin perform public.kitchen_v0910_restore(doc-'buyers',plan->>'key');raise exception 'changed document';
 exception when sqlstate 'KC110' then null;end;
 -- Exercise an error at the end of the actual write path in a nested rollback.
 invalid:=jsonb_set(doc,'{orders,0,qty}','6');
 begin perform public.kitchen_v0910_restore(invalid,md5(before_key||invalid::text));raise exception 'bad apply';
 exception when invalid_parameter_value then null;end;
 if exists(select 1 from public.products where id='recover-a') or public.kitchen_v0910_restore(null,null)->>'stamp'<>before_key
 then raise exception 'partial restore'; end if;
 result:=public.kitchen_v0910_restore(doc,plan->>'key');
 if result->>'applied'<>'true' or result->'add'<>plan->'add' then raise exception 'apply'; end if;
 begin perform public.kitchen_v0910_restore(doc,plan->>'key'); raise exception 'stale';
 exception when sqlstate 'KC110' then null;end;
 result:=public.kitchen_v0910_restore(doc,null);
 result:=public.kitchen_v0910_restore(doc,result->>'key');
 if exists(select 1 from jsonb_each_text(result->'add') where value<>'0') then raise exception 'duplicate';end if;
 invalid:=jsonb_set(doc,'{snapshots,0,values,recover-a}','8');
 begin perform public.kitchen_v0910_restore(invalid,null);raise exception 'history conflict';
 exception when sqlstate 'KC112' then null;end;
 invalid:=jsonb_set(doc,'{products,0,unit}','"L"');
 begin perform public.kitchen_v0910_restore(invalid,null);raise exception 'unit conflict';
 exception when sqlstate 'KC111' then null;end;
 invalid:=jsonb_set(doc,'{recipes,0,name}','"Overwrite"');
 result:=public.kitchen_v0910_restore(invalid,null);
 perform public.kitchen_v0910_restore(invalid,result->>'key');
 full_copy:=public.kitchen_v093_read('{}',true);
 if not exists(select 1 from jsonb_array_elements(full_copy->'snapshots') s
   where s->>'id'=sid::text and s->'values'='{"recover-a":0,"recover-b":null}'::jsonb)
 then raise exception 'null vs zero';end if;
 -- Replay a real review/order/partial receipt chain without re-executing its commands.
 plan:=public.kitchen_v0910_restore(doc,null);
 perform public.kitchen_v098_change(jsonb_build_object('action','review','id',oid,'version',1,'qty',4,'unit','kg',
   'token',gen_random_uuid(),'revision',1,'count_id',sid,'product','recover-a','note','Case'));
 begin perform public.kitchen_v0910_restore(doc,plan->>'key');raise exception 'stale order preview';
 exception when sqlstate 'KC110' then null;end;
 perform public.kitchen_v098_change(jsonb_build_object('action','order','id',oid,'version',2,
   'token',gen_random_uuid(),'revision',1,'count_id',sid,'product','recover-a'));
 perform public.kitchen_v098_change(jsonb_build_object('action','receive','id',oid,'version',3,
   'token',gen_random_uuid(),'qty',2));
 full_copy:=public.kitchen_v098_orders(0,true);
 invalid:=doc||jsonb_build_object(
   'orders',(select jsonb_agg(x) from jsonb_array_elements(full_copy->'orders') x where x->>'id'=oid::text),
   'events',(select jsonb_agg(x) from jsonb_array_elements(full_copy->'events') x where x->>'order_id'=oid::text));
 if public.kitchen_v0910_restore(invalid,null)#>>'{add,orders}'<>'0' then raise exception 'order duplicate';end if;
 -- Legacy file has no snapshot UUID, and applying twice must not duplicate history.
 invalid:=jsonb_set(doc,'{legacy}','true')||'{"events":[],"orders":[],"photos":[],"recipes":[],
   "snapshots":[{"date":"2026-10-02","savedAt":1790942400000,"values":{"recover-a":4}}]}'::jsonb;
 result:=public.kitchen_v0910_restore(invalid,null);
 perform public.kitchen_v0910_restore(invalid,result->>'key');
 if public.kitchen_v0910_restore(invalid,null)#>>'{add,snapshots}'<>'0' then raise exception 'legacy retry';end if;
 reset role;
 if (select count(*) from public.inventory_snapshots)<>original_count+2
   or not exists(select 1 from public.recipes where id='recover-r' and name='Restore')
   or not exists(select 1 from public.recipe_items where recipe_id='recover-r' and quantity=1.5)
   or not exists(select 1 from private.kitchen_photos where recipe_id='recover-r' and image=decode(picture,'base64'))
   or not exists(select 1 from private.kitchen_orders where id=oid and qty=4 and received=2 and state='partial')
   or not exists(select 1 from private.kitchen_order_events where token=tok)
   or exists(select 1 from private.kitchen_buyers where user_id=p)
   or not exists(select 1 from public.stock_checks where product_id='recover-a')
   or not exists(select 1 from public.products where id='recover-b' and not is_active)
 then raise exception 'incorrect recovery'; end if;
end $checks$;
select 'v0.9.10 recovery OK' as result;
rollback;
