import { Loader2, LogOut, UserRound } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

interface ModalIdentificacaoClienteProps {
  open: boolean
  mesaNum: number
  nome: string
  onNomeChange: (v: string) => void
  onConfirmar: () => void
  onSairDaMesa: () => void
  salvando: boolean
}

/**
 * Modal BLOQUEANTE de identificação do cliente na abertura da mesa por QR.
 *
 * Sem botão X, sem fechar por toque fora e sem fechar por Escape: enquanto o
 * atendimento não for iniciado (RPC iniciar_atendimento_online na confirmação
 * do nome), o cliente não navega pelo cardápio — as únicas saídas são
 * confirmar o nome ou "Sair da mesa" (que limpa a sessão anônima e leva à tela
 * de leitura do QR Code).
 */
export function ModalIdentificacaoCliente({
  open,
  mesaNum,
  nome,
  onNomeChange,
  onConfirmar,
  onSairDaMesa,
  salvando,
}: ModalIdentificacaoClienteProps) {
  return (
    <Dialog open={open}>
      <DialogContent
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
        onPointerDownOutside={(e) => e.preventDefault()}
        onFocusOutside={(e) => e.preventDefault()}
        onOpenAutoFocus={(e) => {
          // Foco no input do nome ao abrir (acessibilidade: o diálogo move o
          // foco para dentro de si, no campo que o cliente precisa preencher).
          e.preventDefault()
          document.getElementById('nome-cliente-modal')?.focus()
        }}
        className="max-w-sm bg-[#292524] border-[#44403C] text-stone-100 p-5 sm:p-6 [&>button:last-of-type]:hidden"
      >
        <DialogHeader>
          <div className="mx-auto mb-1 flex h-12 w-12 items-center justify-center rounded-full bg-amber-500/15 border border-amber-500/40">
            <UserRound className="h-6 w-6 text-amber-400" aria-hidden="true" />
          </div>
          <DialogTitle className="text-center text-lg font-black text-stone-100">
            Bem-vindo à Mesa {mesaNum}!
          </DialogTitle>
          <DialogDescription className="text-center text-sm text-stone-300">
            Para começar seu atendimento, informe seu nome — ele identifica a comanda da sua mesa.
          </DialogDescription>
        </DialogHeader>

        <form
          className="space-y-4 pt-1"
          onSubmit={(e) => {
            e.preventDefault()
            if (!salvando) onConfirmar()
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="nome-cliente-modal" className="text-xs text-stone-300 font-semibold">
              Seu nome para a comanda:
            </Label>
            <Input
              id="nome-cliente-modal"
              value={nome}
              onChange={(e) => onNomeChange(e.target.value)}
              placeholder="Ex: João da Silva..."
              autoComplete="name"
              maxLength={60}
              className="bg-[#1C1917] border-[#44403C] text-sm text-stone-100"
            />
          </div>

          <div className="flex flex-col gap-2 pt-1">
            <Button
              type="submit"
              disabled={salvando || !nome.trim()}
              className="w-full bg-amber-500 hover:bg-amber-600 text-stone-950 font-black text-sm h-11 shadow-md shadow-amber-950/40"
            >
              {salvando ? (
                <>
                  <Loader2 className="w-4 h-4 mr-1.5 animate-spin" aria-hidden="true" />
                  Abrindo a mesa...
                </>
              ) : (
                'Entrar na mesa'
              )}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={onSairDaMesa}
              disabled={salvando}
              className="w-full text-stone-400 hover:bg-stone-800 hover:text-stone-200 text-xs h-10"
            >
              <LogOut className="w-4 h-4 mr-1.5" aria-hidden="true" />
              Sair da mesa
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
