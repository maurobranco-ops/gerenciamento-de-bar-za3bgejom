import React, { useState, useEffect, useMemo } from 'react'
import { useParams, useSearchParams, useNavigate } from 'react-router-dom'
import {
  Beer,
  ShoppingCart,
  Plus,
  Minus,
  Trash2,
  CheckCircle2,
  Loader2,
  UtensilsCrossed,
  Sparkles,
  QrCode,
  Smartphone,
  CreditCard,
  MessageSquare,
  AlertCircle,
  X,
  Search,
  Wine,
  GlassWater,
  Flame,
  ChefHat,
  Utensils,
  ArrowLeft,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react'
import { supabase } from '@/lib/supabase/client'
import { ordenarPorCategoria } from '@/services/categoriaService'
import {
  definirMesaAnonima,
  limparHeadersAnonimos,
  limparSessaoAnonima,
  registrarTenantResolvido,
} from '@/lib/sessaoAnonima'
import { MenuItem, ProductCategory, TableRecord } from '@/types/bar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { QRCodeSVG } from '@/components/QRCodeSVG'
import { TelaLeiaQrCode } from '@/components/TelaLeiaQrCode'
import { ModalIdentificacaoCliente } from '@/components/ModalIdentificacaoCliente'
import { PainelPedirContaCliente } from '@/components/PainelPedirContaCliente'
import { TotalizacaoConsumoMesa } from '@/components/TotalizacaoConsumoMesa'
import { TelaAgradecimentoMesaFechada } from '@/components/TelaAgradecimentoMesaFechada'
import { useToast } from '@/hooks/use-toast'
import {
  StatusAcompanhamentoPedido,
  TrackedOrderItem,
} from '@/components/StatusAcompanhamentoPedido'
import { DetalhesContaMesa, PaymentMethod } from '@/types/bar'
import { BarService } from '@/services/barService'
import { SoundEffects } from '@/lib/soundEffects'
import {
  AtendimentoStorage,
  AtendimentoAtivoLocal,
  migrarAtendimentoLegado,
} from '@/lib/atendimentoStorage'
import { resolveTenantAnonimo } from '@/lib/tenantAnonimo'
import { generatePixBRCode, isPixConfigured } from '@/lib/pix'
import { CONTEXTO_NAO_RESOLVIDO, CONTEXTO_NAO_RESOLVIDO_MENSAGEM } from '@/lib/errosPedido'
import {
  descartarContextoAnonimoInvalido,
  isLoopAbortado,
  lerSessaoAnonima,
  registrarRedirectAnonimo,
  tenantDoContextoAnonimo,
  validarSessaoAnonimaContraBanco,
} from '@/lib/sessaoAnonima'
import { MENSAGEM_LOOP_REDIRECT } from '@/components/AnonSessionBoot'

interface CartItem {
  product: MenuItem
  quantity: number
  observations: string
}

/** Categoria ativa do tenant, como vem do SELECT anônimo em public.categorias. */
interface CategoriaBanco {
  nome: string
  ordem: number
  ativa: boolean
}

export default function PedidoOnline() {
  const { mesaNumero } = useParams<{ mesaNumero?: string }>()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()

  const mesaParam = mesaNumero
    ? parseInt(mesaNumero, 10)
    : parseInt(searchParams.get('mesa') || '0', 10)

  // Tenant codificado no QR novo: /pedido?t=<uuid>&mesa=X. O par (t, mesa) é o
  // que impede a colisão de número de mesa entre estabelecimentos. Sem ?t= na
  // URL (navegação interna), o tenant da sessão anônima persistida assume —
  // null quando não há contexto, e o /pedido segue exibindo a mensagem do QR.
  const tenantParam = tenantDoContextoAnonimo(searchParams.get('t'))

  // Injeção síncrona dos headers x-mesa/x-tenant (antes dos efeitos dos
  // componentes filhos, ex.: MesaSelector) para as políticas RLS anon e as RPCs
  // resolverem o tenant pela mesa — vêm da URL ou da sessão persistida.
  // Etapa C: o registro passa pela FONTE ÚNICA (sessaoAnonima.ts) — registra
  // APENAS headers/sessão; com ?t= e ?mesa= válidos nada aqui interfere na
  // rota, na mesa corrente ou no estado da tela.
  if (!isNaN(mesaParam) && mesaParam > 0) {
    definirMesaAnonima(mesaParam)
  }
  if (tenantParam) {
    registrarTenantResolvido(tenantParam)
  }

  const [mesaNum, setMesaNum] = useState<number>(!isNaN(mesaParam) ? mesaParam : 0)

  // Sincroniza mesaNum quando a URL traz uma mesa VÁLIDA (QR, restauração da
  // sessão anônima, troca de mesa). A AUSÊNCIA de mesa na URL (parsed <= 0)
  // NÃO descarta a mesa atual: sair da mesa é sempre decisão do cliente
  // ("sair da mesa" / novo atendimento) ou resposta clara do banco — nunca um
  // efeito automático de mudança de URL. (Etapa A da correção da instabilidade)
  useEffect(() => {
    const parsed = mesaNumero
      ? parseInt(mesaNumero, 10)
      : parseInt(searchParams.get('mesa') || '0', 10)
    if (!isNaN(parsed) && parsed > 0) {
      setMesaNum(parsed)
    }
  }, [mesaNumero, searchParams])

  const isDelivery = mesaNum === 0

  // Estado das mesas cadastradas no bar para seleção e validação em tempo real
  const [mesasBanco, setMesasBanco] = useState<TableRecord[]>([])
  const [loadingMesas, setLoadingMesas] = useState(true)
  const [mesaBlockedError, setMesaBlockedError] = useState<string | null>(null)

  const { toast } = useToast()

  const [products, setProducts] = useState<MenuItem[]>([])
  const [loading, setLoading] = useState(true)
  // Erro da busca de produtos: exibido em banner (role="alert") em vez de
  // engolido no console.error — o cliente vê que o cardápio falhou e tem o
  // botão "Tentar novamente" (mesmo padrão visual do avisoContexto).
  const [erroMenu, setErroMenu] = useState<string | null>(null)
  // Controle de refetch do cardápio: guarda o contexto de headers (tenant|mesa)
  // da última carga bem-sucedida e as cargas em voo, para que o fetchMenu refaça
  // a busca automaticamente quando o contexto anônimo resolver/reescrever os
  // headers x-tenant/x-mesa — sem duplicar a carga na mesma montagem.
  const ultimoMenuOkRef = React.useRef<string | null>(null)
  const menusEmVooRef = React.useRef<Set<string>>(new Set())
  const [selectedCategory, setSelectedCategory] = useState<string>('Todas')
  const [searchQuery, setSearchQuery] = useState('')
  // Categorias ativas do tenant (tabela categorias): definem a ORDEM do cardápio
  // e a lista de pílulas; vazio ⇒ fallback pela categoria textual do produto.
  const [categoriasBanco, setCategoriasBanco] = useState<CategoriaBanco[]>([])

  // Cart
  const [cart, setCart] = useState<CartItem[]>([])
  const [cartOpen, setCartOpen] = useState(false)
  const [clientName, setClientName] = useState('')

  // Item customization modal
  const [editingItem, setEditingItem] = useState<{
    product: MenuItem
    quantity: number
    observations: string
  } | null>(null)

  // Status de envio e cobrança simulada
  const [submitting, setSubmitting] = useState(false)
  const [orderSuccess, setOrderSuccess] = useState<{
    comandaId: string
    mesaNumero: number
    total: number
  } | null>(null)

  // Fluxo de cobrança Pix simulada pós pedido
  const [pixModalOpen, setPixModalOpen] = useState(false)
  const [pixStatus, setPixStatus] = useState<'pending' | 'checking' | 'paid'>('pending')

  const [deliveryFee, setDeliveryFee] = useState<number>(7.5)

  // Nome do estabelecimento (tenant) vindo do banco — nunca fixo no código
  const [nomeEstabelecimento, setNomeEstabelecimento] = useState<string>('')

  // Dados Pix do tenant vindos das configurações do banco — nunca fixos no código
  const [pixConfig, setPixConfig] = useState<{
    pixChave?: string
    pixBeneficiarioNome?: string
    pixCidade?: string
  } | null>(null)

  // Tenant do cliente anônimo (resolvido pela mesa da URL via RPC) e mesa corrente
  // para o header x-mesa — os SELECTs diretos do /pedido dependem disso p/ RLS.
  const [tenantIdMesa, setTenantIdMesa] = useState<string | null>(null)
  // Banner de confirmação do estabelecimento (QR novo tem ?t=; placas antigas não)
  const [veioDoQrComTenant, setVeioDoQrComTenant] = useState<boolean>(() => {
    // Aceita o tenant da sessão anônima persistida também (banner não deve
    // sumir quando a navegação interna derruba o ?t= da URL)
    return Boolean(tenantDoContextoAnonimo(searchParams.get('t')))
  })
  const [bannerFechado, setBannerFechado] = useState(false)

  useEffect(() => {
    let ativo = true
    if (!mesaParam || mesaParam <= 0 || isNaN(mesaParam)) {
      definirMesaAnonima(null)
      return
    }
    definirMesaAnonima(mesaParam)
    resolveTenantAnonimo(mesaParam, tenantParam).then(async (tenantId) => {
      if (!ativo) return
      if (tenantId) {
        setTenantIdMesa(tenantId)
        // Header x-tenant: as políticas anon de configuracoes_bar/mesas casam
        // tenant + mesa (novo QR) — sem ele o SELECT anon pode voltar vazio.
        registrarTenantResolvido(tenantId)
        // Vazamento 3 (v0.0.99): o atendimento local nunca é resolvido apenas
        // pelo número da mesa — a chave legada (sem tenant) só entra em cena
        // na migração ÚNICA, com prova ao vivo no banco de que a comanda existe
        // SOB ESTE tenant e nesta mesa; caso contrário é descartada sem uso.
        const migrado = await migrarAtendimentoLegado(tenantId, mesaParam)
        if (!ativo) return
        setAtendimentoAtivo(migrado || AtendimentoStorage.get(tenantId, mesaParam))
        setActiveComandaId(AtendimentoStorage.getComandaIdForMesa(tenantId, mesaParam))
      } else {
        // Não resolveu (mesa ambígua entre tenants ou RPC indisponível): sem
        // tenant não há leitura anônima válida — encerra os loaders para não
        // prender a tela em "Carregando" para sempre.
        setLoadingMesas(false)
        setLoading(false)
      }
    })
    return () => {
      ativo = false
      // Saiu do /pedido: não envia mais os headers x-mesa/x-tenant em nenhuma requisição
      limparHeadersAnonimos()
    }
  }, [mesaParam, tenantParam])

  useEffect(() => {
    let ativo = true
    // CORREÇÃO DA CORRIDA: aguarda a resolução do tenant ANTES do fetch — sem o
    // header x-tenant/x-mesa ativo a política anon devolve vazio. O tenant do
    // contexto (URL ou sessão) já entra como dica em resolveTenantAnonimo.
    const carregar = async () => {
      if (mesaParam > 0) {
        const tenantId = await resolveTenantAnonimo(mesaParam, tenantParam)
        if (!ativo) return
        if (tenantId) {
          registrarTenantResolvido(tenantId)
        }
      }
      // Anon no /pedido: envia o header x-mesa para a RLS resolver o tenant correto
      BarService.fetchConfiguracoes({ mesaAnonima: mesaParam > 0 ? mesaParam : null })
        .then((s) => {
          if (ativo) {
            setPixConfig({
              pixChave: s.pixChave,
              pixBeneficiarioNome: s.pixBeneficiarioNome,
              pixCidade: s.pixCidade,
            })
          }
        })
        .catch((e) => console.warn('Não foi possível carregar dados Pix do estabelecimento:', e))
    }
    carregar()
    return () => {
      ativo = false
    }
  }, [mesaParam, tenantParam])

  // VAZAMENTO 2 (passo 3): sem ?t= na URL, a sessão persistida só vale se o
  // banco confirmar (mesma regra do AnonSessionBoot). 'invalida' → descarta o
  // contexto e mostra a tela de leitura do QR; 'sem_sessao' e 'valida' seguem o
  // fluxo atual sem alteração.
  const tParamUrl = searchParams.get('t')
  useEffect(() => {
    if (tParamUrl) {
      // Veio QR novo com ?t=: a sessão é gravada pelo AnonSessionBoot — não há
      // o que validar aqui e um estado anterior de "inválida" deixa de valer.
      setSessaoAnonimaInvalida(false)
      return
    }
    const sessao = lerSessaoAnonima()
    if (!sessao) return
    let cancelado = false
    validarSessaoAnonimaContraBanco(sessao).then((validacao) => {
      if (cancelado) return
      if (validacao.status === 'invalida') {
        descartarContextoAnonimoInvalido()
        setSessaoAnonimaInvalida(true)
      }
    })
    return () => {
      cancelado = true
    }
  }, [tParamUrl])

  // Payload Pix (BR Code) gerado só com dados do tenant; null quando não configurado
  let pixPayload: string | null = null
  if (orderSuccess && isPixConfigured(pixConfig ?? undefined)) {
    try {
      pixPayload = generatePixBRCode({
        pixKey: pixConfig?.pixChave || '',
        merchantName: pixConfig?.pixBeneficiarioNome || '',
        merchantCity: pixConfig?.pixCidade || '',
        amount: orderSuccess.total,
      })
    } catch (e) {
      console.warn('Payload Pix inválido:', e)
      pixPayload = null
    }
  }

  // Acompanhamento do status do pedido em tempo real
  const [trackedItems, setTrackedItems] = useState<TrackedOrderItem[]>([])
  const [activeComandaId, setActiveComandaId] = useState<string>(() => {
    // Init síncrono: sem tenant resolvido ainda (RPC é async) — sem leitura de
    // chave legada (vazamento 3, v0.0.99): sem tenant não há valor a exibir.
    // Atualizado quando o RPC resolve o tenant (useEffect acima).
    return ''
  })
  const [trackingLoading, setTrackingLoading] = useState(false)
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem('rachide_bar_client_sound')
    return saved !== null ? saved === 'true' : true
  })

  // Estado da sessão local ativa de atendimento
  const [atendimentoAtivo, setAtendimentoAtivo] = useState<AtendimentoAtivoLocal | null>(() => {
    // Init síncrono sem tenant: NÃO lê nada (a chave legada sem tenant nunca é
    // consultada — vazamento 3, v0.0.99); reavaliado quando o RPC resolve o
    // tenant da mesa (migração única incluída).
    return null
  })

  // Modal de confirmação ao sair da tela da mesa (voltar para o início)
  const [modalConfirmarSaidaOpen, setModalConfirmarSaidaOpen] = useState(false)

  // Identificação do cliente na abertura da mesa por QR (correção da regressão
  // da v0.0.90): sem nome conhecido, a mesa abre com o modal do nome — nunca
  // volta para a tela "Leia o QR Code da mesa" enquanto a URL tem a mesa.
  const [modalNomeOpen, setModalNomeOpen] = useState(false)
  const [nomeClienteInput, setNomeClienteInput] = useState('')
  const [salvandoNomeCliente, setSalvandoNomeCliente] = useState(false)

  // Rede de segurança da abertura da mesa (a tela NUNCA fica vazia/preta):
  // se em ~8s nenhuma condição da abertura resolveu (spinner, aviso de
  // contexto, erro de mesa bloqueada ou modal do nome), entra a tela "Não foi
  // possível abrir a mesa" com Recarregar / Escanear outro QR Code.
  const [tempoAberturaEsgotado, setTempoAberturaEsgotado] = useState(false)
  const [aberturaRetryCount, setAberturaRetryCount] = useState(0)
  // Mensagem do erro REAL da última verificação de disponibilidade (leitura de
  // mesas): exibida na tela de timeout em vez do genérico "verifique sua
  // conexão" — limpa quando uma verificação volta a ter sucesso.
  const [erroVerificacaoMesa, setErroVerificacaoMesa] = useState<string | null>(null)

  // Estado do fluxo Pedir a Conta
  const [detalhesConta, setDetalhesConta] = useState<DetalhesContaMesa | null>(null)
  const [loadingDetalhesConta, setLoadingDetalhesConta] = useState(false)
  const [submittingConta, setSubmittingConta] = useState(false)

  // Estado REAL do atendimento: o cardápio só existe depois que a comanda
  // nasce (RPC iniciar_atendimento_online na confirmação do nome) OU já havia
  // atendimento com nome salvo no AtendimentoStorage. Enquanto não há comanda,
  // o /pedido com mesa na URL renderiza APENAS o modal bloqueante do nome.
  const atendimentoIniciado = Boolean(atendimentoAtivo?.comandaId && atendimentoAtivo?.clienteNome)

  // Aviso persistente de falha de contexto anônimo (CONTEXTO_NAO_RESOLVIDO /
  // ESTABELECIMENTO_DIFERENTE). O polling de 4s chama as RPCs de leitura em
  // ciclo: o aviso fica fixo enquanto o contexto não resolve (não pisca a cada
  // 4s) e é limpo quando a RPC volta a responder com dados.
  const [avisoContexto, setAvisoContexto] = useState<string | null>(null)

  // VAZAMENTO 2 (passo 3): sessão anônima persistida que o banco REJEITOU
  // (validarSessaoAnonimaContraBanco = 'invalida'). Nesse caso o contexto já foi
  // descartado e a mesa NÃO abre: a tela é "Leia o QR Code da mesa".
  const [sessaoAnonimaInvalida, setSessaoAnonimaInvalida] = useState(false)

  // Controle de refetch da verificação de disponibilidade (mesma mecânica do
  // cardápio): guarda o contexto de headers (tenant|mesa) da última leitura de
  // mesas bem-sucedida e as verificações em voo — permite refazer a verificação
  // automaticamente quando o contexto anônimo resolver/reescrever os headers
  // x-tenant/x-mesa (gatilho do fetchMenu) e deduplica chamadas paralelas.
  const ultimoMesasOkRef = React.useRef<string | null>(null)
  const mesasEmVooRef = React.useRef<Set<string>>(new Set())

  // Estado de fechamento final da comanda
  const isMesaFechada =
    !isDelivery &&
    mesaNum > 0 &&
    (detalhesConta?.statusConta === 'fechada' || detalhesConta?.statusMesa === 'Fechada')

  const isContaAtiva =
    !isMesaFechada &&
    (detalhesConta?.statusConta === 'solicitada' ||
      detalhesConta?.statusConta === 'autorizada' ||
      detalhesConta?.statusConta === 'em_processamento_pix')

  // Nome do cliente já conhecido SOMENTE pelo atendimento LOCAL deste aparelho
  // (AtendimentoStorage). O clienteNome vindo do banco (detalhesConta) descreve
  // a comanda da MESA — num segundo celular que escaneou o QR de uma mesa já
  // ocupada ele existe sem atendimento local e NÃO pode suprimir o modal de
  // identificação nem marcar este cliente como "conhecido" (bug da tela preta).
  const clienteNomeConhecido = Boolean(atendimentoAtivo?.clienteNome)
  const mesaNoBanco = mesasBanco.find((m) => m.numero === mesaNum)
  const mesaDisponivelParaAbrir = !loadingMesas && (!mesaNoBanco || mesaNoBanco.status === 'Livre')

  // Abre o modal de identificação na abertura por QR (mesa válida na URL, sem
  // atendimento iniciado e sem bloqueio). Nunca durante o carregamento nem
  // quando o banco já respondeu que a mesa está ocupada por outro
  // cliente/aparelho.
  useEffect(() => {
    if (
      mesaNum > 0 &&
      !isMesaFechada &&
      !atendimentoIniciado &&
      !clienteNomeConhecido &&
      !mesaBlockedError &&
      !avisoContexto &&
      mesaDisponivelParaAbrir
    ) {
      setModalNomeOpen(true)
    }
    if (atendimentoIniciado || clienteNomeConhecido) {
      setModalNomeOpen(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    mesaNum,
    clienteNomeConhecido,
    mesaBlockedError,
    avisoContexto,
    mesaDisponivelParaAbrir,
    isMesaFechada,
  ])

  // Rede de segurança ~8s da abertura da mesa: se nada resolveu (modal aberto,
  // aviso de contexto, mesa bloqueada — a tela de fallback só entra quando
  // nenhuma delas está visível), mostra "Não foi possível abrir a mesa".
  // aberturaRetryCount rearma o timer no "Tentar novamente" do aviso.
  useEffect(() => {
    if (mesaNum <= 0) {
      setTempoAberturaEsgotado(false)
      return
    }
    setTempoAberturaEsgotado(false)
    const timer = window.setTimeout(() => setTempoAberturaEsgotado(true), 8000)
    return () => window.clearTimeout(timer)
  }, [mesaNum, aberturaRetryCount])

  const toggleSound = () => {
    setSoundEnabled((prev) => {
      const next = !prev
      localStorage.setItem('rachide_bar_client_sound', String(next))
      if (next) {
        SoundEffects.playSuccessAlert()
      }
      return next
    })
  }

  // Ícone e estilo de placeholder por categoria para itens sem foto
  const renderCategoryPlaceholder = (category: string) => {
    switch (category) {
      case 'Cervejas':
        return (
          <div className="w-full h-full bg-gradient-to-br from-amber-950/40 via-stone-900 to-amber-900/20 flex flex-col items-center justify-center text-amber-500/70 border-b border-[#44403C]/40">
            <Beer className="w-10 h-10 stroke-[1.5]" />
            <span className="text-[10px] font-bold text-amber-400/60 uppercase tracking-widest mt-1.5">
              Cerveja Gelada
            </span>
          </div>
        )
      case 'Drinks':
        return (
          <div className="w-full h-full bg-gradient-to-br from-purple-950/40 via-stone-900 to-pink-900/20 flex flex-col items-center justify-center text-purple-400/70 border-b border-[#44403C]/40">
            <Wine className="w-10 h-10 stroke-[1.5]" />
            <span className="text-[10px] font-bold text-purple-300/60 uppercase tracking-widest mt-1.5">
              Coquetelaria
            </span>
          </div>
        )
      case 'Destilados':
        return (
          <div className="w-full h-full bg-gradient-to-br from-amber-950/50 via-stone-900 to-stone-900 flex flex-col items-center justify-center text-amber-600/70 border-b border-[#44403C]/40">
            <Wine className="w-10 h-10 stroke-[1.5]" />
            <span className="text-[10px] font-bold text-amber-500/60 uppercase tracking-widest mt-1.5">
              Destilados
            </span>
          </div>
        )
      case 'Petiscos':
        return (
          <div className="w-full h-full bg-gradient-to-br from-orange-950/40 via-stone-900 to-amber-950/30 flex flex-col items-center justify-center text-orange-500/70 border-b border-[#44403C]/40">
            <Utensils className="w-10 h-10 stroke-[1.5]" />
            <span className="text-[10px] font-bold text-orange-400/60 uppercase tracking-widest mt-1.5">
              Petisco da Casa
            </span>
          </div>
        )
      case 'Porções':
        return (
          <div className="w-full h-full bg-gradient-to-br from-red-950/40 via-stone-900 to-orange-950/30 flex flex-col items-center justify-center text-red-500/70 border-b border-[#44403C]/40">
            <Flame className="w-10 h-10 stroke-[1.5]" />
            <span className="text-[10px] font-bold text-red-400/60 uppercase tracking-widest mt-1.5">
              Porção Quente
            </span>
          </div>
        )
      case 'Refrigerantes':
        return (
          <div className="w-full h-full bg-gradient-to-br from-blue-950/40 via-stone-900 to-cyan-950/30 flex flex-col items-center justify-center text-blue-400/70 border-b border-[#44403C]/40">
            <GlassWater className="w-10 h-10 stroke-[1.5]" />
            <span className="text-[10px] font-bold text-blue-300/60 uppercase tracking-widest mt-1.5">
              Sem Álcool
            </span>
          </div>
        )
      default:
        return (
          <div className="w-full h-full bg-gradient-to-br from-stone-800 via-stone-900 to-stone-950 flex flex-col items-center justify-center text-stone-500 border-b border-[#44403C]/40">
            <UtensilsCrossed className="w-10 h-10 stroke-[1.5]" />
            <span className="text-[10px] font-bold text-stone-400 uppercase tracking-widest mt-1.5">
              Cardápio
            </span>
          </div>
        )
    }
  }

  // Carrega lista de mesas do banco para validação de disponibilidade. É a
  // VERIFICAÇÃO DA ABERTURA POR QR: quem depende dela é o modal do nome
  // (mesaDisponivelParaAbrir). Bug da v0.0.95: a primeira execução saía cedo
  // (tenantIdMesa ainda null) ou falhava em silêncio — o erro era engolido e o
  // timeout de 8s derrubava o cliente na tela "Não foi possível abrir a mesa"
  // sem nenhuma nova tentativa. Agora: (a) aguarda a resolução do tenant antes
  // do SELECT (mesma mecânica do fetchMenu do cardápio); (b) re-tenta
  // automaticamente quando o contexto anônimo resolver/reescrever os headers
  // (mesmo gatilho do cardápio) e em falha de rede (2 tentativas extras com
  // pequeno atraso); (c) guarda o sucesso por contexto de headers, para refazer
  // uma única vez quando o tenant resolver DEPOIS da primeira carga.
  const fetchMesas = React.useCallback(
    async ({ silencioso = false } = {}): Promise<boolean> => {
      // Dedup: a mesma verificação não roda duas vezes em paralelo (o gatilho
      // do contexto e o "Recarregar" da tela de timeout podem disparar juntos).
      const chaveVoo = `mesas::${mesaParam}::${tenantParam || ''}`
      if (mesasEmVooRef.current.has(chaveVoo)) return false
      mesasEmVooRef.current.add(chaveVoo)
      try {
        // CORREÇÃO DA CORRIDA: aguarda a resolução do tenant ANTES do SELECT —
        // sem o header x-tenant/x-mesa ativo a política anon devolve vazio e a
        // verificação terminaria sem informação (como na v0.0.95).
        if (mesaParam > 0 && !tenantParam) {
          const tenantId = await resolveTenantAnonimo(mesaParam, null)
          if (tenantId) {
            registrarTenantResolvido(tenantId)
            setTenantIdMesa(tenantId)
          }
        }
        if (!silencioso) setLoadingMesas(true)
        // RETENTATIVA AUTOMÁTICA (2 tentativas extras com pequeno atraso): rede
        // instável / RPC indisponível no primeiro instante não derruba mais a
        // abertura direto no timeout de 8s.
        const MAX_TENTATIVAS = 3
        let data: any[] | null = null
        let erroFinal: string | null = null
        for (let tentativa = 0; tentativa < MAX_TENTATIVAS; tentativa++) {
          if (tentativa > 0) {
            await new Promise((r) => window.setTimeout(r, 700 * tentativa))
          }
          const { data: rows, error } = await (supabase as any)
            .from('mesas')
            .select('*')
            .order('numero', { ascending: true })
          if (!error && rows) {
            data = rows
            break
          }
          erroFinal = error?.message || null
          console.warn(
            `Leitura de mesas falhou (tentativa ${tentativa + 1}/${MAX_TENTATIVAS}):`,
            error?.message || error,
          )
        }
        if (!data) {
          // Todas as tentativas falharam: o erro deixa de ser engolido —
          // guarda a mensagem REAL do erro (exibida na tela de timeout em vez
          // do genérico "verifique sua conexão") e re-renderiza a tela de
          // verificação com o cronômetro rearmado (mesmo efeito do "Tentar
          // novamente"), dando às retentativas automáticas a chance de resolver
          // dentro dos 8s.
          setErroVerificacaoMesa(
            erroFinal || 'A leitura das mesas não retornou dados (resposta vazia do servidor).',
          )
          setAberturaRetryCount((c) => c + 1)
          console.warn('Verificação de disponibilidade: mesas não carregaram.', erroFinal)
          return false
        }
        setErroVerificacaoMesa(null)
        const mappedMesas: TableRecord[] = data.map((m: any) => ({
          id: m.id,
          numero: m.numero,
          status: m.status,
          capacidade: m.capacidade,
          createdAt: m.created_at,
          updatedAt: m.updated_at,
        }))
        setMesasBanco(mappedMesas)

        // Se uma mesa veio na URL (ex: /pedido/4), validar se ela está disponível ou se houve transferência
        if (mesaParam > 0) {
          const currentMesa = mappedMesas.find((m) => m.numero === mesaParam)
          const storedAtendimento = AtendimentoStorage.get(tenantIdMesa, mesaParam)
          // "Minha mesa" exige atendimento local COM nome (comanda confirmada
          // por este aparelho). Registro sem clienteNome é resíduo do fallback
          // cmd-XX do AtendimentoStorage e NÃO torna a mesa "minha": o bloqueio
          // por status vem da leitura de MESAS, independente de detalhesConta
          // (que pode descrever a comanda de OUTRO aparelho).
          const isMinhaMesa =
            storedAtendimento &&
            storedAtendimento.mesaNumero === mesaParam &&
            Boolean(storedAtendimento.clienteNome)

          // VERIFICAÇÃO DE TRANSFERÊNCIA DE MESA:
          // Se o cliente tinha atendimento nesta mesa, mas a mesa no banco virou 'Livre',
          // verificar se o atendimento/comanda foi transferido pela equipe para outra mesa!
          if (isMinhaMesa && currentMesa && currentMesa.status === 'Livre') {
            try {
              // Verifica se a comanda antiga existe e foi movida para outra mesa ou se o cliente agora está em outra comanda
              const { data: cmdTransferida } = await (supabase as any)
                .from('comandas')
                .select('id, mesa_numero, cliente_nome, status')
                .eq('cliente_nome', storedAtendimento.clienteNome)
                .neq('status', 'Livre')
                .order('updated_at', { ascending: false })
                .limit(1)
                .maybeSingle()

              if (cmdTransferida && cmdTransferida.mesa_numero !== mesaParam) {
                // Guarda de loop (Etapa B): todo redirect automático do fluxo
                // anônimo passa pela guarda central — transferência de mesa é um
                // evento raro (ação do Caixa/Garçom), então na prática o 1º
                // redirect sempre é aprovado; se algum mecanismo tentar repetir
                // em janela curta, a guarda aborta e o cliente vê o estado
                // estático em vez de piscar.
                if (!registrarRedirectAnonimo(`/pedido/${cmdTransferida.mesa_numero}`)) {
                  return
                }
                // A equipe transferiu a mesa do cliente! Atualiza o armazenamento local para a nova mesa
                AtendimentoStorage.set(tenantIdMesa, {
                  mesaNumero: cmdTransferida.mesa_numero,
                  comandaId: cmdTransferida.id,
                  clienteNome: storedAtendimento.clienteNome,
                })
                setAtendimentoAtivo(
                  AtendimentoStorage.get(tenantIdMesa, cmdTransferida.mesa_numero),
                )
                setMesaNum(cmdTransferida.mesa_numero)
                setActiveComandaId(cmdTransferida.id)
                navigate(`/pedido/${cmdTransferida.mesa_numero}`, { replace: true })
                toast({
                  title: `Atendimento transferido para a Mesa ${cmdTransferida.mesa_numero}!`,
                  description: 'A equipe do bar moveu sua comanda e consumo para esta nova mesa.',
                })
                return
              }
              // Comanda encerrada/liberada (resposta CLARA do banco): limpa o
              // atendimento local, mas SEM reescrever a URL e SEM zerar mesaNum
              // (regressão da v0.0.90: zerar aqui derrubava a abertura por QR na
              // tela "Leia o QR Code da mesa" mesmo com ?mesa= na URL). Com o
              // atendimento local limpo, o modal do nome do cliente reabre a
              // mesa (RPC iniciar_atendimento_online).
              AtendimentoStorage.clear(tenantIdMesa, mesaParam)
              setAtendimentoAtivo(null)
              setDetalhesConta(null)
              setTrackedItems([])
              setActiveComandaId('')
              return
            } catch (syncErr) {
              console.warn('Erro ao verificar possível transferência de mesa:', syncErr)
            }
          }

          // Se a mesa estiver ocupada por OUTRO cliente/aparelho, bloqueia
          if (currentMesa && currentMesa.status !== 'Livre' && !isMinhaMesa) {
            const motivo =
              currentMesa.status === 'Ocupada'
                ? 'já está ocupada'
                : currentMesa.status === 'Aguardando Pagamento'
                  ? 'está em fechamento de conta'
                  : 'está fechada'

            setMesaBlockedError(
              `A Mesa ${mesaParam} não está disponível (${motivo}). Por favor, escolha uma mesa desocupada ou solicite auxílio ao garçom.`,
            )
            // ETAPA A: sem descarte automático (mesaNum -> 0) aqui. A mesa
            // bloqueada continua visível com o erro; sair é decisão do cliente.
          } else if (isMinhaMesa) {
            // Mesa é do cliente: garante que erros anteriores sejam limpos e o atendimento mantido
            setMesaBlockedError(null)
          }
          // ETAPA A: o antigo "mesa Livre sem atendimento prévio -> setMesaNum(0)"
          // foi REMOVIDO — era o descarte automático que reabria o seletor em
          // ciclo ao escanear o QR. O fluxo de nome do cliente continua sendo
          // garantido pelo modal de identificação e pela RPC
          // iniciar_atendimento_online.
          // Obs.: a validação de disponibilidade da mesa Livre também roda no
          // MesaSelector.attemptSelect (com erro local), então um QR para mesa
          // ocupada por outros continua com resposta clara em vez de descarte.
        }
        // Sucesso: marca o contexto de headers que produziu esta leitura — é o
        // que permite detectar "o contexto resolveu DEPOIS" e refazer uma vez
        // (mesmo padrão do ultimoMenuOkRef do cardápio).
        ultimoMesasOkRef.current = `${tenantIdMesa || tenantParam || ''}|${mesaParam}`
        return true
      } catch (err) {
        // Exceção inesperada: erro deixa de ser engolido — guarda a mensagem
        // real para a tela de timeout, rearma o cronômetro da abertura e
        // devolve false para o chamador (Recarregar/retentativa).
        const msgExcecao = err instanceof Error ? err.message : String(err)
        setErroVerificacaoMesa(msgExcecao || 'Erro inesperado na verificação de disponibilidade.')
        console.warn('Erro ao carregar mesas:', err)
        setAberturaRetryCount((c) => c + 1)
        return false
      } finally {
        mesasEmVooRef.current.delete(chaveVoo)
        setLoadingMesas(false)
      }
    },
    // tenantIdMesa nas deps: o storage do atendimento é lido/gravado por tenant
    [mesaParam, navigate, toast, tenantIdMesa, tenantParam],
  )

  useEffect(() => {
    fetchMesas()
  }, [fetchMesas])

  // RETENTATIVA AUTOMÁTICA DA VERIFICAÇÃO: quando o contexto anônimo
  // resolver/reescrever os headers (tenantIdMesa muda de null → uuid, mesmo
  // gatilho do refetch do cardápio) e a última leitura de mesas não tiver
  // corrido com ESTE contexto, refaz a verificação uma vez em silêncio — é o
  // caso da 1ª execução que saiu antes dos headers x-tenant/x-mesa registrarem.
  useEffect(() => {
    const contextoAtual = `${tenantIdMesa || tenantParam || ''}|${mesaParam}`
    if (mesaParam > 0 && ultimoMesasOkRef.current !== contextoAtual && !loadingMesas) {
      fetchMesas({ silencioso: true })
    }
    // Dispara exatamente quando o tenant resolve (estado muda) ou a mesa muda.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantIdMesa, mesaParam, tenantParam])

  // Ouvir alterações de status de mesas em tempo real (caso uma mesa seja liberada ou ocupada)
  useEffect(() => {
    const channel = supabase
      .channel('pedido-mesas-status-sync')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'mesas',
        },
        () => {
          fetchMesas()
        },
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [fetchMesas])

  // Carrega cardápio público ativo do banco e taxa de entrega das configurações
  const fetchMenu = React.useCallback(
    async ({ silencioso = false } = {}) => {
      // Dedup: a mesma busca não roda duas vezes em paralelo (o efeito de retry
      // e o botão "Tentar novamente" podem disparar juntos).
      const chaveVoo = `menu::${mesaParam}::${tenantParam || ''}`
      if (menusEmVooRef.current.has(chaveVoo)) return
      menusEmVooRef.current.add(chaveVoo)
      try {
        if (!silencioso) setLoading(true)
        // CORREÇÃO DA CORRIDA: aguarda a resolução do tenant ANTES de qualquer
        // fetch — a política anônima de produtos exige o header x-tenant/x-mesa
        // (registrado no wrapper de globalThis.fetch), que só existe depois que
        // resolveTenantAnonimo conclui. Se o tenant resolver depois, a busca
        // disparada aqui já sai com o header ativo.
        if (mesaParam > 0) {
          // Usa o valor RETORNADO pela resolução (não o estado React, ainda null na 1ª execução)
          const tenantId = await resolveTenantAnonimo(mesaParam, tenantParam)
          // Registra mesa + tenant na sessão global ANTES de qualquer SELECT
          // (fonte única: sessaoAnonima.ts)
          definirMesaAnonima(mesaParam)
          registrarTenantResolvido(tenantId)
          if (tenantId) setTenantIdMesa(tenantId)
        }
        // Sem contexto anônimo válido (mesa sem tenant resolvido): a política RLS
        // anon de produtos não resolve o tenant e devolve vazio — sai cedo com o
        // banner de erro, para que o cardápio não fique "vazio para sempre".
        if (mesaParam > 0 && !tenantParam && !tenantIdMesa) {
          setErroMenu(
            'Não foi possível confirmar o estabelecimento da sua mesa. Toque em "Tentar novamente" em instantes.',
          )
          return
        }
        // Categorias na MESMA resolução de contexto anônimo (headers x-tenant/
        // x-mesa já registrados acima): ordem do cardápio vem do campo ordem,
        // depois nome. Falha ou vazio ⇒ fallback textual (cód. abaixo).
        const [prodRes, configRes, catsRes] = await Promise.all([
          (supabase as any)
            .from('produtos')
            .select('*')
            .eq('ativo', true)
            .order('categoria', { ascending: true }),
          (supabase as any)
            .from('configuracoes_bar')
            .select('taxa_entrega_delivery, nome_fantasia')
            .eq('id', 'principal')
            .maybeSingle(),
          (supabase as any)
            .from('categorias')
            .select('nome, ordem, ativa')
            .eq('ativa', true)
            .order('ordem', { ascending: true })
            .order('nome', { ascending: true }),
        ])
        if (!catsRes.error && catsRes.data) {
          setCategoriasBanco(catsRes.data as CategoriaBanco[])
        } else {
          setCategoriasBanco([])
        }

        if (configRes.data && configRes.data.taxa_entrega_delivery !== undefined) {
          setDeliveryFee(Number(configRes.data.taxa_entrega_delivery))
        }
        if (configRes.data?.nome_fantasia) {
          setNomeEstabelecimento(configRes.data.nome_fantasia)
        }

        const data = prodRes.data
        const error = prodRes.error

        if (error) {
          // Erro visível na tela (banner + botão), não só console.error
          setErroMenu(error.message || 'Não foi possível carregar o cardápio.')
          return
        }
        if (data) {
          // Ordem do cardápio: posição da categoria (ordem do banco, depois nome);
          // sem categorias cadastradas, mantém a ordenação textual do SELECT.
          const mapped: MenuItem[] = ordenarPorCategoria(
            data.map((p: any) => ({
              id: p.id,
              name: p.nome,
              category: p.categoria as ProductCategory,
              price: Number(p.preco),
              description: p.descricao || '',
              unit: p.unidade,
              stock: Number(p.estoque),
              minStock: Number(p.estoque_minimo),
              areaPreparo: p.area_preparo,
              ativo: p.ativo,
              imageUrl: p.image_url,
            })),
            categoriasBanco,
          )
          setProducts(mapped)
          setErroMenu(null)
          // Sucesso: marca o contexto de headers que produziu este cardápio —
          // é o que permite detectar "o contexto resolveu DEPOIS" e refazer.
          ultimoMenuOkRef.current = `${tenantIdMesa || tenantParam || ''}|${mesaParam}`
        }
      } catch (err: any) {
        console.error('Erro ao carregar cardápio on-line:', err)
        setErroMenu(err?.message || 'Não foi possível carregar o cardápio. Verifique sua conexão.')
      } finally {
        menusEmVooRef.current.delete(chaveVoo)
        setLoading(false)
      }
      // tenantIdMesa entra para o refetch automático disparar quando o tenant
      // resolver DEPOIS da primeira carga (estado muda → efeito abaixo reage).
      // categoriasBanco nas deps: a 1ª carga ordena pelo fallback textual e o
      // refetch (disparado quando ela chega) reordena pela ordem do banco.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    },
    [mesaParam, tenantParam, tenantIdMesa, categoriasBanco],
  )

  useEffect(() => {
    fetchMenu()
    // tenantParam nas deps: a resolução do tenant é awaitada dentro do efeito,
    // garantindo que nenhum SELECT saia antes do header x-tenant/x-mesa ativo.
  }, [fetchMenu])

  // RETENTATIVA AUTOMÁTICA DO CARDÁPIO: quando o contexto anônimo
  // resolver/reescrever os headers (tenantIdMesa muda de null → uuid, mesmo
  // gatilho da sessão restaurada — v0.0.81/0.0.82), e a última carga do
  // cardápio não tiver corrido com ESTE contexto, refaz a busca uma vez. É o
  // caso reportado: a 1ª busca sai antes dos headers registrarem, a tela fica
  // vazia para sempre e o erro era engolido no console.
  useEffect(() => {
    const contextoAtual = `${tenantIdMesa || tenantParam || ''}|${mesaParam}`
    if (products.length === 0 && ultimoMenuOkRef.current !== contextoAtual && !loading) {
      ultimoMenuOkRef.current = contextoAtual
      fetchMenu({ silencioso: true })
    }
    // Dispara exatamente quando o tenant resolve (estado muda) ou a mesa muda.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantIdMesa, mesaParam, tenantParam])

  // Buscar status ao vivo da fila da mesa/comanda
  const fetchOrderStatus = React.useCallback(
    async (silent = false) => {
      if (mesaNum <= 0 && !activeComandaId) return

      if (!silent) setTrackingLoading(true)
      try {
        const { data, error } = await (supabase.rpc as any)('obter_status_pedido_mesa', {
          p_mesa_numero: mesaNum > 0 ? mesaNum : null,
          p_comanda_id: activeComandaId || null,
        })

        if (!error && data) {
          // A RPC (agora jsonb) devolve {itens:[...]} e, em falha de contexto,
          // {itens:[], codigo, mensagem} — exibe aviso em vez de ignorar.
          if (data.codigo) {
            setAvisoContexto(
              data.mensagem ? String(data.mensagem) : CONTEXTO_NAO_RESOLVIDO_MENSAGEM,
            )
            return
          }
          // RPC respondeu com dados: limpa o aviso persistente
          setAvisoContexto(null)
          const rows = Array.isArray(data.itens) ? data.itens : []
          const mapped: TrackedOrderItem[] = rows.map((row: any) => ({
            fila_id: row.fila_id,
            comanda_item_id: row.comanda_item_id,
            comanda_id: row.comanda_id,
            mesa_numero: row.mesa_numero,
            produto_id: row.produto_id,
            nome_produto: row.nome_produto,
            categoria: row.categoria,
            image_url: row.image_url,
            quantidade: Number(row.quantidade || 1),
            observacoes: row.observacoes,
            area_preparo: row.area_preparo,
            status: row.status,
            origem_online: Boolean(row.origem_online),
            created_at: row.created_at,
            updated_at: row.updated_at,
          }))

          setTrackedItems((prev) => {
            // Detectar se algum item acabou de virar "pronto" para disparar bip sonoro
            if (prev.length > 0) {
              const prevReadyIds = new Set(
                prev.filter((p) => p.status === 'pronto').map((p) => p.fila_id),
              )
              const newlyReady = mapped.some(
                (curr) => curr.status === 'pronto' && !prevReadyIds.has(curr.fila_id),
              )

              if (newlyReady) {
                const soundSaved = localStorage.getItem('rachide_bar_client_sound')
                const isSoundOn = soundSaved !== null ? soundSaved === 'true' : true
                if (isSoundOn) {
                  SoundEffects.playOrderAlert()
                }
                toast({
                  title: '🔔 Pedido Pronto!',
                  description:
                    'Um ou mais itens do seu pedido estão prontos — o garçom está levando à sua mesa!',
                })
              }
            }

            return mapped
          })
        }
      } catch (err) {
        console.warn('Erro ao atualizar status do pedido da mesa:', err)
      } finally {
        if (!silent) setTrackingLoading(false)
      }
    },
    [mesaNum, activeComandaId, toast],
  )

  // Carga inicial do status da mesa
  useEffect(() => {
    fetchOrderStatus()
  }, [fetchOrderStatus])

  // Carregar detalhes da conta da mesa (saldo, itens, status da conta)
  const fetchDetalhesConta = React.useCallback(
    async (silent = false) => {
      if (mesaNum <= 0) return
      if (!silent) setLoadingDetalhesConta(true)
      try {
        const dados = await BarService.obterDetalhesContaMesa(mesaNum)
        if (dados.codigo) {
          // Contexto anônimo não resolveu: aviso persistente em vez de congelar
          // o valor parcial silenciosamente (limpo quando a RPC voltar a responder).
          setAvisoContexto(dados.mensagem || CONTEXTO_NAO_RESOLVIDO_MENSAGEM)
          return
        }
        // RPC respondeu com dados: limpa o aviso persistente
        setAvisoContexto(null)
        setDetalhesConta(dados)
      } catch (err) {
        console.warn('Erro ao carregar detalhes da conta da mesa:', err)
      } finally {
        if (!silent) setLoadingDetalhesConta(false)
      }
    },
    [mesaNum],
  )

  useEffect(() => {
    if (mesaNum > 0) {
      fetchDetalhesConta()
    }
  }, [mesaNum, fetchDetalhesConta])

  // Supabase Realtime Subscription + Polling de fallback (4s)
  useEffect(() => {
    if (mesaNum <= 0 && !activeComandaId) return

    // 1. Canal Realtime Supabase ouvindo mudanças em fila_cozinha, comandas e comanda_itens
    const channel = supabase
      .channel(`pedido-tracking-mesa-${mesaNum || 'delivery'}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'fila_cozinha',
        },
        () => {
          // Atualiza na hora que qualquer status da cozinha mudar
          fetchOrderStatus(true)
        },
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'comandas',
        },
        () => {
          // Atualiza dados da conta e fechamento em tempo real
          fetchDetalhesConta(true)
        },
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'comanda_itens',
        },
        () => {
          // Atualiza totalização parcial e itens da comanda imediatamente a cada item adicionado/removido
          fetchDetalhesConta(true)
          fetchOrderStatus(true)
        },
      )
      .subscribe()

    // 2. Polling curto de segurança (4s) para garantir sincronia mesmo se realtime oscilar
    const interval = setInterval(() => {
      fetchOrderStatus(true)
      fetchDetalhesConta(true)
    }, 4000)

    return () => {
      supabase.removeChannel(channel)
      clearInterval(interval)
    }
  }, [mesaNum, activeComandaId, fetchOrderStatus, fetchDetalhesConta])

  // Ação de solicitar a conta da mesa com opção de NFC-e
  const handlePedirConta = async (forma: PaymentMethod, desejaNfce: boolean) => {
    if (mesaNum <= 0) return
    setSubmittingConta(true)
    try {
      const res = await BarService.solicitarContaMesa(mesaNum, forma, desejaNfce)
      if (res.codigo === CONTEXTO_NAO_RESOLVIDO) {
        toast({
          variant: 'destructive',
          title: 'Não foi possível identificar o estabelecimento',
          description: CONTEXTO_NAO_RESOLVIDO_MENSAGEM,
        })
        setSubmittingConta(false)
        return
      }
      if (res.sucesso) {
        toast({
          title: 'Conta solicitada com sucesso!',
          description: `O Caixa já foi avisado sobre a Mesa ${mesaNum} (${forma})${
            desejaNfce ? ' • NFC-e solicitada' : ''
          }.`,
        })
        SoundEffects.playOrderAlert()
        await fetchDetalhesConta(true)
      } else {
        toast({
          variant: 'destructive',
          title: 'Não foi possível solicitar a conta',
          description: res.mensagem || 'Tente novamente.',
        })
      }
    } catch (err: any) {
      console.error('Erro ao pedir conta:', err)
      toast({
        variant: 'destructive',
        title: 'Erro ao solicitar conta',
        description: err.message || 'Falha na comunicação com o servidor.',
      })
    } finally {
      setSubmittingConta(false)
    }
  }

  // Novo atendimento pós-fechamento (limpa comanda antiga do storage e leva à tela do QR Code)
  const handleIniciarNovoAtendimentoPosFechamento = () => {
    AtendimentoStorage.clear(tenantIdMesa, mesaNum)
    try {
      localStorage.removeItem(`rachide_cart_mesa_${mesaNum}`)
      // A chave legada rachide_active_cmd_mesa_X é removida pelo próprio
      // AtendimentoStorage.clear (vazamento 3, v0.0.99)
    } catch {
      /* ignore */
    }
    setCart([])
    setDetalhesConta(null)
    setTrackedItems([])
    setActiveComandaId('')
    setAtendimentoAtivo(null)
    // Mesma regra da saída da mesa: a sessão (t, mesa) persistida precisa sair,
    // senão o AnonSessionBoot restaura o contexto e reabre a comanda fechada.
    limparSessaoAnonima()
    definirMesaAnonima(null)
    setMesaNum(0)
    navigate('/pedido', { replace: true })
    toast({
      title: 'Atendimento anterior finalizado',
      description: 'Para iniciar um novo atendimento, escaneie o QR Code da mesa em que você está.',
    })
  }

  // Categorias do cardápio: as ativas do tenant (ordem do banco, depois nome)
  // que TÊM produtos — categoria sem produto não aparece no /pedido. Sem
  // categorias cadastradas (banco vazio/erro), fallback: as textuais únicas.
  const categories = useMemo(() => {
    const nomes =
      categoriasBanco.length > 0
        ? categoriasBanco.map((c) => c.nome)
        : Array.from(new Set(products.map((p) => p.category)))
    return ['Todas', ...nomes.filter((cat) => products.some((p) => p.category === cat))]
  }, [categoriasBanco, products])

  // Filtra produtos por busca e categoria (a ordem já vem do fetchMenu)
  const filteredProducts = products.filter((p) => {
    const matchesCategory = selectedCategory === 'Todas' || p.category === selectedCategory
    const matchesSearch =
      p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.description.toLowerCase().includes(searchQuery.toLowerCase())
    return matchesCategory && matchesSearch
  })

  // Totais do carrinho
  const cartSubtotal = cart.reduce((acc, item) => acc + item.product.price * item.quantity, 0)
  const effectiveDeliveryFee = isDelivery ? deliveryFee : 0
  const cartTotal = cartSubtotal + effectiveDeliveryFee
  const cartCount = cart.reduce((acc, item) => acc + item.quantity, 0)

  // Adicionar item direto ou abrir personalização
  const handleOpenItem = (prod: MenuItem) => {
    setEditingItem({
      product: prod,
      quantity: 1,
      observations: '',
    })
  }

  const handleConfirmAddToCart = () => {
    if (!editingItem) return
    const { product, quantity, observations } = editingItem

    setCart((prev) => {
      // Checa se o mesmo item já está no carrinho com mesma observação
      const idx = prev.findIndex(
        (ci) => ci.product.id === product.id && ci.observations === observations,
      )
      if (idx > -1) {
        const updated = [...prev]
        updated[idx].quantity += quantity
        return updated
      }
      return [...prev, { product, quantity, observations }]
    })

    toast({
      title: `${quantity}x ${product.name} adicionado`,
      description: 'Item no carrinho. Você pode enviar para a cozinha quando quiser!',
    })
    setEditingItem(null)
  }

  const handleRemoveFromCart = (index: number) => {
    setCart((prev) => prev.filter((_, i) => i !== index))
  }

  const handleUpdateCartQuantity = (index: number, delta: number) => {
    setCart((prev) => {
      const updated = [...prev]
      const newQty = updated[index].quantity + delta
      if (newQty <= 0) {
        return prev.filter((_, i) => i !== index)
      }
      updated[index].quantity = newQty
      return updated
    })
  }

  // Persistência do carrinho em localStorage vinculado à mesa para manter intacto ao sair/voltar
  useEffect(() => {
    if (mesaNum > 0) {
      try {
        const key = `rachide_cart_mesa_${mesaNum}`
        const saved = localStorage.getItem(key)
        if (saved) {
          const parsed = JSON.parse(saved)
          if (Array.isArray(parsed) && parsed.length > 0 && cart.length === 0) {
            setCart(parsed)
          }
        }
      } catch (err) {
        console.warn('Erro ao carregar carrinho salvo da mesa:', err)
      }
    }
  }, [mesaNum])

  useEffect(() => {
    if (mesaNum > 0) {
      try {
        const key = `rachide_cart_mesa_${mesaNum}`
        if (cart.length > 0) {
          localStorage.setItem(key, JSON.stringify(cart))
        } else {
          localStorage.removeItem(key)
        }
      } catch (err) {
        console.warn('Erro ao salvar carrinho no localStorage:', err)
      }
    }
  }, [cart, mesaNum])

  // Persiste atendimento localmente — APENAS quando a comanda já existe
  // (atendimento iniciado). Antes disso, gravar um registro aqui criaria um
  // "falso iniciado": o cardápio apareceria sem comanda no banco (o bug do
  // modal fechável). A gravação real acontece na confirmação do nome
  // (handleConfirmarNomeCliente, via RPC iniciar_atendimento_online).
  useEffect(() => {
    if (mesaNum > 0 && activeComandaId) {
      const currentStored = AtendimentoStorage.get(tenantIdMesa, mesaNum)
      if (!currentStored?.clienteNome) {
        AtendimentoStorage.set(tenantIdMesa, {
          mesaNumero: mesaNum,
          comandaId: activeComandaId,
          clienteNome: isDelivery ? clientName || undefined : undefined,
        })
        setAtendimentoAtivo(AtendimentoStorage.get(tenantIdMesa, mesaNum))
      }
    }
  }, [mesaNum, activeComandaId, clientName, isDelivery, tenantIdMesa])

  // Interceptar botão Voltar do navegador via popstate quando estiver dentro de uma mesa ativa
  useEffect(() => {
    if (mesaNum <= 0) return

    // Adiciona uma entrada extra no histórico para interceptar o primeiro clique de "Voltar"
    const currentState = window.history.state || {}
    if (!currentState.inMesa) {
      window.history.pushState({ inMesa: true, mesaNum }, '', window.location.href)
    }

    const handlePopState = (e: PopStateEvent) => {
      // Se o cliente tentar voltar e estiver em uma mesa ativa, interrompe e abre confirmação
      // ETAPA A: sem setMesaNum(0) automático no popstate — a saída da mesa só
      // acontece no "Confirmar saída" do modal (executarSaidaMesa, ação do cliente).
      window.history.pushState({ inMesa: true, mesaNum }, '', window.location.href)
      setModalConfirmarSaidaOpen(true)
    }

    window.addEventListener('popstate', handlePopState)

    return () => {
      window.removeEventListener('popstate', handlePopState)
    }
  }, [mesaNum])

  // Executa a saída da tela da mesa de forma segura (preservando o atendimento no localStorage)
  const executarSaidaMesa = () => {
    setModalConfirmarSaidaOpen(false)
    setMesaBlockedError(null)
    // Limpa a sessão anônima persistida: sem isso o AnonSessionBoot (que
    // restaura a sessão quando /pedido chega sem search) devolveria o cliente
    // à mesma mesa que ele acabou de sair — só uma NOVA leitura de QR reabre.
    limparSessaoAnonima()
    definirMesaAnonima(null)
    setMesaNum(0)
    navigate('/pedido', { replace: true })
    toast({
      title: `Atendimento na Mesa ${mesaNum} permanece aberto`,
      description:
        'Para voltar, escaneie novamente o QR Code da sua mesa — seu consumo continua salvo.',
    })
  }

  // "Sair da mesa" DENTRO do modal bloqueante de identificação (antes do
  // atendimento existir): não há comanda nem consumo — limpa a sessão anônima
  // (mesma mecânica de executarSaidaMesa) e leva à tela de leitura do QR Code.
  const sairDaMesaAntesDeAbrir = () => {
    limparSessaoAnonima()
    definirMesaAnonima(null)
    setModalNomeOpen(false)
    setNomeClienteInput('')
    setMesaNum(0)
    navigate('/pedido', { replace: true })
    toast({
      title: `Você saiu da Mesa ${mesaNum}`,
      description: 'Para entrar, escaneie o QR Code da mesa em que você está.',
    })
  }

  // "Tentar novamente" no aviso de contexto dentro da abertura da mesa: refaz a
  // leitura de mesas e as RPCs de status/detalhes e rearma o timer de 8s.
  const tentarNovamenteAbertura = () => {
    setAberturaRetryCount((c) => c + 1)
    fetchMesas()
    fetchDetalhesConta(false)
    fetchOrderStatus(false)
  }

  // Confirma o nome do cliente e abre a mesa (RPC iniciar_atendimento_online):
  // caminho da abertura por QR quando não há atendimento local com nome.
  const handleConfirmarNomeCliente = async () => {
    const nome = nomeClienteInput.trim()
    if (!nome || salvandoNomeCliente) return
    setSalvandoNomeCliente(true)
    try {
      const { data, error } = await (supabase.rpc as any)('iniciar_atendimento_online', {
        p_mesa_numero: mesaNum,
        p_cliente_nome: nome,
      })
      if (error) throw error
      const res = data as any
      if (res?.sucesso === false) {
        toast({
          variant: 'destructive',
          title: 'Não foi possível abrir a mesa',
          description: res.mensagem || 'Tente novamente em instantes.',
        })
        return
      }
      const comandaId = res?.comanda_id || `cmd-${mesaNum < 10 ? `0${mesaNum}` : mesaNum}`
      AtendimentoStorage.set(tenantIdMesa, {
        mesaNumero: mesaNum,
        comandaId,
        clienteNome: res?.cliente_nome || nome,
      })
      const atualizado = AtendimentoStorage.get(tenantIdMesa, mesaNum)
      setAtendimentoAtivo(atualizado)
      setActiveComandaId(atualizado?.comandaId || comandaId)
      setNomeClienteInput('')
      setModalNomeOpen(false)
      setMesaBlockedError(null)
      fetchDetalhesConta(true)
      toast({
        title: `Mesa ${mesaNum} aberta!`,
        description: `Bem-vindo(a), ${res?.cliente_nome || nome}! Bom apetite.`,
      })
    } catch (err: any) {
      console.error('Erro ao iniciar atendimento na mesa:', err)
      toast({
        variant: 'destructive',
        title: 'Erro ao abrir a mesa',
        description: err?.message || 'Verifique sua conexão e tente novamente.',
      })
    } finally {
      setSalvandoNomeCliente(false)
    }
  }

  // Enviar pedido via RPC do Supabase
  const handleSendOrder = async () => {
    if (cart.length === 0) return

    setSubmitting(true)
    try {
      const itensPayload = cart.map((item) => ({
        produto_id: item.product.id,
        quantidade: item.quantity,
        observacoes: item.observations || undefined,
      }))

      // Para mesa: não sobrescreve cliente_nome. O nome já foi informado e gravado na abertura da mesa.
      const nomeParaEnvio = isDelivery
        ? clientName.trim() || 'Cliente Delivery'
        : AtendimentoStorage.get(tenantIdMesa, mesaNum)?.clienteNome || ''

      const { data, error } = await (supabase.rpc as any)('enviar_pedido_online', {
        p_mesa_numero: mesaNum > 0 ? mesaNum : 10,
        p_cliente_nome: nomeParaEnvio,
        p_itens: itensPayload,
      })

      if (error) {
        throw error
      }

      const res = data as any

      // Header x-tenant ausente/vazio no caminho anônimo: orientação é reabrir
      // pelo QR Code da mesa (não é problema do cliente nem do pedido).
      if (res?.sucesso === false && res?.codigo === CONTEXTO_NAO_RESOLVIDO) {
        toast({
          variant: 'destructive',
          title: 'Não foi possível identificar o estabelecimento',
          description: CONTEXTO_NAO_RESOLVIDO_MENSAGEM,
        })
        setSubmitting(false)
        return
      }

      const totalCalculado = cartTotal
      const targetComandaId = res?.comanda_id || `cmd-${mesaNum > 0 ? mesaNum : 10}`

      setActiveComandaId(targetComandaId)
      AtendimentoStorage.set(tenantIdMesa, {
        mesaNumero: mesaNum > 0 ? mesaNum : 10,
        comandaId: targetComandaId,
        clienteNome:
          AtendimentoStorage.get(tenantIdMesa, mesaNum > 0 ? mesaNum : 10)?.clienteNome ||
          clientName.trim() ||
          undefined,
      })
      setAtendimentoAtivo(AtendimentoStorage.get(tenantIdMesa, mesaNum > 0 ? mesaNum : 10))

      setOrderSuccess({
        comandaId: targetComandaId,
        mesaNumero: mesaNum > 0 ? mesaNum : 10,
        total: totalCalculado,
      })
      setCart([])
      try {
        localStorage.removeItem(`rachide_cart_mesa_${mesaNum}`)
      } catch {
        /* intentionally ignored */
      }
      setCartOpen(false)

      // Atualiza imediatamente o acompanhamento e a totalização parcial da mesa
      setTimeout(() => {
        fetchOrderStatus(true)
        if (mesaNum > 0) {
          fetchDetalhesConta(true)
        }
      }, 300)

      toast({
        title: 'Pedido enviado com sucesso!',
        description: 'Seus itens já estão na fila de preparo do bar/cozinha.',
      })
    } catch (err: any) {
      console.error('Falha ao enviar pedido online:', err)
      toast({
        variant: 'destructive',
        title: 'Erro ao enviar pedido',
        description: err.message || 'Tente novamente em instantes.',
      })
    } finally {
      setSubmitting(false)
    }
  }

  // Simulação de pagamento Pix
  const handleSimulatePixPayment = () => {
    setPixStatus('checking')
    setTimeout(() => {
      setPixStatus('paid')
      toast({
        title: 'Pagamento Pix Aprovado!',
        description: 'Recebimento simulado confirmado. Obrigado pela preferência!',
      })
    }, 2000)
  }

  // Guarda de loop (Etapa B): se a guarda central abortou um ciclo de redirects
  // anônimos, a tela fica ESTÁTICA com a mensagem clara — nunca pisca. Fica
  // DEPOIS de todos os hooks (regra dos hooks) e cobre as duas telas (seletor
  // e cardápio), pois qualquer uma delas pode estar presa no ciclo.
  if (isLoopAbortado()) {
    return (
      <div
        role="alert"
        className="min-h-dvh bg-[#1C1917] text-[#F5F5F4] flex flex-col items-center justify-center gap-4 px-6 text-center"
      >
        <ShieldAlert className="h-10 w-10 text-amber-400" aria-hidden="true" />
        <h1 className="text-lg font-black">{MENSAGEM_LOOP_REDIRECT}</h1>
        <p className="max-w-sm text-sm text-stone-300">
          Detectamos uma instabilidade ao abrir o cardápio da sua mesa. Toque no botão abaixo para
          recarregar com segurança — seu atendimento não foi afetado.
        </p>
        <Button
          onClick={() => window.location.reload()}
          className="bg-amber-500 text-stone-950 hover:bg-amber-600"
        >
          Recarregar
        </Button>
      </div>
    )
  }

  // Sessão persistida rejeitada pelo banco: não abre a mesa — tela de leitura
  // do QR (mesmo componente do AnonSessionBoot).
  if (sessaoAnonimaInvalida) {
    return <TelaLeiaQrCode />
  }

  // Tela de leitura do QR SOMENTE quando a URL NÃO tem mesa válida (carga
  // inicial de /pedido sem ?mesa= e os destinos explícitos de "sair da mesa"/
  // novo atendimento pós-fechamento, que navegam para /pedido sem ?mesa=).
  // REGRESSÃO v0.0.90: se a URL TEM ?t= e ?mesa= válidos, a mesa abre aqui
  // mesmo (modal do nome do cliente) — nunca mostra a tela de leitura.
  const urlComMesaValida = !isNaN(mesaParam) && mesaParam > 0
  // Decisão de bloqueio da abertura: vem da leitura de MESAS (mesaNoBanco.status
  // via fetchMesas/mesaBlockedError), com verificação em render como rede de
  // segurança — a mesa ocupada por outro cliente bloqueia mesmo que o
  // detalhesConta (comanda da mesa, possivelmente de outro aparelho) traga
  // clienteNome "conhecido".
  const mesaOcupadaPorOutro =
    !loadingMesas &&
    Boolean(mesaNoBanco && mesaNoBanco.status !== 'Livre' && !atendimentoAtivo?.clienteNome)
  const motivoBloqueioMesa =
    mesaBlockedError ||
    (mesaOcupadaPorOutro
      ? `A Mesa ${mesaNum} não está disponível (já está ocupada). Por favor, solicite auxílio ao garçom ou escaneie o QR Code de outra mesa.`
      : null)
  const aberturaSemResposta =
    tempoAberturaEsgotado && !avisoContexto && !motivoBloqueioMesa && !modalNomeOpen
  // MESA NA URL SEM ATENDIMENTO INICIADO: renderiza APENAS o modal bloqueante
  // do nome — sem cardápio, sem navegação, sem carrinho. A comanda só nasce na
  // RPC iniciar_atendimento_online (confirmação do nome); até lá nada é
  // registrado, então não há cardápio utilizável por baixo.
  if (mesaNum > 0 && !atendimentoIniciado) {
    // MESA NÃO DISPONÍVEL (ex.: segundo celular escaneou o QR de uma mesa já
    // ocupada): decisão vem da leitura de MESAS (mesaNoBanco.status) — nunca
    // de detalhesConta. Tela clara, nunca fundo escuro vazio.
    if (motivoBloqueioMesa) {
      return (
        <div
          role="alert"
          className="min-h-dvh bg-[#1C1917] text-[#F5F5F4] flex flex-col items-center justify-center gap-3 px-6 text-center"
        >
          <AlertCircle className="w-8 h-8 text-red-400" aria-hidden="true" />
          <h1 className="text-base font-black">Mesa não disponível</h1>
          <p className="text-xs text-stone-400 max-w-xs">{motivoBloqueioMesa}</p>
          <Button
            onClick={sairDaMesaAntesDeAbrir}
            className="bg-amber-500 hover:bg-amber-600 text-stone-950 font-black text-xs h-10"
          >
            Escanear outro QR Code
          </Button>
        </div>
      )
    }
    // Modal do nome aberto (mesa livre confirmada pelo banco): tela dedicada
    // com o modal bloqueante — caminho normal do primeiro cliente.
    if (modalNomeOpen) {
      return (
        <div className="min-h-dvh bg-[#1C1917] text-[#F5F5F4] flex items-center justify-center px-4">
          <ModalIdentificacaoCliente
            open
            mesaNum={mesaNum}
            nome={nomeClienteInput}
            onNomeChange={setNomeClienteInput}
            onConfirmar={handleConfirmarNomeCliente}
            onSairDaMesa={sairDaMesaAntesDeAbrir}
            salvando={salvandoNomeCliente}
          />
        </div>
      )
    }
    // Aviso de contexto anônimo (RPC respondeu com codigo): mensagem do aviso
    // + "Tentar novamente" — visível, nunca fundo vazio.
    if (avisoContexto) {
      return (
        <div
          role="alert"
          className="min-h-dvh bg-[#1C1917] text-[#F5F5F4] flex flex-col items-center justify-center gap-3 px-6 text-center"
        >
          <AlertCircle className="w-8 h-8 text-red-400" aria-hidden="true" />
          <h1 className="text-base font-black">Verificando sua mesa</h1>
          <p className="text-xs text-stone-300 max-w-xs">{avisoContexto}</p>
          <Button
            onClick={tentarNovamenteAbertura}
            className="bg-amber-500 hover:bg-amber-600 text-stone-950 font-black text-xs h-10"
          >
            <RefreshCw className="w-4 h-4 mr-1.5" aria-hidden="true" />
            Tentar novamente
          </Button>
        </div>
      )
    }
    // REDE DE SEGURANÇA (~8s): nenhuma condição da abertura resolveu —
    // mensagem clara com saídas, nunca fundo escuro vazio.
    if (aberturaSemResposta) {
      return (
        <div
          role="alert"
          className="min-h-dvh bg-[#1C1917] text-[#F5F5F4] flex flex-col items-center justify-center gap-3 px-6 text-center"
        >
          <AlertCircle className="w-8 h-8 text-amber-400" aria-hidden="true" />
          <h1 className="text-base font-black">Não foi possível abrir a mesa</h1>
          <p className="text-xs text-stone-400 max-w-xs">
            Não conseguimos confirmar a disponibilidade da Mesa {mesaNum}. Verifique sua conexão e
            tente de novo ou escaneie o QR Code da sua mesa novamente.
          </p>
          {/* Erro REAL capturado pela verificação de disponibilidade (leitura de
              mesas) — nunca um genérico quando existe mensagem específica. */}
          {erroVerificacaoMesa && (
            <p className="text-xs text-red-300/90 max-w-xs break-words">
              Detalhe do erro: {erroVerificacaoMesa}
            </p>
          )}
          <div className="flex flex-col sm:flex-row gap-2">
            <Button
              onClick={() => {
                // Re-executa a verificação NO LUGAR (sem reload da página):
                // rearma o cronômetro de 8s e refaz a leitura de mesas — se o
                // problema era transitório, a mesa abre nesta mesma tela.
                setTempoAberturaEsgotado(false)
                setAberturaRetryCount((c) => c + 1)
                ultimoMesasOkRef.current = null
                fetchMesas({ silencioso: true })
              }}
              disabled={loadingMesas}
              className="bg-amber-500 hover:bg-amber-600 text-stone-950 font-black text-xs h-10"
            >
              {loadingMesas ? (
                <>
                  <Loader2 className="w-4 h-4 mr-1.5 animate-spin" aria-hidden="true" />
                  Verificando...
                </>
              ) : (
                'Recarregar'
              )}
            </Button>
            <Button
              onClick={sairDaMesaAntesDeAbrir}
              variant="outline"
              className="bg-[#292524] border-[#44403C] text-stone-200 hover:bg-[#342D26] font-black text-xs h-10"
            >
              Escanear outro QR Code
            </Button>
          </div>
        </div>
      )
    }
    // Verificação em curso (leitura de mesas / detalhes da conta) ou espera da
    // abertura: spinner visível — NUNCA um fundo escuro vazio com o modal
    // fechado (bug do segundo celular na mesa ocupada).
    return (
      <div
        role="status"
        className="min-h-dvh bg-[#1C1917] text-[#F5F5F4] flex flex-col items-center justify-center gap-3 px-6 text-center"
      >
        <Loader2 className="w-8 h-8 text-amber-500 animate-spin" aria-hidden="true" />
        <h1 className="text-base font-black">Verificando disponibilidade da mesa...</h1>
        <p className="text-xs text-stone-400 max-w-xs">
          Abrindo a Mesa {mesaNum} — aguarde um instante.
        </p>
      </div>
    )
  }
  if (mesaNum <= 0) {
    if (urlComMesaValida) {
      // Transitório: a URL tem mesa mas o estado ainda não subiu — estado
      // estático curto em vez da tela de leitura (evita o bounce em ciclo).
      return (
        <div className="min-h-dvh bg-[#1C1917] text-[#F5F5F4] flex flex-col items-center justify-center gap-3 px-6 text-center">
          <Loader2 className="w-8 h-8 text-amber-500 animate-spin" aria-hidden="true" />
          <h1 className="text-base font-black">Abrindo a Mesa {mesaParam}...</h1>
          <p className="text-xs text-stone-400 max-w-xs">
            Aguarde um instante — estamos conectando você ao cardápio da sua mesa.
          </p>
        </div>
      )
    }
    return <TelaLeiaQrCode />
  }

  return (
    <div className="min-h-screen bg-[#1C1917] text-[#F5F5F4] flex flex-col font-sans">
      {/* Top Header do Cardápio On-line */}
      <header className="sticky top-0 z-30 bg-[#292524] border-b border-[#44403C] px-4 py-3 shadow-md">
        <div className="max-w-4xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-500 to-amber-700 flex items-center justify-center text-[#1C1917] shadow-md shadow-amber-950/40">
              <Beer className="w-5 h-5 fill-current" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-black text-base text-stone-100">
                  {nomeEstabelecimento || 'Cardápio Digital'}
                </span>
                <Badge
                  variant="outline"
                  className="bg-amber-500/10 text-amber-400 border-amber-500/40 text-[10px] font-bold"
                >
                  {isDelivery ? 'Delivery / Retirada' : `Mesa ${mesaNum}`}
                </Badge>
              </div>
              <p className="text-[10px] text-stone-400">Cardápio Digital & Pedido Direto</p>
            </div>
          </div>

          {/* Carrinho Trigger: Oculto se a conta foi fechada OU se solicitação estiver ativa */}
          {!isMesaFechada && !isContaAtiva && (
            <Button
              onClick={() => setCartOpen(true)}
              size="sm"
              className="relative bg-amber-500 hover:bg-amber-600 text-stone-950 font-black text-xs h-9 px-3.5 shadow-md shadow-amber-950/40"
            >
              <ShoppingCart className="w-4 h-4 mr-1.5" />
              <span>Ver Pedido</span>
              {cartCount > 0 && (
                <span className="ml-1.5 px-1.5 py-0.2 rounded-full bg-stone-950 text-amber-400 text-[10px] font-extrabold tabular-nums">
                  {cartCount}
                </span>
              )}
            </Button>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-4xl mx-auto w-full px-4 py-5 space-y-5">
        {/* CORREÇÃO OBRIGATÓRIA (Ponto 3): Se a mesa/comanda estiver FECHADA, ocultar COMPLETAMENTE:
            (a) status da mesa / banner de status de mesa,
            (b) card "Encerrar Atendimento",
            (c) totalização do consumo (TotalizacaoConsumoMesa),
            (d) opções de pedidos (cardápio, busca, categorias, carrinho flutuante e botão do carrinho).
            Renderizar SOMENTE a tela de agradecimento + botão de download da NFC-e (quando solicitada). */}
        {isMesaFechada ? (
          <TelaAgradecimentoMesaFechada
            mesaNumero={mesaNum}
            clienteNome={atendimentoAtivo?.clienteNome || detalhesConta?.clienteNome}
            detalhesConta={detalhesConta}
            onNovoAtendimento={handleIniciarNovoAtendimentoPosFechamento}
          />
        ) : (
          <>
            {/* Cabeçalho Compacto: Você está na Mesa X + Selo Mesa Conectada */}
            <div className="p-3 sm:p-3.5 rounded-2xl bg-gradient-to-br from-[#292524] to-[#342D26] border border-amber-500/30 shadow-lg flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <Sparkles className="w-4 h-4 text-amber-500 shrink-0" />
                <h2 className="font-extrabold text-sm sm:text-base text-stone-100 truncate">
                  {isDelivery
                    ? 'Faça seu pedido para entrega ou retirada'
                    : `Você está na Mesa ${mesaNum}`}
                </h2>
              </div>

              <div className="flex items-center shrink-0">
                <span className="text-[11px] text-emerald-400 bg-emerald-500/15 border border-emerald-500/40 px-2.5 py-1 rounded-lg font-bold flex items-center gap-1 whitespace-nowrap">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Mesa Conectada
                </span>
              </div>
            </div>

            {/* Aviso persistente de contexto anônimo não resolvido (polling não
                congela em silêncio): fixo enquanto a RPC de leitura devolver codigo,
                some quando voltar a responder com dados. role="alert" para leitor
                de tela. */}
            {avisoContexto && (
              <div
                role="alert"
                className="p-3.5 rounded-2xl bg-red-950/40 border border-red-500/50 shadow-lg flex items-start gap-2.5"
              >
                <AlertCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-sm font-black text-red-200 leading-snug">{avisoContexto}</p>
                  <p className="text-[11px] text-red-300/70 mt-0.5">
                    Não feche esta tela sem resolver o aviso — seus itens continuam registrados no
                    estabelecimento.
                  </p>
                </div>
              </div>
            )}

            {/* Banner de erro da busca do cardápio (antes engolido no
                console.error e o cardápio ficava vazio silenciosamente):
                visível com a mensagem do erro + botão "Tentar novamente"
                quando há contexto anônimo ativo. */}
            {erroMenu && (
              <div
                role="alert"
                className="p-3.5 rounded-2xl bg-red-950/40 border border-red-500/50 shadow-lg flex items-start justify-between gap-3"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <AlertCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-sm font-black text-red-200 leading-snug">
                      Não foi possível carregar o cardápio
                    </p>
                    <p className="text-[11px] text-red-300/70 mt-0.5 break-words">{erroMenu}</p>
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => fetchMenu()}
                  className="shrink-0 bg-amber-500 hover:bg-amber-600 text-stone-950 font-black text-xs h-9 px-3.5 shadow-md shadow-amber-950/40"
                >
                  <RefreshCw className="w-4 h-4 mr-1.5" />
                  Tentar novamente
                </Button>
              </div>
            )}

            {/* Banner de confirmação do estabelecimento (QR novo codifica ?t=<uuid>) */}
            {!isDelivery && veioDoQrComTenant && !bannerFechado && nomeEstabelecimento && (
              <div
                role="status"
                className="p-3.5 rounded-2xl bg-emerald-950/40 border border-emerald-500/50 shadow-lg flex items-start justify-between gap-3"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-sm font-black text-emerald-200 leading-snug">
                      Você está no {nomeEstabelecimento} — Mesa {mesaNum}
                    </p>
                    <p className="text-[11px] text-emerald-300/70 mt-0.5">
                      Confirme que este é o estabelecimento certo antes de pedir.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="Fechar aviso de confirmação do estabelecimento"
                  onClick={() => setBannerFechado(true)}
                  className="text-emerald-300/70 hover:text-emerald-200 p-1 shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* FLUXO PEDIR A CONTA (EXCLUSIVO PARA CLIENTES EM MESA) */}
            {!isDelivery && mesaNum > 0 && (
              <PainelPedirContaCliente
                mesaNumero={mesaNum}
                detalhesConta={detalhesConta}
                loadingDetalhes={loadingDetalhesConta}
                submittingConta={submittingConta}
                onPedirConta={handlePedirConta}
                onRefresh={() => fetchDetalhesConta(false)}
              />
            )}

            {/* TOTALIZAÇÃO PARCIAL DO CONSUMO DA MESA (Visível enquanto o atendimento está aberto, antes de pedir a conta) */}
            {!isDelivery && mesaNum > 0 && !isContaAtiva && (
              <TotalizacaoConsumoMesa
                mesaNumero={mesaNum}
                detalhesConta={detalhesConta}
                loading={loadingDetalhesConta}
              />
            )}

            {/* ACOMPANHAMENTO AO VIVO DO STATUS DO PEDIDO (Oculto se solicitação de fechamento estiver ativa) */}
            {trackedItems.length > 0 && !isContaAtiva && (
              <StatusAcompanhamentoPedido
                items={trackedItems}
                mesaNumero={mesaNum}
                comandaId={activeComandaId}
                loading={trackingLoading}
                onRefresh={() => fetchOrderStatus(false)}
                soundEnabled={soundEnabled}
                onToggleSound={toggleSound}
                onAddMoreItems={() => {
                  const menuSection = document.getElementById('secao-cardapio')
                  if (menuSection) {
                    menuSection.scrollIntoView({ behavior: 'smooth' })
                  }
                }}
              />
            )}

            {/* CARDÁPIO & PRODUTOS: Exibidos apenas quando não há solicitação de fechamento ativa */}
            {!isContaAtiva && (
              <>
                {/* Cardápio vazio COM contexto anônimo ativo: não é "sem itens"
                    — é a busca que falhou em silêncio. Oferece refetch manual. */}
                {!loading &&
                  !erroMenu &&
                  products.length === 0 &&
                  (isDelivery || tenantIdMesa || tenantParam) && (
                    <div className="py-8 text-center space-y-3 border border-dashed border-amber-500/40 rounded-2xl bg-amber-950/10">
                      <p className="text-sm text-stone-300 px-4">
                        O cardápio ainda não carregou. Se você acabou de abrir esta página, aguarde
                        um instante ou toque para buscar de novo.
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => fetchMenu()}
                        className="bg-amber-500 hover:bg-amber-600 text-stone-950 font-black text-xs h-9 px-3.5 shadow-md shadow-amber-950/40"
                      >
                        <RefreshCw className="w-4 h-4 mr-1.5" />
                        Tentar novamente
                      </Button>
                    </div>
                  )}

                {/* Busca e Categorias */}
                <div id="secao-cardapio" className="space-y-3 pt-1">
                  <div className="relative">
                    <Search className="w-4 h-4 absolute left-3 top-3 text-stone-500" />
                    <Input
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Buscar no cardápio: Heineken, bolinho, picanha, drinks..."
                      className="pl-9 bg-[#292524] border-[#44403C] text-stone-100 text-xs sm:text-sm focus:border-amber-500 h-10"
                    />
                    {searchQuery && (
                      <button
                        onClick={() => setSearchQuery('')}
                        className="absolute right-3 top-3 text-stone-400 hover:text-stone-200"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  {/* Categorias em Grade Responsiva (sem rolagem horizontal) */}
                  <div
                    className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-7 gap-2"
                    role="tablist"
                    aria-label="Categorias do cardápio"
                  >
                    {categories.map((cat) => {
                      const isSelected = selectedCategory === cat
                      return (
                        <button
                          key={cat}
                          type="button"
                          role="tab"
                          aria-selected={isSelected}
                          onClick={() => {
                            setSelectedCategory(cat)
                            const menuSection = document.getElementById('secao-cardapio')
                            if (menuSection) {
                              menuSection.scrollIntoView({ behavior: 'smooth', block: 'start' })
                            }
                          }}
                          className={`px-2 py-2 sm:py-2.5 rounded-xl text-xs font-bold transition-all text-center flex flex-col items-center justify-center gap-0.5 border ${
                            isSelected
                              ? 'bg-amber-500 text-stone-950 border-amber-400 shadow-md shadow-amber-950/40 ring-1 ring-amber-400/50'
                              : 'bg-[#292524] text-stone-300 hover:bg-[#342D26] hover:text-stone-100 border-[#44403C]'
                          }`}
                        >
                          <span className="truncate w-full">{cat}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Lista de Produtos */}
                {loading ? (
                  <div className="py-16 text-center space-y-2">
                    <Loader2 className="w-8 h-8 text-amber-500 animate-spin mx-auto" />
                    <p className="text-xs text-stone-400">Carregando cardápio fresco...</p>
                  </div>
                ) : filteredProducts.length === 0 ? (
                  <div className="py-16 text-center text-stone-400 text-sm border border-dashed border-[#44403C] rounded-2xl">
                    Nenhum item encontrado no momento.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    {filteredProducts.map((prod) => (
                      <div
                        key={prod.id}
                        onClick={() => handleOpenItem(prod)}
                        className="rounded-2xl bg-[#292524] border border-[#44403C] hover:border-amber-500/60 transition-all cursor-pointer flex flex-col justify-between shadow-sm hover:shadow-md group overflow-hidden"
                      >
                        {/* Imagem do Produto ou Placeholder Elegante */}
                        <div className="w-full h-36 relative bg-stone-900 overflow-hidden">
                          {prod.imageUrl ? (
                            <img
                              src={prod.imageUrl}
                              alt={prod.name}
                              loading="lazy"
                              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                            />
                          ) : (
                            renderCategoryPlaceholder(prod.category)
                          )}

                          {/* Categoria Badge sobre a foto */}
                          <div className="absolute top-2.5 right-2.5">
                            <Badge
                              variant="outline"
                              className="bg-[#1C1917]/85 backdrop-blur-sm text-stone-200 border-[#44403C] text-[10px] font-bold shadow-sm"
                            >
                              {prod.category}
                            </Badge>
                          </div>
                        </div>

                        {/* Conteúdo do Card */}
                        <div className="p-4 flex flex-col flex-1 justify-between">
                          <div>
                            <h3 className="font-bold text-sm text-stone-100 group-hover:text-amber-400 transition-colors leading-snug">
                              {prod.name}
                            </h3>
                            {prod.description && (
                              <p className="text-xs text-stone-400 mt-1 line-clamp-2 leading-relaxed">
                                {prod.description}
                              </p>
                            )}
                          </div>

                          <div className="flex items-center justify-between pt-3 mt-3 border-t border-[#44403C]/50">
                            <div>
                              <span className="text-[10px] text-stone-400 uppercase font-semibold block">
                                Preço
                              </span>
                              <div className="text-amber-400 font-extrabold text-base tabular-nums">
                                R$ {prod.price.toFixed(2)}
                              </div>
                            </div>
                            <Button
                              size="sm"
                              className="bg-amber-500/20 group-hover:bg-amber-500 text-amber-400 group-hover:text-stone-950 font-bold text-xs h-8 px-3 rounded-lg transition-all"
                            >
                              <Plus className="w-3.5 h-3.5 mr-1" />
                              Pedir
                            </Button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </>
        )}
      </main>

      {/* Floating Bottom Bar if Cart has items (com margem de segurança para o Skip badge no canto inferior direito; Oculto se comanda fechada OU solicitação ativa) */}
      {!isMesaFechada && !isContaAtiva && cartCount > 0 && !cartOpen && (
        <div className="sticky bottom-4 sm:bottom-3 px-3 sm:px-4 max-w-4xl mx-auto w-full z-20 mb-8 sm:mb-2">
          <button
            onClick={() => setCartOpen(true)}
            className="w-full p-3.5 sm:p-4 rounded-2xl bg-amber-500 hover:bg-amber-600 text-stone-950 font-black shadow-xl shadow-amber-950/60 flex items-center justify-between transition-all"
          >
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 rounded-full bg-stone-950 text-amber-400 text-xs flex items-center justify-center font-bold">
                {cartCount}
              </span>
              <span className="text-xs sm:text-sm">Ver carrinho do pedido</span>
            </div>
            <div className="text-sm sm:text-base tabular-nums">R$ {cartTotal.toFixed(2)}</div>
          </button>
        </div>
      )}
      {/* Modal: Personalizar / Observação do Item */}
      <Dialog open={!!editingItem} onOpenChange={(open) => !open && setEditingItem(null)}>
        <DialogContent className="max-w-md bg-[#292524] border-[#44403C] text-stone-100 p-6">
          {editingItem && (
            <div className="space-y-4">
              {/* Foto ou Placeholder no topo do modal */}
              <div className="w-full h-40 rounded-xl overflow-hidden bg-stone-900 border border-[#44403C] relative">
                {editingItem.product.imageUrl ? (
                  <img
                    src={editingItem.product.imageUrl}
                    alt={editingItem.product.name}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  renderCategoryPlaceholder(editingItem.product.category)
                )}
                <div className="absolute top-2.5 right-2.5">
                  <Badge className="bg-amber-500 text-stone-950 font-bold text-[10px]">
                    {editingItem.product.category}
                  </Badge>
                </div>
              </div>

              <DialogHeader>
                <DialogTitle className="text-base font-black text-stone-100">
                  {editingItem.product.name}
                </DialogTitle>
                <div className="text-amber-400 font-black text-lg tabular-nums">
                  R$ {editingItem.product.price.toFixed(2)}
                </div>
              </DialogHeader>

              {editingItem.product.description && (
                <p className="text-xs text-stone-300 leading-relaxed -mt-1">
                  {editingItem.product.description}
                </p>
              )}

              {/* Quantidade */}
              <div className="flex items-center justify-between p-3 rounded-xl bg-[#1C1917] border border-[#44403C]">
                <span className="text-xs font-semibold text-stone-300">Quantidade:</span>
                <div className="flex items-center gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setEditingItem((prev) =>
                        prev ? { ...prev, quantity: Math.max(1, prev.quantity - 1) } : null,
                      )
                    }
                    className="h-8 w-8 p-0 bg-[#292524] border-[#44403C] text-stone-200"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </Button>
                  <span className="font-extrabold text-base tabular-nums w-8 text-center">
                    {editingItem.quantity}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setEditingItem((prev) =>
                        prev ? { ...prev, quantity: prev.quantity + 1 } : null,
                      )
                    }
                    className="h-8 w-8 p-0 bg-[#292524] border-[#44403C] text-stone-200"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>

              {/* Observações */}
              <div className="space-y-1.5">
                <Label className="text-xs text-stone-300 font-semibold">
                  Observações para a cozinha/bar (opcional):
                </Label>
                <Textarea
                  value={editingItem.observations}
                  onChange={(e) =>
                    setEditingItem((prev) =>
                      prev ? { ...prev, observations: e.target.value } : null,
                    )
                  }
                  placeholder="Ex: Ponto da carne bem passado, pouco gelo, sem cebola, limão à parte..."
                  className="bg-[#1C1917] border-[#44403C] text-xs text-stone-100 placeholder:text-stone-500 h-20"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-[#44403C]">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setEditingItem(null)}
                  className="text-stone-400 text-xs"
                >
                  Cancelar
                </Button>
                <Button
                  onClick={handleConfirmAddToCart}
                  className="bg-amber-500 hover:bg-amber-600 text-stone-950 font-black text-xs px-5"
                >
                  Adicionar • R$ {(editingItem.product.price * editingItem.quantity).toFixed(2)}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Drawer/Modal do Carrinho */}
      <Dialog open={cartOpen} onOpenChange={setCartOpen}>
        <DialogContent className="w-[calc(100%-1rem)] sm:max-w-lg bg-[#292524] border-[#44403C] text-stone-100 p-4 sm:p-6 max-h-[92dvh] overflow-y-auto pb-20 sm:pb-6">
          <DialogHeader className="pr-6 sm:pr-0">
            <DialogTitle className="text-lg font-black text-stone-100 flex items-center justify-between">
              <span className="flex items-center gap-2">
                <ShoppingCart className="w-5 h-5 text-amber-500" />
                Seu Pedido {mesaNum > 0 ? `(Mesa ${mesaNum})` : '(Delivery)'}
              </span>
              <Badge className="bg-amber-500/20 text-amber-400 border-amber-500/40 text-xs font-bold">
                {cartCount} item(s)
              </Badge>
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-4 pt-2">
            {/* Identificação do Cliente: exibido apenas para Delivery (no salão, o nome é definido na abertura da mesa) */}
            {isDelivery ? (
              <div>
                <Label className="text-xs text-stone-300 font-semibold">
                  Seu nome (para o pedido delivery):
                </Label>
                <Input
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder="Ex: João da Silva..."
                  className="mt-1 bg-[#1C1917] border-[#44403C] text-xs text-stone-100"
                />
              </div>
            ) : (
              atendimentoAtivo?.clienteNome && (
                <div className="p-2.5 rounded-lg bg-[#1C1917] border border-[#44403C] flex items-center justify-between text-xs">
                  <span className="text-stone-400">Comanda em nome de:</span>
                  <span className="font-bold text-amber-400">{atendimentoAtivo.clienteNome}</span>
                </div>
              )
            )}

            {/* Itens */}
            <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
              {cart.length === 0 ? (
                <div className="py-8 text-center text-xs text-stone-400 border border-dashed border-[#44403C] rounded-xl">
                  Seu carrinho está vazio. Adicione bebidas e petiscos!
                </div>
              ) : (
                cart.map((item, idx) => (
                  <div
                    key={`${item.product.id}-${idx}`}
                    className="p-3 rounded-xl bg-[#1C1917] border border-[#44403C] flex items-center justify-between text-xs"
                  >
                    <div className="flex-1 mr-2">
                      <div className="font-bold text-stone-100">{item.product.name}</div>
                      <div className="text-stone-400 tabular-nums">
                        R$ {item.product.price.toFixed(2)} un
                      </div>
                      {item.observations && (
                        <div className="text-[11px] text-amber-400/90 italic mt-0.5">
                          Obs: {item.observations}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleUpdateCartQuantity(idx, -1)}
                        className="h-6 w-6 p-0 bg-[#292524] border-[#44403C] text-stone-300"
                      >
                        <Minus className="w-3 h-3" />
                      </Button>
                      <span className="font-bold tabular-nums w-5 text-center text-stone-100">
                        {item.quantity}
                      </span>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleUpdateCartQuantity(idx, 1)}
                        className="h-6 w-6 p-0 bg-[#292524] border-[#44403C] text-stone-300"
                      >
                        <Plus className="w-3 h-3" />
                      </Button>
                      <button
                        onClick={() => handleRemoveFromCart(idx)}
                        className="text-stone-500 hover:text-red-400 ml-1 p-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="w-20 text-right font-extrabold text-amber-400 tabular-nums ml-2">
                      R$ {(item.product.price * item.quantity).toFixed(2)}
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Total */}
            <div className="p-4 rounded-xl bg-[#1C1917] border border-[#44403C] space-y-2 text-xs">
              <div className="flex items-center justify-between text-stone-400">
                <span>Subtotal Itens:</span>
                <span className="font-bold tabular-nums text-stone-200">
                  R$ {cartSubtotal.toFixed(2)}
                </span>
              </div>
              {isDelivery && (
                <div className="flex items-center justify-between text-stone-400">
                  <span>Taxa de Entrega:</span>
                  <span className="font-bold tabular-nums text-amber-400">
                    + R$ {deliveryFee.toFixed(2)}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between pt-2 border-t border-[#44403C] font-black text-base">
                <span className="text-stone-100">Total do Pedido:</span>
                <span className="text-xl text-amber-400 tabular-nums">
                  R$ {cartTotal.toFixed(2)}
                </span>
              </div>
            </div>

            {/* Botão de Enviar */}
            <Button
              onClick={handleSendOrder}
              disabled={submitting || cart.length === 0}
              className="w-full bg-amber-500 hover:bg-amber-600 text-stone-950 font-black text-sm h-11 shadow-lg shadow-amber-950/40 flex items-center justify-center gap-2"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Enviando para a cozinha...
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  Confirmar e Enviar Pedido
                </>
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Modal: Pedido Enviado com Sucesso + Opção de Pix Simulado */}
      <Dialog open={!!orderSuccess} onOpenChange={(open) => !open && setOrderSuccess(null)}>
        <DialogContent className="max-w-md bg-[#292524] border-[#44403C] text-stone-100 p-6 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center mx-auto border border-emerald-500/40">
            <CheckCircle2 className="w-8 h-8" />
          </div>

          <div>
            <h3 className="text-lg font-black text-stone-100">Pedido Enviado com Sucesso!</h3>
            <p className="text-xs text-stone-300 mt-1">
              Seu pedido já entrou na comanda da <strong>Mesa {orderSuccess?.mesaNumero}</strong> e
              está na fila da cozinha & bar com badge de <strong>Pedido On-line</strong>.
            </p>
          </div>

          <div className="p-4 rounded-xl bg-[#1C1917] border border-[#44403C] text-left text-xs space-y-1.5">
            <div className="flex justify-between">
              <span className="text-stone-400">Comanda ID:</span>
              <span className="font-bold text-stone-200">{orderSuccess?.comandaId}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-stone-400">Total do Lançamento:</span>
              <span className="font-extrabold text-amber-400 tabular-nums">
                R$ {orderSuccess?.total.toFixed(2)}
              </span>
            </div>
          </div>

          <div className="space-y-2 pt-2">
            <Button
              onClick={() => {
                setOrderSuccess(null)
                // Rola suave até a seção de acompanhamento no topo
                window.scrollTo({ top: 0, behavior: 'smooth' })
              }}
              className="w-full bg-amber-500 hover:bg-amber-600 text-stone-950 font-black text-xs h-10 flex items-center justify-center gap-2"
            >
              <Sparkles className="w-4 h-4" />
              Acompanhar Preparo ao Vivo
            </Button>

            <Button
              onClick={() => {
                setPixStatus('pending')
                setPixModalOpen(true)
              }}
              variant="outline"
              className="w-full bg-emerald-500/10 border-emerald-500/40 hover:bg-emerald-500 hover:text-stone-950 text-emerald-400 font-black text-xs h-10 flex items-center justify-center gap-2"
            >
              <QrCode className="w-4 h-4" />
              Pagar agora via Pix (Simulado)
            </Button>

            <Button
              variant="ghost"
              onClick={() => setOrderSuccess(null)}
              className="w-full text-stone-400 hover:text-stone-200 text-xs"
            >
              Continuar pedindo no cardápio
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Modal: Cobrança Pix Simulada */}
      <Dialog open={pixModalOpen} onOpenChange={setPixModalOpen}>
        <DialogContent className="max-w-md bg-[#292524] border-[#44403C] text-stone-100 p-6 text-center space-y-4">
          <DialogHeader>
            <DialogTitle className="text-base font-black text-stone-100 flex items-center justify-center gap-2">
              <QrCode className="w-5 h-5 text-emerald-400" />
              Cobrança Pix Instantânea (Simulada)
            </DialogTitle>
          </DialogHeader>

          {pixStatus !== 'paid' ? (
            <div className="space-y-4">
              {pixPayload ? (
                <div className="flex justify-center py-2">
                  <QRCodeSVG value={pixPayload} size={190} />
                </div>
              ) : (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-amber-950/40 border border-amber-500/50 text-xs text-amber-200"
                >
                  Configure a chave Pix em Configurações para receber pagamentos por Pix.
                </div>
              )}

              <div className="text-xs text-stone-300">
                Aponte o app do seu banco para o QR Code acima ou simule a aprovação automática do
                TEP.
              </div>

              <div className="p-3 rounded-xl bg-[#1C1917] border border-[#44403C] text-xs flex items-center justify-between">
                <span className="text-stone-400">Valor a Pagar:</span>
                <span className="text-base font-black text-emerald-400 tabular-nums">
                  R$ {orderSuccess?.total.toFixed(2)}
                </span>
              </div>

              <Button
                onClick={handleSimulatePixPayment}
                disabled={pixStatus === 'checking'}
                className="w-full bg-emerald-500 hover:bg-emerald-600 text-stone-950 font-black text-xs h-10 flex items-center justify-center gap-2"
              >
                {pixStatus === 'checking' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Validando transação Pix no TEP...
                  </>
                ) : (
                  <>
                    <Smartphone className="w-4 h-4" />
                    Simular Aprovação de Pagamento Pix
                  </>
                )}
              </Button>
            </div>
          ) : (
            <div className="p-4 rounded-xl bg-emerald-950/40 border border-emerald-500/50 space-y-3 animate-fade-in-up">
              <div className="w-12 h-12 rounded-full bg-emerald-500 text-stone-950 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-7 h-7" />
              </div>
              <div>
                <h4 className="font-bold text-sm text-emerald-300">Pagamento Pix Confirmado!</h4>
                <p className="text-xs text-stone-300 mt-1">
                  Transação liquidada com sucesso. Seu comprovante foi emitido.
                </p>
              </div>
              <Button
                onClick={() => {
                  setPixModalOpen(false)
                  setOrderSuccess(null)
                }}
                className="w-full bg-emerald-500 hover:bg-emerald-600 text-stone-950 font-bold text-xs"
              >
                Concluir
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Modal de Confirmação ao Sair da Tela da Mesa */}
      <Dialog open={modalConfirmarSaidaOpen} onOpenChange={setModalConfirmarSaidaOpen}>
        <DialogContent className="w-[calc(100%-1rem)] sm:max-w-md bg-[#292524] border-[#44403C] text-stone-100 p-5 sm:p-6">
          <DialogHeader>
            <div className="w-12 h-12 rounded-2xl bg-amber-500/20 text-amber-400 flex items-center justify-center mx-auto mb-2 border border-amber-500/40">
              <Beer className="w-6 h-6" />
            </div>
            <DialogTitle className="text-center text-lg font-black text-stone-100">
              Seu atendimento na Mesa {mesaNum} está aberto
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-4 pt-1 text-center">
            <p className="text-xs sm:text-sm text-stone-300 leading-relaxed">
              Seu atendimento está ativo na <strong>Mesa {mesaNum}</strong>. Seu consumo e pedidos{' '}
              <strong className="text-amber-400">permanecem salvos com segurança</strong> e você
              poderá voltar a qualquer momento pelo botão{' '}
              <strong className="text-amber-400">"Continuar meu atendimento"</strong>.
            </p>
            <p className="text-[11px] text-stone-400">
              Para transferência de mesa, solicite diretamente ao garçom ou ao caixa do bar.
            </p>

            <div className="p-3 rounded-xl bg-[#1C1917] border border-[#44403C] text-left text-xs space-y-1">
              <div className="flex items-center justify-between text-stone-400">
                <span>Mesa conectada:</span>
                <span className="font-bold text-amber-400">Mesa {mesaNum}</span>
              </div>
              <div className="flex items-center justify-between text-stone-400">
                <span>Status da comanda:</span>
                <span className="text-emerald-400 font-semibold">Atendimento em andamento</span>
              </div>
            </div>

            <div className="flex gap-2.5 pt-2 border-t border-[#44403C]">
              <Button
                type="button"
                variant="outline"
                onClick={() => setModalConfirmarSaidaOpen(false)}
                className="flex-1 bg-[#1C1917] hover:bg-[#342D26] border-[#44403C] text-stone-200 text-xs h-10"
              >
                Permanecer na Mesa {mesaNum}
              </Button>
              <Button
                type="button"
                onClick={executarSaidaMesa}
                className="flex-1 bg-amber-500 hover:bg-amber-600 text-stone-950 font-black text-xs h-10 shadow-md shadow-amber-950/40"
              >
                Entendi, sair
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Identificação do cliente na abertura da mesa por QR (bloqueante):
          chegou aqui só com atendimento iniciado — o modal do nome vive na tela
          dedicada ANTES do cardápio (render condicional no topo do return).
          Mantido fora da árvore principal para o caso residual de reabertura
          transitória (ex.: atendimento local sem comandaId). */}
      {modalNomeOpen && (
        <ModalIdentificacaoCliente
          open
          mesaNum={mesaNum}
          nome={nomeClienteInput}
          onNomeChange={setNomeClienteInput}
          onConfirmar={handleConfirmarNomeCliente}
          onSairDaMesa={sairDaMesaAntesDeAbrir}
          salvando={salvandoNomeCliente}
        />
      )}
    </div>
  )
}
