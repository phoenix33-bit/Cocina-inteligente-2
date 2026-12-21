-- Kitchen Stock Control - Test only. No permanent writes.
begin;
do $checks$
declare
 a uuid; e uuid; p uuid; k jsonb; req jsonb; oid uuid; board jsonb; cmd jsonb;
 before_rev text; entry jsonb; base jsonb;
begin
 select id into strict a from public.profiles where role='admin' and access_status='approved' limit 1;
 select id into strict e from public.profiles where role='editor' and access_status='approved' limit 1;
 select id into strict p from public.profiles where access_status='pending' limit 1;
 if has_function_privilege('anon','public.kitchen_v098_change(jsonb)','execute')
 or has_function_privilege('anon','public.kitchen_v098_orders(integer,boolean)','execute')
 or has_table_privilege('authenticated','private.kitchen_orders','insert')
 or has_table_privilege('authenticated','private.kitchen_order_events','select')
 or has_table_privilege('authenticated','private.kitchen_buyers','update')
 then raise exception 'acl';end if;
 -- Start with an undelegated editor for this transaction only.
 delete from private.kitchen_buyers where user_id=e;
 set local role authenticated;
 perform set_config('request.jwt.claim.sub',p::text,true);
 begin perform public.kitchen_v098_orders(20,false);raise exception 'pending read';exception when insufficient_privilege then null;end;
 begin perform public.kitchen_v098_change('{}');raise exception 'pending write';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',e::text,true);
 before_rev:=public.kitchen_v093_revision();
 board:=public.kitchen_v098_orders(0,false);
 if board->>'manager'<>'false' or board->'team'<>'[]'::jsonb then raise exception 'delegation';end if;
 begin perform public.kitchen_v098_orders(1,true);raise exception 'editor backup';exception when insufficient_privilege then null;end;
 select v into strict k from jsonb_array_elements(board->'products') v where v->>'count_id' is not null
 and not exists(select from jsonb_array_elements(board->'orders') o where o->>'product'=v->>'id') limit 1;
 base:=jsonb_build_object('product',k->>'id','revision',k->'revision','count_id',k->'count_id');
 req:=base||jsonb_build_object('action','request','token',gen_random_uuid(),'qty',2,'unit','kg','note','Transaction test');
 begin perform public.kitchen_v098_change(req||'{"qty":0}');raise exception 'zero';exception when invalid_parameter_value then null;end;
 begin perform public.kitchen_v098_change(req||'{"unit":"%"}');raise exception 'percent';exception when invalid_parameter_value then null;end;
 begin perform public.kitchen_v098_change(req||'{"count_id":null}');raise exception 'stale count';exception when sqlstate 'KC097' then null;end;
 oid:=public.kitchen_v098_change(req);
 if public.kitchen_v098_change(req)<>oid then raise exception 'idempotence';end if;
 begin perform public.kitchen_v098_change(req||'{"qty":4}');raise exception 'token mismatch';exception when invalid_parameter_value then null;end;
 begin perform public.kitchen_v098_change(req||jsonb_build_object('token',gen_random_uuid()));raise exception 'dup';exception when sqlstate 'KC096' then null;end;
 cmd:=jsonb_build_object('target',e,'token',gen_random_uuid(),'action','grant');
 begin perform public.kitchen_v098_change(cmd);raise exception 'self grant';exception when insufficient_privilege then null;end;
 entry:=base||jsonb_build_object('action','review','id',oid,'version',1,'qty',3.5,'unit','cajas','token',gen_random_uuid());
 begin perform public.kitchen_v098_change(entry);raise exception 'editor review';exception when sqlstate 'KC098' then null;end;
 perform set_config('request.jwt.claim.sub',a::text,true);
 begin perform public.kitchen_v098_change(entry||'{"action":"order"}');raise exception 'skip review';exception when invalid_parameter_value then null;end;
 perform public.kitchen_v098_change(cmd);
 perform set_config('request.jwt.claim.sub',e::text,true);
 if public.kitchen_v098_orders(0,false)->>'manager'<>'true' then raise exception 'missing permission';end if;
 perform public.kitchen_v098_change(entry);
 begin perform public.kitchen_v098_change(entry||jsonb_build_object('token',gen_random_uuid()));raise exception 'concurrent review';exception when sqlstate 'KC099' then null;end;
 perform public.kitchen_v098_change(entry||jsonb_build_object('action','order','version',2,'token',gen_random_uuid()));
 entry:=jsonb_build_object('action','receive','id',oid,'version',3,'qty',1.25,'token',gen_random_uuid());
 perform public.kitchen_v098_change(entry);
 perform public.kitchen_v098_change(entry);
 select v into strict k from jsonb_array_elements(public.kitchen_v098_orders(0,false)->'orders') v where v->>'id'=oid::text;
 if k->>'state'<>'partial' or (k->>'received')::numeric<>1.25 or k->>'unit'<>'cajas' then raise exception 'partial';end if;
 begin perform public.kitchen_v098_change(req||jsonb_build_object('token',gen_random_uuid()));raise exception 'dup partial';exception when sqlstate 'KC096' then null;end;
 perform set_config('request.jwt.claim.sub',a::text,true);
 perform public.kitchen_v098_change(cmd||jsonb_build_object('action','revoke','token',gen_random_uuid()));
 perform set_config('request.jwt.claim.sub',e::text,true);
 entry:=entry||jsonb_build_object('version',4,'qty',2.25,'token',gen_random_uuid());
 begin perform public.kitchen_v098_change(entry);raise exception 'revoked';exception when sqlstate 'KC098' then null;end;
 perform set_config('request.jwt.claim.sub',a::text,true);
 begin perform public.kitchen_v098_change(entry||'{"qty":2.251}');raise exception 'overdelivery';exception when invalid_parameter_value then null;end;
 perform public.kitchen_v098_change(entry);
 board:=public.kitchen_v098_orders(25,false);
 select v into strict k from jsonb_array_elements(board->'orders') v where v->>'id'=oid::text;
 if k->>'state'<>'received' or jsonb_array_length(k->'events')<>5 or (k->>'received')::numeric<>3.5 then raise exception 'full';end if;
 if not exists(select from jsonb_array_elements(board->'products') v where v->>'id'=base->>'product' and v->>'delivered'='true') then raise exception 'stale suggestion';end if;
 oid:=public.kitchen_v098_change(req||jsonb_build_object('token',gen_random_uuid()));
 perform public.kitchen_v098_change(jsonb_build_object('id',oid,'version',1,'action','cancel','token',gen_random_uuid()));
 if not exists(select from jsonb_array_elements(public.kitchen_v098_orders(0,true)->'orders') v where v->>'id'=oid::text and v->>'state'='cancelled') then raise exception 'cancel';end if;
 if before_rev is distinct from public.kitchen_v093_revision() then raise exception 'changed inventory';end if;
end $checks$;
select 'Bestelling OK' as result;
rollback;
