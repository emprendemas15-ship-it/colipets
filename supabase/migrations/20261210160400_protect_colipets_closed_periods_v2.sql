begin;

create or replace function public.colipets_protect_closed_periods()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
    v_old_balances jsonb := coalesce(old.data -> 'colipets_balance_monthly_v1', '[]'::jsonb);
    v_new_balances jsonb := coalesce(new.data -> 'colipets_balance_monthly_v1', '[]'::jsonb);
    v_old_movements jsonb := coalesce(old.data -> 'taller_movimientos_v1', '[]'::jsonb);
    v_new_movements jsonb := coalesce(new.data -> 'taller_movimientos_v1', '[]'::jsonb);
    v_entry jsonb;
    v_period text;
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
        if v_period is not null
            and not exists (
                select 1
                from jsonb_array_elements(v_new_balances) as item(value)
                where item.value ->> 'period' = v_period
                    and item.value = v_entry
            ) then
            raise exception 'The closed COLIPETS balance for % is immutable.', v_period;
        end if;
    end loop;

    for v_entry in select value from jsonb_array_elements(v_old_movements)
    loop
        v_period := left(coalesce(v_entry ->> 'fecha', ''), 7);
        if exists (
            select 1
            from jsonb_array_elements(v_old_balances) as item(value)
            where item.value ->> 'period' = v_period
        ) and not exists (
            select 1
            from jsonb_array_elements(v_new_movements) as item(value)
            where item.value = v_entry
        ) then
            raise exception 'Movements in closed COLIPETS period % cannot be edited or deleted.', v_period;
        end if;
    end loop;

    for v_entry in select value from jsonb_array_elements(v_new_movements)
    loop
        v_period := left(coalesce(v_entry ->> 'fecha', ''), 7);
        if exists (
            select 1
            from jsonb_array_elements(v_new_balances) as item(value)
            where item.value ->> 'period' = v_period
        ) and not exists (
            select 1
            from jsonb_array_elements(v_old_movements) as item(value)
            where item.value = v_entry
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
