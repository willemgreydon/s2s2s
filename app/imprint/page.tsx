import type { Metadata } from 'next';
import PublicPage from '@/components/PublicPage';
import { OPERATOR, PRODUCT, POLICY, mailto, MAIL_SUBJECTS, postalLine } from '@/lib/shared/legal';

export const metadata: Metadata = {
  title: 'Imprint — S2S2S',
  description: 'Legal disclosure (Impressum) for the S2S2S application under Austrian law.',
  alternates: { canonical: `${PRODUCT.origin}/imprint` },
  robots: { index: true, follow: true },
};

export default function Imprint() {
  return (
    <PublicPage>
      <article className="prose">
        <div className="overline">Legal</div>
        <h1>Imprint / Impressum</h1>
        <div className="legal-meta">
          <span>Effective: {POLICY.effective}</span>
        </div>
        <p>
          Legal disclosure for {PRODUCT.name} ({PRODUCT.extendedName}) pursuant to § 5 ECG, § 14 UGB, § 63 GewO
          and § 25 MedienG.
        </p>

        <h2>Media owner and service provider</h2>
        <div className="op-block">
          <strong>{OPERATOR.registeredName}</strong><br />
          Trading name: {OPERATOR.tradingName}<br />
          Legal form: {OPERATOR.legalForm}<br />
          Owner / legal representative: {OPERATOR.legalRepresentative}<br />
          {postalLine()}<br />
          Email: <a href={mailto(MAIL_SUBJECTS.support)}>{OPERATOR.email}</a><br />
          Tel: {OPERATOR.phone}
        </div>

        <h2>Registration and regulatory details</h2>
        <table className="tbl">
          <tbody>
            <tr><th>Commercial register number (Firmenbuchnummer)</th><td>{OPERATOR.commercialRegisterNumber}</td></tr>
            <tr><th>Commercial register court (Firmenbuchgericht)</th><td>{OPERATOR.commercialRegisterCourt}</td></tr>
            <tr><th>GISA number</th><td>{OPERATOR.gisaNumber}</td></tr>
            <tr><th>VAT identification number (UID)</th><td>{OPERATOR.vatId}</td></tr>
            <tr><th>Trade authority (Gewerbebehörde)</th><td>{OPERATOR.tradeAuthority}</td></tr>
            <tr><th>Chamber membership</th><td>{OPERATOR.chamberMembership}</td></tr>
          </tbody>
        </table>
        <p>
          Applicable trade regulations: Austrian Gewerbeordnung (GewO), available via the{' '}
          <a href="https://www.ris.bka.gv.at" rel="noopener noreferrer" target="_blank">RIS legal information system</a>.
        </p>

        <h2>Basic editorial direction (§ 25 MedienG)</h2>
        <p>
          Information about {PRODUCT.name}, its software development, social media operations capabilities,
          authorized platform integrations, content publishing workflows and related technical infrastructure.
          {PRODUCT.name} is a restricted-access product in active development, published under the{' '}
          {OPERATOR.tradingName} brand.
        </p>

        <h2>Related disclosures</h2>
        <p>
          Company website: <a href={OPERATOR.companyWebsite} rel="noopener noreferrer" target="_blank">{OPERATOR.companyWebsite}</a>.
          Original {OPERATOR.tradingName} imprint:{' '}
          <a href={OPERATOR.companyImprint} rel="noopener noreferrer" target="_blank">{OPERATOR.companyImprint}</a>.
          For how we process personal data, see the <a href="/privacy">privacy policy</a>.
        </p>
      </article>
    </PublicPage>
  );
}
