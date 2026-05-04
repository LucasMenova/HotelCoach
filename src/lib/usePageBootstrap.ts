'use client'

/**
 * usePageBootstrap — pattern OBRIGATÓRIO pra carregar dados em pages do (app)/.
 *
 * Substitui o pattern antigo de `useEffect(() => { load() }, [load])` que tinha
 * race condition em soft-nav: quando voltava pra uma page e o PropertyContext
 * ainda não tinha resolvido, propertyId era undefined → early return em load()
 * sem setLoading(false) → tela travada em "Carregando dados…" pra sempre.
 *
 * Garante:
 *   1. Aguarda auth + property contexts terminarem de resolver
 *   2. Se não há propertyId após resolução (sem membership), sai do estado
 *      de loading via setLoading(false) — tela mostra empty state, não skeleton
 *   3. Dispara load() apenas quando os contextos estão prontos
 *   4. Defense-in-depth: se load() retornar prematuramente sem mexer no
 *      loading state (early return), garante que o spinner não fica eterno.
 *      Necessário porque algumas pages têm guards adicionais no load() que,
 *      quando retornam, deixavam loading=true forever.
 *
 * O `load()` interno deve usar `try/finally` pra garantir que setLoading(false)
 * roda mesmo em caso de erro/timeout da RPC.
 *
 * @example
 *   const { currentProperty } = useProperty()
 *   const propertyId = currentProperty?.id
 *
 *   const [loading, setLoading] = useState(true)
 *   const [data, setData] = useState<T | null>(null)
 *
 *   const load = useCallback(async () => {
 *     if (!propertyId) return
 *     setLoading(true)
 *     try {
 *       const { data: r, error } = await supabase.rpc('xxx', { p_property_id: propertyId })
 *       if (!error && r) setData(r as T)
 *     } finally {
 *       setLoading(false)
 *     }
 *   }, [propertyId])
 *
 *   usePageBootstrap(load, setLoading)
 */

import { useEffect } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { useProperty } from '@/contexts/PropertyContext'

export function usePageBootstrap(
  load: () => void | Promise<void>,
  setLoading: (v: boolean) => void,
) {
  const { loading: authLoading } = useAuth()
  const { currentProperty, loading: propertyLoading } = useProperty()
  const propertyId = currentProperty?.id

  useEffect(() => {
    // Aguarda contexts resolverem (race condition de soft-nav)
    if (authLoading || propertyLoading) return
    // Sem property após resolução → sai do loading (em vez de travar em true)
    if (!propertyId) { setLoading(false); return }

    // Defense-in-depth: se load() rejeitar OU retornar sem mexer no
    // loading state (early return em pages com guards extras), forçamos
    // setLoading(false) após o load resolver. Pages bem-comportadas
    // (try/finally) já chamam setLoading(false) internamente — chamar
    // de novo é idempotente.
    let cancelled = false
    Promise.resolve(load())
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => { cancelled = true }
  }, [load, setLoading, authLoading, propertyLoading, propertyId])
}
