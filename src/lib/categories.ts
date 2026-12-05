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
  /** Replaces the layout's text lines in order; missing lines keep the layout's own words. */
  lines: string[];
}

const key = (name: string) => name.toLowerCase().replace(/[^a-z]/g, '');

const THEMES: Record<string, CategoryTheme> = {
  collage: { photos: PHOTO_SETS.default, lines: [] },
  weddingcouple: { photos: PHOTO_SETS.wedding, lines: ['Arjun ♥ Meera', 'Married 14 . 02 . 2025'] },
  wedding: { photos: PHOTO_SETS.wedding, lines: ['Arjun ♥ Meera', 'Married 14 . 02 . 2025'] },
  couple: { photos: PHOTO_SETS.wedding, lines: ['Arjun ♥ Meera', 'Since 2019'] },
  birthday: { photos: PHOTO_SETS.birthday, lines: ['Happy Birthday Aarav', 'Turning 5 · 12 . 06 . 2025'] },
  anniversary: { photos: PHOTO_SETS.anniversary, lines: ['25 years of us', 'Ravi & Lakshmi · 2000 – 2025'] },
  walldecor: { photos: PHOTO_SETS.walldecor, lines: ['Our happy place', 'Kodaikanal · 2024'] },
  devotional: { photos: PHOTO_SETS.devotional, lines: ['With blessings', 'Our new home · 2025'] },
};

export function themeFor(category: string): CategoryTheme {
  return THEMES[key(category)] ?? THEMES.collage;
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
