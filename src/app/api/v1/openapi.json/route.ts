/**
 * GET /api/v1/openapi.json — especificação OpenAPI 3.1 (pública, sem chave).
 */
import { NextResponse } from 'next/server'
import { appUrl } from '@/lib/appUrl'
import { buildOpenApiSpec } from '@/lib/public-api/openapi'

export const dynamic = 'force-dynamic'

export async function GET() {
  return NextResponse.json(buildOpenApiSpec(`${appUrl()}/api/v1`), {
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=300',
    },
  })
}
