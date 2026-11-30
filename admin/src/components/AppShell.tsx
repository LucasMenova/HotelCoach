// AppShell wraps every authenticated page. Provides Sidebar + TopBar +
// content area. Pages under app/(shell)/* inherit this automatically.
//
// Server component (reads env and session). Children is a client subtree.

import { createServerClient } from '@/lib/supabase-server'
import { Sidebar } from '@/components/Sidebar'
import { TopBar } from '@/components/TopBar'
import { ImpersonationBanner } from '@/components/ImpersonationBanner'

function envFor(url: string | undefined): 'prod' | 'staging' | 'local' {
  if (!url) return 'local'
  if (url.includes('admin.casa-coach.com')) return 'prod'
  if (url.includes('vercel.app')) return 'staging'
  return 'local'
}

export async function AppShell({ children }: { children: React.ReactNode }) {
  const supabase = createServerClient()
  const { data } = await supabase.auth.getUser()
  const email = data.user?.email ?? null
  const env = envFor(process.env.NEXT_PUBLIC_ADMIN_URL)

  // Sem fundo opaco: a aurora do body aparece atrás do trilho de vidro
  // e das superfícies. Nenhum wrapper aqui leva transform/filter — os
  // modais inline (position: fixed) dependem disso.
  return (
    <div className="flex min-h-screen">
      <Sidebar />
      <div className="flex-1 min-w-0 flex flex-col">
        <ImpersonationBanner />
        <TopBar email={email} env={env} />
        <main className="flex-1 min-w-0 overflow-x-clip">
          <div className="max-w-[1240px] mx-auto px-6 lg:px-8 py-8 lg:py-10">
            {children}
          </div>
        </main>
      </div>
    </div>
  )
}
