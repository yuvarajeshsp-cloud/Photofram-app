---
name: Framore
description: A calm gift store whose one dramatic idea is the wall.
colors:
  accent: "#b81d24"
  accent-hover: "#961820"
  accent-tint: "#fbeaea"
  bg: "#ffffff"
  surface-2: "#f4f4f9"
  ink: "#0f2547"
  text: "#2b2d42"
  ink-soft: "#4a4e69"
  muted: "#6b6e80"
  line: "#e3e4ec"
  gold: "#d4a373"
  blush-accent: "#d6365a"
  blush-bg: "#fff5f6"
  blush-gold: "#e2b78c"
  whatsapp: "#128c4a"
  wall-mint: "#8fd3b6"
  wall-sky: "#8ccbeb"
  wall-salmon: "#f2ae9f"
  wall-white: "#f1eee6"
typography:
  display:
    fontFamily: "Bodoni Moda, serif"
    fontSize: "clamp(2.5rem, 4.6vw, 4rem)"
    fontWeight: 500
    lineHeight: 1.08
    letterSpacing: "-0.01em"
  heading:
    fontFamily: "Bodoni Moda, serif"
    fontSize: "clamp(1.8rem, 2.7vw, 2.3rem)"
    fontWeight: 500
    lineHeight: 1.15
    letterSpacing: "-0.01em"
  body:
    fontFamily: "Onest, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: "Onest, system-ui, sans-serif"
    fontSize: "0.95rem"
    fontWeight: 600
  frame-script:
    fontFamily: "Great Vibes, cursive"
rounded:
  sm: "10px"
  md: "12px"
  lg: "20px"
  pill: "999px"
spacing:
  gutter-mobile: "16px"
  gutter: "24px"
  section: "clamp(56px, 8vw, 96px)"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.bg}"
    rounded: "{rounded.md}"
    height: "48px"
    padding: "0 22px"
  button-primary-hover:
    backgroundColor: "{colors.accent-hover}"
  button-ghost:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    height: "48px"
  button-whatsapp:
    backgroundColor: "{colors.whatsapp}"
    textColor: "{colors.bg}"
    rounded: "{rounded.md}"
    height: "48px"
  choice:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    height: "46px"
  choice-selected:
    backgroundColor: "{colors.accent-tint}"
  field:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    height: "46px"
---

# Design System: Framore

## Overview

A clean, modern gift store (white ground, one accent, one sans) with a single signature: every frame is shown hanging on a wall. Walls are textured distemper colours with a darker dado band; frames sit flat on the wall with the hanger hidden behind them and a soft offset shadow. The visitor's chosen wall colour follows them across the site and into the customizer, where "On your wall" hangs their own design at true scale above a sofa.

Mode: Persuade on home and catalog, Operate on the customizer and admin. Operate surfaces borrow only the type, palette, density and the wall move; their controls stay standard.

## Colors

Brand: Framore (logo in `public/brand/`, the "O" is a stack of frames). Two looks share one layout; the visitor's look is set on `html[data-look]`.

### Classic (default)
- **Deep Navy** `#0F2547` (`--ink`): headings, the announcement bar and the footer band (the brand's 30%).
- **Rich Crimson** `#B81D24` (`--accent`): primary buttons, links, selection, accent words in headings (`.hl`). Owner-configurable in admin with hover `#961820` and tint `#FBEAEA`.
- **Burnt Gold** `#D4A373` (`--gold`): small highlights only (hero fact icons, category tile arrows on a gold tint). Never text.
- **Slate Charcoal** `#2B2D42` (`--text`): body text. **Off-white** `#F4F4F9` (`--surface-2`): tinted sections. White page ground (60%).

### Blush (for visitors who choose it, or arrive from a `?look=blush` link)
- Navy `#0F2547` stays the heading colour; **coral** for actions, deepened from `#FF5A76` to `#D6365A` so white button text and links stay readable; **champagne** `#E2B78C` highlights; **blush cream** `#FFF5F6` ground; espresso `#1C1A27` body text. Owner-configurable in admin.

### How the look is chosen
We never guess a visitor's gender. Order: a `?look=` link (ads aimed at women link with `?look=blush`), then the visitor's own choice in the footer / phone-menu "Site colours" switch (kept on their device), then the shop default set in admin.

### Neutral and walls
- **WhatsApp** `#128c4a`: only the order action and WhatsApp links.
- Walls: Mint `#8fd3b6`, Sky `#8ccbeb`, Salmon `#f2ae9f`, White `#f1eee6`, each with a darker dado. Walls are the only saturated fields on the page.

### Named Rules
- **The One Accent Rule.** The accent marks action and selection only; walls carry the colour, never decoration.
- **Admin owns the brand.** Accent, hover, tint and background for both looks come from admin via `:root:root` overrides; never hard-code them.

## Typography

Titles (h1–h3) in **Bodoni Moda**, a high-contrast serif set at weight 500 (600 for small h3) so headings read soft and elegant; accent words in headings are Bodoni italic in the accent colour. Everything else in the interface (body, buttons, labels, prices) stays in **Onest**. Great Vibes appears only inside frames as the customer's script text. Admin headings stay in Onest.

### Hierarchy
- Display (Bodoni Moda): 500, clamp(2.5rem → 4rem), line-height 1.08, tracking -0.01em, balanced.
- Heading (Bodoni Moda): 500, clamp(1.8rem → 2.3rem). Small heading 1.15rem at 600.
- Body: 400, 1rem / 1.6; lede 1.15rem in ink-soft, max 44ch.
- Labels and choices: 600 at 0.9–0.95rem; prices use tabular figures.

## Layout

Container max 1200px, 24px gutter (16px on phones). Sections pace at clamp(56px, 8vw, 96px), alternating white and surface-2. Home hero is a two-column split (copy left, wall right) that stacks below 860px. Template grids auto-fill 250px tiles, two columns on phones. The customizer is preview left (sticky) and controls right on desktop; on phones the preview leads, controls follow, and a fixed bottom bar holds price and the order action.

## Elevation & Depth

- Hung frames: flat on the wall (hanger hidden behind), `drop-shadow(0 1px 1.5px …/.22)` contact shadow plus `drop-shadow(5px 12px 14px …/.24)`, light from the top-left.
- Cards and order panel: `0 1px 2px rgb(17 24 39 / .05), 0 8px 24px -12px rgb(17 24 39 / .18)`.
- Header: translucent white with backdrop blur, hairline bottom border.

## Shapes

Controls 10–12px radius, panels and walls 20px, wall chips round. Frames themselves are square-cornered with mitred mouldings.

## Components

### Buttons
Primary (accent), ghost (white, hairline border) and WhatsApp (green, only for ordering). Height 48px, small variant 38px.

### Wall chips
34px round swatches with a white ring; the selected chip gets an ink ring. Changing one updates every wall on the site and is remembered. A fifth chip is a colour wheel (conic rainbow ring around the current custom colour) wrapping the native colour picker, so customers can match their own paint; custom walls get a dado 14% darker.

### Choices
Size and finish pickers are bordered tiles with the price underneath; selected = accent border + accent tint.

### Inputs / Fields
46px, hairline border, accent border + 3px accent glow on focus.

### Navigation
Text links with an accent underline for the current page; a details-based menu on phones.

### Hung frame (signature)
The frame art flat on a `.wall` (noise texture and a dado band) with a soft shadow; no visible nail or wire, as with a hidden back hanger.

## Do's and Don'ts

### Do:
- Show every frame hanging on a wall, with the visitor's wall colour.
- Label illustrated sample photos as samples wherever they appear.
- Keep ordering on the WhatsApp green button only.

### Don't:
- Don't add eyebrows/kickers above headings, gradient text, or glyph icons; icons are drawn SVG.
- Don't show sample testimonials as real reviews; only owner-entered reviews ship.
- Don't let walls become decoration behind text; they hold frames.
