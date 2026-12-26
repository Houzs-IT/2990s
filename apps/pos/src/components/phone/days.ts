// Days as the phone screens write them. Everything else shows DD/MM/YYYY (fmtDate).
const words = (iso: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('en-MY', options);

/** "16 Jan 2027", from YYYY-MM-DD. */
export const dayInWords = (iso: string): string => words(iso, { day: 'numeric', month: 'short', year: 'numeric' });

/** "16 Jan", from YYYY-MM-DD. */
export const shortDay = (iso: string): string => words(iso, { day: 'numeric', month: 'short' });
