'use client'

import { useParams, useRouter } from 'next/navigation'
import Header from '@/components/layout/Header'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { useData } from '@/contexts/DataContext'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import { ArrowLeft, Phone, MessageSquare, User, MapPin, Clock } from 'lucide-react'
import toast from 'react-hot-toast'

export default function TicketDetailPage() {
  const params = useParams()
  const id = params.id as string
  const router = useRouter()
  const { formatDateTime } = useLocalizedFormatters()
  const { tickets, supplierList } = useData()

  const ticket = tickets.find(t => t.id === id)
  const supplier = ticket?.supplierId ? supplierList.find(s => s.id === ticket.supplierId) : null

  if (!ticket) {
    return (
      <div className="page-enter">
        <Header />
        <div className="flex items-center justify-center h-64">
          <p className="text-ink-400">Chamado não encontrado</p>
        </div>
      </div>
    )
  }

  return (
    <div className="page-enter">
      <Header />
      <div className="px-4 md:px-8 py-6 max-w-3xl mx-auto">
        <button onClick={() => router.back()} className="flex items-center gap-2 text-sm text-ink-400 hover:text-ink-500 mb-4 transition-colors">
          <ArrowLeft size={16} strokeWidth={1.5} />
          Voltar
        </button>

        <div className="space-y-4">
          {/* Main Card */}
          <div className="card-luxury p-5">
            <div className="flex items-start justify-between gap-3 mb-4">
              <div>
                <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm mb-1">{ticket.title}</h1>
                <div className="flex items-center gap-2">
                  <StatusBadge status={ticket.status} />
                  <StatusBadge status={ticket.priority} type="priority" />
                </div>
              </div>
            </div>

            {/* Photo — só renderiza se tiver URL válido (evita img broken
                quando o ticket foi criado sem foto). */}
            {ticket.photoUrl && (
              <img
                src={ticket.photoUrl}
                alt={ticket.title}
                className="w-full h-56 object-cover rounded-xl mb-4"
                onError={(e) => {
                  // Se a URL falhar (404, CORS, etc.), esconde silenciosamente
                  // em vez de mostrar broken image. Mais elegante.
                  ;(e.target as HTMLImageElement).style.display = 'none'
                }}
              />
            )}

            <p className="text-sm text-ink-500 leading-relaxed">{ticket.description}</p>

            <div className="grid grid-cols-2 gap-3 mt-4 pt-4 border-t border-bone-100">
              <div className="flex items-center gap-2 text-xs text-ink-500">
                <MapPin size={13} strokeWidth={1.5} className="text-ink-300" />
                <span>{ticket.area}</span>
              </div>
              <div className="flex items-center gap-2 text-xs text-ink-500">
                <User size={13} strokeWidth={1.5} className="text-ink-300" />
                <span>{ticket.reportedByName}</span>
              </div>
              <div className="flex items-center gap-2 text-xs text-ink-500">
                <Clock size={13} strokeWidth={1.5} className="text-ink-300" />
                <span>{formatDateTime(ticket.createdAt)}</span>
              </div>
              {ticket.resolvedAt && (
                <div className="flex items-center gap-2 text-xs text-sage-600">
                  <Clock size={13} strokeWidth={1.5} />
                  <span>Resolvido: {formatDateTime(ticket.resolvedAt)}</span>
                </div>
              )}
            </div>
          </div>

          {/* Supplier */}
          {supplier ? (
            <div className="card-luxury p-5">
              <h2 className="font-display text-base text-ink-600 mb-3">Fornecedor Atribuído</h2>
              <div className="flex items-start gap-4">
                <div className="w-10 h-10 bg-sage-100 rounded-full flex items-center justify-center text-sage-600 font-medium flex-shrink-0">
                  {supplier.name.charAt(0)}
                </div>
                <div className="flex-1">
                  <p className="font-medium text-ink-600">{supplier.name}</p>
                  <p className="text-xs text-ink-400 mt-0.5">{supplier.serviceType}</p>
                  <div className="flex items-center gap-1 mt-1">
                    {[...Array(5)].map((_, i) => (
                      <span key={i} className={`text-xs ${i < supplier.rating ? 'text-amber-400' : 'text-ink-200'}`}>★</span>
                    ))}
                  </div>
                </div>
                <div className="flex flex-col gap-2">
                  <button
                    onClick={() => toast.success(`Ligando para ${supplier.name}...`)}
                    className="flex items-center gap-1.5 text-xs bg-sage-50 border border-sage-200 text-sage-700 px-3 py-1.5 rounded-lg hover:bg-sage-100 transition-colors"
                  >
                    <Phone size={12} strokeWidth={1.5} />
                    Ligar
                  </button>
                  <button
                    onClick={() => toast.success(`WhatsApp aberto`)}
                    className="flex items-center gap-1.5 text-xs bg-status-ready-soft border border-status-ready-border text-status-ready-text px-3 py-1.5 rounded-lg hover:bg-status-ready-soft transition-colors"
                  >
                    <MessageSquare size={12} strokeWidth={1.5} />
                    WhatsApp
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="card-luxury p-5">
              <h2 className="font-display text-base text-ink-600 mb-3">Atribuir Fornecedor</h2>
              <p className="text-sm text-ink-400 mb-3">Selecione um fornecedor para este chamado</p>
              <button
                onClick={() => toast.success('Lista de fornecedores abrindo...')}
                className="w-full py-2.5 border-2 border-dashed border-sage-200 text-sage-600 rounded-xl text-sm font-medium hover:bg-sage-50 transition-colors"
              >
                + Atribuir fornecedor
              </button>
            </div>
          )}

          {/* Resolution */}
          {ticket.resolutionNotes && (
            <div className="card-luxury p-5 bg-sage-50 border-sage-200">
              <h2 className="font-display text-base text-sage-700 mb-2">Resolução</h2>
              <p className="text-sm text-sage-800">{ticket.resolutionNotes}</p>
            </div>
          )}

          {/* Actions */}
          {ticket.status !== 'resolved' && (
            <div className="flex gap-3">
              <button
                onClick={() => toast.success('Status atualizado para Em Andamento')}
                className="flex-1 py-3 border border-sage-300 text-sage-700 rounded-xl text-sm font-medium hover:bg-sage-50 transition-colors"
              >
                Marcar em andamento
              </button>
              <button
                onClick={() => toast.success('Chamado resolvido.')}
                className="flex-1 py-3 bg-sage-500 text-white rounded-xl text-sm font-medium hover:bg-sage-600 transition-colors"
              >
                Marcar como resolvido
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
