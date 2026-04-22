'use client'

import { useState, useMemo } from 'react'
import Header from '@/components/layout/Header'
import CardScanner from '@/components/cards/CardScanner'
import {
  cardSets, getGameLabel, getGameColor, getRarityLabel,
  getRarityColor, getConditionLabel, getTypeEmoji,
  type CardGame, type CardRarity, type TradingCard
} from '@/lib/card-data'
import { useData } from '@/contexts/DataContext'
import { formatCurrency } from '@/lib/utils'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import { useTheme } from '@/contexts/ThemeContext'
import { useChartColors } from '@/lib/useChartColors'
import {
  TrendingUp, TrendingDown, Search, Filter, ChevronDown, ChevronUp,
  Shield, LayoutGrid, List, X, ArrowUpDown, ExternalLink, MapPin
} from 'lucide-react'
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip, BarChart, Bar, XAxis, YAxis, CartesianGrid } from 'recharts'

type ViewMode = 'grid' | 'list'
type SortField = 'value' | 'name' | 'profit' | 'date'
type SortDir = 'asc' | 'desc'

export default function CardInventoryPage() {
  const { t } = useTheme()
  const chartColors = useChartColors()
  const { toLocaleDate } = useLocalizedFormatters()
  // D1 wiring — cards now come from the property-scoped trading_cards
  // table via DataContext (seeded with the historical mock array on
  // first load, then replaced by DB data when it hydrates).
  const { tradingCards, addTradingCard } = useData()

  // Bridge the CardScanner's lean ScannedCard output into a persisted
  // TradingCard row. Defaults purchasePrice = estimatedValue so the
  // owner's P&L starts at zero until they edit the purchase cost.
  function handleScannerCardAdded(scanned: {
    name: string
    game: CardGame
    set: string
    setCode: string
    number: string
    rarity: CardRarity
    condition: 'mint' | 'near_mint' | 'excellent' | 'good' | 'played'
    estimatedValue: number
    type: string
    imageUrl: string
    cardmarketPrice: number
    tcgplayerPrice: number
    edition?: string
    foilType?: string
    sourceUrl?: string
  }) {
    const id =
      scanned.setCode && scanned.number
        ? `${scanned.setCode}-${scanned.number.split('/')[0]}-${Date.now().toString(36)}`
        : `card-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    addTradingCard({
      id,
      name: scanned.name,
      game: scanned.game,
      set: scanned.set,
      setCode: scanned.setCode,
      number: scanned.number,
      rarity: scanned.rarity,
      condition: scanned.condition,
      quantity: 1,
      purchasePrice: scanned.estimatedValue,
      currentValue: scanned.estimatedValue,
      imageUrl: scanned.imageUrl,
      type: scanned.type,
      graded: false,
      dateAdded: new Date(),
      edition: scanned.edition,
      foilType: scanned.foilType,
      sourceUrl: scanned.sourceUrl,
    })
    setActiveTab('collection')
  }

  const GAME_FILTERS: { id: CardGame | 'all'; label: string }[] = [
    { id: 'all', label: t('all') },
    { id: 'pokemon', label: getGameLabel('pokemon') },
    { id: 'magic', label: getGameLabel('magic') },
    { id: 'yugioh', label: getGameLabel('yugioh') },
    { id: 'one_piece', label: getGameLabel('one_piece') },
    { id: 'lorcana', label: getGameLabel('lorcana') },
    { id: 'digimon', label: getGameLabel('digimon') },
    { id: 'gundam', label: getGameLabel('gundam') },
    { id: 'star_wars', label: getGameLabel('star_wars') },
    { id: 'dragon_ball', label: getGameLabel('dragon_ball') },
    { id: 'lol_riftbound', label: getGameLabel('lol_riftbound') },
  ]

  const RARITY_FILTERS: { id: CardRarity | 'all'; label: string }[] = [
    { id: 'all', label: t('all') },
    { id: 'secret_rare', label: 'Secret Rare' },
    { id: 'illustration_rare', label: 'Illustration Rare' },
    { id: 'ultra_rare', label: t('cards.rarityUltraRare') },
    { id: 'holo', label: 'Holo' },
    { id: 'rare', label: t('cards.rarityRare') },
    { id: 'common', label: t('cards.rarityCommon') },
  ]

  const [search, setSearch] = useState('')
  const [gameFilter, setGameFilter] = useState<CardGame | 'all'>('all')
  const [rarityFilter, setRarityFilter] = useState<CardRarity | 'all'>('all')
  const [gradedOnly, setGradedOnly] = useState(false)
  const [viewMode, setViewMode] = useState<ViewMode>('grid')
  const [sortField, setSortField] = useState<SortField>('value')
  const [sortDir, setSortDir] = useState<SortDir>('desc')
  const [showFilters, setShowFilters] = useState(false)
  const [selectedCard, setSelectedCard] = useState<TradingCard | null>(null)
  const [activeTab, setActiveTab] = useState<'collection' | 'dashboard' | 'scanner'>('dashboard')

  const filteredCards = useMemo(() => {
    let cards = [...tradingCards]

    if (search) {
      const q = search.toLowerCase()
      cards = cards.filter(c =>
        c.name.toLowerCase().includes(q) ||
        c.set.toLowerCase().includes(q) ||
        c.type.toLowerCase().includes(q)
      )
    }
    if (gameFilter !== 'all') cards = cards.filter(c => c.game === gameFilter)
    if (rarityFilter !== 'all') cards = cards.filter(c => c.rarity === rarityFilter)
    if (gradedOnly) cards = cards.filter(c => c.graded)

    cards.sort((a, b) => {
      let cmp = 0
      switch (sortField) {
        case 'value': cmp = (a.currentValue * a.quantity) - (b.currentValue * b.quantity); break
        case 'name': cmp = a.name.localeCompare(b.name); break
        case 'profit': cmp = ((a.currentValue - a.purchasePrice) * a.quantity) - ((b.currentValue - b.purchasePrice) * b.quantity); break
        case 'date': cmp = a.dateAdded.getTime() - b.dateAdded.getTime(); break
      }
      return sortDir === 'desc' ? -cmp : cmp
    })

    return cards
  }, [search, gameFilter, rarityFilter, gradedOnly, sortField, sortDir])

  // ─── Stats ───
  const totalValue = tradingCards.reduce((sum, c) => sum + c.currentValue * c.quantity, 0)
  const totalInvested = tradingCards.reduce((sum, c) => sum + c.purchasePrice * c.quantity, 0)
  const totalProfit = totalValue - totalInvested
  const profitPct = totalInvested > 0 ? ((totalProfit / totalInvested) * 100) : 0
  const totalCards = tradingCards.reduce((sum, c) => sum + c.quantity, 0)
  const gradedCount = tradingCards.filter(c => c.graded).length
  const uniqueCards = tradingCards.length

  // ─── Chart Data ───
  const gameDistribution = useMemo(() => {
    const games: Record<string, number> = {}
    tradingCards.forEach(c => {
      const label = getGameLabel(c.game)
      games[label] = (games[label] || 0) + c.currentValue * c.quantity
    })
    return Object.entries(games).map(([name, value]) => ({ name, value }))
  }, [])

  const rarityDistribution = useMemo(() => {
    const rarities: Record<string, number> = {}
    tradingCards.forEach(c => {
      const label = getRarityLabel(c.rarity)
      rarities[label] = (rarities[label] || 0) + c.currentValue * c.quantity
    })
    return Object.entries(rarities)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
  }, [])

  const topCards = useMemo(() =>
    [...tradingCards]
      .sort((a, b) => (b.currentValue * b.quantity) - (a.currentValue * a.quantity))
      .slice(0, 5),
  [])

  const PIE_COLORS = ['#EAB308', '#8B5CF6', '#EF4444', '#3B82F6', '#10B981']

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir(prev => prev === 'desc' ? 'asc' : 'desc')
    } else {
      setSortField(field)
      setSortDir('desc')
    }
  }

  return (
    <div className="page-enter">
      <Header title={t('cards.title')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">

        {/* Header */}
        <div className="flex items-start justify-between mb-6">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">{t('cards.title')}</h1>
            <p className="text-sm text-ink-400">{t('cards.subtitle')}</p>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 bg-bone-100 rounded-xl p-1 mb-6">
          {[
            { id: 'dashboard', label: t('cards.dashboard') },
            { id: 'collection', label: `${t('cards.collection')} (${uniqueCards})` },
            { id: 'scanner', label: t('cards.addCard') },
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as typeof activeTab)}
              className={`flex-1 py-2 px-3 rounded-lg text-sm font-medium transition-all ${
                activeTab === tab.id ? 'bg-white text-ink-600 shadow-luxury' : 'text-ink-400 hover:text-ink-500'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* ═══ DASHBOARD TAB ═══ */}
        {activeTab === 'dashboard' && (
          <div className="space-y-5">
            {/* Value Summary */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="card-luxury p-4">
                <p className="text-xs text-ink-400 uppercase tracking-wide mb-1">{t('cards.totalValue')}</p>
                <p className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md">{formatCurrency(totalValue)}</p>
                <div className="flex items-center gap-1 mt-1">
                  {totalProfit >= 0 ? (
                    <TrendingUp size={12} strokeWidth={1.5} className="text-status-ready" />
                  ) : (
                    <TrendingDown size={12} strokeWidth={1.5} className="text-status-alert" />
                  )}
                  <span className={`text-xs font-medium ${totalProfit >= 0 ? 'text-status-ready' : 'text-status-alert'}`}>
                    {totalProfit >= 0 ? '+' : ''}{profitPct.toFixed(1)}%
                  </span>
                </div>
              </div>
              <div className="card-luxury p-4">
                <p className="text-xs text-ink-400 uppercase tracking-wide mb-1">{t('cards.profit')}</p>
                <p className={`font-display text-2xl ${totalProfit >= 0 ? 'text-status-ready-text' : 'text-status-alert-text'}`}>
                  {totalProfit >= 0 ? '+' : ''}{formatCurrency(totalProfit)}
                </p>
                <p className="text-xs text-ink-400 mt-1">sobre {formatCurrency(totalInvested)} investido</p>
              </div>
              <div className="card-luxury p-4">
                <p className="text-xs text-ink-400 uppercase tracking-wide mb-1">{t('cards.totalCards')}</p>
                <p className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md">{totalCards}</p>
                <p className="text-xs text-ink-400 mt-1">{uniqueCards} únicos</p>
              </div>
              <div className="card-luxury p-4">
                <p className="text-xs text-ink-400 uppercase tracking-wide mb-1">{t('cards.graded')}</p>
                <p className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md">{gradedCount}</p>
                <div className="flex items-center gap-1 mt-1">
                  <Shield size={12} strokeWidth={1.5} className="text-sage-500" />
                  <span className="text-xs text-ink-400">PSA / CGC</span>
                </div>
              </div>
            </div>

            {/* Charts Row */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Game Distribution Pie */}
              <div className="card-luxury p-5">
                <h3 className="font-display text-base text-ink-600 mb-3">{t('cards.valueByGame')}</h3>
                <div className="h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={gameDistribution}
                        cx="50%"
                        cy="50%"
                        innerRadius={50}
                        outerRadius={80}
                        paddingAngle={3}
                        dataKey="value"
                      >
                        {gameDistribution.map((_, idx) => (
                          <Cell key={idx} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip formatter={(value: number) => formatCurrency(value)} contentStyle={{ borderRadius: 8, border: '1px solid ' + chartColors.tooltipBorder, backgroundColor: chartColors.tooltipBg, color: chartColors.tooltipText, fontSize: 12 }} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="flex flex-wrap gap-3 justify-center mt-2">
                  {gameDistribution.map((item, idx) => (
                    <div key={item.name} className="flex items-center gap-1.5">
                      <div className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: PIE_COLORS[idx % PIE_COLORS.length] }} />
                      <span className="text-xs text-ink-500">{item.name}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Rarity Distribution Bar */}
              <div className="card-luxury p-5">
                <h3 className="font-display text-base text-ink-600 mb-3">{t('cards.valueByRarity')}</h3>
                <div className="h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={rarityDistribution} layout="vertical" margin={{ left: 10, right: 10 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} horizontal={false} />
                      <XAxis type="number" tick={{ fontSize: 10, fill: chartColors.axisTick }} axisLine={false} tickLine={false} tickFormatter={v => `${(v / 1000).toFixed(0)}k`} />
                      <YAxis type="category" dataKey="name" tick={{ fontSize: 10, fill: chartColors.axisTick }} axisLine={false} tickLine={false} width={100} />
                      <Tooltip formatter={(v: number) => formatCurrency(v)} contentStyle={{ borderRadius: 8, border: '1px solid ' + chartColors.tooltipBorder, backgroundColor: chartColors.tooltipBg, color: chartColors.tooltipText, fontSize: 12 }} />
                      <Bar dataKey="value" fill={chartColors.sage} radius={[0, 4, 4, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>

            {/* Top 5 Most Valuable — clickable */}
            <div className="card-luxury p-5">
              <h3 className="font-display text-base text-ink-600 mb-4">{t('cards.top5')}</h3>
              <div className="space-y-3">
                {topCards.map((card, idx) => {
                  const profit = (card.currentValue - card.purchasePrice) * card.quantity
                  const profitPctCard = card.purchasePrice > 0 ? ((card.currentValue - card.purchasePrice) / card.purchasePrice * 100) : 0
                  return (
                    <button
                      key={card.id}
                      onClick={() => setSelectedCard(card)}
                      className="w-full flex items-center gap-3 py-2 border-b border-bone-50 last:border-0 text-left hover:bg-bone-50/50 rounded-lg transition-colors -mx-1 px-1"
                    >
                      <div className="flex-shrink-0 w-8 h-8 rounded-lg bg-bone-100 flex items-center justify-center">
                        <span className="text-sm font-bold text-ink-400">#{idx + 1}</span>
                      </div>
                      <div className="w-10 h-14 rounded-lg bg-bone-50 overflow-hidden flex-shrink-0">
                        <img src={card.imageUrl} alt={card.name} className="w-full h-full object-cover" onError={e => { (e.target as HTMLImageElement).style.display = 'none' }} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-ink-600 truncate">{getTypeEmoji(card.type)} {card.name}</p>
                        <p className="text-xs text-ink-400">{card.set} · {getConditionLabel(card.condition)}{card.graded ? ` · PSA ${card.gradingScore}` : ''}</p>
                      </div>
                      <div className="text-right flex-shrink-0">
                        <p className="font-display text-sm text-ink-700">{formatCurrency(card.currentValue * card.quantity)}</p>
                        <p className={`text-xs font-medium ${profit >= 0 ? 'text-status-ready' : 'text-status-alert'}`}>
                          {profit >= 0 ? '+' : ''}{profitPctCard.toFixed(0)}%
                        </p>
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        )}

        {/* ═══ COLLECTION TAB ═══ */}
        {activeTab === 'collection' && (
          <div className="space-y-4">
            {/* Search & Filters Bar */}
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="flex-1 relative">
                <Search size={16} strokeWidth={1.5} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-300" />
                <input
                  type="text"
                  placeholder={t('cards.searchPlaceholder')}
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  className="w-full pl-9 pr-4 py-2.5 rounded-xl border border-bone-200 text-sm text-ink-600 placeholder:text-ink-300 focus:outline-none focus:border-sage-400 transition-colors bg-white"
                />
                {search && (
                  <button onClick={() => setSearch('')} className="absolute right-3 top-1/2 -translate-y-1/2">
                    <X size={14} strokeWidth={1.5} className="text-ink-300 hover:text-ink-500" />
                  </button>
                )}
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => setShowFilters(!showFilters)}
                  className={`flex items-center gap-1.5 px-3 py-2.5 rounded-xl border text-sm font-medium transition-colors ${
                    showFilters ? 'bg-sage-50 border-sage-300 text-sage-700' : 'border-bone-200 text-ink-500 hover:border-ink-300'
                  }`}
                >
                  <Filter size={14} strokeWidth={1.5} />
                  {t('cards.filters')}
                  {showFilters ? <ChevronUp size={12} strokeWidth={1.5} /> : <ChevronDown size={12} strokeWidth={1.5} />}
                </button>
                <div className="flex rounded-xl border border-bone-200 overflow-hidden">
                  <button
                    onClick={() => setViewMode('grid')}
                    className={`p-2.5 transition-colors ${viewMode === 'grid' ? 'bg-sage-50 text-sage-600' : 'text-ink-400 hover:text-ink-500'}`}
                  >
                    <LayoutGrid size={16} strokeWidth={1.5} />
                  </button>
                  <button
                    onClick={() => setViewMode('list')}
                    className={`p-2.5 transition-colors ${viewMode === 'list' ? 'bg-sage-50 text-sage-600' : 'text-ink-400 hover:text-ink-500'}`}
                  >
                    <List size={16} strokeWidth={1.5} />
                  </button>
                </div>
              </div>
            </div>

            {/* Expanded Filters */}
            {showFilters && (
              <div className="card-luxury p-4 space-y-3">
                <div>
                  <p className="text-xs text-ink-400 uppercase tracking-wide mb-2">{t('cards.game')}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {GAME_FILTERS.map(f => (
                      <button
                        key={f.id}
                        onClick={() => setGameFilter(f.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                          gameFilter === f.id ? 'bg-sage-500 text-white' : 'bg-bone-50 text-ink-500 hover:bg-bone-100'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <p className="text-xs text-ink-400 uppercase tracking-wide mb-2">{t('cards.rarity')}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {RARITY_FILTERS.map(f => (
                      <button
                        key={f.id}
                        onClick={() => setRarityFilter(f.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                          rarityFilter === f.id ? 'bg-sage-500 text-white' : 'bg-bone-50 text-ink-500 hover:bg-bone-100'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex items-center gap-4">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={gradedOnly}
                      onChange={e => setGradedOnly(e.target.checked)}
                      className="rounded border-bone-300 text-sage-500 focus:ring-sage-400"
                    />
                    <span className="text-xs text-ink-500 font-medium">{t('cards.gradedOnly')}</span>
                  </label>
                </div>
                <div>
                  <p className="text-xs text-ink-400 uppercase tracking-wide mb-2">{t('cards.sortBy')}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { id: 'value' as SortField, label: t('cards.value') },
                      { id: 'profit' as SortField, label: t('cards.profit') },
                      { id: 'name' as SortField, label: t('name') },
                      { id: 'date' as SortField, label: t('cards.date') },
                    ].map(s => (
                      <button
                        key={s.id}
                        onClick={() => toggleSort(s.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1 ${
                          sortField === s.id ? 'bg-ink-600 text-white' : 'bg-bone-50 text-ink-500 hover:bg-bone-100'
                        }`}
                      >
                        {s.label}
                        {sortField === s.id && (
                          <ArrowUpDown size={10} strokeWidth={1.5} />
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Results count */}
            <p className="text-xs text-ink-400">
              {filteredCards.length} {filteredCards.length === 1 ? t('cards.cardFound') : t('cards.cardsFound')}
              {(gameFilter !== 'all' || rarityFilter !== 'all' || gradedOnly || search) && (
                <button onClick={() => { setSearch(''); setGameFilter('all'); setRarityFilter('all'); setGradedOnly(false) }} className="ml-2 text-sage-500 hover:text-sage-600 underline">
                  {t('cards.clearFilters')}
                </button>
              )}
            </p>

            {/* Grid View */}
            {viewMode === 'grid' && (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                {filteredCards.map(card => {
                  const profit = (card.currentValue - card.purchasePrice) * card.quantity
                  return (
                    <button
                      key={card.id}
                      onClick={() => setSelectedCard(card)}
                      className="card-luxury p-3 text-left hover:border-sage-300 transition-all group"
                    >
                      <div className="aspect-[2.5/3.5] rounded-lg bg-bone-50 overflow-hidden mb-2.5 relative">
                        <img
                          src={card.imageUrl}
                          alt={card.name}
                          className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
                          onError={e => {
                            const el = e.target as HTMLImageElement
                            el.style.display = 'none'
                            el.parentElement!.innerHTML = `<div class="w-full h-full flex items-center justify-center text-3xl">${getTypeEmoji(card.type)}</div>`
                          }}
                        />
                        {card.graded && (
                          <div className="absolute top-1.5 right-1.5 bg-ink-600/80 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-md backdrop-blur-sm">
                            PSA {card.gradingScore}
                          </div>
                        )}
                        {card.quantity > 1 && (
                          <div className="absolute top-1.5 left-1.5 bg-white/90 text-ink-600 text-[10px] font-bold px-1.5 py-0.5 rounded-md">
                            x{card.quantity}
                          </div>
                        )}
                      </div>
                      <p className="text-xs font-medium text-ink-600 truncate">{card.name}</p>
                      <p className="text-[10px] text-ink-400 truncate mt-0.5">{card.set}</p>
                      <div className="flex items-center justify-between mt-1.5">
                        <p className="text-sm font-display font-medium text-ink-700">{formatCurrency(card.currentValue * card.quantity)}</p>
                        <span className={`text-[10px] font-medium ${profit >= 0 ? 'text-status-ready' : 'text-status-alert'}`}>
                          {profit >= 0 ? '↑' : '↓'}{card.purchasePrice > 0 ? Math.abs(((card.currentValue - card.purchasePrice) / card.purchasePrice * 100)).toFixed(0) : 0}%
                        </span>
                      </div>
                    </button>
                  )
                })}
              </div>
            )}

            {/* List View */}
            {viewMode === 'list' && (
              <div className="space-y-2">
                {filteredCards.map(card => {
                  const profit = (card.currentValue - card.purchasePrice) * card.quantity
                  const profitPctCard = card.purchasePrice > 0 ? ((card.currentValue - card.purchasePrice) / card.purchasePrice * 100) : 0
                  return (
                    <button
                      key={card.id}
                      onClick={() => setSelectedCard(card)}
                      className="card-luxury p-3 w-full flex items-center gap-3 hover:border-sage-300 transition-all text-left"
                    >
                      <div className="w-10 h-14 rounded-lg bg-bone-50 overflow-hidden flex-shrink-0">
                        <img
                          src={card.imageUrl}
                          alt={card.name}
                          className="w-full h-full object-cover"
                          onError={e => { (e.target as HTMLImageElement).style.display = 'none' }}
                        />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="text-sm font-medium text-ink-600 truncate">{getTypeEmoji(card.type)} {card.name}</p>
                          {card.graded && (
                            <span className="flex-shrink-0 text-[10px] font-bold bg-ink-100 text-ink-500 px-1.5 py-0.5 rounded">PSA {card.gradingScore}</span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 mt-0.5">
                          <span className={`text-[10px] px-1.5 py-0.5 rounded border ${getGameColor(card.game)}`}>{getGameLabel(card.game)}</span>
                          <span className={`text-[10px] px-1.5 py-0.5 rounded border ${getRarityColor(card.rarity)}`}>{getRarityLabel(card.rarity)}</span>
                          <span className="text-[10px] text-ink-400">{card.set}</span>
                        </div>
                      </div>
                      <div className="text-right flex-shrink-0">
                        <p className="font-display text-sm text-ink-700">{formatCurrency(card.currentValue * card.quantity)}</p>
                        <p className={`text-xs font-medium ${profit >= 0 ? 'text-status-ready' : 'text-status-alert'}`}>
                          {profit >= 0 ? '+' : ''}{profitPctCard.toFixed(0)}%
                        </p>
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {/* ═══ SCANNER TAB ═══ */}
        {activeTab === 'scanner' && (
          <div className="max-w-md mx-auto">
            <div className="mb-4">
              <h2 className="font-display text-lg text-ink-600 mb-1">{t('cards.scannerTitle')}</h2>
              <p className="text-sm text-ink-400">{t('cards.scannerDesc')}</p>
            </div>
            <CardScanner onCardAdded={handleScannerCardAdded} />
          </div>
        )}

        {/* ═══ CARD DETAIL MODAL ═══ */}
        {selectedCard && (
          <div className="fixed inset-0 bg-ink-700/50 z-50 flex items-end sm:items-center justify-center" onClick={() => setSelectedCard(null)}>
            <div
              className="bg-white rounded-t-2xl sm:rounded-2xl w-full max-w-full sm:max-w-lg sm:mx-4 max-h-[85vh] overflow-y-auto"
              onClick={e => e.stopPropagation()}
            >
              {/* Card Image */}
              <div className="relative bg-gradient-to-b from-bone-100 to-white p-6 pb-0">
                <button onClick={() => setSelectedCard(null)} className="absolute top-4 right-4 w-8 h-8 rounded-full bg-white/80 flex items-center justify-center hover:bg-white transition-colors">
                  <X size={16} strokeWidth={1.5} className="text-ink-500" />
                </button>
                <div className="w-48 mx-auto aspect-[2.5/3.5] rounded-xl overflow-hidden shadow-luxury-lg">
                  <img
                    src={selectedCard.imageUrl}
                    alt={selectedCard.name}
                    className="w-full h-full object-cover"
                    onError={e => {
                      const el = e.target as HTMLImageElement
                      el.style.display = 'none'
                      el.parentElement!.innerHTML = `<div class="w-full h-full flex items-center justify-center text-5xl bg-bone-50">${getTypeEmoji(selectedCard.type)}</div>`
                    }}
                  />
                </div>
              </div>

              <div className="p-6 space-y-4">
                {/* Name & Badges */}
                <div>
                  <h2 className="font-display text-xl text-ink-700">{selectedCard.name}</h2>
                  <div className="flex flex-wrap items-center gap-1.5 mt-2">
                    <span className={`text-xs px-2 py-0.5 rounded-full border ${getGameColor(selectedCard.game)}`}>{getGameLabel(selectedCard.game)}</span>
                    <span className={`text-xs px-2 py-0.5 rounded-full border ${getRarityColor(selectedCard.rarity)}`}>{getRarityLabel(selectedCard.rarity)}</span>
                    <span className="text-xs px-2 py-0.5 rounded-full border bg-bone-50 text-ink-500 border-bone-200">{getConditionLabel(selectedCard.condition)}</span>
                    {selectedCard.graded && (
                      <span className="text-xs px-2 py-0.5 rounded-full border bg-ink-600 text-white border-ink-600 flex items-center gap-1">
                        <Shield size={10} strokeWidth={1.5} /> PSA {selectedCard.gradingScore}
                      </span>
                    )}
                  </div>
                </div>

                {/* Details */}
                <div className="card-luxury divide-y divide-bone-100">
                  <div className="p-3 flex justify-between items-center">
                    <span className="text-xs text-ink-400">{t('cards.set')}</span>
                    <span className="text-sm text-ink-600">{selectedCard.set}</span>
                  </div>
                  <div className="p-3 flex justify-between items-center">
                    <span className="text-xs text-ink-400">{t('cards.number')}</span>
                    <span className="text-sm text-ink-500 font-mono">{selectedCard.number}</span>
                  </div>
                  <div className="p-3 flex justify-between items-center">
                    <span className="text-xs text-ink-400">{t('cards.type')}</span>
                    <span className="text-sm text-ink-600">{getTypeEmoji(selectedCard.type)} {selectedCard.type}</span>
                  </div>
                  <div className="p-3 flex justify-between items-center">
                    <span className="text-xs text-ink-400">{t('cards.quantity')}</span>
                    <span className="text-sm text-ink-600">{selectedCard.quantity}</span>
                  </div>
                  <div className="p-3 flex justify-between items-center">
                    <span className="text-xs text-ink-400">{t('cards.addedOn')}</span>
                    <span className="text-sm text-ink-500">{toLocaleDate(selectedCard.dateAdded)}</span>
                  </div>
                  {selectedCard.edition && (
                    <div className="p-3 flex justify-between items-center">
                      <span className="text-xs text-ink-400">{t('cards.edition')}</span>
                      <span className="text-sm text-ink-500">{selectedCard.edition}</span>
                    </div>
                  )}
                  {selectedCard.foilType && (
                    <div className="p-3 flex justify-between items-center">
                      <span className="text-xs text-ink-400">{t('cards.foilType')}</span>
                      <span className="text-sm text-ink-500">{selectedCard.foilType}</span>
                    </div>
                  )}
                </div>

                {/* Financial */}
                <div className="card-luxury p-4">
                  <div className="grid grid-cols-3 gap-3 text-center">
                    <div>
                      <p className="text-[10px] text-ink-400 uppercase tracking-wide">{t('cards.invested')}</p>
                      <p className="text-sm font-medium text-ink-500 mt-1">{formatCurrency(selectedCard.purchasePrice * selectedCard.quantity)}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-ink-400 uppercase tracking-wide">{t('cards.currentValue')}</p>
                      <p className="font-display text-lg text-ink-700 mt-0.5">{formatCurrency(selectedCard.currentValue * selectedCard.quantity)}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-ink-400 uppercase tracking-wide">{t('cards.profit')}</p>
                      {(() => {
                        const p = (selectedCard.currentValue - selectedCard.purchasePrice) * selectedCard.quantity
                        return (
                          <p className={`text-sm font-medium mt-1 ${p >= 0 ? 'text-status-ready' : 'text-status-alert'}`}>
                            {p >= 0 ? '+' : ''}{formatCurrency(p)}
                          </p>
                        )
                      })()}
                    </div>
                  </div>
                </div>

                {/* Storage Location */}
                <div className="card-luxury p-3">
                  <div className="flex items-center gap-2">
                    <MapPin size={14} strokeWidth={1.5} className="text-ink-400" />
                    <div>
                      <p className="text-xs text-ink-400">{t('cards.storage')}</p>
                      <p className="text-sm text-ink-600">
                        {selectedCard.graded
                          ? `Cofre — PSA Slab #${selectedCard.gradingScore}`
                          : 'Binder Premium — Sleeve + Top Loader'}
                      </p>
                    </div>
                  </div>
                </div>

                {selectedCard.notes && (
                  <div className="bg-bone-50 rounded-xl p-3">
                    <p className="text-xs text-ink-400 mb-1">{t('cards.notes')}</p>
                    <p className="text-sm text-ink-500">{selectedCard.notes}</p>
                  </div>
                )}

                {/* Marketplace Links */}
                {selectedCard.cardmarketUrl && (
                  <a
                    href={selectedCard.cardmarketUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-center gap-2 py-2.5 rounded-xl border border-bone-200 text-ink-500 text-sm font-medium hover:bg-bone-50 transition-colors"
                  >
                    <ExternalLink size={14} strokeWidth={1.5} />
                    {t('cards.viewCardmarket')}
                  </a>
                )}
                {selectedCard.sourceUrl && !selectedCard.cardmarketUrl && (
                  <a
                    href={selectedCard.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-center gap-2 py-2.5 rounded-xl border border-bone-200 text-ink-500 text-sm font-medium hover:bg-bone-50 transition-colors"
                  >
                    <ExternalLink size={14} strokeWidth={1.5} />
                    {t('cards.viewMarketplace')}
                  </a>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
