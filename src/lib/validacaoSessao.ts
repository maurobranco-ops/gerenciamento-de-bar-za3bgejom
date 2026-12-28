/**
 * VAZAMENTO 2 (v0.0.101) — validação da sessão anônima persistida contra o
 * banco, para o caminho em que a URL do /pedido NÃO traz ?t=.
 *
 * Problema: `tenantDoContextoAnonimo()` (sessaoAnonima.ts) recupera o tenant
 * do sessionStorage quando o ?t= some da URL (navegação interna). Um resíduo
 * de visita ANTERIOR — possivelmente de OUTRO estabelecimento (outro bar) —
 * podia vencer e abrir mesa com o contexto errado.
 *
 * Regra desta correção: sem ?t= na URL, a sessão persistida SÓ vale quando o
 * número da mesa dela existir em EXATAMENTE um estabelecimento e esse
 * estabelecimento for o gravado na sessão. Qualquer ambiguidade (mesa que
 * existe em dois bares), mesa inexistente, sessão apontando para outro
 * estabelecimento ou ERRO de rede DESCARTA o contexto — o consumidor (a partir
 * da próxima rodada) exibe a tela "Leia o QR Code da mesa".
 *
 * Nenhuma resolução por inferência que cruze estabelecimentos acontece aqui:
 * a única chamada é a RPC `mesas_em_exatamente_um_estabelecimento`
 * (SECURITY DEFINER, STABLE, com search_path fixo — mesma família das RPCs
 * anônimas do /pedido), que devolve o tenant_id único da mesa quando ele
 * existe e é único, e null caso contrário. O contexto é recebido como
 * PARÂMETRO (número da mesa + tenant da sessão), para que a decisão de ler
 * e descartar a sessão fique no consumidor — esta função só valida.
 */
import { supabase } from '@/lib/supabase/client'
import { type SessaoAnonima } from '@/lib/sessaoAnonima'

export type ValidacaoSessaoAnonima =
  | { status: 'sem_sessao' }
  | { status: 'valida'; tenantId: string; mesaNumero: number }
  | { status: 'invalida'; motivo: string }

/**
 * Valida o contexto da sessão anônima (mesa + tenant persistidos) contra o
 * banco, para o caminho em que a URL não traz ?t=: a mesa deve existir em
 * exatamente um estabelecimento E esse estabelecimento deve ser o gravado na
 * sessão.
 *
 * - `sessao` null/undefined, sem tenant válido ou sem mesa > 0 → sem_sessao
 *   (nada a validar).
 * - Erro da RPC ou resposta null → INVALIDA (nunca exceção para o chamador):
 *   uma leitura que falhou não pode autorizar a restauração de um contexto.
 * - Tenant único ≠ tenant da sessão → INVALIDA.
 */
export async function validarSessaoAnonimaContraBanco(
  sessao?: SessaoAnonima | null,
): Promise<ValidacaoSessaoAnonima> {
  const contexto = sessao ?? null
  if (!contexto || !contexto.tenantId || !contexto.mesaNumero || contexto.mesaNumero <= 0) {
    return { status: 'sem_sessao' }
  }

  try {
    const { data, error } = await supabase.rpc('mesas_em_exatamente_um_estabelecimento', {
      p_mesa: contexto.mesaNumero,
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

    if (tenantUnico !== contexto.tenantId) {
      return {
        status: 'invalida',
        motivo: 'Sessão aponta para estabelecimento diferente do único dono da mesa.',
      }
    }

    return { status: 'valida', tenantId: contexto.tenantId, mesaNumero: contexto.mesaNumero }
  } catch (e) {
    return {
      status: 'invalida',
      motivo: e instanceof Error && e.message ? e.message : 'Erro inesperado ao validar a sessão.',
    }
  }
}
