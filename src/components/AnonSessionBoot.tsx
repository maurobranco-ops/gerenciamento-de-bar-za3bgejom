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

/**
 * Boot do contexto anônimo do /pedido.
 *
 * 1. Captura ?t=/?mesa= do primeiro carregamento (QR Code da placa) e grava em
 *    sessionStorage.
 * 2. Em QUALQUER rota anônima (/pedido*), restaura os headers x-tenant/x-mesa a
 *    partir da sessão persistida quando a URL atual não traz mais ?t= — a
 *    sessão anônima sobrevive a navegações internas.
 * 3. Se a sessão persistida tem tenant e a URL atual é /pedido SEM ?t=
 *    (navegação do preview/botão voltar derrubou o parâmetro), redireciona de
 *    volta para /pedido?t=…&mesa=… preservando o contexto — de /pedido/1 e
 *    /pedido sem mesa, porém, NÃO redireciona (o fluxo interno usa essas rotas
 *    deliberadamente; restaurar os headers basta).
 */
export function AnonSessionBoot() {
  const location = useLocation()
  const [redirectPara, setRedirectPara] = useState<string | null>(null)

  capturarDoBoot()

  useEffect(() => {
    capturarDoBoot()
    const naRotaPedido = location.pathname === '/pedido' || location.pathname.startsWith('/pedido/')
    if (!naRotaPedido) return

    const t = new URLSearchParams(location.search).get('t')
    if (t && UUID_RE.test(t)) {
      // URL completa: garante os headers ativos (idempotente) e segue o fluxo normal
      restaurarHeadersAnonimos()
      return
    }

    // URL sem ?t=: restaura headers da sessão persistida
    const sessao = restaurarHeadersAnonimos()
    if (sessao && location.pathname === '/pedido' && !location.search) {
      // Navegação derrubou o contexto da URL: volta para o canônico /pedido?t=…&mesa=…
      setRedirectPara(`/pedido?t=${encodeURIComponent(sessao.tenantId)}&mesa=${sessao.mesaNumero}`)
    }
    // searchParams entra nas deps: cada mudança de query reavalia a restauração
  }, [location.pathname, location.search])

  if (redirectPara && redirectPara !== `${location.pathname}${location.search}`) {
    return <Navigate to={redirectPara} replace />
  }
  return null
}
