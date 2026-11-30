// Shared property-scope picker. Lives in dashboard headers. Reads the
// current `?property=` param from the URL and updates it on change via
// router.push. Server-rendered pages pick up the new value on the next
// request.

'use client'

import { useRouter, useSearchParams, usePathname } from 'next/navigation'
import { Building2 } from 'lucide-react'

export type PropertyOption = {
  id: string
  name: string
}

export function PropertyPicker({ options }: { options: PropertyOption[] }) {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const current = params.get('property') ?? ''

  function onChange(v: string) {
    const next = new URLSearchParams(params.toString())
    if (v) next.set('property', v)
    else next.delete('property')
    router.push(`${pathname}?${next.toString()}`, { scroll: false })
  }

  return (
    <label className="inline-flex items-center gap-2 text-[12px] text-ink-500">
      <Building2 size={14} strokeWidth={1.5} className="text-ink-300" />
      <span className="cc-kicker">propriedade</span>
      <select
        value={current}
        onChange={(e) => onChange(e.target.value)}
        className="cc-input !py-1.5 !text-[12px] !rounded-full max-w-[220px]"
      >
        <option value="">Todas</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  )
}
