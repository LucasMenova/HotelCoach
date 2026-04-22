import type { Protocol, ProtocolCategory } from './types'

export const categoryConfig: Record<ProtocolCategory, { label: string; labelEn: string; description: string }> = {
  daily_operations: { label: 'Operações Diárias', labelEn: 'Daily Operations', description: 'Rotinas e procedimentos do dia a dia da residência' },
  housekeeping: { label: 'Governança & Limpeza', labelEn: 'Housekeeping', description: 'Padrões de arrumação, limpeza e organização' },
  culinary: { label: 'Culinária & A&B', labelEn: 'Culinary & F&B', description: 'Preparação de refeições, serviço e armazenamento' },
  security: { label: 'Segurança', labelEn: 'Security', description: 'Protocolos de segurança, rondas e controle de acesso' },
  property: { label: 'Propriedade & Manutenção', labelEn: 'Property & Maintenance', description: 'Cuidados com a estrutura, jardim, piscina e equipamentos' },
  staff: { label: 'Equipe & RH', labelEn: 'Staff & HR', description: 'Conduta, uniforme, horários e avaliações' },
  emergency: { label: 'Emergências', labelEn: 'Emergency', description: 'Procedimentos de emergência médica, incêndio e evacuação' },
  inventory: { label: 'Inventário & Compras', labelEn: 'Inventory & Shopping', description: 'Controle de estoque, reposição e fornecedores' },
  clothing_valet: { label: 'Vestuário & Valet', labelEn: 'Clothing & Valet', description: 'Cuidados com roupas, closet e serviço de valet' },
  entertaining: { label: 'Eventos & Recepções', labelEn: 'Entertaining', description: 'Organização de jantares, festas e recepções' },
  technology: { label: 'Tecnologia & Automação', labelEn: 'Technology', description: 'Wi-Fi, automação residencial, equipamentos e troubleshooting' },
  vehicles: { label: 'Veículos & Transporte', labelEn: 'Vehicles & Transport', description: 'Manutenção veicular, abastecimento e logística' },
}

export const protocols: Protocol[] = [
  // ─── DAILY OPERATIONS ───
  {
    id: 'prot-001', title: 'Abertura da Casa — Rotina Matinal', category: 'daily_operations',
    description: 'Procedimento padrão para abertura da residência todas as manhãs, garantindo que tudo esteja pronto antes dos moradores acordarem.',
    steps: [
      { order: 1, instruction: 'Desativar alarme e abrir cortinas das áreas comuns', assignedRole: 'security', critical: true },
      { order: 2, instruction: 'Verificar temperatura de todos os ambientes e ajustar AC para preferências dos moradores', assignedRole: 'housekeeper', notes: 'Clara: 22°C / Rafael: 23°C' },
      { order: 3, instruction: 'Preparar café/chá conforme preferência do primeiro morador a acordar', assignedRole: 'chef', notes: 'Rafael: espresso duplo às 6h30 / Clara: chá matcha às 7h', photoUrl: 'https://images.unsplash.com/photo-1509042239860-f550ce710b93?w=600' },
      { order: 4, instruction: 'Verificar flores — substituir murchas, reabastecer água', assignedRole: 'housekeeper', photoUrl: 'https://images.unsplash.com/photo-1487530811176-3780de880c2d?w=600' },
      { order: 5, instruction: 'Ligar aromatizadores nos ambientes principais', assignedRole: 'housekeeper', notes: 'Jasmim na suíte Clara, Sândalo no escritório Rafael', photoUrl: 'https://images.unsplash.com/photo-1602178506029-2f87e41b768c?w=600' },
      { order: 6, instruction: 'Verificar piscina — leitura rápida de pH e temperatura', assignedRole: 'pool_tech' },
      { order: 7, instruction: 'Confirmar agenda do dia e comunicar equipe via grupo', assignedRole: 'manager', critical: true },
    ],
    linkedStaff: ['maria', 'joao', 'roberto'], linkedChecklists: ['tpl-001'],
    tags: ['matinal', 'diário', 'abertura', 'rotina'], lastUpdated: new Date('2026-03-15'),
    updatedBy: 'Fernanda Oliveira', version: 4, priority: 'critical',
  },
  {
    id: 'prot-002', title: 'Fechamento da Casa — Rotina Noturna', category: 'daily_operations',
    description: 'Procedimento de encerramento do dia, garantindo segurança e preparação para o dia seguinte.',
    steps: [
      { order: 1, instruction: 'Realizar Turn-Down Service nas suítes ocupadas', assignedRole: 'housekeeper', photoUrl: 'https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=600' },
      { order: 2, instruction: 'Preparar bebida noturna se solicitado', assignedRole: 'chef', notes: 'Rafael: Whisky Macallan com gelo único' },
      { order: 3, instruction: 'Fechar todas as cortinas e persianas', assignedRole: 'housekeeper' },
      { order: 4, instruction: 'Verificar todas as portas e janelas — trancar', assignedRole: 'security', critical: true },
      { order: 5, instruction: 'Ativar sistema de alarme perimetral', assignedRole: 'security', critical: true },
      { order: 6, instruction: 'Desligar luzes externas (exceto segurança)', assignedRole: 'security' },
      { order: 7, instruction: 'Registrar ronda noturna no sistema', assignedRole: 'security' },
    ],
    linkedStaff: ['pedro', 'maria'], linkedChecklists: ['tpl-002', 'tpl-005'],
    tags: ['noturno', 'diário', 'fechamento', 'segurança'], lastUpdated: new Date('2026-03-10'),
    updatedBy: 'Fernanda Oliveira', version: 3, priority: 'critical',
  },

  // ─── HOUSEKEEPING ───
  {
    id: 'prot-003', title: 'Padrão Hoteleiro 6 Estrelas — Arrumação de Cama', category: 'housekeeping',
    description: 'Técnica de arrumação de cama no padrão hoteleiro de luxo, com dobra hospitaleira e apresentação impecável.',
    steps: [
      { order: 1, instruction: 'Remover toda a roupa de cama usada e separar para lavanderia', assignedRole: 'housekeeper' },
      { order: 2, instruction: 'Inspecionar colchão — verificar estado e girar se necessário (mensal)', assignedRole: 'housekeeper' },
      { order: 3, instruction: 'Colocar protetor de colchão limpo', assignedRole: 'housekeeper' },
      { order: 4, instruction: 'Esticar lençol de baixo — sem vincos, cantos hospitaleiros em 45°', assignedRole: 'housekeeper', critical: true, notes: 'Algodão egípcio 1000 fios para Clara / Percal 300 fios para Rafael', photoUrl: 'https://images.unsplash.com/photo-1631049421450-348ccd7f8949?w=600' },
      { order: 5, instruction: 'Colocar lençol de cima com dobra de 15cm no topo', assignedRole: 'housekeeper' },
      { order: 6, instruction: 'Posicionar edredom/colcha — centralizado, caimento igual dos dois lados', assignedRole: 'housekeeper' },
      { order: 7, instruction: 'Arranjar travesseiros — 2 de dormir + 2 decorativos', assignedRole: 'housekeeper', notes: 'Clara: pluma de ganso macio / Rafael: espuma com memória firme' },
      { order: 8, instruction: 'Foto de verificação — enviar para aprovação da governanta', assignedRole: 'housekeeper', critical: true },
    ],
    linkedStaff: ['maria', 'ana'], tags: ['arrumação', 'cama', 'padrão', 'hoteleiro', 'lençol'],
    lastUpdated: new Date('2026-02-20'), updatedBy: 'Fernanda Oliveira', version: 6, priority: 'important',
  },
  {
    id: 'prot-004', title: 'Limpeza de Banheiro Premium', category: 'housekeeping',
    description: 'Procedimento completo de limpeza e organização dos banheiros das suítes.',
    steps: [
      { order: 1, instruction: 'Remover toalhas usadas e repor com toalhas limpas dobradas em leque', assignedRole: 'housekeeper' },
      { order: 2, instruction: 'Limpar e desinfetar vaso sanitário, bidê e área ao redor', assignedRole: 'housekeeper' },
      { order: 3, instruction: 'Limpar box/banheira — remover resíduos de sabão', assignedRole: 'housekeeper' },
      { order: 4, instruction: 'Polir torneiras, metais e espelhos — sem marcas de dedo', assignedRole: 'housekeeper', critical: true },
      { order: 5, instruction: 'Repor amenities — verificar nível e data de validade', assignedRole: 'housekeeper', notes: 'Acqua Di Parma para suíte master', photoUrl: 'https://images.unsplash.com/photo-1558618666-fcd25c85cd64?w=600' },
      { order: 6, instruction: 'Limpar piso — especial atenção aos cantos e rejunte', assignedRole: 'housekeeper' },
      { order: 7, instruction: 'Verificar iluminação — todas as lâmpadas funcionando', assignedRole: 'housekeeper' },
    ],
    linkedStaff: ['maria', 'ana'], tags: ['banheiro', 'limpeza', 'amenities'],
    lastUpdated: new Date('2026-03-01'), updatedBy: 'Fernanda Oliveira', version: 3, priority: 'standard',
  },

  // ─── CULINARY ───
  {
    id: 'prot-005', title: 'Serviço de Mesa Formal', category: 'culinary',
    description: 'Protocolo completo para montagem e serviço de mesa em jantares formais com convidados.',
    steps: [
      { order: 1, instruction: 'Confirmar número de convidados e restrições alimentares 24h antes', assignedRole: 'manager', critical: true },
      { order: 2, instruction: 'Selecionar toalha de mesa, guardanapos e louça adequada ao evento', assignedRole: 'housekeeper' },
      { order: 3, instruction: 'Montar mesa — talheres na ordem do menu (fora para dentro)', assignedRole: 'housekeeper', notes: 'Garfo de salada à esquerda, faca de carne à direita', photoUrl: 'https://images.unsplash.com/photo-1414235077428-338989a2e8c0?w=600' },
      { order: 4, instruction: 'Posicionar taças — água à esquerda, vinho branco, vinho tinto', assignedRole: 'housekeeper', photoUrl: 'https://images.unsplash.com/photo-1470337458703-46ad1756a187?w=600' },
      { order: 5, instruction: 'Dobrar guardanapos no formato escolhido (flor/leque/clássico)', assignedRole: 'housekeeper' },
      { order: 6, instruction: 'Centralizar arranjo floral — baixo o suficiente para não bloquear visão', assignedRole: 'housekeeper', photoUrl: 'https://images.unsplash.com/photo-1490750967868-88aa4f44baee?w=600' },
      { order: 7, instruction: 'Servir primeiro as senhoras, depois os senhores, anfitrião por último', assignedRole: 'chef', critical: true },
      { order: 8, instruction: 'Retirar pratos pelo lado direito, servir pelo lado esquerdo', assignedRole: 'chef' },
    ],
    linkedStaff: ['joao', 'maria'], linkedChecklists: ['tpl-004'],
    tags: ['mesa', 'formal', 'jantar', 'serviço', 'etiqueta'], lastUpdated: new Date('2026-01-20'),
    updatedBy: 'Fernanda Oliveira', version: 5, priority: 'important',
  },
  {
    id: 'prot-006', title: 'Armazenamento de Alimentos', category: 'culinary',
    description: 'Regras de armazenamento para manter qualidade e segurança alimentar.',
    steps: [
      { order: 1, instruction: 'Refrigerados: manter entre 1°C e 5°C — verificar temperatura diariamente', assignedRole: 'chef', critical: true },
      { order: 2, instruction: 'Carnes cruas na prateleira inferior, nunca acima de alimentos prontos', assignedRole: 'chef', critical: true },
      { order: 3, instruction: 'Frutas e vegetais em gavetas separadas com umidade controlada', assignedRole: 'chef' },
      { order: 4, instruction: 'FIFO — First In, First Out: produtos mais antigos na frente', assignedRole: 'chef' },
      { order: 5, instruction: 'Etiquetar todos os itens com data de abertura/preparo', assignedRole: 'chef' },
      { order: 6, instruction: 'Vinhos: adega climatizada entre 12°C e 14°C', assignedRole: 'chef', notes: 'Champagne: 8-10°C', photoUrl: 'https://images.unsplash.com/photo-1516594915697-87eb3b1c14ea?w=600' },
    ],
    linkedStaff: ['joao'], tags: ['alimentos', 'armazenamento', 'segurança', 'refrigeração'],
    lastUpdated: new Date('2026-02-10'), updatedBy: 'João Ferreira', version: 2, priority: 'critical',
  },

  // ─── SECURITY ───
  {
    id: 'prot-007', title: 'Controle de Acesso — Visitantes e Prestadores', category: 'security',
    description: 'Procedimento para recepção e controle de qualquer pessoa que entre na propriedade.',
    steps: [
      { order: 1, instruction: 'Verificar se visitante está na lista autorizada do dia', assignedRole: 'security', critical: true },
      { order: 2, instruction: 'Solicitar documento de identidade e registrar entrada', assignedRole: 'security' },
      { order: 3, instruction: 'Informar governanta sobre a chegada', assignedRole: 'security' },
      { order: 4, instruction: 'Acompanhar prestador até o local de trabalho — nunca deixar sozinho em áreas privadas', assignedRole: 'security', critical: true, photoUrl: 'https://images.unsplash.com/photo-1558002038-1055907df827?w=600' },
      { order: 5, instruction: 'Registrar horário de saída e verificar se nada foi esquecido', assignedRole: 'security' },
    ],
    linkedStaff: ['pedro'], tags: ['segurança', 'acesso', 'visitante', 'prestador'],
    lastUpdated: new Date('2026-03-05'), updatedBy: 'Fernanda Oliveira', version: 3, priority: 'critical',
  },

  // ─── EMERGENCY ───
  {
    id: 'prot-008', title: 'Emergência Médica', category: 'emergency',
    description: 'Procedimento em caso de emergência médica com morador, staff ou visitante.',
    steps: [
      { order: 1, instruction: 'Manter a calma e avaliar a situação rapidamente', critical: true },
      { order: 2, instruction: 'Ligar SAMU: 192 ou Bombeiros: 193', critical: true, notes: 'Médico particular Dr. Renato: +55 11 99999-5000' },
      { order: 3, instruction: 'Não mover a pessoa se houver suspeita de lesão na coluna', critical: true },
      { order: 4, instruction: 'Informar governanta e moradores imediatamente', assignedRole: 'security' },
      { order: 5, instruction: 'Abrir portão principal para acesso de ambulância', assignedRole: 'security', photoUrl: 'https://images.unsplash.com/photo-1587745416684-47953f16f02f?w=600' },
      { order: 6, instruction: 'Guiar equipe médica até o local', assignedRole: 'security' },
      { order: 7, instruction: 'Registrar incidente no sistema com detalhes completos', assignedRole: 'manager' },
    ],
    tags: ['emergência', 'médica', 'SAMU', 'primeiros socorros'], lastUpdated: new Date('2026-01-10'),
    updatedBy: 'Fernanda Oliveira', version: 2, priority: 'critical',
  },
  {
    id: 'prot-009', title: 'Protocolo de Incêndio', category: 'emergency',
    description: 'Procedimento de evacuação e combate a princípio de incêndio.',
    steps: [
      { order: 1, instruction: 'Acionar alarme de incêndio manual', critical: true },
      { order: 2, instruction: 'Ligar Bombeiros: 193 — informar endereço completo', critical: true },
      { order: 3, instruction: 'Evacuar moradores pela rota de saída mais próxima', critical: true, notes: 'Ponto de encontro: portão principal' },
      { order: 4, instruction: 'Se seguro, tentar conter com extintor (ABC) — nunca água em eletricidade', assignedRole: 'security' },
      { order: 5, instruction: 'Desligar gás e disjuntor geral', assignedRole: 'maintenance' },
      { order: 6, instruction: 'Fazer chamada nominal — confirmar que todos evacuaram', assignedRole: 'manager', critical: true },
    ],
    tags: ['incêndio', 'evacuação', 'emergência', 'extintor'], lastUpdated: new Date('2026-01-10'),
    updatedBy: 'Fernanda Oliveira', version: 1, priority: 'critical',
  },

  // ─── PROPERTY ───
  {
    id: 'prot-010', title: 'Manutenção da Piscina — Rotina Diária', category: 'property',
    description: 'Checklist diário para manter a piscina em condições perfeitas.',
    steps: [
      { order: 1, instruction: 'Testar pH (ideal: 7.2-7.6) e cloro (1-3 ppm)', assignedRole: 'pool_tech', critical: true, photoUrl: 'https://images.unsplash.com/photo-1571902943202-507ec2618e8f?w=600' },
      { order: 2, instruction: 'Limpar superfície com peneira — remover folhas e detritos', assignedRole: 'pool_tech' },
      { order: 3, instruction: 'Verificar nível da água — completar se necessário', assignedRole: 'pool_tech' },
      { order: 4, instruction: 'Inspecionar filtro e bomba — sons anormais ou vazamentos', assignedRole: 'pool_tech' },
      { order: 5, instruction: 'Escovar bordas e verificar rejunte', assignedRole: 'pool_tech' },
      { order: 6, instruction: 'Organizar espreguiçadeiras e repor toalhas limpas', assignedRole: 'pool_tech' },
    ],
    linkedStaff: ['roberto'], linkedChecklists: ['tpl-003'],
    tags: ['piscina', 'pH', 'cloro', 'manutenção', 'diário'], lastUpdated: new Date('2026-03-12'),
    updatedBy: 'Roberto Lima', version: 3, priority: 'important',
  },

  // ─── CLOTHING & VALET ───
  {
    id: 'prot-011', title: 'Cuidados com Roupas de Grife', category: 'clothing_valet',
    description: 'Protocolo de manuseio, armazenamento e cuidados com peças de alto valor.',
    steps: [
      { order: 1, instruction: 'Nunca pendurar malhas ou tricô — dobrar sobre prateleira', critical: true },
      { order: 2, instruction: 'Ternos e vestidos em cabides de madeira de cedro — nunca plástico ou arame', critical: true, photoUrl: 'https://images.unsplash.com/photo-1558171813-4c088753af8f?w=600' },
      { order: 3, instruction: 'Bolsas de couro: guardar stuffed com papel de seda, em dust bag', notes: 'Chanel, Hermès — sempre vertical', photoUrl: 'https://images.unsplash.com/photo-1548036328-c9fa89d128fa?w=600' },
      { order: 4, instruction: 'Sapatos: usar shoe trees de cedro após o uso', assignedRole: 'housekeeper' },
      { order: 5, instruction: 'Peças de lavanderia especial: separar em saco identificado', assignedRole: 'housekeeper', notes: 'Lavanderia Premium SP — coleta terça e sexta' },
      { order: 6, instruction: 'Verificar botões, zíperes e pequenos reparos semanalmente', assignedRole: 'housekeeper' },
    ],
    linkedSuppliers: ['sup-001'], tags: ['roupas', 'grife', 'closet', 'valet', 'lavanderia'],
    lastUpdated: new Date('2026-02-15'), updatedBy: 'Fernanda Oliveira', version: 2, priority: 'important',
  },

  // ─── ENTERTAINING ───
  {
    id: 'prot-012', title: 'Protocolo de Chegada de Moradores', category: 'entertaining',
    description: 'Preparação completa da residência para a chegada de moradores após viagem.',
    steps: [
      { order: 1, instruction: 'Ativar protocolo 1h antes da chegada prevista', assignedRole: 'manager', critical: true },
      { order: 2, instruction: 'Ligar AC para temperatura preferida do morador', assignedRole: 'housekeeper' },
      { order: 3, instruction: 'Acender velas e aromatizadores preferidos', assignedRole: 'housekeeper' },
      { order: 4, instruction: 'Preparar bebida de boas-vindas', assignedRole: 'chef', notes: 'Clara: smoothie verde / Rafael: espresso', photoUrl: 'https://images.unsplash.com/photo-1610970881699-44a5587cabec?w=600' },
      { order: 5, instruction: 'Flores frescas no quarto e áreas de convívio', assignedRole: 'housekeeper', photoUrl: 'https://images.unsplash.com/photo-1487530811176-3780de880c2d?w=600' },
      { order: 6, instruction: 'Verificar que suíte está impecável — arrumação completa', assignedRole: 'housekeeper', critical: true },
      { order: 7, instruction: 'Posicionar veículo na entrada — limpo e abastecido', assignedRole: 'driver' },
    ],
    linkedStaff: ['maria', 'joao', 'pedro'], tags: ['chegada', 'boas-vindas', 'preparação'],
    lastUpdated: new Date('2026-03-20'), updatedBy: 'Fernanda Oliveira', version: 5, priority: 'critical',
  },

  // ─── TECHNOLOGY ───
  {
    id: 'prot-013', title: 'Wi-Fi e Rede — Troubleshooting', category: 'technology',
    description: 'Procedimento para resolver problemas de conectividade na residência.',
    steps: [
      { order: 1, instruction: 'Verificar se o problema é em um dispositivo ou na rede toda' },
      { order: 2, instruction: 'Reiniciar o roteador principal — desligar, aguardar 30s, religar', notes: 'Roteador no escritório, rack 2' },
      { order: 3, instruction: 'Se persistir: verificar modem da operadora no rack principal' },
      { order: 4, instruction: 'Testar cabo ethernet direto no modem para isolar problema Wi-Fi vs internet' },
      { order: 5, instruction: 'Se internet OK mas Wi-Fi não: reiniciar access points (3 andares)', notes: 'AP1: Térreo / AP2: 1º andar / AP3: Área externa' },
      { order: 6, instruction: 'Se nada resolver: contatar suporte TI — (11) 3333-9999', critical: true },
    ],
    tags: ['wi-fi', 'internet', 'rede', 'troubleshooting', 'tecnologia'],
    lastUpdated: new Date('2026-02-25'), updatedBy: 'Fernanda Oliveira', version: 2, priority: 'standard',
  },

  // ─── VEHICLES ───
  {
    id: 'prot-014', title: 'Preparação de Veículo para Saída', category: 'vehicles',
    description: 'Checklist para garantir que o veículo está pronto para uso do morador.',
    steps: [
      { order: 1, instruction: 'Verificar nível de combustível — mínimo 1/2 tanque', assignedRole: 'driver', critical: true },
      { order: 2, instruction: 'AC ligado 10 min antes — temperatura agradável', assignedRole: 'driver' },
      { order: 3, instruction: 'Verificar limpeza interna — sem poeira, lixo ou marcas', assignedRole: 'driver', photoUrl: 'https://images.unsplash.com/photo-1549399542-7e3f8b79c341?w=600' },
      { order: 4, instruction: 'Espelhos e banco ajustados para o motorista/morador', assignedRole: 'driver' },
      { order: 5, instruction: 'Água mineral gelada disponível no porta-copos', assignedRole: 'driver' },
      { order: 6, instruction: 'Posicionar veículo na entrada principal 5 min antes', assignedRole: 'driver' },
    ],
    linkedStaff: ['pedro'], tags: ['veículo', 'carro', 'motorista', 'saída'],
    lastUpdated: new Date('2026-03-08'), updatedBy: 'Pedro Alves', version: 2, priority: 'standard',
  },

  // ─── INVENTORY ───
  {
    id: 'prot-015', title: 'Inventário Semanal e Reposição', category: 'inventory',
    description: 'Procedimento semanal de contagem e reposição de estoque da residência.',
    steps: [
      { order: 1, instruction: 'Fazer contagem física de todos os itens do estoque', assignedRole: 'manager', photoUrl: 'https://images.unsplash.com/photo-1586281380349-632531db7ed4?w=600' },
      { order: 2, instruction: 'Comparar com sistema — registrar divergências', assignedRole: 'manager' },
      { order: 3, instruction: 'Identificar itens abaixo do mínimo — marcar como urgente', assignedRole: 'manager', critical: true },
      { order: 4, instruction: 'Verificar datas de validade — descartar vencidos', assignedRole: 'chef' },
      { order: 5, instruction: 'Gerar lista de compras automaticamente a partir dos itens baixos', assignedRole: 'manager' },
      { order: 6, instruction: 'Enviar pedidos para fornecedores preferenciais', assignedRole: 'manager' },
      { order: 7, instruction: 'Atualizar sistema com novas quantidades após reposição', assignedRole: 'manager' },
    ],
    tags: ['inventário', 'estoque', 'contagem', 'reposição', 'semanal'],
    lastUpdated: new Date('2026-03-18'), updatedBy: 'Fernanda Oliveira', version: 3, priority: 'important',
  },

  // ─── STAFF ───
  {
    id: 'prot-016', title: 'Código de Conduta da Equipe', category: 'staff',
    description: 'Regras de comportamento, apresentação e comunicação para todos os membros da equipe.',
    steps: [
      { order: 1, instruction: 'Uniforme limpo e passado — verificar antes de iniciar turno', critical: true, photoUrl: 'https://images.unsplash.com/photo-1594938298603-c8148c4dae35?w=600' },
      { order: 2, instruction: 'Celular pessoal no silencioso durante horário de trabalho' },
      { order: 3, instruction: 'Não fotografar ambientes internos ou moradores — JAMAIS', critical: true },
      { order: 4, instruction: 'Manter discrição absoluta sobre rotina e vida pessoal dos moradores', critical: true },
      { order: 5, instruction: 'Comunicação entre equipe via grupo oficial — não criar grupos paralelos' },
      { order: 6, instruction: 'Pontualidade: chegar 10 min antes do início do turno' },
      { order: 7, instruction: 'Em caso de falta, avisar governanta com mínimo 12h de antecedência' },
    ],
    tags: ['conduta', 'uniforme', 'discrição', 'regras', 'equipe'],
    lastUpdated: new Date('2026-01-05'), updatedBy: 'Fernanda Oliveira', version: 4, priority: 'critical',
  },
]
