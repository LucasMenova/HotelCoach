'use client'

import { createContext, useContext, useState, useEffect, ReactNode } from 'react'
import { allTranslations, type Language } from '@/lib/translations'

export type Theme = 'light' | 'dark'
export type { Language }

interface ThemeContextType {
  theme: Theme
  setTheme: (t: Theme) => void
  toggleTheme: () => void
  language: Language
  setLanguage: (l: Language) => void
  t: (key: string) => string
  ocrLang: string
}

const ocrLangMap: Record<Language, string> = {
  'pt-BR': 'por', 'en': 'eng', 'es': 'spa',
}

const languageLabels: Record<Language, string> = {
  'pt-BR': 'Português (Brasil)', 'en': 'English', 'es': 'Español',
}

const ThemeContext = createContext<ThemeContextType>({
  theme: 'light', setTheme: () => {}, toggleTheme: () => {},
  language: 'pt-BR', setLanguage: () => {}, t: (k) => k, ocrLang: 'por',
})

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>('light')
  const [language, setLanguageState] = useState<Language>('pt-BR')

  useEffect(() => {
    const saved = localStorage.getItem('hotel-coach-theme') as Theme | null
    if (saved) setThemeState(saved)
    const savedLang = localStorage.getItem('hotel-coach-lang') as Language | null
    if (savedLang) setLanguageState(savedLang)
  }, [])

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
    localStorage.setItem('hotel-coach-theme', theme)
  }, [theme])

  const setTheme = (t: Theme) => setThemeState(t)
  const toggleTheme = () => setThemeState(prev => prev === 'light' ? 'dark' : 'light')

  const setLanguage = (l: Language) => {
    setLanguageState(l)
    localStorage.setItem('hotel-coach-lang', l)
  }

  const t = (key: string): string =>
    allTranslations[language]?.[key] || allTranslations['pt-BR']?.[key] || key

  return (
    <ThemeContext.Provider value={{
      theme, setTheme, toggleTheme,
      language, setLanguage, t,
      ocrLang: ocrLangMap[language],
    }}>
      {children}
    </ThemeContext.Provider>
  )
}

export const useTheme = () => useContext(ThemeContext)
export { languageLabels }
