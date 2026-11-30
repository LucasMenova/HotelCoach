/**
 * Compatibilidade: o cliente MyAllocator agora vive no adapter de channel
 * manager (src/lib/integrations/channels/myallocator.ts). Este módulo só
 * reexporta a API usada pelas rotas de conexão e mapeamento.
 */
export {
  isMockMode,
  vendorAuthenticate,
  listRoomTypes,
  normalizeMyAllocatorBooking,
  VENDOR_NOT_CONFIGURED,
  type MyAllocatorCreds,
  type MyAllocatorRoomType,
} from './channels/myallocator'
