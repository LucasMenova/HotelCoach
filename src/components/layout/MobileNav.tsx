'use client'

/**
 * MobileNav — dock inferior no celular, por papel (useNavItems().dockFor):
 *   gerente  · Hoje · Reservas · Quartos · Governança · Mais
 *   dono     · Início · Aprovações · Financeiro · Resumos · Mais
 *   equipe   · Início · Tarefas · Chamados · Chat · Mais
 * "Mais" abre o NavDrawer com todos os módulos (busca + grupos) e fica
 * ativo quando a tela atual não está no dock.
 */
import { useCallback, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { motion } from 'framer-motion'
import { useAuth } from '@/contexts/AuthContext'
import { cn } from '@/lib/utils'
import { NavDrawer } from './NavDrawer'
import { isNavActive, useNavItems } from './useNavItems'

export default function MobileNav() {
  const pathname = usePathname()
  const { currentUser } = useAuth()
  const { dockFor } = useNavItems()
  const [drawer, setDrawer] = useState(false)
  const close = useCallback(() => setDrawer(false), [])

  if (!currentUser) return null

  const items = dockFor(currentUser.role)
  const linked = items.filter((i) => i.href)
  const onDockRoute = linked.some((i) => i.href && isNavActive(pathname, i.href))

  return (
    <>
      <nav className="md:hidden fixed bottom-3 left-3 right-3 z-30 mh-dock safe-area-inset-bottom" aria-label="Navegação principal">
        <div className="flex items-center justify-around px-1.5 py-1.5">
          {items.map((item) => {
            const active = item.href ? isNavActive(pathname, item.href) : drawer || !onDockRoute
            const inner = (
              <>
                {active ? (
                  <motion.span
                    layoutId="mh-dock-pill"
                    aria-hidden
                    className="absolute inset-0 rounded-[18px] mh-nav-pill"
                    transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                  />
                ) : null}
                <span className={cn('relative', active && 'text-sage-500 dark:text-sage-300')}>{item.icon}</span>
                <span className="relative max-w-[4.5rem] truncate text-[11px] font-medium">{item.label}</span>
              </>
            )
            const cls = cn(
              'relative flex min-w-0 flex-1 flex-col items-center gap-0.5 px-2 py-1.5 rounded-[18px] transition-colors',
              active ? 'text-ink-700 dark:text-bone-50' : 'text-ink-400 dark:text-bone-300',
            )
            return item.href ? (
              <Link key={item.href} href={item.href} aria-current={active ? 'page' : undefined} className={cls}>
                {inner}
              </Link>
            ) : (
              <button key="more" type="button" onClick={() => setDrawer(true)} aria-expanded={drawer} aria-haspopup="dialog" className={cls}>
                {inner}
              </button>
            )
          })}
        </div>
      </nav>
      <NavDrawer open={drawer} onClose={close} />
    </>
  )
}
