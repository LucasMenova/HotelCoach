// Nested layout for all authenticated admin pages. Wraps children in
// AppShell (sidebar + topbar + content container). Login/forbidden are
// outside this group and use only the root layout.

import { AppShell } from '@/components/AppShell'

export default function ShellLayout({ children }: { children: React.ReactNode }) {
  return <AppShell>{children}</AppShell>
}
