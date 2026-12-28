/**
 * VAZAMENTO 2 (v0.0.100) — validação da sessão anônima persistida contra o
 * banco, para o caminho em que a URL do /pedido NÃO traz ?t=.
 *
 * Problema: `tenantDoContextoAnonimo()` (sessaoAnonima.ts) recupera o tenant
 * do sessionStorage quando o ?t= some da URL (navegação interna). Um resíduo
 * de visita ANTERIOR — possivelmente de OUTRO estabelecimento (outro bar) —
 * podia vencer e abrir mesa com o contexto errado.
 *
 * Regra desta correção: sem ?t= na URL, a sessão persistida SÓ vale quando o
 * número da mesa dela existir em EXATAMENTE UM estabelecimento e esse
 * estabelecimento for o gravado na sessão. Qualquer ambiguidade (mesa que
 * existe em dois bares), mesa inexistente ou sessão apontando para outro
 * estabelecimento DESCARTA o contexto — o cliente vê a tela
 * "Leia o QR Code da mesa".
 *
 * Nenhuma resolução por inferência que cruze estabelecimentos acontece aqui:
 * a única chamada é a RPC `mesas_em_exatamente_um_estabelecimento`
 * (SECURITY DEFINER, STABLE, com search_path fixo — mesma família das RPCs
 * anônimas do /pedido), que devolve o tenant_id único da mesa quando ele
 * existe e é único, e null caso contrário.
 */
import { supabase } from '@/lib/supabase/client'
import { lerSessaoAnonima } from '@/lib/sessaoAnonima'

export type ValidacaoSessaoAnonima =
  | { status: 'sem_sessao' }
  | { status: 'valida'; tenantId: string; mesaNumero: number }
  | { status: 'invalida'; motivo: string }

/**
 * Valida a sessão anônima persistida contra o banco (sem ?t= na URL):
 * a mesa da sessão deve existir em exatamente um estabelecimento E esse
 * estabelecimento deve ser o gravado na sessão. Falhou → o contexto sai de
 * circulação (sessão + headers).
 */
export async function validarSessaoAnonimaContraBanco(): Promise<ValidacaoSessaoAnonima> {
  const sessao = lerSessaoAnonima()
  if (!sessao) return { status: 'sem_sessao' }

  try {
    const { data, error } = await (supabase.rpc as any)('mesas_em_exatamente_um_estabelecimento', {
      p_mesa: sessao.mesaNumero,
    })

    if (error) {
      // Falha ao validar: nunca restaurar por cima de uma leitura falha.
      return { status: 'invalida', motivo: error.message || 'Falha ao validar a sessão.' }
    }

    const tenantUnico = typeof data === 'string' ? data : null
    if (!tenantUnico) {
      return {
        status: 'invalida',
        motivo: 'Mesa da sessão inexistente ou ambígua entre estabelecimentos.',
      }
    }

    if (tenantUnico !== sessao.tenantId) {
      return {
        status: 'invalida',
        motivo: 'Sessão aponta para estabelecimento diferente do único dono da mesa.',
      }
    }

    return { status: 'valida', tenantId: sessao.tenantId, mesaNumero: sessao.mesaNumero }
  } catch (e: any) {
    return {
      status: 'invalida',
      motivo: e?.message || 'Erro inesperado ao validar a sessão anônima.',
    }
  }
}
