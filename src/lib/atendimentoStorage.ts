/**
 * Gerenciamento do atendimento ativo no aparelho do cliente (multi-tenant).
 * As chaves são por tenant: `atendimento_{tenantId}` e `active_cmd_mesa_{tenantId}_{mesa}`,
 * de modo que o atendimento salvo nunca vaza entre estabelecimentos.
 *
 * Correção do vazamento 3 (v0.0.99): as chaves legadas sem tenant
 * (`rachide_atendimento_ativo` e `rachide_active_cmd_mesa_X`) NUNCA são lidas
 * para resolver atendimento. Elas só entram em cena UMA VEZ, na migração
 * (migrarAtendimentoLegado), e a adoção exige prova ao vivo no banco: a comanda
 * legada precisa existir SOB O TENANT RESOLVIDO (RLS anon comandas_select_anon_mesa
 * só devolve linhas do tenant dos headers x-tenant/x-mesa) e na MESMA MESA.
 * Sem essa prova (outro tenant, outra mesa, tenant não resolvido), o valor
 * legado é DESCARTADO sem nunca ser usado. Depois da migração, as chaves legadas
 * saem do localStorage e nenhum caminho de leitura as consulta de novo.
 */
import { supabase } from '@/lib/supabase/client'

export interface AtendimentoAtivoLocal {
  mesaNumero: number
  comandaId: string
  clienteNome?: string
  abertoEm: string
  ultimoAcessoEm: string
}

const LEGACY_STORAGE_KEY = 'rachide_atendimento_ativo'

const legacyCmdKeyForMesa = (mesaNumero: number) => `rachide_active_cmd_mesa_${mesaNumero}`

const atendimentoKey = (tenantId: string) => `atendimento_${tenantId}`

const cmdMesaKey = (tenantId: string, mesaNumero: number) =>
  `active_cmd_mesa_${tenantId}_${mesaNumero}`

const comandaIdPadraoDaMesa = (mesaNumero: number) =>
  `cmd-${mesaNumero < 10 ? `0${mesaNumero}` : mesaNumero}`

// Tenant conhecido por mesa (preenchido na resolução anônima via RPC e nas
// gravações com tenant explícito) e tenant em uso no momento (última gravação).
const tenantPorMesa = new Map<number, string>()
const tenantAtual: { v: string | null } = { v: null }

/** Registra qual tenant pertence a uma mesa (chamado quando o tenant é resolvido). */
export function registrarTenantDaMesa(
  mesaNumero: number,
  tenantId: string | null | undefined,
): void {
  if (!mesaNumero || mesaNumero <= 0 || !tenantId) return
  tenantPorMesa.set(mesaNumero, tenantId)
}

/** Registra o tenant em uso no momento (última gravação com tenant explícito). */
export function registrarTenantAtual(tenantId: string | null | undefined): void {
  tenantAtual.v = tenantId || null
}

/**
 * Resolve o tenant para leitura/escrita: explícito > conhecido da mesa > último usado.
 * Sem tenant resolvido, NÃO lê nem grava nada — evita vazamento entre estabelecimentos.
 */
function resolveTenant(tenantId?: string | null, mesaNumero?: number): string | null {
  if (tenantId) return tenantId
  if (mesaNumero && mesaNumero > 0) {
    const daMesa = tenantPorMesa.get(mesaNumero)
    if (daMesa) return daMesa
  }
  return tenantAtual.v
}

function parsePayload(raw: string | null): AtendimentoAtivoLocal | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as AtendimentoAtivoLocal
    if (parsed && typeof parsed.mesaNumero === 'number' && parsed.mesaNumero > 0) {
      return parsed
    }
    return null
  } catch {
    return null
  }
}

/** Descarta as chaves legadas (sem tenant) do aparelho — elas nunca são reutilizadas. */
function descartarLegado(mesaNumero: number): void {
  try {
    localStorage.removeItem(LEGACY_STORAGE_KEY)
    localStorage.removeItem(legacyCmdKeyForMesa(mesaNumero))
  } catch {
    // Ignora falhas de storage
  }
}

// Migração única em andamento/concluída (deduplica chamadas paralelas — StrictMode).
let migracaoEmVoo: Promise<AtendimentoAtivoLocal | null> | null = null
let migracaoChave = ''

/**
 * Migração ÚNICA do atendimento legado (chaves SEM tenant do piloto) para as
 * chaves com escopo de tenant. Chamada quando o tenant da mesa já foi resolvido.
 *
 * Regra: a comanda da chave legada só é adotada quando existe NO BANCO sob o
 * tenant resolvido E na mesma mesa — a leitura de `comandas` passa pela RLS
 * anon `comandas_select_anon_mesa`, que só devolve linhas do tenant dos headers
 * x-tenant/x-mesa; comanda de OUTRO estabelecimento não retorna e o valor
 * legado é descartado sem nunca ser usado (era o vazamento entre tenants).
 * Em erro de rede a migração não descarta nada — pode ser refeita na próxima
 * carga. Retorna o atendimento migrado (null quando nada foi adotado).
 */
export function migrarAtendimentoLegado(
  tenantId: string | null | undefined,
  mesaNumero: number | null | undefined,
): Promise<AtendimentoAtivoLocal | null> {
  const mesa = mesaNumero && mesaNumero > 0 ? mesaNumero : 0
  if (!mesa) return Promise.resolve(null)

  const chaveUnica = `${tenantId || ''}|${mesa}`
  if (migracaoEmVoo && migracaoChave === chaveUnica) return migracaoEmVoo
  migracaoChave = chaveUnica

  migracaoEmVoo = (async () => {
    try {
      let legadoJson: AtendimentoAtivoLocal | null = null
      let legadoCmd: string | null = null
      try {
        legadoJson = parsePayload(localStorage.getItem(LEGACY_STORAGE_KEY))
        const bruto = localStorage.getItem(legacyCmdKeyForMesa(mesa))
        if (bruto && bruto.trim()) legadoCmd = bruto.trim()
      } catch {
        // Storage indisponível: nada a migrar
      }

      if (!legadoJson && !legadoCmd) return null

      // Sem tenant resolvido NÃO há como provar "mesmo tenant": descarta —
      // o atendimento NUNCA é resolvido apenas pelo número da mesa.
      if (!tenantId) {
        descartarLegado(mesa)
        return null
      }

      const candidatoComanda = legadoCmd || legadoJson?.comandaId || null
      if (!candidatoComanda) {
        descartarLegado(mesa)
        return null
      }

      // Prova ao vivo no banco: os headers x-tenant/x-mesa já registrados
      // (registrarTenantResolvido + definirMesaAnonima) fazem a RLS anon
      // devolver APENAS comandas do tenant resolvido.
      const { data: cmd, error } = await (supabase as any)
        .from('comandas')
        .select('id, mesa_numero, cliente_nome, status, aberta_em')
        .eq('id', candidatoComanda)
        .maybeSingle()

      if (error) {
        // Falha transitória: não descarta (migração pode ser refeita depois),
        // mas também NÃO usa o valor legado.
        console.warn('Migração do atendimento legado: leitura de comandas falhou:', error.message)
        return null
      }
      if (!cmd || cmd.mesa_numero !== mesa) {
        // Comanda de OUTRO estabelecimento (RLS não devolveu) ou de outra mesa:
        // descarta sem usar — nunca atravessa tenants.
        descartarLegado(mesa)
        return null
      }

      const mesmoMesaJson = legadoJson && legadoJson.mesaNumero === mesa ? legadoJson : null
      const payload: AtendimentoAtivoLocal = {
        mesaNumero: mesa,
        comandaId: cmd.id,
        clienteNome: mesmoMesaJson?.clienteNome || cmd.cliente_nome || undefined,
        abertoEm: mesmoMesaJson?.abertoEm || cmd.aberta_em || new Date().toISOString(),
        ultimoAcessoEm: new Date().toISOString(),
      }
      try {
        localStorage.setItem(atendimentoKey(tenantId), JSON.stringify(payload))
        localStorage.setItem(cmdMesaKey(tenantId, mesa), payload.comandaId)
      } catch {
        // Ignora falhas de storage (ex: modo privado restrito)
      }
      descartarLegado(mesa)
      registrarTenantDaMesa(mesa, tenantId)
      registrarTenantAtual(tenantId)
      return payload
    } finally {
      migracaoEmVoo = null
    }
  })()

  return migracaoEmVoo
}

export const AtendimentoStorage = {
  /**
   * Lê o atendimento ativo do tenant informado. Sem tenant resolvível (explícito
   * ou pela mesa), não lê nada — o tenant é resolvido pela mesa via ?mesa=X antes.
   * Nenhuma chave legada (sem tenant) é consultada aqui: a adoção de valores
   * antigos acontece SOMENTE em migrarAtendimentoLegado, com prova no banco.
   */
  get(tenantId?: string | null, mesaNumero?: number): AtendimentoAtivoLocal | null {
    const tenant = resolveTenant(tenantId, mesaNumero)
    if (!tenant) return null
    try {
      const own = parsePayload(localStorage.getItem(atendimentoKey(tenant)))
      if (own) {
        registrarTenantDaMesa(own.mesaNumero, tenant)
        return own
      }
      return null
    } catch {
      return null
    }
  },

  set(
    tenantId: string | null | undefined,
    data: { mesaNumero: number; comandaId?: string; clienteNome?: string },
  ): void {
    if (!tenantId) return
    registrarTenantDaMesa(data.mesaNumero, tenantId)
    registrarTenantAtual(tenantId)
    try {
      const existing = this.get(tenantId, data.mesaNumero)
      const comandaId =
        data.comandaId || existing?.comandaId || comandaIdPadraoDaMesa(data.mesaNumero)
      const agora = new Date().toISOString()

      const payload: AtendimentoAtivoLocal = {
        mesaNumero: data.mesaNumero,
        comandaId,
        clienteNome: data.clienteNome || existing?.clienteNome,
        abertoEm: existing?.mesaNumero === data.mesaNumero ? existing.abertoEm : agora,
        ultimoAcessoEm: agora,
      }

      localStorage.setItem(atendimentoKey(tenantId), JSON.stringify(payload))
      localStorage.setItem(cmdMesaKey(tenantId, data.mesaNumero), comandaId)
      // Legado (sem tenant) sai de circulação em qualquer gravação nova
      localStorage.removeItem(LEGACY_STORAGE_KEY)
      localStorage.removeItem(legacyCmdKeyForMesa(data.mesaNumero))
    } catch {
      // Ignora falhas de storage (ex: modo privado restrito)
    }
  },

  clear(tenantId?: string | null, mesaNumero?: number): void {
    const tenant = resolveTenant(tenantId, mesaNumero)
    try {
      if (tenant) {
        localStorage.removeItem(atendimentoKey(tenant))
      }
      localStorage.removeItem(LEGACY_STORAGE_KEY)
      if (mesaNumero && mesaNumero > 0) {
        localStorage.removeItem(legacyCmdKeyForMesa(mesaNumero))
      }
    } catch {
      // Ignora falhas de storage
    }
  },

  /**
   * Comanda ativa da mesa — SOMENTE de chaves com escopo de tenant. Não há
   * fallback legado: sem tenant, sem valor. A migração de aparelhos antigos
   * acontece em migrarAtendimentoLegado (com prova no banco), nunca aqui.
   */
  getComandaIdForMesa(tenantId: string | null | undefined, mesaNumero: number): string {
    const tenant = resolveTenant(tenantId, mesaNumero)
    if (tenant) {
      try {
        const v = localStorage.getItem(cmdMesaKey(tenant, mesaNumero))
        if (v) return v
        const att = parsePayload(localStorage.getItem(atendimentoKey(tenant)))
        if (att && att.mesaNumero === mesaNumero && att.comandaId) return att.comandaId
      } catch {
        // Segue para o fallback padrão
      }
    }
    return comandaIdPadraoDaMesa(mesaNumero)
  },
}
