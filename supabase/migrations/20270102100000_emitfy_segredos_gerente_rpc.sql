-- Segredos Emitfy (api key/secret sandbox e produção) não podem ser lidos por usuários
-- autenticados nem pelo papel anônimo. Leitura só via RPC de Gerente (máscara), escrita só via RPC.

-- 1) Column-level privileges: authenticated perde o SELECT de tabela inteira e recebe
--    SELECT somente nas colunas não-secretas. anon já não tinha os segredos (migração anterior).
REVOKE SELECT ON public.configuracoes_bar FROM authenticated;
REVOKE SELECT (
  emitfy_sandbox_api_key, emitfy_sandbox_api_secret, emitfy_prod_api_key, emitfy_prod_api_secret
) ON public.configuracoes_bar FROM anon, authenticated;

GRANT SELECT (
  id, taxa_servico_padrao, taxa_entrega_delivery, razao_social, nome_fantasia, cnpj,
  inscricao_estadual, endereco_completo, telefone, impressora_fiscal_nome,
  impressora_fiscal_ativa, impressora_cozinha_nome, impressora_cozinha_ativa,
  pix_chave, pix_beneficiario_nome, pix_cidade, created_at, updated_at, tenant_id,
  emitfy_ambiente, emitfy_sandbox_company_id, emitfy_prod_company_id, emitfy_lc116,
  emitfy_nbs, emitfy_codigo_municipio_servico, emitfy_aliquota_iss
) ON public.configuracoes_bar TO authenticated;

-- 2) Helper de máscara (interno): mostra só os 4 últimos caracteres; vazio se não há valor.
CREATE OR REPLACE FUNCTION public.emitfy_mascarar_segredo(p_valor text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN p_valor IS NULL OR btrim(p_valor) = '' THEN NULL
    WHEN char_length(btrim(p_valor)) >= 8 THEN '••••••' || right(btrim(p_valor), 4)
    ELSE '••••••'
  END
$$;

REVOKE ALL ON FUNCTION public.emitfy_mascarar_segredo(text) FROM PUBLIC, anon, authenticated;

-- 3) RPC de Gerente: devolve SOMENTE as máscaras dos segredos do tenant logado.
CREATE OR REPLACE FUNCTION public.gerente_obter_emitfy_segredos()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tenant uuid;
  v_sandbox_key text;
  v_sandbox_secret text;
  v_prod_key text;
  v_prod_secret text;
BEGIN
  IF NOT public.is_gerente() THEN
    RAISE EXCEPTION 'Acesso negado: apenas o Gerente do estabelecimento pode ver as credenciais Emitfy.';
  END IF;

  SELECT tenant_id INTO v_tenant FROM public.perfis_usuarios WHERE id = auth.uid();
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'Gerente sem estabelecimento vinculado.';
  END IF;

  SELECT emitfy_sandbox_api_key, emitfy_sandbox_api_secret, emitfy_prod_api_key, emitfy_prod_api_secret
    INTO v_sandbox_key, v_sandbox_secret, v_prod_key, v_prod_secret
    FROM public.configuracoes_bar
    WHERE id = 'principal' AND tenant_id = v_tenant;

  RETURN jsonb_build_object(
    'sandbox_api_key', public.emitfy_mascarar_segredo(v_sandbox_key),
    'sandbox_api_secret', public.emitfy_mascarar_segredo(v_sandbox_secret),
    'prod_api_key', public.emitfy_mascarar_segredo(v_prod_key),
    'prod_api_secret', public.emitfy_mascarar_segredo(v_prod_secret)
  );
END;
$$;

-- 4) RPC de Gerente: grava segredos do tenant logado. Campo em branco preserva o valor existente.
CREATE OR REPLACE FUNCTION public.gerente_salvar_emitfy_segredos(
  p_sandbox_api_key text,
  p_sandbox_api_secret text,
  p_prod_api_key text,
  p_prod_api_secret text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tenant uuid;
  v_campo text;
  v_valor text;
BEGIN
  IF NOT public.is_gerente() THEN
    RAISE EXCEPTION 'Acesso negado: apenas o Gerente do estabelecimento pode alterar as credenciais Emitfy.';
  END IF;

  SELECT tenant_id INTO v_tenant FROM public.perfis_usuarios WHERE id = auth.uid();
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'Gerente sem estabelecimento vinculado.';
  END IF;

  FOREACH v_valor IN ARRAY ARRAY[p_sandbox_api_key, p_sandbox_api_secret, p_prod_api_key, p_prod_api_secret]
  LOOP
    IF v_valor IS NOT NULL AND char_length(btrim(v_valor)) > 512 THEN
      RAISE EXCEPTION 'Credencial Emitfy muito longa.';
    END IF;
  END LOOP;

  UPDATE public.configuracoes_bar
  SET emitfy_sandbox_api_key = COALESCE(NULLIF(btrim(p_sandbox_api_key), ''), emitfy_sandbox_api_key),
      emitfy_sandbox_api_secret = COALESCE(NULLIF(btrim(p_sandbox_api_secret), ''), emitfy_sandbox_api_secret),
      emitfy_prod_api_key = COALESCE(NULLIF(btrim(p_prod_api_key), ''), emitfy_prod_api_key),
      emitfy_prod_api_secret = COALESCE(NULLIF(btrim(p_prod_api_secret), ''), emitfy_prod_api_secret),
      updated_at = now()
  WHERE id = 'principal' AND tenant_id = v_tenant;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Configuração do estabelecimento não encontrada. Salve a seção novamente.';
  END IF;

  RETURN jsonb_build_object('sucesso', true);
END;
$$;

REVOKE ALL ON FUNCTION public.gerente_obter_emitfy_segredos() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gerente_obter_emitfy_segredos() TO authenticated;

REVOKE ALL ON FUNCTION public.gerente_salvar_emitfy_segredos(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gerente_salvar_emitfy_segredos(text, text, text, text) TO authenticated;
