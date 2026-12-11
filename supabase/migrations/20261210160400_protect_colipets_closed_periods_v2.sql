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
    v_movement_id text;
    v_count integer;
begin
    if jsonb_typeof(v_old_balances) <> 'array'
        or jsonb_typeof(v_new_balances) <> 'array'
        or jsonb_typeof(v_old_movements) <> 'array'
        or jsonb_typeof(v_new_movements) <> 'array' then
        raise exception 'COLIPETS period history and movements must be JSON arrays.';
    end if;

    if old.data = '{}'::jsonb then
        return new;
    end if;

    for v_entry in select value from jsonb_array_elements(v_old_balances)
    loop
        v_period := v_entry ->> 'period';
        if v_period is null or v_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then
            continue;
        end if;

        select count(*) into v_count
        from jsonb_array_elements(v_old_balances) as item(value)
        where item.value ->> 'period' = v_period;

        if v_count <> 1 then
            raise exception 'Only one COLIPETS balance may exist for %.', v_period;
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
        if v_periods is null or not v_period = any(v_periods) then
            continue;
        end if;

        v_movement_id := nullif(v_entry ->> 'id', '');
        if v_movement_id is null then
            raise exception 'A movement in closed period % has no stable ID.', v_period;
        end if;

        select count(*) into v_count
        from jsonb_array_elements(v_old_movements) as item(value)
        where item.value ->> 'id' = v_movement_id;

        if v_count <> 1 then
            raise exception 'Movement IDs in closed COLIPETS period % must be unique.', v_period;
        end if;

        select count(*) into v_count
        from jsonb_array_elements(v_new_movements) as item(value)
        where item.value ->> 'id' = v_movement_id;

        if v_count <> 1 or not exists (
            select 1
            from jsonb_array_elements(v_new_movements) as item(value)
            where item.value ->> 'id' = v_movement_id
                and item.value = v_entry
        ) then
            raise exception 'Movements in closed COLIPETS period % cannot be edited or deleted.', v_period;
        end if;
    end loop;

    for v_entry in select value from jsonb_array_elements(v_new_movements)
    loop
        v_period := left(coalesce(v_entry ->> 'fecha', ''), 7);
        if v_periods is null or not v_period = any(v_periods) then
            continue;
        end if;

        v_movement_id := nullif(v_entry ->> 'id', '');
        if v_movement_id is null then
            raise exception 'A movement in closed period % has no stable ID.', v_period;
        end if;

        select count(*) into v_count
        from jsonb_array_elements(v_old_movements) as item(value)
        where item.value ->> 'id' = v_movement_id;

        if v_count <> 1 or not exists (
            select 1
            from jsonb_array_elements(v_old_movements) as item(value)
            where item.value ->> 'id' = v_movement_id
                and item.value = v_entry
        ) then
            raise exception 'Movements cannot be added to closed COLIPETS period %.', v_period;
        end if;
    end loop;

    return new;
end;
$$;

drop trigger if exists colipets_protect_closed_periods
    on public.colipets_app_state;

create trigger colipets_protect_closed_periods
    before update of data on public.colipets_app_state
    for each row
    execute function public.colipets_protect_closed_periods();

revoke all on function public.colipets_protect_closed_periods()
    from public, anon, authenticated;

commit;
