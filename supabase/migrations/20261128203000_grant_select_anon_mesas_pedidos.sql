-- Cardápio do /pedido anônimo vazio: as políticas RLS para `anon` existem, mas
-- nenhuma delas entra em vigor sem GRANT — o PostgreSQL nega o acesso à tabela
-- inteira antes de avaliar a política quando o papel não tem privilégio.
-- Apenas grants (nenhuma política é alterada; elas continuam limitando o que o anon vê).
GRANT SELECT ON public.produtos, public.mesas, public.configuracoes_bar, public.comandas, public.comanda_itens TO anon;
