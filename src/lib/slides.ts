// Home page slideshow: sample frames grouped by template category, at least
// MIN_SLIDES per category. A category with fewer layouts repeats them in other
// finishes and with other sample photos, so every slide looks different.
// Built from the live templates, so layouts added in admin show up here.
import { priceFor, type Finish, type FrameTemplate } from './templates';

export const MIN_SLIDES = 5;

export interface Slide {
  template: FrameTemplate;
  finish: Finish;
  size: string;
  price: number | null;
  photoOffset: number;
}

export function slidesByCategory(templates: FrameTemplate[], min = MIN_SLIDES): { category: string; slides: Slide[] }[] {
  const byCategory = new Map<string, FrameTemplate[]>();
  for (const t of templates) {
    if (!t.finishes?.length || !t.sizes?.length) continue;
    const list = byCategory.get(t.category) ?? [];
    list.push(t);
    byCategory.set(t.category, list);
  }
  return [...byCategory].map(([category, list]) => {
    const count = Math.max(min, list.length);
    const slides = Array.from({ length: count }, (_, i): Slide => {
      const template = list[i % list.length];
      const finish = template.finishes[i % template.finishes.length];
      const size = template.sizes[0];
      return { template, finish, size, price: priceFor(template, size, finish.id), photoOffset: i };
    });
    return { category, slides };
  });
}
