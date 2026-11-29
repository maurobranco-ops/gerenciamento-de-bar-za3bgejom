-- ============================================================================
-- COLISÃO DE COMANDA ENTRE TENANTS no caminho anônimo do /pedido
--
-- Prova real via PostgREST anon (edge diag-anon-contexto, 2026-11-29) mostrou:
--   iniciar_atendimento_online com x-tenant do R Burguer + mesa 1
--   → 23505 duplicate key comandas_pkey (id = 'cmd-01' já existia no Rachide).
--
-- Causa raiz: a PK de comandas é (id) simples, e o id gerado é 'cmd-XX' —
-- igual em todos os tenants. O EXISTS dentro da RPC filtra por (id, tenant_id),
-- mas a colisão de PK é GLOBAL e aborta o INSERT.
--
-- Correção (estrutural, sem tocar em dados):
-- 1. PK de comandas vira (tenant_id, id) — o par que todas as leituras já usam;
--    mantém ids 'cmd-XX' únicos DENTRO de cada tenant (Rachide e R Burguer
--    podem ter cmd-01 cada um, como a prova real já produziu no banco).
-- 2. FKs que apontam para comandas são recriadas: comanda_itens passa a
--    referenciar (comanda_id, tenant_id) junto com a própria PK do item;
--    caixa e fiscal ficam com (comanda_id, tenant_id) ON DELETE SET NULL.
-- ============================================================================

-- FKs que referenciam comandas: derruba para refazer para a PK composta.
alter table public.comanda_itens
  drop constraint if exists comanda_itens_comanda_id_fkey;
alter table public.movimentos_caixa
  drop constraint if exists movimentos_caixa_comanda_id_fkey;
alter table public.documentos_fiscais
  drop constraint if exists documentos_fiscais_comanda_id_fkey;

alter table public.comandas drop constraint if exists comandas_pkey;

-- PK composta, reaproveitando o índice único uq_comandas_tenant_id que já existe
alter table public.comandas
  add constraint comandas_pkey primary key using index uq_comandas_tenant_id;

-- FKs refeitas, agora compostas, apontando para a PK (tenant_id, id).
alter table public.comanda_itens
  add constraint comanda_itens_comanda_id_fkey
  foreign key (tenant_id, comanda_id) references public.comandas (tenant_id, id)
  on delete cascade;

alter table public.movimentos_caixa
  add constraint movimentos_caixa_comanda_id_fkey
  foreign key (tenant_id, comanda_id) references public.comandas (tenant_id, id)
  on delete set null;

alter table public.documentos_fiscais
  add constraint documentos_fiscais_comanda_id_fkey
  foreign key (tenant_id, comanda_id) references public.comandas (tenant_id, id)
  on delete set null;
