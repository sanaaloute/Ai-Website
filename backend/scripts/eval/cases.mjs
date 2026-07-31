#!/usr/bin/env node
/**
 * Evaluation cases for the AI generation pipeline.
 *
 * Each case:
 *   id      - unique slug, usable with `--case=<id>`
 *   prompt  - the user prompt sent to the generation agent
 *   expect.files          - path patterns expected in the generated project.
 *                           A string entry must match (path-suffix match, e.g.
 *                           "src/App." matches "src/App.tsx"). An array entry
 *                           means "any of these" (e.g. ["src/App.", "app/page."]).
 *   expect.mustContain    - markers that must appear in the concatenated text
 *                           of the generated files (case-insensitive).
 *   expect.mustNotContain - markers that must NOT appear; any hit zeroes the
 *                           content score for the case (case-insensitive).
 *
 * Expectations are structural/markers only — never exact output — so cases stay
 * valid across model and template changes.
 */

const NO_PLACEHOLDERS = ['lorem ipsum', 'todo:', 'fixme', 'placeholder text'];

export const CASES = [
  {
    id: 'landing-page',
    prompt:
      'Build a landing page for a SaaS analytics product. It needs a hero section with a headline and call-to-action button, a features section, and a pricing section with three tiers.',
    expect: {
      files: ['package.json', ['src/App.', 'app/page.']],
      mustContain: ['hero', 'pricing', 'features'],
      mustNotContain: [...NO_PLACEHOLDERS],
    },
  },
  {
    id: 'dashboard',
    prompt:
      'Build an admin dashboard app with a collapsible sidebar navigation, a top header, and a main content area showing stat cards and a chart placeholder.',
    expect: {
      files: ['package.json', ['src/App.', 'app/page.']],
      mustContain: ['sidebar', 'dashboard'],
      mustNotContain: [...NO_PLACEHOLDERS],
    },
  },
  {
    id: 'blog',
    prompt:
      'Build a personal blog site with a home page that lists blog posts (title, date, excerpt) and a header with navigation. Include at least three sample posts.',
    expect: {
      files: ['package.json', ['src/App.', 'app/page.']],
      mustContain: ['blog', 'post'],
      mustNotContain: [...NO_PLACEHOLDERS],
    },
  },
  {
    id: 'restaurant',
    prompt:
      'Build a restaurant website with a hero banner, a menu section organized by categories (starters, mains, desserts) with prices, and a contact/location section.',
    expect: {
      files: ['package.json', ['src/App.', 'app/page.']],
      mustContain: ['menu', 'restaurant'],
      mustNotContain: [...NO_PLACEHOLDERS],
    },
  },
  {
    id: 'portfolio',
    prompt:
      'Build a portfolio site for a freelance designer with an about section, a grid of project cards, and a contact section.',
    expect: {
      files: ['package.json', ['src/App.', 'app/page.']],
      mustContain: ['portfolio', 'project'],
      mustNotContain: [...NO_PLACEHOLDERS],
    },
  },
  {
    id: 'ecommerce',
    prompt:
      'Build a small e-commerce storefront with a product grid (image, name, price per card), a category filter bar, and a cart button in the header.',
    expect: {
      files: ['package.json', ['src/App.', 'app/page.']],
      mustContain: ['product', 'cart', 'price'],
      mustNotContain: [...NO_PLACEHOLDERS],
    },
  },
];

export function findCase(id) {
  return CASES.find((c) => c.id === id) || null;
}
