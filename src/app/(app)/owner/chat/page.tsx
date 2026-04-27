// /owner/chat — mesma UI de chat do manager. Re-export pra atender o
// middleware role-gating (owner pode acessar /manager/* mas o link é mais
// claro em /owner/chat).
export { default } from '../../manager/chat/page'
