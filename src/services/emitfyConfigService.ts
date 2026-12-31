import { supabase } from '@/lib/supabase/client'

// Configuração Emitfy (NFC-e) gravada em configuracoes_bar (1 linha por tenant).
// NFC-e é documento de MERCADORIA: usa regime tributário, CFOP e CSOSN/CST de ICMS.
// Campos de serviço (LC 116, NBS, código municipal, alíquota ISS) não se aplicam.
// Os segredos (api key/secret) NÃO são legíveis pelo navegador: o papel authenticated
// não tem SELECT nessas colunas. O Gerente vê só a máscara (RPC gerente_obter_emitfy_segredos)
// e grava via RPC gerente_salvar_emitfy_segredos.
//
// Regra fiscal (Simples Nacional/Paraíba — Anexo 121-A do RICMS/PB, SEFAZ-PB): na emissão
// futura, o código de tributação do ICMS sai completo como origem '0' + CSOSN do produto
// (fallback: emitfy_csosn_padrao deste tenant) — '0' + '102' => '0102', '0' + '500' => '0500'.
// DOCUMENTAÇÃO APENAS: a emissão NFC-e segue simulada (Partes 3–4 da integração).
const db = supabase as any

export type EmitfyAmbiente = 'sandbox' | 'producao'
export type EmitfyRegimeTributario = 'simples' | 'normal'

export interface EmitfyConfigView {
  ambiente: EmitfyAmbiente
  sandboxApiKeyMascara: string | null
  sandboxApiSecretMascara: string | null
  sandboxCompanyId: string
  prodApiKeyMascara: string | null
  prodApiSecretMascara: string | null
  prodCompanyId: string
  regimeTributario: EmitfyRegimeTributario
  cfopPadrao: string
  csosnPadrao: string
  cstPadrao: string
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
  regimeTributario: EmitfyRegimeTributario
  cfopPadrao: string
  csosnPadrao: string
  cstPadrao: string
}

// Colunas não secretas. Os segredos emitfy_*_api_key/_api_secret ficam de fora de propósito.
const COLUNAS_EMITFY_PUBLICAS =
  'emitfy_ambiente, emitfy_sandbox_company_id, emitfy_prod_company_id, emitfy_regime_tributario, emitfy_cfop_padrao, emitfy_csosn_padrao, emitfy_cst_padrao'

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
      regimeTributario: data?.emitfy_regime_tributario === 'normal' ? 'normal' : 'simples',
      cfopPadrao: data?.emitfy_cfop_padrao ?? '5102',
      csosnPadrao: data?.emitfy_csosn_padrao ?? '',
      cstPadrao: data?.emitfy_cst_padrao ?? '',
    }
  },

  async saveEmitfyConfig(input: EmitfyConfigInput): Promise<void> {
    // Campos não secretos: gravação direta em configuracoes_bar (RLS: Gerente do tenant).
    const payload: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
      emitfy_ambiente: input.ambiente,
      emitfy_sandbox_company_id: input.sandboxCompanyId.trim() || null,
      emitfy_prod_company_id: input.prodCompanyId.trim() || null,
      emitfy_regime_tributario: input.regimeTributario,
      emitfy_cfop_padrao: input.cfopPadrao.trim() || '5102',
      // Grava no CSOSN ou no CST conforme o regime; o outro fica nulo.
      emitfy_csosn_padrao:
        input.regimeTributario === 'simples' ? input.csosnPadrao.trim() || '102' : null,
      emitfy_cst_padrao:
        input.regimeTributario === 'normal' ? input.cstPadrao.trim() || '00' : null,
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
