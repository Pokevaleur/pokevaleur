'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { createClient } from '../../lib/supabase-browser'
import { fetchAllRows } from '../../lib/supabase-pagination'
import { createProductMatcher, normalizeSearch } from '../../lib/product-search.mjs'
import { createSeriesReleaseDateMap, sortProductsByRelease } from '../../lib/catalogue-sort.mjs'
import { getProductImageUrl } from '../../lib/product-image-url'
import styles from './catalogue-image-preview.module.css'

function median(values) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2
}

function CatalogueImagePreview({ product, src, alt }) {
  const [isOpen, setIsOpen] = useState(false)
  const [thumbnailSource, setThumbnailSource] = useState('')
  const dialogRef = useRef(null)

  useEffect(() => {
    setThumbnailSource(getProductImageUrl(product.id))
  }, [product.id, src])

  useEffect(() => {
    const dialog = dialogRef.current
    if (isOpen && dialog && !dialog.open) dialog.showModal()
  }, [isOpen])

  function closeViewer() {
    if (dialogRef.current?.open) dialogRef.current.close()
    setIsOpen(false)
  }

  return <>
    <button
      className={styles.catalogueImagePreviewButton}
      type="button"
      onClick={() => setIsOpen(true)}
      aria-label={`Agrandir l’image : ${alt}`}
      aria-haspopup="dialog"
    >
      <img
        src={thumbnailSource}
        alt={alt}
        loading="lazy"
        decoding="async"
        onError={event => {
          if (!event.currentTarget.dataset.sourceFallback) {
            event.currentTarget.dataset.sourceFallback = 'true'
            setThumbnailSource(src)
          } else {
            event.currentTarget.style.visibility = 'hidden'
          }
        }}
      />
    </button>
    {isOpen && <dialog
      className={styles.catalogueImagePreviewDialog}
      ref={dialogRef}
      aria-label={alt || 'Image agrandie'}
      onClose={() => setIsOpen(false)}
      onClick={event => {
        if (event.target === dialogRef.current) closeViewer()
      }}
    >
      <button type="button" onClick={closeViewer} aria-label="Fermer l’image agrandie">×</button>
      <img src={src} alt={alt} decoding="async" />
    </dialog>}
  </>
}

export default function CataloguePage() {
  const supabase = useMemo(() => createClient(), [])
  const [products, setProducts] = useState([])
  const [seriesReleaseDates, setSeriesReleaseDates] = useState(() => new Map())
  const [history, setHistory] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [query, setQuery] = useState('')
  const [user, setUser] = useState(null)
  const [suggestion, setSuggestion] = useState({ name:'', series:'', category:'sealed', reference_code:'', source_url:'', notes:'' })
  const [suggestionMessage, setSuggestionMessage] = useState('')
  const [voiceListening, setVoiceListening] = useState(false)

  function updateSearchQuery(nextQuery) {
    setQuery(nextQuery)
    const url = new URL(window.location.href)
    if (nextQuery.trim()) url.searchParams.set('search', nextQuery)
    else url.searchParams.delete('search')
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
  }

  function startVoiceSearch(onResult, setListening) {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!Recognition) {
      window.alert('La recherche vocale n’est pas disponible sur ce navigateur.')
      return
    }

    const recognition = new Recognition()
    recognition.lang = 'fr-FR'
    recognition.interimResults = false
    recognition.maxAlternatives = 1

    recognition.onstart = () => setListening(true)
    recognition.onend = () => setListening(false)
    recognition.onerror = () => setListening(false)
    recognition.onresult = event => {
      const spoken = event.results?.[0]?.[0]?.transcript?.trim()
      if (spoken) onResult(spoken)
    }

    recognition.start()
  }

  useEffect(() => {
    const initialSearch = new URLSearchParams(window.location.search).get('search')
    if (initialSearch) setQuery(initialSearch)
    loadProducts()
    loadUser()
  }, [])

  async function loadUser() {
    const { data: { user } } = await supabase.auth.getUser()
    setUser(user)
  }

  async function submitSuggestion(e) {
    e.preventDefault()
    if (!user) {
      setSuggestionMessage('Connecte-toi pour proposer un produit.')
      return
    }

    const { error } = await supabase.from('product_suggestions').insert({
      user_id: user.id,
      name: suggestion.name.trim(),
      series: suggestion.series.trim() || null,
      category: suggestion.category,
      reference_code: suggestion.reference_code.trim() || null,
      source_url: suggestion.source_url.trim() || null,
      notes: suggestion.notes.trim() || null
    })

    if (error) {
      setSuggestionMessage(error.message)
      return
    }

    setSuggestion({ name:'', series:'', category:'sealed', reference_code:'', source_url:'', notes:'' })
    setSuggestionMessage('Merci, ta proposition a bien été enregistrée.')
  }

  async function loadProducts() {
    setLoading(true)
    setLoadError('')
    const [
      { data: productData, error: productError },
      { data: historyData },
      { data: releaseRows },
    ] = await Promise.all([
      fetchAllRows(() => supabase
        .from('products')
        .select('id,name,series,category,product_type,release_date,release_year,release_period,current_value,price_source,price_source_url,price_updated_at,zero_defect_value,zero_defect_source,zero_defect_updated_at,image_url,image_source_url,image_credit,image_usage_status,case_reference')
        .eq('is_public', true)
        .order('name').order('id')),
      supabase
        .from('product_price_history')
        .select('id,product_id,source,price,observed_at,condition_tier,observation_type')
        .order('observed_at', { ascending: true }),
      fetchAllRows(() => supabase
        .from('card_sets')
        .select('series_name,set_name,release_date')
        .eq('is_public', true)
        .eq('language', 'FR')
        .order('release_date', { ascending: true }))
    ])

    if (productError) setLoadError('Le catalogue ne peut pas être chargé pour le moment.')
    setLoading(false)
    setProducts(productData || [])
    setHistory(historyData || [])
    setSeriesReleaseDates(createSeriesReleaseDateMap(releaseRows || []))
  }

  const hasSearch = Boolean(normalizeSearch(query))
  const filtered = useMemo(() => hasSearch
    ? sortProductsByRelease(products.filter(createProductMatcher(query)), seriesReleaseDates)
    : [], [products, query, hasSearch, seriesReleaseDates])
  const hasSealedSearch = hasSearch && filtered.some(product => product.category === 'sealed')
  const [showScrollTop, setShowScrollTop] = useState(false)

  useEffect(() => {
    if (!hasSealedSearch) {
      setShowScrollTop(false)
      return
    }
    const updateVisibility = () => setShowScrollTop(window.scrollY > 320)
    updateVisibility()
    window.addEventListener('scroll', updateVisibility, { passive: true })
    return () => window.removeEventListener('scroll', updateVisibility)
  }, [hasSealedSearch])

  function getStats(productId, tier = 'standard') {
    const sales = history.filter(item =>
      item.product_id === productId &&
      (item.condition_tier || 'standard') === tier &&
      (item.observation_type || 'confirmed_sale') === 'confirmed_sale'
    )
    const prices = sales.map(item => Number(item.price)).filter(Number.isFinite)

    if (!prices.length) return null

    return {
      count: prices.length,
      min: Math.min(...prices),
      max: Math.max(...prices),
      median: median(prices),
      latest: sales[sales.length - 1],
      sales
    }
  }

  return (
    <main className="catalogPage">
      <section className={hasSearch ? 'catalogHero hasSearch' : 'catalogHero'}>
        <span className="eyebrow dark">Catalogue</span>
        <h1>
          {hasSearch
            ? <>Résultats pour <span className="catalogQuery">{query}</span></>
            : 'Retrouve un produit et ajoute-le à ta collection'}
        </h1>

        <div className="catalogCount" aria-live="polite">
          <strong>{loading ? '…' : loadError ? '—' : hasSearch ? filtered.length : products.length}</strong>
          <span>
            {loading
              ? (hasSearch ? 'recherche en cours' : 'produits référencés')
              : hasSearch
                ? 'résultat' + (filtered.length > 1 ? 's trouvés' : ' trouvé')
                : 'produit' + (products.length > 1 ? 's référencés' : ' référencé')}
          </span>
        </div>

        <div className="catalogSearchArea">
          <div className="voiceSearchWrap">
            <span className="catalogSearchIcon" aria-hidden="true">
              <svg viewBox="0 0 24 24" focusable="false">
                <circle cx="10.8" cy="10.8" r="6.8" />
                <path d="m16 16 5 5" />
              </svg>
            </span>
            <input
              id="catalog-search"
              className="catalogSearch"
              type="search"
              aria-label="Rechercher un produit ou une série"
              aria-describedby={!hasSearch ? "catalog-search-help" : undefined}
              value={query}
              onChange={e => updateSearchQuery(e.target.value)}
              placeholder="Rechercher un produit"
            />
            <button
              type="button"
              className={voiceListening ? 'voiceSearchButton listening' : 'voiceSearchButton'}
              aria-label="Rechercher à la voix"
              title="Recherche vocale"
              onClick={() => startVoiceSearch(updateSearchQuery, setVoiceListening)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <rect x="9" y="2.5" width="6" height="12" rx="3" />
                <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3.5M8.5 21.5h7" />
              </svg>
            </button>
          </div>

          {!hasSearch && (
            <>
              <p id="catalog-search-help" className="catalogSearchHelp">
                Saisis un nom, une série ou un format. Exemples :
              </p>
              <div className="catalogQuickSearch" aria-label="Exemples de recherche">
                {['ETB', 'Display', 'Valisette', 'Coffret'].map(example => (
                  <button
                    type="button"
                    key={example}
                    className="catalogExample"
                    onClick={() => updateSearchQuery(example)}
                  >
                    {example}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </section>

      {!hasSearch && (
        <section className="catalogEmptyState" aria-live="polite">
          <span className="catalogCrystalIcon" aria-hidden="true">
            <svg viewBox="0 0 80 80" focusable="false">
              <path d="M25 8h30l15 20-28 44L10 28 25 8Z" fill="#edf7ff" stroke="#77b7ec" strokeWidth="2" strokeLinejoin="round" />
              <path d="m25 8 3 20H10L25 8Z" fill="#c5e4ff" />
              <path d="M25 8h30l-2 20H28L25 8Z" fill="#fff" />
              <path d="m55 8 15 20H53l2-20Z" fill="#a8d4f7" />
              <path d="M10 28h18l14 44L10 28Z" fill="#d9edff" />
              <path d="M28 28h25L42 72 28 28Z" fill="#a8d7fb" />
              <path d="M53 28h17L42 72l11-44Z" fill="#d4ebff" />
            </svg>
          </span>
          <div>
            <h2>Quel trésor recherches-tu ?</h2>
            <p>Les produits apparaîtront ici au fil de ta recherche.</p>
          </div>
        </section>
      )}

      {hasSearch && loading && <p className="catalogStatus" role="status">Chargement du catalogue…</p>}
      {loadError && (
        <section className="panel catalogError" role="alert">
          <p>{loadError}</p>
          <button type="button" className="btn" onClick={loadProducts}>Réessayer</button>
        </section>
      )}

      {hasSearch && !loading && !loadError && filtered.length > 0 && (
        <section className="catalogGrid" aria-label="Résultats de recherche">
          {filtered.map(product => {
            const stats = getStats(product.id, 'standard')
            const zeroDefectStats = getStats(product.id, 'zero_defect')
            const observedListings = history.filter(item =>
              item.product_id === product.id &&
              item.observation_type === 'observed_listing'
            )

            return (
              <article className="catalogCard catalogResultCard" key={product.id}>
                <div className="productVisual">
                  {product.image_url ? (
                    <CatalogueImagePreview product={product} src={product.image_url} alt={product.name} />
                  ) : (
                    <div className="productVisualPlaceholder">
                      <span>PokéValeur</span>
                      <b>{product.category === 'sealed' ? 'Produit scellé' : 'Visuel à venir'}</b>
                    </div>
                  )}
                </div>

                <div className="catalogResultContent">
                  <span className="catalogBadge">
                    {product.category === 'sealed' ? 'Scellé' : product.category}
                  </span>
                  <h2>{product.name}</h2>
                  <p className="catalogResultSeries">{product.series || 'Série non renseignée'}</p>
                  {product.release_date || product.release_period ? (
                    <p className="catalogRelease">
                      Sortie : {product.release_date
                        ? new Date(product.release_date + 'T00:00:00').toLocaleDateString('fr-FR')
                        : product.release_period}
                    </p>
                  ) : null}
                  <div className="catalogCardActions">
                    <a className="btn small" href={'/collection?product=' + encodeURIComponent(product.id)}>
                      Ajouter à ma collection
                    </a>
                    <a className="detailLink" href={'/catalogue/' + product.id + '?returnTo=' + encodeURIComponent(query.trim() ? '/catalogue?search=' + encodeURIComponent(query.trim()) : '/catalogue')}>
                      Voir la fiche
                    </a>
                  </div>
                </div>

                <details className="catalogMarketDetails">
                  <summary>Données de marché et historique</summary>
                  <div className="catalogMarketBody">
                    <div className="catalogValue">
                      <span>Marché standard</span>
                      <strong>
                        {product.current_value !== null && product.current_value !== undefined
                          ? Number(product.current_value).toFixed(2) + ' €'
                          : 'À renseigner'}
                      </strong>
                    </div>

                    <div className="zeroDefectValue">
                      <span>Produit zéro défaut</span>
                      <strong>
                        {product.zero_defect_value !== null && product.zero_defect_value !== undefined
                          ? Number(product.zero_defect_value).toFixed(2) + ' €'
                          : 'Pas assez de données'}
                      </strong>
                    </div>

                    {stats ? (
                      <>
                        <div className="marketStats">
                          <div><span>Ventes</span><strong>{stats.count}</strong></div>
                          <div><span>Minimum</span><strong>{stats.min.toFixed(2)} €</strong></div>
                          <div><span>Médiane</span><strong>{stats.median.toFixed(2)} €</strong></div>
                          <div><span>Maximum</span><strong>{stats.max.toFixed(2)} €</strong></div>
                        </div>
                        <div className="historyBlock">
                          <span className="historyTitle">Historique récent</span>
                          <div className="historyRows">
                            {stats.sales.slice(-5).reverse().map(sale => (
                              <div key={sale.id}>
                                <span>{new Date(sale.observed_at).toLocaleDateString('fr-FR')}</span>
                                <b>{Number(sale.price).toFixed(2)} €</b>
                              </div>
                            ))}
                          </div>
                        </div>
                      </>
                    ) : (
                      <div className="noHistory">Pas encore d’historique de ventes enregistré.</div>
                    )}

                    {zeroDefectStats && (
                      <div className="zeroDefectStats">
                        <span>
                          {zeroDefectStats.count} vente{zeroDefectStats.count > 1 ? 's' : ''} zéro défaut confirmée{zeroDefectStats.count > 1 ? 's' : ''}
                        </span>
                        <b>Médiane {zeroDefectStats.median.toFixed(2)} €</b>
                      </div>
                    )}

                    {observedListings.length > 0 && (
                      <div className="listingHint">
                        {observedListings.length} prix observé{observedListings.length > 1 ? 's' : ''} sur des annonces — non inclus dans la cote
                      </div>
                    )}

                    <div className="priceMeta">
                      <span>Source : {product.price_source || 'non renseignée'}</span>
                      <span>
                        Mise à jour : {product.price_updated_at
                          ? new Date(product.price_updated_at).toLocaleDateString('fr-FR')
                          : 'non renseignée'}
                      </span>
                    </div>
                  </div>
                </details>
              </article>
            )
          })}
        </section>
      )}

      {hasSearch && !loading && !loadError && filtered.length === 0 && (
        <section className="catalogNoResults" role="status">
          <h2>Aucun produit trouvé pour « {query} ».</h2>
          <p>Essaie un autre nom, une série ou un format.</p>
          <button className="miniBtn" type="button" onClick={() => updateSearchQuery('')}>Effacer la recherche</button>
        </section>
      )}

      <details className="panel suggestionPanel catalogDisclosure" id="proposer-produit">
        <summary>
          <span><strong>Produit absent du catalogue ?</strong><small>Proposer une référence</small></span>
        </summary>
        <div className="catalogDisclosureBody">
          <p className="muted">Ta proposition sera vérifiée avant toute publication. Si tu peux, indique le code-barres et ajoute un lien vers une source fiable.</p>
          {user ? (
            <form className="suggestionForm" onSubmit={submitSuggestion}>
              <label>
                Nom du produit
                <input
                  required
                  value={suggestion.name}
                  onChange={e => setSuggestion({ ...suggestion, name:e.target.value })}
                  placeholder="Ex. Coffret Nymphali 30 ans"
                />
              </label>
              <label>
                Série / extension
                <input
                  value={suggestion.series}
                  onChange={e => setSuggestion({ ...suggestion, series:e.target.value })}
                  placeholder="Facultatif"
                />
              </label>
              <label>
                Type
                <select
                  value={suggestion.category}
                  onChange={e => setSuggestion({ ...suggestion, category:e.target.value })}
                >
                  <option value="sealed">Produit scellé</option>
                  <option value="card">Carte</option>
                  <option value="accessory">Accessoire</option>
                  <option value="other">Autre</option>
                </select>
              </label>
              <label>
                Référence ou code-barres
                <input
                  value={suggestion.reference_code}
                  onChange={e => setSuggestion({ ...suggestion, reference_code:e.target.value })}
                  placeholder="Facultatif, recopié sur l’emballage"
                />
              </label>
              <label>
                Lien vers le produit ou sa source
                <input
                  type="url"
                  value={suggestion.source_url}
                  onChange={e => setSuggestion({ ...suggestion, source_url:e.target.value })}
                  placeholder="https://… (facultatif)"
                />
              </label>
              <label>
                Précisions
                <input
                  value={suggestion.notes}
                  onChange={e => setSuggestion({ ...suggestion, notes:e.target.value })}
                  placeholder="Édition, langue, contenu ou détail distinctif…"
                />
              </label>
              <button className="btn" type="submit">Proposer ce produit</button>
            </form>
          ) : (
            <a className="btn" href="/login?next=%2Fcatalogue%23proposer-produit">
              Se connecter pour proposer
            </a>
          )}
          {suggestionMessage && <p className="message">{suggestionMessage}</p>}
        </div>
      </details>

      {hasSealedSearch && showScrollTop && (
        <button type="button" className="sealedScrollTopButton" aria-label="Remonter en haut des résultats" title="Remonter en haut" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}>
          ↑
        </button>
      )}

      <details className="panel pricePolicy catalogDisclosure">
        <summary>Comment lire les valeurs ?</summary>
        <div className="catalogDisclosureBody">
          <p>
            La cote est calculée uniquement à partir de ventes confirmées. Les prix vus sur des annonces Voggt,
            Whatnot, Vinted ou ailleurs peuvent être enregistrés comme indices de marché, mais ils ne sont jamais
            mélangés aux ventes réellement conclues.
          </p>
        </div>
      </details>
    </main>
  )
}
