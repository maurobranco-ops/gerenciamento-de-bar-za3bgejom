import { Navigate, useLocation } from 'react-router-dom'
import { useEffect, useRef, useState } from 'react'
import { ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { TelaLeiaQrCode } from '@/components/TelaLeiaQrCode'
import {
  descartarContextoAnonimoInvalido,
  lerSessaoAnonima,
  limparSessaoAnonima,
  registrarContextoAnonimoDaUrl,
  restaurarHeadersAnonimos,
  urlPedidoDaSessao,
  validarSessaoAnonimaContraBanco,
  registrarRedirectAnonimo,
  isLoopAbortado,
  onLoopAbortado,
} from '@/lib/sessaoAnonima'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Mensagem fixa exibida quando a guarda de loop aborta o ciclo de redirects. */
export const MENSAGEM_LOOP_REDIRECT = 'Não foi possível abrir a mesa — reabra pelo QR Code'

/**
 * Lê ?t= e ?mesa= ANTES da árvore de rotas montar (o boot do app não depende
 * de nenhum efeito ou tela anônima: aqui é render-síncrono no mount do app).
 */
function capturarDoBoot(): void {
  const params = new URLSearchParams(window.location.search)
  const mesaRaw = params.get('mesa')
  const mesa = mesaRaw ? parseInt(mesaRaw, 10) : NaN
  // FONTE ÚNICA (sessaoAnonima.ts): com ?t= e ?mesa= válidos, grava a sessão e
  // os headers — e nada mais.
  if (!registrarContextoAnonimoDaUrl(params.get('t'), isNaN(mesa) ? null : mesa)) {
    // Mesa sem ?t= (placa legada): uma sessão antiga de outro contexto não
    // pode vazar para esta mesa — limpa a sessão persistida (comportamento
    // anterior preservado); os headers são registrados pelo /pedido.
    if (!isNaN(mesa) && mesa > 0) {
      limparSessaoAnonima()
    }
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
 * VAZAMENTO 2 (v0.0.100): a sessão persistida de visita ANTERIOR (que pode ser
 * de OUTRO estabelecimento) NUNCA resolve o contexto sozinha quando a URL não
 * traz ?t=. Antes de restaurar headers ou redirecionar, a validação
 * validarSessaoAnonimaContraBanco exige que a mesa da sessão exista em
 * EXATAMENTE um estabelecimento e que esse estabelecimento seja o da sessão.
 * Falhou → descartarContextoAnonimoInvalido() → a tela de leitura do QR.
 *
 * GUARDA DE LOOP (Etapa B): todo redirect automático deste componente passa
 * pela guarda central em sessaoAnonima.ts (registrarRedirectAnonimo). Se mais
 * de um redirect para a MESMA URL ocorrer em segundos, a guarda aborta e este
 * componente fixa um estado ESTÁTICO com a mensagem
 * "Não foi possível abrir a mesa — reabra pelo QR Code" — a tela para de piscar.
 */
export function AnonSessionBoot() {
  const location = useLocation()
  // Estado "loop abortado" espelhado do guarda central (sessaoAnonima.ts) para
  // re-render: a fonte de verdade é o módulo (sobrevive a remounts).
  const [loopAbortado, setLoopAbortado] = useState(isLoopAbortado())
  // VAZAMENTO 2: "contexto inválido detectado" — bloqueia restauração/redirect
  // (a fonte de verdade é o módulo; aqui é só o espelho para re-render).
  const [contextoInvalido, setContextoInvalido] = useState(false)
  // Redirect pendente aprovado pela guarda (render-síncrono no mesmo commit).
  const redirectPendenteRef = useRef<string | null>(null)
  const [, forcarRender] = useState(0)
  redirectPendenteRef.current = null

  // Escuta a guarda central: quando ela aborta, o componente re-renderiza e o
  // overlay estático toma a tela (e passa a bloquear qualquer redirect novo).
  useEffect(() => {
    const unsubscribe = onLoopAbortado(() => setLoopAbortado(isLoopAbortado()))
    // Sincroniza caso o loop tenha sido abortado antes do mount (ex: um
    // registrarRedirectAnonimo que rodou antes do componente existir).
    setLoopAbortado(isLoopAbortado())
    return unsubscribe
  }, [])

  capturarDoBoot()

  useEffect(() => {
    if (loopAbortado) return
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

    // VAZAMENTO 2: URL sem ?t=. A sessão persistida NUNCA decide sozinha:
    // valida (t, mesa) no banco — mesa tem de existir em EXATAMENTE um
    // estabelecimento E coincidir com a sessão. Falhou: descarta contexto.
    let cancelado = false
    validarSessaoAnonimaContraBanco(lerSessaoAnonima())
      .then((validacao) => {
        if (cancelado) return
        if (validacao.status === 'invalida') {
          // Sessão que não coincide com o banco: descarta e NÃO restaura.
          descartarContextoAnonimoInvalido()
          setContextoInvalido(true)
          return
        }
        // 'sem_sessao' segue o fluxo atual (restaurarHeadersAnonimos sem sessão → null);
        // 'valida' restaura headers da sessão persistida normalmente.
        const sessao = restaurarHeadersAnonimos()
        if (!sessao) return

        // Se a URL já aponta exatamente para a mesa da sessão (com ?mesa= sem
        // ?t=), NÃO redireciona: o /pedido já mostra a mesa certa — restaurar
        // headers basta.
        if (
          caminho === '/pedido' &&
          !isNaN(mesaUrl) &&
          mesaUrl > 0 &&
          mesaUrl === sessao.mesaNumero
        ) {
          return
        }

        if (caminho === '/pedido' && !location.search) {
          // Navegação derrubou o contexto da URL: volta para o canônico
          // /pedido?t=…&mesa=…
          agendarRedirect(urlPedidoDaSessao())
          return
        }

        if (caminho === '/' && sessao.mesaNumero > 0) {
          // O app caiu na raiz (troca de rota / preview) com uma sessão anônima
          // completa (tenant + mesa): devolve ao /pedido do QR — sem isso o
          // cliente vê o dashboard de login/logado em vez do próprio pedido.
          agendarRedirect(urlPedidoDaSessao())
        }
      })
      .catch(() => {
        if (cancelado) return
        descartarContextoAnonimoInvalido()
        setContextoInvalido(true)
      })
    return () => {
      cancelado = true
    }
    // searchParams entra nas deps: cada mudança de query reavalia a restauração
  }, [location.pathname, location.search, loopAbortado])

  /**
   * Registra a intenção de redirect com a GUARDA CENTRAL (sessaoAnonima.ts).
   * Aprova no 1º/2º redirect p/ mesma URL na janela; aborta no 3º (ou 4
   * redirects totais — ping-pong) e fixa o estado estático de erro.
   */
  function agendarRedirect(url: string | null): void {
    if (!url) return
    if (!registrarRedirectAnonimo(url)) {
      // Guarda abortou: estado estático (loopAborado via listener) — sem redirect.
      setLoopAbortado(true)
      redirectPendenteRef.current = null
      return
    }
    redirectPendenteRef.current = url
    forcarRender((n) => n + 1)
  }

  // Estado estático de loop detectado: mensagem clara, sem piscar, com saída
  // manual (recarregar recria a sessão a partir do QR; limpar volta ao início).
  if (loopAbortado) {
    return (
      <div
        role="alert"
        className="fixed inset-0 z-[100] flex min-h-dvh flex-col items-center justify-center gap-4 bg-[#1C1917] px-6 text-center text-[#F5F5F4]"
      >
        <ShieldAlert className="h-10 w-10 text-amber-400" aria-hidden="true" />
        <h1 className="text-lg font-black">{MENSAGEM_LOOP_REDIRECT}</h1>
        <p className="max-w-sm text-sm text-stone-300">
          Detectamos uma instabilidade ao abrir o cardápio da sua mesa. Toque no botão abaixo para
          recarregar com segurança — seu atendimento não foi afetado.
          <br />
          <br />
          <span className="text-stone-400 text-xs">
            Se o problema persistir, peça ajuda ao garçom ou escaneie novamente o QR Code da mesa.
          </span>
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Button
            onClick={() => {
              // "Reabrir pelo QR": recarrega a MESMA URL com contexto completo
              // (a sessão persistida recarrega os headers) e rearma o guarda
              // central, pois uma nova leitura de QR grava nova sessão.
              window.location.reload()
            }}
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
            Voltar ao início
          </Button>
        </div>
      </div>
    )
  }

  // VAZAMENTO 2: contexto persistido inválido (sessão que não coincide com o
  // banco, ou leitura sem resposta) — tela de leitura do QR; o /pedido por baixo
  // fica inerte e nenhum header anônimo segue para o Supabase.
  if (contextoInvalido) {
    return <TelaLeiaQrCode />
  }

  if (
    redirectPendenteRef.current &&
    redirectPendenteRef.current !== `${location.pathname}${location.search}`
  ) {
    const destino = redirectPendenteRef.current
    return <Navigate to={destino} replace />
  }
  return null
}
