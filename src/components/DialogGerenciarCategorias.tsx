import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useToast } from '@/hooks/use-toast'
import { CategoriaService, Categoria } from '@/services/categoriaService'
import { useBar } from '@/context/BarContext'
import { Loader2, FolderPlus, Edit3, Power, Trash2 } from 'lucide-react'

interface DialogGerenciarCategoriasProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Chamado após qualquer mudança para o pai recarregar produtos/categorias. */
  onChanged?: () => void
}

export function DialogGerenciarCategorias({
  open,
  onOpenChange,
  onChanged,
}: DialogGerenciarCategoriasProps) {
  const { toast } = useToast()
  const { allProducts } = useBar()

  const [categorias, setCategorias] = useState<Categoria[]>([])
  const [loading, setLoading] = useState(false)
  const [novaNome, setNovaNome] = useState('')
  const [criando, setCriando] = useState(false)
  const [editandoId, setEditandoId] = useState<string | null>(null)
  const [editandoNome, setEditandoNome] = useState('')
  const [salvandoEdicao, setSalvandoEdicao] = useState(false)
  const [confirmarExclusao, setConfirmarExclusao] = useState<Categoria | null>(null)
  const [excluindo, setExcluindo] = useState(false)

  const carregar = useCallback(async () => {
    setLoading(true)
    try {
      setCategorias(await CategoriaService.listar())
    } catch (err: any) {
      toast({
        variant: 'destructive',
        title: 'Erro ao carregar categorias',
        description: err.message || 'Tente novamente.',
      })
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    if (open) carregar()
  }, [open, carregar])

  const produtosPorCategoria = useMemo(() => {
    const mapa = new Map<string, number>()
    for (const p of allProducts) {
      mapa.set(p.category, (mapa.get(p.category) || 0) + 1)
    }
    return mapa
  }, [allProducts])

  const handleCriar = async () => {
    const nome = novaNome.trim()
    if (!nome) return
    if (categorias.some((c) => c.nome.toLowerCase() === nome.toLowerCase())) {
      toast({
        variant: 'destructive',
        title: 'Categoria duplicada',
        description: `Já existe uma categoria "${nome}" neste estabelecimento.`,
      })
      return
    }
    setCriando(true)
    try {
      await CategoriaService.criar(nome)
      toast({ title: 'Categoria criada', description: `"${nome}" já pode ser usada nos produtos.` })
      setNovaNome('')
      await carregar()
      onChanged?.()
    } catch (err: any) {
      toast({
        variant: 'destructive',
        title: 'Erro ao criar categoria',
        description: err.message || 'Falha ao gravar no banco.',
      })
    } finally {
      setCriando(false)
    }
  }

  const abrirEdicao = (cat: Categoria) => {
    setEditandoId(cat.id)
    setEditandoNome(cat.nome)
  }

  const handleSalvarEdicao = async () => {
    if (!editandoId) return
    const novoNome = editandoNome.trim()
    if (!novoNome) return
    setSalvandoEdicao(true)
    try {
      await CategoriaService.renomear(editandoId, novoNome)
      toast({
        title: 'Categoria renomeada',
        description: `Os produtos migraram para "${novoNome}" automaticamente.`,
      })
      setEditandoId(null)
      setEditandoNome('')
      await carregar()
      onChanged?.()
    } catch (err: any) {
      toast({
        variant: 'destructive',
        title: 'Erro ao renomear',
        description: err.message || 'Falha ao gravar no banco.',
      })
    } finally {
      setSalvandoEdicao(false)
    }
  }

  const handleToggleAtiva = async (cat: Categoria) => {
    try {
      await CategoriaService.definirAtiva(cat.id, !cat.ativa)
      await carregar()
      onChanged?.()
    } catch (err: any) {
      toast({
        variant: 'destructive',
        title: 'Erro ao alterar status',
        description: err.message || 'Falha ao gravar no banco.',
      })
    }
  }

  const handleExcluir = async () => {
    if (!confirmarExclusao) return
    setExcluindo(true)
    try {
      const qtd = produtosPorCategoria.get(confirmarExclusao.nome) || 0
      await CategoriaService.excluir(confirmarExclusao.id, confirmarExclusao.nome, qtd)
      toast({ title: 'Categoria excluída', description: `"${confirmarExclusao.nome}" removida.` })
      setConfirmarExclusao(null)
      await carregar()
      onChanged?.()
    } catch (err: any) {
      toast({
        variant: 'destructive',
        title: 'Não foi possível excluir',
        description: err.message || 'Falha ao gravar no banco.',
      })
      setConfirmarExclusao(null)
    } finally {
      setExcluindo(false)
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-md bg-[#292524] border-[#44403C] text-stone-100">
          <DialogHeader>
            <DialogTitle className="text-lg font-black text-stone-100 flex items-center gap-2">
              <FolderPlus className="w-5 h-5 text-amber-500" />
              Gerenciar Categorias
            </DialogTitle>
            <DialogDescription className="text-xs text-stone-400">
              Categorias são exclusivas do seu estabelecimento. Renomear migra os produtos para o
              novo nome automaticamente; desativar esconde a categoria do cardápio sem apagar nada.
            </DialogDescription>
          </DialogHeader>

          {/* Criar nova */}
          <div className="flex gap-2">
            <Input
              value={novaNome}
              onChange={(e) => setNovaNome(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  handleCriar()
                }
              }}
              placeholder="Nome da nova categoria (ex.: Sanduíches)"
              aria-label="Nome da nova categoria"
              className="bg-[#1C1917] border-[#44403C] text-stone-100 text-xs h-9"
            />
            <Button
              onClick={handleCriar}
              disabled={criando || !novaNome.trim()}
              className="bg-amber-500 hover:bg-amber-600 text-stone-950 font-bold text-xs h-9 px-3"
            >
              {criando ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Criar'}
            </Button>
          </div>

          {/* Lista */}
          <div className="max-h-80 overflow-y-auto rounded-xl border border-[#44403C] divide-y divide-[#44403C]/60">
            {loading ? (
              <div className="py-8 flex justify-center">
                <Loader2 className="w-5 h-5 animate-spin text-amber-500" />
              </div>
            ) : categorias.length === 0 ? (
              <p className="py-8 text-center text-xs text-stone-400">
                Nenhuma categoria cadastrada ainda.
              </p>
            ) : (
              categorias.map((cat) => {
                const qtd = produtosPorCategoria.get(cat.nome) || 0
                const emEdicao = editandoId === cat.id
                return (
                  <div key={cat.id} className="p-2.5 flex items-center gap-2">
                    {emEdicao ? (
                      <>
                        <Input
                          value={editandoNome}
                          onChange={(e) => setEditandoNome(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              handleSalvarEdicao()
                            }
                          }}
                          aria-label={`Novo nome para ${cat.nome}`}
                          autoFocus
                          className="bg-[#1C1917] border-[#44403C] text-stone-100 text-xs h-8 flex-1"
                        />
                        <Button
                          size="sm"
                          onClick={handleSalvarEdicao}
                          disabled={salvandoEdicao || !editandoNome.trim()}
                          className="bg-amber-500 hover:bg-amber-600 text-stone-950 font-bold text-[11px] h-8 px-2"
                        >
                          {salvandoEdicao ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            'Salvar'
                          )}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setEditandoId(null)}
                          className="text-stone-400 text-[11px] h-8 px-2"
                        >
                          Cancelar
                        </Button>
                      </>
                    ) : (
                      <>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-xs font-bold ${cat.ativa ? 'text-stone-100' : 'text-stone-500 line-through'}`}
                            >
                              {cat.nome}
                            </span>
                            {!cat.ativa && (
                              <span className="text-[10px] text-stone-500">(inativa)</span>
                            )}
                          </div>
                          <span className="text-[10px] text-stone-500">
                            {qtd} produto{qtd === 1 ? '' : 's'}
                          </span>
                        </div>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => abrirEdicao(cat)}
                          aria-label={`Renomear categoria ${cat.nome}`}
                          title="Renomear (migra os produtos)"
                          className="h-8 w-8 p-0 text-stone-400 hover:text-amber-400"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </Button>
                        <Switch
                          checked={cat.ativa}
                          onCheckedChange={() => handleToggleAtiva(cat)}
                          aria-label={`${cat.ativa ? 'Desativar' : 'Ativar'} categoria ${cat.nome}`}
                          className="data-[state=checked]:bg-emerald-500"
                        />
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setConfirmarExclusao(cat)}
                          disabled={qtd > 0}
                          aria-label={`Excluir categoria ${cat.nome}`}
                          title={
                            qtd > 0 ? 'Mova os produtos antes de excluir' : 'Excluir categoria'
                          }
                          className="h-8 w-8 p-0 text-stone-400 hover:text-red-400 disabled:opacity-40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </>
                    )}
                  </div>
                )
              })
            )}
          </div>

          <DialogFooter className="pt-1">
            <Button
              variant="ghost"
              onClick={() => onOpenChange(false)}
              className="text-stone-400 text-xs"
            >
              Fechar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirmação de exclusão */}
      <AlertDialog
        open={!!confirmarExclusao}
        onOpenChange={(o) => !o && setConfirmarExclusao(null)}
      >
        <AlertDialogContent className="bg-[#292524] border-[#44403C] text-stone-100">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-stone-100">
              Excluir categoria "{confirmarExclusao?.nome}"?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-stone-400 text-xs">
              Esta ação não pode ser desfeita. Produtos não são afetados — a exclusão é bloqueada
              enquanto houver produtos na categoria.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="text-stone-300">Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleExcluir}
              disabled={excluindo}
              className="bg-red-600 hover:bg-red-700 text-white font-bold"
            >
              {excluindo ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Excluir'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
