// Scroll reveals for the AgenX pages. Elements marked data-reveal get the class
// is-in once they scroll into view; the CSS does the rest. Visitors who ask for
// reduced motion, or browsers without IntersectionObserver, see everything at once.
(() => {
  'use strict';
  const els = document.querySelectorAll('[data-reveal]');
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window);
  if (still) { els.forEach((el) => el.classList.add('is-in')); return; }
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      e.target.classList.add('is-in');
      io.unobserve(e.target);
    }
  }, { threshold: 0.18, rootMargin: '0px 0px -6% 0px' });
  els.forEach((el) => io.observe(el));
})();
