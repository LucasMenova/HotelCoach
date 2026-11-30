'use client'

/**
 * /staff/tickets/[id] — detalhe do chamado para a equipe. O middleware
 * bloqueia /manager/* para staff; esta rota usa o mesmo componente do
 * gerente sem a atribuição de fornecedor.
 */
import { MaintenanceTicketDetail } from '@/components/maintenance/MaintenanceTicketDetail'

export default function StaffTicketDetailPage() {
  return <MaintenanceTicketDetail canAssignSupplier={false} />
}
