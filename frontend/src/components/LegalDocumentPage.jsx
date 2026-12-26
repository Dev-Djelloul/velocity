import { t } from '../lib/i18n'
import { getLegalDocument } from '../lib/legalContent'
import { IconFileText, IconArrowLeft } from './Icons'
import '../styles/InfoModal.css'
import '../styles/LegalPage.css'

export default function LegalDocumentPage({ lang, document: id, onBack }) {
  const doc = getLegalDocument(id, lang)
  return (
    <div className="legal-page">
      <button className="legal-page-back" onClick={onBack}>
        <IconArrowLeft width={16} height={16} /> {t(lang, 'auth.backToHome')}
      </button>
      <div className="legal-page-card card">
        <div className="legal-page-title">
          <span className="legal-page-icon"><IconFileText width={26} height={26} /></span>
          <h1>{doc.title}</h1>
        </div>
        <div className="info-modal-content">
          <section><p>{doc.updated}</p></section>
          {doc.sections.map(section => (
            <section key={section.h}>
              <h2>{section.h}</h2>
              {section.l && <ul>{section.l.map(item => <li key={item}>{item}</li>)}</ul>}
              {section.p?.map(text => <p key={text}>{text}</p>)}
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
