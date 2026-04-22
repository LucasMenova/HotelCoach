// /users/new — invite a new user to the platform.
//
// Server component: loads the list of properties for the dropdown, then
// hands off to the InviteForm client component. Keeps the page snappy
// and makes sure the list of properties is always fresh.

import { createServiceClient } from '@/lib/supabase-server'
import { PageHeader } from '@/components/PageHeader'
import { InviteForm } from './InviteForm'

export const dynamic = 'force-dynamic'
export const revalidate = 0

type Property = { id: string; name: string }

async function loadProperties(): Promise<Property[]> {
  const svc = createServiceClient()
  const { data } = await svc
    .from('properties')
    .select('id, name')
    .order('name', { ascending: true })
  return (data ?? []) as Property[]
}

export default async function NewUserPage() {
  const properties = await loadProperties()

  return (
    <>
      <PageHeader
        kicker="Dados · pessoas"
        title="Novo {accent}."
        accent="usuário"
        lede="Cria a conta no auth.users, vincula a uma propriedade com o papel escolhido e dispara email de definição de senha. Se o SMTP não estiver configurado, a senha temporária fica visível aqui pra você passar manualmente."
      />

      <InviteForm properties={properties} />
    </>
  )
}
