'use client'

import { useState } from 'react'
import Header from '@/components/layout/Header'
import { useData } from '@/contexts/DataContext'
import { useTheme } from '@/contexts/ThemeContext'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import { EmptyState } from '@/components/shared/EmptyState'
import { ChefHat, Plus, AlertCircle, X, UtensilsCrossed, Sun, Apple, Moon } from 'lucide-react'
import toast from 'react-hot-toast'

export default function MenuPage() {
  const { menus, addMenu, preferences } = useData()
  const { t } = useTheme()
  const { formatDate } = useLocalizedFormatters()

  const mealTypeLabels: Record<string, { label: string; icon: React.ReactNode }> = {
    breakfast: { label: t('menu.breakfast'), icon: <Sun size={14} strokeWidth={1.5} /> },
    lunch: { label: t('menu.lunch'), icon: <UtensilsCrossed size={14} strokeWidth={1.5} /> },
    snack: { label: t('menu.snack'), icon: <Apple size={14} strokeWidth={1.5} /> },
    dinner: { label: t('menu.dinner'), icon: <Moon size={14} strokeWidth={1.5} /> },
  }
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ mealType: 'lunch', dishes: '', guests: '2', notes: '', kitchen: 'principal', team: 'joao' })

  // Pull resident dietary restrictions from DataContext (DB-backed via
  // resident_preferences table) instead of the mock import this page used
  // to reach for. If preferences haven't loaded yet the list is empty —
  // the UI handles that shape already.
  const restrictions = preferences.flatMap((r) =>
    (r.food?.restrictions ?? []).map((res) => ({
      resident: r.residentName.split(' ')[0],
      restriction: res,
    })),
  )

  const handleCreate = () => {
    if (!form.dishes.trim()) { toast.error(t('menu.addDishes')); return }
    const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1)
    const dishes = form.dishes.split(',').map(d => d.trim()).filter(Boolean)
    addMenu({
      id: `menu-new-${Date.now()}`, date: tomorrow,
      meals: [{
        type: form.mealType as any, dishes,
        dietaryTags: [], guestCount: parseInt(form.guests) || 2,
        notes: form.notes || undefined,
      }],
    })
    toast.success(`${mealTypeLabels[form.mealType]?.label || form.mealType} — ${form.kitchen === 'principal' ? t('menu.kitchenMain') : t('menu.kitchenGourmet')} — ${form.team === 'joao' ? t('menu.chefInternal') : t('menu.chefExternal')}`)
    setForm({ mealType: 'lunch', dishes: '', guests: '2', notes: '', kitchen: 'principal', team: 'joao' }); setShowForm(false)
  }

  return (
    <div className="page-enter">
      <Header title={t('nav.menu')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">
        <div className="flex items-center justify-between mb-2">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">{t('menu.title')}</h1>
            <p className="text-sm text-ink-400">{t('menu.subtitle')}</p>
          </div>
          <button onClick={() => setShowForm(true)} className="flex items-center gap-2 bg-sage-500 hover:bg-sage-600 text-white px-4 py-2.5 rounded-xl text-sm font-medium transition-colors">
            <Plus size={16} strokeWidth={1.5} /><span className="hidden sm:inline">{t('menu.planMeal')}</span>
          </button>
        </div>

        {showForm && (
          <div className="card-luxury p-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-base text-ink-600">{t('menu.newMeal')}</h3>
              <button onClick={() => setShowForm(false)} className="p-1 hover:bg-bone-50 rounded-lg"><X size={16} strokeWidth={1.5} className="text-ink-400" /></button>
            </div>
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select value={form.mealType} onChange={e => setForm(p => ({ ...p, mealType: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400 text-ink-600">
                  <option value="breakfast">{t('menu.breakfast')}</option><option value="lunch">{t('menu.lunch')}</option><option value="snack">{t('menu.snack')}</option><option value="dinner">{t('menu.dinner')}</option>
                </select>
                <input type="number" placeholder={t('menu.guests')} value={form.guests} onChange={e => setForm(p => ({ ...p, guests: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select value={form.kitchen} onChange={e => setForm(p => ({ ...p, kitchen: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400 text-ink-600">
                  <option value="principal">{t('menu.kitchenMain')}</option><option value="gourmet">{t('menu.kitchenGourmet')}</option><option value="externa">{t('menu.kitchenExternal')}</option>
                </select>
                <select value={form.team} onChange={e => setForm(p => ({ ...p, team: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400 text-ink-600">
                  <option value="joao">{t('menu.chefInternal')}</option><option value="externo">{t('menu.chefExternal')}</option>
                </select>
              </div>
              <textarea placeholder={t('menu.dishesPlaceholder')} value={form.dishes} onChange={e => setForm(p => ({ ...p, dishes: e.target.value }))} rows={3} className="w-full px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400 resize-none" />
              <input type="text" placeholder={t('menu.notesOptional')} value={form.notes} onChange={e => setForm(p => ({ ...p, notes: e.target.value }))} className="w-full px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" />
              <button onClick={handleCreate} disabled={!form.dishes.trim()} className="w-full py-2.5 bg-sage-500 hover:bg-sage-600 text-white rounded-xl text-sm font-medium transition-colors disabled:opacity-40 flex items-center justify-center gap-2">
                <Plus size={14} strokeWidth={1.5} /> {t('menu.planMeal')}
              </button>
            </div>
          </div>
        )}

        <div className="bg-status-attention-soft border border-status-attention-border rounded-xl p-4">
          <div className="flex items-center gap-2 mb-2"><AlertCircle size={16} strokeWidth={1.5} className="text-status-attention" /><p className="text-sm font-medium text-amber-800">{t('menu.restrictions')}</p></div>
          <div className="flex flex-wrap gap-2">
            {restrictions.map((r, i) => (
              <span key={i} className="text-xs bg-white border border-status-attention-border text-status-attention-text px-2.5 py-1 rounded-full"><span className="font-medium">{r.resident}:</span> {r.restriction}</span>
            ))}
          </div>
        </div>

        <div className="space-y-4">
          {menus.length === 0 && (
            <div className="card-luxury">
              <EmptyState
                icon={<UtensilsCrossed size={24} strokeWidth={1.5} className="text-sage-500" />}
                title={t('empty.menu.title')}
                description={t('empty.menu.description')}
                action={
                  <button onClick={() => setShowForm(true)} className="flex items-center gap-2 bg-sage-500 hover:bg-sage-600 text-white px-4 py-2.5 rounded-xl text-sm font-medium transition-colors">
                    <Plus size={14} strokeWidth={1.5} /> {t('menu.planMeal')}
                  </button>
                }
              />
            </div>
          )}
          {menus.map(day => (
            <div key={day.id} className="card-luxury overflow-hidden">
              <div className="bg-bone-50 border-b border-bone-200 px-5 py-3 flex items-center justify-between">
                <h2 className="font-display text-base text-ink-600">{formatDate(day.date)}</h2>
                {day.meals.some(m => m.guestCount && m.guestCount > 2) && <span className="text-xs bg-clay-300/10 text-clay-400 border border-clay-300/20 px-2.5 py-0.5 rounded-full flex items-center gap-1"><ChefHat size={10} strokeWidth={1.5} /> {t('menu.guests')}</span>}
              </div>
              <div className="divide-y divide-bone-100">
                {day.meals.map((meal, mIdx) => (
                  <div key={mIdx} className="px-5 py-4">
                    <div className="flex items-start justify-between mb-2">
                      <p className="text-xs font-medium text-ink-500 uppercase tracking-wide flex items-center gap-1.5">
                        {mealTypeLabels[meal.type]?.icon} {mealTypeLabels[meal.type]?.label || meal.type}
                      </p>
                      {meal.guestCount && meal.guestCount > 2 && <span className="text-xs text-ink-400">{meal.guestCount} {t('manager.people')}</span>}
                    </div>
                    <div className="flex flex-wrap gap-2 mb-2">
                      {meal.dishes.map((dish, dIdx) => <span key={dIdx} className="text-sm text-ink-600 bg-bone-50 border border-bone-200 px-2.5 py-1 rounded-lg">{dish}</span>)}
                    </div>
                    {meal.dietaryTags.length > 0 && <div className="flex flex-wrap gap-1.5">{meal.dietaryTags.map((tag, tIdx) => <span key={tIdx} className="text-xs text-sage-600 bg-sage-50 px-2 py-0.5 rounded-full">{tag}</span>)}</div>}
                    {meal.notes && <p className="text-xs text-ink-400 mt-2 italic">{meal.notes}</p>}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
