-- ============================================================================
-- VAZAMENTO 2 (v0.0.101) — CORRETIVA: a primeira versão da RPC contava
-- "exatamente um" por GRUPO DE TENANT (having count(*) = 1 dentro de cada
-- tenant) — a mesa 1, que existe nos DOIS bares, passava e devolvia o tenant
-- errado. Aqui a regra certa: o número da mesa deve ter EXATAMENTE UM DONO
-- (distinct tenant_id entre todas as mesas com aquele número = 1).
-- Idempotente: DROP ... IF EXISTS antes do CREATE.
-- ============================================================================

drop function if exists public.mesas_em_exatamente_um_estabelecimento(integer);

create function public.mesas_em_exatamente_um_estabelecimento(p_mesa integer)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  with donos as (
    select distinct m.tenant_id
    from public.mesas m
    where p_mesa is not null
      and p_mesa > 0
      and m.numero = p_mesa
  )
  select d.tenant_id
  from donos d
  where (select count(*) from donos) = 1;
$$;

-- Executável pelo cliente anônimo do /pedido (mesma família das RPCs anônimas)
grant execute on function public.mesas_em_exatamente_um_estabelecimento(integer)
  to anon, authenticated;
