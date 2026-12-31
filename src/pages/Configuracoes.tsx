import React, { useState, useEffect, useRef } from 'react'
import {
  Settings,
  Percent,
  Truck,
  Building,
  Printer,
  Save,
  RotateCcw,
  ShieldCheck,
  CheckCircle2,
  Phone,
  MapPin,
  HelpCircle,
  QrCode,
  Palette,
  Image as ImageIcon,
  Upload,
  Trash2,
} from 'lucide-react'
import { useBar } from '../context/BarContext'
import { BarSettings } from '../types/bar'
import { EstabelecimentoService } from '../services/estabelecimentoService'
import { BarService } from '../services/barService'
import { COR_PRIMARIA_PADRAO, isHexColorValid, normalizeHexColor } from '../lib/corMarca'
import { useToast } from '../hooks/use-toast'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Label } from '../components/ui/label'
import { Switch } from '../components/ui/switch'
import { Badge } from '../components/ui/badge'
import { EmitfyConfigSection } from '../components/EmitfyConfigSection'

export default function Configuracoes() {
  const { settings, updateSettings, checkRoleAccess } = useBar()
  const { toast } = useToast()
  const [formData, setFormData] = useState<BarSettings>(settings)
  const [isSaving, setIsSaving] = useState(false)
  const [savedSuccess, setSavedSuccess] = useState(false)
  // Cor de marca editável pelo GERENTE (aplicada como destaque do estabelecimento logado)
  const [corPrimaria, setCorPrimaria] = useState<string>(
    normalizeHexColor(settings.corPrimaria) || COR_PRIMARIA_PADRAO,
  )
  const [isSavingCor, setIsSavingCor] = useState(false)
  const [corSalvaSucesso, setCorSalvaSucesso] = useState(false)
  const [erroCor, setErroCor] = useState('')
  // Logo do estabelecimento (tenant) — upload para o bucket público "logos", caminho por tenant
  const [logoUrl, setLogoUrl] = useState<string | null>(settings?.logoUrl ?? null)
  const [isUploadingLogo, setIsUploadingLogo] = useState(false)
  const [isRemovingLogo, setIsRemovingLogo] = useState(false)
  const logoFileInputRef = useRef<HTMLInputElement>(null)

  // Reflete a cor vinda do banco quando as configurações carregam/trocam de estabelecimento
  useEffect(() => {
    if (settings?.corPrimaria) {
      setCorPrimaria(normalizeHexColor(settings.corPrimaria) || COR_PRIMARIA_PADRAO)
    }
  }, [settings?.corPrimaria])

  const handleSalvarCor = async () => {
    setErroCor('')
    if (!isHexColorValid(corPrimaria)) {
      setErroCor('Cor inválida: use o formato #RRGGBB (ex.: #f59e0b).')
      return
    }
    if (!checkRoleAccess(['Gerente'], 'alterar a cor de marca do estabelecimento')) return

    setIsSavingCor(true)
    setCorSalvaSucesso(false)
    try {
      await EstabelecimentoService.gerenteDefinirCorMarca(corPrimaria.trim().toLowerCase())
      await updateSettings({ corPrimaria: corPrimaria.trim().toLowerCase() })
      setCorSalvaSucesso(true)
      setTimeout(() => setCorSalvaSucesso(false), 3000)
    } catch (err: any) {
      console.error('Erro ao salvar cor de marca:', err)
      setErroCor(err?.message || 'Não foi possível salvar a cor. Tente novamente.')
    } finally {
      setIsSavingCor(false)
    }
  }

  // Reflete a logo vinda do banco quando as configurações carregam/trocam de estabelecimento
  useEffect(() => {
    setLogoUrl(settings?.logoUrl ?? null)
  }, [settings?.logoUrl])

  // Sincroniza estado local quando as configurações carregam do banco
  useEffect(() => {
    if (settings) {
      setFormData(settings)
    }
  }, [settings])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!checkRoleAccess(['Gerente'], 'alterar configurações gerais do bar')) return

    setIsSaving(true)
    setSavedSuccess(false)
    try {
      const ok = await updateSettings(formData)
      if (ok) {
        setSavedSuccess(true)
        setTimeout(() => setSavedSuccess(false), 3000)
      }
    } finally {
      setIsSaving(false)
    }
  }

  const handleResetToCurrent = () => {
    setFormData(settings)
  }

  // Upload da logo: aceita PNG/JPG/SVG até ~2MB; grava no bucket "logos" com caminho por tenant
  const handleSelecionarLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    // permite re-selecionar o mesmo arquivo depois
    e.target.value = ''
    if (!file) return

    if (!checkRoleAccess(['Gerente'], 'alterar a logo do estabelecimento')) return

    const mimesAceitos = ['image/png', 'image/jpeg', 'image/svg+xml']
    if (!mimesAceitos.includes((file.type || '').toLowerCase())) {
      toast({
        variant: 'destructive',
        title: 'Formato não aceito',
        description: 'Envie um arquivo PNG, JPG ou SVG.',
      })
      return
    }
    if (file.size > 2 * 1024 * 1024) {
      toast({
        variant: 'destructive',
        title: 'Arquivo muito grande',
        description: 'O tamanho máximo da logo é 2 MB.',
      })
      return
    }

    setIsUploadingLogo(true)
    try {
      const { logoUrl: novaUrl } = await BarService.uploadLogo(file)
      setLogoUrl(novaUrl)
      await updateSettings({ logoUrl: novaUrl })
      toast({
        title: 'Logo atualizada!',
        description: 'A nova logo já aparece no menu lateral e no cabeçalho.',
      })
    } catch (err: any) {
      console.error('Erro ao enviar logo:', err)
      toast({
        variant: 'destructive',
        title: 'Erro ao enviar a logo',
        description: err?.message || 'Não foi possível salvar a logo. Tente novamente.',
      })
    } finally {
      setIsUploadingLogo(false)
    }
  }

  // Remove a logo: limpa logo_url e apaga o arquivo antigo do bucket
  const handleRemoverLogo = async () => {
    if (!checkRoleAccess(['Gerente'], 'remover a logo do estabelecimento')) return

    setIsRemovingLogo(true)
    try {
      await BarService.removeLogo()
      setLogoUrl(null)
      await updateSettings({ logoUrl: null })
      toast({
        title: 'Logo removida',
        description: 'O ícone padrão voltou a ser exibido no menu e no cabeçalho.',
      })
    } catch (err: any) {
      console.error('Erro ao remover logo:', err)
      toast({
        variant: 'destructive',
        title: 'Erro ao remover a logo',
        description: err?.message || 'Não foi possível remover a logo. Tente novamente.',
      })
    } finally {
      setIsRemovingLogo(false)
    }
  }

  return (
    <div className="space-y-6 animate-fade-in-up max-w-5xl">
      {/* Header */}
      <div className="p-5 rounded-2xl bg-[#292524] border border-[#44403C] flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-500">
              <Settings className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-xl font-black text-stone-100 flex items-center gap-2">
                {`Configurações Gerais do ${settings?.nomeFantasia ?? 'Estabelecimento'}`}
                <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/40 text-xs font-bold">
                  Exclusivo Gerente
                </Badge>
              </h2>
              <p className="text-xs text-stone-400 mt-1">
                Ajuste de taxas de serviço e delivery, recebimento Pix, dados cadastrais do emitente
                fiscal e impressoras.
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Badge
            variant="outline"
            className="bg-[#1C1917] text-emerald-400 border-emerald-500/30 text-xs py-1.5 px-3 flex items-center gap-1.5"
          >
            <ShieldCheck className="w-4 h-4 text-emerald-500" />
            Persistido em configuracoes_bar (Supabase)
          </Badge>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Bloco 1: Taxas do Bar e Delivery */}
        <div className="p-5 rounded-2xl bg-[#292524] border border-[#44403C] space-y-4 shadow-sm">
          <div className="flex items-center gap-2 border-b border-[#44403C] pb-3">
            <Percent className="w-5 h-5 text-amber-500" />
            <h3 className="font-bold text-base text-stone-100">Taxas e Serviços Operacionais</h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="space-y-1.5">
              <Label className="text-xs text-stone-300 font-semibold flex items-center gap-1.5">
                <span>Taxa de Serviço Padrão das Comandas (%)</span>
              </Label>
              <div className="relative">
                <Input
                  type="number"
                  step="0.5"
                  min="0"
                  max="30"
                  value={formData.taxaServicoPadrao}
                  onChange={(e) =>
                    setFormData((prev) => ({
                      ...prev,
                      taxaServicoPadrao: parseFloat(e.target.value) || 0,
                    }))
                  }
                  className="bg-[#1C1917] border-[#44403C] text-stone-100 text-sm font-bold tabular-nums pr-8"
                  required
                />
                <span className="absolute right-3 top-2.5 text-stone-400 font-bold">%</span>
              </div>
              <p className="text-[11px] text-stone-400">
                Aplicada automaticamente quando a comanda estiver com a opção &quot;Incluir Taxa de
                Serviço&quot; marcada. Padrão sugerido: 10%.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs text-stone-300 font-semibold flex items-center gap-1.5">
                <Truck className="w-4 h-4 text-amber-500" />
                <span>Taxa de Entrega Padrão (Delivery On-line) (R$)</span>
              </Label>
              <div className="relative">
                <Input
                  type="number"
                  step="0.50"
                  min="0"
                  value={formData.taxaEntregaDelivery}
                  onChange={(e) =>
                    setFormData((prev) => ({
                      ...prev,
                      taxaEntregaDelivery: parseFloat(e.target.value) || 0,
                    }))
                  }
                  className="bg-[#1C1917] border-[#44403C] text-stone-100 text-sm font-bold tabular-nums pl-9"
                  required
                />
                <span className="absolute left-3 top-2.5 text-stone-400 font-bold">R$</span>
              </div>
              <p className="text-[11px] text-stone-400">
                Valor padrão para pedidos solicitados via QR Code / Web App no modo Delivery /
                Retirada.
              </p>
            </div>
          </div>
        </div>

        {/* Bloco 2: Cor de marca do estabelecimento (Gerente) */}
        <div className="p-5 rounded-2xl bg-[#292524] border border-[#44403C] space-y-4 shadow-sm">
          <div className="flex items-center gap-2 border-b border-[#44403C] pb-3">
            <Palette className="w-5 h-5 text-amber-500" />
            <h3 className="font-bold text-base text-stone-100 flex items-center gap-2">
              Cor de Marca do Estabelecimento
              <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/40 text-xs font-bold">
                Exclusivo Gerente
              </Badge>
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start text-xs">
            <div className="space-y-1.5">
              <Label
                htmlFor="cor-primaria"
                className="text-xs text-stone-300 font-semibold flex items-center gap-1.5"
              >
                <span>Cor Primária (destaque do menu, botões e detalhes)</span>
                <span className="text-amber-400">*</span>
              </Label>
              <div className="flex items-center gap-2">
                <input
                  id="cor-primaria-picker"
                  type="color"
                  aria-label="Seletor visual da cor primária"
                  value={isHexColorValid(corPrimaria) ? corPrimaria : COR_PRIMARIA_PADRAO}
                  onChange={(e) => setCorPrimaria(e.target.value)}
                  className="h-9 w-12 rounded-lg border border-[#44403C] bg-[#1C1917] cursor-pointer p-0.5"
                />
                <Input
                  id="cor-primaria"
                  value={corPrimaria}
                  onChange={(e) => setCorPrimaria(e.target.value)}
                  placeholder="#f59e0b"
                  maxLength={7}
                  className="bg-[#1C1917] border-[#44403C] text-stone-100 text-xs font-mono"
                  inputMode="text"
                  autoComplete="off"
                />
              </div>
              {erroCor ? (
                <p className="text-[11px] text-red-400">{erroCor}</p>
              ) : (
                <p className="text-[11px] text-stone-400">
                  Aplicada na hora ao menu lateral e aos botões principais. Cada estabelecimento tem
                  a própria cor, salva no banco (coluna cor_primaria).
                </p>
              )}
            </div>

            <div className="flex flex-col items-start md:items-end gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-stone-400">Prévia:</span>
                <span
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-stone-950 font-bold text-xs"
                  style={{
                    backgroundColor: isHexColorValid(corPrimaria)
                      ? corPrimaria
                      : COR_PRIMARIA_PADRAO,
                  }}
                >
                  <Save className="w-3.5 h-3.5" />
                  Botão principal
                </span>
              </div>
              <Button
                type="button"
                size="sm"
                disabled={isSavingCor}
                onClick={handleSalvarCor}
                className="bg-amber-500 hover:bg-amber-600 text-stone-950 font-bold text-xs"
              >
                {corSalvaSucesso ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-stone-950" />
                    Cor aplicada!
                  </>
                ) : (
                  <>
                    <Palette className="w-4 h-4" />
                    Salvar Cor de Marca
                  </>
                )}
              </Button>
            </div>
          </div>

          {/* Logo do estabelecimento (tenant) — upload salvo no Supabase Storage */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start text-xs border-t border-[#44403C] pt-4">
            <div className="space-y-1.5">
              <Label
                htmlFor="logo-arquivo"
                className="text-xs text-stone-300 font-semibold flex items-center gap-1.5"
              >
                <ImageIcon className="w-3.5 h-3.5 text-amber-400" />
                <span>Logo do Estabelecimento (PNG, JPG ou SVG — máx. 2 MB)</span>
              </Label>
              <Input
                id="logo-arquivo"
                ref={logoFileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/svg+xml"
                onChange={handleSelecionarLogo}
                disabled={isUploadingLogo || isRemovingLogo}
                className="bg-[#1C1917] border-[#44403C] text-stone-300 text-xs cursor-pointer
                  file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0
                  file:bg-amber-500/15 file:text-amber-400 file:text-xs file:font-semibold"
              />
              <p className="text-[11px] text-stone-400">
                Exibida no menu lateral e no cabeçalho no lugar do ícone. Ao trocar, o arquivo
                antigo é removido do armazenamento. Salvo no bucket &quot;logos&quot; do Supabase.
              </p>
            </div>

            <div className="flex flex-col items-start md:items-end gap-2">
              <span className="text-[11px] text-stone-400">Prévia:</span>
              {logoUrl ? (
                <img
                  src={logoUrl}
                  alt={`Logo do estabelecimento ${settings?.nomeFantasia ?? ''}`}
                  className="h-12 w-12 rounded-lg object-contain bg-[#1C1917] border border-[#44403C] p-1"
                />
              ) : (
                <span className="inline-flex h-12 w-12 items-center justify-center rounded-lg bg-[#1C1917] border border-[#44403C] text-stone-500">
                  <ImageIcon className="w-5 h-5" />
                </span>
              )}
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={isUploadingLogo || isRemovingLogo || !logoUrl}
                  onClick={handleRemoverLogo}
                  className="text-red-400 hover:text-red-300 hover:bg-red-950/30 text-xs"
                >
                  <Trash2 className="w-4 h-4" />
                  {isRemovingLogo ? 'Removendo…' : 'Remover Logo'}
                </Button>
                {isUploadingLogo && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-amber-400">
                    <Upload className="w-3.5 h-3.5 animate-pulse" />
                    Enviando…
                  </span>
                )}
                {!isUploadingLogo && logoUrl && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Logo ativa
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Bloco 3: Recebimento Pix (BR Code / Banco Central) */}
        <div className="p-5 rounded-2xl bg-[#292524] border border-[#44403C] space-y-4 shadow-sm">
          <div className="flex items-center justify-between border-b border-[#44403C] pb-3">
            <div className="flex items-center gap-2">
              <div className="p-1.5 rounded-lg bg-teal-500/10 text-teal-400 border border-teal-500/30">
                <QrCode className="w-5 h-5 text-teal-400" />
              </div>
              <div>
                <h3 className="font-bold text-base text-stone-100 flex items-center gap-2">
                  {`Recebimento Pix do ${settings?.nomeFantasia ?? 'Estabelecimento'} (BR Code Real)`}
                  <Badge className="bg-teal-500/15 text-teal-300 border-teal-500/30 text-[10px]">
                    Banco Central
                  </Badge>
                </h3>
              </div>
            </div>
            <span className="text-[11px] text-stone-400 hidden sm:inline">
              Utilizado no fechamento de mesa para gerar QR Code e Pix Copia e Cola
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="space-y-1.5 md:col-span-1">
              <Label className="text-xs text-stone-300 font-semibold flex items-center gap-1.5">
                <span>Chave Pix do Bar (CNPJ)</span>
                <span className="text-amber-400">*</span>
              </Label>
              <Input
                value={formData.pixChave}
                onChange={(e) => setFormData((prev) => ({ ...prev, pixChave: e.target.value }))}
                placeholder="Ex: 14.293.842/0001-84 ou 14293842000184"
                className="bg-[#1C1917] border-[#44403C] text-stone-100 text-xs font-mono"
                required
              />
              <p className="text-[11px] text-stone-400">
                Chave utilizada para receber pagamentos de comandas via Pix no caixa (CNPJ).
              </p>
            </div>

            <div className="space-y-1.5 md:col-span-1">
              <Label className="text-xs text-stone-300 font-semibold flex items-center gap-1.5">
                <span>Nome do Recebedor (Titular da Conta)</span>
                <span className="text-amber-400">*</span>
              </Label>
              <Input
                value={formData.pixBeneficiarioNome}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, pixBeneficiarioNome: e.target.value }))
                }
                placeholder="Ex: nome do titular"
                maxLength={25}
                className="bg-[#1C1917] border-[#44403C] text-stone-100 text-xs"
                required
              />
              <p className="text-[11px] text-stone-400">
                Nome que aparecerá no aplicativo do banco do cliente (máx. 25 caracteres).
              </p>
            </div>

            <div className="space-y-1.5 md:col-span-1">
              <Label className="text-xs text-stone-300 font-semibold flex items-center gap-1.5">
                <span>Cidade do Recebedor</span>
                <span className="text-amber-400">*</span>
              </Label>
              <Input
                value={formData.pixCidade}
                onChange={(e) => setFormData((prev) => ({ ...prev, pixCidade: e.target.value }))}
                placeholder="Ex: SAO PAULO"
                maxLength={15}
                className="bg-[#1C1917] border-[#44403C] text-stone-100 text-xs"
                required
              />
              <p className="text-[11px] text-stone-400">
                Município da conta bancária conforme especificação do Banco Central (máx. 15
                caracteres).
              </p>
            </div>
          </div>
        </div>

        {/* Bloco 3: Dados do Emitente Fiscal (Simulador SEFAZ) */}
        <div className="p-5 rounded-2xl bg-[#292524] border border-[#44403C] space-y-4 shadow-sm">
          <div className="flex items-center justify-between border-b border-[#44403C] pb-3">
            <div className="flex items-center gap-2">
              <Building className="w-5 h-5 text-amber-500" />
              <h3 className="font-bold text-base text-stone-100">
                Dados do Emitente Fiscal (DANFE & SEFAZ)
              </h3>
            </div>
            <span className="text-[11px] text-stone-400">
              Utilizados na impressão e nos documentos fiscais NFC-e/NF-e
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="space-y-1.5">
              <Label className="text-xs text-stone-300 font-semibold">Nome Fantasia</Label>
              <Input
                value={formData.nomeFantasia}
                onChange={(e) => setFormData((prev) => ({ ...prev, nomeFantasia: e.target.value }))}
                className="bg-[#1C1917] border-[#44403C] text-stone-100 text-xs"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs text-stone-300 font-semibold">Razão Social Completa</Label>
              <Input
                value={formData.razaoSocial}
                onChange={(e) => setFormData((prev) => ({ ...prev, razaoSocial: e.target.value }))}
                className="bg-[#1C1917] border-[#44403C] text-stone-100 text-xs"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs text-stone-300 font-semibold">CNPJ do Emitente</Label>
              <Input
                value={formData.cnpj}
                onChange={(e) => setFormData((prev) => ({ ...prev, cnpj: e.target.value }))}
                className="bg-[#1C1917] border-[#44403C] text-stone-100 text-xs font-mono"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs text-stone-300 font-semibold">
                Inscrição Estadual (IE)
              </Label>
              <Input
                value={formData.inscricaoEstadual}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, inscricaoEstadual: e.target.value }))
                }
                className="bg-[#1C1917] border-[#44403C] text-stone-100 text-xs font-mono"
              />
            </div>

            <div className="space-y-1.5 md:col-span-2">
              <Label className="text-xs text-stone-300 font-semibold flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-stone-400" />
                <span>Endereço Comercial Completo</span>
              </Label>
              <Input
                value={formData.enderecoCompleto}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, enderecoCompleto: e.target.value }))
                }
                className="bg-[#1C1917] border-[#44403C] text-stone-100 text-xs"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs text-stone-300 font-semibold flex items-center gap-1.5">
                <Phone className="w-3.5 h-3.5 text-stone-400" />
                <span>Telefone de Contato do Estabelecimento</span>
              </Label>
              <Input
                value={formData.telefone}
                onChange={(e) => setFormData((prev) => ({ ...prev, telefone: e.target.value }))}
                className="bg-[#1C1917] border-[#44403C] text-stone-100 text-xs"
              />
            </div>
          </div>
        </div>

        {/* Bloco 4: Hardware e Impressoras Térmicas */}
        <div className="p-5 rounded-2xl bg-[#292524] border border-[#44403C] space-y-4 shadow-sm">
          <div className="flex items-center gap-2 border-b border-[#44403C] pb-3">
            <Printer className="w-5 h-5 text-amber-500" />
            <h3 className="font-bold text-base text-stone-100">
              Impressoras Térmicas & Spoolers de Produção (80mm)
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            {/* Impressora Cozinha / Bar */}
            <div className="p-4 rounded-xl bg-[#1C1917] border border-[#44403C] space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-bold text-stone-200">Impressora de Cozinha / Bar (KDS)</span>
                <div className="flex items-center gap-2">
                  <Switch
                    checked={formData.impressoraCozinhaAtiva}
                    onCheckedChange={(val) =>
                      setFormData((prev) => ({ ...prev, impressoraCozinhaAtiva: val }))
                    }
                    className="data-[state=checked]:bg-emerald-500"
                  />
                  <span className="text-[11px] text-stone-400">
                    {formData.impressoraCozinhaAtiva ? 'Ativa' : 'Inativa'}
                  </span>
                </div>
              </div>
              <div>
                <Label className="text-[11px] text-stone-400">Modelo / Nome da Impressora</Label>
                <Input
                  value={formData.impressoraCozinhaNome}
                  onChange={(e) =>
                    setFormData((prev) => ({ ...prev, impressoraCozinhaNome: e.target.value }))
                  }
                  className="mt-1 bg-[#292524] border-[#44403C] text-stone-100 text-xs"
                  placeholder="Ex: Bematech MP-4200 TH"
                />
              </div>
              <p className="text-[10px] text-stone-400">
                Dispara impressão de tickets das comandas para a praça de preparo selecionada.
              </p>
            </div>

            {/* Impressora Fiscal / Caixa */}
            <div className="p-4 rounded-xl bg-[#1C1917] border border-[#44403C] space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-bold text-stone-200">Impressora de Caixa / Cupom Fiscal</span>
                <div className="flex items-center gap-2">
                  <Switch
                    checked={formData.impressoraFiscalAtiva}
                    onCheckedChange={(val) =>
                      setFormData((prev) => ({ ...prev, impressoraFiscalAtiva: val }))
                    }
                    className="data-[state=checked]:bg-emerald-500"
                  />
                  <span className="text-[11px] text-stone-400">
                    {formData.impressoraFiscalAtiva ? 'Ativa' : 'Inativa'}
                  </span>
                </div>
              </div>
              <div>
                <Label className="text-[11px] text-stone-400">Modelo / Nome da Impressora</Label>
                <Input
                  value={formData.impressoraFiscalNome}
                  onChange={(e) =>
                    setFormData((prev) => ({ ...prev, impressoraFiscalNome: e.target.value }))
                  }
                  className="mt-1 bg-[#292524] border-[#44403C] text-stone-100 text-xs"
                  placeholder="Ex: Epson TM-T20X"
                />
              </div>
              <p className="text-[10px] text-stone-400">
                Utilizada para conferência de conta na mesa e emissão de DANFE NFC-e.
              </p>
            </div>
          </div>
        </div>

        {/* Rodapé com botões de ação */}
        <div className="p-4 rounded-2xl bg-[#292524] border border-[#44403C] flex items-center justify-between">
          <div className="text-xs text-stone-400 flex items-center gap-2">
            <HelpCircle className="w-4 h-4 text-amber-500" />
            <span>As alterações são aplicadas imediatamente a novos fechamentos de comanda.</span>
          </div>

          <div className="flex items-center gap-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleResetToCurrent}
              className="bg-[#1C1917] border-[#44403C] text-stone-300 hover:text-white text-xs"
            >
              <RotateCcw className="w-3.5 h-3.5 mr-1.5" />
              Descartar Alterações
            </Button>

            <Button
              type="submit"
              disabled={isSaving}
              className="bg-amber-500 hover:bg-amber-600 text-stone-950 font-black text-xs px-6 shadow-md shadow-amber-950/40 flex items-center gap-2"
            >
              {savedSuccess ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-stone-950" />
                  Salvo com Sucesso!
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  Salvar Configurações
                </>
              )}
            </Button>
          </div>
        </div>
      </form>

      {/* Bloco 5: Emitfy (NFC-e) — seção própria, fora do form principal */}
      <EmitfyConfigSection />
    </div>
  )
}
