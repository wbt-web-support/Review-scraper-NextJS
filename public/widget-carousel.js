(function () {
  if (window.ReviewHubV2 && window.ReviewHubV2.isInitialized) {
    return;
  }

  const CONFIG = {
    // Where the API and the sibling widget scripts live. Resolved in this order so a
    // caching or minify plugin that copies this file onto the host site can't hijack it:
    //   1. an explicit data-api-domain attribute or window.REVIEWHUB_API_DOMAIN
    //   2. this script's own origin, but only when it is still served from the root of
    //      our domain. A copy at /wp-content/cache/min/1/widget-carousel.js points every
    //      request back at the client's own server, which answers 404 for all of them.
    //   3. localhost during development
    //   4. the production default
    API_DOMAIN: (function () {
      const FILENAME = 'widget-carousel.js';
      const DEFAULT_DOMAIN = 'https://reviews.webuildtrades.com';
      const clean = function (value) {
        return String(value || '').trim().replace(/\/+$/, '');
      };
      const isLocalHost = function (hostname) {
        return hostname === 'localhost' || hostname === '127.0.0.1';
      };

      const scripts = document.querySelectorAll('script[src*="' + FILENAME + '"]');
      const scriptTag = scripts.length > 0 ? scripts[scripts.length - 1] : null;

      const override = clean(
        (scriptTag && scriptTag.getAttribute('data-api-domain')) || window.REVIEWHUB_API_DOMAIN
      );
      if (override) {
        return override;
      }

      if (scriptTag && scriptTag.src) {
        try {
          const url = new URL(scriptTag.src);
          // A rewritten path means the file was copied somewhere it can't serve the API.
          const isRewritten = url.pathname !== '/' + FILENAME;
          // Served by the page's own host: fine for our own domains, wrong for a client site.
          const isSameOrigin = url.origin === window.location.origin;
          const isOurHost =
            /(^|\.)webuildtrades\.com$/.test(url.hostname) ||
            /\.vercel\.app$/.test(url.hostname) ||
            isLocalHost(url.hostname);

          if (!isRewritten && (!isSameOrigin || isOurHost)) {
            return clean(url.origin);
          }

          if (window.console && console.warn) {
            console.warn(
              '[ReviewHub] Ignoring ' + url.href + ' as the API origin: it looks like a cached or ' +
              'self-hosted copy, and that host does not serve /api/public/widget-data. Falling back to ' +
              DEFAULT_DOMAIN + '. Exclude ' + FILENAME + ' from your minify/cache plugin, or set ' +
              'window.REVIEWHUB_API_DOMAIN.'
            );
          }
        } catch (e) {
          // Unparseable src, fall through to the defaults below.
        }
      }

      if (isLocalHost(window.location.hostname)) {
        return clean(window.location.origin);
      }
      return DEFAULT_DOMAIN;
    })(),
    RETRY_ATTEMPTS: 3,
    RETRY_DELAY: 3000,
    TIMEOUT: 10000,
    CAROUSEL_SETTINGS: {
      DESKTOP_MIN_REVIEWS_FOR_NAV: 5,
      autoplay: true,
      MOBILE_BREAKPOINT: 480,
      FOLDABLE_BREAKPOINT: 768,
      TABLET_BREAKPOINT: 1024,
      LAPTOP_BREAKPOINT: 1366,
      DESKTOP_BREAKPOINT: 1920,
      WIDE_SCREEN_BREAKPOINT: 2560,
      DEFAULT_VISIBLE_CARDS: {
        wideScreen: 6,    // 2K+ monitors (2560px+)
        desktop: 4,       // Large desktop (1920px+)
        laptop: 4,        // Laptop (1366px+)
        tablet: 3,        // Tablet (1024px - 1365px)
        foldable: 2,      // Foldable devices (900px - 1023px)
        mobile: 1         // Mobile (< 900px)
      },
      PAGINATION: {
        INITIAL_REVIEW_COUNT: 12,  // Show 12 reviews initially for carousel
        LOAD_MORE_INCREMENT: 8     // Load 8 more reviews when needed
      }
    }
  };

  window.ReviewHubV2 = {
    isInitialized: true,
    version: '2.0.0',
    buildId: Date.now(),

    // State tracking for each widget instance
    widgetStates: new Map(),

    // Cache for fetched reviews to avoid re-fetching
    reviewCache: new Map(),

    // Track cleanup handlers per widget instance to avoid listener leaks
    interactionCleanups: new Map(),

    // Function to deduplicate reviews based on unique identifiers
    deduplicateReviews: function (reviews) {
      if (!reviews || reviews.length === 0) return reviews;

      const seen = new Set();
      const uniqueReviews = [];
      const duplicates = [];

    
      for (const review of reviews) {
        // Create a unique key - prefer reviewId if available, otherwise fall back to author+content+date
        const uniqueKey = review.reviewId || `${review.author || ''}-${review.content || ''}-${review.postedAt || ''}`.toLowerCase().trim();

        if (!seen.has(uniqueKey)) {
          seen.add(uniqueKey);
          uniqueReviews.push(review);
        } else {
          duplicates.push({
            author: review.author,
            content: review.content?.substring(0, 50) + '...',
            key: uniqueKey
          });
        }
      }

      if (duplicates.length > 0) {
        console.warn(`[Widget V2 Deduplication] Found ${duplicates.length} duplicates:`, duplicates);
      }
     
      return uniqueReviews;
    },

    cleanupInteractions: function (instanceKey) {
      if (!instanceKey || !this.interactionCleanups.has(instanceKey)) return;
      try {
        const cleanup = this.interactionCleanups.get(instanceKey);
        if (typeof cleanup === 'function') cleanup();
      } catch (e) {
        // Ignore cleanup errors so widget rendering can continue
      } finally {
        this.interactionCleanups.delete(instanceKey);
      }
    },

    log: function (level, message, data) {
      // Console logging disabled for production
    },

    escapeHtml: function (text) {
      // Quotes too: escaped text also goes inside attributes (aria-label, title).
      if (typeof text !== 'string') return '';
      return text.replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    },

    stripHtml: function (text) {
      // Plain text only. Never parse review text as HTML: building elements from it
      // (even in a detached div) loads images and runs their onerror handlers, which
      // let any review run script on the client's website.
      if (typeof text !== 'string') return '';
      return text
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<[^>]*>/g, '')
        .replace(/&nbsp;/g, ' ')
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
        .trim();
    },

    getInitials: function (name) {
      if (!name) return '?';
      const words = name.trim().split(' ').filter(word => word.length > 0);
      if (words.length === 0) return '?';
      if (words.length === 1) return words[0].charAt(0).toUpperCase();
      return (words[0].charAt(0) + words[words.length - 1].charAt(0)).toUpperCase();
    },

    formatDate: function (dateString) {
      try {
        if (typeof dateString === 'string' && dateString.includes('ago')) {
          return dateString;
        }
        const date = new Date(dateString);
        if (isNaN(date.getTime())) return dateString || 'Recently';

        const now = new Date();
        const diffTime = Math.abs(now - date);
        const diffMinutes = Math.floor(diffTime / (1000 * 60));
        const diffHours = Math.floor(diffTime / (1000 * 60 * 60));
        const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
        const diffWeeks = Math.floor(diffDays / 7);
        const diffMonths = Math.floor(diffDays / 30);
        const diffYears = Math.floor(diffDays / 365);

        if (diffMinutes < 1) return 'Just now';
        if (diffMinutes < 60) return `${diffMinutes} minute${diffMinutes === 1 ? '' : 's'} ago`;
        if (diffHours < 24) return `${diffHours} hour${diffHours === 1 ? '' : 's'} ago`;
        if (diffDays === 1) return '1 day ago';
        if (diffDays < 7) return `${diffDays} day${diffDays === 1 ? '' : 's'} ago`;
        if (diffWeeks === 1) return '1 week ago';
        if (diffWeeks < 4) return `${diffWeeks} week${diffWeeks === 1 ? '' : 's'} ago`;
        if (diffMonths === 1) return '1 month ago';
        if (diffMonths < 12) return `${diffMonths} month${diffMonths === 1 ? '' : 's'} ago`;
        if (diffYears === 1) return '1 year ago';
        return `${diffYears} year${diffYears === 1 ? '' : 's'} ago`;
      } catch (e) {
        return dateString || 'Recently';
      }
    },

    generateStars: function (rating) {
      const r = Math.max(0, Math.min(5, parseFloat(rating) || 0));
      let starsHtml = '';
      for (let i = 1; i <= 5; i++) {
        if (r >= i) {
          starsHtml += '<i class="rh-fas rh-fa-star"></i>';
        } else if (r >= i - 0.5) {
          starsHtml += '<i class="rh-fas rh-fa-star-half-alt"></i>';
        } else {
          starsHtml += '<i class="rh-far rh-fa-star"></i>';
        }
      }
      return starsHtml;
    },

    generateRecommendationStatus: function (review) {
      // For Facebook reviews, show recommendation status instead of stars
      const recommendationStatus = review.recommendationStatus || '';
      if (recommendationStatus === 'recommended') {
        return '<div class="rh-recommendation-status rh-recommended"><i class="rh-fas rh-fa-thumbs-up"></i> Recommended</div>';
      } else if (recommendationStatus === 'not_recommended') {
        return '<div class="rh-recommendation-status rh-not-recommended"><i class="rh-fas rh-fa-thumbs-down"></i> Not Recommended</div>';
      }
      return '';
    },

    detectReviewSource: function (review, widgetSettings) {
      // Check review source or widget settings to determine platform
      if (review.source) {
        return review.source.toLowerCase();
      }
      if (widgetSettings && widgetSettings.businessUrl && widgetSettings.businessUrl.source) {
        return widgetSettings.businessUrl.source.toLowerCase();
      }
      if (widgetSettings && widgetSettings.platformName) {
        return widgetSettings.platformName.toLowerCase();
      }
      // Default to google if unable to determine
      return 'google';
    },

    getPlatformLogo: function (source) {
      if (source === 'facebook') {
        return `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath fill='%231877F2' d='M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z'/%3E%3C/svg%3E`;
      } else {
        // Google logo
        return `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath fill='%234285f4' d='M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z'/%3E%3Cpath fill='%2334a853' d='M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z'/%3E%3Cpath fill='%23fbbc05' d='M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z'/%3E%3Cpath fill='%23ea4335' d='M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z'/%3E%3C/svg%3E`;
      }
    },

    getPlatformThemeColor: function (source, userThemeColor) {
      // If user provided a theme color, use it
      if (userThemeColor && userThemeColor !== '#007bff') {
        return userThemeColor;
      }

      // Use platform-specific colors
      if (source === 'facebook') {
        return '#1877F2'; // Facebook blue
      } else {
        return '#4285F4'; // Google blue
      }
    },

    injectStyles: function () {
      if (document.getElementById('reviewhub-v2-widget-styles')) return;

      // Google Fonts (Inter for modern typography)
      if (!document.querySelector('link[href*="fonts.googleapis.com/css2?family=Inter"]')) {
        const preconnect1 = document.createElement('link');
        preconnect1.rel = 'preconnect';
        preconnect1.href = 'https://fonts.googleapis.com';
        document.head.appendChild(preconnect1);
        const preconnect2 = document.createElement('link');
        preconnect2.rel = 'preconnect';
        preconnect2.href = 'https://fonts.gstatic.com';
        preconnect2.crossOrigin = 'anonymous';
        document.head.appendChild(preconnect2);
        const interFont = document.createElement('link');
        interFont.rel = 'stylesheet';
        interFont.href = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap';
        document.head.appendChild(interFont);
      }

      const style = document.createElement('style');
      style.id = 'reviewhub-v2-widget-styles';
      style.textContent = `
        /* Global styles */

        /* Only inside our own widget, never the client's page. */
        [class^="reviewhub-"] i, [class*=" reviewhub-"] i, [class^="rh-"] i, [class*=" rh-"] i {
            font-style: normal !important;
        }


        .reviewhub-v2-widget-container h1,
        .reviewhub-v2-widget-container h2,
        .reviewhub-v2-widget-container h3,
        .reviewhub-v2-widget-container h4,
        .reviewhub-v2-widget-container h5,
        .reviewhub-v2-widget-container h6 {
          margin: 0 !important;
          padding: 0 !important;
          font-size: 16px !important;
          line-height: inherit !important;
          color: inherit !important;
        }
        
        .reviewhub-v2-widget-container p {
          margin: 0 !important;
          padding: 0 !important;
          font-size: 16px !important;
          line-height: inherit !important;
          color: inherit !important;
        }
        
        .reviewhub-v2-widget-container button {
          background: transparent !important;
          border: none !important;
          padding: 0 !important;
          margin: 0 !important;
          font-family: inherit !important;
          font-size: 14px !important;
          line-height: inherit !important;
          color: inherit !important;
          cursor: pointer !important;
          margin-top: 10px !important;
        }
        
        .reviewhub-v2-widget-container a {
          color: inherit !important;
          text-decoration: none !important;
          background: none !important;
          border: none !important;
          padding: 0 !important;
          margin: 0 !important;
        }
        
        .reviewhub-v2-widget-container i {
          font-style: normal !important;
        }

        .reviewhub-v2-widget-container {
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
          box-sizing: border-box;
          color: #111827;
          line-height: 1.5;
          margin: 0 auto;
          max-width: 100%;
          -webkit-font-smoothing: antialiased;
          -moz-osx-font-smoothing: grayscale;
        }
        .reviewhub-v2-widget-container *::before,
        .reviewhub-v2-widget-container *::after,
        .reviewhub-v2-widget-container * {
          box-sizing: border-box;
        }

        /* Icon font: Font Awesome 5 Free subset (7 glyphs), inlined as woff2 data URIs.
           Self-hosted so widgets never block on the cdnjs stylesheet + webfont request.
           Font Awesome Free fonts are licensed SIL OFL 1.1 (https://fontawesome.com/license/free). */
        @font-face {
          font-family: 'RH Icons';
          font-style: normal;
          font-weight: 900;
          font-display: block;
          src: url(data:font/woff2;base64,d09GMgABAAAAAANkAAwAAAAABdAAAAMYAUuGJAAAAAAAAAAAAAAAAAAAAAAAAAAAGhYGYABUEQgKhliFQwE2AiQDIAsSAAQgBQYHIBtUBACO1FEtOvfs+5y67yugyAnLlLACzEU8ppanNyS5ZbtAsksATuFGDKqCr4lz8Ua72TjSWmEi22fYgj4q6On9Bf9Fhh9lo4/EB3/dhhRHfx8+zWbwoLeBAPgCAAAGAsEbDB70h5sET4DakQygUalvMGPScgZPDvqQTnJ9PygffXOTW3Mjg86iGwACACqhdQCiI1vAAHAARHCginigqugLHqyt+ej5sdvHXp8s39yaBlSgK9jvPwF/A3YEbPVfJTSC0HFI08AA84ACkfYD6Ik242JpeHe/joEDB2bW6/nAQD7dOInQWZc4zN27r1smduu+aGNCj25rN4f17OFckdiTWlwOfbK6aLJZXSgmLbAbyLC1dPNTKc7FRpyxxJhKKsBWeaFctV+33XD06um61BxVNNHajXo6VEBZIAh2J5HNpbvmcNmc9gWKVdkp6hzHoCQJi5aaTIu4yLRg716o1WO/AG82brlhdEWt0dS6dcu45HndYtYpRaUpi11abnBeT1necBTeQA7v26dfZFKXmRaZbbpNUI4KgroLytK1a63/WFQ3CnYD1xYI9s1Gdm+AOnaWENqDxXfvEcq22ZJsVRPn6rP33esvm+ZK3/kJtb3u80MqZ/WX7+3LnquHdLG1VRbl7jInLxbNDXYPqfHVhokI3z5d+5Fwfs4cs2biqAMHDh/ucXizqtbXbx7YHbZat8D6QLgnfHyjnSQT8UO8137Qc4T5v5fFLBkjJRpQ7u668FjvXcuWUQSX1RiVGeQpe173zMnLa/f//pZboq5u1hNMW8lTowO/ZjKKt7bc/w9P5uXkPUz2DMpsjMriImjZsl29jy3s6i4fQFKkUTJbvP6bzU9m1eFvSMyZd5tRzsj351u43ML752dw57sz0jyxauKefck0p3OngQET1+fI5X0t+cEDizAMAAK0wyybWhGmPaN4WuLLobkZkfsCAqjtlLgRNPPXgLJvvI4BAO5ljfN3+Ghvtb1MpXMAeEAsAg6eDqYIBMw+JCH+LrIqBJAFw6Is7i6WSfubxfLUB9ELCYp6gYOSdgdmAA==) format('woff2');
        }
        @font-face {
          font-family: 'RH Icons';
          font-style: normal;
          font-weight: 400;
          font-display: block;
          src: url(data:font/woff2;base64,d09GMgABAAAAAAGEAAwAAAAAAqgAAAE4AUuGJAAAAAAAAAAAAAAAAAAAAAAAAAAAGhQGYAA0EQgKeIERATYCJAMICwYABCAFBgcgG+gBAK4OOLw+Xhwpa+Y9i+JF9nNZBNFaWT3PHGJFDogWZMLGELIRsTHihAyw3J4rDWaWadv8WdtHlAi5wPnPrqvDAw08x0QmGCaYaWSBB1xAQX7Bu41B9hRHRqsmgXZACCGpj69xTQOxMQ5gjZ//NeIUSUMdr9p6YNU+x340/GiIz9VmxjIExPwQEwQS6tCvTqBfvQmoVy/40VDRpa4FICoSSKAeCZMxF9AOSCOtvH7cn+X3300rslcfRpfFnafTy/LhxZE8L4siy/KszLv65qg5MHx90j8nVlBb/k/K2CU1c64PLD15fMbxwTU+37v7Qt+iASLZ4IWDy2rMUuiqSnMiQWw4M2V6j7t2di38qy2B2uwjqrZUV6Wz8QXNEgjepNKxCyIK8GFKSEt1CSSfdILQ3KiOVGUEAA==) format('woff2');
        }
        .rh-fas, .rh-far {
          -moz-osx-font-smoothing: grayscale;
          -webkit-font-smoothing: antialiased;
          display: inline-block;
          font-style: normal;
          font-variant: normal;
          text-rendering: auto;
          line-height: 1;
        }
        .rh-fas { font-family: 'RH Icons'; font-weight: 900; }
        .rh-far { font-family: 'RH Icons'; font-weight: 400; }
        .rh-fa-star::before { content: "\\f005"; }
        .rh-fa-star-half-alt::before { content: "\\f5c0"; }
        .rh-fa-check-circle::before { content: "\\f058"; } 
        .rh-fa-chevron-left::before { content: "\\f053"; }
        .rh-fa-chevron-right::before { content: "\\f054"; }
        .rh-fa-thumbs-up::before { content: "\\f164"; }
        .rh-fa-thumbs-down::before { content: "\\f165"; }
        
        /* Flat look, for data-shadow="off" on the embed snippet. Takes away what sits on the
           page: cards, boxes, avatars, buttons. The reviews popup is attached to <body>,
           outside the widget, so it keeps its own shadow. The :not(#rh-flat) only outranks
           the widget's own rules, :hover ones included. */
        [data-rh-shadow="off"]:not(#rh-flat),
        [data-rh-shadow="off"] :not(#rh-flat) {
          box-shadow: none !important;
        }

        /* Loading state */
        .reviewhub-v2-loading {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          padding: 60px 20px;
          text-align: center;
          color: #6B7280;
        }
        .reviewhub-v2-spinner {
          width: 36px;
          height: 36px;
          border: 3px solid #F3F4F6;
          border-top: 3px solid #3B82F6;
          border-radius: 50%;
          animation: rh-v2-spin 0.8s linear infinite;
          margin-bottom: 16px;
        }
        @keyframes rh-v2-spin {
          0% { transform: rotate(0deg); }
          100% { transform: rotate(360deg); }
        }

        /* Error state */
        .reviewhub-v2-error {
          padding: 40px 20px;
          text-align: center;
          background-color: #FEF2F2;
          border: 1px solid #FECACA;
          color: #DC2626;
          border-radius: 12px;
          font-weight: 500;
        }
        .reviewhub-v2-error-title {
          font-size: 1.1em;
          font-weight: 600;
          margin-bottom: 8px;
        }
        .reviewhub-v2-error-message {
          font-size: 0.9em;
          margin-bottom: 16px;
          opacity: 0.9;
        }
        .reviewhub-v2-retry-button {
          background-color: #DC2626;
          color: white;
          border: none;
          padding: 10px 20px;
          border-radius: 8px;
          cursor: pointer;
          font-weight: 500;
          font-size: 0.9em;
          transition: all 0.2s ease;
        }
        .reviewhub-v2-retry-button:hover {
          background-color: #B91C1C;
          transform: translateY(-1px);
        }
        
        /* Carousel Styles */
        .rh-carousel-wrapper {
          position: relative;
          width: 100%;
          padding: 0 52px; /* Gutter so arrows sit outside the cards */
          margin-bottom: 50px; /* Increased to accommodate dots */
        }
        .rh-carousel-track-container { 
            overflow: hidden;
            width: 100%;
            padding: 0px 0px;
        }
        .rh-carousel-track {
          display: flex;
          transition: transform 0.4s cubic-bezier(0.4, 0, 0.2, 1);
          will-change: transform;
          cursor: grab;
        }
        .rh-carousel-track.rh-dragging {
          cursor: grabbing;
          transition: none;
        }
        .rh-carousel-slide {
          flex: 0 0 auto;
          padding: 0 10px;
          display: flex; 
          align-items: stretch; 
        }

        /* Review Card - Modern Design */
        .rh-review-card {
          background: linear-gradient(135deg, #FFFFFF 0%, #FAFBFC 100%);
          border-radius: 16px;
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04), 0 1px 3px rgba(0, 0, 0, 0.06);
          padding: 24px;
          display: flex;
          flex-direction: column;
          width: 100%;
          border: 1px solid #F1F5F9;
          height: 100%;
          transition: all 0.3s ease;
          position: relative;
          overflow: hidden;
          min-height: 320px; /* Ensure minimum height for content */
        }
    
        .rh-review-card:hover {
          transform: translateY(-2px);
          box-shadow: 0 8px 25px rgba(0, 0, 0, 0.08), 0 3px 10px rgba(0, 0, 0, 0.06);
        }
        .rh-review-card:hover::before {
          opacity: 1;
        }

       .rh-google-logo-corner {
            position: absolute;
            bottom: 12px;
            right: 12px;
            width: 30px;
            height: 30px;
            z-index: 2;
        }

        .rh-card-header {
          display: flex;
          align-items: center;
          gap: 14px; 
          margin-bottom: 12px;
          flex-shrink: 0; /* Prevent header from shrinking */
        //   margin-top: 8px;
        }
        
        .rh-card-avatar {
          width: 44px; 
          height: 44px;
          border-radius: 50%;
          overflow: hidden;
          background: linear-gradient(135deg, #667EEA 0%, #764BA2 100%);
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 1em;
          font-weight: 600;
          color: white;
          flex-shrink: 0;
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
          border: 2px solid white;
        }
        .rh-card-avatar img {
          width: 100%;
          height: 100%;
          object-fit: cover;
        }

        .rh-card-author-details {
            display: flex;
            flex-direction: column;
            justify-content: center;
            flex-grow: 1;
            min-width: 0;
        }
        .rh-card-author-line {
            display: flex;
            align-items: center;
            margin-bottom: 4px;
            gap: 8px;
        }
        .rh-card-author-name {
          font-weight: 600;
          font-size: 0.95rem !important; 
          color: #111827;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          margin: 0px !important;
          margin-right: 6px !important;
          letter-spacing: normal;
        }
        .rh-verified-badge {
            color: #3B82F6;
            font-size: 0.85rem; 
            line-height: 1; 
        }

        .rh-card-review-meta {
          font-size: 0.8rem; 
          color: #6B7280;
          display: flex;
          align-items: center;
          gap: 4px;
        }
        .rh-google-logo {
          width: 14px;
          height: 14px;
          vertical-align: middle;
        }

        .rh-card-rating {
          color:rgb(245, 202, 11);
          font-size: 0.9rem; 
          margin-bottom: 12px; /* Add margin back for proper spacing */
          display: flex;
          gap: 1px;
          flex-shrink: 0; /* Prevent rating from shrinking */
        }

        /* Facebook recommendation status styles */
        .rh-recommendation-status {
          display: flex;
          align-items: center;
          gap: 6px;
          font-size: 0.85rem;
          font-weight: 600;
          margin-bottom: 12px;
          padding: 4px 0;
          flex-shrink: 0; /* Prevent recommendation status from shrinking */
        }

        .rh-recommended {
          color: #16A34A;
        }

        .rh-not-recommended {
          color: #DC2626;
        }

        .rh-recommendation-status i {
          font-size: 0.9rem;
        }

        .rh-card-content-wrapper {
            flex-grow: 1;
            display: flex;
            flex-direction: column;
            min-height: 0; /* Allow shrinking */
            overflow: hidden;
        }
        .rh-card-content {
          font-size: 0.9rem; 
          line-height: 1.6 !important; /* the max-height below counts on this */
          color: #374151;
          margin-top: 0 !important;
          margin-bottom: 12px !important;
          /* Four lines, then an ellipsis. The box must never be taller than
             those lines: as a growing flex item it stretched to fill the card on
             pages with bigger fonts, and the lines the clamp "hid" showed inside
             it. The max-height is the same four lines as a hard stop, and the
             !important keeps the page's own CSS from undoing the clamp. */
          display: -webkit-box !important;
          -webkit-line-clamp: 4;
          -webkit-box-orient: vertical !important;
          overflow: hidden !important;
          max-height: calc(1.6em * 4);
          flex: 0 0 auto;
          word-wrap: break-word;
          hyphens: auto;
        }
        .rh-read-more.rh-hidden { display: none !important; }
        .rh-read-more {
          font-size: 0.85rem;
          font-weight: 500;
          color: #3B82F6;
          background: none;
          border: none;
          padding: 0;
          cursor: pointer;
          text-align: left;
          margin-top: 8px; /* Fixed margin instead of auto */
          transition: color 0.2s ease;
          text-decoration: underline;
          font-weight: bold;
          flex-shrink: 0; /* Prevent button from shrinking */
          align-self: flex-start; /* Align to start instead of stretching */
        }

        .rh-read-more:hover {
    color: #2563EB;
    text-decoration: underline;
    box-shadow: none !important;
}
        
        /* Navigation Arrows - Modern Design */
        .rh-carousel-arrow {
          position: absolute;
          top: 50%; 
          transform: translateY(-50%);
          background:rgba(255, 255, 255, 0.5);
          border: 1px solid #E5E7EB;
          border-radius: 50%;
          width: 40px; 
          height: 40px;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          z-index: 10;
          box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);
          transition: all 0.2s ease;
          color: #6B7280;
          font-size: 0.8rem;
        }
        .rh-carousel-arrow:hover {
          background-color: #F9FAFB;
          box-shadow: 0 6px 20px rgba(0, 0, 0, 0.15);
          transform: translateY(-50%) scale(1.05);
          border-color: #D1D5DB;
        }
        .rh-carousel-arrow.rh-prev {
          left: 6px;
        }
        .rh-carousel-arrow.rh-next {
          right: 6px;
        }
        .rh-carousel-arrow.rh-disabled {
          opacity: 0.4;
          cursor: not-allowed;
          background-color: #F9FAFB;
        }
        .rh-carousel-arrow.rh-disabled:hover {
          transform: translateY(-50%);
          box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);
        }

        /* Navigation Dots - centered on full carousel width (not transform-based) */
        .reviewhub-v2-widget-container ul.rh-carousel-dots,
        .single-content .reviewhub-v2-widget-container ul.rh-carousel-dots,
        .rh-carousel-dots {
            position: absolute;
            bottom: -30px;
            left: 0;
            right: 0;
            width: 100%;
            max-width: 100%;
            transform: none;
            display: flex;
            gap: 10px;
            list-style: none !important;
            padding: 0 !important;
            padding-left: 0 !important;
            margin: 0 !important;
            margin-left: 0 !important;
            z-index: 5;
            justify-content: center;
            align-items: center;
            box-sizing: border-box;
        }
        .reviewhub-v2-widget-container .rh-carousel-dots li,
        .single-content .reviewhub-v2-widget-container .rh-carousel-dots li,
        .rh-carousel-dots li {
            list-style: none !important;
            margin: 0 !important;
            margin-left: 0 !important;
            padding: 0 !important;
            padding-left: 0 !important;
        }
        .rh-carousel-dots li button {
            width: 10px; /* Slightly larger for better visibility */
            height: 10px;
            border-radius: 50%;
            background-color: #CBD5E1 !important; /* Better default color */
            border: none;
            padding: 0;
            cursor: pointer;
            transition: all 0.3s ease;
            opacity: 0.6;
            display: block;
        }
        .rh-carousel-dots li button.rh-active {
            background-color: #424b59 !important;
            transform: scale(1.3); /* Slightly more prominent */
            opacity: 1;
            box-shadow: 0 2px 8px rgba(59, 130, 246, 0.3); /* Add shadow for active state */
        }
        .rh-carousel-dots li button.rh-near-active {
            opacity: 0.8;
            background-color: #94A3B8 !important;
            transform: scale(1.1);
        }
        .rh-carousel-dots li button.rh-far {
            opacity: 0.4;
            background-color: #CBD5E1;
        }
        .rh-carousel-dots li button:hover {
            opacity: 1;
            background-color: #6B7280;
            transform: scale(1.2);
            box-shadow: 0 2px 6px rgba(0, 0, 0, 0.2);
        }
        .rh-carousel-dots li button.rh-active:hover {
            background-color: #2563EB;
            transform: scale(1.3);
            box-shadow: 0 3px 10px rgba(59, 130, 246, 0.4);
        }



        /* Modal styles - Modern Design */
        .rh-modal-overlay {
          position: fixed;
          top: 0;
          left: 0;
          width: 100%;
          height: 100%;
          background-color: rgba(0, 0, 0, 0.6);
          backdrop-filter: blur(4px);
          display: flex;
          align-items: center;
          justify-content: center;
          z-index: 9999;
          opacity: 0;
          visibility: hidden;
          transition: all 0.3s ease;
        }
        .rh-modal-overlay.rh-visible {
          opacity: 1;
          visibility: visible;
        }
        .rh-modal {
          background: white;
          border-radius: 20px;
          padding: 32px;
          max-width: 540px;
          width: 92%;
          max-height: 85vh;
          overflow-y: auto;
          position: relative;
          transform: scale(0.8) translateY(20px);
          transition: transform 0.3s ease;
          box-shadow: 0 20px 60px rgba(0, 0, 0, 0.15);
          border: 1px solid #F1F5F9;
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
        }
        .rh-modal-overlay.rh-visible .rh-modal {
          transform: scale(1) translateY(0);
        }
        .rh-modal-close {
          position: absolute;
          top: 20px;
          right: 20px;
          background: #F3F4F6;
          border: none;
          font-size: 20px;
          cursor: pointer;
          color: #6B7280;
          width: 36px;
          height: 36px;
          display: flex;
          align-items: center;
          justify-content: center;
          border-radius: 50%;
          transition: all 0.2s ease;
          padding: 20px !important;
        }
        .rh-modal-close:hover {
          background-color: #E5E7EB;
          color: #374151;
          transform: scale(1.05);
          padding: 20px !important;
        }

        .rh-modal-header {
          display: flex;
          align-items: center;
          gap: 16px;
          margin-bottom: 20px;
          padding-bottom: 20px;
          border-bottom: 1px solid #F1F5F9;
        }
        .rh-modal-avatar {
          width: 56px;
          height: 56px;
          border-radius: 50%;
          overflow: hidden;
          background: linear-gradient(135deg, #667EEA 0%, #764BA2 100%);
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 1.4em;
          font-weight: 600;
          color: white;
          flex-shrink: 0;
          box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
          border: 3px solid white;
        }
         .rh-modal-avatar img {
            width: 100%;
            height: 100%;
            object-fit: cover;
        }

        .rh-modal-author-details {
            display: flex;
            flex-direction: column;
            justify-content: center;
        }
        .rh-modal-author-line {
            display: flex;
            align-items: center;
            margin-bottom: 6px;
        }
        .rh-modal-author-name {
            font-weight: 600;
            font-size: 1.2rem !important;
            color: #111827;
            margin: 0px !important;
            margin-right: 8px !important;
            letter-spacing: normal;
        }
        .rh-modal-verified-badge {
            color: #3B82F6;
            font-size: 1rem;
        }
        .rh-modal-review-meta {
          font-size: 0.9rem;
          color: #6B7280;
          margin-bottom: 10px !important;
          display: flex;
          align-items: center;
          gap: 4px;
          margin-top: 0px !important;
        }
        .rh-modal-rating {
             color: #f5ca0b; 
             font-size: 1.1rem;
             margin-bottom: 0;
             display: flex;
             gap: 2px;
        }
        .rh-modal-content { 
            font-size: 1rem; 
            line-height: 1.7; 
            color: #374151; 
            word-wrap: break-word; 
        }
        .rh-modal-footer {
             display: none; 
        }

        /* Responsive adjustments */
        @media (max-width: ${CONFIG.CAROUSEL_SETTINGS.LAPTOP_BREAKPOINT}px) {
          .rh-carousel-arrow.rh-prev { left: 6px; }
          .rh-carousel-arrow.rh-next { right: 6px; }
        }

        @media (max-width: ${CONFIG.CAROUSEL_SETTINGS.TABLET_BREAKPOINT}px) {
          .rh-card-content { -webkit-line-clamp: 3; max-height: calc(1.6em * 3); }
          .rh-review-card { 
            padding: 20px;
            min-height: 310px; /* Intermediate height for tablet */
          }
        }

        @media (max-width: ${CONFIG.CAROUSEL_SETTINGS.FOLDABLE_BREAKPOINT}px) {
          .rh-carousel-slide { padding: 0 8px; }
          .rh-review-card { 
            padding: 18px;
            min-height: 300px; /* Intermediate height for foldable */
          }
          .rh-card-content { -webkit-line-clamp: 3; max-height: calc(1.6em * 3); }
        }

        @media (max-width: ${CONFIG.CAROUSEL_SETTINGS.MOBILE_BREAKPOINT}px) {
          .rh-carousel-wrapper {
            margin-bottom: 40px;
            padding-left: 0;
            padding-right: 0;
            box-sizing: border-box;
          }
          .rh-carousel-arrow {
            display: none !important; /* Hide arrows on mobile; use swipe/dots instead */
          }
          
          .rh-carousel-slide { padding: 0 8px; }
          .rh-review-card { 
            padding: 18px; 
            min-height: 280px;
          }
          .rh-card-avatar { width: 40px; height: 40px; }
          .rh-card-author-name { font-size: 0.9rem; letter-spacing: normal; }
          .rh-card-review-meta { font-size: 0.75rem; }
          .rh-card-content { font-size: 0.85rem; -webkit-line-clamp: 3; max-height: calc(1.6em * 3); }
          .rh-read-more { font-size: 0.8rem; }
          .reviewhub-v2-widget-container ul.rh-carousel-dots,
          .single-content .reviewhub-v2-widget-container ul.rh-carousel-dots,
          .rh-carousel-dots {
            bottom: -25px;
            left: 0;
            right: 0;
            width: 100%;
            transform: none;
            justify-content: center;
            padding: 0 !important;
            padding-left: 0 !important;
            margin: 0 !important;
            margin-left: 0 !important;
          }
          
          .rh-modal { padding: 24px; border-radius: 16px; }
          .rh-modal-avatar { width: 48px; height: 48px; }
          .rh-modal-author-name { font-size: 1.1rem !important; }
          .rh-modal-content { font-size: 0.95rem; }
        }

        /* Wide screen optimizations */
        @media (min-width: ${CONFIG.CAROUSEL_SETTINGS.WIDE_SCREEN_BREAKPOINT}px) {
          .rh-review-card { padding: 28px; }
          .rh-card-avatar { width: 48px; height: 48px; }
          .rh-card-author-name { font-size: 1rem !important; letter-spacing: normal; }
          .rh-card-content { font-size: 0.95rem; }
        }
      `;
      document.head.appendChild(style);
    },

    fetchWithRetry: async function (url, options, retries = CONFIG.RETRY_ATTEMPTS) {
      let attempt = 0;
      while (attempt <= retries) {
        try {
          const response = await new Promise((resolve, reject) => {
            const timeoutId = setTimeout(() => reject(new Error('Request timeout')), CONFIG.TIMEOUT);

            fetch(url, {
              ...options,
              mode: 'cors',
              credentials: 'omit',
              headers: {
                'Accept': 'application/json',
                'Content-Type': 'application/json',
                ...options?.headers
              }
            })
              .then(res => {
                clearTimeout(timeoutId);
                if (!res.ok) {
                  const httpError = new Error(`HTTP ${res.status}: ${res.statusText}`); httpError.status = res.status; throw httpError;
                }
                return res.json();
              })
              .then(resolve)
              .catch(err => {
                clearTimeout(timeoutId);
                reject(err);
              });
          });
          return response;
        } catch (error) {
          // A 4xx (widget not found, deactivated) will not change on a retry.
          if (error && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429) throw error;
          attempt++;
          if (attempt > retries) {
            throw error;
          }
          await new Promise(resolve => setTimeout(resolve, CONFIG.RETRY_DELAY * Math.pow(2, attempt - 1))); // Exponential backoff
        }
      }
    },

    showError: function (container, error, config, retryCallback) {
      const themeColor = config.themeColor || '#007bff';
      container.style.setProperty('--rh-theme-color', themeColor);
      container.style.setProperty('--rh-theme-color-dark', this.darkenColor(themeColor, 15));
      container.style.setProperty('--rh-theme-color-light', this.lightenColor(themeColor, 80));


      container.innerHTML = `
        <div class="reviewhub-v2-error">
          <div class="reviewhub-v2-error-title">⚠️ Oops! Something went wrong.</div>
          <div class="reviewhub-v2-error-message">We couldn't load the reviews at the moment. Please try again later.</div>
          ${retryCallback ? '<button class="reviewhub-v2-retry-button">Try Again</button>' : ''}
          <!-- <div style="font-size: 0.7em; color: #aaa; margin-top: 10px;">Error: ${this.escapeHtml(error.message)}</div> -->
        </div>
      `;
      if (retryCallback) {
        const retryButton = container.querySelector('.reviewhub-v2-retry-button');
        if (retryButton) {
          retryButton.addEventListener('click', (e) => {
            e.preventDefault();
            retryCallback();
          });
        }
      }
    },

    darkenColor: function (color, percent) {
      let r, g, b, a;
      if (color.startsWith('#')) {
        const num = parseInt(color.slice(1), 16);
        r = (num >> 16) & 0xFF;
        g = (num >> 8) & 0xFF;
        b = num & 0xFF;
      } else if (color.startsWith('rgb')) { // rgb(r, g, b) or rgba(r, g, b, a)
        const parts = color.match(/[\d.]+/g).map(Number);
        [r, g, b, a] = parts;
      } else { return color; } // Can't parse

      const factor = 1 - (percent / 100);
      r = Math.max(0, Math.min(255, Math.round(r * factor)));
      g = Math.max(0, Math.min(255, Math.round(g * factor)));
      b = Math.max(0, Math.min(255, Math.round(b * factor)));

      if (a !== undefined) {
        return `rgba(${r}, ${g}, ${b}, ${a})`;
      }
      return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
    },

    lightenColor: function (color, percent) {
      let r, g, b, a;
      if (color.startsWith('#')) {
        const num = parseInt(color.slice(1), 16);
        r = (num >> 16) & 0xFF;
        g = (num >> 8) & 0xFF;
        b = num & 0xFF;
      } else if (color.startsWith('rgb')) {
        const parts = color.match(/[\d.]+/g).map(Number);
        [r, g, b, a] = parts;
      } else { return color; }

      const factor = percent / 100;
      r = Math.max(0, Math.min(255, Math.round(r + (255 - r) * factor)));
      g = Math.max(0, Math.min(255, Math.round(g + (255 - g) * factor)));
      b = Math.max(0, Math.min(255, Math.round(b + (255 - b) * factor)));

      if (a !== undefined) {
        return `rgba(${r}, ${g}, ${b}, ${a})`;
      }
      return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
    },

    // Pagination functions
    fetchReviewsWithPagination: async function (config, offset, limit) {
      const cacheKey = `${config.widgetId}-${offset}-${limit || 'default'}-${config.t || 'live'}${config.category ? '-' + config.category : ''}`;

      // Check cache first (only if not nocache)
      if (!config.nocache && this.reviewCache.has(cacheKey)) {
        
        return this.reviewCache.get(cacheKey);
      }

      const params = new URLSearchParams({
        offset: offset.toString(),
        layout: 'carousel'
      });

      if (limit) params.append('limit', limit.toString());
      if (config.nocache) params.append('nocache', 'true');
      if (config.t) params.append('t', config.t);
      // One service's reviews (plus general feedback). Absent: every review, as before.
      if (config.category) params.append('category', config.category);

      const apiUrl = `${CONFIG.API_DOMAIN}/api/public/widget-data/${config.widgetId}?${params.toString()}`;

      

      try {
        const data = await this.fetchWithRetry(apiUrl);
       

        if (data && data.reviews) {
          // Cache the result
          this.reviewCache.set(cacheKey, data);
          return data;
        } else {
          throw new Error('No reviews data received from API.');
        }
      } catch (error) {
        console.error(`Error fetching reviews with pagination:`, error);
        throw error;
      }
    },

    // New function to check if we need to fetch more reviews
    shouldFetchMoreReviews: function (widgetState, currentIndex, visibleSlides, totalReviews) {
      // Calculate how many slides are left before reaching the end of currently loaded reviews
      const loadedReviewsCount = widgetState.loadedReviews.length;
      const slidesLeft = loadedReviewsCount - (currentIndex + visibleSlides);

      // Fetch more reviews when we're 2 slides away from the end of loaded reviews
      // AND there are more reviews available in the database
      const hasMoreReviewsAvailable = loadedReviewsCount < totalReviews;

      return slidesLeft <= 2 && hasMoreReviewsAvailable;
    },

    // New function to fetch and append more reviews
    fetchAndAppendReviews: async function (container, config, widgetState) {
      try {
       

        // Calculate how many more reviews to fetch
        const fetchCount = CONFIG.CAROUSEL_SETTINGS.PAGINATION.LOAD_MORE_INCREMENT;
        const newOffset = widgetState.currentOffset;

      

        // Fetch new reviews
        const newData = await this.fetchReviewsWithPagination(config, newOffset, fetchCount);

        if (newData && newData.reviews && newData.reviews.length > 0) {
          // Deduplicate new reviews before adding them
          const deduplicatedNewReviews = this.deduplicateReviews(newData.reviews);

          // Update widget state - use deduplicated count for offset calculation
          widgetState.currentOffset = newOffset + deduplicatedNewReviews.length;
          widgetState.loadedReviews = [...widgetState.loadedReviews, ...deduplicatedNewReviews];

          // Update the carousel with new reviews
          this.updateCarouselWithNewReviews(container, config, widgetState, deduplicatedNewReviews);
          return true;
        } else {
          return false;
        }
      } catch (error) {
        console.error('Error auto-fetching more reviews:', error);
        return false;
      }
    },

    // New function to update carousel with new reviews
    updateCarouselWithNewReviews: function (container, config, widgetState, newReviews) {
      const carouselWrapper = container.querySelector('.rh-carousel-wrapper');
      if (!carouselWrapper) return;

      // A fetch still in flight when the visitor switched service belongs to a
      // carousel that is gone: its state object is no longer the one on record.
      const liveState = this.widgetStates.get(carouselWrapper.getAttribute('data-widget-instance-key') || carouselWrapper.getAttribute('data-widget-id'));
      if (liveState && liveState !== widgetState) return;

      const track = carouselWrapper.querySelector('.rh-carousel-track');
      if (!track) return;

      // Filter new reviews (already deduplicated in fetchAndAppendReviews)
      const filteredNewReviews = this.filterReviews(newReviews || [], widgetState.widgetSettings);

      // Create new slide elements for the new reviews
      const newSlides = filteredNewReviews.map((review, index) => {
        // Calculate the correct index - start from the current total slides count
        const currentSlidesCount = track.querySelectorAll('.rh-carousel-slide').length;
        const slideIndex = currentSlidesCount + index;
        return this.createReviewSlide(review, slideIndex, widgetState.widgetSettings);
      });

      // Append new slides to the track
      newSlides.forEach((slide) => {
        track.appendChild(slide);
      });
      this.syncReadMoreButtons(container);

      // Update the carousel logic to handle new slides
      this.updateCarouselAfterNewReviews(carouselWrapper, newSlides.length);
    },

    /**
     * Shows "Read More" only on reviews whose text the clamp actually cut. Whether
     * four lines hold the text depends on the card's width and the page's font,
     * so it is measured rather than guessed from the character count, and
     * measured again when the page resizes or its fonts finish loading.
     */
    syncReadMoreButtons: function (root) {
      (root || document).querySelectorAll('.rh-card-content').forEach((text) => {
        const button = text.parentElement ? text.parentElement.querySelector('.rh-read-more') : null;
        if (!button) return;
        button.classList.toggle('rh-hidden', text.scrollHeight <= text.clientHeight + 1);
      });
      this.watchReadMoreButtons();
    },

    watchReadMoreButtons: function () {
      if (this._readMoreWatched) return;
      this._readMoreWatched = true;
      let timer = null;
      const resync = () => {
        clearTimeout(timer);
        timer = setTimeout(() => this.syncReadMoreButtons(document), 150);
      };
      window.addEventListener('resize', resync);
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(resync);
    },

    // New function to create a review slide element
    createReviewSlide: function (review, index, widgetSettings) {
      const author = this.escapeHtml(review.author || 'Anonymous');
      const initials = this.escapeHtml(this.getInitials(review.author));
      const profilePicture = review.profilePicture;
      const date = this.formatDate(review.postedAt);
      const rating = parseFloat(review.rating) || 0;
      const stars = this.generateStars(rating);
      const content = this.escapeHtml(this.stripHtml(review.content || review.text || ''));
      const isVerified = true;

      // Detect individual review source
      const reviewSource = this.detectReviewSource(review, widgetSettings);
      const reviewPlatformLogo = this.getPlatformLogo(reviewSource);
      const reviewPlatformName = reviewSource === 'facebook' ? 'Facebook' : 'Google';

      // Generate rating display based on platform
      let ratingDisplay = '';
      if (widgetSettings.showRatings) {
        if (reviewSource === 'facebook') {
          ratingDisplay = this.generateRecommendationStatus(review);
        } else if (rating > 0) {
          ratingDisplay = `<div class="rh-card-rating">${stars}</div>`;
        }
      }

      const slideElement = document.createElement('div');
      slideElement.className = 'rh-carousel-slide';
      slideElement.setAttribute('data-index', index);
      slideElement.innerHTML = `
        <div class="rh-review-card new 1">
          <img src="${reviewPlatformLogo}" alt="${reviewPlatformName}" class="rh-google-logo-corner">
          <div class="rh-card-header">
            <div class="rh-card-avatar">
              ${profilePicture && widgetSettings.showProfilePictures ? `<span>${initials}</span>` : `<span>${initials}</span>`}
            </div>
            <div class="rh-card-author-details">
              <div class="rh-card-author-line">
                <p class="rh-card-author-name">${author}</p>
                ${isVerified ? '<span class="rh-verified-badge"><i class="rh-fas rh-fa-check-circle"></i></span>' : ''}
              </div>
              ${widgetSettings.showDates && date ? `
                <div class="rh-card-review-meta">
                  ${date}
                </div>` : ''}
            </div>
          </div>
          ${ratingDisplay}
          <div class="rh-card-content-wrapper">
              <p class="rh-card-content">${content}</p>
              <button class="rh-read-more${content.length > 120 ? '' : ' rh-hidden'}" data-review-index="${index}">Read More</button> 
          </div>
        </div>
      `;

      return slideElement;
    },

    // New function to update carousel after adding new reviews
    updateCarouselAfterNewReviews: function (carouselWrapper, newSlidesCount) {
      // Re-initialize carousel logic with updated slides
      const track = carouselWrapper.querySelector('.rh-carousel-track');
      const slides = Array.from(track.querySelectorAll('.rh-carousel-slide'));

      // Update slide dimensions for new slides
      const trackContainer = carouselWrapper.querySelector('.rh-carousel-track-container');
      const slideWidth = trackContainer.clientWidth / this.calculateVisibleSlides(trackContainer.clientWidth);

      // Set width for new slides
      for (let i = slides.length - newSlidesCount; i < slides.length; i++) {
        slides[i].style.width = `${slideWidth}px`;
      }

      // Re-attach event listeners for new slides (only for the new slides)
      const newSlides = slides.slice(-newSlidesCount);
      newSlides.forEach(slide => {
        const readMoreBtn = slide.querySelector('.rh-read-more');
        if (readMoreBtn) {
          const reviewIndex = parseInt(readMoreBtn.getAttribute('data-review-index'));
          readMoreBtn.addEventListener('click', (e) => {
            e.preventDefault();
            // Get the review data from the widget state
            const widgetStateKey = carouselWrapper.getAttribute('data-widget-instance-key') || carouselWrapper.getAttribute('data-widget-id');
            const widgetState = this.widgetStates.get(widgetStateKey);
            if (widgetState && widgetState.loadedReviews[reviewIndex]) {
              this.showReviewModal(widgetState.loadedReviews[reviewIndex], { widgetSettings: widgetState.widgetSettings }, { widgetId: widgetState.widgetId });
            }
          });
        }
      });
    },

    // Helper function to calculate visible slides
    calculateVisibleSlides: function (containerWidth) {
      const screenWidth = containerWidth;
      let num = CONFIG.CAROUSEL_SETTINGS.DEFAULT_VISIBLE_CARDS.mobile;

      if (screenWidth >= CONFIG.CAROUSEL_SETTINGS.WIDE_SCREEN_BREAKPOINT) {
        num = CONFIG.CAROUSEL_SETTINGS.DEFAULT_VISIBLE_CARDS.wideScreen;
      } else if (screenWidth >= CONFIG.CAROUSEL_SETTINGS.DESKTOP_BREAKPOINT) {
        num = CONFIG.CAROUSEL_SETTINGS.DEFAULT_VISIBLE_CARDS.desktop;
      } else if (screenWidth >= CONFIG.CAROUSEL_SETTINGS.LAPTOP_BREAKPOINT) {
        num = CONFIG.CAROUSEL_SETTINGS.DEFAULT_VISIBLE_CARDS.laptop;
      } else if (screenWidth >= CONFIG.CAROUSEL_SETTINGS.TABLET_BREAKPOINT) {
        num = CONFIG.CAROUSEL_SETTINGS.DEFAULT_VISIBLE_CARDS.tablet;
      } else if (screenWidth >= CONFIG.CAROUSEL_SETTINGS.FOLDABLE_BREAKPOINT) {
        num = CONFIG.CAROUSEL_SETTINGS.DEFAULT_VISIBLE_CARDS.foldable;
      } else {
        num = CONFIG.CAROUSEL_SETTINGS.DEFAULT_VISIBLE_CARDS.mobile;
      }

      return Math.max(1, num);
    },

    filterReviews: function (reviews, widgetSettings) {
      if (!reviews || reviews.length === 0) return reviews;

      const originalCount = reviews.length;
      let filteredCount = 0;

      // Filter out reviews with empty, null, undefined, or whitespace-only content
      const filteredReviews = reviews.filter(review => {
        // Get the content from either content or text field
        const rawContent = review.content || review.text || '';

        // Check if content exists and is a string
        if (!rawContent || typeof rawContent !== 'string') {
          return false;
        }

        // Trim all types of whitespace (spaces, tabs, newlines, etc.)
        const content = rawContent.replace(/[\s\n\r\t\f\v\u00A0\u2000-\u200B\u2028\u2029\u3000]+/g, '').trim();

        // Check if content is meaningful (not empty, not just punctuation, and has reasonable length)
        const isMeaningfulContent = content.length > 2 && !/^[.,!?\-_]+$/.test(content);

        const isValid = isMeaningfulContent;

        if (!isValid) {
          filteredCount++;
        }

        return isValid;
      });

      return filteredReviews;
    },

    renderWidget: function (container, data, config) {
      const { widgetSettings, reviews, businessName, businessUrlLink, totalReviewCount } = data;

      // Deduplicate and filter reviews based on widget settings
      const deduplicatedReviews = this.deduplicateReviews(reviews || []);
      const filteredReviews = this.filterReviews(deduplicatedReviews, widgetSettings);

      // Detect platform from first review or widget settings
      const platformSource = filteredReviews.length > 0 ? this.detectReviewSource(filteredReviews[0], widgetSettings) : 'google';

      // Get appropriate theme color
      const userThemeColor = config.themeColor || widgetSettings.themeColor;
      const themeColor = this.getPlatformThemeColor(platformSource, userThemeColor);

      // Set default values for autoplay and loop if not provided
      const defaultWidgetSettings = {
        autoplay: true,
        autoplayDelay: 4000,
        loop: true,
        showProfilePictures: true,
        showRatings: true,
        showDates: true,
        ...widgetSettings // Override with actual settings if provided
      };

      container.style.setProperty('--rh-theme-color', themeColor);
      container.style.setProperty('--rh-theme-color-dark', this.darkenColor(themeColor, 15));
      container.style.setProperty('--rh-theme-color-light', this.lightenColor(themeColor, 90)); // For very light backgrounds or accents


      if (!filteredReviews || filteredReviews.length === 0) {
        // The service buttons still show, so the visitor can pick another service.
        container.innerHTML = this.renderCategoryFilter(data, config) + '<div class="reviewhub-v2-error"><div class="reviewhub-v2-error-title">No reviews to display.</div><div class="reviewhub-v2-error-message">Check back later or add some reviews!</div></div>';
        this.attachCategoryFilterListeners(container, config);
        return;
      }

      // For now, only carousel is being rebuilt. Add other layouts later.
      if (defaultWidgetSettings.layout === 'carousel' || config.layout === 'carousel' || !defaultWidgetSettings.layout) {
        // Update data object to use default settings and filtered reviews
        const updatedData = { ...data, widgetSettings: defaultWidgetSettings, reviews: filteredReviews };
        this.renderCarouselWidget(container, updatedData, config);
      } else {
        // Fallback or message for other layouts not yet implemented in V2
        container.innerHTML = `<div class="reviewhub-v2-error"><div class="reviewhub-v2-error-title">Layout "${defaultWidgetSettings.layout}" is not yet available in this version.</div></div>`;
      }
    },

    renderCarouselWidget: function (container, data, config) {
      const { reviews, widgetSettings, businessName, totalReviewCount } = data;

      // Deduplicate and filter out reviews with empty content or text
      const deduplicatedReviews = this.deduplicateReviews(reviews || []);
      const filteredReviews = this.filterReviews(deduplicatedReviews, widgetSettings);
      const carouselId = `rh-carousel-${config.widgetId}-${Date.now()}`;

      // Get or create widget state for pagination
      // How many reviews there are to page through. With a service chosen, that
      // is the service's count, so the carousel stops asking once it has them all.
      const knownTotal = (config.category && typeof data.totalFilteredReviewCount === 'number')
        ? data.totalFilteredReviewCount
        : ((typeof totalReviewCount === 'number' && totalReviewCount > 0) ? totalReviewCount : filteredReviews.length);

      const widgetStateKey = config._instanceId || `${config.widgetId}-${config.containerId || 'script'}`;
      if (!this.widgetStates.has(widgetStateKey)) {
       
        this.widgetStates.set(widgetStateKey, {
          widgetId: config.widgetId,
          loadedReviews: filteredReviews,
          currentOffset: filteredReviews.length,
          totalReviews: knownTotal,
          widgetSettings: widgetSettings,
          isFetching: false
        });
      }

      const widgetState = this.widgetStates.get(widgetStateKey);
      // Update widget state with latest deduplicated data
      widgetState.widgetId = config.widgetId;
      widgetState.loadedReviews = filteredReviews;
      widgetState.totalReviews = knownTotal;
      widgetState.widgetSettings = widgetSettings;
      const reviewsToShow = widgetState.loadedReviews;
      const totalReviews = widgetState.totalReviews;

      // Detect platform from first review or widget settings
      const platformSource = filteredReviews.length > 0 ? this.detectReviewSource(filteredReviews[0], widgetSettings) : 'google';
      const platformName = platformSource === 'facebook' ? 'Facebook' : 'Google';

      let reviewItemsHtml = reviewsToShow.map((review, index) => {
        const author = this.escapeHtml(review.author || 'Anonymous');
        const initials = this.escapeHtml(this.getInitials(review.author));
        const profilePicture = review.profilePicture;
        const date = this.formatDate(review.postedAt);
        const rating = parseFloat(review.rating) || 0;
        const stars = this.generateStars(rating);
        const content = this.escapeHtml(this.stripHtml(review.content || review.text || ''));
        const isVerified = true;

        // Detect individual review source
        const reviewSource = this.detectReviewSource(review, widgetSettings);
        const reviewPlatformLogo = this.getPlatformLogo(reviewSource);
        const reviewPlatformName = reviewSource === 'facebook' ? 'Facebook' : 'Google';

        // Generate rating display based on platform
        let ratingDisplay = '';
        if (widgetSettings.showRatings) {
          if (reviewSource === 'facebook') {
            ratingDisplay = this.generateRecommendationStatus(review);
          } else if (rating > 0) {
            ratingDisplay = `<div class="rh-card-rating">${stars}</div>`;
          }
        }

        return `
          <div class="rh-carousel-slide" data-index="${index}">
            <div class="rh-review-card">
              <img src="${reviewPlatformLogo}" alt="${reviewPlatformName}" class="rh-google-logo-corner">
              <div class="rh-card-header">
                <div class="rh-card-avatar">
                  ${profilePicture && widgetSettings.showProfilePictures ? `<span>${initials}</span>` : `<span>${initials}</span>`}
                </div>
                <div class="rh-card-author-details">
                  <div class="rh-card-author-line">
                    <p class="rh-card-author-name">${author}</p>
                    ${isVerified ? '<span class="rh-verified-badge"><i class="rh-fas rh-fa-check-circle"></i></span>' : ''}
                  </div>
                  ${widgetSettings.showDates && date ? `
                    <div class="rh-card-review-meta">
                      ${date}
                    </div>` : ''}
                </div>
              </div>
              ${ratingDisplay}
              <div class="rh-card-content-wrapper">
                  <p class="rh-card-content">${content}</p>
                  <button class="rh-read-more${content.length > 120 ? '' : ' rh-hidden'}" data-review-index="${index}">Read More</button> 
              </div>
            </div>
          </div>
        `;
      }).join('');

      const carouselHtml = `
        <div class="rh-carousel-wrapper" id="${carouselId}-wrapper" data-widget-id="${config.widgetId}" data-widget-instance-key="${widgetStateKey}">
          <div class="rh-carousel-track-container">
            <div class="rh-carousel-track">
              ${reviewItemsHtml}
            </div>
          </div>
          <button class="rh-carousel-arrow rh-prev" aria-label="Previous Review"><i class="rh-fas rh-fa-chevron-left"></i></button>
          <button class="rh-carousel-arrow rh-next" aria-label="Next Review"><i class="rh-fas rh-fa-chevron-right"></i></button>
          <ul class="rh-carousel-dots" id="${carouselId}-dots"></ul>
          
        </div>
      `;

      // Clear previous interaction listeners/timers for this instance before re-render
      this.cleanupInteractions(config._instanceId);
      container.innerHTML = this.renderCategoryFilter(data, config) + carouselHtml;
      this.syncReadMoreButtons(container);
      this.initCarouselLogic(carouselId, container, reviewsToShow, config, widgetSettings, widgetState);
      this.attachModalEventListeners(container, reviewsToShow, data, config);
      this.attachCategoryFilterListeners(container, config);
    },

    /**
     * The service buttons: "All", then one per service that has reviews, each
     * with its count. Only when the snippet asks for them (data-category-filter).
     * Reviews that name no service count under every button, so each number is
     * what the visitor sees after pressing it.
     */
    renderCategoryFilter: function (data, config) {
      if (!config.categoryFilter || config.categoryFilter === 'false') return '';
      const categories = Array.isArray(data.categories) ? data.categories : [];
      if (categories.length === 0) return '';
      if (!document.getElementById('rh-carousel-filter-styles')) {
        const style = document.createElement('style');
        style.id = 'rh-carousel-filter-styles';
        style.textContent = `
          .rh-carousel-filter { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 16px; }
          .rh-carousel-chip { appearance: none; border: 1px solid #E5E7EB; background: #fff; color: #374151; border-radius: 999px; padding: 6px 14px; font: inherit; font-size: 14px; line-height: 1.3; cursor: pointer; transition: background .15s, color .15s, border-color .15s; }
          .rh-carousel-chip:hover { border-color: #D1D5DB; background: #F9FAFB; }
          .rh-carousel-chip-count { margin-left: 6px; font-size: 12px; color: #6B7280; }
          .rh-carousel-chip.is-active { background: var(--rh-theme-color, #007bff); border-color: var(--rh-theme-color, #007bff); color: #fff; }
          .rh-carousel-chip.is-active:hover { background: var(--rh-theme-color-dark, #0062cc); }
          .rh-carousel-chip.is-active .rh-carousel-chip-count { color: rgba(255,255,255,.85); }
        `;
        document.head.appendChild(style);
      }
      const current = config.category || '';
      const chip = (key, label, count) => {
        const active = current === key;
        const n = typeof count === 'number' ? `<span class="rh-carousel-chip-count">${count}</span>` : '';
        return `<button type="button" class="rh-carousel-chip${active ? ' is-active' : ''}" data-category="${this.escapeHtml(key)}" aria-pressed="${active}">${this.escapeHtml(label)}${n}</button>`;
      };
      const allCount = typeof data.allCount === 'number' ? data.allCount : data.totalFilteredReviewCount;
      return `
        <div class="rh-carousel-filter" role="group" aria-label="Filter reviews by service">
          ${chip('', 'All', allCount)}
          ${categories.map((c) => chip(c.key, c.label, c.count)).join('')}
        </div>
      `;
    },

    markActiveCategory: function (bar, category) {
      const current = category || '';
      bar.querySelectorAll('.rh-carousel-chip').forEach((chip) => {
        const active = (chip.getAttribute('data-category') || '') === current;
        chip.classList.toggle('is-active', active);
        chip.setAttribute('aria-pressed', String(active));
      });
    },

    attachCategoryFilterListeners: function (container, config) {
      const bar = container.querySelector('.rh-carousel-filter');
      if (!bar) return;
      bar.addEventListener('click', (event) => {
        const chip = event.target.closest('.rh-carousel-chip');
        if (!chip || !bar.contains(chip)) return;
        const key = chip.getAttribute('data-category') || undefined;
        if ((config.category || '') === (key || '')) return;
        config.category = key;
        // Tear the old carousel down: its autoplay timer and drag/resize listeners,
        // its loaded slides, and the "already initialised" mark, then build it
        // again in the same box for the chosen service.
        this.cleanupInteractions(config._instanceId);
        this.widgetStates.delete(config._instanceId || `${config.widgetId}-${config.containerId || 'script'}`);
        if (this._initializedWidgets) this._initializedWidgets.delete(config._instanceId);
        this.initWidget(config);
      });
    },

    initCarouselLogic: function (carouselId, containerElem, reviews, globalConfig, widgetSettings, widgetState) {
      const wrapper = containerElem.querySelector(`#${carouselId}-wrapper`);
      const trackContainer = wrapper.querySelector('.rh-carousel-track-container');
      const track = wrapper.querySelector('.rh-carousel-track');
      const slides = Array.from(track.querySelectorAll('.rh-carousel-slide'));
      const prevBtn = wrapper.querySelector('.rh-carousel-arrow.rh-prev');
      const nextBtn = wrapper.querySelector('.rh-carousel-arrow.rh-next');
      const dotsContainer = wrapper.querySelector(`#${carouselId}-dots`);

      if (!slides.length) return;

      let currentIndex = 0;
      let visibleSlides = 1; // Default to 1, will be calculated
      let slideWidth = 0;
      let isDragging = false,
        isPointerDown = false,
        startPos = 0,
        currentTranslate = 0,
        prevTranslate = 0,
        animationID;
      let totalDots = 0;
      let dragThreshold = 50; // Minimum pixels to drag to change slide
      let dragStartThreshold = 10; // Minimum pixels to move before considering it a drag

      const calculateVisibleSlides = (containerWidth) => {
        const screenWidth = containerWidth;
        let num = CONFIG.CAROUSEL_SETTINGS.DEFAULT_VISIBLE_CARDS.mobile; // Default fallback

        // Determine breakpoint and corresponding visible cards
        if (screenWidth >= CONFIG.CAROUSEL_SETTINGS.WIDE_SCREEN_BREAKPOINT) {
          num = CONFIG.CAROUSEL_SETTINGS.DEFAULT_VISIBLE_CARDS.wideScreen;
        } else if (screenWidth >= CONFIG.CAROUSEL_SETTINGS.DESKTOP_BREAKPOINT) {
          num = CONFIG.CAROUSEL_SETTINGS.DEFAULT_VISIBLE_CARDS.desktop;
        } else if (screenWidth >= CONFIG.CAROUSEL_SETTINGS.LAPTOP_BREAKPOINT) {
          num = CONFIG.CAROUSEL_SETTINGS.DEFAULT_VISIBLE_CARDS.laptop;
        } else if (screenWidth >= CONFIG.CAROUSEL_SETTINGS.TABLET_BREAKPOINT) {
          num = CONFIG.CAROUSEL_SETTINGS.DEFAULT_VISIBLE_CARDS.tablet;
        } else if (screenWidth >= CONFIG.CAROUSEL_SETTINGS.FOLDABLE_BREAKPOINT) {
          num = CONFIG.CAROUSEL_SETTINGS.DEFAULT_VISIBLE_CARDS.foldable;
        } else {
          num = CONFIG.CAROUSEL_SETTINGS.DEFAULT_VISIBLE_CARDS.mobile;
        }

        // Allow override from widget settings based on current breakpoint
        if (screenWidth >= CONFIG.CAROUSEL_SETTINGS.DESKTOP_BREAKPOINT && widgetSettings.cardsToShowDesktop) {
          num = widgetSettings.cardsToShowDesktop;
        } else if (screenWidth >= CONFIG.CAROUSEL_SETTINGS.TABLET_BREAKPOINT && screenWidth < CONFIG.CAROUSEL_SETTINGS.LAPTOP_BREAKPOINT && widgetSettings.cardsToShowTablet) {
          num = widgetSettings.cardsToShowTablet;
        } else if (screenWidth >= CONFIG.CAROUSEL_SETTINGS.FOLDABLE_BREAKPOINT && screenWidth < CONFIG.CAROUSEL_SETTINGS.TABLET_BREAKPOINT && widgetSettings.cardsToShowFoldable) {
          num = widgetSettings.cardsToShowFoldable;
        } else if (screenWidth < CONFIG.CAROUSEL_SETTINGS.FOLDABLE_BREAKPOINT && widgetSettings.cardsToShowMobile) {
          num = widgetSettings.cardsToShowMobile;
        }

        // Ensure we don't show more cards than available reviews
        const maxPossible = Math.min(parseInt(num, 10), slides.length);
        return Math.max(1, maxPossible);
      };

      const setSlideDimensions = () => {
        const trackContainerClientWidth = trackContainer.clientWidth;
        visibleSlides = calculateVisibleSlides(trackContainerClientWidth);

        // For single slide movement, each slide takes the full container width divided by visible slides
        slideWidth = trackContainerClientWidth / visibleSlides;

        slides.forEach(slide => {
          slide.style.width = `${slideWidth}px`;
        });

        adjustCardHeights();
        updateCarouselPosition(false); // No animation on resize/init
        setupDots();
        updateArrowStates(); // Update arrows after dimensions are set
      };

      const adjustCardHeights = () => {
        if (!slides.length || !visibleSlides) return;
        let relevantSlides = [];
        // Get the slides that are currently visible
        for (let i = 0; i < visibleSlides; i++) {
          const slideIndex = currentIndex + i;
          if (slideIndex < slides.length && slideIndex >= 0) {
            relevantSlides.push(slides[slideIndex]);
          }
        }

        if (!relevantSlides.length) return;

        // Reset heights for relevant slides only before recalculating
        relevantSlides.forEach(slide => {
          const card = slide.querySelector('.rh-review-card');
          if (card) card.style.minHeight = 'auto';
        });

        let maxHeight = 0;
        relevantSlides.forEach(slide => {
          const card = slide.querySelector('.rh-review-card');
          if (card) maxHeight = Math.max(maxHeight, card.offsetHeight);
        });

        if (maxHeight > 0) {
          relevantSlides.forEach(slide => {
            const card = slide.querySelector('.rh-review-card');
            if (card) card.style.minHeight = `${maxHeight}px`;
          });
        }
      };

      const setupDots = () => {
        if (!dotsContainer) return;

        // Always show exactly 3 dots for navigation
        const totalReviews = slides.length;
        dotsContainer.innerHTML = '';

        if (totalReviews <= 1) {
          dotsContainer.style.display = 'none';
          return;
        }
        dotsContainer.style.display = 'flex';

        // Create exactly 3 dots: previous, current, next
        for (let i = 0; i < 3; i++) {
          const li = document.createElement('li');
          const button = document.createElement('button');
          let label = '';
          if (i === 0) label = 'Previous review';
          else if (i === 1) label = 'Current review';
          else label = 'Next review';

          button.setAttribute('aria-label', label);
          button.setAttribute('data-dot-position', i); // 0=left, 1=center, 2=right
          button.addEventListener('click', handleDotClick);
          li.appendChild(button);
          dotsContainer.appendChild(li);
        }
        updateDots();
      };

      const handleDotClick = (event) => {
        const clickedPosition = parseInt(event.target.getAttribute('data-dot-position'));

        if (clickedPosition === 0) {
          // Clicked left dot - move to previous review
          changeSlide(-1);
        } else if (clickedPosition === 2) {
          // Clicked right dot - move to next review  
          changeSlide(1);
        }
        // Center dot (position 1) does nothing as it's already active

        stopAutoPlay();
        setTimeout(startAutoPlay, (widgetSettings.autoplayDelay || 5000) * 1.5);
      };

      const updateDots = () => {
        if (!dotsContainer) return;

        const dots = Array.from(dotsContainer.children);
        const totalReviews = slides.length;

        if (dots.length !== 3) return;

        dots.forEach((li, position) => {
          const button = li.querySelector('button');
          button.classList.remove('rh-active', 'rh-near-active', 'rh-far');

          if (position === 1) {
            // Center dot is always active
            button.classList.add('rh-active');
          } else {
            // Left and right dots are clickable
            button.classList.add('rh-near-active');
          }

          // With infinite loop, all dots are always enabled
          li.style.opacity = (position === 1) ? '1' : '0.7';
          li.style.pointerEvents = 'auto';
        });
      };

      const updateCarouselPosition = (animate = true) => {
        track.style.transition = animate ? `transform 0.45s cubic-bezier(0.65, 0, 0.35, 1)` : 'none';

        // Ensure currentIndex is within valid bounds, especially for non-looping
        if (!widgetSettings.loop) {
          currentIndex = Math.max(0, Math.min(currentIndex, slides.length - visibleSlides));
        }
        // For looping, currentIndex can exceed bounds temporarily before snapping back.

        const newTranslate = -currentIndex * slideWidth;
        track.style.transform = `translateX(${newTranslate}px)`;
        currentTranslate = newTranslate;

        updateArrowStates();
        updateDots();

        // Adjust heights after transition for accuracy, or before if no animation.
        // Need to make sure adjustCardHeights refers to the correct set of slides after potential index change.
        const callAdjustHeights = () => {
          // We need to calculate heights based on the slides that WILL be visible at the new currentIndex
          let relevantSlidesForHeight = [];
          for (let i = 0; i < visibleSlides; i++) {
            let slideIndexForHeightCalc = (currentIndex + i) % slides.length; // Basic loop for indices
            if (!widgetSettings.loop) {
              slideIndexForHeightCalc = Math.min(slides.length - 1, currentIndex + i);
            }
            if (slides[slideIndexForHeightCalc]) {
              relevantSlidesForHeight.push(slides[slideIndexForHeightCalc]);
            }
          }

          // Reset first
          slides.forEach(s => { const c = s.querySelector('.rh-review-card'); if (c) c.style.minHeight = 'auto'; });

          let maxHeight = 0;
          relevantSlidesForHeight.forEach(s => {
            const card = s.querySelector('.rh-review-card');
            if (card) maxHeight = Math.max(maxHeight, card.offsetHeight);
          });
          if (maxHeight > 0) {
            relevantSlidesForHeight.forEach(s => {
              const card = s.querySelector('.rh-review-card');
              if (card) card.style.minHeight = `${maxHeight}px`;
            });
          }
        };

        if (animate) {
          setTimeout(callAdjustHeights, 450); // Match transition
        } else {
          callAdjustHeights();
        }
      };

      const updateArrowStates = () => {
        if (!prevBtn || !nextBtn) return;
        const totalReviews = reviews.length;

        // Arrows are hidden if there are not enough reviews to scroll
        if (totalReviews <= visibleSlides) {
          prevBtn.style.display = 'none';
          nextBtn.style.display = 'none';
          return;
        } else {
          prevBtn.style.display = 'flex';
          nextBtn.style.display = 'flex';
        }

        // Update arrow states based on current position
        prevBtn.classList.remove('rh-disabled');
        nextBtn.classList.remove('rh-disabled');

        // Disable prev button when on first slide
        if (currentIndex <= 0) {
          prevBtn.classList.add('rh-disabled');
        }

        // Next button is never disabled since we allow wrap from last to first
      };

      const changeSlide = async (direction) => {
        // Handle wrapping logic
        let newIndex = currentIndex + direction;
        let shouldSnapInstantly = false;

        // Handle bounds and wrapping
        if (direction > 0) {
          // Moving right/forward
          if (newIndex > slides.length - visibleSlides) {
            newIndex = 0; // Wrap to beginning when going right from last
            shouldSnapInstantly = false;
          }
        } else {
          // Moving left/backward  
          if (newIndex < 0) {
            // Don't wrap when going left from first slide - just stay at 0
            newIndex = 0;
            return; // Exit early, don't animate
          }
        }

        currentIndex = newIndex;

        // Use instant transition for wrapping, smooth transition for normal movement
        if (shouldSnapInstantly) {
          track.style.transition = 'none';
          track.style.transform = `translateX(${-currentIndex * slideWidth}px)`;

          // Force reflow to ensure the instant transition is applied
          track.offsetHeight;

          // Re-enable transitions for future movements
          setTimeout(() => {
            track.style.transition = 'transform 0.45s cubic-bezier(0.65, 0, 0.35, 1)';
          }, 10);
        } else {
          // Normal smooth transition
          track.style.transition = 'transform 0.45s cubic-bezier(0.65, 0, 0.35, 1)';
          track.style.transform = `translateX(${-currentIndex * slideWidth}px)`;
        }

        updateDots();
        updateArrowStates();

        // Adjust heights after slide change
        setTimeout(adjustCardHeights, shouldSnapInstantly ? 50 : 450);

        // Check if we need to fetch more reviews
        if (widgetState && !widgetState.isFetching) {
         
          const shouldFetch = window.ReviewHubV2.shouldFetchMoreReviews(
            widgetState,
            currentIndex,
            visibleSlides,
            widgetState.totalReviews
          );

          if (shouldFetch) {
           
            widgetState.isFetching = true;
            const success = await window.ReviewHubV2.fetchAndAppendReviews(
              containerElem,
              globalConfig,
              widgetState
            );
            widgetState.isFetching = false;

            if (success) {
           
              // Update slides array after new reviews are added
              const updatedSlides = Array.from(track.querySelectorAll('.rh-carousel-slide'));
              slides.length = 0;
              slides.push(...updatedSlides);
            } else {
              
            }
          }
        }
      };

      prevBtn.addEventListener('click', () => {
        changeSlide(-1);
        stopAutoPlay();
        setTimeout(startAutoPlay, (widgetSettings.autoplayDelay || 5000) * 1.5);
      });
      nextBtn.addEventListener('click', () => {
        changeSlide(1);
        stopAutoPlay();
        setTimeout(startAutoPlay, (widgetSettings.autoplayDelay || 5000) * 1.5);
      });

      // Touch/Drag functionality with improved click detection
      const getPositionX = (event) => event.type.includes('mouse') ? event.pageX : event.touches[0].clientX;

      const touchStart = (event) => {
        isPointerDown = true;
        isDragging = false; // Don't set dragging immediately
        startPos = getPositionX(event);
        prevTranslate = -currentIndex * slideWidth;
        track.style.transition = 'none';
        stopAutoPlay();
      };

      const touchMove = (event) => {
        if (!isPointerDown) return;

        const currentPosition = getPositionX(event);
        const deltaX = currentPosition - startPos;

        // Only start dragging if we've moved beyond the threshold
        if (!isDragging && Math.abs(deltaX) > dragStartThreshold) {
          isDragging = true;
          track.classList.add('rh-dragging');
          animationID = requestAnimationFrame(dragAnimation);

          // Prevent default behavior only when we're actually dragging
          if (event.cancelable) {
            event.preventDefault();
          }
        }

        if (isDragging) {
          let newTranslate = prevTranslate + deltaX;

          // Apply boundary constraints with elastic resistance
          const minTranslate = -(slides.length - visibleSlides) * slideWidth;
          const maxTranslate = 0;

          // Add resistance when dragging beyond boundaries
          if (newTranslate > maxTranslate) {
            // Dragging right from first slide - add resistance
            const excess = newTranslate - maxTranslate;
            newTranslate = maxTranslate + (excess * 0.3); // 30% resistance
          } else if (newTranslate < minTranslate) {
            // Dragging left from last slide - add resistance  
            const excess = minTranslate - newTranslate;
            newTranslate = minTranslate - (excess * 0.3); // 30% resistance
          }

          currentTranslate = newTranslate;
        }
      };

      function dragAnimation() {
        if (isDragging) {
          track.style.transform = `translateX(${currentTranslate}px)`;
          requestAnimationFrame(dragAnimation);
        }
      }

      const touchEnd = (event) => {
        if (!isPointerDown) return;

        isPointerDown = false;

        if (isDragging) {
          isDragging = false;
          track.classList.remove('rh-dragging');
          cancelAnimationFrame(animationID);

          const movedBy = currentTranslate - prevTranslate;
          const minTranslate = -(slides.length - visibleSlides) * slideWidth;
          const maxTranslate = 0;

          // Check if we're outside boundaries and need to snap back
          if (currentTranslate > maxTranslate) {
            // Beyond right boundary (first slide) - snap back to first slide
            currentIndex = 0;
            updateCarouselPosition(true);
          } else if (currentTranslate < minTranslate) {
            // Beyond left boundary (last slide) - snap back to last possible position  
            currentIndex = slides.length - visibleSlides;
            updateCarouselPosition(true);
          } else {
            // Within boundaries - check if movement threshold was met for slide change
            let direction = 0;
            if (movedBy < -dragThreshold) direction = 1; // Swiped left
            if (movedBy > dragThreshold) direction = -1; // Swiped right

            if (direction !== 0) {
              changeSlide(direction);
            } else {
              // Not moved enough - snap back to current slide
              updateCarouselPosition(true);
            }
          }

          // Prevent click events from firing after drag
          track.style.pointerEvents = 'none';
          setTimeout(() => {
            track.style.pointerEvents = 'auto';
          }, 100);
        } else {
          // If we didn't drag, restore transition for smooth snapping
          track.style.transition = 'transform 0.45s cubic-bezier(0.65, 0, 0.35, 1)';
        }

        setTimeout(startAutoPlay, (widgetSettings.autoplayDelay || 5000) * 1.5);
      };

      const onMouseLeave = (e) => {
        // Only end drag if mouse leaves the document entirely
        if (e.target === document.documentElement) {
          touchEnd(e);
        }
      };

      const onResize = () => {
        stopAutoPlay();
        setSlideDimensions();
        // updateCarouselPosition(false) is called within setSlideDimensions
        startAutoPlay();
      };

      track.addEventListener('mousedown', touchStart);
      track.addEventListener('touchstart', touchStart, { passive: true });

      document.addEventListener('mousemove', touchMove); // Listen on document for wider drag area
      document.addEventListener('touchmove', touchMove, { passive: false }); // Need to be able to preventDefault

      document.addEventListener('mouseup', touchEnd);
      document.addEventListener('touchend', touchEnd);
      document.addEventListener('mouseleave', onMouseLeave);

      // Prevent context menu on long press for mobile
      track.addEventListener('contextmenu', (e) => {
        if (isDragging) {
          e.preventDefault();
        }
      });

      // Prevent text selection during drag
      track.addEventListener('selectstart', (e) => {
        if (isDragging) {
          e.preventDefault();
        }
      });

      let autoPlayInterval;
      const startAutoPlay = () => {
        // Check if autoplay is enabled
        if (!(widgetSettings.autoplay === true || String(widgetSettings.autoplay) === 'true')) {
          return;
        }
        // Don't autoplay if there's only one review
        if (reviews.length <= 1) {
          return;
        }

        const delay = parseInt(widgetSettings.autoplayDelay, 10) || 5000;
        clearInterval(autoPlayInterval);
        autoPlayInterval = setInterval(() => {
          changeSlide(1); // Always move to next with infinite loop
        }, delay);
      };

      const stopAutoPlay = () => clearInterval(autoPlayInterval);

      wrapper.addEventListener('mouseenter', stopAutoPlay);
      wrapper.addEventListener('mouseleave', startAutoPlay);
      window.addEventListener('resize', onResize);

      // Register cleanup to prevent listener/timer leaks across re-renders
      if (globalConfig && globalConfig._instanceId) {
        this.interactionCleanups.set(globalConfig._instanceId, () => {
          clearInterval(autoPlayInterval);
          track.removeEventListener('mousedown', touchStart);
          track.removeEventListener('touchstart', touchStart);
          document.removeEventListener('mousemove', touchMove);
          document.removeEventListener('touchmove', touchMove);
          document.removeEventListener('mouseup', touchEnd);
          document.removeEventListener('touchend', touchEnd);
          document.removeEventListener('mouseleave', onMouseLeave);
          wrapper.removeEventListener('mouseenter', stopAutoPlay);
          wrapper.removeEventListener('mouseleave', startAutoPlay);
          window.removeEventListener('resize', onResize);
        });
      }

      // Initial setup call
      setSlideDimensions();
      startAutoPlay();
    },

    attachModalEventListeners: function (container, reviews, allData, config) {
      container.querySelectorAll('.rh-read-more').forEach(button => {
        button.addEventListener('click', (e) => {
          e.preventDefault();
          const reviewIndex = parseInt(button.getAttribute('data-review-index'));
          if (!isNaN(reviewIndex) && reviews[reviewIndex]) {
            this.showReviewModal(reviews[reviewIndex], allData, config);
          }
        });
      });
    },



    showReviewModal: function (review, allData, config) {
      if (document.querySelector('.rh-modal-overlay')) return;

      const { widgetSettings } = allData;
      const globalConfig = config;

      const author = this.escapeHtml(review.author || 'Anonymous');
      const initials = this.escapeHtml(this.getInitials(review.author));
      const profilePicture = review.profilePicture;
      const date = this.formatDate(review.postedAt);
      const rating = parseFloat(review.rating) || 0;
      const stars = this.generateStars(rating);
      const content = this.escapeHtml(this.stripHtml(review.content || review.text || ''));
      const displayContent = content.replace(/\n/g, '<br>');
      const source = this.detectReviewSource(review, widgetSettings);
      const platformName = source === 'facebook' ? 'Facebook' : 'Google';
      const isVerified = true;

      const modalOverlay = document.createElement('div');
      modalOverlay.className = 'rh-modal-overlay';

      const showAvatarsSetting = widgetSettings.showProfilePictures !== undefined ? widgetSettings.showProfilePictures : globalConfig.showProfilePictures;
      const showDatesSetting = widgetSettings.showDates !== undefined ? widgetSettings.showDates : globalConfig.showDates;
      const showRatingsSetting = widgetSettings.showRatings !== undefined ? widgetSettings.showRatings : globalConfig.showRatings;

      // Generate rating display for modal based on platform
      let modalRatingDisplay = '';
      if (showRatingsSetting) {
        if (source === 'facebook') {
          modalRatingDisplay = this.generateRecommendationStatus(review);
        } else if (rating > 0) {
          modalRatingDisplay = `<div class="rh-modal-rating">${stars}</div>`;
        }
      }

      const modalHTML = `
            <div class="rh-modal">
                <button class="rh-modal-close" aria-label="Close modal">&times;</button>
                <div class="rh-modal-header">
                    <div class="rh-modal-avatar">
                        ${profilePicture && showAvatarsSetting ? `<span>${initials}</span>` : `<span>${initials}</span>`}
                    </div>
                    <div class="rh-modal-author-details">
                        <div class="rh-modal-author-line">
                            <p class="rh-modal-author-name">${author}</p>
                            ${isVerified ? '<span class="rh-modal-verified-badge"><i class="rh-fas rh-fa-check-circle"></i></span>' : ''}
                        </div>
                         ${showDatesSetting && date ? `
                           <p class="rh-modal-review-meta">
                             ${date}
                           </p>` : ''}
                         ${modalRatingDisplay}
                    </div>
                </div>
                <div class="rh-modal-content">
                    ${displayContent}
                </div>
            </div>
        `;
      modalOverlay.innerHTML = modalHTML;
      document.body.appendChild(modalOverlay);
      document.body.style.overflow = 'hidden'; // Prevent background scroll

      // Trigger transition
      setTimeout(() => modalOverlay.classList.add('rh-visible'), 10);

      const closeModal = () => {
        modalOverlay.classList.remove('rh-visible');
        setTimeout(() => {
          document.body.removeChild(modalOverlay);
          document.body.style.overflow = '';
        }, 300); // Match transition duration
        document.removeEventListener('keydown', handleEscape);
      };

      modalOverlay.querySelector('.rh-modal-close').addEventListener('click', closeModal);
      modalOverlay.addEventListener('click', (e) => {
        if (e.target === modalOverlay) { // Click on overlay itself
          closeModal();
        }
      });

      const handleEscape = (e) => {
        if (e.key === 'Escape') closeModal();
      };
      document.addEventListener('keydown', handleEscape);
    },

    // data-shadow="off" on the embed snippet (or shadow: false in ReviewHub.create)
    // takes the widget's background shadows away. Anything else leaves them as they were.
    applyShadowSetting: function (container, value) {
      if (/^(off|false|none|no|0)$/i.test(String(value == null ? '' : value).trim())) {
        container.setAttribute('data-rh-shadow', 'off');
      } else {
        container.removeAttribute('data-rh-shadow');
      }
    },

    initWidget: async function (userConfig) {
      let container;
      // Merge userConfig with defaults if necessary, or create a final config object
      const config = {
        widgetId: null,
        containerId: null,
        themeColor: '#007bff',
        layout: 'carousel', // Default to carousel for V2 for now
        ...userConfig
      };

      // Prevent duplicate initializations - create a unique identifier for this widget instance.
      // A reload in place (the visitor chose a service) keeps the instance it had.
      const widgetInstanceId = (config._container && config._instanceId) ? config._instanceId : (config.containerId ?
        `${config.widgetId}-${config.containerId}` :
        `${config.widgetId}-script-${config._scriptTag ? Array.from(document.scripts).indexOf(config._scriptTag) : Date.now()}`);
      config._instanceId = widgetInstanceId;

      // Check if this widget instance has already been initialized
      this._initializedWidgets = this._initializedWidgets || new Set();
      if (this._initializedWidgets.has(widgetInstanceId)) {
        console.warn(`[Widget V2] Widget ${widgetInstanceId} already initialized, skipping duplicate initialization`);
        return;
      }
      this._initializedWidgets.add(widgetInstanceId);
      
      this.injectStyles();

      if (config._container) {
        // A reload in place (the visitor chose a service): the same box, not a new one.
        container = config._container;
      } else if (config.containerId) {
        container = document.getElementById(config.containerId);
        if (!container) {
          // Remove from initialized set since we failed
          this._initializedWidgets.delete(widgetInstanceId);
          return; // Don't create fallback containers when containerId is explicitly specified
        }
      } else if (config._scriptTag) { // If initialized from script tag without explicit container
        container = document.createElement('div');
        config._scriptTag.parentNode.insertBefore(container, config._scriptTag.nextSibling);
      } else {
        // Remove from initialized set since we failed
        this._initializedWidgets.delete(widgetInstanceId);
        return; // Cannot proceed without a container
      }

      // Add a data attribute to mark this container as initialized
      container.setAttribute('data-reviewhub-widget-id', config.widgetId);
      container.setAttribute('data-reviewhub-instance-id', widgetInstanceId);

      container.className = 'reviewhub-v2-widget-container'; // Base class for all widgets
      this.applyShadowSetting(container, config.shadow);
      config._container = container;
      const loadingHtml = `
        <div class="reviewhub-v2-loading">
          <div class="reviewhub-v2-spinner"></div>
          <div>Loading reviews...</div>
        </div>
      `;
      // On a reload the service buttons stay where they are, with the chosen one
      // highlighted, and only the carousel below them shows the spinner.
      const filterBar = container.querySelector('.rh-carousel-filter');
      if (filterBar) {
        this.markActiveCategory(filterBar, config.category);
        Array.from(container.children).forEach((child) => { if (child !== filterBar) child.remove(); });
        container.insertAdjacentHTML('beforeend', loadingHtml);
      } else {
        container.innerHTML = loadingHtml;
      }
      // Set theme color variables on the container early for spinner
      container.style.setProperty('--rh-theme-color', config.themeColor);
      container.style.setProperty('--rh-theme-color-dark', this.darkenColor(config.themeColor, 15));
      container.style.setProperty('--rh-theme-color-light', this.lightenColor(config.themeColor, 90));

      if (!config.widgetId) {
        this.showError(container, new Error('Widget ID is missing.'), config, null);
        return;
      }

      const retryLoad = () => {
        // Clear container and re-init. Be careful of infinite loops if API always fails.
        container.innerHTML = ''; // Clear previous error/loading
        // Remove from initialized set to allow retry
        this._initializedWidgets.delete(widgetInstanceId);
        this.initWidget(config);
      };

      try {
        // Use pagination for initial load
        let data;
        const widgetId = config.widgetId;

        // Check for pre-fetched data from widget.js
        // The loader's pre-fetched copy is unfiltered, so a widget pinned to one
        // service fetches its own.
        if (!config.category && window.ReviewHubMain && window.ReviewHubMain.dataCache && window.ReviewHubMain.dataCache.has(widgetId)) {
          try {
           
            data = await window.ReviewHubMain.dataCache.get(widgetId);
          } catch (e) {
            console.warn(`[ReviewHubV2] Pre-fetch lookup failed for ${widgetId}, falling back...`);
          }
        }

        if (!data) {
         
          data = await this.fetchReviewsWithPagination(config, 0, CONFIG.CAROUSEL_SETTINGS.PAGINATION.INITIAL_REVIEW_COUNT);
        }
        if (data && data.reviews) {
          // Ensure widgetSettings exists, even if empty, to avoid errors
          data.widgetSettings = data.widgetSettings || {};
          // Merge script tag data-attributes into widgetSettings if they exist and are not already set by API
          // This allows overriding API settings via script tag attributes.
          if (config.cardsToShowDesktop) data.widgetSettings.cardsToShowDesktop = parseInt(config.cardsToShowDesktop, 10);
          if (config.cardsToShowTablet) data.widgetSettings.cardsToShowTablet = parseInt(config.cardsToShowTablet, 10);
          if (config.cardsToShowFoldable) data.widgetSettings.cardsToShowFoldable = parseInt(config.cardsToShowFoldable, 10);
          if (config.cardsToShowMobile) data.widgetSettings.cardsToShowMobile = parseInt(config.cardsToShowMobile, 10);
          if (config.autoplay !== undefined) data.widgetSettings.autoplay = config.autoplay === 'true' || config.autoplay === true;
          if (config.autoplayDelay) data.widgetSettings.autoplayDelay = parseInt(config.autoplayDelay, 10);
          if (config.loop !== undefined) data.widgetSettings.loop = config.loop === 'true' || config.loop === true;
          if (config.showRatings !== undefined) data.widgetSettings.showRatings = config.showRatings === 'true' || config.showRatings === true;
          if (config.showDates !== undefined) data.widgetSettings.showDates = config.showDates === 'true' || config.showDates === true;
          if (config.showProfilePictures !== undefined) data.widgetSettings.showProfilePictures = config.showProfilePictures === 'true' || config.showProfilePictures === true;

          this.renderWidget(container, data, config);
        } else {
          throw new Error('No reviews data received from API.');
        }
      } catch (error) {
        this.showError(container, error, config, retryLoad);
        this.cleanupInteractions(widgetInstanceId);
      }
    },

    // Public init method
    init: function (userConfig) {
      // Handle string shorthand for widgetId
      const config = typeof userConfig === 'string' ? { widgetId: userConfig } : userConfig;

      // Add some basic validation
      if (!config || !config.widgetId) {
        return;
      }

      // If script is still loading, defer initialization
      if (document.readyState === 'loading') {
        window.ReviewHubV2._pendingInitializations = window.ReviewHubV2._pendingInitializations || [];
        window.ReviewHubV2._pendingInitializations.push(config);
      } else {
        this.initWidget(config);
      }
    }
  };

  // Auto-initialize widgets from script tags
  function initializeWidgetsFromScripts() {
    // Prevent multiple executions
    if (window.ReviewHubV2._autoInitialized) {
      return;
    }
    window.ReviewHubV2._autoInitialized = true;

    const scriptTags = document.querySelectorAll('script[data-reviewhub-widget-id][src*="widget-carousel.js"]:not([data-reviewhub-processed])');
    scriptTags.forEach(script => {
      // Mark script as processed to prevent duplicate processing
      script.setAttribute('data-reviewhub-processed', 'true');

      const config = {
        widgetId: script.getAttribute('data-reviewhub-widget-id'),
        containerId: script.getAttribute('data-container-id') || null,
        themeColor: script.getAttribute('data-theme-color') || undefined,
        shadow: script.getAttribute('data-shadow') || undefined,
        layout: script.getAttribute('data-layout') || undefined,
        cardsToShowDesktop: script.getAttribute('data-cards-desktop') || undefined,
        cardsToShowFoldable: script.getAttribute('data-cards-foldable') || undefined,
        cardsToShowMobile: script.getAttribute('data-cards-mobile') || undefined,
        autoplay: script.getAttribute('data-autoplay') || undefined,
        autoplayDelay: script.getAttribute('data-autoplay-delay') || undefined,
        loop: script.getAttribute('data-loop') || undefined,
        showRatings: script.getAttribute('data-show-ratings') || undefined,
        showDates: script.getAttribute('data-show-dates') || undefined,
        showProfilePictures: script.getAttribute('data-show-avatars') || undefined,
        nocache: script.getAttribute('data-nocache') === 'true',
        t: script.getAttribute('data-t') || undefined,
        // Service filter: data-category="boiler" shows one service's reviews;
        // data-category-filter="true" adds buttons for the visitor to choose.
        category: script.getAttribute('data-category') || undefined,
        categoryFilter: script.getAttribute('data-category-filter') || undefined,
        _scriptTag: script
      };
      // Filter out undefined values from config
      Object.keys(config).forEach(key => config[key] === undefined && delete config[key]);

      // Only add _scriptTag if there's no containerId specified
      if (config.containerId) {
        delete config._scriptTag;
      }

      window.ReviewHubV2.initWidget(config);
    });
  }

  // Handle pending initializations if DOM was already ready
  function processPendingInitializations() {
    if (window.ReviewHubV2._pendingInitializations && window.ReviewHubV2._pendingInitializations.length > 0) {
      window.ReviewHubV2._pendingInitializations.forEach(config => window.ReviewHubV2.initWidget(config));
      window.ReviewHubV2._pendingInitializations = []; // Clear after processing
    }
  }

  // Auto-run: Try immediately, then also on various ready states
  function run() {
    initializeWidgetsFromScripts();
    processPendingInitializations();
  }

  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    run();
  } else {
    run();
    document.addEventListener('DOMContentLoaded', run);
    window.addEventListener('load', run);
  }

})();

