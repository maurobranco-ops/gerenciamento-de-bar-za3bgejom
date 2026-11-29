// Códigos de erro padronizados que as RPCs do caminho anônimo do /pedido
// (iniciar_atendimento_online, enviar_pedido_online, solicitar_conta_mesa)
// devolvem no campo `codigo` do JSONB de retorno.
export const CONTEXTO_NAO_RESOLVIDO = 'CONTEXTO_NAO_RESOLVIDO'
export const ESTABELECIMENTO_DIFERENTE = 'ESTABELECIMENTO_DIFERENTE'

// Mensagem exibida ao cliente quando o header x-tenant não chega ao banco
// (sessão anônima perdeu o contexto): orientação é reabrir pelo QR Code da mesa.
export const CONTEXTO_NAO_RESOLVIDO_MENSAGEM =
  'Não foi possível identificar o estabelecimento — reabra pelo QR Code da mesa'
