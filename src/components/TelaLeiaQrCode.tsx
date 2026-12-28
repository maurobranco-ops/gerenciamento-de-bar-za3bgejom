import { QrCode } from 'lucide-react'

/**
 * Tela exibida no /pedido anônimo quando a URL NÃO traz a mesa (?mesa= ou
 * /pedido/:numero). O cliente só entra pela leitura do QR Code da mesa —
 * sem lista de mesas e sem campo de número (decisão do usuário).
 *
 * Também é o destino do "sair da mesa"/novo atendimento (executarSaidaMesa e
 * handleIniciarNovoAtendimentoPosFechamento navegam para /pedido sem mesa).
 */
export function TelaLeiaQrCode() {
  return (
    <div
      className="min-h-dvh bg-[#1C1917] text-[#F5F5F4] flex flex-col items-center justify-center gap-5 px-6 text-center"
      role="status"
    >
      <div className="w-20 h-20 rounded-3xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center shrink-0">
        <QrCode className="w-10 h-10 text-amber-400" aria-hidden="true" />
      </div>

      <h1 className="text-xl font-black leading-snug">
        Leia o QR Code da mesa para fazer seu pedido
      </h1>

      <p className="max-w-sm text-sm text-stone-300 leading-relaxed">
        Aponte a câmera do seu celular para o QR Code que está na sua mesa. O cardápio abre direto
        na mesa certa.
      </p>

      <p className="max-w-sm text-xs text-stone-400 leading-relaxed">
        Não é possível escolher a mesa manualmente — a leitura do QR Code garante que seu pedido
        chegue à mesa correta. Dúvidas? Chame o garçom.
      </p>
    </div>
  )
}
