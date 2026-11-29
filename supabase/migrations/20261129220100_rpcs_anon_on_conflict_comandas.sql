-- ============================================================================
-- ON CONFLICT no INSERT de comandas (colisão de id 'cmd-XX' entre tenants)
--
-- Continuação da migração 20261129220000 (PK composta). Com a PK agora
-- (tenant_id, id), a colisão global de PK acabou — mas as RPCs do caminho
-- anônimo (iniciar_atendimento_online, enviar_pedido_online) ainda fazem
-- INSERT simples de comandas; um INSERT duplicado por tenant abortaria com
-- 23505. ON CONFLICT DO UPDATE no par (tenant_id, id) resolve — a existência
-- em OUTRO tenant não é mais exceção, é rotina no multi-tenant.
--
-- Convenção preservada: DROP ... IF EXISTS antes de cada CREATE (evita 42P13).
-- ============================================================================

-- 1. iniciar_atendimento_online — idêntica à 20261128210000, com ON CONFLICT
drop function if exists public.iniciar_atendimento_online(integer, text);

create function public.iniciar_atendimento_online(p_mesa_numero integer, p_cliente_nome text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
DECLARE
  v_mesa_num INTEGER := p_mesa_numero;
  v_comanda_id TEXT;
  v_nome TEXT;
  v_now TIMESTAMPTZ := NOW();
  v_tenant uuid;
  v_cod TEXT;
BEGIN
  IF v_mesa_num IS NULL OR v_mesa_num < 1 THEN
    RETURN jsonb_build_object('sucesso', false, 'codigo', 'MESA_INVALIDA', 'mensagem', 'Número de mesa inválido.');
  END IF;

  v_nome := trim(COALESCE(p_cliente_nome, ''));
  IF v_nome = '' THEN
    RETURN jsonb_build_object('sucesso', false, 'codigo', 'NOME_OBRIGATORIO', 'mensagem', 'Por favor, informe seu nome para iniciar o atendimento.');
  END IF;

  v_nome := substring(v_nome from 1 for 60);

  -- Isolamento multi-tenant com motivo explícito
  IF NOT public.preparar_contexto_tenant_mesa(v_mesa_num) THEN
    v_cod := public.codigo_falha_contexto();
    IF v_cod = 'CONTEXTO_NAO_RESOLVIDO' THEN
      RETURN jsonb_build_object(
        'sucesso', false,
        'codigo', 'CONTEXTO_NAO_RESOLVIDO',
        'mensagem', 'Não foi possível identificar o estabelecimento — reabra pelo QR Code da mesa'
      );
    END IF;
    RETURN jsonb_build_object(
      'sucesso', false,
      'codigo', 'ESTABELECIMENTO_DIFERENTE',
      'mensagem', 'Esta mesa pertence a outro estabelecimento.'
    );
  END IF;

  v_tenant := nullif(current_setting('app.estabelecimento_id', true), '')::uuid;

  IF NOT EXISTS (
    SELECT 1 FROM public.mesas
    WHERE numero = v_mesa_num AND tenant_id = v_tenant
  ) THEN
    INSERT INTO public.mesas (numero, status, capacidade, tenant_id)
    VALUES (v_mesa_num, 'Ocupada', 4, v_tenant);
  ELSE
    UPDATE public.mesas
    SET status = 'Ocupada', updated_at = v_now
    WHERE numero = v_mesa_num AND tenant_id = v_tenant;
  END IF;

  v_comanda_id := 'cmd-' || LPAD(v_mesa_num::text, 2, '0');

  -- ON CONFLICT no par da PK composta (tenant_id, id): colisão com a mesma
  -- comanda em OUTRO tenant não é mais exceção, é rotina do multi-tenant.
  INSERT INTO public.comandas (
    id, mesa_numero, cliente_nome, pessoas, status, aberta_em, total,
    status_conta, conta_solicitada, conta_solicitada_em,
    forma_pagamento_solicitada, motivo_recusa_conta, tenant_id
  ) VALUES (
    v_comanda_id, v_mesa_num, v_nome, 1, 'Ocupada', v_now, 0.00,
    'nenhum', false, NULL, NULL, NULL, v_tenant
  )
  ON CONFLICT (tenant_id, id) DO UPDATE
  SET status = 'Ocupada',
      cliente_nome = EXCLUDED.cliente_nome,
      aberta_em = COALESCE(public.comandas.aberta_em, EXCLUDED.aberta_em),
      status_conta = 'nenhum',
      conta_solicitada = false,
      conta_solicitada_em = NULL,
      forma_pagamento_solicitada = NULL,
      motivo_recusa_conta = NULL,
      fechada_em = NULL,
      updated_at = EXCLUDED.aberta_em;

  RETURN jsonb_build_object(
    'sucesso', true,
    'comanda_id', v_comanda_id,
    'mesa_numero', v_mesa_num,
    'cliente_nome', v_nome,
    'mensagem', 'Atendimento iniciado com sucesso!'
  );
END;
$$;

-- 2. enviar_pedido_online — idêntica à 20261128210000, com ON CONFLICT
drop function if exists public.enviar_pedido_online(integer, text, jsonb);

create function public.enviar_pedido_online(p_mesa_numero integer, p_cliente_nome text, p_itens jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
DECLARE
  v_mesa_num INTEGER := p_mesa_numero;
  v_comanda_id TEXT;
  v_item JSONB;
  v_prod RECORD;
  v_comanda_item_id TEXT;
  v_itens_inseridos INTEGER := 0;
  v_total_pedido NUMERIC(10,2) := 0.00;
  v_area TEXT := 'bar';
  v_tenant uuid;
  v_cod TEXT;
BEGIN
  IF v_mesa_num IS NULL OR v_mesa_num < 1 THEN
    v_mesa_num := 10;
  END IF;

  IF p_itens IS NULL OR jsonb_array_length(p_itens) = 0 THEN
    RETURN jsonb_build_object('sucesso', false, 'conflict', 'ITENS_VAZIOS', 'mensagem', 'Nenhum item válido informado no pedido.');
  END IF;

  -- Isolamento multi-tenant com motivo explícito
  IF NOT public.preparar_contexto_tenant_mesa(v_mesa_num) THEN
    v_cod := public.codigo_falha_contexto();
    IF v_cod = 'CONTEXTO_NAO_RESOLVIDO' THEN
      RETURN jsonb_build_object(
        'sucesso', false,
        'codigo', 'CONTEXTO_NAO_RESOLVIDO',
        'mensagem', 'Não foi possível identificar o estabelecimento — reabra pelo QR Code da mesa'
      );
    END IF;
    RETURN jsonb_build_object(
      'sucesso', false,
      'codigo', 'ESTABELECIMENTO_DIFERENTE',
      'mensagem', 'Esta mesa pertence a outro estabelecimento.'
    );
  END IF;

  v_tenant := nullif(current_setting('app.estabelecimento_id', true), '')::uuid;

  IF NOT EXISTS (
    SELECT 1 FROM public.mesas
    WHERE numero = v_mesa_num AND tenant_id = v_tenant
  ) THEN
    INSERT INTO public.mesas (numero, status, capacidade, tenant_id)
    VALUES (v_mesa_num, 'Livre', 4, v_tenant)
    ON CONFLICT DO NOTHING;
  END IF;

  v_comanda_id := 'cmd-' || LPAD(v_mesa_num::text, 2, '0');

  -- REGRA OBRIGATÓRIA: Não sobrescrever o cliente_nome se já existir na comanda!
  -- ON CONFLICT no par da PK composta (tenant_id, id).
  INSERT INTO public.comandas (
    id, mesa_numero, cliente_nome, pessoas, status, aberta_em, total,
    status_conta, conta_solicitada, conta_solicitada_em,
    forma_pagamento_solicitada, motivo_recusa_conta, tenant_id
  )
  VALUES (
    v_comanda_id, v_mesa_num,
    COALESCE(NULLIF(trim(p_cliente_nome), ''), 'Cliente On-line'),
    1, 'Ocupada', NOW(), 0.00, 'nenhum', false, NULL, NULL, NULL, v_tenant
  )
  ON CONFLICT (tenant_id, id) DO UPDATE
  SET status = 'Ocupada',
      cliente_nome = COALESCE(NULLIF(trim(public.comandas.cliente_nome), ''), NULLIF(trim(EXCLUDED.cliente_nome), ''), 'Cliente On-line'),
      aberta_em = COALESCE(public.comandas.aberta_em, EXCLUDED.aberta_em),
      status_conta = 'nenhum',
      conta_solicitada = false,
      conta_solicitada_em = NULL,
      forma_pagamento_solicitada = NULL,
      motivo_recusa_conta = NULL,
      updated_at = EXCLUDED.aberta_em;

  UPDATE public.mesas
  SET status = 'Ocupada', updated_at = NOW()
  WHERE numero = v_mesa_num AND tenant_id = v_tenant;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_itens)
  LOOP
    SELECT * INTO v_prod
    FROM public.produtos
    WHERE id = (v_item->>'produto_id') AND ativo = true
      AND tenant_id = v_tenant;

    IF FOUND THEN
      v_comanda_item_id := 'ci-onl-' || floor(extract(epoch from clock_timestamp()) * 1000)::text || '-' || floor(random() * 9000 + 1000)::text;

      INSERT INTO public.comanda_itens (
        id, comanda_id, produto_id, nome_produto, preco_unitario, quantidade, observacoes, origem_online, tenant_id
      ) VALUES (
        v_comanda_item_id, v_comanda_id, v_prod.id, v_prod.nome, v_prod.preco,
        GREATEST(1, COALESCE((v_item->>'quantidade')::integer, 1)),
        NULLIF(trim(v_item->>'observacoes'), ''),
        true,
        v_tenant
      );

      v_area := COALESCE(v_prod.area_preparo, 'bar');

      INSERT INTO public.fila_cozinha (
        comanda_item_id, area_preparo, status, observacoes, origem_online, tenant_id
      ) VALUES (
        v_comanda_item_id, v_area, 'pendente',
        COALESCE(NULLIF(trim(v_item->>'observacoes'), ''), 'Pedido On-line'),
        true,
        v_tenant
      );

      UPDATE public.produtos
      SET estoque = GREATEST(0.00, estoque - GREATEST(1, COALESCE((v_item->>'quantidade')::integer, 1))),
          updated_at = NOW()
      WHERE id = v_prod.id AND tenant_id = v_tenant;

      v_itens_inseridos := v_itens_inseridos + 1;
      v_total_pedido := v_total_pedido + (v_prod.preco * GREATEST(1, COALESCE((v_item->>'quantidade')::integer, 1)));
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'sucesso', true,
    'comanda_id', v_comanda_id,
    'mesa_numero', v_mesa_num,
    'itens_inseridos', v_itens_inseridos,
    'total_pedido', v_total_pedido,
    'mensagem', 'Pedido on-line registrado com sucesso e enviado para a fila!'
  );
END;
$$;

-- 3. Grants (recriadas as funções, refaz as permissões)
grant execute on function public.iniciar_atendimento_online(integer, text) to anon, authenticated;
grant execute on function public.enviar_pedido_online(integer, text, jsonb) to anon, authenticated;
