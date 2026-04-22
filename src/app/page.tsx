// Root route is a redirect stub. The real entry points are:
//   /login  → email + password form (primary, production-facing)
//   /demo   → avatar picker for internal showcases + sales demos
//
// Middleware also handles this at the edge (Rule 0 redirects '/' to '/login'
// for unauthenticated users and to the role dashboard when authenticated),
// so this file only executes if middleware somehow misses — defense-in-depth.
import { redirect } from 'next/navigation'

export default function RootRedirect() {
  redirect('/login')
}
