import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase/client'

export interface FaturamentoDia {
  day: string
  valor: number
  dataIso: string
}

export interface FaturamentoUltimos7Dias {
  dias: FaturamentoDia[]
  totalPeriodo: number
  temVendas: boolean
  loading: boolean
  erro: string | null
}

const pad = (n: number) => String(n).padStart(2, '0')

const chaveData = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/**
 * Faturamento por dia (fuso local) dos últimos 7 dias (hoje incluso),
 * somando `total` das comandas fechadas/pagas do estabelecimento informado.
 * Sem vendas no período, todos os valores ficam em 0.
 */
export function useFaturamento7Dias(tenantId: string | null | undefined): FaturamentoUltimos7Dias {
  const [estado, setEstado] = useState<FaturamentoUltimos7Dias>({
    dias: [],
    totalPeriodo: 0,
    temVendas: false,
    loading: true,
    erro: null,
  })

  useEffect(() => {
    let ativo = true

    if (!tenantId) {
      setEstado({ dias: [], totalPeriodo: 0, temVendas: false, loading: false, erro: null })
      return
    }

    const hoje = new Date()
    hoje.setHours(0, 0, 0, 0)
    const inicio = new Date(hoje)
    inicio.setDate(hoje.getDate() - 6)

    // Esqueleto dos 7 dias com zero: barras zeradas quando não há vendas.
    const baldes = new Map<string, FaturamentoDia>()
    for (let i = 0; i < 7; i++) {
      const d = new Date(inicio)
      d.setDate(inicio.getDate() + i)
      const iso = chaveData(d)
      const rotulo =
        i === 6 ? 'Hoje' : d.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '')
      baldes.set(iso, { day: rotulo, valor: 0, dataIso: iso })
    }

    setEstado((s) => ({ ...s, loading: true, erro: null }))

    supabase
      .from('comandas')
      .select('fechada_em, total')
      .eq('tenant_id', tenantId)
      .in('status', ['Fechada', 'Paga'])
      .gte('fechada_em', inicio.toISOString())
      .not('fechada_em', 'is', null)
      .then(({ data, error }) => {
        if (!ativo) return
        if (error) {
          setEstado({
            dias: [],
            totalPeriodo: 0,
            temVendas: false,
            loading: false,
            erro: error.message,
          })
          return
        }
        for (const linha of data ?? []) {
          if (!linha.fechada_em) continue
          const balde = baldes.get(chaveData(new Date(linha.fechada_em)))
          if (balde) balde.valor += Number(linha.total) || 0
        }
        const dias = Array.from(baldes.values()).map((b) => ({
          ...b,
          valor: Math.round(b.valor * 100) / 100,
        }))
        const totalPeriodo = dias.reduce((s, d) => s + d.valor, 0)
        setEstado({
          dias,
          totalPeriodo: Math.round(totalPeriodo * 100) / 100,
          temVendas: totalPeriodo > 0,
          loading: false,
          erro: null,
        })
      })

    return () => {
      ativo = false
    }
  }, [tenantId])

  return estado
}
