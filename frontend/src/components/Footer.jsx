import { t } from '../lib/i18n'
import Wordmark from './Wordmark'
import { IconGithub, IconExternalLink } from './Icons'
import { LEGAL_INFO } from '../lib/legalInfo'
import '../styles/Footer.css'

const BLOG_URL = 'https://www.digitalblueskye.com/blog/digital/blogarticles'
const TWITTER_URL = 'https://twitter.com/digitalblueskye'
const LINKEDIN_URL = 'https://www.linkedin.com/in/yellowblueskye/'
const GITHUB_URL = 'https://github.com/Dev-Djelloul'

export default function Footer({ lang, onOpenModal, onNavigateFeatures }) {
  const currentYear = new Date().getFullYear()

  return (
    <footer className="footer">
      <div className="footer-content">
        <div className="footer-section">
          <Wordmark size={38} />
          <p>{t(lang, 'footer.tagline')}</p>
          <div className="social-links">
            <a href={TWITTER_URL} target="_blank" rel="noopener noreferrer" aria-label="Twitter / X">𝕏</a>
            <a href={LINKEDIN_URL} target="_blank" rel="noopener noreferrer" aria-label="LinkedIn">in</a>
            <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" aria-label="GitHub"><IconGithub width={16} height={16} /></a>
          </div>
        </div>

        <div className="footer-section">
          <h4>{t(lang, 'footer.product')}</h4>
          <ul>
            <li><button className="footer-link" onClick={onNavigateFeatures}>{t(lang, 'footer.features')}</button></li>
            <li><button className="footer-link" onClick={() => onOpenModal('pricing')}>{t(lang, 'footer.pricing')}</button></li>
            <li><button className="footer-link" onClick={() => onOpenModal('changelog')}>{t(lang, 'footer.changelog')}</button></li>
            <li><button className="footer-link" onClick={() => onOpenModal('roadmap')}>{t(lang, 'footer.roadmap')}</button></li>
          </ul>
        </div>

        <div className="footer-section">
          <h4>{t(lang, 'footer.company')}</h4>
          <ul>
            <li><button className="footer-link" onClick={() => onOpenModal('about')}>{t(lang, 'footer.about')}</button></li>
            <li><a href={BLOG_URL} target="_blank" rel="noopener noreferrer">{t(lang, 'footer.blog')} <IconExternalLink width={12} height={12} /></a></li>
            <li><button className="footer-link" onClick={() => onOpenModal('careers')}>{t(lang, 'footer.careers')}</button></li>
            <li><button className="footer-link" onClick={() => onOpenModal('commitments')}>{t(lang, 'footer.commitments')}</button></li>
          </ul>
        </div>

        {/* Résiliation et rétractation : la loi impose un accès direct et un libellé explicite,
            ne pas les fondre dans la ligne des documents juridiques. */}
        <div className="footer-section">
          <h4>{t(lang, 'footer.support')}</h4>
          <ul>
            <li><button className="footer-link" onClick={() => onOpenModal('contact')}>{t(lang, 'footer.contact')}</button></li>
            <li><button className="footer-link" onClick={() => onOpenModal('security')}>{t(lang, 'footer.security')}</button></li>
            <li><a className="footer-link" href="/resilier">{t(lang, 'footer.cancelContract')}</a></li>
            <li><a className="footer-link" href="/retractation">{t(lang, 'footer.withdrawContract')}</a></li>
          </ul>
        </div>
      </div>

      <div className="footer-bottom">
        <nav className="footer-legal" aria-label={t(lang, 'footer.legal')}>
          <ul>
            <li><a href="/mentions-legales">{t(lang, 'footer.legalNotice')}</a></li>
            <li><button type="button" onClick={() => onOpenModal('terms')}>{t(lang, 'footer.terms')}</button></li>
            <li><a href="/cgv">{t(lang, 'footer.salesTerms')}</a></li>
            <li><a href="/confidentialite">{t(lang, 'footer.privacy')}</a></li>
            <li><button type="button" onClick={() => onOpenModal('cookies')}>{t(lang, 'footer.cookies')}</button></li>
          </ul>
        </nav>
        <p>&copy; {currentYear} <span className="footer-brand-highlight">VelocityLaunch</span>. {t(lang, 'footer.rightsReserved')}</p>
        <p>
          {t(lang, 'footer.publishedBy')} {LEGAL_INFO.tradeName} · {LEGAL_INFO.publisherName} · SIREN {LEGAL_INFO.siret}
          {LEGAL_INFO.registrationPending && ` (${t(lang, 'footer.registrationPending')})`}
        </p>
        <p>{t(lang, 'footer.madeWith')}</p>
      </div>
    </footer>
  )
}
