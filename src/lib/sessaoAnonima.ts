/**
 * Sessão anônima do /pedido: o par (tenant, mesa) codificado no QR Code da
 * placa (?t=<uuid>&mesa=X) é persistido em sessionStorage no boot do app, de
 * modo que navegações internas (troca de rota, popstate, redirecionamentos)
 * não percam o contexto do estabelecimento — os headers x-tenant/x-mesa
 * continuam sendo enviados e a RPC iniciar_atendimento_online resolve o
 * tenant mesmo sem ?t= na URL.
 *
 * sessionStorage (e não localStorage): o contexto vive apenas na aba do
 * cliente durante a visita ao bar; uma nova leitura do QR regrava os valores.
 * Os valores são validados (UUID + mesa > 0) na gravação e na leitura — nada
 * de URL adulterada entra no storage.
 */
import { setMesaAnonimaAtual, setTenantAnonimoAtual } from '@/lib/supabase/globalHeaders'

const STORAGE_KEY = 'sessao_anonima_pedido'
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface SessaoAnonima {
  tenantId: string
  mesaNumero: number
}

export function isUuidValido(valor: string | null | undefined): boolean {
  return typeof valor === 'string' && UUID_RE.test(valor)
}

/**
 * Tenant do contexto anônimo corrente: o ?t= da URL quando presente (fonte
 * mais recente — uma nova leitura de QR sobrescreve a sessão) e, na falta dele,
 * o tenant persistido em sessionStorage. Null quando nenhum dos dois existe —
 * é o sinal de "sem contexto" que mantém a mensagem do QR intacta.
 */
export function tenantDoContextoAnonimo(urlTenant?: string | null): string | null {
  if (isUuidValido(urlTenant)) return urlTenant as string
  return lerSessaoAnonima()?.tenantId ?? null
}

/** Persiste o contexto anônimo (tenant + mesa) da visita atual. */
export function salvarSessaoAnonima(
  tenantId: string | null | undefined,
  mesaNumero: number | null | undefined,
): void {
  if (!isUuidValido(tenantId)) return
  if (!mesaNumero || mesaNumero <= 0) return
  try {
    const payload: SessaoAnonima = { tenantId: tenantId as string, mesaNumero }
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(payload))
  } catch {
    // Storage indisponível (modo privado restrito): segue sem persistência
  }
}

/** Lê o contexto anônimo persistido; null quando ausente ou inválido. */
export function lerSessaoAnonima(): SessaoAnonima | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as SessaoAnonima
    if (
      parsed &&
      isUuidValido(parsed.tenantId) &&
      typeof parsed.mesaNumero === 'number' &&
      parsed.mesaNumero > 0
    ) {
      return parsed
    }
    return null
  } catch {
    return null
  }
}

export function limparSessaoAnonima(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    // Ignora falhas de storage
  }
}

/**
 * Registra os headers x-tenant/x-mesa a partir da sessão persistida — usado
 * quando a URL não traz mais o ?t= do QR (navegação interna, redirect).
 * Retorna a sessão restaurada (null se não houver).
 */
export function restaurarHeadersAnonimos(): SessaoAnonima | null {
  const sessao = lerSessaoAnonima()
  if (!sessao) return null
  setTenantAnonimoAtual(sessao.tenantId)
  setMesaAnonimaAtual(sessao.mesaNumero)
  return sessao
}

/**
 * URL canônica do /pedido com o contexto completo da sessão
 * (/pedido?t=<uuid>&mesa=X). `mesaNumero` sobrepõe a mesa da sessão quando o
 * cliente está em outra mesa. Null sem sessão.
 */
export function urlPedidoDaSessao(mesaNumero?: number | null): string | null {
  const sessao = lerSessaoAnonima()
  if (!sessao) return null
  const mesa = mesaNumero && mesaNumero > 0 ? mesaNumero : sessao.mesaNumero
  return `/pedido?t=${encodeURIComponent(sessao.tenantId)}&mesa=${mesa}`
}
