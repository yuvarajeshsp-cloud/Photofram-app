// Layout categories (an ordered list the owner edits in admin, settings.categories)
// and how each category's samples look: which illustrated sample photos fill
// the photo spots and what the words on the frame say. A layout can belong to
// several categories (template.categories). Categories added in admin that
// have no theme here use the general family photos and the layout's own words.
import { PHOTO_SETS } from './samplePhotos';
import type { FrameTemplate } from './templates';

export const DEFAULT_CATEGORIES = ['Collage', 'Wedding / Couple', 'Birthday', 'Anniversary', 'Wall Decor', 'Devotional'];

export interface CategoryTheme {
  photos: string[];
  /** Short line shown on the category tile and page (admin can override). */
  description: string;
  /** Replaces the layout's text lines in order; missing lines keep the layout's own words. */
  lines: string[];
}

const key = (name: string) => name.toLowerCase().replace(/[^a-z]/g, '');

const THEMES: Record<string, CategoryTheme> = {
  collage: { photos: PHOTO_SETS.default, lines: [], description: 'Many moments in one frame: grids, hearts and strips for the whole family.' },
  weddingcouple: { photos: PHOTO_SETS.wedding, lines: ['Arjun ♥ Meera', 'Married 14 . 02 . 2025'], description: 'Your big day and the two of you, framed with your names and the date.' },
  wedding: { photos: PHOTO_SETS.wedding, lines: ['Arjun ♥ Meera', 'Married 14 . 02 . 2025'], description: 'Your big day, framed with your names and the date.' },
  couple: { photos: PHOTO_SETS.wedding, lines: ['Arjun ♥ Meera', 'Since 2019'], description: 'The two of you, framed with your names.' },
  birthday: { photos: PHOTO_SETS.birthday, lines: ['Happy Birthday Aarav', 'Turning 5 · 12 . 06 . 2025'], description: 'Cakes, candles and growing-up moments, for every age.' },
  anniversary: { photos: PHOTO_SETS.anniversary, lines: ['25 years of us', 'Ravi & Lakshmi · 2000 – 2025'], description: 'Years together, then and now, with the date it all began.' },
  walldecor: { photos: PHOTO_SETS.walldecor, lines: ['Our happy place', 'Kodaikanal · 2024'], description: 'Landscapes and favourite places that dress up a wall.' },
  devotional: { photos: PHOTO_SETS.devotional, lines: ['With blessings', 'Our new home · 2025'], description: 'Temples, diyas and blessings for your pooja room or new home.' },
};

const FALLBACK: CategoryTheme = { ...THEMES.collage, description: 'Layouts ready for your photos and words.' };

export function themeFor(category: string): CategoryTheme {
  return THEMES[key(category)] ?? FALLBACK;
}

/** The category's short description: the owner's text from admin, else the default. */
export function describeCategory(category: string, owner?: Record<string, string>): string {
  const own = owner && Object.entries(owner).find(([name]) => key(name) === key(category))?.[1];
  return own?.trim() || themeFor(category).description;
}

/** Finds a category by its URL slug among the categories shown. */
export function categoryFromSlug(slug: string, categories: string[]): string | undefined {
  return categories.find((c) => categorySlug(c) === slug);
}

/** All categories a layout belongs to (older layouts have just `category`). */
export function categoriesOf(t: FrameTemplate): string[] {
  const list = Array.isArray(t.categories) && t.categories.length ? t.categories : [t.category];
  return list.filter((c): c is string => typeof c === 'string' && c.trim() !== '').map((c) => c.trim());
}

/**
 * Categories to show, in order: the owner's list first, then any other
 * category a layout uses, so no layout ever disappears from the site.
 */
export function orderedCategories(templates: FrameTemplate[], owner: string[] | undefined): string[] {
  const listed = (owner?.length ? owner : DEFAULT_CATEGORIES).map((c) => c.trim()).filter(Boolean);
  const seen = new Set(listed.map(key));
  const extra: string[] = [];
  for (const t of templates) {
    for (const c of categoriesOf(t)) {
      if (!seen.has(key(c))) {
        seen.add(key(c));
        extra.push(c);
      }
    }
  }
  return [...listed, ...extra];
}

export const sameCategory = (a: string, b: string) => key(a) === key(b);
export const categorySlug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
