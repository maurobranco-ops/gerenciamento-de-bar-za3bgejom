-- Limpeza: remove a função temporária de diagnóstico criada para provar a
-- leitura anônima (a prova foi feita; a migração de grants é a mudança real).
drop function if exists public.diagnostico_contagem_anon_qr(uuid, integer);
