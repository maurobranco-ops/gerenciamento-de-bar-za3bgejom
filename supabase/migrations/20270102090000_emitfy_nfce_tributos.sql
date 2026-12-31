-- Parte 2-b: NFC-e usa tributos de MERCADORIA (regime/CFOP/CSOSN-CST), não de NFS-e
-- (LC 116, NBS, código municipal e alíquota ISS saem da UI e deixam de ser lidas/gravadas).
-- As colunas emitfy_lc116/emitfy_nbs/emitfy_codigo_municipio_servico/emitfy_aliquota_iss
-- permanecem no banco (não destrutivas), apenas sem uso no app.

ALTER TABLE public.configuracoes_bar
  ADD COLUMN IF NOT EXISTS emitfy_regime_tributario text NOT NULL DEFAULT 'simples',
  ADD COLUMN IF NOT EXISTS emitfy_cfop_padrao text NOT NULL DEFAULT '5102',
  ADD COLUMN IF NOT EXISTS emitfy_csosn_padrao text,
  ADD COLUMN IF NOT EXISTS emitfy_cst_padrao text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'configuracoes_bar_emitfy_regime_check'
      AND conrelid = 'public.configuracoes_bar'::regclass
  ) THEN
    ALTER TABLE public.configuracoes_bar
      ADD CONSTRAINT configuracoes_bar_emitfy_regime_check
      CHECK (emitfy_regime_tributario IN ('simples', 'normal'));
  END IF;
END $$;

-- authenticated já tem SELECT por colunas (migração 20270102100000): conceder as colunas novas.
GRANT SELECT (
  emitfy_regime_tributario, emitfy_cfop_padrao, emitfy_csosn_padrao, emitfy_cst_padrao
) ON public.configuracoes_bar TO authenticated;

-- Papel que faz upsert (Gerente, via RLS configuracoes_bar_insert/update_gerente).
GRANT INSERT (
  emitfy_regime_tributario, emitfy_cfop_padrao, emitfy_csosn_padrao, emitfy_cst_padrao
), UPDATE (
  emitfy_regime_tributario, emitfy_cfop_padrao, emitfy_csosn_padrao, emitfy_cst_padrao
) ON public.configuracoes_bar TO authenticated;

-- NCM do produto (NFC-e): 8 dígitos, opcional (NULL enquanto não preenchido).
ALTER TABLE public.produtos ADD COLUMN IF NOT EXISTS ncm varchar(8);

GRANT SELECT (ncm), INSERT (ncm), UPDATE (ncm) ON public.produtos TO authenticated;
GRANT SELECT (ncm) ON public.produtos TO anon;
