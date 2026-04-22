'use client'

import { useState } from 'react'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useData } from '@/contexts/DataContext'
import { Heart, Coffee, Thermometer, Bed, Clock, AlertCircle, Edit3, Save, X, Plus } from 'lucide-react'
import toast from 'react-hot-toast'

export default function PreferencesPage() {
  const { t } = useTheme()
  const { preferences, updatePreferences } = useData()
  const [selected, setSelected] = useState(preferences[0]?.residentId || '')
  const [editing, setEditing] = useState<string | null>(null)
  const [editValue, setEditValue] = useState('')

  const prefs = preferences.find(p => p.residentId === selected)
  if (!prefs) return null

  const startEdit = (field: string, currentValue: string) => {
    setEditing(field); setEditValue(currentValue)
  }

  const saveEdit = (section: string, field: string) => {
    if (section === 'environment' && field === 'idealTemperature') {
      updatePreferences(selected, { environment: { ...prefs.environment, idealTemperature: parseInt(editValue) || prefs.environment.idealTemperature } })
    } else if (section === 'environment') {
      updatePreferences(selected, { environment: { ...prefs.environment, [field]: editValue } })
    } else if (section === 'bedroom') {
      updatePreferences(selected, { bedroom: { ...prefs.bedroom, [field]: editValue } })
    } else if (section === 'routine') {
      updatePreferences(selected, { routine: { ...prefs.routine, [field]: editValue } })
    } else if (section === 'general') {
      updatePreferences(selected, { general: { ...prefs.general, [field]: editValue } })
    }
    toast.success(t('prefs.updated'))
    setEditing(null)
  }

  const addFoodItem = (list: 'favorites' | 'dislikes' | 'restrictions', value: string) => {
    if (!value.trim()) return
    const updated = { ...prefs.food, [list]: [...prefs.food[list], value.trim()] }
    updatePreferences(selected, { food: updated })
    toast.success(t('prefs.itemAdded'))
  }

  const removeFoodItem = (list: 'favorites' | 'dislikes' | 'restrictions', index: number) => {
    const updated = { ...prefs.food, [list]: prefs.food[list].filter((_, i) => i !== index) }
    updatePreferences(selected, { food: updated })
  }

  const EditableField = ({ section, field, label, value }: { section: string; field: string; label: string; value: string }) => {
    const key = `${section}.${field}`
    const isEditing = editing === key
    return (
      <div className="flex items-center justify-between py-2 border-b border-bone-100">
        <p className="text-sm text-ink-500">{label}</p>
        {isEditing ? (
          <div className="flex items-center gap-1">
            <input type="text" value={editValue} onChange={e => setEditValue(e.target.value)} className="px-2 py-1 border border-sage-300 rounded-lg text-sm w-40 focus:outline-none" autoFocus />
            <button onClick={() => saveEdit(section, field)} className="p-1 text-sage-600 hover:bg-sage-50 rounded"><Save size={14} strokeWidth={1.5} /></button>
            <button onClick={() => setEditing(null)} className="p-1 text-ink-400 hover:bg-bone-50 rounded"><X size={14} strokeWidth={1.5} /></button>
          </div>
        ) : (
          <div className="flex items-center gap-1.5">
            <p className="text-sm font-medium text-ink-600">{value}</p>
            <button onClick={() => startEdit(key, value)} className="p-1 text-ink-300 hover:text-sage-600 rounded"><Edit3 size={12} strokeWidth={1.5} /></button>
          </div>
        )}
      </div>
    )
  }

  const TagList = ({ list, label, color, section }: { list: string[]; label: string; color: string; section: 'favorites' | 'dislikes' | 'restrictions' }) => {
    const [adding, setAdding] = useState(false)
    const [newVal, setNewVal] = useState('')
    const colorMap: Record<string, string> = { red: 'bg-status-alert-soft border-status-alert-border text-status-alert-text', green: 'bg-sage-50 border-sage-200 text-sage-700', gray: 'bg-ink-50 border-ink-200 text-ink-500' }
    return (
      <div className="mb-3">
        <div className="flex items-center justify-between mb-2">
          <p className={`text-xs font-medium uppercase tracking-wide ${color === 'red' ? 'text-status-alert' : color === 'green' ? 'text-sage-600' : 'text-ink-400'}`}>{label}</p>
          <button onClick={() => setAdding(true)} className="text-ink-300 hover:text-sage-600"><Plus size={14} strokeWidth={1.5} /></button>
        </div>
        <div className="flex flex-wrap gap-2">
          {list.map((item, i) => (
            <span key={i} className={`text-xs border px-2.5 py-1 rounded-full flex items-center gap-1 ${colorMap[color]}`}>
              {item}
              <button onClick={() => removeFoodItem(section, i)} className="hover:opacity-60"><X size={10} strokeWidth={1.5} /></button>
            </span>
          ))}
          {adding && (
            <div className="flex items-center gap-1">
              <input type="text" value={newVal} onChange={e => setNewVal(e.target.value)} placeholder={t('prefs.newItem')} className="px-2 py-0.5 border border-bone-300 rounded-lg text-xs w-28 focus:outline-none" autoFocus onKeyDown={e => { if (e.key === 'Enter') { addFoodItem(section, newVal); setNewVal(''); setAdding(false) } }} />
              <button onClick={() => { addFoodItem(section, newVal); setNewVal(''); setAdding(false) }} className="text-sage-600"><Save size={12} strokeWidth={1.5} /></button>
              <button onClick={() => setAdding(false)} className="text-ink-400"><X size={12} strokeWidth={1.5} /></button>
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="page-enter">
      <Header title={t('prefs.title')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">
        <div className="mb-6">
          <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">{t('prefs.title')}</h1>
          <p className="text-sm text-ink-400">{t('prefs.subtitle')}</p>
        </div>

        <div className="flex gap-3 mb-6">
          {preferences.map(p => (
            <button key={p.residentId} onClick={() => setSelected(p.residentId)} className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium transition-all ${selected === p.residentId ? 'bg-ink-600 text-white shadow-luxury' : 'bg-bone-100 text-ink-500 hover:bg-bone-200'}`}>
              <div className="w-6 h-6 rounded-full bg-sage-400 flex items-center justify-center text-white text-xs font-bold">{p.residentName.charAt(0)}</div>
              {p.residentName.split(' ')[0]}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="card-luxury p-5">
            <div className="flex items-center gap-2 mb-4"><AlertCircle size={16} strokeWidth={1.5} className="text-clay-300" /><h2 className="font-display text-base text-ink-600">{t('prefs.food')}</h2></div>
            <TagList list={prefs.food.restrictions} label={t('prefs.restrictions')} color="red" section="restrictions" />
            <TagList list={prefs.food.favorites} label={t('prefs.favorites')} color="green" section="favorites" />
            <TagList list={prefs.food.dislikes} label={t('prefs.dislikes')} color="gray" section="dislikes" />
          </div>

          <div className="card-luxury p-5">
            <div className="flex items-center gap-2 mb-4"><Coffee size={16} strokeWidth={1.5} className="text-clay-300" /><h2 className="font-display text-base text-ink-600">{t('prefs.drinks')}</h2></div>
            <EditableField section="general" field="preferredWater" label={t('prefs.preferredWater')} value={prefs.general.preferredWater} />
            <EditableField section="general" field="coffeePreference" label={t('prefs.coffee')} value={prefs.general.coffeePreference} />
          </div>

          <div className="card-luxury p-5">
            <div className="flex items-center gap-2 mb-4"><Thermometer size={16} strokeWidth={1.5} className="text-sage-500" /><h2 className="font-display text-base text-ink-600">{t('prefs.environment')}</h2></div>
            <EditableField section="environment" field="idealTemperature" label={t('prefs.temperature')} value={`${prefs.environment.idealTemperature}°C`} />
            <EditableField section="environment" field="preferredFragrance" label={t('prefs.fragrance')} value={prefs.environment.preferredFragrance} />
            <EditableField section="environment" field="lightingPreference" label={t('prefs.lighting')} value={prefs.environment.lightingPreference} />
          </div>

          <div className="card-luxury p-5">
            <div className="flex items-center gap-2 mb-4"><Bed size={16} strokeWidth={1.5} className="text-sage-500" /><h2 className="font-display text-base text-ink-600">{t('prefs.bedroom')}</h2></div>
            <EditableField section="bedroom" field="pillowType" label={t('prefs.pillow')} value={prefs.bedroom.pillowType} />
            <EditableField section="bedroom" field="sheetPreference" label={t('prefs.sheets')} value={prefs.bedroom.sheetPreference} />
            <EditableField section="bedroom" field="turndownNotes" label={t('prefs.turndown')} value={prefs.bedroom.turndownNotes} />
          </div>

          <div className="card-luxury p-5">
            <div className="flex items-center gap-2 mb-4"><Clock size={16} strokeWidth={1.5} className="text-ink-400" /><h2 className="font-display text-base text-ink-600">{t('prefs.routine')}</h2></div>
            <EditableField section="routine" field="wakeUpTime" label={t('prefs.wakeUp')} value={prefs.routine.wakeUpTime} />
            <EditableField section="routine" field="morningRitual" label={t('prefs.morning')} value={prefs.routine.morningRitual} />
            <EditableField section="routine" field="nighttimeNotes" label={t('prefs.night')} value={prefs.routine.nighttimeNotes} />
          </div>

          <div className="card-luxury p-5">
            <div className="flex items-center gap-2 mb-4"><Heart size={16} strokeWidth={1.5} className="text-clay-300" /><h2 className="font-display text-base text-ink-600">{t('prefs.arrivalProtocol')}</h2></div>
            <ol className="space-y-2">
              {prefs.arrivalProtocol.map((step, i) => (
                <li key={i} className="flex items-start gap-2.5">
                  <span className="w-5 h-5 bg-sage-100 text-sage-700 rounded-full flex items-center justify-center text-xs font-medium flex-shrink-0 mt-0.5">{i + 1}</span>
                  <span className="text-sm text-ink-500">{step}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    </div>
  )
}
