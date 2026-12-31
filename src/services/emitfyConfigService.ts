import { supabase } from '@/lib/supabase/client'

// Configuração Emitfy (NFC-e) gravada em configuracoes_bar (1 linha por tenant).
// A RLS da tabela limita leitura/escrita ao estabelecimento do usuário; a escrita é Gerente.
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

/**
 * Máscara de segredo: mostra só o final (ex.: ••••••a1b2). Valores curtos
 * não exibem nenhum caractere real, para não revelar o segredo inteiro.
 */
export function mascararSegredo(valor: string | null | undefined): string | null {
  const v = (valor ?? '').trim()
  if (!v) return null
  const final = v.length >= 8 ? v.slice(-4) : ''
  return `••••••${final}`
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

const COLUNAS_EMITFY =
  'emitfy_ambiente, emitfy_sandbox_api_key, emitfy_sandbox_api_secret, emitfy_sandbox_company_id, emitfy_prod_api_key, emitfy_prod_api_secret, emitfy_prod_company_id, emitfy_lc116, emitfy_nbs, emitfy_codigo_municipio_servico, emitfy_aliquota_iss'

export const EmitfyConfigService = {
  async fetchEmitfyConfig(): Promise<EmitfyConfigView> {
    const { data, error } = await db
      .from('configuracoes_bar')
      .select(COLUNAS_EMITFY)
      .eq('id', 'principal')
      .maybeSingle()

    if (error) throw error

    // Os segredos chegam ao navegador só para gerar a máscara; a tela nunca os exibe inteiros.
    return {
      ambiente: data?.emitfy_ambiente === 'producao' ? 'producao' : 'sandbox',
      sandboxApiKeyMascara: mascararSegredo(data?.emitfy_sandbox_api_key),
      sandboxApiSecretMascara: mascararSegredo(data?.emitfy_sandbox_api_secret),
      sandboxCompanyId: data?.emitfy_sandbox_company_id ?? '',
      prodApiKeyMascara: mascararSegredo(data?.emitfy_prod_api_key),
      prodApiSecretMascara: mascararSegredo(data?.emitfy_prod_api_secret),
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

    // Segredo em branco não sobrescreve o valor já salvo.
    const segredos: [string, string][] = [
      ['emitfy_sandbox_api_key', input.sandboxApiKey],
      ['emitfy_sandbox_api_secret', input.sandboxApiSecret],
      ['emitfy_prod_api_key', input.prodApiKey],
      ['emitfy_prod_api_secret', input.prodApiSecret],
    ]
    for (const [coluna, valor] of segredos) {
      const t = valor.trim()
      if (t) payload[coluna] = t
    }

    const { error } = await db
      .from('configuracoes_bar')
      .upsert({ id: 'principal', ...payload })
      .select('id')
      .single()

    if (error) throw error
  },
}
