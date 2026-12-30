import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase/client'

/** Início do período dos últimos 7 dias (hoje incluso), à meia-noite local. */
export function inicioUltimos7Dias(): Date {
  const hoje = new Date()
  hoje.setHours(0, 0, 0, 0)
  const inicio = new Date(hoje)
  inicio.setDate(hoje.getDate() - 6)
  return inicio
}

export interface FormaPagamentoDistribuicao {
  name: string
  value: number
  valor: number
  color: string
}

export interface FormasPagamento7Dias {
  itens: FormaPagamentoDistribuicao[]
  temVendas: boolean
  loading: boolean
  erro: string | null
}

export interface TopProduto7Dias {
  name: string
  sales: number
  percent: number
}

export interface TopProdutos7Dias {
  produtos: TopProduto7Dias[]
  temVendas: boolean
  loading: boolean
  erro: string | null
}

const CORES_FORMA_PAGAMENTO: Record<string, string> = {
  Pix: '#10B981',
  TEP: '#F59E0B',
  'Cartão Crédito': '#3B82F6',
  'Cartão Débito': '#14B8A6',
  Dinheiro: '#8B5CF6',
}
const COR_PADRAO = '#78716C'

/**
 * Distribuição (em %) das entradas de caixa por forma de pagamento,
 * somando `movimentos_caixa` tipo Entrada do estabelecimento nos últimos 7 dias.
 */
export function useFormasPagamento7Dias(tenantId: string | null | undefined): FormasPagamento7Dias {
  const [estado, setEstado] = useState<FormasPagamento7Dias>({
    itens: [],
    temVendas: false,
    loading: true,
    erro: null,
  })

  useEffect(() => {
    let ativo = true

    if (!tenantId) {
      setEstado({ itens: [], temVendas: false, loading: false, erro: null })
      return
    }

    setEstado((s) => ({ ...s, loading: true, erro: null }))

    supabase
      .from('movimentos_caixa')
      .select('forma_pagamento, valor')
      .eq('tenant_id', tenantId)
      .eq('tipo', 'Entrada')
      .gte('data_hora', inicioUltimos7Dias().toISOString())
      .then(({ data, error }) => {
        if (!ativo) return
        if (error) {
          setEstado({ itens: [], temVendas: false, loading: false, erro: error.message })
          return
        }
        const somas = new Map<string, number>()
        for (const linha of data ?? []) {
          const nome = linha.forma_pagamento?.trim() || 'Não informado'
          somas.set(nome, (somas.get(nome) ?? 0) + (Number(linha.valor) || 0))
        }
        const total = Array.from(somas.values()).reduce((s, v) => s + v, 0)
        const itens =
          total > 0
            ? Array.from(somas.entries())
                .filter(([, v]) => v > 0)
                .map(([name, v]) => ({
                  name,
                  valor: Math.round(v * 100) / 100,
                  value: Math.round((v / total) * 1000) / 10,
                  color: CORES_FORMA_PAGAMENTO[name] ?? COR_PADRAO,
                }))
                .sort((a, b) => b.value - a.value)
            : []
        setEstado({ itens, temVendas: itens.length > 0, loading: false, erro: null })
      })

    return () => {
      ativo = false
    }
  }, [tenantId])

  return estado
}

/**
 * Top 5 produtos por quantidade vendida: soma `comanda_itens.quantidade`
 * por `nome_produto`, apenas de comandas Fechada/Paga dos últimos 7 dias.
 */
export function useTopProdutos7Dias(tenantId: string | null | undefined): TopProdutos7Dias {
  const [estado, setEstado] = useState<TopProdutos7Dias>({
    produtos: [],
    temVendas: false,
    loading: true,
    erro: null,
  })

  useEffect(() => {
    let ativo = true

    if (!tenantId) {
      setEstado({ produtos: [], temVendas: false, loading: false, erro: null })
      return
    }

    setEstado((s) => ({ ...s, loading: true, erro: null }))

    supabase
      .from('comanda_itens')
      .select('nome_produto, quantidade, comandas!inner(status, fechada_em)')
      .eq('tenant_id', tenantId)
      .in('comandas.status', ['Fechada', 'Paga'])
      .gte('comandas.fechada_em', inicioUltimos7Dias().toISOString())
      .then(({ data, error }) => {
        if (!ativo) return
        if (error) {
          setEstado({ produtos: [], temVendas: false, loading: false, erro: error.message })
          return
        }
        const somas = new Map<string, number>()
        for (const linha of (data ?? []) as Array<{ nome_produto: string; quantidade: number }>) {
          somas.set(
            linha.nome_produto,
            (somas.get(linha.nome_produto) ?? 0) + (Number(linha.quantidade) || 0),
          )
        }
        const ordenados = Array.from(somas.entries())
          .filter(([, q]) => q > 0)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 5)
        const maximo = ordenados[0]?.[1] ?? 0
        const produtos = ordenados.map(([name, sales]) => ({
          name,
          sales,
          percent: maximo > 0 ? Math.round((sales / maximo) * 100) : 0,
        }))
        setEstado({ produtos, temVendas: produtos.length > 0, loading: false, erro: null })
      })

    return () => {
      ativo = false
    }
  }, [tenantId])

  return estado
}
