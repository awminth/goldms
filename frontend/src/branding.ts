/** Website (browser tab) — Marctober Tech */
export const WEBSITE_TITLE = 'Marctober Tech';
export const WEBSITE_FAVICON = '/favicon.webp';

const envBrand = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_BRAND;
export const IS_MARCTOBER_BRAND: boolean =
  envBrand === 'marctober' ||
  (typeof window !== 'undefined' && window.location.hostname.toLowerCase().includes('marctober.com'));

/** Internal shop software branding — switches automatically for goldms.marctober.com demo */
export const SOFTWARE_LOGO = IS_MARCTOBER_BRAND
  ? '/brand/marctober-logo.webp'
  : '/brand/shwe-pyae-hlaing-logo.png';
/** Sidebar / dark-panel logo */
export const SOFTWARE_SIDEBAR_LOGO = IS_MARCTOBER_BRAND
  ? '/brand/marctober-logo.webp'
  : '/brand/shwe-pyae-hlaing-sidebar-logo.png';

export const SOFTWARE_NAME = IS_MARCTOBER_BRAND
  ? ({
      en: 'Marctober Tech',
      mm: 'Marctober Tech',
    } as const)
  : ({
      en: 'Shwe Pyae Hlaing',
      mm: 'ရွှေပြည့်လှိုင်',
    } as const);

export const SOFTWARE_TAGLINE = IS_MARCTOBER_BRAND
  ? ({
      en: 'Gold & Jewelry Shop Management System',
      mm: 'ရွှေဆိုင်နှင့် ရတနာလုပ်ငန်း စီမံခန့်ခွဲမှုစနစ်',
    } as const)
  : ({
      en: 'Guaranteed Jewelry Gold Shop',
      mm: 'အာမခံရတနာရွှေဆိုင်',
    } as const);

export const SOFTWARE_SYSTEM_NAME = IS_MARCTOBER_BRAND
  ? ({
      en: 'Marctober Gold MS',
      mm: 'Marctober Gold MS',
    } as const)
  : ({
      en: 'Shwe Pyae Hlaing Gold MS',
      mm: 'ရွှေပြည့်လှိုင် စီမံခန့်ခွဲမှုစနစ်',
    } as const);

export function softwareName(language: 'MM' | 'EN'): string {
  return language === 'MM' ? SOFTWARE_NAME.mm : SOFTWARE_NAME.en;
}

export function softwareTagline(language: 'MM' | 'EN'): string {
  return language === 'MM' ? SOFTWARE_TAGLINE.mm : SOFTWARE_TAGLINE.en;
}

export function softwareSystemName(language: 'MM' | 'EN'): string {
  return language === 'MM' ? SOFTWARE_SYSTEM_NAME.mm : SOFTWARE_SYSTEM_NAME.en;
}
