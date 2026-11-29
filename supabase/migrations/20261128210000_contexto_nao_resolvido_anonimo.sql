-- ============================================================================
-- SEPARA O MOTIVO DA FALHA DE CONTEXTO no caminho anônimo do /pedido
--
-- Bug reportado: iniciar_atendimento_online devolvia ESTABELECIMENTO_DIFERENTE
-- tanto quando o header x-tenant NÃO chegava ao banco quanto quando chegava e
-- o par (tenant, mesa) não casava — o cliente não sabia qual elo falhar.
--
-- Solução (assinaturas preservadas para não quebrar as RPCs chamadoras):
-- 1. preparar_contexto_tenant_mesa / preparar_contexto_tenant_comanda continuam
--    retornando boolean, mas agora registram o MOTIVO da falha no GUC
--    app.erro_contexto:
--      - 'CONTEXTO_NAO_RESOLVIDO': header x-tenant ausente/vazio no caminho
--        anônimo (a sessão perdeu o contexto — reabrir pelo QR Code);
--      - 'ESTABELECIMENTO_DIFERENTE': header veio, mas o par (tenant, mesa)
--        não casa — ou usuário logado cujo estabelecimento não é o da mesa
--        (comportamento atual preservado no caminho logado).
-- 2. Helper codigo_falha_contexto() lê o GUC (default ESTABELECIMENTO_DIFERENTE).
-- 3. As RPCs do caminho anônimo (iniciar_atendimento_online, enviar_pedido_online,
--    solicitar_conta_mesa nas 2 assinaturas) retornam o código/mensagem exatos:
--      CONTEXTO_NAO_RESOLVIDO → 'Não foi possível identificar o estabelecimento —
--      reabra pelo QR Code da mesa'.
--
-- Convenções: pgcrypto vive no schema extensions (nada aqui usa crypt);
-- DROP FUNCTION IF EXISTS antes de cada CREATE (evita 42P13/2BP01).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Helper: motivo da última falha de contexto nesta requisição
-- ----------------------------------------------------------------------------
drop function if exists public.codigo_falha_contexto();

create function public.codigo_falha_contexto()
returns text
language sql
stable
set search_path = public
as $$
  select coalesce(nullif(current_setting('app.erro_contexto', true), ''), 'ESTABELECIMENTO_DIFERENTE');
$$;

grant execute on function public.codigo_falha_contexto() to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. Contexto por mesa — mesma assinatura (boolean), agora com o motivo
-- ----------------------------------------------------------------------------
drop function if exists public.preparar_contexto_tenant_mesa(integer);

create function public.preparar_contexto_tenant_mesa(p_mesa_numero integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant uuid;
  v_atual uuid := public.estabelecimento_atual();
  v_header text;
begin
  perform set_config('app.erro_contexto', '', true);

  if p_mesa_numero is null or p_mesa_numero < 1 then
    perform set_config('app.erro_contexto', 'ESTABELECIMENTO_DIFERENTE', true);
    return false;
  end if;

  if v_atual is not null then
    -- Usuário logado: a mesa DEVE ser do estabelecimento dele (sem fallback).
    select tenant_id into v_tenant
    from public.mesas
    where numero = p_mesa_numero
      and tenant_id = v_atual
    limit 1;

    if v_tenant is null then
      perform set_config('app.erro_contexto', 'ESTABELECIMENTO_DIFERENTE', true);
      return false;
    end if;
  else
    -- Caminho anônimo (cliente /pedido): primeiro distingue o elo que falhou.
    v_header := nullif(current_setting('request.headers', true)::json ->> 'x-tenant', '');

    if coalesce(v_header, '') = '' then
      -- Header x-tenant NÃO chegou ao banco: contexto não pôde ser resolvido.
      perform set_config('app.erro_contexto', 'CONTEXTO_NAO_RESOLVIDO', true);
      return false;
    end if;

    -- Header veio: valida o par (tenant, mesa). Não casar → estabelecimento diferente.
    if v_header !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      -- Header adulterado/inválido: não identifica nenhum estabelecimento.
      perform set_config('app.erro_contexto', 'ESTABELECIMENTO_DIFERENTE', true);
      return false;
    end if;

    select public.tenant_do_pedido_anonimo(v_header::uuid, p_mesa_numero) into v_tenant;

    if v_tenant is null then
      perform set_config('app.erro_contexto', 'ESTABELECIMENTO_DIFERENTE', true);
      return false;
    end if;
  end if;

  perform set_config('app.estabelecimento_id', v_tenant::text, true);
  return true;
end;
$$;

-- ----------------------------------------------------------------------------
-- 3. Contexto por comanda — mesma assinatura (boolean), agora com o motivo
-- ----------------------------------------------------------------------------
drop function if exists public.preparar_contexto_tenant_comanda(text);

create function public.preparar_contexto_tenant_comanda(p_comanda_id text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant uuid;
  v_atual uuid := public.estabelecimento_atual();
  v_header text;
begin
  perform set_config('app.erro_contexto', '', true);

  if p_comanda_id is null or trim(p_comanda_id) = '' then
    perform set_config('app.estabelecimento_id', coalesce(v_atual::text, ''), true);
    return true;
  end if;

  if v_atual is not null then
    -- A comanda DEVE pertencer ao estabelecimento do usuário logado.
    select tenant_id into v_tenant
    from public.comandas
    where id = p_comanda_id
      and tenant_id = v_atual
    limit 1;

    if v_tenant is null then
      perform set_config('app.erro_contexto', 'ESTABELECIMENTO_DIFERENTE', true);
      return false;
    end if;
  else
    -- Anônimo: distingue header ausente de par (tenant, mesa) que não casa.
    v_header := nullif(current_setting('request.headers', true)::json ->> 'x-tenant', '');

    if coalesce(v_header, '') = '' then
      perform set_config('app.erro_contexto', 'CONTEXTO_NAO_RESOLVIDO', true);
      return false;
    end if;

    if v_header !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      perform set_config('app.erro_contexto', 'ESTABELECIMENTO_DIFERENTE', true);
      return false;
    end if;

    select tenant_id into v_tenant
    from public.comandas
    where id = p_comanda_id
      and tenant_id = public.tenant_do_pedido_anonimo(
        v_header::uuid,
        (select c2.mesa_numero from public.comandas c2 where c2.id = p_comanda_id)
      )
    limit 1;

    if v_tenant is null then
      perform set_config('app.erro_contexto', 'ESTABELECIMENTO_DIFERENTE', true);
      return false;
    end if;
  end if;

  perform set_config('app.estabelecimento_id', v_tenant::text, true);
  return true;
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. RPCs do caminho anônimo: propagam o código/mensagem exatos do motivo
-- ----------------------------------------------------------------------------

-- 4.a Iniciar atendimento on-line (cliente /pedido)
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

  IF NOT EXISTS (
    SELECT 1 FROM public.comandas
    WHERE id = v_comanda_id AND tenant_id = v_tenant
  ) THEN
    INSERT INTO public.comandas (
      id, mesa_numero, cliente_nome, pessoas, status, aberta_em, total,
      status_conta, conta_solicitada, conta_solicitada_em,
      forma_pagamento_solicitada, motivo_recusa_conta, tenant_id
    ) VALUES (
      v_comanda_id, v_mesa_num, v_nome, 1, 'Ocupada', v_now, 0.00,
      'nenhum', false, NULL, NULL, NULL, v_tenant
    );
  ELSE
    UPDATE public.comandas
    SET status = 'Ocupada',
        cliente_nome = v_nome,
        aberta_em = COALESCE(aberta_em, v_now),
        status_conta = 'nenhum',
        conta_solicitada = false,
        conta_solicitada_em = NULL,
        forma_pagamento_solicitada = NULL,
        motivo_recusa_conta = NULL,
        fechada_em = NULL,
        updated_at = v_now
    WHERE id = v_comanda_id AND tenant_id = v_tenant;
  END IF;

  RETURN jsonb_build_object(
    'sucesso', true,
    'comanda_id', v_comanda_id,
    'mesa_numero', v_mesa_num,
    'cliente_nome', v_nome,
    'mensagem', 'Atendimento iniciado com sucesso!'
  );
END;
$$;

-- 4.b Enviar pedido on-line (cliente /pedido)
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
    RETURN jsonb_build_object('sucesso', false, 'codigo', 'ITENS_VAZIOS', 'mensagem', 'Nenhum item válido informado no pedido.');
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
  IF NOT EXISTS (
    SELECT 1 FROM public.comandas
    WHERE id = v_comanda_id AND tenant_id = v_tenant
  ) THEN
    INSERT INTO public.comandas (
      id, mesa_numero, cliente_nome, pessoas, status, aberta_em, total,
      status_conta, conta_solicitada, conta_solicitada_em,
      forma_pagamento_solicitada, motivo_recusa_conta, tenant_id
    )
    VALUES (
      v_comanda_id, v_mesa_num,
      COALESCE(NULLIF(trim(p_cliente_nome), ''), 'Cliente On-line'),
      1, 'Ocupada', NOW(), 0.00, 'nenhum', false, NULL, NULL, NULL, v_tenant
    );
  ELSE
    UPDATE public.comandas
    SET status = 'Ocupada',
        cliente_nome = COALESCE(NULLIF(trim(comandas.cliente_nome), ''), NULLIF(trim(p_cliente_nome), ''), 'Cliente On-line'),
        aberta_em = COALESCE(aberta_em, NOW()),
        status_conta = 'nenhum',
        conta_solicitada = false,
        conta_solicitada_em = NULL,
        forma_pagamento_solicitada = NULL,
        motivo_recusa_conta = NULL,
        updated_at = NOW()
    WHERE id = v_comanda_id AND tenant_id = v_tenant;
  END IF;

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

-- 4.c Solicitar conta — assinatura simples (sem NFC-e)
-- 42P13: derruba AMBAS as assinaturas antes de recriar.
drop function if exists public.solicitar_conta_mesa(integer, text);
drop function if exists public.solicitar_conta_mesa(integer, text, boolean);

create function public.solicitar_conta_mesa(p_mesa_numero integer, p_forma_pagamento text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
DECLARE
  v_comanda_id TEXT;
  v_status_atual TEXT;
  v_total NUMERIC(10,2) := 0.00;
  v_subtotal NUMERIC(10,2) := 0.00;
  v_taxa NUMERIC(10,2) := 10.00;
  v_inclui_taxa BOOLEAN := true;
  v_taxa_valor NUMERIC(10,2) := 0.00;
  v_itens_count INTEGER := 0;
  v_status_conta_atual TEXT;
  v_forma_normalizada TEXT;
  v_tenant uuid;
  v_cod TEXT;
BEGIN
  v_forma_normalizada := trim(p_forma_pagamento);
  IF v_forma_normalizada NOT IN ('Pix', 'Cartão Crédito', 'Cartão Débito', 'Dinheiro') THEN
    RETURN jsonb_build_object('sucesso', false, 'codigo', 'FORMA_INVALIDA', 'mensagem', 'Forma de pagamento inválida. Escolha entre Pix, Cartão Crédito, Cartão Débito ou Dinheiro.');
  END IF;

  -- Isolamento multi-tenant com motivo explícito
  IF NOT public.preparar_contexto_tenant_mesa(p_mesa_numero) THEN
    v_cod := public.codigo_falha_contexto();
    IF v_cod = 'CONTEXTO_NAO_RESOLVIDO' THEN
      RETURN jsonb_build_object('sucesso', false, 'codigo', 'CONTEXTO_NAO_RESOLVIDO', 'mensagem', 'Não foi possível identificar o estabelecimento — reabra pelo QR Code da mesa');
    END IF;
    RETURN jsonb_build_object('sucesso', false, 'codigo', 'ESTABELECIMENTO_DIFERENTE', 'mensagem', 'Esta mesa pertence a outro estabelecimento.');
  END IF;

  v_tenant := nullif(current_setting('app.estabelecimento_id', true), '')::uuid;
  v_comanda_id := 'cmd-' || LPAD(p_mesa_numero::text, 2, '0');

  SELECT status, inclui_taxa_servico, status_conta
  INTO v_status_atual, v_inclui_taxa, v_status_conta_atual
  FROM public.comandas
  WHERE id = v_comanda_id AND tenant_id = v_tenant;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('sucesso', false, 'codigo', 'COMANDA_NAO_ENCONTRADA', 'mensagem', 'Comanda não encontrada para esta mesa.');
  END IF;

  IF v_status_atual = 'Livre' THEN
    RETURN jsonb_build_object('sucesso', false, 'codigo', 'MESA_LIVRE', 'mensagem', 'A mesa está livre. Não há consumo a ser pago.');
  END IF;

  IF v_status_conta_atual IN ('solicitada', 'autorizada', 'em_processamento_pix') THEN
    RETURN jsonb_build_object(
      'sucesso', true,
      'codigo', 'JA_SOLICITADA',
      'mensagem', 'A conta desta mesa já foi solicitada e está em processamento no caixa.',
      'status_conta', v_status_conta_atual,
      'comanda_id', v_comanda_id
    );
  END IF;

  SELECT COALESCE(taxa_servico_padrao, 10.00)
  INTO v_taxa
  FROM public.configuracoes_bar
  WHERE tenant_id = v_tenant;

  SELECT COALESCE(SUM(preco_unitario * quantidade), 0.00), COUNT(*)
  INTO v_subtotal, v_itens_count
  FROM public.comanda_itens
  WHERE comanda_id = v_comanda_id AND tenant_id = v_tenant;

  IF v_itens_count = 0 THEN
    RETURN jsonb_build_object('sucesso', false, 'codigo', 'COMANDA_VAZIA', 'mensagem', 'Não há itens lançados nesta comanda para pedir a conta.');
  END IF;

  IF v_inclui_taxa THEN
    v_taxa_valor := ROUND((v_subtotal * (v_taxa / 100.0)), 2);
  ELSE
    v_taxa_valor := 0.00;
  END IF;
  v_total := v_subtotal + v_taxa_valor;

  UPDATE public.comandas
  SET status = 'Aguardando Pagamento',
      conta_solicitada = true,
      conta_solicitada_em = NOW(),
      forma_pagamento_solicitada = v_forma_normalizada,
      status_conta = 'solicitada',
      motivo_recusa_conta = NULL,
      total = v_total,
      updated_at = NOW()
  WHERE id = v_comanda_id AND tenant_id = v_tenant;

  UPDATE public.mesas
  SET status = 'Aguardando Pagamento', updated_at = NOW()
  WHERE numero = p_mesa_numero AND tenant_id = v_tenant;

  RETURN jsonb_build_object(
    'sucesso', true,
    'codigo', 'SOLICITADA_COM_SUCESSO',
    'comanda_id', v_comanda_id,
    'mesa_numero', p_mesa_numero,
    'forma_pagamento', v_forma_normalizada,
    'subtotal', v_subtotal,
    'taxa_servico', v_taxa_valor,
    'total', v_total,
    'status_conta', 'solicitada',
    'mensagem', 'Conta solicitada com sucesso! O caixa já recebeu o aviso.'
  );
END;
$$;

-- 4.d Solicitar conta — assinatura com NFC-e
create function public.solicitar_conta_mesa(p_mesa_numero integer, p_forma_pagamento text, p_deseja_nfce boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
DECLARE
  v_comanda_id TEXT;
  v_status_atual TEXT;
  v_total NUMERIC(10,2) := 0.00;
  v_subtotal NUMERIC(10,2) := 0.00;
  v_taxa NUMERIC(10,2) := 10.00;
  v_inclui_taxa BOOLEAN := true;
  v_taxa_valor NUMERIC(10,2) := 0.00;
  v_itens_count INTEGER := 0;
  v_status_conta_atual TEXT;
  v_forma_normalizada TEXT;
  v_deseja_nfce BOOLEAN := COALESCE(p_deseja_nfce, false);
  v_tenant uuid;
  v_cod TEXT;
BEGIN
  v_forma_normalizada := trim(p_forma_pagamento);
  IF v_forma_normalizada NOT IN ('Pix', 'Cartão Crédito', 'Cartão Débito', 'Dinheiro') THEN
    RETURN jsonb_build_object('sucesso', false, 'codigo', 'FORMA_INVALIDA', 'mensagem', 'Forma de pagamento inválida. Escolha entre Pix, Cartão Crédito, Cartão Débito ou Dinheiro.');
  END IF;

  -- Isolamento multi-tenant com motivo explícito
  IF NOT public.preparar_contexto_tenant_mesa(p_mesa_numero) THEN
    v_cod := public.codigo_falha_contexto();
    IF v_cod = 'CONTEXTO_NAO_RESOLVIDO' THEN
      RETURN jsonb_build_object('sucesso', false, 'codigo', 'CONTEXTO_NAO_RESOLVIDO', 'mensagem', 'Não foi possível identificar o estabelecimento — reabra pelo QR Code da mesa');
    END IF;
    RETURN jsonb_build_object('sucesso', false, 'codigo', 'ESTABELECIMENTO_DIFERENTE', 'mensagem', 'Esta mesa pertence a outro estabelecimento.');
  END IF;

  v_tenant := nullif(current_setting('app.estabelecimento_id', true), '')::uuid;
  v_comanda_id := 'cmd-' || LPAD(p_mesa_numero::text, 2, '0');

  SELECT status, inclui_taxa_servico, status_conta
  INTO v_status_atual, v_inclui_taxa, v_status_conta_atual
  FROM public.comandas
  WHERE id = v_comanda_id AND tenant_id = v_tenant;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('sucesso', false, 'codigo', 'COMANDA_NAO_ENCONTRADA', 'mensagem', 'Comanda não encontrada para esta mesa.');
  END IF;

  IF v_status_atual = 'Livre' THEN
    RETURN jsonb_build_object('sucesso', false, 'codigo', 'MESA_LIVRE', 'mensagem', 'A mesa está livre. Não há consumo a ser pago.');
  END IF;

  IF v_status_conta_atual IN ('solicitada', 'autorizada', 'em_processamento_pix') THEN
    RETURN jsonb_build_object(
      'sucesso', true,
      'codigo', 'JA_SOLICITADA',
      'mensagem', 'A conta desta mesa já foi solicitada e está em processamento no caixa.',
      'status_conta', v_status_conta_atual,
      'comanda_id', v_comanda_id
    );
  END IF;

  SELECT COALESCE(taxa_servico_padrao, 10.00)
  INTO v_taxa
  FROM public.configuracoes_bar
  WHERE tenant_id = v_tenant;

  SELECT COALESCE(SUM(preco_unitario * quantidade), 0.00), COUNT(*)
  INTO v_subtotal, v_itens_count
  FROM public.comanda_itens
  WHERE comanda_id = v_comanda_id AND tenant_id = v_tenant;

  IF v_itens_count = 0 THEN
    RETURN jsonb_build_object('sucesso', false, 'codigo', 'COMANDA_VAZIA', 'mensagem', 'Não há itens lançados nesta comanda para pedir a conta.');
  END IF;

  IF v_inclui_taxa THEN
    v_taxa_valor := ROUND((v_subtotal * (v_taxa / 100.0)), 2);
  ELSE
    v_taxa_valor := 0.00;
  END IF;
  v_total := v_subtotal + v_taxa_valor;

  UPDATE public.comandas
  SET status = 'Aguardando Pagamento',
      conta_solicitada = true,
      conta_solicitada_em = NOW(),
      forma_pagamento_solicitada = v_forma_normalizada,
      nfce_solicitada = v_deseja_nfce,
      status_conta = 'solicitada',
      motivo_recusa_conta = NULL,
      total = v_total,
      updated_at = NOW()
  WHERE id = v_comanda_id AND tenant_id = v_tenant;

  UPDATE public.mesas
  SET status = 'Aguardando Pagamento', updated_at = NOW()
  WHERE numero = p_mesa_numero AND tenant_id = v_tenant;

  RETURN jsonb_build_object(
    'sucesso', true,
    'codigo', 'SOLICITADA_COM_SUCESSO',
    'comanda_id', v_comanda_id,
    'mesa_numero', p_mesa_numero,
    'forma_pagamento', v_forma_normalizada,
    'nfce_solicitada', v_deseja_nfce,
    'subtotal', v_subtotal,
    'taxa_servico', v_taxa_valor,
    'total', v_total,
    'status_conta', 'solicitada',
    'mensagem', 'Conta solicitada com sucesso! O caixa já recebeu o aviso.'
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. Grants (recriadas as funções, refaz as permissões)
-- ----------------------------------------------------------------------------
grant execute on function public.preparar_contexto_tenant_mesa(integer) to anon, authenticated;
grant execute on function public.preparar_contexto_tenant_comanda(text) to anon, authenticated;
grant execute on function public.iniciar_atendimento_online(integer, text) to anon, authenticated;
grant execute on function public.enviar_pedido_online(integer, text, jsonb) to anon, authenticated;
grant execute on function public.solicitar_conta_mesa(integer, text) to anon, authenticated;
grant execute on function public.solicitar_conta_mesa(integer, text, boolean) to anon, authenticated;
