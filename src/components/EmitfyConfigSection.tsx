import React, { useEffect, useState } from 'react'
import { Receipt, Save, CheckCircle2, ShieldCheck } from 'lucide-react'
import { useBar } from '../context/BarContext'
import { useToast } from '../hooks/use-toast'
import {
  EmitfyConfigService,
  EmitfyAmbiente,
  EmitfyConfigView,
  parseAliquotaIss,
} from '../services/emitfyConfigService'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Badge } from './ui/badge'

const VAZIO: EmitfyConfigView = {
  ambiente: 'sandbox',
  sandboxApiKeyMascara: null,
  sandboxApiSecretMascara: null,
  sandboxCompanyId: '',
  prodApiKeyMascara: null,
  prodApiSecretMascara: null,
  prodCompanyId: '',
  lc116: '',
  nbs: '',
  codigoMunicipioServico: '',
  aliquotaIss: null,
}

/** Seção "Emitfy (NFC-e)" da tela Configurações do Gerente (gravada em configuracoes_bar). */
export function EmitfyConfigSection() {
  const { checkRoleAccess } = useBar()
  const { toast } = useToast()
  const [carregado, setCarregado] = useState<EmitfyConfigView>(VAZIO)
  const [ambiente, setAmbiente] = useState<EmitfyAmbiente>('sandbox')
  // Segredos digitados agora: vazio = manter o valor salvo (nunca exibido inteiro)
  const [sandboxApiKey, setSandboxApiKey] = useState('')
  const [sandboxApiSecret, setSandboxApiSecret] = useState('')
  const [prodApiKey, setProdApiKey] = useState('')
  const [prodApiSecret, setProdApiSecret] = useState('')
  const [sandboxCompanyId, setSandboxCompanyId] = useState('')
  const [prodCompanyId, setProdCompanyId] = useState('')
  const [lc116, setLc116] = useState('')
  const [nbs, setNbs] = useState('')
  const [codigoMunicipio, setCodigoMunicipio] = useState('')
  const [aliquotaTexto, setAliquotaTexto] = useState('')
  const [erros, setErros] = useState<Record<string, string>>({})
  const [carregando, setCarregando] = useState(true)
  const [salvando, setSalvando] = useState(false)
  const [salvoOk, setSalvoOk] = useState(false)

  const aplicarView = (v: EmitfyConfigView) => {
    setCarregado(v)
    setAmbiente(v.ambiente)
    setSandboxCompanyId(v.sandboxCompanyId)
    setProdCompanyId(v.prodCompanyId)
    setLc116(v.lc116)
    setNbs(v.nbs)
    setCodigoMunicipio(v.codigoMunicipioServico)
    setAliquotaTexto(v.aliquotaIss === null ? '' : String(v.aliquotaIss).replace('.', ','))
  }

  useEffect(() => {
    let ativo = true
    EmitfyConfigService.fetchEmitfyConfig()
      .then((v) => {
        if (ativo) aplicarView(v)
      })
      .catch((err) => {
        console.error('Erro ao carregar configuração Emitfy:', err)
        if (ativo)
          toast({
            variant: 'destructive',
            title: 'Erro ao carregar a configuração Emitfy',
            description: err?.message || 'Tente recarregar a página.',
          })
      })
      .finally(() => {
        if (ativo) setCarregando(false)
      })
    return () => {
      ativo = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleSalvar = async () => {
    if (!checkRoleAccess(['Gerente'], 'alterar a configuração Emitfy')) return

    const novosErros: Record<string, string> = {}
    if (lc116.trim() && !/^\d{6}$/.test(lc116.trim())) {
      novosErros.lc116 = 'O item LC 116 deve ter exatamente 6 dígitos.'
    }
    if (nbs.trim() && !/^\d{9}$/.test(nbs.trim())) {
      novosErros.nbs = 'O código NBS deve ter exatamente 9 dígitos.'
    }
    const aliquota = parseAliquotaIss(aliquotaTexto)
    if (aliquota.erro) novosErros.aliquota = aliquota.erro
    setErros(novosErros)
    if (Object.keys(novosErros).length > 0) return

    setSalvando(true)
    setSalvoOk(false)
    try {
      await EmitfyConfigService.saveEmitfyConfig({
        ambiente,
        sandboxApiKey,
        sandboxApiSecret,
        prodApiKey,
        prodApiSecret,
        sandboxCompanyId,
        prodCompanyId,
        lc116,
        nbs,
        codigoMunicipioServico: codigoMunicipio,
        aliquotaIss: aliquota.valor,
      })
      setSandboxApiKey('')
      setSandboxApiSecret('')
      setProdApiKey('')
      setProdApiSecret('')
      aplicarView(await EmitfyConfigService.fetchEmitfyConfig())
      setSalvoOk(true)
      setTimeout(() => setSalvoOk(false), 3000)
      toast({ title: 'Configuração Emitfy salva' })
    } catch (err: any) {
      console.error('Erro ao salvar configuração Emitfy:', err)
      toast({
        variant: 'destructive',
        title: 'Erro ao salvar a configuração Emitfy',
        description: err?.message || 'Tente novamente.',
      })
    } finally {
      setSalvando(false)
    }
  }

  const campoSegredo = (
    id: string,
    label: string,
    valor: string,
    setValor: (v: string) => void,
    mascara: string | null,
  ) => (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs text-stone-300 font-semibold">
        {label}
      </Label>
      <Input
        id={id}
        type="password"
        value={valor}
        onChange={(e) => setValor(e.target.value)}
        placeholder={mascara ? 'Deixe em branco para manter' : 'Cole a credencial'}
        autoComplete="off"
        className="bg-[#1C1917] border-[#44403C] text-stone-100 text-xs font-mono"
      />
      <p className="text-[11px] text-stone-400">
        {mascara ? `Salvo: ${mascara}` : 'Nenhuma credencial salva.'}
      </p>
    </div>
  )

  const campoTexto = (
    id: string,
    label: string,
    valor: string,
    setValor: (v: string) => void,
    extra: React.ComponentProps<typeof Input> = {},
  ) => (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs text-stone-300 font-semibold">
        {label}
      </Label>
      <Input
        id={id}
        value={valor}
        onChange={(e) => setValor(e.target.value)}
        autoComplete="off"
        className="bg-[#1C1917] border-[#44403C] text-stone-100 text-xs font-mono"
        {...extra}
      />
    </div>
  )

  return (
    <section
      aria-labelledby="emitfy-titulo"
      className="p-5 rounded-2xl bg-[#292524] border border-[#44403C] space-y-4 shadow-sm"
    >
      <div className="flex items-center justify-between border-b border-[#44403C] pb-3">
        <div className="flex items-center gap-2">
          <Receipt className="w-5 h-5 text-amber-500" />
          <h3 id="emitfy-titulo" className="font-bold text-base text-stone-100">
            Emitfy (NFC-e)
          </h3>
          <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/40 text-[10px]">
            Exclusivo Gerente
          </Badge>
        </div>
        <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400">
          <ShieldCheck className="w-3.5 h-3.5" />
          Provedor: emitfy
        </span>
      </div>

      {carregando ? (
        <p className="text-xs text-stone-400">Carregando configuração Emitfy…</p>
      ) : (
        <div className="space-y-5 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="emitfy-ambiente" className="text-xs text-stone-300 font-semibold">
                Ambiente
              </Label>
              <select
                id="emitfy-ambiente"
                value={ambiente}
                onChange={(e) => setAmbiente(e.target.value as EmitfyAmbiente)}
                className="flex h-10 w-full rounded-md border border-[#44403C] bg-[#1C1917] px-3 text-xs text-stone-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
              >
                <option value="sandbox">Sandbox (testes)</option>
                <option value="producao">Produção</option>
              </select>
              <p className="text-[11px] text-stone-400">
                Ambiente ativo: {carregado.ambiente === 'producao' ? 'Produção' : 'Sandbox'}{' '}
                (salvo).
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <fieldset className="p-4 rounded-xl bg-[#1C1917] border border-[#44403C] space-y-3">
              <legend className="px-1 font-bold text-stone-200">Credenciais Sandbox</legend>
              {campoSegredo(
                'emitfy-sandbox-key',
                'API Key (Sandbox)',
                sandboxApiKey,
                setSandboxApiKey,
                carregado.sandboxApiKeyMascara,
              )}
              {campoSegredo(
                'emitfy-sandbox-secret',
                'API Secret (Sandbox)',
                sandboxApiSecret,
                setSandboxApiSecret,
                carregado.sandboxApiSecretMascara,
              )}
              {campoTexto(
                'emitfy-sandbox-company',
                'Company ID (Sandbox)',
                sandboxCompanyId,
                setSandboxCompanyId,
              )}
            </fieldset>

            <fieldset className="p-4 rounded-xl bg-[#1C1917] border border-[#44403C] space-y-3">
              <legend className="px-1 font-bold text-stone-200">Credenciais Produção</legend>
              {campoSegredo(
                'emitfy-prod-key',
                'API Key (Produção)',
                prodApiKey,
                setProdApiKey,
                carregado.prodApiKeyMascara,
              )}
              {campoSegredo(
                'emitfy-prod-secret',
                'API Secret (Produção)',
                prodApiSecret,
                setProdApiSecret,
                carregado.prodApiSecretMascara,
              )}
              {campoTexto(
                'emitfy-prod-company',
                'Company ID (Produção)',
                prodCompanyId,
                setProdCompanyId,
              )}
            </fieldset>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              {campoTexto('emitfy-lc116', 'Item LC 116 (6 dígitos)', lc116, setLc116, {
                inputMode: 'numeric',
                maxLength: 6,
                placeholder: '000000',
                'aria-invalid': !!erros.lc116,
                'aria-describedby': erros.lc116 ? 'emitfy-lc116-erro' : undefined,
              })}
              {erros.lc116 && (
                <p id="emitfy-lc116-erro" className="text-[11px] text-red-400">
                  {erros.lc116}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              {campoTexto('emitfy-nbs', 'NBS (9 dígitos)', nbs, setNbs, {
                inputMode: 'numeric',
                maxLength: 9,
                placeholder: '000000000',
                'aria-invalid': !!erros.nbs,
                'aria-describedby': erros.nbs ? 'emitfy-nbs-erro' : undefined,
              })}
              {erros.nbs && (
                <p id="emitfy-nbs-erro" className="text-[11px] text-red-400">
                  {erros.nbs}
                </p>
              )}
            </div>

            {campoTexto(
              'emitfy-codigo-municipio',
              'Código municipal de serviço',
              codigoMunicipio,
              setCodigoMunicipio,
            )}

            <div className="space-y-1.5">
              {campoTexto(
                'emitfy-aliquota-iss',
                'Alíquota ISS (%)',
                aliquotaTexto,
                setAliquotaTexto,
                {
                  inputMode: 'decimal',
                  placeholder: 'Ex.: 2,50',
                  'aria-invalid': !!erros.aliquota,
                  'aria-describedby': erros.aliquota ? 'emitfy-aliquota-erro' : undefined,
                },
              )}
              <p className="text-[11px] text-stone-400">Aceita vírgula; é salva com ponto.</p>
              {erros.aliquota && (
                <p id="emitfy-aliquota-erro" className="text-[11px] text-red-400">
                  {erros.aliquota}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center justify-end gap-3">
            <Button
              type="button"
              disabled={salvando}
              onClick={handleSalvar}
              className="bg-amber-500 hover:bg-amber-600 text-stone-950 font-bold text-xs"
            >
              {salvoOk ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-stone-950" />
                  Salvo!
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  {salvando ? 'Salvando…' : 'Salvar Configuração Emitfy'}
                </>
              )}
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
