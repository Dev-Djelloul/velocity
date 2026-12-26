import { useState } from 'react'
import { IconClipboard, IconTarget, IconBarChart, IconTrendingUp, IconSparkle, IconDownload } from './Icons'
import { t } from '../lib/i18n'
import { tLanding } from '../lib/landingI18n'
import { useImageOptimization, useScrollReveal, useAiImages } from '../hooks/useImageOptimization'
import roadmapFr from '../../assets/img/preview-roadmap-fr.webp'
import roadmapEn from '../../assets/img/preview-roadmap-en.webp'
import ganttFr from '../../assets/img/preview-gantt-fr.webp'
import ganttEn from '../../assets/img/preview-gantt-en.webp'
import forecastFr from '../../assets/img/preview-forecast-fr.webp'
import forecastEn from '../../assets/img/preview-forecast-en.webp'
import '../styles/Landing.css'

// Captures réelles de l'application sur le plan de démonstration (1440 px de large).
const PREVIEWS = {
  fr: [[roadmapFr, 720], [ganttFr, 654], [forecastFr, 738]],
  en: [[roadmapEn, 720], [ganttEn, 654], [forecastEn, 738]]
}

export default function Landing({ lang, onStartClick, onOpenDemo, onDiscoverClick }) {
  const [hoveredFeature, setHoveredFeature] = useState(null)
  const [previewTab, setPreviewTab] = useState(0)
  const previewTabs = tLanding(lang, 'preview.tabs')
  const [previewSrc, previewHeight] = PREVIEWS[lang === 'en' ? 'en' : 'fr'][previewTab]
  const images = useAiImages()
  const heroImage = useImageOptimization(images.heroIsometric)
  const { ref: statsRef, isVisible: statsVisible } = useScrollReveal()

  const features = [
    {
      Icon: IconClipboard,
      title: tLanding(lang, 'features.plan5min.title'),
      desc: tLanding(lang, 'features.plan5min.desc')
    },
    {
      Icon: IconTarget,
      title: tLanding(lang, 'features.roadmap.title'),
      desc: tLanding(lang, 'features.roadmap.desc')
    },
    {
      Icon: IconBarChart,
      title: tLanding(lang, 'features.marketing.title'),
      desc: tLanding(lang, 'features.marketing.desc')
    },
    {
      Icon: IconTrendingUp,
      title: tLanding(lang, 'features.kpis.title'),
      desc: tLanding(lang, 'features.kpis.desc')
    },
    {
      Icon: IconSparkle,
      title: tLanding(lang, 'features.ai.title'),
      desc: tLanding(lang, 'features.ai.desc')
    },
    {
      Icon: IconDownload,
      title: tLanding(lang, 'features.export.title'),
      desc: tLanding(lang, 'features.export.desc')
    }
  ]

  const stats = [
    { number: '5–15', label: tLanding(lang, 'stats.avgTime') },
    { number: '6', label: tLanding(lang, 'stats.deliverables') },
    { number: '3', label: tLanding(lang, 'stats.freePlans') },
    { number: 'Pro', label: tLanding(lang, 'stats.exports') }
  ]

  return (
    <div className="landing">
      {/* Hero Section - Amélioré avec Image IA */}
      <section className="hero hero-enhanced">
        <div className="hero-background">
          <div className="hero-gradient-overlay" />
          <img
            src={images.heroIsometric}
            alt="VelocityLaunch Hero"
            className={`hero-image ${heroImage.imageClass}`}
            loading="eager"
          />
        </div>

        <div className="hero-content hero-content-enhanced">
          <div className="hero-badge hero-badge-animated">
            <span className="hero-badge-dot" />
            {tLanding(lang, 'hero.badge')}
          </div>

          <h1 className="hero-title hero-title-animated">
            {tLanding(lang, 'hero.title')}
            <span className="hero-highlight"> {tLanding(lang, 'hero.titleHighlight')}</span>
          </h1>

          <p className="hero-subtitle hero-subtitle-animated">
            {tLanding(lang, 'hero.subtitle')}
          </p>

          <div className="hero-cta-group hero-cta-animated">
            <button className="btn-cta-primary btn-cta-primary-enhanced" onClick={onStartClick}>
              {tLanding(lang, 'hero.ctaPrimary')}
              <span className="arrow">→</span>
            </button>
            <button className="btn-cta-secondary btn-cta-secondary-enhanced" onClick={onDiscoverClick}>
              {tLanding(lang, 'hero.ctaSecondary')}
            </button>
            <button className="btn-cta-demo btn-cta-demo-enhanced" onClick={onOpenDemo}>
              <IconSparkle width={16} height={16} /> {tLanding(lang, 'hero.demoLink')}
            </button>
          </div>

          <p className="hero-footnote hero-footnote-animated">
            {tLanding(lang, 'hero.footnote')}
          </p>

          <div className="hero-terminal hero-terminal-animated">
            {tLanding(lang, 'hero.terminal')}
          </div>
        </div>
      </section>

      {/* Stats Section */}
      <section className="stats-section">
        <div className="stats-grid">
          {stats.map((stat, i) => (
            <div key={i} className="stat-card">
              <div className="stat-number">{stat.number}</div>
              <div className="stat-label">{stat.label}</div>
            </div>
          ))}
        </div>
      </section>

      {/* Features Grid */}
      <section className="features-section" id="features">
        <div className="section-header">
          <h2>{tLanding(lang, 'features.title')}</h2>
          <p>{tLanding(lang, 'features.subtitle')}</p>
        </div>

        <div className="features-grid">
          {features.map((feature, i) => (
            <div
              key={i}
              className={`feature-card ${hoveredFeature === i ? 'active' : ''}`}
              onMouseEnter={() => setHoveredFeature(i)}
              onMouseLeave={() => setHoveredFeature(null)}
            >
              <div className="feature-icon"><feature.Icon width={24} height={24} /></div>
              <h3>{feature.title}</h3>
              <p>{feature.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Control Card - carte de contrôle du lancement */}
      <section className="control-card-section" id="control-card">
        <div className="section-header">
          <h2>{tLanding(lang, 'controlCard.title')}</h2>
          <p>{tLanding(lang, 'controlCard.subtitle')}</p>
        </div>

        <div className="product-preview-banner">
          <img
            src={images.controlCard}
            alt={tLanding(lang, 'controlCard.title')}
            className="product-preview-banner-image"
            loading="lazy"
          />
        </div>
      </section>

      {/* Aperçu du produit : une vue à la fois pour rester lisible */}
      <section className="product-preview" id="product-preview">
        <div className="section-header">
          <h2>{tLanding(lang, 'preview.title')}</h2>
          <p>{tLanding(lang, 'preview.subtitle')}</p>
        </div>

        <div className="preview-tabs" role="group" aria-label={tLanding(lang, 'preview.title')}>
          {previewTabs.map((tab, i) => (
            <button
              key={tab.label}
              type="button"
              className={`preview-tab ${previewTab === i ? 'active' : ''}`}
              aria-pressed={previewTab === i}
              onClick={() => setPreviewTab(i)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <figure className="preview-figure">
          <div className="preview-shot">
            <img src={previewSrc} width="1440" height={previewHeight} alt={previewTabs[previewTab].alt} loading="lazy" />
          </div>
          <figcaption>{tLanding(lang, 'preview.note')}</figcaption>
        </figure>
      </section>

      {/* Positioning - où VelocityLaunch se situe face aux catégories d'outils existantes.
          Ne citer que des fonctions vérifiées sur les sites des éditeurs (publicité comparative). */}
      <section className="positioning-section" id="positioning">
        <div className="section-header">
          <h2>{tLanding(lang, 'positioning.title')}</h2>
          <p>{tLanding(lang, 'positioning.subtitle')}</p>
        </div>

        <div className="positioning-grid">
          {tLanding(lang, 'positioning.categories').map((cat, i) => (
            <div key={i} className="positioning-card">
              <h3>{cat.label}</h3>
              <p className="positioning-examples">{cat.examples}</p>
              <p className="positioning-covers"><strong>✓</strong> {cat.covers}</p>
              <p className="positioning-fit"><strong>→</strong> {cat.fit}</p>
            </div>
          ))}
          <div className="positioning-card positioning-card-velocity">
            <h3>{tLanding(lang, 'positioning.velocityLabel')}</h3>
            <p>{tLanding(lang, 'positioning.velocityDesc')}</p>
          </div>
        </div>
        <p className="positioning-note">{tLanding(lang, 'positioning.note')}</p>
      </section>

      {/* How It Works */}
      <section className="how-it-works" id="how-it-works">
        <div className="section-header">
          <h2>{tLanding(lang, 'howItWorks.title')}</h2>
        </div>

        <div className="how-it-works-image-container">
          <img
            src={images.howItWorksNetwork}
            alt={tLanding(lang, 'howItWorks.title')}
            className="how-it-works-image"
            loading="lazy"
          />
        </div>

        <div className="steps-grid">
          <div className="step-card">
            <div className="step-number">1</div>
            <h3>{tLanding(lang, 'howItWorks.step1.title')}</h3>
            <p>{tLanding(lang, 'howItWorks.step1.desc')}</p>
          </div>
          <div className="step-card">
            <div className="step-number">2</div>
            <h3>{tLanding(lang, 'howItWorks.step2.title')}</h3>
            <p>{tLanding(lang, 'howItWorks.step2.desc')}</p>
          </div>
          <div className="step-card">
            <div className="step-number">3</div>
            <h3>{tLanding(lang, 'howItWorks.step3.title')}</h3>
            <p>{tLanding(lang, 'howItWorks.step3.desc')}</p>
          </div>
        </div>

        <div className="landing-inline-cta">
          <button className="btn-cta-primary" onClick={onStartClick}>
            {tLanding(lang, 'hero.ctaPrimary')}
            <span className="arrow">→</span>
          </button>
          <p>{tLanding(lang, 'ctaNextStep')}</p>
        </div>

        <button className="link-demo how-it-works-link" onClick={onDiscoverClick}>
          {lang === 'fr' ? 'Voir le guide' : 'See the guide'}
          <span className="arrow">→</span>
        </button>
      </section>

      {/* Industries & Use Cases */}
      <section className="industries-section" id="industries">
        <div className="section-header">
          <h2>{tLanding(lang, 'industries.title')}</h2>
          <p>{tLanding(lang, 'industries.subtitle')}</p>
        </div>

        <div className="industries-container">
          <img
            src={images.industriesSaas}
            alt="SaaS, E-commerce, FinTech, MarTech"
            className="industries-image"
            loading="lazy"
          />
        </div>
      </section>

      {/* Mot du créateur */}
      <section className="testimonials-section">
        <div className="section-header">
          <h2>{tLanding(lang, 'founder.title')}</h2>
        </div>

        <div className="founder-note">
          <p>{tLanding(lang, 'founder.why')}</p>
          <p>{tLanding(lang, 'founder.invite')}</p>
          <div className="founder-signature-wrap">
            <a className="signature" href="https://digitalblueskye.com/" target="_blank" rel="noopener author"
              aria-label="Founded & Designed by Digital Blue Skye" title="digitalblueskye.com" draggable="false">
              <span><small>Founded &amp;<br />Designed by</small></span>
              <img src="/img/dbs.jpg" alt="Digital Blue Skye" width="44" height="33" />
            </a>
          </div>
        </div>

        {images.teamFounders && (
          <div className="testimonials-hero-image">
            <img
              src={images.teamFounders}
              alt="Founders celebrating"
              loading="lazy"
            />
          </div>
        )}

        <button className="btn-cta-primary testimonials-cta" onClick={onStartClick}>
          {tLanding(lang, 'hero.ctaPrimary')}
          <span className="arrow">→</span>
        </button>
        <p className="landing-cta-note">{tLanding(lang, 'ctaNextStep')}</p>
      </section>

      {/* FAQ Preview */}
      <section className="faq-section" id="faq">
        <div className="section-header">
          <h2>{tLanding(lang, 'faq.title')}</h2>
        </div>

        <div className="faq-grid">
          <div className="faq-card">
            <h4>{tLanding(lang, 'faq.q1.title')}</h4>
            <p>{tLanding(lang, 'faq.q1.answer')}</p>
          </div>
          <div className="faq-card">
            <h4>{tLanding(lang, 'faq.q2.title')}</h4>
            <p>{tLanding(lang, 'faq.q2.answer')}</p>
          </div>
          <div className="faq-card">
            <h4>{tLanding(lang, 'faq.q3.title')}</h4>
            <p>{tLanding(lang, 'faq.q3.answer')}</p>
          </div>
          <div className="faq-card">
            <h4>{tLanding(lang, 'faq.q4.title')}</h4>
            <p>{tLanding(lang, 'faq.q4.answer')}</p>
          </div>
          <div className="faq-card">
            <h4>{tLanding(lang, 'faq.q5.title')}</h4>
            <p>{tLanding(lang, 'faq.q5.answer')}</p>
          </div>
        </div>
      </section>

      {/* Final CTA */}
      <section
        className="final-cta"
        style={{ backgroundImage: `url(${images.obsidianAtmosphere})` }}
      >
        <div className="final-cta-content">
          <h2>{tLanding(lang, 'finalCta.title')}</h2>
          <p>{tLanding(lang, 'finalCta.subtitle')}</p>
          <button className="btn-cta-final" onClick={onStartClick}>
            {tLanding(lang, 'finalCta.button')}
          </button>
          <p className="landing-cta-note">{tLanding(lang, 'ctaNextStep')}</p>
        </div>
      </section>

    </div>
  )
}
