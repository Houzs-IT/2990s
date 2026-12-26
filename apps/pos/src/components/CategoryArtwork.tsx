/** The drawn picture of a product category: the Catalog's tiles, and a product without a photo. */
export function CategoryArtwork({ category }: { category: 'all' | 'mattress' | 'bedframe' | 'sofa' | 'accessory' }) {
  return (
    <svg width="42" height="42" viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {category === 'all' && <>
        <rect x="8" y="8" width="13" height="13" rx="3" fill="currentColor" fillOpacity=".12" />
        <rect x="27" y="8" width="13" height="13" rx="3" />
        <rect x="8" y="27" width="13" height="13" rx="3" />
        <rect x="27" y="27" width="13" height="13" rx="3" fill="currentColor" fillOpacity=".12" />
      </>}
      {category === 'mattress' && <>
        <path d="M7 20 25 10 41 19 23 30Z" fill="currentColor" fillOpacity=".08" />
        <path d="M7 20v9l16 9 18-11v-8M23 30v8M7 25l16 9 18-11" />
        <path d="m18 19 3 2m6-6 3 2m-5 7 3 2m6-6 3 2" />
      </>}
      {category === 'bedframe' && <>
        <rect x="8" y="8" width="32" height="14" rx="3" fill="currentColor" fillOpacity=".12" />
        <path d="M8 20 4 34h40l-4-14M4 34v6m40-6v6M8 34v5m32-5v5M11 25h26M9 30h30M17 22l-2 10m16-10 2 10M24 22v10" />
        <path d="M4 34v3h40v-3" />
      </>}
      {category === 'sofa' && <>
        <rect x="10" y="11" width="28" height="19" rx="5" fill="currentColor" fillOpacity=".08" />
        <path d="M24 12v15M11 27h26" />
        <path d="M9 23a4 4 0 0 0-4 4v9h38v-9a4 4 0 0 0-8 0v4H13v-4a4 4 0 0 0-4-4Z" fill="currentColor" fillOpacity=".12" />
        <path d="M10 36v4m28-4v4" />
      </>}
      {category === 'accessory' && <>
        <path d="M16 9c6 2 14 2 20 0-2 6-2 14 0 20-6-2-14-2-20 0 2-6 2-14 0-20Z" fill="currentColor" fillOpacity=".08" />
        <path d="M8 20c7 2 14 2 21 0-2 6-2 13 0 19-7-2-14-2-21 0 2-6 2-13 0-19Z" fill="var(--c-cream)" />
        <path d="M13 25c3 1 8 1 11 0m-11 9c3-1 8-1 11 0" />
      </>}
    </svg>
  );
}
