import type { CapexProject } from './types'

const now = Date.now()
const day = 24 * 60 * 60 * 1000

export const capexProjects: CapexProject[] = [
  {
    id: 'capex-001',
    propertyId: 'alphaville',
    name: 'Troca da bomba e filtro da piscina principal',
    description: 'Substituição do conjunto motor-filtro de 2018 por modelo de alta eficiência (40% menos energia).',
    totalBudget: 28000,
    startDate: new Date(now - 25 * day),
    expectedEndDate: new Date(now + 10 * day),
    status: 'in_progress',
    businessCase:
      'Bomba atual apresenta falhas recorrentes (3 chamados em 6 meses). Nova bomba reduz consumo elétrico em ~40% e conta com 5 anos de garantia. Payback estimado em 14 meses via economia de energia + evitar 2 intervenções anuais.',
    paybackMonths: 14,
    proposedBy: 'fernanda',
    approvedBy: 'thiago',
    photoUrls: [
      'https://images.unsplash.com/photo-1519389950473-47ba0277781c?w=400',
      'https://images.unsplash.com/photo-1544551763-46a013bb70d5?w=400',
    ],
    documentIds: [],
  },
  {
    id: 'capex-002',
    propertyId: 'alphaville',
    name: 'Reforma do spa e área wellness',
    description: 'Atualização do deck, iluminação cênica nova e automação de temperatura da sauna.',
    totalBudget: 85000,
    startDate: new Date(now + 15 * day),
    expectedEndDate: new Date(now + 75 * day),
    status: 'approved',
    businessCase:
      'Área atual data de 2015 e já perdeu apelo. Reforma adiciona controle remoto via app e melhora conforto em dias de evento. Não tem retorno financeiro direto — investimento em qualidade de vida e valorização do imóvel.',
    proposedBy: 'fernanda',
    approvedBy: 'thiago',
    photoUrls: [
      'https://images.unsplash.com/photo-1540541338287-41700207dee6?w=400',
    ],
    documentIds: [],
  },
  {
    id: 'capex-003',
    propertyId: 'alphaville',
    name: 'Sistema de automação de iluminação (fase 1)',
    description: 'Instalação de cenas Lutron nos ambientes sociais e suítes principais.',
    totalBudget: 45000,
    startDate: new Date(now + 30 * day),
    expectedEndDate: new Date(now + 60 * day),
    status: 'proposed',
    businessCase:
      'Controle único de iluminação via app, com cenas pré-programadas para eventos, janta e noite. Integração futura com climatização. Economia elétrica estimada de 15-20%.',
    paybackMonths: 42,
    proposedBy: 'fernanda',
    photoUrls: [],
    documentIds: [],
  },
  {
    id: 'capex-004',
    propertyId: 'buzios',
    name: 'Reforço estrutural do deck da piscina',
    description: 'Substituição da madeira deteriorada pelo sol e pela maresia do deck de 40m².',
    totalBudget: 18000,
    startDate: new Date(now - 60 * day),
    expectedEndDate: new Date(now - 10 * day),
    completedAt: new Date(now - 8 * day),
    status: 'completed',
    businessCase:
      'Deck existente apresentava risco de segurança após 6 anos de exposição. Troca por madeira cumaru tratada triplica vida útil.',
    proposedBy: 'bz-caseiro',
    approvedBy: 'thiago',
    photoUrls: [
      'https://images.unsplash.com/photo-1502672260266-1c1ef2d93688?w=400',
    ],
    documentIds: [],
  },
]
