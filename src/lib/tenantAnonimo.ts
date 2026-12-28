import { supabase } from '@/lib/supabase/client'
import { registrarTenantDaMesa } from '@/lib/atendimentoStorage'
import { tenantDoContextoAnonimo } from '@/lib/sessaoAnonima'

/**
 * Mensagem exibida quando o ?t= da URL (QR novo) aponta para um estabelecimento
 * e a mesa pedida NÃO existe nele (v0.0.98 — correção do vazamento 1).
 */
export const MENSAGEM_MESA_OUTRO_ESTABELECIMENTO =
  'Esta mesa não pertence a este estabelecimento. Escaneie o QR Code da mesa em que você está.'

/**
 * Resolve o tenant (estabelecimento) de um cliente anônimo do pedido on-line.
 *
 * ÚNICO caminho de resolução (v0.0.98 — correção do vazamento 1): o tenant vem
 * SEMPRE do contexto anônimo — o `?t=<uuid>` da URL quando presente (QR novo) e,
 * na falta dele, o tenant da sessão anônima persistida (sessaoAnonima.ts; QR lido
 * antes que sobreviveu a navegações internas). A RPC `tenant_do_pedido_anonimo`
 * é sempre chamada com { p_tenant, p_mesa } e só retorna o tenant quando a mesa X
 * existe DENTRO desse estabelecimento (m.tenant_id = p_tenant AND m.numero =
 * p_mesa) — uma mesa de outro estabelecimento NUNCA resolve aqui.
 *
 * REMOVIDO: o fallback legado que, sem ?t=, inferia o tenant quando o número da
 * mesa existia em um ÚNICO estabelecimento (leitura anon de `mesas` pelo header
 * x-mesa, sem x-tenant). Era o caminho do vazamento entre tenants: uma URL do
 * R Burguer com mesa 7-10 (número que só o Rachide Bar tem) resolvia o Rachide.
 * Sem ?t= e sem sessão válida do mesmo contexto, não há resolução — o /pedido
 * exibe a tela "Leia o QR Code da mesa".
 *
 * O resultado é cacheado por par (tenant, mesa) para evitar chamadas repetidas.
 * Retorna null quando a mesa é delivery/inválida (mesa 0), quando não há
 * contexto anônimo ou quando a mesa não pertence ao estabelecimento do contexto.
 */
const cachePorPar = new Map<string, string>()
const emVoo = new Map<string, Promise<string | null>>()

export async function resolveTenantAnonimo(
  mesa: number,
  tenantUrl?: string | null,
): Promise<string | null> {
  if (!mesa || mesa <= 0) return null
  // Só aceita o parâmetro ?t= se for um UUID válido (defesa contra URL adulterada);
  // sem ?t= na URL, cai para o tenant da sessão anônima persistida. Sem nenhum
  // dos dois, NÃO há inferência entre estabelecimentos — retorna null.
  const tenantParam = tenantDoContextoAnonimo(tenantUrl)
  if (!tenantParam) return null

  const chaveCache = `${tenantParam}::${mesa}`
  const emCache = cachePorPar.get(chaveCache)
  if (emCache) {
    registrarTenantDaMesa(mesa, emCache)
    return emCache
  }

  const existente = emVoo.get(chaveCache)
  if (existente) return existente

  const promessa = (async () => {
    try {
      // O tenant do contexto é OBRIGATÓRIO: a RPC casa m.tenant_id = p_tenant
      // AND m.numero = p_mesa — mesa de outro estabelecimento devolve null.
      const { data, error } = await (supabase.rpc as any)('tenant_do_pedido_anonimo', {
        p_tenant: tenantParam,
        p_mesa: mesa,
      })
      if (error) {
        console.warn('tenant_do_pedido_anonimo falhou para a mesa', mesa, ':', error)
      }
      const tenantId = (typeof data === 'string' ? data : null) || null

      if (tenantId) {
        cachePorPar.set(chaveCache, tenantId)
        registrarTenantDaMesa(mesa, tenantId)
      }
      return tenantId
    } catch (e) {
      console.warn('Erro ao resolver tenant anônimo da mesa', mesa, ':', e)
      return null
    } finally {
      emVoo.delete(chaveCache)
    }
  })()

  emVoo.set(chaveCache, promessa)
  return promessa
}

/**
 * Headers para SELECTs diretos anônimos do /pedido: a política RLS
 * `*_select_anon_mesa` resolve o tenant pelos headers `x-tenant` + `x-mesa`.
 */
export function anonMesaHeaders(
  mesa: number | null | undefined,
  tenantId?: string | null,
): { 'x-mesa': string; 'x-tenant': string } | { 'x-mesa': string } | {} {
  if (mesa && mesa > 0 && tenantId) {
    return { 'x-mesa': String(mesa), 'x-tenant': tenantId }
  }
  return mesa && mesa > 0 ? { 'x-mesa': String(mesa) } : {}
}
