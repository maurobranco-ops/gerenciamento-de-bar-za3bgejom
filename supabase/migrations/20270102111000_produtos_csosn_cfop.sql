-- Parte 2-c: CSOSN e CFOP por produto (NFC-e — Simples Nacional/Paraíba, Anexo 121-A do RICMS/PB).
-- Replicação do padrão da coluna ncm (v0.0.112 / 20270102090000): idempotente, com grants
-- authenticated = arw (SELECT/INSERT/UPDATE) e anon = r (SELECT).
-- CSOSN restrito a 102 (Tributada sem crédito) e 500 (ICMS-ST) — nunca 101/103/400
-- (rejeições 384/600 da SEFAZ-PB). CFOP padrão 5102 (venda de mercadoria) e 5405 (ST).

ALTER TABLE public.produtos
  ADD COLUMN IF NOT EXISTS csosn varchar(3) NOT NULL DEFAULT '102',
  ADD COLUMN IF NOT EXISTS cfop varchar(4) NOT NULL DEFAULT '5102';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'produtos_csosn_check'
      AND conrelid = 'public.produtos'::regclass
  ) THEN
    ALTER TABLE public.produtos
      ADD CONSTRAINT produtos_csosn_check
      CHECK (csosn IN ('102', '500'));
  END IF;
END $$;

GRANT SELECT (csosn, cfop), INSERT (csosn, cfop), UPDATE (csosn, cfop) ON public.produtos TO authenticated;
GRANT SELECT (csosn, cfop) ON public.produtos TO anon;
