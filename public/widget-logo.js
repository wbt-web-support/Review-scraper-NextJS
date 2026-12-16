/**
 * ReviewHub Logo Badge: the platform's wordmark over "Reviews" and its stars, in a
 * small white box, such as
 *
 *    ┌──────────────────┐
 *    │      Google      │
 *    │  Reviews ★★★★★   │
 *    └──────────────────┘
 *
 *   <div id="reviewhub-logo-WIDGET_ID" class="reviewhub-logo" data-reviewhub-logo="WIDGET_ID"
 *        data-size="medium"></div>
 *   <script async src="https://reviews.kjgroup.uk/widget-logo.js"></script>
 *
 * - Clicking it (or Enter/Space) opens the reviews sidebar, the Badge's own: the
 *   Badge script is loaded on the first click and its showReviewsModal is used, as
 *   the Summary does, so every sidebar looks and behaves the same.
 * - One platform per widget. Google shows its real average as stars (4.8 fills 96%
 *   of them); Facebook has no star rating, so it shows the share who recommend.
 * - data-size: small, medium (default) or large.
 * - Every style is a zero-weight rule (:where), so a site's own CSS for these
 *   classes wins without !important. Classes: reviewhub-logo, rh-logo-mark,
 *   rh-logo-line, rh-logo-label, rh-logo-stars, rh-logo-recommend. Each part also
 *   gets an id made from the box's id (reviewhub-logo-ID-stars and so on).
 * - If the numbers cannot be fetched, the box stays empty and takes no space.
 *
 * Its own attribute (data-reviewhub-logo), so the other widget scripts on the page
 * never mistake it for theirs. Pasted twice, it runs once and fills every box.
 */
(function () {
  'use strict';

  if (window.ReviewHubLogo) {
    window.ReviewHubLogo.scan();
    return;
  }

  var script = document.currentScript;
  var BASE = (function () {
    try { return new URL(script && script.src ? script.src : '').origin; } catch (e) { return 'https://reviews.kjgroup.uk'; }
  })();
  var feeds = {};

  // Google's wordmark, drawn rather than typed so it looks the same on every site.
  var GOOGLE = '<svg viewBox="0 0 272 92" aria-hidden="true"><path fill="#EA4335" d="M115.75 47.18c0 12.77-9.99 22.18-22.25 22.18s-22.25-9.41-22.25-22.18C71.25 34.32 81.24 25 93.5 25s22.25 9.32 22.25 22.18zm-9.74 0c0-7.98-5.79-13.44-12.51-13.44S80.99 39.2 80.99 47.18c0 7.9 5.79 13.44 12.51 13.44s12.51-5.55 12.51-13.44z"/><path fill="#FBBC05" d="M163.75 47.18c0 12.77-9.99 22.18-22.25 22.18s-22.25-9.41-22.25-22.18c0-12.85 9.99-22.18 22.25-22.18s22.25 9.32 22.25 22.18zm-9.74 0c0-7.98-5.79-13.44-12.51-13.44s-12.51 5.46-12.51 13.44c0 7.9 5.79 13.44 12.51 13.44s12.51-5.55 12.51-13.44z"/><path fill="#4285F4" d="M209.75 26.34v39.82c0 16.38-9.66 23.07-21.08 23.07-10.75 0-17.22-7.19-19.66-13.07l8.48-3.53c1.51 3.61 5.21 7.87 11.17 7.87 7.31 0 11.84-4.51 11.84-13v-3.19h-.34c-2.18 2.69-6.38 5.04-11.68 5.04-11.09 0-21.25-9.66-21.25-22.09 0-12.52 10.16-22.26 21.25-22.26 5.29 0 9.49 2.35 11.68 4.96h.34v-3.61h9.25zm-8.56 20.92c0-7.81-5.21-13.52-11.84-13.52-6.72 0-12.35 5.71-12.35 13.52 0 7.73 5.63 13.36 12.35 13.36 6.63 0 11.84-5.63 11.84-13.36z"/><path fill="#34A853" d="M225 3v65h-9.5V3h9.5z"/><path fill="#EA4335" d="M262.02 54.48l7.56 5.04c-2.44 3.61-8.32 9.83-18.48 9.83-12.6 0-22.01-9.74-22.01-22.18 0-13.19 9.49-22.18 20.92-22.18 11.51 0 17.14 9.16 18.98 14.11l1.01 2.52-29.65 12.28c2.27 4.45 5.8 6.72 10.75 6.72 4.96 0 8.4-2.44 10.92-6.14zm-23.27-7.98l19.82-8.23c-1.09-2.77-4.37-4.7-8.23-4.7-4.95 0-11.84 4.37-11.59 12.93z"/><path fill="#4285F4" d="M35.29 41.41V32H67c.31 1.64.47 3.58.47 5.68 0 7.06-1.93 15.79-8.15 22.01-6.05 6.3-13.78 9.66-24.02 9.66C16.32 69.35.36 53.89.36 34.91.36 15.93 16.32.47 35.3.47c10.5 0 17.98 4.12 23.6 9.49l-6.64 6.64c-4.03-3.78-9.49-6.72-16.97-6.72-13.86 0-24.7 11.17-24.7 25.03 0 13.86 10.84 25.03 24.7 25.03 8.99 0 14.11-3.61 17.39-6.89 2.66-2.66 4.41-6.46 5.1-11.65l-22.49.01z"/></svg>';

  // Zero specificity throughout, so any rule on the site beats it.
  var CSS = [
    ':where(.reviewhub-logo){display:inline-flex;flex-direction:column;align-items:center;gap:.3em;line-height:1;font-size:16px;font-family:inherit;background:#fff;border:1px solid #E5E7EB;border-radius:10px;box-shadow:0 2px 5px rgba(0,0,0,.06),0 1px 3px rgba(0,0,0,.04);padding:.85em 1.4em .8em;box-sizing:border-box}',
    ':where(.reviewhub-logo) :where(.rh-logo-mark){display:block;height:2.6em;color:#1877F2;font-weight:700;font-size:1em;letter-spacing:-.02em}',
    ':where(.reviewhub-logo) :where(.rh-logo-mark svg){display:block;height:100%;width:auto}',
    // Facebook's wordmark is type, sized to stand as tall as Google's drawing.
    ':where(.reviewhub-logo) :where(.rh-logo-mark--facebook){height:auto;font-size:2.1em;line-height:1.1;font-family:Helvetica,Arial,sans-serif}',
    ':where(.reviewhub-logo) :where(.rh-logo-line){display:flex;align-items:center;gap:.4em;white-space:nowrap}',
    ':where(.reviewhub-logo) :where(.rh-logo-label){font-size:1em;font-weight:600;color:#4B5563}',
    ':where(.reviewhub-logo) :where(.rh-logo-stars){position:relative;display:inline-block;font-size:1em;letter-spacing:.05em;color:#d1d5db}',
    ':where(.reviewhub-logo) :where(.rh-logo-stars-fill){position:absolute;left:0;top:0;overflow:hidden;color:#FBBC04;white-space:nowrap}',
    ':where(.reviewhub-logo) :where(.rh-logo-recommend){font-size:.85em;font-weight:600;color:#1877F2}',
    ':where(.reviewhub-logo:empty){display:none}',
    ':where(.reviewhub-logo[role=button]){cursor:pointer;transition:transform .2s ease,box-shadow .2s ease}',
    ':where(.reviewhub-logo[role=button]:hover){transform:translateY(-1px);box-shadow:0 4px 12px rgba(0,0,0,.15),0 2px 6px rgba(0,0,0,.08)}',
    // data-shadow="off" on the box: flat, at rest and on hover.
    ':where(.reviewhub-logo[data-rh-shadow=off]){box-shadow:none}',
    ':where(.reviewhub-logo[aria-busy=true]){opacity:.7}',
    ':where(.reviewhub-logo.rh-logo--small){font-size:12px}',
    ':where(.reviewhub-logo.rh-logo--large){font-size:21px}',
  ].join('');

  function addStyle() {
    if (document.getElementById('reviewhub-logo-style')) return;
    var style = document.createElement('style');
    style.id = 'reviewhub-logo-style';
    style.textContent = CSS;
    (document.head || document.documentElement).appendChild(style);
  }

  function load(id) {
    if (!feeds[id]) {
      feeds[id] = fetch(BASE + '/api/public/widget-data/' + encodeURIComponent(id) + '?limit=1&m=' + Math.floor(Date.now() / 60000))
        .then(function (res) {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return res.json();
        });
    }
    return feeds[id];
  }

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // The Badge's reviews sidebar, borrowed rather than copied (see widget-summary.js).
  // Safe to load: the Badge only starts widgets for <script data-widget-id> tags.
  var badgeLoading = null;
  function loadBadge() {
    if (window.ReviewHubBadge && window.ReviewHubBadge.showReviewsModal) return Promise.resolve(window.ReviewHubBadge);
    if (!badgeLoading) {
      badgeLoading = new Promise(function (resolve, reject) {
        var tag = document.createElement('script');
        tag.src = BASE + '/widget-badge.js?v=1';
        tag.async = true;
        tag.onload = function () { window.ReviewHubBadge ? resolve(window.ReviewHubBadge) : reject(new Error('no badge')); };
        tag.onerror = function () { badgeLoading = null; reject(new Error('badge did not load')); };
        (document.head || document.documentElement).appendChild(tag);
      });
    }
    return badgeLoading;
  }

  function openReviews(box, id) {
    if (box.getAttribute('aria-busy') === 'true') return;
    box.setAttribute('aria-busy', 'true');
    var page = fetch(BASE + '/api/public/widget-data/' + encodeURIComponent(id) + '?m=' + Math.floor(Date.now() / 60000))
      .then(function (res) { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); });
    Promise.all([loadBadge(), page])
      .then(function (both) {
        var badge = both[0], data = both[1];
        if (badge.injectStyles) badge.injectStyles();
        var theme = data.widgetSettings && data.widgetSettings.themeColor;
        return badge.showReviewsModal(data, { widgetId: id, containerId: box.id || null, themeColor: theme || undefined });
      })
      .catch(function () {
        // Nothing to open; the box itself stays as it is.
      })
      .then(function () { box.removeAttribute('aria-busy'); });
  }

  /** Five grey stars with gold laid over them, cut to the real rating (4.8 fills 96%). */
  function stars(rating) {
    var wrap = el('span', 'rh-logo-stars', '★★★★★');
    var fill = el('span', 'rh-logo-stars-fill', '★★★★★');
    fill.style.width = Math.max(0, Math.min(100, (rating / 5) * 100)) + '%';
    wrap.appendChild(fill);
    wrap.setAttribute('aria-label', rating.toFixed(1) + ' out of 5 stars');
    wrap.setAttribute('role', 'img');
    return wrap;
  }

  function fill(box) {
    var id = box.getAttribute('data-reviewhub-logo');
    if (!id) return;
    box.setAttribute('data-reviewhub-done', '1');
    if (/^(off|false|none|no|0)$/i.test((box.getAttribute('data-shadow') || '').trim())) box.setAttribute('data-rh-shadow', 'off');
    if (box.classList && !box.classList.contains('reviewhub-logo')) box.classList.add('reviewhub-logo');
    var size = (box.getAttribute('data-size') || 'medium').toLowerCase();
    if (size === 'small' || size === 'large') box.classList.add('rh-logo--' + size);
    load(id).then(function (data) {
      var all = data.allReviews || {};
      var count = typeof all.count === 'number' ? all.count : typeof data.totalReviewCount === 'number' ? data.totalReviewCount : 0;
      if (!count) return;
      var source = data.widgetSettings && data.widgetSettings.businessUrl && data.widgetSettings.businessUrl.source === 'facebook' ? 'facebook' : 'google';
      var rating = all.rating !== undefined && all.rating !== null ? all.rating : data.averageRating;

      var mark;
      if (source === 'google') {
        mark = el('span', 'rh-logo-mark rh-logo-mark--google');
        mark.innerHTML = GOOGLE;
      } else {
        mark = el('span', 'rh-logo-mark rh-logo-mark--facebook', 'facebook');
      }
      mark.setAttribute('aria-hidden', 'true');

      var line = el('div', 'rh-logo-line');
      line.appendChild(el('span', 'rh-logo-label', 'Reviews'));
      if (source === 'google') {
        var n = parseFloat(rating);
        if (!isNaN(n)) line.appendChild(stars(n));
      } else if (rating !== undefined && rating !== null && rating !== '') {
        var pct = String(rating);
        line.appendChild(el('span', 'rh-logo-recommend', (pct.indexOf('%') === -1 ? pct + '%' : pct) + ' recommend'));
      }

      while (box.firstChild) box.removeChild(box.firstChild);
      box.appendChild(mark);
      box.appendChild(line);

      box.setAttribute('role', 'button');
      box.setAttribute('tabindex', '0');
      box.setAttribute('aria-label', 'View ' + count.toLocaleString('en-GB') + ' ' + (source === 'facebook' ? 'Facebook' : 'Google') + ' reviews');
      if (!box.getAttribute('data-reviewhub-open')) {
        box.setAttribute('data-reviewhub-open', '1');
        box.addEventListener('click', function (e) { e.preventDefault(); openReviews(box, id); });
        box.addEventListener('keydown', function (e) {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openReviews(box, id); }
        });
      }

      if (box.id) {
        var parts = ['mark', 'line', 'label', 'stars', 'recommend'];
        for (var p = 0; p < parts.length; p++) {
          var part = box.querySelector('.rh-logo-' + parts[p]);
          if (part) part.id = box.id + '-' + parts[p];
        }
      }
    }).catch(function () {
      // Leave the box empty; never break the page it sits on.
    });
  }

  function scan() {
    var boxes = document.querySelectorAll('[data-reviewhub-logo]:not([data-reviewhub-done])');
    for (var i = 0; i < boxes.length; i++) fill(boxes[i]);
  }

  window.ReviewHubLogo = { scan: scan };
  addStyle();
  scan();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scan);
  window.addEventListener('load', scan);
})();
