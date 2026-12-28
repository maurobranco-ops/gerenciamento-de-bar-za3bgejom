-- ============================================================================
-- VAZAMENTO 2 (v0.0.101) — validação da sessão anônima persistida contra o
-- banco, para o caminho em que a URL do /pedido NÃO traz ?t=.
--
-- Problema: sem ?t= na URL, o tenant da sessão persistida em sessionStorage
-- de visita ANTERIOR (possivelmente de OUTRO estabelecimento) vence sem prova
-- e os headers x-tenant/x-mesa saem apontando para o bar errado.
--
-- Solução: a sessão só vale quando o NÚMERO da mesa dela existe em EXATAMENTE
-- UM estabelecimento e esse estabelecimento é o gravado na sessão (o consumidor
-- em validacaoSessao.ts compara o retorno com sessao.tenantId). Mesa inexistente
-- ou presente em dois bares → null → contexto descartado → tela
-- "Leia o QR Code da mesa".
--
-- SECURITY DEFINER + STABLE + search_path fixo: mesma família das RPCs
-- anônimas do /pedido (tenant_do_pedido_anonimo). Só leitura de mesas.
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
