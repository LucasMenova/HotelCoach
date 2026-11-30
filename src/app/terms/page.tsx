import {
  LegalLayout,
  LegalSection,
  LegalParagraph,
  LegalList,
  LegalCallout,
} from '@/components/legal/LegalLayout'

export const metadata = {
  title: 'Termos de Uso · Mobius Hotel',
  description: 'Termos que regem o uso da plataforma Mobius Hotel.',
}

const toc = [
  { id: 'aceitacao', label: 'Aceitação' },
  { id: 'plataforma', label: 'Da plataforma' },
  { id: 'cadastro', label: 'Cadastro e autenticação' },
  { id: 'uso-permitido', label: 'Uso permitido' },
  { id: 'uso-vedado', label: 'Uso vedado' },
  { id: 'propriedade', label: 'Propriedade intelectual' },
  { id: 'pagamento', label: 'Pagamento e plano' },
  { id: 'disponibilidade', label: 'Disponibilidade' },
  { id: 'limitacao', label: 'Limitação de responsabilidade' },
  { id: 'privacidade', label: 'Privacidade e LGPD' },
  { id: 'encerramento', label: 'Encerramento' },
  { id: 'suporte', label: 'Suporte' },
  { id: 'foro', label: 'Foro' },
  { id: 'final', label: 'Disposições finais' },
]

export default function TermsPage() {
  return (
    <LegalLayout
      title="Termos de Uso"
      subtitle="termos que regem o uso da plataforma Mobius Hotel"
      version="1.0"
      effectiveDate="15/05/2026"
      toc={toc}
    >
      <LegalSection id="aceitacao" title="Aceitação">
        <LegalParagraph>
          Estes Termos regem o uso do <strong>Mobius Hotel</strong>, software
          de gestão hoteleira (hospitality OS) oferecido pela Menova
          Tecnologia Ltda. Ao se cadastrar ou utilizar o sistema, você concorda
          integralmente com estes Termos.
        </LegalParagraph>
        <LegalList items={[
          'O cadastro só é concluído após aceite expresso destes Termos e da Política de Privacidade',
          'Você declara ter capacidade civil e autoridade para vincular o hotel que representa',
          'Mudanças materiais serão comunicadas com 30 dias de antecedência',
        ]} />
      </LegalSection>

      <LegalSection id="plataforma" title="Da plataforma">
        <LegalParagraph>
          O Mobius Hotel é um sistema de gestão para boutique hotels:
          front-office (PMS), back-office (financeiro), housekeeping, F&B,
          spa, eventos, manutenção, CRM, reviews, yield management e mobile
          ops para staff.
        </LegalParagraph>
        <LegalParagraph>
          A Menova mantém o software, infraestrutura, banco de dados e
          atualizações. O hotel contratante é responsável pelo conteúdo que
          insere (cadastro de hóspedes, fornecedores, tarifas).
        </LegalParagraph>
      </LegalSection>

      <LegalSection id="cadastro" title="Cadastro e autenticação">
        <LegalList items={[
          'O cadastro é feito por convite do administrador do hotel ou pelo fluxo de signup público (quando habilitado)',
          <>O usuário é responsável pela confidencialidade da sua senha. <strong>MFA é obrigatório para roles administrativas</strong></>,
          'É vedado compartilhar credenciais, criar contas falsas ou usar identidade alheia',
        ]} />
      </LegalSection>

      <LegalSection id="uso-permitido" title="Uso permitido">
        <LegalParagraph>Você pode usar a plataforma para:</LegalParagraph>
        <LegalList items={[
          'Gerenciar reservas, hóspedes, quartos, tarifas e canais',
          'Operar serviços (housekeeping, manutenção, F&B, spa, eventos)',
          'Emitir relatórios financeiros e operacionais',
          'Comunicar-se com a equipe e com hóspedes via canais autorizados',
        ]} />
      </LegalSection>

      <LegalSection id="uso-vedado" title="Uso vedado">
        <LegalCallout kind="warning">
          A violação implica suspensão imediata e ação judicial cabível.
        </LegalCallout>
        <LegalList items={[
          'Engenharia reversa, descompilação ou tentativa de obter o código-fonte',
          'Acesso não autorizado a dados de outros hotéis (RLS bypass)',
          'Spam, phishing ou comunicação não autorizada via canais da plataforma',
          'Carregar conteúdo ilegal, ofensivo ou que viole direitos de terceiros',
          'Stress testing, DDoS, port scan ou similares contra a infraestrutura',
          'Revender, sublicenciar ou disponibilizar a plataforma a terceiros sem autorização escrita',
        ]} />
      </LegalSection>

      <LegalSection id="propriedade" title="Propriedade intelectual">
        <LegalList items={[
          'Software, design, marca "Mobius Hotel", logotipo, código-fonte e documentação pertencem à Menova Tecnologia Ltda.',
          <>Dados inseridos pelo hotel <strong>permanecem de propriedade do hotel</strong>. A Menova opera tais dados conforme contrato e LGPD</>,
          'Feedback enviado à Menova pode ser utilizado livremente sem compensação ou atribuição',
        ]} />
      </LegalSection>

      <LegalSection id="pagamento" title="Pagamento e plano">
        <LegalParagraph>
          O plano contratado entre a Menova e o hotel rege valores, formas de
          pagamento e ciclo de cobrança. Inadimplência por mais de 30 dias
          suspende o acesso; após 90 dias, dados podem ser anonimizados.
        </LegalParagraph>
      </LegalSection>

      <LegalSection id="disponibilidade" title="Disponibilidade">
        <LegalParagraph>
          A Menova compromete-se com SLA de <strong>99.5% de uptime mensal</strong>
          {' '}para operação normal. Janelas de manutenção programada são avisadas
          com 48h de antecedência.
        </LegalParagraph>
        <LegalParagraph>
          Incidentes de segurança são notificados em até 48h conforme Art. 48
          LGPD.
        </LegalParagraph>
      </LegalSection>

      <LegalSection id="limitacao" title="Limitação de responsabilidade">
        <LegalParagraph>
          A Menova responde por danos diretos comprovados decorrentes de falha
          exclusiva da plataforma, limitados ao valor pago pelo hotel nos
          últimos 12 meses.
        </LegalParagraph>
        <LegalParagraph>NÃO há responsabilidade por:</LegalParagraph>
        <LegalList items={[
          'Lucros cessantes ou danos indiretos',
          'Decisões de negócio tomadas com base em relatórios do sistema',
          'Falhas de terceiros (gateway de pagamento, internet do hotel)',
          'Caso fortuito ou força maior',
        ]} />
        <LegalCallout>
          Recomendamos backup periódico dos dados via função de export em{' '}
          <code>/settings/account</code>.
        </LegalCallout>
      </LegalSection>

      <LegalSection id="privacidade" title="Privacidade e LGPD">
        <LegalParagraph>
          O tratamento de dados pessoais segue a <a href="/privacy" className="underline hover:text-sage-700">Política de Privacidade</a>.
          O hotel é controlador dos dados de hóspedes; a Menova é operadora.
          DPO: <a className="underline hover:text-sage-700" href="mailto:dpo@menova.tech">dpo@menova.tech</a>.
        </LegalParagraph>
        <LegalParagraph>
          O usuário pode exercer direitos do titular (Art. 18) em{' '}
          <code>/settings/account</code>.
        </LegalParagraph>
      </LegalSection>

      <LegalSection id="encerramento" title="Encerramento">
        <LegalList items={[
          <>Usuário pode encerrar conta a qualquer momento via <code>/settings/account</code> → "Excluir minha conta". Anonimização em até 15 dias.</>,
          'Hotel pode encerrar contrato com 30 dias de notificação. Dados podem ser exportados nesse prazo.',
          'A Menova pode encerrar a relação em caso de violação destes Termos.',
        ]} />
      </LegalSection>

      <LegalSection id="suporte" title="Suporte">
        <LegalList items={[
          <><strong>Suporte técnico:</strong> <a className="underline hover:text-sage-700" href="mailto:suporte@menova.tech">suporte@menova.tech</a> · resposta em até 24h úteis para incidentes críticos</>,
          'Plano enterprise (UHNW) inclui canal dedicado',
        ]} />
      </LegalSection>

      <LegalSection id="foro" title="Foro">
        <LegalParagraph>
          Estes Termos são regidos pela legislação brasileira. Fica eleito o
          foro da comarca de <strong>São Paulo/SP</strong> para dirimir
          quaisquer controvérsias, com renúncia expressa a qualquer outro.
        </LegalParagraph>
      </LegalSection>

      <LegalSection id="final" title="Disposições finais">
        <LegalList items={[
          'A não exigência por qualquer das partes não significa renúncia',
          'Se qualquer cláusula for declarada inválida, as demais permanecem em vigor',
          'Estes Termos constituem o acordo integral entre as partes',
        ]} />
      </LegalSection>
    </LegalLayout>
  )
}
