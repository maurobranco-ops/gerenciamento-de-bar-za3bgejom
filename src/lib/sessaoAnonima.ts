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
 * Ponto ÚNICO de registro do contexto anônimo vindo da URL (Etapa C — fonte
 * única de verdade). Com ?t= (uuid) e ?mesa= (> 0) válidos, grava a sessão e
 * registra os headers x-tenant/x-mesa — e NADA mais: nenhum redirect, nenhuma
 * troca de rota, nenhum descarte de mesa. AnonSessionBoot chama ESTA função no
 * boot (nunca os setters de globalHeaders diretos), de modo que a URL válida
 * do QR só alimenta o contexto.
 *
 * Mesa válida sem ?t= (placa legada /pedido/4): registra só o header x-mesa —
 * o tenant continua sendo resolvido depois pela RPC. Retorna true apenas
 * quando o par completo (tenant + mesa) foi registrado.
 */
export function registrarContextoAnonimoDaUrl(
  tenantId: string | null | undefined,
  mesaNumero: number | null | undefined,
): boolean {
  const mesaOk = typeof mesaNumero === 'number' && !isNaN(mesaNumero) && mesaNumero > 0
  if (mesaOk) {
    setMesaAnonimaAtual(mesaNumero)
  }
  if (!mesaOk || !isUuidValido(tenantId)) return false
  salvarSessaoAnonima(tenantId, mesaNumero)
  setTenantAnonimoAtual(tenantId as string)
  return true
}

/**
 * Wrappers de registro usados pelos consumidores (PedidoOnline, MesaSelector)
 * no caminho de RESOLUÇÃO do contexto (RPC/sessão) — registram/limpam apenas
 * os headers, sem persistir sessão nem interferir em rota ou mesa corrente.
 * Com a Etapa C, nenhum consumidor importa globalHeaders diretamente: a fonte
 * única de verdade do contexto anônimo é este módulo.
 */

/** Registra (ou limpa, com null) o header x-mesa da sessão anônima. */
export function definirMesaAnonima(mesa: number | null): void {
  setMesaAnonimaAtual(mesa)
}

/** Registra (ou limpa, com null) o header x-tenant resolvido (RPC/sessão). */
export function registrarTenantResolvido(tenantId: string | null): void {
  setTenantAnonimoAtual(tenantId)
}

/** Limpa AMBOS os headers — usado na saída do /pedido (unmount). */
export function limparHeadersAnonimos(): void {
  setMesaAnonimaAtual(null)
  setTenantAnonimoAtual(null)
}

/**
 * DESCARTE do contexto inválido (vazamento 2): a sessão persistida que NÃO
 * coincide com o par validado no banco sai de circulação de uma vez —
 * sessionStorage + headers x-tenant/x-mesa. Depois disso a URL não traz
 * ?t= e não há sessão: o /pedido cai na tela "Leia o QR Code da mesa".
 */
export function descartarContextoAnonimoInvalido(): void {
  limparSessaoAnonima()
  limparHeadersAnonimos()
}

/**
 * VAZAMENTO 2 (v0.0.100): validação da sessão persistida contra o banco.
 * Reexporta o validador (validacaoSessao.ts) para que os consumidores continuem
 * importando TUDO do contexto anônimo desta fonte única (sessaoAnonima.ts).
 *
 * Regra: quando a URL não traz ?t=, o tenant da sessão persistida de visita
 * anterior (que pode ser de OUTRO bar) não vence sozinho — a mesa da sessão
 * tem de existir em EXATAMENTE um estabelecimento e coincidir com a sessão.
 * Falhou → descartarContextoAnonimoInvalido() → tela 'Leia o QR Code da mesa'.
 */
export { validarSessaoAnonimaContraBanco } from '@/lib/validacaoSessao'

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

/* ------------------------------------------------------------------ */
/* GUARDA DE LOOP DE REDIRECT (Etapa B da correção da instabilidade)   */
/* ------------------------------------------------------------------ */

/**
 * Janela (ms) em que redirects repetidos para a MESMA URL caracterizam loop.
 * O enunciado pedia 3–5s; 5s cobre o ciclo real de remontagem do /pedido
 * (restauração de headers → sync do banco → remount) sem punir o re-scan do
 * QR pelo próprio cliente, que raramente acontece em menos de 5s.
 */
const JANELA_LOOP_MS = 5_000
/** Máximo de redirects para a MESMA URL dentro da janela antes de abortar. */
const MAX_MESMA_URL = 2
/** Máximo total de redirects de sessão anônima dentro da janela antes de abortar. */
const MAX_TOTAL = 4

interface RegistroRedirect {
  url: string
  ts: number
}

let historicoRedirects: RegistroRedirect[] = []
let loopAbortado = false
const listeners = new Set<() => void>()

/** Assina o estado "loop abortado" (usado pelo AnonSessionBoot para renderizar). */
export function onLoopAbortado(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

/** Estado atual do guarda (true quando o loop foi detectado e abortado). */
export function isLoopAbortado(): boolean {
  return loopAbortado
}

function notificarLoop(): void {
  listeners.forEach((cb) => {
    try {
      cb()
    } catch {
      // Listener isolado não derruba o guarda
    }
  })
}

function limparHistoricoAntigo(agora: number): void {
  historicoRedirects = historicoRedirects.filter((r) => agora - r.ts < JANELA_LOOP_MS)
}

/** Reseta o guarda (nova leitura de QR com URL diferente — não é loop). */
function resetarGuarda(): void {
  historicoRedirects = []
  loopAbortado = false
}

/**
 * Ponto CENTRAL de decisão do redirecionamento da sessão anônima (Etapa B).
 *
 * Todo redirect automático do fluxo anônimo do /pedido (restauração de
 * contexto no AnonSessionBoot, transferência de mesa detectada pelo banco em
 * PedidoOnline) deve passar por aqui ANTES de redirecionar. Comportamento:
 *
 * - 1º redirect para a URL: permitido;
 * - 2º redirect para a MESMA URL dentro da janela de 5s: PERMITIDO (não é
 *   loop ainda — é o comportamento esperado de "contexto caiu, restaura" —
 *   mas já registrado; no 3º, aborta);
 * - 3º redirect para a MESMA URL dentro da janela, ou 4 redirects de
 *   sessão anônima no total na janela (padrão ping-pong entre duas URLs):
 *   LOOP DETECTADO → guarda dispara, estado vira permanente (estático) e a
 *   função devolve false, para que o chamador NÃO redirecione e a tela
 *   renderize o estado de erro com a mensagem "Não foi possível abrir a
 *   mesa — reabra pelo QR Code".
 *
 * A chave da URL é normalizada (pathname + search ordenado), então
 * /pedido?mesa=4&t=X e /pedido?t=X&mesa=4 contam como a MESMA URL.
 */
export function registrarRedirectAnonimo(url: string | null): boolean {
  if (!url) return true

  // Normalização: pathname + query-params ordenados (mesma URL em qualquer ordem)
  let chave = url
  try {
    const absoluta = new URL(url, window.location.origin)
    const params = Array.from(absoluta.searchParams.entries()).sort(([a], [b]) =>
      a.localeCompare(b),
    )
    const query = params
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join('&')
    chave = `${absoluta.pathname}${query ? `?${query}` : ''}`
  } catch {
    // URL relativa simples: usa como veio
  }

  const agora = Date.now()

  // Uma URL DIFERENTE chegando (ex: nova leitura de QR de outra mesa) não é
  // loop: zera o histórico e reativa o guarda.
  const ultimaUrl =
    historicoRedirects.length > 0 ? historicoRedirects[historicoRedirects.length - 1].url : null
  if (ultimaUrl && ultimaUrl !== chave) {
    resetarGuarda()
  }

  if (loopAbortado) return false

  limparHistoricoAntigo(agora)
  const naMesmaUrl = historicoRedirects.filter((r) => r.url === chave).length
  const totalNaJanela = historicoRedirects.length

  if (naMesmaUrl + 1 > MAX_MESMA_URL || totalNaJanela + 1 > MAX_TOTAL) {
    loopAbortado = true
    notificarLoop()
    return false
  }

  historicoRedirects.push({ url: chave, ts: agora })
  return true
}
