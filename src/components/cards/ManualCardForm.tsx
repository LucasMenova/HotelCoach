'use client'

import { useState } from 'react'
import { Save, X } from 'lucide-react'
import {
  getGameLabel, getGameColor, getRarityLabel, getConditionLabel,
  type CardGame, type CardRarity, type CardCondition,
} from '@/lib/card-data'
import { useTheme } from '@/contexts/ThemeContext'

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

interface ManualCardFormProps {
  initialData: {
    name: string
    game: CardGame
    setName?: string
    setCode?: string
    edition?: string
    foilType?: string
  }
  capturedImage?: string
  onSave: (card: ScannedCard) => void
  onCancel: () => void
}

const ALL_RARITIES: CardRarity[] = ['common', 'uncommon', 'rare', 'holo', 'ultra_rare', 'secret_rare', 'illustration_rare']
const ALL_CONDITIONS: CardCondition[] = ['mint', 'near_mint', 'excellent', 'good', 'played']

export default function ManualCardForm({ initialData, capturedImage, onSave, onCancel }: ManualCardFormProps) {
  const { t } = useTheme()

  const [name, setName] = useState(initialData.name || '')
  const [cardSetName, setCardSetName] = useState(initialData.setName || '')
  const [setCode, setSetCode] = useState(initialData.setCode || '')
  const [number, setNumber] = useState('')
  const [rarity, setRarity] = useState<CardRarity>('rare')
  const [condition, setCondition] = useState<CardCondition>('near_mint')
  const [estimatedValue, setEstimatedValue] = useState('')
  const [edition, setEdition] = useState(initialData.edition || '')
  const [foilType, setFoilType] = useState(initialData.foilType || '')

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const value = parseFloat(estimatedValue) || 0

    const card: ScannedCard = {
      name,
      game: initialData.game,
      set: cardSetName,
      setCode: setCode,
      number,
      rarity,
      condition,
      estimatedValue: value,
      type: 'Mixed',
      imageUrl: capturedImage || '',
      cardmarketPrice: 0,
      tcgplayerPrice: 0,
      edition: edition || undefined,
      foilType: foilType || undefined,
    }
    onSave(card)
  }

  return (
    <div className="space-y-4">
      {/* Header with game badge */}
      <div className="flex items-center justify-between">
        <h3 className="font-display text-base text-ink-600">{t('cards.manualEntry')}</h3>
        <span className={`text-xs px-2.5 py-1 rounded-full border font-medium ${getGameColor(initialData.game)}`}>
          {getGameLabel(initialData.game)}
        </span>
      </div>

      {/* API notice */}
      <div className="bg-bone-50 rounded-xl p-3">
        <p className="text-xs text-ink-400">{t('cards.noApiNote')}</p>
      </div>

      {/* Captured image preview */}
      {capturedImage && (
        <div className="flex justify-center">
          <div className="w-32 aspect-[2.5/3.5] rounded-xl overflow-hidden shadow-lg">
            <img src={capturedImage} alt="Captured card" className="w-full h-full object-cover" />
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-3">
        {/* Name */}
        <div>
          <label className="text-xs text-ink-400 uppercase tracking-wide mb-1 block">{t('name')}</label>
          <input
            type="text"
            value={name}
            onChange={e => setName(e.target.value)}
            required
            className="w-full px-3 py-2.5 rounded-xl border border-bone-200 text-sm text-ink-600 focus:outline-none focus:border-sage-400 bg-white"
          />
        </div>

        {/* Set name */}
        <div>
          <label className="text-xs text-ink-400 uppercase tracking-wide mb-1 block">{t('cards.set')}</label>
          <input
            type="text"
            value={cardSetName}
            onChange={e => setCardSetName(e.target.value)}
            className="w-full px-3 py-2.5 rounded-xl border border-bone-200 text-sm text-ink-600 focus:outline-none focus:border-sage-400 bg-white"
          />
        </div>

        {/* Card number */}
        <div>
          <label className="text-xs text-ink-400 uppercase tracking-wide mb-1 block">{t('cards.number')}</label>
          <input
            type="text"
            value={number}
            onChange={e => setNumber(e.target.value)}
            placeholder="ex: 025/198"
            className="w-full px-3 py-2.5 rounded-xl border border-bone-200 text-sm text-ink-600 placeholder:text-ink-300 focus:outline-none focus:border-sage-400 bg-white"
          />
        </div>

        {/* Rarity */}
        <div>
          <label className="text-xs text-ink-400 uppercase tracking-wide mb-1 block">{t('cards.rarity')}</label>
          <select
            value={rarity}
            onChange={e => setRarity(e.target.value as CardRarity)}
            className="w-full px-3 py-2.5 rounded-xl border border-bone-200 text-sm text-ink-600 focus:outline-none focus:border-sage-400 bg-white"
          >
            {ALL_RARITIES.map(r => (
              <option key={r} value={r}>{getRarityLabel(r)}</option>
            ))}
          </select>
        </div>

        {/* Condition */}
        <div>
          <label className="text-xs text-ink-400 uppercase tracking-wide mb-1 block">{t('cards.condition')}</label>
          <select
            value={condition}
            onChange={e => setCondition(e.target.value as CardCondition)}
            className="w-full px-3 py-2.5 rounded-xl border border-bone-200 text-sm text-ink-600 focus:outline-none focus:border-sage-400 bg-white"
          >
            {ALL_CONDITIONS.map(c => (
              <option key={c} value={c}>{getConditionLabel(c)}</option>
            ))}
          </select>
        </div>

        {/* Estimated value */}
        <div>
          <label className="text-xs text-ink-400 uppercase tracking-wide mb-1 block">{t('cards.estimatedValue')}</label>
          <input
            type="number"
            step="0.01"
            min="0"
            value={estimatedValue}
            onChange={e => setEstimatedValue(e.target.value)}
            placeholder="0.00"
            className="w-full px-3 py-2.5 rounded-xl border border-bone-200 text-sm text-ink-600 placeholder:text-ink-300 focus:outline-none focus:border-sage-400 bg-white"
          />
        </div>

        {/* Edition */}
        <div>
          <label className="text-xs text-ink-400 uppercase tracking-wide mb-1 block">{t('cards.edition')}</label>
          <input
            type="text"
            value={edition}
            onChange={e => setEdition(e.target.value)}
            placeholder="ex: 1st Edition"
            className="w-full px-3 py-2.5 rounded-xl border border-bone-200 text-sm text-ink-600 placeholder:text-ink-300 focus:outline-none focus:border-sage-400 bg-white"
          />
        </div>

        {/* Foil type */}
        <div>
          <label className="text-xs text-ink-400 uppercase tracking-wide mb-1 block">{t('cards.foilType')}</label>
          <input
            type="text"
            value={foilType}
            onChange={e => setFoilType(e.target.value)}
            placeholder="ex: holo, full art"
            className="w-full px-3 py-2.5 rounded-xl border border-bone-200 text-sm text-ink-600 placeholder:text-ink-300 focus:outline-none focus:border-sage-400 bg-white"
          />
        </div>

        {/* Actions */}
        <div className="flex gap-2 pt-2">
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 py-2.5 rounded-xl border border-bone-200 text-ink-500 text-sm font-medium hover:bg-bone-50 transition-colors flex items-center justify-center gap-1.5"
          >
            <X size={14} strokeWidth={1.5} />
            {t('cancel')}
          </button>
          <button
            type="submit"
            disabled={!name.trim()}
            className="flex-1 py-2.5 rounded-xl bg-sage-500 text-white text-sm font-medium hover:bg-sage-600 disabled:opacity-50 transition-colors flex items-center justify-center gap-1.5"
          >
            <Save size={14} strokeWidth={1.5} />
            {t('cards.saveCard')}
          </button>
        </div>
      </form>
    </div>
  )
}
