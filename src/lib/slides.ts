// Sample frames per layout category, at least MIN_SLIDES each, for the home
// slideshow and the Layouts page. A category with fewer layouts repeats them
// in other finishes and with other sample photos, so no two samples look the
// same. Built from the live templates, so layouts added in admin appear here.
import { priceFor, priceRange, type Finish, type FrameTemplate } from './templates';
import { categoriesOf, categorySlug, describeCategory, sameCategory, themeFor, type CategoryTheme } from './categories';

export const MIN_SLIDES = 10;

export interface Slide {
  template: FrameTemplate;
  finish: Finish;
  size: string;
  price: number | null;
  photoOffset: number;
  theme: CategoryTheme;
}

export function samplesFor(category: string, templates: FrameTemplate[], min = MIN_SLIDES, unavailable: string[] = []): Slide[] {
  const list = templates.filter((t) => t.finishes?.length && t.sizes?.length && categoriesOf(t).some((c) => sameCategory(c, category)));
  if (!list.length) return [];
  const theme = themeFor(category);
  const count = Math.max(min, list.length);
  return Array.from({ length: count }, (_, i): Slide => {
    const k = i % list.length;
    const template = list[k];
    const round = Math.floor(i / list.length);
    // Each pass over the layouts moves every layout on to its next finish.
    // Only finishes the owner has in stock (all of them if none are).
    const open = template.finishes.filter((f) => !unavailable.includes(f.id));
    const choices = open.length ? open : template.finishes;
    const finish = choices[(k + round) % choices.length];
    const size = template.sizes[0];
    return { template, finish, size, price: priceFor(template, size, finish.id), photoOffset: i, theme };
  });
}

export function slidesByCategory(templates: FrameTemplate[], categories: string[], min = MIN_SLIDES, unavailable: string[] = []) {
  return categories
    .map((category) => ({ category, slides: samplesFor(category, templates, min, unavailable) }))
    .filter((g) => g.slides.length > 0);
}

export interface CategorySummary {
  name: string;
  slug: string;
  description: string;
  samples: Slide[];
  /** The sample shown on the category tile; tiles use different layouts where possible. */
  cover: Slide;
  /** Number of different layouts in the category. */
  layouts: number;
  fromPrice: number;
}

/** Everything a category tile or category page needs, in display order. */
export function categorySummaries(
  templates: FrameTemplate[],
  categories: string[],
  descriptions?: Record<string, string>,
  unavailable: string[] = [],
): CategorySummary[] {
  const usedForCover = new Set<FrameTemplate>();
  return slidesByCategory(templates, categories, MIN_SLIDES, unavailable).map(({ category, slides }) => {
    const layouts = [...new Set(slides.map((s) => s.template))];
    const cover = slides.find((s) => !usedForCover.has(s.template)) ?? slides[0];
    usedForCover.add(cover.template);
    return {
      cover,
      name: category,
      slug: categorySlug(category),
      description: describeCategory(category, descriptions),
      samples: slides,
      layouts: layouts.length,
      fromPrice: Math.min(...layouts.map((t) => priceRange(t).min)),
    };
  });
}
