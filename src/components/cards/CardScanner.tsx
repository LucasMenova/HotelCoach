'use client'

import { useState, useRef, useCallback, useEffect } from 'react'
import { Camera, X, RotateCcw, Loader2, Upload, Plus, Check, Search, ExternalLink } from 'lucide-react'
import { getGameLabel, getGameColor, getGameApiSupport, getRarityLabel, getTypeEmoji, type CardGame, type CardRarity, type CardCondition } from '@/lib/card-data'
import { searchCard, searchAllGames, hasApiSupport } from '@/lib/card-apis'
import type { CardSearchResult } from '@/lib/card-apis/types'
import { formatCurrency, cn } from '@/lib/utils'
import { tryCompressImage, uploadRawFile, parseDataUrl } from '@/lib/image-utils'
import { useTheme } from '@/contexts/ThemeContext'
import ManualCardForm from './ManualCardForm'
import toast from 'react-hot-toast'

type ScanStep = 'idle' | 'camera' | 'processing' | 'results' | 'review' | 'saved' | 'manual'

interface ScannedCard {
  name: string
  game: CardGame
  set: string
  setCode: string
  number: string
  rarity: CardRarity
  condition: CardCondition
  estimatedValue: number
  type: string
  imageUrl: string
  cardmarketPrice: number
  tcgplayerPrice: number
  edition?: string
  foilType?: string
  sourceUrl?: string
}

const ALL_GAMES: CardGame[] = ['pokemon', 'magic', 'yugioh', 'one_piece', 'lorcana', 'digimon', 'gundam', 'star_wars', 'dragon_ball', 'lol_riftbound']

export default function CardScanner({ onCardAdded }: { onCardAdded?: (card: ScannedCard) => void }) {
  const { t } = useTheme()
  const [step, setStep] = useState<ScanStep>('idle')
  const [capturedImage, setCapturedImage] = useState<string | null>(null)
  const [scannedCard, setScannedCard] = useState<ScannedCard | null>(null)
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment')
  const [searchResults, setSearchResults] = useState<CardSearchResult[]>([])
  const [manualSearch, setManualSearch] = useState('')
  const [searching, setSearching] = useState(false)
  const [detectedGame, setDetectedGame] = useState<CardGame | null>(null)
  const [manualGame, setManualGame] = useState<CardGame | 'all'>('all')
  const [manualFormData, setManualFormData] = useState<{
    name: string; game: CardGame; setName?: string; setCode?: string; edition?: string; foilType?: string
  } | null>(null)

  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop())
      streamRef.current = null
    }
  }, [])

  const startCamera = useCallback(async () => {
    stopCamera()
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode, width: { ideal: 1280 }, height: { ideal: 1792 } },
      })
      streamRef.current = stream
      if (videoRef.current) {
        videoRef.current.srcObject = stream
      }
      setStep('camera')
    } catch {
      toast.error('Não foi possível acessar a câmera.')
    }
  }, [facingMode, stopCamera])

  useEffect(() => {
    if (step === 'camera') startCamera()
    return () => { if (step === 'camera') stopCamera() }
  }, [facingMode])

  const searchGameCard = async (game: CardGame | 'all', query: string) => {
    setSearching(true)
    try {
      const results = game === 'all'
        ? await searchAllGames(query)
        : await searchCard(game, query)
      setSearchResults(results)
      setStep('results')
      if (results.length === 0) {
        toast.error(game === 'all'
          ? `Nenhum resultado para "${query}" em nenhum jogo.`
          : `Nenhum resultado para "${query}" em ${getGameLabel(game)}.`)
      }
    } catch {
      toast.error('Erro ao buscar card. Tente novamente.')
    } finally {
      setSearching(false)
    }
  }

  const capturePhoto = () => {
    if (!videoRef.current || !canvasRef.current) return
    const video = videoRef.current
    const canvas = canvasRef.current
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(video, 0, 0)
    const imageData = canvas.toDataURL('image/jpeg', 0.92)
    setCapturedImage(imageData)
    stopCamera()
    processImage(imageData)
  }

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = (ev) => {
      const imageData = ev.target?.result as string
      setCapturedImage(imageData)
      processImage(imageData, file)
    }
    reader.readAsDataURL(file)
  }

  const processImage = async (dataUrl: string, file?: File) => {
    setStep('processing')
    try {
      let result: Record<string, unknown>

      const compressed = await tryCompressImage(dataUrl, { maxWidth: 1200, file })
      if (compressed) {
        const { base64, mediaType } = parseDataUrl(compressed)
        const res = await fetch('/api/ocr', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ image: base64, mediaType, type: 'card' }),
        })
        if (!res.ok) {
          const err = await res.json().catch(() => ({ error: `Error ${res.status}` }))
          throw new Error(err.error || `HTTP ${res.status}`)
        }
        result = (await res.json()).result
      } else if (file) {
        const response = await uploadRawFile(file, 'card')
        result = response.result as Record<string, unknown>
      } else {
        throw new Error('Formato não suportado.')
      }
      const cardName = result?.cardName as string | undefined
      const game = result?.game as CardGame | 'unknown' | undefined
      const setName = result?.setName as string | undefined
      const setCode = result?.setCode as string | undefined
      const edition = result?.edition as string | undefined
      const foilType = result?.foilType as string | undefined

      if (!cardName) {
        toast.error(t('ocr.notFound'))
        setStep('idle')
        return
      }

      // Determine game
      const resolvedGame: CardGame | null = (game && game !== 'unknown') ? game as CardGame : null
      setDetectedGame(resolvedGame)

      if (!resolvedGame) {
        // Unknown game — show manual form with game selector
        setManualFormData({
          name: cardName,
          game: 'pokemon', // default, user picks
          setName: setName || undefined,
          setCode: setCode || undefined,
          edition: edition || undefined,
          foilType: foilType || undefined,
        })
        setStep('manual')
        return
      }

      // Check API support
      const apiSupport = getGameApiSupport(resolvedGame)
      if (apiSupport === 'ocr_only' || !hasApiSupport(resolvedGame)) {
        // No API — show manual form
        setManualFormData({
          name: cardName,
          game: resolvedGame,
          setName: setName || undefined,
          setCode: setCode || undefined,
          edition: edition || undefined,
          foilType: foilType || undefined,
        })
        setStep('manual')
        return
      }

      // Has API support — search
      await searchGameCard(resolvedGame, cardName)
    } catch (err) {
      console.error('Card OCR Error:', err)
      toast.error(err instanceof Error ? err.message : 'Erro ao processar a imagem.')
      setStep('idle')
    }
  }

  const selectCard = (result: CardSearchResult) => {
    const cmPrice = result.prices.cardmarket?.trend || 0
    const tcgPrice = result.prices.tcgplayer?.market || 0

    const card: ScannedCard = {
      name: result.name,
      game: result.game,
      set: result.set,
      setCode: result.setCode,
      number: result.number,
      rarity: (result.rarity as CardRarity) || 'rare',
      condition: 'near_mint',
      estimatedValue: cmPrice || tcgPrice,
      type: result.type || 'Mixed',
      imageUrl: result.imageUrl,
      cardmarketPrice: cmPrice,
      tcgplayerPrice: tcgPrice,
      sourceUrl: result.sourceUrl,
    }
    setScannedCard(card)
    setStep('review')
  }

  const saveCard = () => {
    if (!scannedCard) return
    onCardAdded?.(scannedCard)
    toast.success('Card adicionado à coleção!')
    setStep('saved')
    setTimeout(() => {
      setStep('idle')
      setCapturedImage(null)
      setScannedCard(null)
      setSearchResults([])
      setDetectedGame(null)
      setManualFormData(null)
    }, 1500)
  }

  const reset = () => {
    stopCamera()
    setStep('idle')
    setCapturedImage(null)
    setScannedCard(null)
    setSearchResults([])
    setManualSearch('')
    setDetectedGame(null)
    setManualFormData(null)
  }

  const handleManualSearch = (e: React.FormEvent) => {
    e.preventDefault()
    const game = detectedGame || manualGame
    if (!manualSearch.trim()) return
    if (game === 'all') {
      searchGameCard('all', manualSearch.trim())
    } else if (hasApiSupport(game)) {
      searchGameCard(game, manualSearch.trim())
    } else {
      setManualFormData({ name: manualSearch.trim(), game })
      setStep('manual')
    }
  }

  const handleManualFormSave = (card: ScannedCard) => {
    setScannedCard(card)
    onCardAdded?.(card)
    toast.success('Card adicionado à coleção!')
    setStep('saved')
    setTimeout(() => {
      setStep('idle')
      setCapturedImage(null)
      setScannedCard(null)
      setSearchResults([])
      setDetectedGame(null)
      setManualFormData(null)
    }, 1500)
  }

  return (
    <div className="space-y-4">
      {/* Idle — Scan/Search options */}
      {step === 'idle' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <button
              onClick={() => { setStep('camera'); startCamera() }}
              className="card-luxury p-5 flex flex-col items-center gap-2.5 hover:border-sage-300 transition-colors cursor-pointer group"
            >
              <div className="w-12 h-12 rounded-2xl bg-sage-50 flex items-center justify-center group-hover:bg-sage-100 transition-colors">
                <Camera size={22} strokeWidth={1.5} className="text-sage-500" />
              </div>
              <div className="text-center">
                <p className="font-medium text-ink-600 text-sm">Escanear</p>
                <p className="text-[11px] text-ink-400 mt-0.5">Usar câmera + OCR</p>
              </div>
            </button>

            <button
              onClick={() => fileInputRef.current?.click()}
              className="card-luxury p-5 flex flex-col items-center gap-2.5 hover:border-sage-300 transition-colors cursor-pointer group"
            >
              <div className="w-12 h-12 rounded-2xl bg-bone-100 flex items-center justify-center group-hover:bg-bone-200 transition-colors">
                <Upload size={22} strokeWidth={1.5} className="text-bone-500" />
              </div>
              <div className="text-center">
                <p className="font-medium text-ink-600 text-sm">Enviar Foto</p>
                <p className="text-[11px] text-ink-400 mt-0.5">Da galeria</p>
              </div>
            </button>

            <input ref={fileInputRef} type="file" accept="image/*,.heic,.heif" capture="environment" className="hidden" onChange={handleFileUpload} />
          </div>

          {/* Manual search with game selector */}
          <div className="card-luxury p-4">
            <p className="text-xs text-ink-400 uppercase tracking-wide mb-2">Busca Manual</p>
            <form onSubmit={handleManualSearch} className="space-y-2">
              <div>
                <label className="text-[11px] text-ink-400 mb-1 block">{t('cards.selectGame')}</label>
                <select
                  value={manualGame}
                  onChange={e => setManualGame(e.target.value as CardGame | 'all')}
                  className="w-full px-3 py-2 rounded-lg border border-bone-200 text-sm text-ink-600 focus:outline-none focus:border-sage-400 bg-white"
                >
                  <option value="all">🔍 Todos os jogos</option>
                  {ALL_GAMES.filter(g => hasApiSupport(g)).map(g => (
                    <option key={g} value={g}>{getGameLabel(g)}</option>
                  ))}
                </select>
              </div>
              <div className="flex gap-2">
                <div className="flex-1 relative">
                  <Search size={14} strokeWidth={1.5} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-300" />
                  <input
                    type="text"
                    placeholder="Nome do card (ex: Charizard ex)"
                    value={manualSearch}
                    onChange={e => setManualSearch(e.target.value)}
                    className="w-full pl-8 pr-3 py-2 rounded-lg border border-bone-200 text-sm focus:outline-none focus:border-sage-400 bg-white"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!manualSearch.trim() || searching}
                  className="px-3 py-2 rounded-lg bg-sage-500 text-white text-sm font-medium hover:bg-sage-600 disabled:opacity-50 transition-colors flex items-center gap-1"
                >
                  {searching ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Search size={14} strokeWidth={1.5} />}
                </button>
              </div>
            </form>
            <p className="text-[11px] text-ink-300 mt-1.5">{t('cards.searchAllGames')}</p>
          </div>
        </div>
      )}

      {/* Camera */}
      {step === 'camera' && (
        <div className="relative">
          <div className="relative rounded-2xl overflow-hidden bg-black aspect-[2.5/3.5] max-h-[60vh]">
            <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
            <div className="absolute inset-0 pointer-events-none">
              <div className="absolute inset-6 border-2 border-white/30 rounded-xl" />
              <div className="absolute top-6 left-6 w-5 h-5 border-t-2 border-l-2 border-white rounded-tl-md" />
              <div className="absolute top-6 right-6 w-5 h-5 border-t-2 border-r-2 border-white rounded-tr-md" />
              <div className="absolute bottom-6 left-6 w-5 h-5 border-b-2 border-l-2 border-white rounded-bl-md" />
              <div className="absolute bottom-6 right-6 w-5 h-5 border-b-2 border-r-2 border-white rounded-br-md" />
              <p className="absolute bottom-10 left-0 right-0 text-center text-white/70 text-xs bg-ink-700/30 mx-auto w-fit px-3 py-1 rounded-full">
                Centralize o card no quadro
              </p>
            </div>
          </div>
          <div className="flex items-center justify-center gap-5 mt-3">
            <button onClick={reset} className="w-10 h-10 rounded-full bg-ink-100 flex items-center justify-center">
              <X size={18} strokeWidth={1.5} className="text-ink-500" />
            </button>
            <button onClick={capturePhoto} className="w-14 h-14 rounded-full bg-sage-500 flex items-center justify-center ring-4 ring-sage-200">
              <div className="w-10 h-10 rounded-full border-2 border-white" />
            </button>
            <button onClick={() => setFacingMode(prev => prev === 'environment' ? 'user' : 'environment')} className="w-10 h-10 rounded-full bg-ink-100 flex items-center justify-center">
              <RotateCcw size={18} strokeWidth={1.5} className="text-ink-500" />
            </button>
          </div>
          <canvas ref={canvasRef} className="hidden" />
        </div>
      )}

      {/* Processing OCR */}
      {step === 'processing' && (
        <div className="card-luxury p-6 text-center">
          {capturedImage && (
            <div className="mb-4 rounded-xl overflow-hidden max-h-32 mx-auto w-fit">
              <img src={capturedImage} alt="Card capturado" className="h-32 object-contain" />
            </div>
          )}
          <Loader2 size={32} strokeWidth={1.5} className="text-sage-500 animate-spin mx-auto mb-3" />
          <h3 className="font-display text-base text-ink-600 mb-1">{t('ocr.identifying')}</h3>
          <p className="text-xs text-ink-400">{t('ocr.ocrSearch')}</p>
        </div>
      )}

      {/* Search Results */}
      {step === 'results' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium text-ink-600">
              {searchResults.length > 0
                ? `${searchResults.length} resultados encontrados`
                : 'Nenhum resultado'}
              {detectedGame && (
                <span className="ml-2 text-[11px] text-ink-400 font-normal">({getGameLabel(detectedGame)})</span>
              )}
            </h3>
            <button onClick={reset} className="text-xs text-ink-400 hover:text-ink-500">
              Voltar
            </button>
          </div>

          {searchResults.length === 0 && (
            <div className="card-luxury p-6 text-center">
              <p className="text-sm text-ink-400 mb-3">Card não encontrado. Tente buscar manualmente.</p>
              <button onClick={reset} className="text-sm text-sage-500 hover:text-sage-600 font-medium">
                Nova busca
              </button>
            </div>
          )}

          <div className="space-y-2">
            {searchResults.map(card => {
              const cmPrice = card.prices.cardmarket?.trend || 0
              const tcgPrice = card.prices.tcgplayer?.market || 0
              const displayPrice = cmPrice || tcgPrice
              const priceLabel = cmPrice ? 'Cardmarket' : tcgPrice ? 'TCGPlayer' : ''
              const priceSymbol = cmPrice ? '\u20AC' : tcgPrice ? '$' : ''
              return (
                <button
                  key={card.id}
                  onClick={() => selectCard(card)}
                  className="card-luxury p-3 w-full flex items-center gap-3 hover:border-sage-300 transition-all text-left"
                >
                  <div className="w-12 h-16 rounded-lg bg-bone-50 overflow-hidden flex-shrink-0">
                    {card.imageUrl ? (
                      <img src={card.imageUrl} alt={card.name} className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-lg text-ink-300">?</div>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <p className="text-sm font-medium text-ink-600 truncate">{card.name}</p>
                      <span className={cn('text-[9px] font-medium px-1.5 py-0.5 rounded-full border flex-shrink-0', getGameColor(card.game))}>
                        {getGameLabel(card.game).split(' ')[0]}
                      </span>
                    </div>
                    <p className="text-[11px] text-ink-400 mt-0.5">{card.set}{card.number ? ` · #${card.number}` : ''}</p>
                    <p className="text-[11px] text-ink-400">{card.rarity}</p>
                  </div>
                  <div className="text-right flex-shrink-0">
                    {displayPrice > 0 && (
                      <p className="text-sm font-display font-medium text-ink-700">{priceSymbol}{displayPrice.toFixed(2)}</p>
                    )}
                    {priceLabel && <p className="text-[10px] text-ink-300">{priceLabel}</p>}
                  </div>
                </button>
              )
            })}
          </div>

          {/* Allow manual retry with game selector */}
          <form onSubmit={handleManualSearch} className="space-y-2">
            <select
              value={detectedGame || manualGame}
              onChange={e => {
                const g = e.target.value as CardGame
                setManualGame(g)
                setDetectedGame(g)
              }}
              className="w-full px-3 py-2 rounded-lg border border-bone-200 text-sm text-ink-600 focus:outline-none focus:border-sage-400 bg-white"
            >
              {ALL_GAMES.map(g => (
                <option key={g} value={g}>{getGameLabel(g)}</option>
              ))}
            </select>
            <div className="flex gap-2">
              <input
                type="text"
                placeholder="Refinar busca..."
                value={manualSearch}
                onChange={e => setManualSearch(e.target.value)}
                className="flex-1 px-3 py-2 rounded-lg border border-bone-200 text-sm focus:outline-none focus:border-sage-400"
              />
              <button type="submit" disabled={searching} className="px-3 py-2 rounded-lg bg-ink-600 text-white text-sm font-medium">
                {searching ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : 'Buscar'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Review selected card */}
      {step === 'review' && scannedCard && (
        <div className="space-y-3">
          <div className="flex justify-center">
            <div className="w-36 aspect-[2.5/3.5] rounded-xl overflow-hidden shadow-lg">
              {scannedCard.imageUrl ? (
                <img src={scannedCard.imageUrl} alt={scannedCard.name} className="w-full h-full object-cover" />
              ) : capturedImage ? (
                <img src={capturedImage} alt={scannedCard.name} className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full flex items-center justify-center bg-bone-50 text-3xl">{getTypeEmoji(scannedCard.type)}</div>
              )}
            </div>
          </div>

          <div className="card-luxury divide-y divide-bone-100">
            <div className="p-3 flex justify-between items-center">
              <span className="text-xs text-ink-400">Nome</span>
              <span className="text-sm font-medium text-ink-600">{scannedCard.name}</span>
            </div>
            <div className="p-3 flex justify-between items-center">
              <span className="text-xs text-ink-400">{t('cards.game')}</span>
              <span className="text-sm text-ink-500">{getGameLabel(scannedCard.game)}</span>
            </div>
            <div className="p-3 flex justify-between items-center">
              <span className="text-xs text-ink-400">Set</span>
              <span className="text-sm text-ink-500">{scannedCard.set}</span>
            </div>
            <div className="p-3 flex justify-between items-center">
              <span className="text-xs text-ink-400">Número</span>
              <span className="text-sm text-ink-500 font-mono">{scannedCard.number}</span>
            </div>
            <div className="p-3 flex justify-between items-center">
              <span className="text-xs text-ink-400">Raridade</span>
              <span className="text-sm text-ink-500">{getRarityLabel(scannedCard.rarity)}</span>
            </div>
            <div className="p-3 flex justify-between items-center">
              <span className="text-xs text-ink-400">Tipo</span>
              <span className="text-sm text-ink-500">{getTypeEmoji(scannedCard.type)} {scannedCard.type}</span>
            </div>
            {scannedCard.edition && (
              <div className="p-3 flex justify-between items-center">
                <span className="text-xs text-ink-400">{t('cards.edition')}</span>
                <span className="text-sm text-ink-500">{scannedCard.edition}</span>
              </div>
            )}
            {scannedCard.foilType && (
              <div className="p-3 flex justify-between items-center">
                <span className="text-xs text-ink-400">{t('cards.foilType')}</span>
                <span className="text-sm text-ink-500">{scannedCard.foilType}</span>
              </div>
            )}
          </div>

          {/* Prices — show whatever is available */}
          <div className="card-luxury p-4">
            <p className="text-xs text-ink-400 uppercase tracking-wide mb-2">Preços de Mercado</p>
            <div className={`grid gap-3 ${scannedCard.cardmarketPrice > 0 && scannedCard.tcgplayerPrice > 0 ? 'grid-cols-2' : 'grid-cols-1'}`}>
              {scannedCard.cardmarketPrice > 0 && (
                <div className="text-center p-2 bg-bone-50 rounded-lg">
                  <p className="text-[10px] text-ink-400">Cardmarket (EUR)</p>
                  <p className="font-display text-lg text-ink-700 mt-0.5">{`\u20AC${scannedCard.cardmarketPrice.toFixed(2)}`}</p>
                  <p className="text-[10px] text-ink-300">trend price</p>
                </div>
              )}
              {scannedCard.tcgplayerPrice > 0 && (
                <div className="text-center p-2 bg-bone-50 rounded-lg">
                  <p className="text-[10px] text-ink-400">TCGPlayer (USD)</p>
                  <p className="font-display text-lg text-ink-700 mt-0.5">{`$${scannedCard.tcgplayerPrice.toFixed(2)}`}</p>
                  <p className="text-[10px] text-ink-300">market price</p>
                </div>
              )}
              {scannedCard.cardmarketPrice === 0 && scannedCard.tcgplayerPrice === 0 && (
                <div className="text-center p-2 bg-bone-50 rounded-lg">
                  <p className="text-[10px] text-ink-400">Preço</p>
                  <p className="font-display text-lg text-ink-700 mt-0.5">--</p>
                  <p className="text-[10px] text-ink-300">não disponível</p>
                </div>
              )}
            </div>
          </div>

          {/* Source URL link */}
          {scannedCard.sourceUrl && (
            <a
              href={scannedCard.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center gap-2 py-2 rounded-xl border border-bone-200 text-ink-500 text-sm font-medium hover:bg-bone-50 transition-colors"
            >
              <ExternalLink size={14} strokeWidth={1.5} />
              {t('cards.viewMarketplace')}
            </a>
          )}

          <div className="flex gap-2">
            <button onClick={() => setStep('results')} className="flex-1 py-2.5 rounded-xl border border-bone-200 text-ink-500 text-sm font-medium hover:bg-bone-50 transition-colors">
              Voltar
            </button>
            <button onClick={saveCard} className="flex-1 py-2.5 rounded-xl bg-sage-500 text-white text-sm font-medium hover:bg-sage-600 transition-colors flex items-center justify-center gap-1.5">
              <Plus size={14} strokeWidth={1.5} />
              Adicionar
            </button>
          </div>
        </div>
      )}

      {/* Manual form for OCR-only games */}
      {step === 'manual' && manualFormData && (
        <ManualCardForm
          initialData={manualFormData}
          capturedImage={capturedImage || undefined}
          onSave={handleManualFormSave}
          onCancel={reset}
        />
      )}

      {/* Saved confirmation */}
      {step === 'saved' && (
        <div className="card-luxury p-6 text-center">
          <div className="w-14 h-14 rounded-full bg-status-ready-soft flex items-center justify-center mx-auto mb-3">
            <Check size={24} strokeWidth={1.5} className="text-status-ready" />
          </div>
          <h3 className="font-display text-base text-ink-600 mb-1">Card Adicionado!</h3>
          <p className="text-xs text-ink-400">Salvo na coleção com preço de mercado</p>
        </div>
      )}
    </div>
  )
}
