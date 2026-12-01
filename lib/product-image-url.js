// Bump this value whenever cached product thumbnails are refreshed in Supabase.
const PRODUCT_IMAGE_CACHE_VERSION = 'thumb-db-20261201'

export function getProductImageUrl(productId) {
  return `/api/product-image/${encodeURIComponent(productId)}?v=${PRODUCT_IMAGE_CACHE_VERSION}`
}
