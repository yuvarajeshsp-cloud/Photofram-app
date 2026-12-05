// Sample frames per layout category, at least MIN_SLIDES each, for the home
// slideshow and the Layouts page. A category with fewer layouts repeats them
// in other finishes and with other sample photos, so no two samples look the
// same. Built from the live templates, so layouts added in admin appear here.
import { priceFor, type Finish, type FrameTemplate } from './templates';
import { categoriesOf, sameCategory, themeFor, type CategoryTheme } from './categories';

export const MIN_SLIDES = 10;

export interface Slide {
  template: FrameTemplate;
  finish: Finish;
  size: string;
  price: number | null;
  photoOffset: number;
  theme: CategoryTheme;
}

export function samplesFor(category: string, templates: FrameTemplate[], min = MIN_SLIDES): Slide[] {
  const list = templates.filter((t) => t.finishes?.length && t.sizes?.length && categoriesOf(t).some((c) => sameCategory(c, category)));
  if (!list.length) return [];
  const theme = themeFor(category);
  const count = Math.max(min, list.length);
  return Array.from({ length: count }, (_, i): Slide => {
    const k = i % list.length;
    const template = list[k];
    const round = Math.floor(i / list.length);
    // Each pass over the layouts moves every layout on to its next finish.
    const finish = template.finishes[(k + round) % template.finishes.length];
    const size = template.sizes[0];
    return { template, finish, size, price: priceFor(template, size, finish.id), photoOffset: i, theme };
  });
}

export function slidesByCategory(templates: FrameTemplate[], categories: string[], min = MIN_SLIDES) {
  return categories
    .map((category) => ({ category, slides: samplesFor(category, templates, min) }))
    .filter((g) => g.slides.length > 0);
}
