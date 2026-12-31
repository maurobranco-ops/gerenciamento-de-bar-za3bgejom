-- Integração Emitfy (NFC-e) — configuração por tenant em configuracoes_bar.
-- Idempotente: ADD COLUMN IF NOT EXISTS. A RLS existente (tenant_id = estabelecimento_atual()
-- e is_gerente() para escrita) continua valendo para as colunas novas.

ALTER TABLE public.configuracoes_bar
  ADD COLUMN IF NOT EXISTS emitfy_ambiente text NOT NULL DEFAULT 'sandbox',
  ADD COLUMN IF NOT EXISTS emitfy_sandbox_api_key text,
  ADD COLUMN IF NOT EXISTS emitfy_sandbox_api_secret text,
  ADD COLUMN IF NOT EXISTS emitfy_sandbox_company_id text,
  ADD COLUMN IF NOT EXISTS emitfy_prod_api_key text,
  ADD COLUMN IF NOT EXISTS emitfy_prod_api_secret text,
  ADD COLUMN IF NOT EXISTS emitfy_prod_company_id text,
  ADD COLUMN IF NOT EXISTS emitfy_lc116 text,
  ADD COLUMN IF NOT EXISTS emitfy_nbs text,
  ADD COLUMN IF NOT EXISTS emitfy_codigo_municipio_servico text,
  ADD COLUMN IF NOT EXISTS emitfy_aliquota_iss numeric(5,2);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'configuracoes_bar_emitfy_ambiente_check'
      AND conrelid = 'public.configuracoes_bar'::regclass
  ) THEN
    ALTER TABLE public.configuracoes_bar
      ADD CONSTRAINT configuracoes_bar_emitfy_ambiente_check
      CHECK (emitfy_ambiente IN ('sandbox', 'producao'));
  END IF;
END $$;

-- Segredos Emitfy não podem ser lidos pelo papel anônimo (/pedido). Concede ao anon
-- somente as colunas não sensíveis que o fluxo público usa.
REVOKE SELECT ON public.configuracoes_bar FROM anon;
GRANT SELECT (
  id, taxa_servico_padrao, taxa_entrega_delivery, razao_social, nome_fantasia, cnpj,
  inscricao_estadual, endereco_completo, telefone, impressora_fiscal_nome,
  impressora_fiscal_ativa, impressora_cozinha_nome, impressora_cozinha_ativa,
  pix_chave, pix_beneficiario_nome, pix_cidade, updated_at, created_at
) ON public.configuracoes_bar TO anon;
