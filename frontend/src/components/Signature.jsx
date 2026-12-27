import '../styles/Signature.css'

// Signature officielle Digital Blue Skye (modèle : projet Digitalblueskye, assets/signature-dbs).
export default function Signature({ lead = 'Founded' }) {
  return (
    <a className="signature" href="https://digitalblueskye.com/" target="_blank" rel="noopener author"
      aria-label={`${lead} & Designed by Digital Blue Skye`} title="digitalblueskye.com" draggable="false">
      <span><small>{lead} &amp;<br />Designed by</small></span>
      <img src="/img/dbs.jpg" alt="Digital Blue Skye" width="44" height="33" />
    </a>
  )
}
