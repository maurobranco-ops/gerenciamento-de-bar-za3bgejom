-- Parte 1 de 2 — Categorias dinâmicas do cardápio (por estabelecimento, multitenant).
-- Hoje produtos.categoria é texto travado no CHECK produtos_categoria_check: categorias
-- novas (Sanduíches, Refeições, Combos) são rejeitadas pelo servidor. Esta migração:
--   1) cria public.categorias (id, tenant_id, nome único por tenant, ordem, ativa),
--      com RLS espelhando produtos (select authenticated por estabelecimento_atual,
--      select anon pela mesa via x-mesa; escrita só Gerente);
--   2) semeia, idempotentemente, nos tenants existentes, as 9 categorias atuais de
--      produtos + Sanduíches, Refeições e Combos;
--   3) remove o CHECK produtos_categoria_check e restringe produtos.categoria às
--      categorias (ativas ou não) do próprio tenant via trigger — validação mais forte
--      que FK composta (que exigiria recriar a PK de produtos e tocar FKs existentes),
--      sem quebrar o fluxo anônimo /pedido (o SELECT de produtos não é afetado).

-- ---------------------------------------------------------------------------
-- 1. Tabela public.categorias
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.categorias (
  id uuid PRIMARY KEY DEFAULT extensions.gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.estabelecimentos(id) ON DELETE CASCADE,
  nome text NOT NULL,
  ordem integer NOT NULL DEFAULT 0,
  ativa boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_categorias_tenant_nome UNIQUE (tenant_id, nome)
);

ALTER TABLE public.categorias ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 2. Seed idempotente nos tenants existentes (Rachide Bar e R Burguer)
--    9 categorias atuais de produtos + Sanduíches, Refeições e Combos.
-- ---------------------------------------------------------------------------
INSERT INTO public.categorias (tenant_id, nome, ordem, ativa)
SELECT e.id, c.nome, c.ordem, true
FROM public.estabelecimentos e
CROSS JOIN (VALUES
  ('Cervejas', 1),
  ('Petiscos', 2),
  ('Destilados', 3),
  ('Refrigerantes', 4),
  ('Porções', 5),
  ('Drinks', 6),
  ('Lanches', 7),
  ('Bebidas', 8),
  ('Sobremesas', 9),
  ('Sanduíches', 10),
  ('Refeições', 11),
  ('Combos', 12)
) AS c(nome, ordem)
ON CONFLICT (tenant_id, nome) DO NOTHING;

-- Garante a mesma lista para qualquer tenant criado depois (Admin cadastra novo bar).
CREATE OR REPLACE FUNCTION public.categorias_seed_novo_estabelecimento()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $$
BEGIN
  INSERT INTO public.categorias (tenant_id, nome, ordem, ativa)
  SELECT NEW.id, c.nome, c.ordem, true
  FROM (VALUES
    ('Cervejas', 1), ('Petiscos', 2), ('Destilados', 3), ('Refrigerantes', 4),
    ('Porções', 5), ('Drinks', 6), ('Lanches', 7), ('Bebidas', 8), ('Sobremesas', 9),
    ('Sanduíches', 10), ('Refeições', 11), ('Combos', 12)
  ) AS c(nome, ordem)
  ON CONFLICT (tenant_id, nome) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_categorias_seed_novo_estabelecimento ON public.estabelecimentos;
CREATE TRIGGER trg_categorias_seed_novo_estabelecimento
  AFTER INSERT ON public.estabelecimentos
  FOR EACH ROW EXECUTE FUNCTION public.categorias_seed_novo_estabelecimento();

-- ---------------------------------------------------------------------------
-- 3. Fim do CHECK de categoria; produtos.categoria passa a validar contra as
--    categorias do tenant via trigger (funciona para anon/gerente/caixa/garçom).
-- ---------------------------------------------------------------------------
ALTER TABLE public.produtos DROP CONSTRAINT IF EXISTS produtos_categoria_check;

CREATE OR REPLACE FUNCTION public.validar_categoria_produto()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_tenant uuid;
  v_categoria text;
BEGIN
  v_categoria := NULLIF(TRIM(NEW.categoria), '');
  IF v_categoria IS NULL THEN
    RAISE EXCEPTION 'Categoria do produto é obrigatória'
      USING ERRCODE = '23514';
  END IF;

  SELECT tenant_id INTO v_tenant FROM public.produtos WHERE id = NEW.id;

  IF v_tenant IS NULL THEN
    v_tenant := COALESCE(NEW.tenant_id, public.estabelecimento_atual());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.categorias
    WHERE tenant_id = v_tenant AND lower(nome) = lower(v_categoria)
  ) THEN
    RAISE EXCEPTION 'Categoria "%" não cadastrada para este estabelecimento', v_categoria
      USING ERRCODE = '23514';
  END IF;

  NEW.categoria := v_categoria;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validar_categoria_produto ON public.produtos;
CREATE TRIGGER trg_validar_categoria_produto
  BEFORE INSERT OR UPDATE OF categoria ON public.produtos
  FOR EACH ROW EXECUTE FUNCTION public.validar_categoria_produto();

-- ---------------------------------------------------------------------------
-- 4. RLS de categorias — espelha produtos (anon lê pela mesa via header x-mesa;
--    authenticated lê por estabelecimento_atual; escrita só Gerente).
-- ---------------------------------------------------------------------------
CREATE POLICY categorias_select_authenticated
  ON public.categorias FOR SELECT
  TO authenticated
  USING (tenant_id = public.estabelecimento_atual());

CREATE POLICY categorias_select_anon_mesa
  ON public.categorias FOR SELECT
  TO anon
  USING (
    tenant_id = public.tenant_do_pedido_anonimo(
      (NULLIF((current_setting('request.headers', true)::json ->> 'x-tenant'), '')::uuid),
      (NULLIF((current_setting('request.headers', true)::json ->> 'x-mesa'), '')::integer)
    )
  );

CREATE POLICY categorias_insert_gerente
  ON public.categorias FOR INSERT
  TO authenticated
  WITH CHECK (tenant_id = public.estabelecimento_atual() AND public.is_gerente());

CREATE POLICY categorias_update_gerente
  ON public.categorias FOR UPDATE
  TO authenticated
  USING (tenant_id = public.estabelecimento_atual() AND public.is_gerente())
  WITH CHECK (tenant_id = public.estabelecimento_atual() AND public.is_gerente());

CREATE POLICY categorias_delete_gerente
  ON public.categorias FOR DELETE
  TO authenticated
  USING (tenant_id = public.estabelecimento_atual() AND public.is_gerente());

-- ---------------------------------------------------------------------------
-- 5. RPC do Gerente: renomear categoria migrando os produtos numa transação única.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.gerente_renomear_categoria(p_categoria_id uuid, p_novo_nome text)
RETURNS public.categorias
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_tenant uuid;
  v_nome_antigo text;
  v_nome_novo text;
  v_ordenamento int;
  v_ativa bool;
BEGIN
  IF NOT public.is_gerente() THEN
    RAISE EXCEPTION 'Apenas Gerente pode renomear categorias' USING ERRCODE = '42501';
  END IF;

  v_nome_novo := NULLIF(TRIM(p_novo_nome), '');
  IF v_nome_novo IS NULL THEN
    RAISE EXCEPTION 'Novo nome é obrigatório';
  END IF;

  SELECT tenant_id, nome, ordem, ativa
    INTO v_tenant, v_nome_antigo, v_ordenamento, v_ativa
  FROM public.categorias
  WHERE id = p_categoria_id
    AND tenant_id = public.estabelecimento_atual();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Categoria não encontrada' USING ERRCODE = 'P0002';
  END IF;

  IF lower(v_nome_antigo) = lower(v_nome_novo) THEN
    RETURN (SELECT c FROM public.categorias c WHERE c.id = p_categoria_id);
  END IF;

  -- A categoria já existe com o nome destino? Migra os produtos para ela e desativa a antiga.
  IF EXISTS (
    SELECT 1 FROM public.categorias
    WHERE tenant_id = v_tenant AND lower(nome) = lower(v_nome_novo)
  ) THEN
    UPDATE public.produtos SET categoria = v_nome_novo WHERE tenant_id = v_tenant AND categoria = v_nome_antigo;
    UPDATE public.categorias SET ativa = false, updated_at = now() WHERE id = p_categoria_id;
    RETURN (SELECT c FROM public.categorias c WHERE c.id = (SELECT id FROM public.categorias WHERE tenant_id = v_tenant AND lower(nome) = lower(v_nome_novo) LIMIT 1));
  END IF;

  -- Caso normal: renomeia e migra os produtos.
  UPDATE public.categorias SET nome = v_nome_novo, updated_at = now() WHERE id = p_categoria_id;
  UPDATE public.produtos SET categoria = v_nome_novo WHERE tenant_id = v_tenant AND categoria = v_nome_antigo;

  RETURN (SELECT c FROM public.categorias c WHERE c.id = p_categoria_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.gerente_renomear_categoria(uuid, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 6. Grants (espelham produtos: authenticated = arw, anon = r)
--    PK de categorias é uuid (gen_random_uuid), sem sequência envolvida.
-- ---------------------------------------------------------------------------
GRANT SELECT ON public.categorias TO authenticated;
GRANT SELECT ON public.categorias TO anon;
GRANT INSERT, UPDATE, DELETE ON public.categorias TO authenticated;
