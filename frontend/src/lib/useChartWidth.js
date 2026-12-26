import { useEffect, useState } from 'react'

// Largeur à donner à un graphique SVG : celle de son conteneur quand il est plus étroit
// que le dessin d'origine, pour que les libellés gardent leur taille au lieu d'être réduits
// avec l'ensemble sur mobile. Au-delà, le dessin d'origine est simplement agrandi.
export function useChartWidth(maxWidth) {
  const [node, setNode] = useState(null)
  const [width, setWidth] = useState(maxWidth)

  useEffect(() => {
    if (!node || !window.ResizeObserver) return
    const observer = new ResizeObserver(([entry]) => {
      // Largeur nulle : section masquée (affichage paginé mobile), on garde la précédente.
      if (entry.contentRect.width) setWidth(Math.min(maxWidth, Math.round(entry.contentRect.width)))
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [node, maxWidth])

  return [setNode, width]
}
