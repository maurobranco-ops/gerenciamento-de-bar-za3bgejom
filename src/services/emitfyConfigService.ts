import { supabase } from '@/lib/supabase/client'

// Configuração Emitfy (NFC-e) gravada em configuracoes_bar (1 linha por tenant).
// Os segredos (api key/secret) NÃO são legíveis pelo navegador: o papel authenticated
// não tem SELECT nessas colunas. O Gerente vê só a máscara (RPC gerente_obter_emitfy_segredos)
// e grava via RPC gerente_salvar_emitfy_segredos.
const db = supabase as any

export type EmitfyAmbiente = 'sandbox' | 'producao'

export interface EmitfyConfigView {
  ambiente: EmitfyAmbiente
  sandboxApiKeyMascara: string | null
  sandboxApiSecretMascara: string | null
  sandboxCompanyId: string
  prodApiKeyMascara: string | null
  prodApiSecretMascara: string | null
  prodCompanyId: string
  lc116: string
  nbs: string
  codigoMunicipioServico: string
  aliquotaIss: number | null
}

export interface EmitfyConfigInput {
  ambiente: EmitfyAmbiente
  /** Segredos digitados agora: string vazia significa "manter o valor atual". */
  sandboxApiKey: string
  sandboxApiSecret: string
  prodApiKey: string
  prodApiSecret: string
  sandboxCompanyId: string
  prodCompanyId: string
  lc116: string
  nbs: string
  codigoMunicipioServico: string
  aliquotaIss: number | null
}

/** Aceita vírgula ou ponto; devolve número com ponto (até 2 casas, 0–100). */
export function parseAliquotaIss(raw: string): { valor: number | null; erro: string | null } {
  const texto = raw.trim().replace(',', '.')
  if (!texto) return { valor: null, erro: null }
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(texto)) {
    return { valor: null, erro: 'Use um número com até 2 casas decimais (ex.: 2,50).' }
  }
  const n = Number(texto)
  if (n > 100) return { valor: null, erro: 'A alíquota deve ser de no máximo 100%.' }
  return { valor: n, erro: null }
}

// Colunas não secretas. Os segredos emitfy_*_api_key/_api_secret ficam de fora de propósito.
const COLUNAS_EMITFY_PUBLICAS =
  'emitfy_ambiente, emitfy_sandbox_company_id, emitfy_prod_company_id, emitfy_lc116, emitfy_nbs, emitfy_codigo_municipio_servico, emitfy_aliquota_iss'

export const EmitfyConfigService = {
  async fetchEmitfyConfig(): Promise<EmitfyConfigView> {
    const [configRes, mascarasRes] = await Promise.all([
      db
        .from('configuracoes_bar')
        .select(COLUNAS_EMITFY_PUBLICAS)
        .eq('id', 'principal')
        .maybeSingle(),
      db.rpc('gerente_obter_emitfy_segredos'),
    ])

    if (configRes.error) throw configRes.error
    if (mascarasRes.error) throw mascarasRes.error

    const data = configRes.data
    const mascaras = (mascarasRes.data ?? {}) as Record<string, string | null>

    return {
      ambiente: data?.emitfy_ambiente === 'producao' ? 'producao' : 'sandbox',
      sandboxApiKeyMascara: mascaras.sandbox_api_key ?? null,
      sandboxApiSecretMascara: mascaras.sandbox_api_secret ?? null,
      sandboxCompanyId: data?.emitfy_sandbox_company_id ?? '',
      prodApiKeyMascara: mascaras.prod_api_key ?? null,
      prodApiSecretMascara: mascaras.prod_api_secret ?? null,
      prodCompanyId: data?.emitfy_prod_company_id ?? '',
      lc116: data?.emitfy_lc116 ?? '',
      nbs: data?.emitfy_nbs ?? '',
      codigoMunicipioServico: data?.emitfy_codigo_municipio_servico ?? '',
      aliquotaIss:
        data?.emitfy_aliquota_iss === null || data?.emitfy_aliquota_iss === undefined
          ? null
          : Number(data.emitfy_aliquota_iss),
    }
  },

  async saveEmitfyConfig(input: EmitfyConfigInput): Promise<void> {
    // Campos não secretos: gravação direta em configuracoes_bar (RLS: Gerente do tenant).
    const payload: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
      emitfy_ambiente: input.ambiente,
      emitfy_sandbox_company_id: input.sandboxCompanyId.trim() || null,
      emitfy_prod_company_id: input.prodCompanyId.trim() || null,
      emitfy_lc116: input.lc116.trim() || null,
      emitfy_nbs: input.nbs.trim() || null,
      emitfy_codigo_municipio_servico: input.codigoMunicipioServico.trim() || null,
      emitfy_aliquota_iss: input.aliquotaIss,
    }

    const { error } = await db
      .from('configuracoes_bar')
      .upsert({ id: 'principal', ...payload })
      .select('id')
      .single()

    if (error) throw error

    // Segredos: só pela RPC de Gerente. Campo em branco preserva o valor já salvo.
    const { error: rpcError } = await db.rpc('gerente_salvar_emitfy_segredos', {
      p_sandbox_api_key: input.sandboxApiKey.trim() || null,
      p_sandbox_api_secret: input.sandboxApiSecret.trim() || null,
      p_prod_api_key: input.prodApiKey.trim() || null,
      p_prod_api_secret: input.prodApiSecret.trim() || null,
    })

    if (rpcError) throw rpcError
  },
}
