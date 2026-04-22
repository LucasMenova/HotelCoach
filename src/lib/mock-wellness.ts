import type { WellnessSession, GymEquipment, WellnessAutomation, WellnessAutomationLog } from './types'

const day = 24 * 60 * 60 * 1000
const now = Date.now()

function d(daysAgo: number, hour: number, min = 0) {
  const t = new Date(now - daysAgo * day)
  t.setHours(hour, min, 0, 0)
  return t
}

// ─── Rafael: 6x/semana, 5-6h, mix cardio + musculação ──────────────────────

const rafaelSessions: WellnessSession[] = [
  {
    id: 'ws-t-001', userId: 'thiago', userName: 'Rafael Almeida', propertyId: 'alphaville',
    startTime: d(0, 6, 40), endTime: d(0, 7, 32), durationMinutes: 52, caloriesBurned: 480, moves: 620,
    source: 'technogym', heartRateAvg: 142, heartRateMax: 172,
    equipmentUsed: ['eq-skillrun-1', 'eq-legpress', 'eq-bench', 'eq-cable'],
    exercises: [
      { name: 'Esteira Skillrun', equipment: 'Skillrun 1', duration: 1500, calories: 280, distance: 4200 },
      { name: 'Leg Press', equipment: 'Selection Leg Press', sets: 4, reps: 12, weight: 120 },
      { name: 'Supino Reto', equipment: 'Pure Strength Bench', sets: 4, reps: 10, weight: 80 },
      { name: 'Crossover Cable', equipment: 'Kinesis Station', sets: 3, reps: 15, weight: 20 },
    ],
  },
  {
    id: 'ws-t-002', userId: 'thiago', userName: 'Rafael Almeida', propertyId: 'alphaville',
    startTime: d(1, 7, 0), endTime: d(1, 7, 45), durationMinutes: 45, caloriesBurned: 380, moves: 510,
    source: 'technogym', heartRateAvg: 138, heartRateMax: 165,
    equipmentUsed: ['eq-excite-bike', 'eq-kinesis'],
    exercises: [
      { name: 'Bike Excite', equipment: 'Excite Bike 700', duration: 1800, calories: 250, distance: 12000 },
      { name: 'Kinesis Full Body', equipment: 'Kinesis Personal', duration: 900, calories: 130 },
    ],
  },
  {
    id: 'ws-t-003', userId: 'thiago', userName: 'Rafael Almeida', propertyId: 'alphaville',
    startTime: d(2, 6, 30), endTime: d(2, 7, 40), durationMinutes: 70, caloriesBurned: 620, moves: 850,
    source: 'technogym', heartRateAvg: 148, heartRateMax: 178,
    equipmentUsed: ['eq-skillrun-1', 'eq-legpress', 'eq-shoulder', 'eq-cable', 'eq-bench'],
    exercises: [
      { name: 'Esteira HIIT', equipment: 'Skillrun 1', duration: 1200, calories: 320 },
      { name: 'Leg Press', equipment: 'Selection Leg Press', sets: 5, reps: 10, weight: 140 },
      { name: 'Desenvolvimento', equipment: 'Selection Shoulder', sets: 4, reps: 10, weight: 50 },
      { name: 'Supino Reto', equipment: 'Pure Strength Bench', sets: 4, reps: 8, weight: 90 },
      { name: 'Crossover Cable', equipment: 'Kinesis Station', sets: 3, reps: 12, weight: 25 },
    ],
  },
  {
    id: 'ws-t-004', userId: 'thiago', userName: 'Rafael Almeida', propertyId: 'alphaville',
    startTime: d(3, 6, 45), endTime: d(3, 7, 30), durationMinutes: 45, caloriesBurned: 350, moves: 480,
    source: 'technogym', heartRateAvg: 135, heartRateMax: 160,
    equipmentUsed: ['eq-excite-bike', 'eq-kinesis', 'eq-cable'],
    exercises: [
      { name: 'Bike Endurance', equipment: 'Excite Bike 700', duration: 2400, calories: 280, distance: 15000 },
      { name: 'Kinesis Stretching', equipment: 'Kinesis Personal', duration: 600, calories: 70 },
    ],
  },
  {
    id: 'ws-t-005', userId: 'thiago', userName: 'Rafael Almeida', propertyId: 'alphaville',
    startTime: d(4, 7, 0), endTime: d(4, 8, 5), durationMinutes: 65, caloriesBurned: 560, moves: 780,
    source: 'technogym', heartRateAvg: 145, heartRateMax: 175,
    equipmentUsed: ['eq-skillrun-1', 'eq-legpress', 'eq-bench', 'eq-shoulder', 'eq-lat'],
    exercises: [
      { name: 'Esteira Corrida', equipment: 'Skillrun 1', duration: 1800, calories: 340, distance: 5500 },
      { name: 'Leg Press', equipment: 'Selection Leg Press', sets: 4, reps: 10, weight: 130 },
      { name: 'Supino Inclinado', equipment: 'Pure Strength Bench', sets: 4, reps: 10, weight: 70 },
      { name: 'Puxada Frontal', equipment: 'Selection Lat Machine', sets: 4, reps: 12, weight: 60 },
    ],
  },
  {
    id: 'ws-t-006', userId: 'thiago', userName: 'Rafael Almeida', propertyId: 'alphaville',
    startTime: d(6, 6, 30), endTime: d(6, 7, 25), durationMinutes: 55, caloriesBurned: 460, moves: 600,
    source: 'technogym', heartRateAvg: 140, heartRateMax: 168,
    equipmentUsed: ['eq-skillrun-1', 'eq-cable', 'eq-bench'],
    exercises: [
      { name: 'Esteira Intervalado', equipment: 'Skillrun 1', duration: 1500, calories: 300 },
      { name: 'Supino Reto', equipment: 'Pure Strength Bench', sets: 4, reps: 10, weight: 85 },
      { name: 'Tríceps Pulley', equipment: 'Kinesis Station', sets: 3, reps: 15, weight: 30 },
    ],
  },
  // Previous weeks
  ...Array.from({ length: 10 }, (_, i) => ({
    id: `ws-t-w${i + 7}`,
    userId: 'thiago', userName: 'Rafael Almeida', propertyId: 'alphaville',
    startTime: d(7 + i * 1.2, 6, 30 + (i % 3) * 10),
    endTime: d(7 + i * 1.2, 7, 20 + (i % 4) * 10),
    durationMinutes: 40 + (i % 4) * 10,
    caloriesBurned: 320 + (i % 5) * 60,
    moves: 400 + (i % 4) * 100,
    source: 'technogym' as const,
    heartRateAvg: 130 + (i % 3) * 5,
    heartRateMax: 160 + (i % 4) * 5,
    equipmentUsed: ['eq-skillrun-1', 'eq-legpress'],
    exercises: [
      { name: 'Esteira', equipment: 'Skillrun 1', duration: 1200, calories: 200 + (i % 3) * 40 },
      { name: 'Musculação', sets: 3 + (i % 2), reps: 10, weight: 60 + i * 5 },
    ],
  })),
]

// ─── Clara: 4x/semana, pilates + funcional ──────────────────────────────────

const claraSessions: WellnessSession[] = [
  {
    id: 'ws-m-001', userId: 'maira', userName: 'Clara Almeida', propertyId: 'alphaville',
    startTime: d(0, 8, 0), endTime: d(0, 8, 50), durationMinutes: 50, caloriesBurned: 320, moves: 400,
    source: 'technogym', heartRateAvg: 125, heartRateMax: 150,
    equipmentUsed: ['eq-kinesis', 'eq-excite-bike'],
    exercises: [
      { name: 'Kinesis Pilates', equipment: 'Kinesis Personal', duration: 1800, calories: 180 },
      { name: 'Bike Recovery', equipment: 'Excite Bike 700', duration: 1200, calories: 140, distance: 6000 },
    ],
  },
  {
    id: 'ws-m-002', userId: 'maira', userName: 'Clara Almeida', propertyId: 'alphaville',
    startTime: d(2, 8, 15), endTime: d(2, 9, 0), durationMinutes: 45, caloriesBurned: 280, moves: 350,
    source: 'technogym', heartRateAvg: 120, heartRateMax: 145,
    equipmentUsed: ['eq-kinesis', 'eq-skillrun-2'],
    exercises: [
      { name: 'Funcional Kinesis', equipment: 'Kinesis Personal', duration: 1500, calories: 160 },
      { name: 'Caminhada Inclinada', equipment: 'Skillrun 2', duration: 1200, calories: 120, distance: 2500 },
    ],
  },
  {
    id: 'ws-m-003', userId: 'maira', userName: 'Clara Almeida', propertyId: 'alphaville',
    startTime: d(4, 8, 0), endTime: d(4, 8, 55), durationMinutes: 55, caloriesBurned: 340, moves: 420,
    source: 'technogym', heartRateAvg: 128, heartRateMax: 155,
    equipmentUsed: ['eq-kinesis', 'eq-excite-bike'],
    exercises: [
      { name: 'Pilates + Core', equipment: 'Kinesis Personal', duration: 2100, calories: 200 },
      { name: 'Bike Moderada', equipment: 'Excite Bike 700', duration: 1200, calories: 140 },
    ],
  },
  {
    id: 'ws-m-004', userId: 'maira', userName: 'Clara Almeida', propertyId: 'alphaville',
    startTime: d(6, 9, 0), endTime: d(6, 9, 45), durationMinutes: 45, caloriesBurned: 260, moves: 330,
    source: 'technogym', heartRateAvg: 118, heartRateMax: 140,
    equipmentUsed: ['eq-kinesis'],
    exercises: [
      { name: 'Alongamento + Mobilidade', equipment: 'Kinesis Personal', duration: 2700, calories: 260 },
    ],
  },
]

export const wellnessSessions: WellnessSession[] = [...rafaelSessions, ...claraSessions]
  .sort((a, b) => new Date(b.startTime).getTime() - new Date(a.startTime).getTime())

// ─── Equipamentos Technogym ──────────────────────────────────────────────────

export const gymEquipment: GymEquipment[] = [
  { id: 'eq-skillrun-1', propertyId: 'alphaville', name: 'Skillrun 1', model: 'SKILLRUN 7000', area: 'Academia Principal', totalHoursUsed: 320, lastUsed: d(0, 7, 32), maintenanceIntervalHours: 500, status: 'operational' },
  { id: 'eq-skillrun-2', propertyId: 'alphaville', name: 'Skillrun 2', model: 'SKILLRUN 7000', area: 'Academia Principal', totalHoursUsed: 180, lastUsed: d(2, 9, 0), maintenanceIntervalHours: 500, status: 'operational' },
  { id: 'eq-excite-bike', propertyId: 'alphaville', name: 'Excite Bike 700', model: 'EXCITE 700', area: 'Academia Principal', totalHoursUsed: 210, lastUsed: d(1, 7, 45), maintenanceIntervalHours: 400, status: 'operational' },
  { id: 'eq-legpress', propertyId: 'alphaville', name: 'Selection Leg Press', model: 'SELECTION PRO', area: 'Musculação', totalHoursUsed: 280, lastUsed: d(2, 7, 40), maintenanceIntervalHours: 600, status: 'operational' },
  { id: 'eq-bench', propertyId: 'alphaville', name: 'Pure Strength Bench', model: 'PURE STRENGTH', area: 'Musculação', totalHoursUsed: 250, lastUsed: d(0, 7, 32), maintenanceIntervalHours: 600, status: 'operational' },
  { id: 'eq-shoulder', propertyId: 'alphaville', name: 'Selection Shoulder', model: 'SELECTION PRO', area: 'Musculação', totalHoursUsed: 150, lastUsed: d(2, 7, 40), maintenanceIntervalHours: 600, status: 'operational' },
  { id: 'eq-lat', propertyId: 'alphaville', name: 'Selection Lat Machine', model: 'SELECTION PRO', area: 'Musculação', totalHoursUsed: 160, lastUsed: d(4, 8, 5), maintenanceIntervalHours: 600, status: 'operational' },
  { id: 'eq-kinesis', propertyId: 'alphaville', name: 'Kinesis Personal', model: 'KINESIS PERSONAL VISION', area: 'Funcional / Pilates', totalHoursUsed: 420, lastUsed: d(0, 8, 50), maintenanceIntervalHours: 400, nextMaintenanceDue: d(-5, 0), status: 'maintenance_due' },
  { id: 'eq-cable', propertyId: 'alphaville', name: 'Kinesis Station', model: 'KINESIS STATIONS', area: 'Funcional', totalHoursUsed: 190, lastUsed: d(0, 7, 32), maintenanceIntervalHours: 500, status: 'operational' },
  { id: 'eq-rowerg', propertyId: 'alphaville', name: 'Skillrow', model: 'SKILLROW', area: 'Academia Principal', totalHoursUsed: 85, lastUsed: d(10, 7, 0), maintenanceIntervalHours: 500, status: 'operational' },
]

// ─── Automações ──────────────────────────────────────────────────────────────

export const wellnessAutomations: WellnessAutomation[] = [
  {
    id: 'wa-001', propertyId: 'alphaville', type: 'post_workout_cleanup', enabled: true,
    delayMinutes: 5, assignToRole: 'housekeeper',
    description: 'Quando um morador termina o treino, cria tarefa de arrumação da academia (toalhas, equipamentos, hidratação).',
    config: {},
  },
  {
    id: 'wa-002', propertyId: 'alphaville', type: 'heavy_workout_nutrition', enabled: true,
    delayMinutes: 3, assignToRole: 'chef',
    description: 'Se treino > 60min ou > 500 calorias, cria tarefa para o chef preparar suco/lanche pós-treino.',
    config: { minDuration: 60, minCalories: 500 },
  },
  {
    id: 'wa-003', propertyId: 'alphaville', type: 'equipment_cleaning', enabled: true,
    delayMinutes: 10, assignToRole: 'housekeeper',
    description: 'Gera checklist de limpeza específico das máquinas usadas na sessão.',
    config: {},
  },
  {
    id: 'wa-004', propertyId: 'alphaville', type: 'guest_workout_protocol', enabled: true,
    delayMinutes: 0, assignToRole: 'housekeeper',
    description: 'Quando um hóspede usa a academia, notifica governanta + prepara toalhas, água e café reforçado.',
    config: {},
  },
  {
    id: 'wa-005', propertyId: 'alphaville', type: 'idle_deep_clean', enabled: true,
    delayMinutes: 0, assignToRole: 'housekeeper',
    description: 'Se nenhum treino em 5+ dias, sugere limpeza profunda da academia.',
    config: { idleDays: 5 },
  },
]

// ─── Log de automações executadas ────────────────────────────────────────────

export const wellnessAutomationLogs: WellnessAutomationLog[] = [
  { id: 'wal-001', automationId: 'wa-001', automationType: 'post_workout_cleanup', triggeredAt: d(0, 6, 52), sessionId: 'ws-t-001', assignedToName: 'Maria Silva', description: 'Arrumação da academia — toalhas, equipamentos, hidratação' },
  { id: 'wal-002', automationId: 'wa-002', automationType: 'heavy_workout_nutrition', triggeredAt: d(2, 6, 43), sessionId: 'ws-t-003', assignedToName: 'João Ferreira', description: 'Preparar suco pós-treino — treino pesado (70min, 620cal)' },
  { id: 'wal-003', automationId: 'wa-003', automationType: 'equipment_cleaning', triggeredAt: d(0, 6, 55), sessionId: 'ws-t-001', assignedToName: 'Maria Silva', description: 'Limpar Skillrun 1, Leg Press, Bench, Kinesis Station' },
  { id: 'wal-004', automationId: 'wa-001', automationType: 'post_workout_cleanup', triggeredAt: d(1, 7, 5), sessionId: 'ws-t-002', assignedToName: 'Maria Silva', description: 'Arrumação da academia — toalhas, equipamentos, hidratação' },
  { id: 'wal-005', automationId: 'wa-001', automationType: 'post_workout_cleanup', triggeredAt: d(2, 7, 10), sessionId: 'ws-t-003', assignedToName: 'Maria Silva', description: 'Arrumação da academia — toalhas, equipamentos, hidratação' },
  { id: 'wal-006', automationId: 'wa-003', automationType: 'equipment_cleaning', triggeredAt: d(2, 7, 15), sessionId: 'ws-t-003', assignedToName: 'Maria Silva', description: 'Limpar Skillrun 1, Leg Press, Selection Shoulder, Bench, Kinesis Station' },
  { id: 'wal-007', automationId: 'wa-001', automationType: 'post_workout_cleanup', triggeredAt: d(0, 8, 10), sessionId: 'ws-m-001', assignedToName: 'Maria Silva', description: 'Arrumação da academia — Clara terminou às 8:50'},
  { id: 'wal-008', automationId: 'wa-001', automationType: 'post_workout_cleanup', triggeredAt: d(3, 7, 0), sessionId: 'ws-t-004', assignedToName: 'Maria Silva', description: 'Arrumação da academia — toalhas, equipamentos, hidratação' },
  { id: 'wal-009', automationId: 'wa-002', automationType: 'heavy_workout_nutrition', triggeredAt: d(4, 7, 8), sessionId: 'ws-t-005', assignedToName: 'João Ferreira', description: 'Preparar suco pós-treino — treino pesado (65min, 560cal)' },
  { id: 'wal-010', automationId: 'wa-003', automationType: 'equipment_cleaning', triggeredAt: d(4, 7, 15), sessionId: 'ws-t-005', assignedToName: 'Maria Silva', description: 'Limpar Skillrun 1, Leg Press, Bench, Lat Machine' },
]
