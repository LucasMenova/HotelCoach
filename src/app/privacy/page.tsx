import {
  LegalLayout,
  LegalSection,
  LegalParagraph,
  LegalList,
  LegalCallout,
  LegalTable,
} from '@/components/legal/LegalLayout'

/**
 * /privacy — Política de Privacidade renderizada com brand Mobius Hotel.
 *
 * Conteúdo canônico está em `docs/LGPD/POLITICA_PRIVACIDADE.md`. Esta
 * página é a versão para o usuário final. Mudanças devem ser feitas
 * primeiro no Markdown (arquivo controlado) e depois replicadas aqui.
 */
export const metadata = {
  title: 'Política de Privacidade · Mobius Hotel',
  description: 'Como a Menova trata dados pessoais no Mobius Hotel.',
}

const toc = [
  { id: 'identificacao', label: 'Identificação do controlador' },
  { id: 'dados', label: 'Dados pessoais que tratamos' },
  { id: 'finalidades', label: 'Finalidades do tratamento' },
  { id: 'bases-legais', label: 'Bases legais por categoria' },
  { id: 'compartilhamento', label: 'Compartilhamento (subprocessadores)' },
  { id: 'transferencia', label: 'Transferência internacional' },
  { id: 'direitos', label: 'Direitos do titular (Art. 18)' },
  { id: 'retencao', label: 'Retenção e eliminação' },
  { id: 'seguranca', label: 'Segurança da informação' },
  { id: 'cookies', label: 'Cookies e tecnologias similares' },
  { id: 'incidente', label: 'Incidente de segurança (Art. 48)' },
  { id: 'dpo', label: 'Contato com o Encarregado (DPO)' },
  { id: 'atualizacoes', label: 'Atualizações desta política' },
  { id: 'foro', label: 'Hierarquia jurisdicional' },
  { id: 'glossario', label: 'Glossário' },
]

export default function PrivacyPage() {
  return (
    <LegalLayout
      title="Política de Privacidade"
      subtitle="como a Menova trata dados pessoais no Mobius Hotel"
      version="1.0"
      effectiveDate="15/05/2026"
      toc={toc}
    >
      <LegalSection id="identificacao" title="Identificação do controlador">
        <LegalParagraph>
          A <strong>Menova Tecnologia Ltda.</strong> opera o Mobius Hotel,
          plataforma de gestão hoteleira (hospitality OS) destinada a boutique
          hotels. Esta Política descreve o tratamento de dados pessoais que
          realizamos enquanto controladora (do colaborador que opera o sistema)
          e operadora (dos hóspedes cadastrados pelos hotéis contratantes), nos
          termos da Lei nº 13.709/2018 (LGPD).
        </LegalParagraph>
        <LegalCallout>
          Encarregado de dados (DPO): <strong>Lucas Lacerda</strong> · <a
            href="mailto:dpo@menova.tech"
            className="underline hover:text-sage-700"
          >dpo@menova.tech</a>
        </LegalCallout>
        <LegalParagraph>
          Para o tratamento de dados de hóspedes inseridos pelos hotéis na
          plataforma, o <strong>hotel contratante é o controlador</strong> e a
          Menova atua como <strong>operadora</strong> (Art. 5 VII LGPD).
        </LegalParagraph>
      </LegalSection>

      <LegalSection id="dados" title="Dados pessoais que tratamos">
        <LegalParagraph>
          <strong>2.1 Do usuário operador (colaborador do hotel):</strong>
        </LegalParagraph>
        <LegalList items={[
          'Identificação: nome, email, telefone, foto, documento',
          'Vínculo: hotel(s) onde atua, função, datas de admissão',
          'Operacionais: log de ações, IP, geolocalização aproximada, dispositivo, idioma',
          'Contas vinculadas: tokens SSO, preferências de MFA',
        ]} />
        <LegalParagraph>
          <strong>2.2 Do hóspede cadastrado pelo hotel:</strong>
        </LegalParagraph>
        <LegalList items={[
          'Identificação: nome, email, telefone, documento, nascimento, nacionalidade',
          'Reserva: datas, quarto, valor, canal, requisitos especiais',
          'Pagamento: status do folio (cartão NÃO armazenado — gateway externo PCI-compliant)',
          'Histórico: estadias anteriores, preferências, restrições, alergias',
        ]} />
        <LegalCallout kind="warning">
          <strong>Dados sensíveis (Art. 11 LGPD):</strong> alergias e restrições
          médicas são tratadas com consentimento explícito do hóspede no
          pré-check-in. Dados de wellness/spa (biometria, sessões) são
          eliminados imediatamente após cada sessão.
        </LegalCallout>
      </LegalSection>

      <LegalSection id="finalidades" title="Finalidades do tratamento">
        <LegalList ordered items={[
          'Execução do contrato entre Menova e o hotel (Art. 7 V)',
          'Cumprimento de obrigação legal (registros fiscais, hospedagem)',
          'Exercício regular de direitos (cobrança, defesa em ação)',
          <>Legítimo interesse (Art. 7 IX): segurança da informação, melhoria do produto</>,
          <>Consentimento específico (Art. 7 I): marketing, cookies não essenciais, dados sensíveis</>,
        ]} />
      </LegalSection>

      <LegalSection id="bases-legais" title="Bases legais por categoria">
        <LegalTable
          columns={['Categoria', 'Base legal', 'Artigo']}
          rows={[
            ['Cadastro de usuário', 'Execução de contrato', 'Art. 7 V'],
            ['Login + sessão', 'Execução de contrato', 'Art. 7 V'],
            ['Dados do hóspede', 'Operadora — base do hotel', 'Art. 39'],
            ['Folio + pagamento', 'Cumprimento legal', 'Art. 7 II'],
            ['Logs de auditoria', 'Legítimo interesse', 'Art. 7 IX'],
            ['Wellness / saúde', 'Consentimento específico', 'Art. 11 II a'],
            ['Marketing', 'Consentimento', 'Art. 7 I'],
            ['Cookies essenciais', 'Necessidade técnica', 'Art. 7 V'],
            ['Cookies analytics', 'Consentimento', 'Art. 7 I'],
          ]}
        />
      </LegalSection>

      <LegalSection id="compartilhamento" title="Compartilhamento (subprocessadores)">
        <LegalTable
          columns={['Subprocessador', 'Finalidade', 'Localização', 'Salvaguardas']}
          rows={[
            ['Supabase Inc.', 'Banco de dados + auth', 'EUA / SP', 'SCC, ISO 27001, SOC 2'],
            ['Vercel Inc.', 'Hospedagem da aplicação', 'Global edge', 'DPA, SOC 2'],
            ['Anthropic PBC', 'OCR de notas fiscais', 'EUA', 'DPA, sem retenção'],
            ['Sentry', 'Monitoramento de erros', 'EUA / UE', 'DPA, PII scrubbing'],
            ['Stripe / Pagar.me', 'Pagamentos (gateway)', 'BR / EUA', 'PCI-DSS'],
            ['AWS SES / Resend', 'Email transacional', 'EUA / UE', 'DPA'],
          ]}
        />
      </LegalSection>

      <LegalSection id="transferencia" title="Transferência internacional">
        <LegalParagraph>
          Alguns subprocessadores operam fora do Brasil. Adotamos salvaguardas
          previstas no Art. 33 LGPD: cláusulas contratuais padrão (SCC) com
          cada subprocessador, e verificação de adequação por país.
        </LegalParagraph>
      </LegalSection>

      <LegalSection id="direitos" title="Direitos do titular (Art. 18)">
        <LegalTable
          columns={['Direito', 'Como exercer', 'Prazo']}
          rows={[
            ['I — Confirmação', 'Email dpo@menova.tech', '15 dias'],
            [<>II — Acesso / portabilidade</>, <>/settings/account → "Baixar meus dados"</>, 'imediato'],
            ['III — Correção', '/settings/profile', 'imediato'],
            [<>IV — Anonimização / eliminação</>, <>/settings/account → "Excluir minha conta"</>, '15 dias'],
            ['V — Portabilidade', 'mesmo que II', 'imediato'],
            ['IX — Revogação do consentimento', '/settings/account ou cookie banner', 'imediato'],
          ]}
        />
      </LegalSection>

      <LegalSection id="retencao" title="Retenção e eliminação">
        <LegalTable
          columns={['Categoria', 'Retenção', 'Justificativa']}
          rows={[
            ['Cadastro de usuário', 'Vigência do contrato', 'Art. 16 I'],
            ['Dados de hóspede', '5 anos após último check-out', 'Lei 11.771/08'],
            ['Folio + nota fiscal', '5 anos', 'Receita Federal'],
            ['Logs de auditoria', '6 meses rotativos', 'Legítimo interesse'],
            [<>Wellness / saúde</>, 'Eliminado após sessão', 'Art. 11 + minimização'],
            ['Email marketing', 'Até revogação do opt-in', '—'],
          ]}
        />
      </LegalSection>

      <LegalSection id="seguranca" title="Segurança da informação">
        <LegalList items={[
          'TLS 1.3 em todas as comunicações',
          'Criptografia at-rest (AES-256)',
          'Senhas com hash bcrypt (12 rounds)',
          'MFA (TOTP) obrigatório para roles administrativas',
          'Row Level Security (RLS) por hotel',
          'Logs de auditoria imutáveis (event_log append-only)',
          'Backup diário com retenção de 30 dias',
        ]} />
      </LegalSection>

      <LegalSection id="cookies" title="Cookies e tecnologias similares">
        <LegalTable
          columns={['Tipo', 'Finalidade', 'Necessita consentimento?']}
          rows={[
            ['Essencial', 'Sessão de login, idioma', 'Não (Art. 7 V)'],
            ['Funcional', 'Preferências (tema, layout)', 'Sim — opt-in'],
            ['Analytics', 'Estatísticas anônimas de uso', 'Sim — opt-in'],
            ['Marketing', 'Não usamos', '—'],
          ]}
        />
        <LegalParagraph>
          Você pode revogar consentimentos em <strong>/settings/account</strong> →
          "Cookies".
        </LegalParagraph>
      </LegalSection>

      <LegalSection id="incidente" title="Incidente de segurança (Art. 48)">
        <LegalParagraph>
          Em caso de incidente que possa acarretar risco aos titulares,
          notificaremos a ANPD e os titulares afetados em até{' '}
          <strong>48 horas</strong> após a ciência. O procedimento completo
          está em <code>docs/LGPD/INCIDENT_RESPONSE.md</code>.
        </LegalParagraph>
      </LegalSection>

      <LegalSection id="dpo" title="Contato com o Encarregado (DPO)">
        <LegalList items={[
          <>Email: <a className="underline hover:text-sage-700" href="mailto:dpo@menova.tech">dpo@menova.tech</a></>,
          'Resposta em até 15 dias úteis',
        ]} />
        <LegalParagraph>
          Caso a resposta não seja satisfatória, você pode acionar a ANPD em{' '}
          <a className="underline hover:text-sage-700" href="https://www.gov.br/anpd" target="_blank" rel="noopener">
            gov.br/anpd
          </a>.
        </LegalParagraph>
      </LegalSection>

      <LegalSection id="atualizacoes" title="Atualizações desta política">
        <LegalParagraph>
          Mudanças materiais serão comunicadas com 30 dias de antecedência via
          email e banner no sistema. A versão vigente fica sempre em{' '}
          <code>/privacy</code>.
        </LegalParagraph>
      </LegalSection>

      <LegalSection id="foro" title="Hierarquia jurisdicional">
        <LegalParagraph>
          Esta política é regida pela legislação brasileira. Foro: comarca de
          São Paulo/SP. Disputas serão tratadas em conformidade com a LGPD
          (Lei 13.709/18), Marco Civil da Internet (Lei 12.965/14) e Código
          de Defesa do Consumidor quando aplicável.
        </LegalParagraph>
      </LegalSection>

      <LegalSection id="glossario" title="Glossário">
        <LegalList items={[
          <><strong>Titular:</strong> pessoa natural a quem se referem os dados (Art. 5 V)</>,
          <><strong>Controlador:</strong> quem decide sobre o tratamento (Art. 5 VI)</>,
          <><strong>Operador:</strong> quem executa o tratamento em nome do controlador (Art. 5 VII)</>,
          <><strong>DPO / Encarregado:</strong> ponto focal pra comunicação com ANPD e titulares (Art. 41)</>,
          <><strong>ANPD:</strong> Autoridade Nacional de Proteção de Dados</>,
        ]} />
      </LegalSection>
    </LegalLayout>
  )
}
