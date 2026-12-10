begin;

create or replace function public.colipets_protect_closed_periods()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
    v_old_balances jsonb := coalesce(nullif(old.data -> 'colipets_balance_monthly_v1', 'null'::jsonb), '[]'::jsonb);
    v_new_balances jsonb := coalesce(nullif(new.data -> 'colipets_balance_monthly_v1', 'null'::jsonb), '[]'::jsonb);
    v_old_movements jsonb := coalesce(nullif(old.data -> 'taller_movimientos_v1', 'null'::jsonb), '[]'::jsonb);
    v_new_movements jsonb := coalesce(nullif(new.data -> 'taller_movimientos_v1', 'null'::jsonb), '[]'::jsonb);
    v_entry jsonb;
    v_period text;
    v_periods text[];
    v_count integer;
begin
    if old.data = '{}'::jsonb then
        return new;
    end if;

    if jsonb_typeof(v_old_balances) <> 'array'
        or jsonb_typeof(v_new_balances) <> 'array'
        or jsonb_typeof(v_old_movements) <> 'array'
        or jsonb_typeof(v_new_movements) <> 'array' then
        raise exception 'COLIPETS period history and movements must be JSON arrays.';
    end if;

    for v_entry in select value from jsonb_array_elements(v_old_balances)
    loop
        v_period := v_entry ->> 'period';
        if v_period is null or v_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then
            continue;
        end if;

        select count(*) into v_count
        from jsonb_array_elements(v_new_balances) as item(value)
        where item.value ->> 'period' = v_period;

        if v_count <> 1 or not exists (
            select 1
            from jsonb_array_elements(v_new_balances) as item(value)
            where item.value ->> 'period' = v_period
                and (item.value - 'reportSnapshot') = (v_entry - 'reportSnapshot')
                and (
                    not (v_entry ? 'reportSnapshot')
                    or item.value -> 'reportSnapshot' = v_entry -> 'reportSnapshot'
                )
        ) then
            raise exception 'The closed COLIPETS balance for % is immutable.', v_period;
        end if;
    end loop;

    for v_entry in select value from jsonb_array_elements(v_new_balances)
    loop
        v_period := v_entry ->> 'period';
        if v_period is null
            or v_period !~ '^\d{4}-(0[1-9]|1[0-2])$'
            or exists (
                select 1
                from jsonb_array_elements(v_old_balances) as item(value)
                where item.value ->> 'period' = v_period
            ) then
            continue;
        end if;

        select count(*) into v_count
        from jsonb_array_elements(v_new_balances) as item(value)
        where item.value ->> 'period' = v_period;

        if v_count <> 1 then
            raise exception 'Only one COLIPETS balance may be closed for %.', v_period;
        end if;
    end loop;

    select array_agg(period) into v_periods
    from (
        select item.value ->> 'period' as period
        from jsonb_array_elements(v_old_balances) as item(value)
        union
        select item.value ->> 'period' as period
        from jsonb_array_elements(v_new_balances) as item(value)
    ) as balances
    where period ~ '^\d{4}-(0[1-9]|1[0-2])$';

    if coalesce(cardinality(v_periods), 0) = 0 then
        return new;
    end if;

    for v_entry in select value from jsonb_array_elements(v_old_movements)
    loop
        v_period := left(coalesce(v_entry ->> 'fecha', ''), 7);
        if not (v_period = any(v_periods)) then
            continue;
        end if;

        if v_entry ->> 'id' is null then
            raise exception 'A movement in closed period % has no stable ID.', v_period;
        end if;

        select count(*) into v_count
        from jsonb_array_elements(v_new_movements) as item(value)
        where item.value ->> 'id' = v_entry ->> 'id';

        if v_count <> 1 or not exists (
            select 1
            from jsonb_array_elements(v_new_movements) as item(value)
            where item.value ->> 'id' = v_entry ->> 'id'
                and item.value = v_entry
        ) then
            raise exception 'Movements in closed COLIPETS period % cannot be edited or deleted.', v_period;
        end if;
    end loop;

    for v_entry in select value from jsonb_array_elements(v_new_movements)
    loop
        v_period := left(coalesce(v_entry ->> 'fecha', ''), 7);
        if not (v_period = any(v_periods)) then
            continue;
        end if;

        if v_entry ->> 'id' is null then
            raise exception 'A movement in closed period % has no stable ID.', v_period;
        end if;

        select count(*) into v_count
        from jsonb_array_elements(v_old_movements) as item(value)
        where item.value ->> 'id' = v_entry ->> 'id';

        if v_count <> 1 or not exists (
            select 1
            from jsonb_array_elements(v_old_movements) as item(value)
            where item.value ->> 'id' = v_entry ->> 'id'
                and item.value = v_entry
        ) then
            raise exception 'Movements cannot be added to closed COLIPETS period %.', v_period;
        end if;
    end loop;

    return new;
end;
$$;

create or replace function public.colipets_merge_json(
    p_current jsonb,
    p_incoming jsonb,
    p_key text default null
)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
    v_result jsonb;
    v_entry jsonb;
    v_existing jsonb;
    v_key text;
    v_identity text;
    v_existing_identity text;
    v_index integer;
    v_found boolean;
    v_identity_by_code boolean;
begin
    if p_key in (
        'taller_pt_vla',
        'taller_mp_vla',
        'taller_nofab_v1',
        'taller_clientes_v1'
    ) and jsonb_typeof(p_incoming) = 'array' then
        return p_incoming;
    end if;

    if jsonb_typeof(p_current) = 'object' and jsonb_typeof(p_incoming) = 'object' then
        v_result := p_current;
        for v_key in select jsonb_object_keys(p_incoming)
        loop
            if v_result ? v_key then
                v_result := jsonb_set(
                    v_result,
                    array[v_key],
                    public.colipets_merge_json(v_result -> v_key, p_incoming -> v_key, v_key),
                    true
                );
            else
                v_result := jsonb_set(v_result, array[v_key], p_incoming -> v_key, true);
            end if;
        end loop;
        return v_result;
    end if;

    if jsonb_typeof(p_current) = 'array' and jsonb_typeof(p_incoming) = 'array' then
        v_result := p_current;
        v_identity_by_code := p_key in (
            'taller_pt_vla',
            'taller_mp_vla',
            'taller_nofab_v1',
            'taller_clientes_v1'
        );

        for v_entry in select value from jsonb_array_elements(p_incoming)
        loop
            v_identity := coalesce(
                v_entry ->> 'id',
                v_entry ->> 'operationId',
                v_entry ->> 'numero',
                case when v_identity_by_code then v_entry ->> 'codigo' end,
                case when p_key = 'colipets_balance_monthly_v1' then v_entry ->> 'period' end,
                v_entry::text
            );
            v_found := false;

            for v_index in 0 .. jsonb_array_length(v_result) - 1
            loop
                v_existing := v_result -> v_index;
                v_existing_identity := coalesce(
                    v_existing ->> 'id',
                    v_existing ->> 'operationId',
                    v_existing ->> 'numero',
                    case when v_identity_by_code then v_existing ->> 'codigo' end,
                    case when p_key = 'colipets_balance_monthly_v1' then v_existing ->> 'period' end,
                    v_existing::text
                );

                if v_identity = v_existing_identity then
                    v_result := jsonb_set(
                        v_result,
                        array[v_index::text],
                        public.colipets_merge_json(v_existing, v_entry, p_key),
                        false
                    );
                    v_found := true;
                    exit;
                end if;
            end loop;

            if not v_found then
                v_result := v_result || jsonb_build_array(v_entry);
            end if;
        end loop;

        return v_result;
    end if;

    return p_incoming;
end;
$$;

revoke all on function public.colipets_merge_json(jsonb, jsonb, text) from public, anon;
grant execute on function public.colipets_merge_json(jsonb, jsonb, text) to authenticated;

drop trigger if exists colipets_protect_closed_periods
    on public.colipets_app_state;

create trigger colipets_protect_closed_periods
    before update of data on public.colipets_app_state
    for each row
    execute function public.colipets_protect_closed_periods();

revoke all on function public.colipets_protect_closed_periods() from public, anon, authenticated;

commit;
