import { Navigate, useLocation } from 'react-router-dom'
import { useEffect, useState } from 'react'
import {
  lerSessaoAnonima,
  limparSessaoAnonima,
  restaurarHeadersAnonimos,
  salvarSessaoAnonima,
} from '@/lib/sessaoAnonima'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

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

/** Caminho do primeiro segmento da URL atual ('' na raiz '/'). */
function primeiroSegmento(pathname: string): string {
  return pathname.split('/')[1] || ''
}

/**
 * Boot do contexto anônimo do /pedido.
 *
 * 1. Captura ?t=/?mesa= do primeiro carregamento (QR Code da placa) e grava em
 *    sessionStorage.
 * 2. Em QUALQUER rota anônima (/pedido*), restaura os headers x-tenant/x-mesa a
 *    partir da sessão persistida quando a URL atual não traz mais ?t= — a
 *    sessão anônima sobrevive a navegações internas.
 * 3. Se a sessão persistida tem tenant e a URL atual ficou SEM ?t= (troca de
 *    rota, botão voltar ou o preview do app caiu em '/'), redireciona de volta
 *    para /pedido?t=…&mesa=… preservando o contexto:
 *    - de /pedido sem search: sempre (é o caso reportado — contexto perdido);
 *    - de /pedido/1 e /pedido/1?qualquer=coisa: NÃO (o fluxo interno usa essas
 *      rotas deliberadamente; restaurar os headers basta);
 *    - de '/': somente quando a sessão persistiu a MESA junto (o par completo
 *      do QR) — devolve o cliente ao canônico do próprio pedido. Nunca roda em
 *      rotas logadas (não-anônimas) nem em /login.
 */
export function AnonSessionBoot() {
  const location = useLocation()
  const [redirectPara, setRedirectPara] = useState<string | null>(null)

  capturarDoBoot()

  useEffect(() => {
    capturarDoBoot()
    const caminho = location.pathname
    const ehRotaPedido = caminho === '/pedido' || caminho.startsWith('/pedido/')
    const ehRotaAnonima = ehRotaPedido || caminho === '/'
    if (!ehRotaAnonima) return

    const t = new URLSearchParams(location.search).get('t')
    if (t && UUID_RE.test(t)) {
      // URL completa: garante os headers ativos (idempotente) e segue o fluxo normal
      restaurarHeadersAnonimos()
      return
    }

    // URL sem ?t=: restaura headers da sessão persistida
    const sessao = restaurarHeadersAnonimos()
    if (!sessao) return

    if (caminho === '/pedido' && !location.search) {
      // Navegação derrubou o contexto da URL: volta para o canônico /pedido?t=…&mesa=…
      setRedirectPara(`/pedido?t=${encodeURIComponent(sessao.tenantId)}&mesa=${sessao.mesaNumero}`)
      return
    }

    if (caminho === '/' && sessao.mesaNumero > 0) {
      // O app caiu na raiz (troca de rota / preview) com uma sessão anônima
      // completa (tenant + mesa): devolve ao /pedido do QR — sem isso o cliente
      // vê o dashboard de login/logado em vez do próprio pedido em andamento.
      setRedirectPara(`/pedido?t=${encodeURIComponent(sessao.tenantId)}&mesa=${sessao.mesaNumero}`)
    }
    // searchParams entra nas deps: cada mudança de query reavalia a restauração
  }, [location.pathname, location.search])

  if (redirectPara && redirectPara !== `${location.pathname}${location.search}`) {
    return <Navigate to={redirectPara} replace />
  }
  return null
}
