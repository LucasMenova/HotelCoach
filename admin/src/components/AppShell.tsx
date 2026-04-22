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

  return (
    <div className="flex min-h-screen bg-cc-surface">
      <Sidebar />
      <div className="flex-1 min-w-0 flex flex-col">
        <ImpersonationBanner />
        <TopBar email={email} env={env} />
        <main className="flex-1 overflow-x-hidden">
          <div className="max-w-[1200px] mx-auto px-8 py-10">
            {children}
          </div>
        </main>
      </div>
    </div>
  )
}
