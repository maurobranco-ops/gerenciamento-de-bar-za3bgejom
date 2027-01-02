import { supabase } from '@/lib/supabase/client'

// Bypass de tipo estático enquanto os types gerados do Supabase não refletem a
// migração de categorias dinâmicas.
const db = supabase as any

// Fallback usado apenas quando a tabela categorias não responde (banco antigo,
// sem seed). Não limita o cadastro quando o banco já tem as categorias semeadas.
export const CATEGORIAS_FALLBACK: string[] = [
  'Cervejas',
  'Petiscos',
  'Destilados',
  'Refrigerantes',
  'Porções',
  'Drinks',
  'Lanches',
  'Bebidas',
  'Sobremesas',
]

/**
 * Ordena produtos pela posição da sua categoria na lista (ordem do banco,
 * depois nome). Produtos cuja categoria não está na lista vão para o fim,
 * preservando a ordem relativa entre si.
 */
export function ordenarPorCategoria<T extends { category: string }>(
  produtos: T[],
  categorias: Pick<Categoria, 'nome'>[],
): T[] {
  const indice = new Map(categorias.map((c, i) => [c.nome, i]))
  if (indice.size === 0) return produtos
  return [...produtos].sort((a, b) => {
    const ia = indice.get(a.category) ?? Number.MAX_SAFE_INTEGER
    const ib = indice.get(b.category) ?? Number.MAX_SAFE_INTEGER
    return ia - ib
  })
}

export interface Categoria {
  id: string
  nome: string
  ordem: number
  ativa: boolean
}

export const CategoriaService = {
  /** Lista as categorias do tenant ativo (RLS filtra por estabelecimento_atual). */
  async listar(): Promise<Categoria[]> {
    const { data, error } = await db
      .from('categorias')
      .select('id, nome, ordem, ativa')
      .order('ordem', { ascending: true })
      .order('nome', { ascending: true })

    if (error) {
      console.error('Erro ao listar categorias:', error)
      throw error
    }

    return (data || []) as Categoria[]
  },

  /** Nomes das categorias ativas (para selects/filtros), com fallback estático. */
  async listarNomesAtivas(): Promise<string[]> {
    try {
      const cats = await this.listar()
      const ativas = cats.filter((c) => c.ativa).map((c) => c.nome)
      return ativas.length > 0 ? ativas : CATEGORIAS_FALLBACK
    } catch {
      return CATEGORIAS_FALLBACK
    }
  },

  /** Cria uma categoria nova no tenant ativo. */
  async criar(nome: string, ordem?: number): Promise<Categoria> {
    const { data, error } = await db
      .from('categorias')
      .insert({
        nome: nome.trim(),
        ordem: ordem ?? 999,
        ativa: true,
      })
      .select()
      .single()

    if (error) throw error
    return data as Categoria
  },

  /** Renomeia via RPC do Gerente, migrando os produtos para o novo nome. */
  async renomear(id: string, novoNome: string): Promise<Categoria> {
    const { data, error } = await db.rpc('gerente_renomear_categoria', {
      p_categoria_id: id,
      p_novo_nome: novoNome.trim(),
    })

    if (error) throw error
    return data as Categoria
  },

  /** Ativa/desativa uma categoria (desativada some do cardápio, sem apagar). */
  async definirAtiva(id: string, ativa: boolean): Promise<void> {
    const { error } = await db
      .from('categorias')
      .update({ ativa, updated_at: new Date().toISOString() })
      .eq('id', id)

    if (error) throw error
  },

  /** Exclui a categoria — bloqueada quando ainda há produtos nela. */
  async excluir(id: string, nome: string, qtdProdutos: number): Promise<void> {
    if (qtdProdutos > 0) {
      throw new Error(
        `A categoria "${nome}" possui ${qtdProdutos} produto(s). ` +
          `Mova-os para outra categoria ou desative a categoria em vez de excluir.`,
      )
    }

    const { error } = await db.from('categorias').delete().eq('id', id)
    if (error) throw error
  },
}
