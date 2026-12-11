import { Navigate, useLocation } from 'react-router-dom'
import { useEffect, useRef, useState } from 'react'
import { ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  limparSessaoAnonima,
  restaurarHeadersAnonimos,
  salvarSessaoAnonima,
  urlPedidoDaSessao,
} from '@/lib/sessaoAnonima'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Janela (ms) em que redirects repetidos para a MESMA URL caracterizam loop. */
const JANELA_LOOP_MS = 10_000
/** Número máximo de redirects na janela antes de abortar (máx. 1). */
const MAX_REDIRECTS = 1

/**
 * Lê ?t= e ?mesa= ANTES da árvore de rotas montar (o boot do app não depende
 * de nenhum efeito ou tela anônima: aqui é render-síncrono no mount do app).
 */
function capturarDoBoot(): void {
  const params = new URLSearchParams(window.location.search)
  const t = params.get('t')
  const mesaRaw = params.get('mesa')
  const mesa = mesaRaw ? parseInt(mesaRaw, 10) : NaN
  if (t && UUID_RE.test(t) && !isNaN(mesa) && mesa > 0) {
    salvarSessaoAnonima(t, mesa)
    return
  }
  // Mesa explícita sem ?t= (ex: /pedido/4 ou /pedido?mesa=4): a resolução do
  // tenant continua legado (RPC/fallback) — nada a persistir, e uma sessão
  // antiga de outro contexto não pode vazar para esta mesa.
  if (!isNaN(mesa) && mesa > 0) {
    limparSessaoAnonima()
  }
}

/**
 * Boot do contexto anônimo do /pedido.
 *
 * FONTE ÚNICA DE VERDADE: quando a URL JÁ traz ?t= e ?mesa= válidos (o cliente
 * acabou de escanear o QR da placa), este componente NÃO interfere — não
 * redireciona, não zera mesa, não troca rota. O /pedido já está na mesa certa;
 * ele só garante os headers x-tenant/x-mesa e grava a sessão.
 *
 * Ele só age quando a URL PERDEU o contexto (?t= sumiu por navegação interna)
 * e a sessão persistida o recomporia — e mesmo assim apenas de /pedido sem
 * search (quando a mesa da URL não é a da sessão) ou da raiz '/'.
 *
 * Guarda de loop: se mais de um redirect para a MESMA URL ocorrer em menos de
 * 10 segundos (outro mecanismo brigando com este boot), o componente aborta e
 * fixa um estado ESTÁTICO com mensagem clara — a tela para de piscar.
 */
export function AnonSessionBoot() {
  const location = useLocation()
  const [redirectPara, setRedirectPara] = useState<string | null>(null)
  const [loopAborted, setLoopAborted] = useState(false)
  // Histórico de redirects {url, ts} da janela recente (guarda de loop)
  const redirectsRef = useRef<Array<{ url: string; ts: number }>>([])

  capturarDoBoot()

  useEffect(() => {
    if (loopAborted) return
    capturarDoBoot()
    const caminho = location.pathname
    const ehRotaAnonima = caminho === '/pedido' || caminho.startsWith('/pedido/') || caminho === '/'
    if (!ehRotaAnonima) return

    const params = new URLSearchParams(location.search)
    const mesaUrlRaw = params.get('mesa')
    const mesaUrl = mesaUrlRaw ? parseInt(mesaUrlRaw, 10) : NaN
    const t = params.get('t')

    // FONTE ÚNICA DE VERDADE: URL completa do QR (?t=<uuid>&mesa=X) — o boot
    // não interfere em NADA: nem redirect, nem troca de mesa. Apenas garante
    // os headers ativos (idempotente); a sessão já foi gravada no capturarDoBoot.
    if (t && UUID_RE.test(t) && !isNaN(mesaUrl) && mesaUrl > 0) {
      restaurarHeadersAnonimos()
      return
    }

    if (t && UUID_RE.test(t)) {
      // ?t= válido sem mesa explícita: nada a restaurar (mesa vem do caminho
      // /pedido/:mesaNumero ou do seletor); headers já garantidos acima.
      return
    }

    // URL sem ?t=: restaura headers da sessão persistida
    const sessao = restaurarHeadersAnonimos()
    if (!sessao) return

    // Se a URL já aponta exatamente para a mesa da sessão (com ?mesa= sem ?t=),
    // NÃO redireciona: o /pedido já mostra a mesa certa — restaurar headers basta.
    if (caminho === '/pedido' && !isNaN(mesaUrl) && mesaUrl > 0 && mesaUrl === sessao.mesaNumero) {
      return
    }

    if (caminho === '/pedido' && !location.search) {
      // Navegação derrubou o contexto da URL: volta para o canônico /pedido?t=…&mesa=…
      agendarRedirect(urlPedidoDaSessao())
      return
    }

    if (caminho === '/' && sessao.mesaNumero > 0) {
      // O app caiu na raiz (troca de rota / preview) com uma sessão anônima
      // completa (tenant + mesa): devolve ao /pedido do QR — sem isso o cliente
      // vê o dashboard de login/logado em vez do próprio pedido em andamento.
      agendarRedirect(urlPedidoDaSessao())
    }
    // searchParams entra nas deps: cada mudança de query reavalia a restauração
  }, [location.pathname, location.search, loopAborted])

  /** Registra a intenção de redirect com a guarda de loop; aborta no 2º. */
  function agendarRedirect(url: string | null): void {
    if (!url) return
    const agora = Date.now()
    redirectsRef.current = redirectsRef.current.filter((r) => agora - r.ts < JANELA_LOOP_MS)
    const repetido = redirectsRef.current.some((r) => r.url === url)
    if (repetido || redirectsRef.current.length >= MAX_REDIRECTS) {
      // LOOP: mais de um redirect para a mesma URL em segundos. Aborta e fixa
      // estado estático — nunca pisca.
      setLoopAborted(true)
      setRedirectPara(null)
      return
    }
    redirectsRef.current.push({ url, ts: agora })
    setRedirectPara(url)
  }

  // Estado estático de loop detectado: mensagem clara, sem piscar, com saída
  // manual (recarregar recria a sessão a partir do QR; limpar volta ao início).
  if (loopAborted) {
    return (
      <div
        role="alert"
        className="fixed inset-0 z-[100] flex min-h-dvh flex-col items-center justify-center gap-4 bg-[#1C1917] px-6 text-center text-[#F5F5F4]"
      >
        <ShieldAlert className="h-10 w-10 text-amber-400" aria-hidden="true" />
        <h1 className="text-lg font-black">Não foi possível abrir a mesa</h1>
        <p className="max-w-sm text-sm text-stone-300">
          Detectamos uma instabilidade ao abrir o cardápio da sua mesa. Toque no botão abaixo para
          recarregar com segurança — seu atendimento não foi afetado.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Button
            onClick={() => window.location.reload()}
            className="bg-amber-500 text-stone-950 hover:bg-amber-600"
          >
            Recarregar
          </Button>
          <Button
            variant="ghost"
            className="text-stone-300 hover:text-stone-100"
            onClick={() => {
              limparSessaoAnonima()
              window.location.assign('/pedido')
            }}
          >
            Escolher outra mesa
          </Button>
        </div>
      </div>
    )
  }

  if (redirectPara && redirectPara !== `${location.pathname}${location.search}`) {
    return <Navigate to={redirectPara} replace />
  }
  return null
}
