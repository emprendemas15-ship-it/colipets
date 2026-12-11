begin;

create or replace function public.colipets_record_identity(p_key text, p_value jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
    select coalesce(
        p_value ->> 'id',
        p_value ->> 'operationId',
        p_value ->> 'numero',
        case when p_key = 'colipets_balance_monthly_v1' then p_value ->> 'period' end,
        case when p_key in (
            'taller_pt_vla',
            'taller_mp_vla',
            'taller_nofab_v1',
            'taller_clientes_v1'
        ) then p_value ->> 'codigo' end,
        case when p_key in (
            'taller_pt_vla',
            'taller_mp_vla',
            'taller_nofab_v1',
            'taller_clientes_v1'
        ) then p_value ->> 'nombre' end,
        p_value::text
    );
$$;

revoke all on function public.colipets_record_identity(text, jsonb) from public, anon;
grant execute on function public.colipets_record_identity(text, jsonb) to authenticated;

create or replace function public.colipets_filter_deleted_records(p_data jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
    v_result jsonb := p_data;
    v_tombstones jsonb := coalesce(p_data -> 'colipets_sync_tombstones_v1', '[]'::jsonb);
    v_pair record;
    v_filtered jsonb;
begin
    if p_data is null or pg_catalog.jsonb_typeof(p_data) <> 'object' then
        return p_data;
    end if;

    if pg_catalog.jsonb_typeof(v_tombstones) <> 'array' then
        v_tombstones := '[]'::jsonb;
    end if;

    for v_pair in
        select entry.key, entry.value
        from pg_catalog.jsonb_each(p_data) as entry(key, value)
    loop
        if v_pair.key = 'colipets_sync_tombstones_v1'
            or pg_catalog.jsonb_typeof(v_pair.value) <> 'array' then
            continue;
        end if;

        select coalesce(
            pg_catalog.jsonb_agg(item.value order by item.ordinality),
            '[]'::jsonb
        )
        into v_filtered
        from pg_catalog.jsonb_array_elements(v_pair.value)
            with ordinality as item(value, ordinality)
        where not exists (
            select 1
            from pg_catalog.jsonb_array_elements(v_tombstones) as tombstone(value)
            where tombstone.value ->> 'key' = v_pair.key
                and tombstone.value ->> 'identity' =
                    public.colipets_record_identity(v_pair.key, item.value)
        );

        v_result := pg_catalog.jsonb_set(v_result, array[v_pair.key], v_filtered, true);
    end loop;

    return v_result;
end;
$$;

revoke all on function public.colipets_filter_deleted_records(jsonb) from public, anon;
grant execute on function public.colipets_filter_deleted_records(jsonb) to authenticated;

with tombstones(key, identity) as (
    values
        ('taller_movimientos_v1', 'efa56ad9-3a38-4fe3-ba3f-47ee981041e0'),
        ('taller_movimientos_v1', '4ac4b53b-83fe-496f-b67b-387ef15fc919'),
        ('taller_movimientos_v1', 'f6e40383-88cb-47a2-9379-1b13d5bffbe7'),
        ('taller_movimientos_v1', 'c87ec0bb-cdcf-48dd-94f5-c280f1697ca5'),
        ('taller_movimientos_v1', '0eefbe5c-d41e-451a-b926-4f015624861c'),
        ('taller_movimientos_v1', 'bac52c6d-926e-40e8-89a2-192da6d0bf1a'),
        ('taller_movimientos_v1', '8fa034b5-e7d9-40e8-a63c-ce3bc99ee106'),
        ('taller_movimientos_v1', '7d311e2c-8d5e-4fe6-a08d-10c30980a0ec'),
        ('taller_movimientos_v1', '877c8db9-d796-476b-a41d-2ba5d571ed39'),
        ('taller_movimientos_v1', '81bc3567-7574-4302-9e9f-f60b0b80318b'),
        ('taller_movimientos_v1', '1e788647-9bad-4a80-a62a-1f97dcaf18c2'),
        ('taller_movimientos_v1', '50cc7c68-488b-4dff-99ad-c441119e146b'),
        ('taller_movimientos_v1', '0e45a231-2c69-4b41-a57a-4a9d30c4f2e3'),
        ('taller_movimientos_v1', 'be964b09-5583-4443-a338-e145a9d7c207'),
        ('taller_movimientos_v1', '5b6a6995-7950-466d-89e8-f80351432458'),
        ('taller_movimientos_v1', 'a1d26f79-4ae4-4556-8f71-1271c0b3713e'),
        ('taller_movimientos_v1', '9761ba3d-99b3-42c6-8d5d-086d312d861a'),
        ('taller_movimientos_v1', 'ea74deb2-9458-4f9c-9e5a-b95c1d2fce98'),
        ('taller_movimientos_v1', '044367a9-e33d-4431-944d-a0583ffd802f'),
        ('taller_movimientos_v1', '43c4ab6b-fdac-44da-8a54-f3a3daa0e01c'),
        ('taller_movimientos_v1', 'cca8e025-bbfd-4e5c-89c7-7a7a9afbda1c'),
        ('taller_movimientos_v1', '8cabe131-8389-4980-8bfc-cd99b2ffdab7'),
        ('taller_movimientos_v1', '13f54b27-d7c7-40f3-b7a5-5ea4e4777e98'),
        ('taller_movimientos_v1', '3823decf-f12c-478f-8f3e-57989b091efa'),
        ('taller_movimientos_v1', 'd02dff38-6671-49bc-91dd-d198c8f7e514'),
        ('taller_movimientos_v1', 'beddc2de-0ef6-4eae-bfa1-48a452f52791'),
        ('taller_movimientos_v1', 'd7c97606-237c-44eb-b1aa-c8bb0e0a62dc'),
        ('taller_movimientos_v1', '3b0746dc-2d42-4e74-b25c-04b4e2cd8e29'),
        ('taller_pt_vla', 'QAPT20261209'),
        ('colipets_cost_records_v1', '74f57b2f-5bdf-4f4e-8b3c-ca7d9581f87a')
),
records as (
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', tombstones.key || ':' || tombstones.identity,
        'key', tombstones.key,
        'identity', tombstones.identity,
        'deletedAt', now(),
        'reason', 'QA test cleanup'
    )) as data
    from tombstones
)
update public.colipets_app_state as state
set data = pg_catalog.jsonb_set(
    state.data,
    '{colipets_sync_tombstones_v1}',
    public.colipets_merge_json(
        coalesce(state.data -> 'colipets_sync_tombstones_v1', '[]'::jsonb),
        records.data,
        'colipets_sync_tombstones_v1'
    ),
    true
)
from records
where state.user_id = (
    select owner.user_id
    from public.colipets_sync_owner as owner
    where owner.singleton
);

create or replace function public.sync_colipets_app_state(p_data jsonb)
returns table (data jsonb, updated_at timestamptz)
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_user_id uuid := auth.uid();
    v_current jsonb;
    v_merged jsonb;
    v_updated_at timestamptz;
begin
    if v_user_id is null then
        raise exception 'Authentication is required to sync COLIPETS data.';
    end if;

    if pg_catalog.jsonb_typeof(p_data) <> 'object' then
        raise exception 'COLIPETS data must be a JSON object.';
    end if;

    insert into public.colipets_app_state (user_id, data)
    values (v_user_id, '{}'::jsonb)
    on conflict (user_id) do nothing;

    select state.data
    into v_current
    from public.colipets_app_state as state
    where state.user_id = v_user_id
    for update;

    v_merged := public.colipets_filter_deleted_records(
        public.colipets_merge_json(v_current, p_data)
    );

    update public.colipets_app_state as state
    set data = v_merged,
        updated_at = now()
    where state.user_id = v_user_id
    returning state.updated_at into v_updated_at;

    return query select v_merged, v_updated_at;
end;
$$;

revoke all on function public.sync_colipets_app_state(jsonb) from public, anon;
grant execute on function public.sync_colipets_app_state(jsonb) to authenticated;

commit;
