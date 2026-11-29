import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'

// FUNÇÃO TEMPORÁRIA DE PROVA — remove depois da validação.
// Prova real do papel anônimo via PostgREST com a SUPABASE_ANON_KEY
// (a via exata que o celular usa — db_query roda como BYPASSRLS e não serve).
//
// Cenários (header x-tenant vem do corpo, para não depender de CORS do chamador):
// 1. SEM x-tenant   → codigo CONTEXTO_NAO_RESOLVIDO
// 2. x-tenant Rachide + x-mesa=1 → iniciar_atendimento_online passa
// 3. x-tenant R Burguer + x-mesa=8 (mesa que só existe no Rachide) → ESTABELECIMENTO_DIFERENTE
//
// No fim, limpa os registros de prova que criou (comanda "Prova Anon" + status Livre).

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

const RACHIDE = '11111111-1111-1111-1111-111111111111'
const RBURGUER = '14f01180-5b4c-4c32-bcad-c24dfbd25e9c'

const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

Deno.serve(async (req: Request) => {
  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  }
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  const postgrest = `${SUPABASE_URL}/rest/v1`
  const baseHeaders: Record<string, string> = {
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
    'Content-Type': 'application/json',
  }

  // Mesma wrapper de headers globais do app (globalHeaders.ts)
  const call = async (tenant?: string, mesa?: string, fn?: string, args?: unknown) => {
    const headers = { ...baseHeaders }
    if (tenant) headers['x-tenant'] = tenant
    if (mesa) headers['x-mesa'] = mesa
    const res = await fetch(`${postgrest}/rpc/${fn}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(args ?? {}),
    })
    return { status: res.status, body: await res.json() }
  }

  const resultados: Record<string, unknown> = {}

  // Cenário 1: sem header x-tenant
  const c1 = await call(undefined, '1', 'iniciar_atendimento_online', {
    p_mesa_numero: 1,
    p_cliente_nome: 'Prova Anon',
  })
  resultados.sem_header = c1

  // Cenário 2: header do Rachide (com a mesa 1 do Rachide)
  const c2 = await call(RACHIDE, '1', 'iniciar_atendimento_online', {
    p_mesa_numero: 1,
    p_cliente_nome: 'Prova Anon',
  })
  resultados.rachide = c2

  // Cenário 3: header de OUTRO tenant (R Burguer) numa mesa que só existe no Rachide
  const c3 = await call(RBURGUER, '8', 'iniciar_atendimento_online', {
    p_mesa_numero: 8,
    p_cliente_nome: 'Prova Anon',
  })
  resultados.outro_tenant = c3

  // Limpeza dos dados de prova criados por esta execução (não toca em dados reais)
  const limpeza: Record<string, unknown> = {}
  const { error: e1 } = await supabaseAdmin
    .from('comandas')
    .delete()
    .eq('cliente_nome', 'Prova Anon')
    .in('tenant_id', [RACHIDE, RBURGUER])
  limpeza.comandas = e1 ? e1.message : 'ok'
  const { error: e2 } = await supabaseAdmin
    .from('mesas')
    .update({ status: 'Livre' })
    .eq('tenant_id', RACHIDE)
    .in('numero', [1])
  limpeza.mesas = e2 ? e2.message : 'ok'
  resultados.limpeza = limpeza

  return new Response(JSON.stringify(resultados, null, 2), {
    headers: { 'Content-Type': 'application/json', ...corsHeaders },
  })
})
