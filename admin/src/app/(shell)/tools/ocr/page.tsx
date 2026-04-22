// /tools/ocr — OCR testbench. Drag an image → Anthropic Vision →
// compare raw response with parsed JSON.

import { PageHeader } from '@/components/PageHeader'
import { InfoTip } from '@/components/InfoTip'
import { OcrTestbench } from './OcrTestbench'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export default function OcrPage() {
  return (
    <>
      <PageHeader
        kicker={
          <>
            Ferramentas · OCR
            <InfoTip
              text={
                <>
                  Testbench isolado pra calibrar o prompt de extração de recibos antes de
                  ligar no flow de finance. Usa{' '}
                  <code>claude-sonnet-4-5</code> via{' '}
                  <code>ANTHROPIC_API_KEY</code> do admin. Nada é persistido no banco — só
                  devolve a resposta pra tu inspecionar.
                </>
              }
            />
          </>
        }
        title="Testbench de {accent}."
        accent="recibos"
        lede="Upload de foto (JPG/PNG/WebP, ≤ 5 MB) → Claude Vision → JSON estruturado com valor, data, fornecedor, categoria. Útil pra auditar a qualidade do prompt."
      />
      <OcrTestbench />
    </>
  )
}
