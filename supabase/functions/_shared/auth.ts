import { serviceClient } from './db.ts'

export interface AuthContext {
  authUserId: string
  email: string
  profileId: string
  role: 'owner' | 'manager' | 'staff' | 'guest'
  propertyId: string | null
  memberships: { propertyId: string; role: string }[]
}

export async function requireAuth(req: Request, propertyHint?: string): Promise<AuthContext> {
  const authHeader = req.headers.get('Authorization')
  if (!authHeader) throw new AuthError('Missing Authorization header', 401)

  const token = authHeader.replace(/^Bearer\s+/i, '').trim()
  if (!token) throw new AuthError('Empty bearer token', 401)

  const admin = serviceClient()
  // Pass JWT explicitly — service client's service-role key works as apikey
  // regardless of legacy/new key format.
  const { data: userData, error: userErr } = await admin.auth.getUser(token)
  if (userErr || !userData.user) {
    console.error('[requireAuth] getUser failed:', userErr?.message)
    throw new AuthError('Invalid token', 401)
  }

  const { data: profile } = await admin
    .from('profiles')
    .select('id, role')
    .eq('auth_user_id', userData.user.id)
    .maybeSingle()

  if (!profile) throw new AuthError('Profile not found', 403)

  const { data: memberships } = await admin
    .from('property_memberships')
    .select('property_id, role')
    .eq('auth_user_id', userData.user.id)

  const membershipList = (memberships || []).map((m: { property_id: string; role: string }) => ({
    propertyId: m.property_id,
    role: m.role,
  }))

  // Propriedade pedida e não pertencente ao usuário → 403. Antes caía na
  // primeira membership e o handler gravava no propertyId cru do corpo/URL
  // com o papel de outro hotel (IDOR entre hotéis — audit 07/06 #4 e #9).
  if (propertyHint && !membershipList.some(m => m.propertyId === propertyHint)) {
    throw new AuthError('Forbidden: not a member of this property', 403)
  }

  const activeProperty = propertyHint || membershipList[0]?.propertyId || null

  const activeRole = activeProperty
    ? (membershipList.find(m => m.propertyId === activeProperty)?.role as AuthContext['role'])
    : (profile.role as AuthContext['role'])

  return {
    authUserId: userData.user.id,
    email: userData.user.email || '',
    profileId: profile.id,
    role: activeRole,
    propertyId: activeProperty,
    memberships: membershipList,
  }
}

export function requireRole(ctx: AuthContext, allowed: AuthContext['role'][]) {
  if (!allowed.includes(ctx.role)) {
    throw new AuthError(`Forbidden: role ${ctx.role} not in [${allowed.join(', ')}]`, 403)
  }
}

export class AuthError extends Error {
  constructor(message: string, public status: number) {
    super(message)
    this.name = 'AuthError'
  }
}
