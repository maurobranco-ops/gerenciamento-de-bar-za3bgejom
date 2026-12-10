-- ============================================================================
-- CONTEXTO_NAO_RESOLVIDO também nas RPCs de LEITURA do caminho anônimo
-- (obter_detalhes_conta_mesa, obter_status_pedido_mesa)
--
-- Bug: quando a validação do header x-tenant falhava, as duas RPCs devolviam
-- apenas {encontrada:false} / zero linhas — silencioso. O celular mantinha o
-- valor parcial da mesa e o polling de 4s ignorava a resposta.
--
-- Solução (padrão da 20261128210000, já aplicado a iniciar_atendimento_online,
-- enviar_pedido_online e solicitar_conta_mesa): nas duas RPCs de leitura,
-- preparar_contexto_tenant_mesa decide o contexto (e registra o motivo em
-- app.erro_contexto); falhou → devolve codigo + mensagem exatos em vez de
-- encontrada:false silencioso.
--
-- obter_status_pedido_mesa muda de RETURNS TABLE para RETURNS jsonb: ela só é
-- chamada pelo /pedido anônimo (PedidoOnline.tsx), que passa a ler itens/codigo
-- do objeto. Assinatura antiga é derrubada (DROP FUNCTION IF EXISTS).
--
-- Convenções: DROP FUNCTION IF EXISTS antes de cada CREATE (evita 42P13/2BP01);
-- nada aqui usa gen_salt/crypt (pgcrypto vive no schema extensions).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Detalhes da conta da mesa — cliente /pedido (anônimo) e caixa (logado)
-- ----------------------------------------------------------------------------
drop function if exists public.obter_detalhes_conta_mesa(integer);

create function public.obter_detalhes_conta_mesa(p_mesa_numero integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
DECLARE
  v_comanda_id TEXT;
  v_cmd RECORD;
  v_cfg RECORD;
  v_subtotal NUMERIC(10,2) := 0.00;
  v_taxa_padrao NUMERIC(10,2) := 10.00;
  v_taxa_servico NUMERIC(10,2) := 0.00;
  v_total NUMERIC(10,2) := 0.00;
  v_itens JSONB := '[]'::jsonb;
  v_status_conta_sanitizado TEXT;
  v_conta_solicitada_sanitizada BOOLEAN;
  v_fisc RECORD;
  v_nfce_doc JSONB := NULL;
  v_tenant uuid;
  v_cod TEXT;
BEGIN
  IF p_mesa_numero IS NULL OR p_mesa_numero < 1 THEN
    RETURN jsonb_build_object(
      'encontrada', false,
      'codigo', 'MESA_INVALIDA',
      'mensagem', 'Número de mesa inválido — reabra pelo QR Code da mesa'
    );
  END IF;

  -- Isolamento multi-tenant com motivo explícito: logado → estabelecimento do
  -- usuário; anônimo → tenant resolvido pelo par (x-tenant, mesa). Falhou →
  -- codigo/mensagem do motivo (CONTEXTO_NAO_RESOLVIDO/ESTABELECIMENTO_DIFERENTE).
  IF NOT public.preparar_contexto_tenant_mesa(p_mesa_numero) THEN
    v_cod := public.codigo_falha_contexto();
    IF v_cod = 'CONTEXTO_NAO_RESOLVIDO' THEN
      RETURN jsonb_build_object(
        'encontrada', false,
        'codigo', 'CONTEXTO_NAO_RESOLVIDO',
        'mensagem', 'Não foi possível identificar o estabelecimento — reabra pelo QR Code da mesa'
      );
    END IF;
    RETURN jsonb_build_object(
      'encontrada', false,
      'codigo', 'ESTABELECIMENTO_DIFERENTE',
      'mensagem', 'Esta mesa pertence a outro estabelecimento.'
    );
  END IF;

  v_tenant := nullif(current_setting('app.estabelecimento_id', true), '')::uuid;
  v_comanda_id := 'cmd-' || LPAD(p_mesa_numero::text, 2, '0');

  SELECT * INTO v_cmd FROM public.comandas
  WHERE id = v_comanda_id AND tenant_id = v_tenant;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('encontrada', false);
  END IF;

  SELECT
    COALESCE(taxa_servico_padrao, 10.00) AS taxa_servico_padrao,
    razao_social, nome_fantasia, cnpj, inscricao_estadual, endereco_completo,
    telefone, impressora_fiscal_nome, pix_chave, pix_beneficiario_nome, pix_cidade
  INTO v_cfg
  FROM public.configuracoes_bar
  WHERE tenant_id = v_tenant
  LIMIT 1;

  v_taxa_padrao := COALESCE(v_cfg.taxa_servico_padrao, 10.00);

  SELECT
    COALESCE(SUM(preco_unitario * quantidade), 0.00),
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', id, 'nome_produto', nome_produto, 'preco_unitario', preco_unitario,
          'quantidade', quantidade, 'observacoes', observacoes, 'origem_online', origem_online
        ) ORDER BY created_at ASC
      ),
      '[]'::jsonb
    )
  INTO v_subtotal, v_itens
  FROM public.comanda_itens
  WHERE comanda_id = v_comanda_id AND tenant_id = v_tenant;

  IF v_cmd.inclui_taxa_servico THEN
    v_taxa_servico := ROUND((v_subtotal * (v_taxa_padrao / 100.0)), 2);
  ELSE
    v_taxa_servico := 0.00;
  END IF;
  v_total := v_subtotal + v_taxa_servico;

  IF v_cmd.status = 'Fechada' OR v_cmd.status_conta = 'fechada' THEN
    IF v_cmd.total > 0 THEN
      v_total := v_cmd.total;
    END IF;
  END IF;

  v_status_conta_sanitizado := COALESCE(v_cmd.status_conta, 'nenhum');
  v_conta_solicitada_sanitizada := COALESCE(v_cmd.conta_solicitada, false);

  IF v_cmd.status = 'Fechada' OR v_status_conta_sanitizado = 'fechada' THEN
    SELECT * INTO v_fisc
    FROM public.documentos_fiscais
    WHERE (id = v_cmd.nfce_documento_id OR comanda_id = v_comanda_id)
      AND tenant_id = v_tenant
      AND status = 'Autorizada'
    ORDER BY emitido_em DESC
    LIMIT 1;

    IF FOUND THEN
      v_nfce_doc := jsonb_build_object(
        'id', v_fisc.id, 'numero', v_fisc.numero, 'serie', v_fisc.serie, 'tipo', v_fisc.tipo,
        'emitido_em', v_fisc.emitido_em, 'valor', v_fisc.valor, 'status', v_fisc.status,
        'nome_cliente', v_fisc.nome_cliente, 'documento_cliente', v_fisc.documento_cliente,
        'chave_acesso', v_fisc.chave_acesso
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'encontrada', true,
    'comanda_id', v_cmd.id,
    'mesa_numero', v_cmd.mesa_numero,
    'cliente_nome', v_cmd.cliente_nome,
    'pessoas', v_cmd.pessoas,
    'status_mesa', v_cmd.status,
    'conta_solicitada', v_conta_solicitada_sanitizada,
    'conta_solicitada_em', v_cmd.conta_solicitada_em,
    'forma_pagamento_solicitada', v_cmd.forma_pagamento_solicitada,
    'status_conta', v_status_conta_sanitizado,
    'nfce_solicitada', COALESCE(v_cmd.nfce_solicitada, false),
    'nfce_documento', v_nfce_doc,
    'fechada_em', v_cmd.fechada_em,
    'motivo_recusa_conta', CASE WHEN v_status_conta_sanitizado = 'recusada' THEN v_cmd.motivo_recusa_conta ELSE NULL END,
    'subtotal', v_subtotal,
    'taxa_percentual', v_taxa_padrao,
    'taxa_servico', v_taxa_servico,
    'inclui_taxa_servico', v_cmd.inclui_taxa_servico,
    'total', v_total,
    'itens', v_itens,
    'bar_info', jsonb_build_object(
      'razao_social', v_cfg.razao_social,
      'nome_fantasia', v_cfg.nome_fantasia,
      'cnpj', v_cfg.cnpj,
      'inscricao_estadual', v_cfg.inscricao_estadual,
      'endereco_completo', v_cfg.endereco_completo,
      'telefone', v_cfg.telefone,
      'impressora_fiscal_nome', v_cfg.impressora_fiscal_nome
    ),
    'pix_chave', v_cfg.pix_chave,
    'pix_beneficiario_nome', v_cfg.pix_beneficiario_nome,
    'pix_cidade', v_cfg.pix_cidade
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. Status do pedido (acompanhamento da fila) — só o /pedido anônimo chama.
--    Nova assinatura: RETURNS jsonb com {itens:[...]} e, em falha de contexto,
--    {itens:[], codigo, mensagem} — o frontend exibe o aviso em vez de ignorar.
-- ----------------------------------------------------------------------------
drop function if exists public.obter_status_pedido_mesa(integer, text);

create function public.obter_status_pedido_mesa(p_mesa_numero integer default null, p_comanda_id text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
DECLARE
  v_tenant uuid := public.estabelecimento_atual();
  v_header text;
BEGIN
  IF v_tenant IS NULL THEN
    v_header := nullif(current_setting('request.headers', true)::json ->> 'x-tenant', '');

    IF coalesce(v_header, '') = '' THEN
      RETURN jsonb_build_object(
        'itens', '[]'::jsonb,
        'codigo', 'CONTEXTO_NAO_RESOLVIDO',
        'mensagem', 'Não foi possível identificar o estabelecimento — reabra pelo QR Code da mesa'
      );
    END IF;

    IF v_header !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RETURN jsonb_build_object(
        'itens', '[]'::jsonb,
        'codigo', 'ESTABELECIMENTO_DIFERENTE',
        'mensagem', 'Esta mesa pertence a outro estabelecimento.'
      );
    END IF;

    v_tenant := public.tenant_do_pedido_anonimo(
      v_header::uuid,
      nullif(current_setting('request.headers', true)::json ->> 'x-mesa', '')::integer
    );

    IF v_tenant IS NULL THEN
      RETURN jsonb_build_object(
        'itens', '[]'::jsonb,
        'codigo', 'ESTABELECIMENTO_DIFERENTE',
        'mensagem', 'Esta mesa pertence a outro estabelecimento.'
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'itens',
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'fila_id', f.id,
          'comanda_item_id', f.comanda_item_id,
          'comanda_id', c.id,
          'mesa_numero', c.mesa_numero,
          'produto_id', ci.produto_id,
          'nome_produto', ci.nome_produto,
          'categoria', p.categoria,
          'image_url', p.image_url,
          'quantidade', ci.quantidade,
          'observacoes', f.observacoes,
          'area_preparo', f.area_preparo,
          'status', f.status,
          'origem_online', f.origem_online,
          'created_at', f.created_at,
          'updated_at', f.updated_at
        ) ORDER BY f.created_at DESC
      ),
      '[]'::jsonb
    )
  )
  FROM public.fila_cozinha f
  JOIN public.comanda_itens ci ON f.comanda_item_id = ci.id
  JOIN public.comandas c ON ci.comanda_id = c.id AND c.tenant_id = ci.tenant_id
  LEFT JOIN public.produtos p ON ci.produto_id = p.id
  WHERE ci.tenant_id = v_tenant
    AND (
      (p_comanda_id IS NOT NULL AND c.id = p_comanda_id)
      OR (p_mesa_numero IS NOT NULL AND c.mesa_numero = p_mesa_numero AND c.status IN ('Ocupada', 'Aguardando Pagamento'))
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. Grants (funções recriadas, refaz as permissões)
-- ----------------------------------------------------------------------------
grant execute on function public.obter_detalhes_conta_mesa(integer) to anon, authenticated;
grant execute on function public.obter_status_pedido_mesa(integer, text) to anon, authenticated;
