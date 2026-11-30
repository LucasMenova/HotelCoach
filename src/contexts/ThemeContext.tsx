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
  /**
   * Translation helper com fallback inline.
   * - Se key existe na lang ativa: traduz
   * - Senão se key existe em PT-BR: usa PT-BR
   * - Senão: retorna `fallback` (texto PT inline)
   *
   * Permite migração gradual: páginas legacy podem usar `tt('some.key', 'Texto PT')`
   * sem precisar adicionar a key em translations.ts primeiro. Quando key for
   * adicionada depois, EN/ES traduzem automaticamente.
   */
  tt: (key: string, fallback: string) => string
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
  language: 'pt-BR', setLanguage: () => {},
  t: (k) => k, tt: (_, f) => f,
  ocrLang: 'por',
})

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>('light')
  const [language, setLanguageState] = useState<Language>('pt-BR')
  // Só persiste depois de ler o valor salvo. Sem isso, o efeito de escrita
  // rodava na montagem com o default 'light' e sobrescrevia a preferência
  // (flash claro a cada carga; no StrictMode a escolha se perdia).
  const [ready, setReady] = useState(false)

  useEffect(() => {
    try {
      const saved = localStorage.getItem('hotel-coach-theme') as Theme | null
      if (saved === 'dark' || saved === 'light') setThemeState(saved)
      const savedLang = localStorage.getItem('hotel-coach-lang') as Language | null
      if (savedLang) setLanguageState(savedLang)
    } catch {
      /* storage bloqueado: segue o default */
    }
    setReady(true)
  }, [])

  useEffect(() => {
    if (!ready) return
    document.documentElement.classList.toggle('dark', theme === 'dark')
    try {
      localStorage.setItem('hotel-coach-theme', theme)
    } catch {
      /* ignore */
    }
  }, [theme, ready])

  const setTheme = (t: Theme) => setThemeState(t)
  const toggleTheme = () => setThemeState(prev => prev === 'light' ? 'dark' : 'light')

  const setLanguage = (l: Language) => {
    setLanguageState(l)
    localStorage.setItem('hotel-coach-lang', l)
  }

  const t = (key: string): string =>
    allTranslations[language]?.[key] || allTranslations['pt-BR']?.[key] || key

  const tt = (key: string, fallback: string): string => {
    const fromActive = allTranslations[language]?.[key]
    if (fromActive) return fromActive
    const fromPt = allTranslations['pt-BR']?.[key]
    if (fromPt) return fromPt
    return fallback
  }

  return (
    <ThemeContext.Provider value={{
      theme, setTheme, toggleTheme,
      language, setLanguage, t, tt,
      ocrLang: ocrLangMap[language],
    }}>
      {children}
    </ThemeContext.Provider>
  )
}

export const useTheme = () => useContext(ThemeContext)
export { languageLabels }
