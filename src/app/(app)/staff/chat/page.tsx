// /staff/chat — mesma UI de chat do manager. Re-export pra atender o
// middleware role-gating (staff não vê /manager/* mas vê /staff/*).
export { default } from '../../manager/chat/page'
