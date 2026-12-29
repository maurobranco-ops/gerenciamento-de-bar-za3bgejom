-- Popular o cardápio do tenant R Burguer com produtos de exemplo de hamburgueria.
-- 1. Estende o CHECK de categoria de produtos com as categorias de hamburgueria
--    pedidas (Lanches, Bebidas, Sobremesas) — "Porções" já existe.
-- 2. Insere produtos NOVOS, exclusivos do R Burguer (nenhum registro do Rachide
--    é copiado; a contagem/lista do Rachide não é tocada).
-- Idempotente: ON CONFLICT (tenant_id, id) DO NOTHING.
-- RLS permanece ativa e intocada — a migração roda como dona do schema (DDL),
-- e as policies existentes (produtos_select_anon_mesa etc.) seguem valendo.

-- ---------------------------------------------------------------------------
-- 1. CHECK de categoria: acrescenta Lanches, Bebidas e Sobremesas
-- ---------------------------------------------------------------------------
ALTER TABLE public.produtos
  DROP CONSTRAINT produtos_categoria_check;

ALTER TABLE public.produtos
  ADD CONSTRAINT produtos_categoria_check CHECK ((
    categoria = ANY (ARRAY[
      'Cervejas'::text,
      'Petiscos'::text,
      'Destilados'::text,
      'Refrigerantes'::text,
      'Porções'::text,
      'Drinks'::text,
      'Lanches'::text,
      'Bebidas'::text,
      'Sobremesas'::text
    ])
  ));

-- ---------------------------------------------------------------------------
-- 2. Seed de produtos do R Burguer (tenant 14f01180-5b4c-4c32-bcad-c24dfbd25e9c)
-- ---------------------------------------------------------------------------
INSERT INTO public.produtos (
  id, tenant_id, nome, categoria, preco, descricao,
  unidade, estoque, estoque_minimo, area_preparo, ativo
)
VALUES
  -- Lanches (hamburgueria clássica, R$ 22-38)
  ('rb-lan-001', '14f01180-5b4c-4c32-bcad-c24dfbd25e9c'::uuid, 'X-Burguer', 'Lanches', 24.90, 'Pão brioche, hambúrguer de carne 150g, queijo cheddar derretido e maionese da casa.', 'un', 50, 10, 'cozinha', true),
  ('rb-lan-002', '14f01180-5b4c-4c32-bcad-c24dfbd25e9c'::uuid, 'Smash Burger Duplo', 'Lanches', 32.90, 'Dois smashs de 90g, queijo americano em dobro, picles, cebola na chapa e molho smash.', 'un', 50, 10, 'cozinha', true),
  ('rb-lan-003', '14f01180-5b4c-4c32-bcad-c24dfbd25e9c'::uuid, 'Cheese Bacon', 'Lanches', 31.90, 'Hambúrguer 150g, bacon crocante, queijo prato, alface, tomate e maionese defumada.', 'un', 50, 10, 'cozinha', true),
  ('rb-lan-004', '14f01180-5b4c-4c32-bcad-c24dfbd25e9c'::uuid, 'X-Tudo R Burguer', 'Lanches', 37.90, 'Hambúrguer 150g, bacon, ovo, queijo, presunto, calabresa, alface, tomate e batata palha.', 'un', 40, 10, 'cozinha', true),
  ('rb-lan-005', '14f01180-5b4c-4c32-bcad-c24dfbd25e9c'::uuid, 'Chicken Crispy Burger', 'Lanches', 28.90, 'Filé de frango empanado crocante, queijo cheddar, coleslaw de repolho e molho honey mustard.', 'un', 40, 10, 'cozinha', true),
  ('rb-lan-006', '14f01180-5b4c-4c32-bcad-c24dfbd25e9c'::uuid, 'Veggie Burger', 'Lanches', 26.90, 'Burger de grão-de-bico e beterraba, queijo vegano, rúcula, tomate confit e maionese de ervas.', 'un', 30, 5, 'cozinha', true),

  -- Porções (R$ 18-32)
  ('rb-por-001', '14f01180-5b4c-4c32-bcad-c24dfbd25e9c'::uuid, 'Batata Frita Grande', 'Porções', 22.90, 'Batata rústica crocante com sal de ervas, serve 2 pessoas. Acompanha maionese da casa.', 'un', 60, 15, 'cozinha', true),
  ('rb-por-002', '14f01180-5b4c-4c32-bcad-c24dfbd25e9c'::uuid, 'Batata com Cheddar e Bacon', 'Porções', 29.90, 'Batata frita coberta com cheddar cremoso e bacon em cubos, serve 2 pessoas.', 'un', 40, 10, 'cozinha', true),
  ('rb-por-003', '14f01180-5b4c-4c32-bcad-c24dfbd25e9c'::uuid, 'Onion Rings', 'Porções', 24.90, 'Anéis de cebola empanados na cerveja, crocantes por fora, macios por dentro. Acompanha molho barbecue.', 'un', 40, 10, 'cozinha', true),
  ('rb-por-004', '14f01180-5b4c-4c32-bcad-c24dfbd25e9c'::uuid, 'Nuggets (10 unidades)', 'Porções', 19.90, 'Nuggets de frango crocantes com molho de sua preferência (ketchup, barbecue ou honey mustard).', 'un', 50, 10, 'cozinha', true),
  ('rb-por-005', '14f01180-5b4c-4c32-bcad-c24dfbd25e9c'::uuid, 'Frango a Passarinho', 'Porções', 31.90, 'Porção de frango fritinho com alho e limão, temperada na hora. Serve 2 pessoas.', 'un', 30, 8, 'cozinha', true),

  -- Bebidas (R$ 6-14)
  ('rb-beb-001', '14f01180-5b4c-4c32-bcad-c24dfbd25e9c'::uuid, 'Coca-Cola Lata 350ml', 'Bebidas', 7.00, 'Refrigerante cola gelado, lata 350ml.', 'un', 100, 20, 'bar', true),
  ('rb-beb-002', '14f01180-5b4c-4c32-bcad-c24dfbd25e9c'::uuid, 'Guaraná Antarctica Lata 350ml', 'Bebidas', 6.50, 'Refrigerante guaraná gelado, lata 350ml.', 'un', 100, 20, 'bar', true),
  ('rb-beb-003', '14f01180-5b4c-4c32-bcad-c24dfbd25e9c'::uuid, 'Suco de Laranja Natural 500ml', 'Bebidas', 12.00, 'Suco natural feito na hora, sem açúcar.', 'ml', 40, 10, 'bar', true),
  ('rb-beb-004', '14f01180-5b4c-4c32-bcad-c24dfbd25e9c'::uuid, 'Água Mineral 500ml', 'Bebidas', 5.00, 'Água mineral sem gás, garrafa 500ml.', 'un', 100, 20, 'bar', true),
  ('rb-beb-005', '14f01180-5b4c-4c32-bcad-c24dfbd25e9c'::uuid, 'Cerveja Heineken Long Neck', 'Bebidas', 12.00, 'Cerveja pilsner premium, long neck 330ml bem gelada.', 'un', 80, 20, 'bar', true),
  ('rb-beb-006', '14f01180-5b4c-4c32-bcad-c24dfbd25e9c'::uuid, 'Cerveja Original Long Neck', 'Bebidas', 10.00, 'Cerveja pilsner brasileira, long neck 330ml gelada.', 'un', 80, 20, 'bar', true),
  ('rb-beb-007', '14f01180-5b4c-4c32-bcad-c24dfbd25e9c'::uuid, 'Cerveja Corona Long Neck', 'Bebidas', 14.00, 'Cerveja mexicana tipo lager, long neck 355ml com rodela de limão.', 'un', 60, 15, 'bar', true),
  ('rb-beb-008', '14f01180-5b4c-4c32-bcad-c24dfbd25e9c'::uuid, 'Energético Red Bull 250ml', 'Bebidas', 13.00, 'Energético gelado, lata 250ml.', 'un', 40, 10, 'bar', true),

  -- Sobremesas (R$ 12-18)
  ('rb-sob-001', '14f01180-5b4c-4c32-bcad-c24dfbd25e9c'::uuid, 'Milkshake Ovomaltine 400ml', 'Sobremesas', 18.00, 'Milkshake cremoso de chocolate com calda de ovomaltine e chantilly.', 'ml', 40, 10, 'cozinha', true),
  ('rb-sob-002', '14f01180-5b4c-4c32-bcad-c24dfbd25e9c'::uuid, 'Milkshake Morango 400ml', 'Sobremesas', 17.00, 'Milkshake cremoso de morango com chantilly e calda de morango.', 'ml', 40, 10, 'cozinha', true),
  ('rb-sob-003', '14f01180-5b4c-4c32-bcad-c24dfbd25e9c'::uuid, 'Sorvete de Cascade 2 Bolas', 'Sobremesas', 12.00, 'Duas bolas de sorvete (sabores do dia) com calda quente de chocolate.', 'un', 50, 10, 'cozinha', true),
  ('rb-sob-004', '14f01180-5b4c-4c32-bcad-c24dfbd25e9c'::uuid, 'Petit Gâteau', 'Sobremesas', 16.90, 'Bolinho quente de chocolate com recheio cremoso e sorvete de creme.', 'un', 30, 8, 'cozinha', true),
  ('rb-sob-005', '14f01180-5b4c-4c32-bcad-c24dfbd25e9c'::uuid, 'Brownie com Sorvete', 'Sobremesas', 15.90, 'Brownie de chocolate meio amargo com sorvete de creme e calda.', 'un', 30, 8, 'cozinha', true)
ON CONFLICT (tenant_id, id) DO NOTHING;
