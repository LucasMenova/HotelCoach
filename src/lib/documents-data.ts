import type { HouseholdDocument, DocumentCategory } from './types'

export const documentCategories: Record<DocumentCategory, { label: string; description: string }> = {
  contracts: { label: 'Contratos', description: 'Contratos de trabalho, prestação de serviço e locação' },
  insurance: { label: 'Seguros', description: 'Apólices de seguro residencial, veicular e de vida' },
  tax: { label: 'Fiscal & Tributário', description: 'Declarações, notas fiscais e comprovantes' },
  property: { label: 'Propriedade', description: 'Escrituras, plantas, alvarás e documentos do imóvel' },
  staff_hr: { label: 'Equipe & RH', description: 'Documentos de funcionários, admissão e folha' },
  warranties: { label: 'Garantias', description: 'Garantias de equipamentos, eletrodomésticos e móveis' },
  vehicles: { label: 'Veículos', description: 'CRLVs, seguros veiculares, revisões e multas' },
  medical: { label: 'Saúde', description: 'Planos de saúde, receitas e laudos médicos' },
  nda: { label: 'NDAs & Acordos', description: 'Termos de confidencialidade e acordos especiais' },
  receipts: { label: 'Recibos & Notas', description: 'Comprovantes de pagamento e notas fiscais' },
  other: { label: 'Outros', description: 'Documentos diversos' },
}

export const householdDocuments: HouseholdDocument[] = [
  // ─── CONTRACTS ───
  {
    id: 'doc-001', title: 'Contrato de Trabalho — Maria Santos', category: 'contracts',
    description: 'Contrato CLT de camareira, vigente desde 2022. Inclui cláusula de confidencialidade.',
    fileName: 'contrato_maria_santos_2022.pdf', fileType: 'pdf', fileSize: '245 KB',
    uploadedAt: new Date('2022-03-15'), uploadedBy: 'Fernanda Oliveira',
    access: 'manager',
    linkedTo: [{ type: 'staff', id: 'maria', name: 'Maria Santos' }],
    tags: ['CLT', 'camareira', 'admissão'], starred: false, version: 1,
  },
  {
    id: 'doc-002', title: 'Contrato de Trabalho — João Ferreira', category: 'contracts',
    description: 'Contrato CLT de chef de cozinha. Inclui cláusula de não-competição.',
    fileName: 'contrato_joao_ferreira_2021.pdf', fileType: 'pdf', fileSize: '312 KB',
    uploadedAt: new Date('2021-08-10'), uploadedBy: 'Fernanda Oliveira',
    access: 'manager',
    linkedTo: [{ type: 'staff', id: 'joao', name: 'João Ferreira' }],
    tags: ['CLT', 'chef', 'admissão'], starred: false, version: 1,
  },
  {
    id: 'doc-003', title: 'Contrato Lavanderia Premium SP', category: 'contracts',
    description: 'Contrato de prestação de serviço de lavanderia. Renovação anual.',
    fileName: 'contrato_lavanderia_premium_2026.pdf', fileType: 'pdf', fileSize: '180 KB',
    uploadedAt: new Date('2026-01-05'), uploadedBy: 'Fernanda Oliveira',
    expiresAt: new Date('2027-01-05'),
    access: 'manager',
    linkedTo: [{ type: 'supplier', id: 'sup-001', name: 'Lavanderia Premium SP' }],
    tags: ['fornecedor', 'lavanderia', 'anual'], starred: false, version: 2,
  },

  // ─── INSURANCE ───
  {
    id: 'doc-004', title: 'Apólice Seguro Residencial — Porto Seguro', category: 'insurance',
    description: 'Cobertura completa: incêndio, roubo, danos elétricos, responsabilidade civil. Vigência até dez/2026.',
    fileName: 'apolice_residencial_porto_2026.pdf', fileType: 'pdf', fileSize: '1.2 MB',
    uploadedAt: new Date('2025-12-20'), uploadedBy: 'Fernanda Oliveira',
    expiresAt: new Date('2026-12-20'),
    access: 'owner_only',
    linkedTo: [{ type: 'property', id: 'residence', name: 'Residência Principal' }],
    tags: ['seguro', 'residencial', 'Porto Seguro', 'anual'], starred: true, version: 1,
  },
  {
    id: 'doc-005', title: 'Seguro Range Rover Evoque', category: 'insurance',
    description: 'Seguro auto completo. Franquia reduzida. Assistência 24h.',
    fileName: 'seguro_range_rover_2026.pdf', fileType: 'pdf', fileSize: '890 KB',
    uploadedAt: new Date('2026-02-01'), uploadedBy: 'Fernanda Oliveira',
    expiresAt: new Date('2027-02-01'),
    access: 'owner_only',
    tags: ['seguro', 'veículo', 'Range Rover'], starred: false, version: 1,
  },

  // ─── PROPERTY ───
  {
    id: 'doc-006', title: 'Planta Arquitetônica — Térreo', category: 'property',
    description: 'Planta baixa do pavimento térreo com cotas e instalações.',
    fileName: 'planta_terreo_v3.pdf', fileType: 'pdf', fileSize: '4.5 MB',
    uploadedAt: new Date('2020-06-15'), uploadedBy: 'Fernanda Oliveira',
    access: 'manager',
    linkedTo: [{ type: 'property', id: 'residence', name: 'Residência Principal' }],
    tags: ['planta', 'arquitetura', 'térreo'], starred: true, version: 3,
  },
  {
    id: 'doc-007', title: 'Projeto Paisagístico — Jardins', category: 'property',
    description: 'Projeto completo de paisagismo: espécies, irrigação, iluminação.',
    fileName: 'paisagismo_jardins_2024.pdf', fileType: 'pdf', fileSize: '8.2 MB',
    uploadedAt: new Date('2024-03-20'), uploadedBy: 'Fernanda Oliveira',
    access: 'manager',
    linkedTo: [{ type: 'supplier', id: 'sup-003', name: 'Jardins & Cia' }],
    tags: ['paisagismo', 'jardim', 'projeto'], starred: false, version: 2,
  },

  // ─── STAFF HR ───
  {
    id: 'doc-008', title: 'RG e CPF — Maria Santos', category: 'staff_hr',
    description: 'Cópia de documentos pessoais para arquivo de RH.',
    fileName: 'docs_maria_santos.pdf', fileType: 'pdf', fileSize: '520 KB',
    uploadedAt: new Date('2022-03-15'), uploadedBy: 'Fernanda Oliveira',
    access: 'manager',
    linkedTo: [{ type: 'staff', id: 'maria', name: 'Maria Santos' }],
    tags: ['RG', 'CPF', 'documentos pessoais'], starred: false, version: 1,
  },
  {
    id: 'doc-009', title: 'Folha de Pagamento — Março 2026', category: 'staff_hr',
    description: 'Holerites de toda a equipe — março 2026.',
    fileName: 'folha_pagamento_mar_2026.xlsx', fileType: 'spreadsheet', fileSize: '145 KB',
    uploadedAt: new Date('2026-03-28'), uploadedBy: 'Fernanda Oliveira',
    access: 'manager',
    tags: ['folha', 'pagamento', 'holerite', 'março'], starred: false, version: 1,
  },

  // ─── WARRANTIES ───
  {
    id: 'doc-010', title: 'Garantia — Ar Condicionado Central Daikin', category: 'warranties',
    description: '5 anos de garantia. Instalado em 2023. Manutenção obrigatória a cada 6 meses.',
    fileName: 'garantia_daikin_ac.pdf', fileType: 'pdf', fileSize: '380 KB',
    uploadedAt: new Date('2023-04-10'), uploadedBy: 'Fernanda Oliveira',
    expiresAt: new Date('2028-04-10'),
    access: 'manager',
    linkedTo: [{ type: 'supplier', id: 'sup-002', name: 'TechCool Ar Condicionado' }],
    tags: ['garantia', 'AC', 'Daikin', 'ar condicionado'], starred: true, version: 1,
  },
  {
    id: 'doc-011', title: 'Garantia — Geladeira Sub-Zero', category: 'warranties',
    description: 'Garantia estendida de 3 anos. Assistência técnica autorizada.',
    fileName: 'garantia_subzero.pdf', fileType: 'pdf', fileSize: '290 KB',
    uploadedAt: new Date('2024-01-15'), uploadedBy: 'Fernanda Oliveira',
    expiresAt: new Date('2027-01-15'),
    access: 'manager',
    tags: ['garantia', 'geladeira', 'Sub-Zero', 'cozinha'], starred: false, version: 1,
  },

  // ─── VEHICLES ───
  {
    id: 'doc-012', title: 'CRLV — Range Rover Evoque 2024', category: 'vehicles',
    description: 'Certificado de Registro e Licenciamento do Veículo.',
    fileName: 'crlv_range_rover_2024.pdf', fileType: 'pdf', fileSize: '180 KB',
    uploadedAt: new Date('2026-01-10'), uploadedBy: 'Pedro Alves',
    access: 'manager',
    linkedTo: [{ type: 'staff', id: 'pedro', name: 'Pedro Alves' }],
    tags: ['CRLV', 'Range Rover', 'licenciamento'], starred: false, version: 1,
  },

  // ─── NDA ───
  {
    id: 'doc-013', title: 'NDA — Equipe Completa 2026', category: 'nda',
    description: 'Termo de confidencialidade assinado por todos os membros da equipe. Cobre informações pessoais, rotinas e imagens dos moradores.',
    fileName: 'nda_equipe_2026.pdf', fileType: 'pdf', fileSize: '420 KB',
    uploadedAt: new Date('2026-01-02'), uploadedBy: 'Fernanda Oliveira',
    access: 'owner_only',
    tags: ['NDA', 'confidencialidade', 'equipe', 'sigilo'], starred: true, version: 3,
  },
  {
    id: 'doc-014', title: 'NDA — Jardins & Cia (Fornecedor)', category: 'nda',
    description: 'Termo de confidencialidade com fornecedor de paisagismo.',
    fileName: 'nda_jardins_cia.pdf', fileType: 'pdf', fileSize: '210 KB',
    uploadedAt: new Date('2025-06-15'), uploadedBy: 'Fernanda Oliveira',
    access: 'manager',
    linkedTo: [{ type: 'supplier', id: 'sup-003', name: 'Jardins & Cia' }],
    tags: ['NDA', 'fornecedor', 'paisagismo'], starred: false, version: 1,
  },

  // ─── TAX ───
  {
    id: 'doc-015', title: 'IPTU 2026 — Residência', category: 'tax',
    description: 'Carnê de IPTU 2026. Pago em cota única com desconto.',
    fileName: 'iptu_2026_pago.pdf', fileType: 'pdf', fileSize: '95 KB',
    uploadedAt: new Date('2026-01-20'), uploadedBy: 'Fernanda Oliveira',
    access: 'owner_only',
    tags: ['IPTU', 'imposto', '2026', 'pago'], starred: false, version: 1,
  },

  // ─── MEDICAL ───
  {
    id: 'doc-016', title: 'Plano de Saúde — Informações de Emergência', category: 'medical',
    description: 'Números de carteirinha, hospital de referência e contatos de emergência dos moradores.',
    fileName: 'plano_saude_emergencia.pdf', fileType: 'pdf', fileSize: '150 KB',
    uploadedAt: new Date('2026-01-10'), uploadedBy: 'Fernanda Oliveira',
    access: 'manager',
    linkedTo: [
      { type: 'resident', id: 'maira', name: 'Clara Almeida' },
      { type: 'resident', id: 'thiago', name: 'Rafael Almeida' },
    ],
    tags: ['saúde', 'emergência', 'plano', 'hospital'], starred: true, version: 2,
  },

  // ─── RECEIPTS ───
  {
    id: 'doc-017', title: 'NF — Reforma Piscina (Jan 2026)', category: 'receipts',
    description: 'Nota fiscal da reforma completa da piscina. Inclui troca de revestimento e bombas.',
    fileName: 'nf_reforma_piscina_2026.pdf', fileType: 'pdf', fileSize: '340 KB',
    uploadedAt: new Date('2026-01-28'), uploadedBy: 'Fernanda Oliveira',
    access: 'manager',
    tags: ['nota fiscal', 'piscina', 'reforma', 'janeiro'], starred: false, version: 1,
  },
]
