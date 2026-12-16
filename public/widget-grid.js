(function () {
  if (window.ReviewHubGrid && window.ReviewHubGrid.isInitialized) {
    return;
  }

  const CONFIG = {
    // Where the API and the sibling widget scripts live. Resolved in this order so a
    // caching or minify plugin that copies this file onto the host site can't hijack it:
    //   1. an explicit data-api-domain attribute or window.REVIEWHUB_API_DOMAIN
    //   2. this script's own origin, but only when it is still served from the root of
    //      our domain. A copy at /wp-content/cache/min/1/widget-grid.js points every
    //      request back at the client's own server, which answers 404 for all of them.
    //   3. localhost during development
    //   4. the production default
    API_DOMAIN: (function () {
      const FILENAME = 'widget-grid.js';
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
    GRID_SETTINGS: {
      DEFAULT_COLUMNS: {
        mobile: 1,
        tablet: 2,
        desktop: 3,
        wide: 4
      },
      BREAKPOINTS: {
        mobile: 640,
        tablet: 768,
        desktop: 1024,
        wide: 1280
      },
      INITIAL_REVIEW_COUNT: 12, // Show first 12 reviews initially
      LOAD_MORE_INCREMENT: 8    // Load 8 more reviews each time
    }
  };

  window.ReviewHubGrid = {
    isInitialized: true,
    version: '1.0.0',
    buildId: Date.now(),

    // State tracking for each widget instance
    widgetStates: new Map(),

    // Cache for fetched reviews to avoid re-fetching
    reviewCache: new Map(),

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
        return '<div class="rh-grid-recommendation-status rh-grid-recommended"><i class="rh-fas rh-fa-thumbs-up"></i> Recommended</div>';
      } else if (recommendationStatus === 'not_recommended') {
        return '<div class="rh-grid-recommendation-status rh-grid-not-recommended"><i class="rh-fas rh-fa-thumbs-down"></i> Not Recommended</div>';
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
      // Always use user-provided theme color if available
      if (userThemeColor) {
        return userThemeColor;
      }

      // Use platform-specific colors only as fallback
      if (source === 'facebook') {
        return '#1877F2'; // Facebook blue
      } else {
        return '#4285F4'; // Google blue
      }
    },

    filterReviews: function (reviews, widgetSettings) {
      if (!reviews || reviews.length === 0) return reviews;
      // Filter out reviews with empty content or text
      return reviews.filter(review => ((review.content && review.content.trim()) || (review.text && review.text.trim())) && (function () {
        const reviewSource = this.detectReviewSource(review, widgetSettings);
        if (reviewSource === 'facebook') {
          const reviewFilterDisplay = widgetSettings.reviewFilterDisplay;
          if (reviewFilterDisplay) {
            if (reviewFilterDisplay === 'recommended' && review.recommendationStatus !== 'recommended') {
              return false;
            }
            if (reviewFilterDisplay === 'not_recommended' && review.recommendationStatus !== 'not_recommended') {
              return false;
            }
          }
        } else {
          const minRating = widgetSettings.minRating;
          if (minRating && typeof minRating === 'number') {
            const reviewRating = parseFloat(review.rating) || 0;
            if (reviewRating < minRating) {
              return false;
            }
          }
        }
        return true;
      }).call(this, review));
    },

    injectStyles: function () {
      if (document.getElementById('reviewhub-grid-widget-styles')) return;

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
      style.id = 'reviewhub-grid-widget-styles';
      style.textContent = `
        /* Global styles */

        /* Only inside our own widget, never the client's page. */
        [class^="reviewhub-"] i, [class*=" reviewhub-"] i, [class^="rh-"] i, [class*=" rh-"] i {
            font-style: normal !important;
        } 

        .reviewhub-grid-widget-container h1, .reviewhub-grid-widget-container h2, .reviewhub-grid-widget-container h3, .reviewhub-grid-widget-container h4, .reviewhub-grid-widget-container h5, .reviewhub-grid-widget-container h6 {
            margin: 0 !important;
            color: inherit !important;
            font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
        }
        
        .reviewhub-grid-widget-container p {
            margin: 0 !important;
            padding: 0 !important;
            font-size: 16px !important;
            line-height: inherit !important;
            color: inherit !important;
           
        }


        
        .reviewhub-grid-widget-container button {
          background: none !important;
          margin: 0 !important;
          font-family: inherit !important;
          font-size: 14px !important;
          line-height: inherit !important;
          color: inherit !important;
          cursor: pointer !important;
          margin-top: 10px !important;
        }
        
        .reviewhub-grid-widget-container a {
          color: inherit !important;
          text-decoration: none !important;
          background: none !important;
          border: none !important;
          padding: 0 !important;
          margin: 0 !important;
        }
        
        .reviewhub-grid-widget-container i {
          font-style: normal !important;
        }

        .reviewhub-grid-widget-container {
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
          box-sizing: border-box;
          color: #111827;
          line-height: 1.5;
          margin: 0 auto;
          max-width: 100%;
          -webkit-font-smoothing: antialiased;
          -moz-osx-font-smoothing: grayscale;
        }
        .reviewhub-grid-widget-container *::before,
        .reviewhub-grid-widget-container *::after,
        .reviewhub-grid-widget-container * {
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
        .reviewhub-grid-loading {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          padding: 60px 20px;
          text-align: center;
          color: #6B7280;
        }
        .reviewhub-grid-spinner {
          width: 36px;
          height: 36px;
          border: 3px solid #F3F4F6;
          border-top: 3px solid var(--grid-theme-color, #3B82F6);
          border-radius: 50%;
          animation: rh-grid-spin 0.8s linear infinite;
          margin-bottom: 16px;
        }
        @keyframes rh-grid-spin {
          0% { transform: rotate(0deg); }
          100% { transform: rotate(360deg); }
        }

        /* Error state */
        .reviewhub-grid-error {
          padding: 40px 20px;
          text-align: center;
          background-color: #FEF2F2;
          border: 1px solid #FECACA;
          color: #DC2626;
          border-radius: 12px;
          font-weight: 500;
        }
        .reviewhub-grid-error-title {
          font-size: 1.1em;
          font-weight: 600;
          margin-bottom: 8px;
        }
        .reviewhub-grid-error-message {
          font-size: 0.9em;
          margin-bottom: 16px;
          opacity: 0.9;
        }
        .reviewhub-grid-retry-button {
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
        .reviewhub-grid-retry-button:hover {
          background-color: #B91C1C;
          transform: translateY(-1px);
        }

        /* Grid Layout */
        .reviewhub-grid-widget {
          padding: 20px;
          background: transparent;
        }

        .reviewhub-grid-container {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
          gap: 20px;
          width: 100%;
        }

        /* Review Card Styles */
        .rh-grid-review-card {
          background: linear-gradient(135deg, #FFFFFF 0%, #FAFBFC 100%);
          border-radius: 16px;
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04), 0 1px 3px rgba(0, 0, 0, 0.06);
          padding: 24px;
          display: flex;
          flex-direction: column;
          border: 1px solid #F1F5F9;
          transition: all 0.3s ease;
          position: relative;
          overflow: hidden;
        }

        .rh-grid-review-card:hover {
          transform: translateY(-2px);
          box-shadow: 0 8px 25px rgba(0, 0, 0, 0.08), 0 3px 10px rgba(0, 0, 0, 0.06);
        }

        .rh-grid-card-header {
          display: flex;
          align-items: center;
          gap: 14px;
          margin-bottom: 8px;
        }

        .rh-grid-card-avatar {
          width: 48px;
          height: 48px;
          border-radius: 50%;
          overflow: hidden;
          background: linear-gradient(135deg, #667EEA 0%, #764BA2 100%);
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 1.1em;
          font-weight: 600;
          color: white;
          flex-shrink: 0;
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
          border: 2px solid white;
        }
        .rh-grid-card-avatar img {
          width: 100%;
          height: 100%;
          object-fit: cover;
        }

        .rh-grid-card-author-details {
          display: flex;
          flex-direction: column;
          justify-content: center;
          flex-grow: 1;
          min-width: 0;
        }

        .rh-grid-card-author-line {
          display: flex;
          align-items: center;
          margin-bottom: 4px;
          gap: 4px;
        }

        .rh-grid-card-author-name {
          font-weight: 600;
          font-size: 1rem;
          color: #111827;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          margin: 0;
          margin-right: 8px;
          letter-spacing: normal;
        }

        .rh-grid-verified-badge {
          color: #3B82F6;
          font-size: 0.9rem;
        }

        .rh-grid-card-review-meta {
          font-size: 0.85rem;
          color: #6B7280;
          display: flex;
          align-items: center;
          gap: 6px;
        }

        .rh-grid-card-rating {
          color: rgb(245, 202, 11);
          font-size: 1rem;
          display: flex;
          gap: 2px;
          margin-bottom: 6px;
        }

        /* Facebook recommendation status styles */
        .rh-grid-recommendation-status {
          display: flex;
          align-items: center;
          gap: 6px;
          font-size: 0.9rem;
          font-weight: 600;
          margin-bottom: 6px;
          padding: 4px 0;
        }

        .rh-grid-recommended {
          color: #16A34A;
        }

        .rh-grid-not-recommended {
          color: #DC2626;
        }

        .rh-grid-recommendation-status i {
          font-size: 1rem;
        }

        .rh-grid-source-badge {
          position: absolute;
          bottom: 12px;
          right: 12px;
          width: 30px;
          height: 30px;
          border-radius: 6px;
          background: white;
          display: flex;
          align-items: center;
          justify-content: center;
        }

        .rh-grid-source-logo {
          width: 24px;
          height: 24px;
        }

        /* Modal styles - similar to badge widget */
        .reviewhub-grid-modal-overlay {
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
          padding: 20px;
        }
        .reviewhub-grid-modal-overlay.visible {
          opacity: 1;
          visibility: visible;
        }

        .reviewhub-grid-modal {
          background: white;
          border-radius: 20px;
          padding: 32px;
          max-width: 540px;
          width: 100%;
          max-height: 85vh;
          overflow-y: auto;
          position: relative;
          transform: scale(0.8) translateY(20px);
          transition: transform 0.3s ease;
          box-shadow: 0 20px 60px rgba(0, 0, 0, 0.15);
          border: 1px solid #F1F5F9;
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
        }
        .reviewhub-grid-modal-overlay.visible .reviewhub-grid-modal {
          transform: scale(1) translateY(0);
        }

        .reviewhub-grid-modal-close {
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

        .reviewhub-grid-modal-close:hover {
          background-color: #E5E7EB;
          color: #374151;
          transform: scale(1.05);
          padding: 20px !important;
        }

        .reviewhub-grid-modal-header {
          display: flex;
          align-items: center;
          gap: 16px;
          margin-bottom: 20px;
          padding-bottom: 20px;
          border-bottom: 1px solid #F1F5F9;
        }

        .reviewhub-grid-modal-avatar {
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
        .reviewhub-grid-modal-avatar img {
          width: 100%;
          height: 100%;
          object-fit: cover;
        }

        .reviewhub-grid-modal-author-details {
          display: flex;
          flex-direction: column;
          justify-content: center;
        }

        .reviewhub-grid-modal-author-line {
          display: flex;
          align-items: center;
          margin-bottom: 6px;
        }

        .reviewhub-grid-modal-author-name {
          font-weight: 600;
          font-size: 1.2rem !important;
          color: #111827;
          margin: 0 !important;
          margin-right: 8px !important;
          letter-spacing: normal;
        }

        .reviewhub-grid-modal-verified-badge {
          color: #3B82F6;
          font-size: 1rem;
        }

        .reviewhub-grid-modal-review-meta {
          font-size: 0.9rem;
          color: #6B7280;
          margin-bottom: 10px !important;
          display: flex;
          align-items: center;
          gap: 4px;
          margin-top: 0 !important;
        }

        .reviewhub-grid-modal-rating {
          color: rgb(245, 202, 11);
          font-size: 1.1rem;
          margin-bottom: 0;
          display: flex;
          gap: 2px;
        }

        .reviewhub-grid-modal-content {
          font-size: 1rem;
          line-height: 1.7;
          color: #374151;
          word-wrap: break-word;
        }

        /* Responsive Grid */
        @media (max-width: ${CONFIG.GRID_SETTINGS.BREAKPOINTS.mobile}px) {
          .reviewhub-grid-container {
            grid-template-columns: 1fr;
            gap: 16px;
          }
          
          .rh-grid-review-card {
            padding: 20px;
          }
          
          .rh-grid-card-avatar {
            width: 40px;
            height: 40px;
            font-size: 1rem;
          }
          
          .rh-grid-card-author-name {
            font-size: 0.9rem;
            letter-spacing: normal;
          }
          
          .rh-grid-card-content {
            font-size: 0.9rem;
            -webkit-line-clamp: 3;
            max-height: calc(1.6em * 3);
          }
          
          .reviewhub-grid-modal {
            padding: 24px;
            border-radius: 16px;
          }
          
          .reviewhub-grid-modal-avatar {
            width: 48px;
            height: 48px;
          }
          
          .reviewhub-grid-modal-author-name {
            font-size: 1.1rem !important;
            letter-spacing: normal;
          }
          
          .reviewhub-grid-modal-content {
            font-size: 0.95rem;
          }
        }

        @media (min-width: ${CONFIG.GRID_SETTINGS.BREAKPOINTS.mobile + 1}px) and (max-width: ${CONFIG.GRID_SETTINGS.BREAKPOINTS.tablet}px) {
          .reviewhub-grid-container {
            grid-template-columns: repeat(2, 1fr);
          }
        }

        @media (min-width: ${CONFIG.GRID_SETTINGS.BREAKPOINTS.tablet + 1}px) and (max-width: ${CONFIG.GRID_SETTINGS.BREAKPOINTS.desktop}px) {
          .reviewhub-grid-container {
            grid-template-columns: repeat(2, 1fr);
          }
        }

        @media (min-width: ${CONFIG.GRID_SETTINGS.BREAKPOINTS.desktop + 1}px) and (max-width: ${CONFIG.GRID_SETTINGS.BREAKPOINTS.wide}px) {
          .reviewhub-grid-container {
            grid-template-columns: repeat(3, 1fr);
          }
        }

        @media (min-width: ${CONFIG.GRID_SETTINGS.BREAKPOINTS.wide + 1}px) {
          .reviewhub-grid-container {
            grid-template-columns: repeat(4, 1fr);
          }
          
          .rh-grid-review-card {
            padding: 28px;
          }
          
          .rh-grid-card-avatar {
            width: 52px;
            height: 52px;
          }
          
          .rh-grid-card-author-name {
            font-size: 1.05rem !important;
            letter-spacing: normal;
          }
          
          .rh-grid-card-content {
            font-size: 1rem;
          }
        }

        .rh-grid-card-content-wrapper {
          flex-grow: 1;
          display: flex;
          flex-direction: column;
        }

        .rh-grid-card-content {
          font-size: 0.95rem;
          line-height: 1.6 !important; /* the max-height below counts on this */
          color: #374151;
          margin-top: 0 !important;
          margin-bottom: 16px !important;
          /* Four lines, then an ellipsis. The box must never be taller than
             those lines: as a growing flex item it stretched to the row's height,
             and the lines the clamp "hid" showed inside it. The max-height is the
             same four lines as a hard stop, and the !important keeps the page's
             own CSS from undoing the clamp. */
          flex: 0 0 auto;
          display: -webkit-box !important;
          -webkit-line-clamp: 4;
          -webkit-box-orient: vertical !important;
          overflow: hidden !important;
          max-height: calc(1.6em * 4);
        }
        .rh-grid-read-more.rh-hidden { display: none !important; }

        .rh-grid-read-more {
          font-size: 0.9rem;
          font-weight: 500;
          color: var(--grid-theme-color, #3B82F6);
          background: none;
          border: none;
          padding: 0;
          cursor: pointer;
          text-align: left;
          margin-top: auto;
          transition: color 0.2s ease;
          text-decoration: underline;
          font-weight: bold;
        }

        .rh-grid-read-more:hover {
          color: var(--grid-theme-color-dark, #2563EB);
          text-decoration: underline;
        }

        /* Load More / Show Less Button Styles */
        .reviewhub-grid-load-more-container {
          display: flex;
          justify-content: center;
          margin-top: 32px;
          gap: 10px;
        }

        .reviewhub-grid-load-more-btn,
        .reviewhub-grid-show-less-btn {
          background: var(--grid-theme-color, #3B82F6);
          color: white;
          border: solid 1px rgb(205, 213, 226);
          padding: 8px 20px !important;
          border-radius: 50px;
          font-size: 1rem;
          font-weight: 600;
          cursor: pointer;
          transition: all 0.3s ease;
          box-shadow: 0 2px 8px rgba(59, 130, 246, 0.15);
          margin: 0 8px;
          min-width: 120px;
        }

     

        .reviewhub-grid-load-more-btn:hover,
        .reviewhub-grid-show-less-btn:hover {
          background: var(--grid-theme-color-dark, #2563EB);
          transform: translateY(-2px);
          box-shadow: 0 4px 12px rgba(59, 130, 246, 0.25);
        }

        .reviewhub-grid-show-less-btn {
          background: #6B7280;
          box-shadow: 0 2px 8px rgba(107, 114, 128, 0.15);
        }

        .reviewhub-grid-show-less-btn:hover {
          background: #4B5563;
          box-shadow: 0 4px 12px rgba(107, 114, 128, 0.25);
        }

        @media (max-width: ${CONFIG.GRID_SETTINGS.BREAKPOINTS.mobile}px) {
          .reviewhub-grid-load-more-container {
            margin-top: 24px;
            padding-top: 16px;
          }
          
          .reviewhub-grid-load-more-btn,
          .reviewhub-grid-show-less-btn {
            padding: 12px 24px;
            font-size: 0.9rem;
            min-width: 100px;
          }

          .reviewhub-grid-load-more-container {
              display: flex;
              justify-content: center;
              margin-top: 32px;
              gap: 20px;
              flex-wrap: wrap;
              gap: 0px;
              margin-top: 10px !important;
          }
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
          await new Promise(resolve => setTimeout(resolve, CONFIG.RETRY_DELAY * Math.pow(2, attempt - 1)));
        }
      }
    },

    // New function to fetch reviews with pagination
    fetchReviewsWithPagination: async function (widgetId, offset = 0, limit = null, nocache = false, t = null, category = null) {
      const params = new URLSearchParams();
      if (limit) params.append('limit', limit.toString());
      params.append('offset', offset.toString());
      params.append('layout', 'grid');
      if (nocache) params.append('nocache', 'true');
      if (t) params.append('t', t);
      // One service's reviews (plus general feedback). Absent: every review, as before.
      if (category) params.append('category', category);

      const queryString = params.toString();
      const apiUrl = `${CONFIG.API_DOMAIN}/api/public/widget-data/${widgetId}?${queryString}`;

      return await this.fetchWithRetry(apiUrl);
    },

    showError: function (container, error, config, retryCallback) {
      const themeColor = config.themeColor || '#3B82F6';
      container.style.setProperty('--grid-theme-color', themeColor);
      container.style.setProperty('--grid-theme-color-dark', this.darkenColor(themeColor, 15));
      container.style.setProperty('--grid-theme-color-light', this.lightenColor(themeColor, 80));

      container.innerHTML = `
        <div class="reviewhub-grid-error">
          <div class="reviewhub-grid-error-title">⚠️ Oops! Something went wrong.</div>
          <div class="reviewhub-grid-error-message">We couldn't load the reviews at the moment. Please try again later.</div>
          ${retryCallback ? '<button class="reviewhub-grid-retry-button">Try Again</button>' : ''}
        </div>
      `;
      if (retryCallback) {
        const retryButton = container.querySelector('.reviewhub-grid-retry-button');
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
      } else if (color.startsWith('rgb')) {
        const parts = color.match(/[\d.]+/g).map(Number);
        [r, g, b, a] = parts;
      } else { return color; }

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

    renderWidget: function (container, data, config, displayCount = null) {
      const { widgetSettings, reviews, businessName, businessUrlLink, totalReviewCount } = data;

   

      // Get or create widget state
      const widgetId = config.widgetId;
      const initialCount = widgetSettings.initialReviewCount || CONFIG.GRID_SETTINGS.INITIAL_REVIEW_COUNT;

      if (!this.widgetStates.has(widgetId)) {
        this.widgetStates.set(widgetId, {
          displayCount: displayCount || initialCount,
          isExpanded: false,
          loadedReviews: [], // Track all loaded reviews
          currentOffset: 0   // Track current offset for pagination
        });
      }

      const widgetState = this.widgetStates.get(widgetId);

      // If this is the initial load, store the reviews
      if (widgetState.loadedReviews.length === 0) {
        widgetState.loadedReviews = reviews;
        widgetState.currentOffset = reviews.length;
      } else if (displayCount !== null) {
        // This is a load more request, append new reviews
        widgetState.loadedReviews = [...widgetState.loadedReviews, ...reviews];
        widgetState.currentOffset += reviews.length;
      }

      if (displayCount !== null) {
        widgetState.displayCount = displayCount;
      }

      // Filter reviews based on widget settings
      const filteredReviews = this.filterReviews(widgetState.loadedReviews, widgetSettings);

      // Detect platform from first review or widget settings
      const platformSource = filteredReviews.length > 0 ? this.detectReviewSource(filteredReviews[0], widgetSettings) : 'google';
      const platformLogo = this.getPlatformLogo(platformSource);
      const platformName = platformSource === 'facebook' ? 'Facebook' : 'Google';

      // Get appropriate theme color
      const userThemeColor = config.themeColor || widgetSettings.themeColor;
      const themeColor = this.getPlatformThemeColor(platformSource, userThemeColor);

      container.style.setProperty('--grid-theme-color', themeColor);
      container.style.setProperty('--grid-theme-color-dark', this.darkenColor(themeColor, 15));
      container.style.setProperty('--grid-theme-color-light', this.lightenColor(themeColor, 90));

      const filterHtml = this.renderCategoryFilter(data, config);

      if (!filteredReviews || filteredReviews.length === 0) {
        container.innerHTML = filterHtml + '<div class="reviewhub-grid-error"><div class="reviewhub-grid-error-title">No reviews to display.</div><div class="reviewhub-grid-error-message">Check back later or add some reviews!</div></div>';
        this.attachCategoryFilterListeners(container, config);
        return;
      }

      // Determine how many reviews to show. With a service chosen, "more" means
      // more of that service, not of the whole business.
      const totalReviews = (config.category && typeof data.totalFilteredReviewCount === 'number')
        ? data.totalFilteredReviewCount
        : (totalReviewCount || filteredReviews.length);
      const currentDisplayCount = Math.min(widgetState.displayCount, filteredReviews.length);
      const reviewsToShow = filteredReviews.slice(0, currentDisplayCount);
      const hasMoreReviews = totalReviews > widgetState.currentOffset;
      const canShowLess = currentDisplayCount > initialCount;

      const reviewCardsHtml = reviewsToShow.map((review, index) => {
        const author = this.escapeHtml(review.author || 'Anonymous');
        const initials = this.escapeHtml(this.getInitials(review.author));
        const profilePicture = review.profilePicture;
        const date = this.formatDate(review.postedAt);
        const rating = parseFloat(review.rating) || 0;
        const stars = this.generateStars(rating);
        const content = this.escapeHtml(this.stripHtml(review.content || review.text || ''));
        const isVerified = true;
        const isLongText = content.length > 180;

        // Detect individual review source
        const reviewSource = this.detectReviewSource(review, widgetSettings);
        const reviewPlatformLogo = this.getPlatformLogo(reviewSource);
        const reviewPlatformName = reviewSource === 'facebook' ? 'Facebook' : 'Google';

        // Generate rating display based on platform
        let ratingDisplay = '';
        if (widgetSettings.showRatings !== false) {
          if (reviewSource === 'facebook') {
            ratingDisplay = this.generateRecommendationStatus(review);
          } else if (rating > 0) {
            ratingDisplay = `<div class="rh-grid-card-rating">${stars}</div>`;
          }
        }

        return `
          <div class="rh-grid-review-card">
            <div class="rh-grid-source-badge">
              <img src="${reviewPlatformLogo}" alt="${reviewPlatformName}" class="rh-grid-source-logo">
            </div>
            
            <div class="rh-grid-card-header">
              <div class="rh-grid-card-avatar">
                ${profilePicture && widgetSettings.showProfilePictures !== false ?
            `<span">${initials}</span>` :
            `<span>${initials}</span>`
          }
              </div>
              <div class="rh-grid-card-author-details ">
                <div class="rh-grid-card-author-line ">
                  <p class="rh-grid-card-author-name justify-center items-center bg-red-500 h-fit">${author}</p>
                  ${isVerified ? '<span class="rh-grid-verified-badge"><i class="rh-fas rh-fa-check-circle"></i></span>' : ''}
                </div>
                ${widgetSettings.showDates !== false && date ? `
                  <div class="rh-grid-card-review-meta">
                    ${date}
                  </div>` : ''}
              </div>
            </div>
            
            ${ratingDisplay}
            
            <div class="rh-grid-card-content-wrapper">
              <p class="rh-grid-card-content">${content}</p>
              
            </div>
            <button class="rh-grid-read-more${isLongText ? '' : ' rh-hidden'}" data-review-index="${index}">Read More</button>
          </div>
        `;
      }).join('');

      // Generate load more/show less buttons
      let loadMoreButtonsHtml = '';
      if (hasMoreReviews || canShowLess) {
        const remainingReviews = totalReviews - widgetState.currentOffset;
        const loadMoreButton = hasMoreReviews ?
          `<button class="reviewhub-grid-load-more-btn" data-action="load-more">Load More Reviews</button>` : '';
        const showLessButton = canShowLess ?
          `<button class="reviewhub-grid-show-less-btn" data-action="show-less">At Top</button>` : '';

        loadMoreButtonsHtml = `
          <div class="reviewhub-grid-load-more-container">
            ${loadMoreButton}
            ${showLessButton}
          </div>
        `;
      }

      // Generate Header
      let headerHtml = '';
      if (widgetSettings.showHeader !== false) {
        // Use totalReviewCount if it's a valid number, otherwise fall back to filteredReviews.length
        const reviewCount = (typeof totalReviewCount === 'number' && totalReviewCount > 0)
          ? totalReviewCount
          : filteredReviews.length;

      
        let ratingHtml = '';
        let ratingVal = data.averageRating || 0;

        if (platformSource === 'facebook') {
          ratingHtml = `<span class="rh-header-rating-text">${ratingVal} Recommended</span>`;
        } else {
          // Ensure rating matches 5.0 format
          if (!ratingVal) {
            // Client-side fallback calculation
            ratingVal = filteredReviews.length > 0
              ? (filteredReviews.reduce((sum, r) => sum + (r.rating || 0), 0) / filteredReviews.length).toFixed(1)
              : '0.0';
          }
          const stars = this.generateStars(parseFloat(ratingVal));
          ratingHtml = `<span class="rh-header-stars">${stars}</span> <span class="rh-header-rating-text">${ratingVal}/5</span>`;
        }



        // Inject styles for header if not already present
        if (!document.getElementById('rh-grid-header-styles')) {
          const hStyle = document.createElement('style');
          hStyle.id = 'rh-grid-header-styles';
          hStyle.textContent = `
                .reviewhub-grid-header {
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    margin-bottom: 24px;
                    padding-bottom: 16px;
                    border-bottom: 1px solid #E5E7EB;
                }
                .reviewhub-grid-header-content {
                    display: flex;
                    flex-direction: column;
                    gap: 4px;
                }
                .reviewhub-grid-header-title {
                    font-size: 1.25rem;
                    font-weight: 700;
                    color: #111827;
                }
                .reviewhub-grid-header-stats {
                    display: flex;
                    align-items: center;
                    gap: 8px;
                    font-size: 0.95rem;
                    color: #4B5563;
                }
                .rh-header-stars { color: #F59E0B; }
                .reviewhub-grid-header-dot { color: #9CA3AF; }
                .reviewhub-grid-header-powered { opacity: 0.8; }
                @media (max-width: 640px) {
                    .reviewhub-grid-header { flex-direction: column; align-items: flex-start; gap: 12px; }
                    .reviewhub-grid-header-powered { align-self: flex-end; }
                }
            `;
          document.head.appendChild(hStyle);
        }
      }

      const gridHtml = `
        <div class="reviewhub-grid-widget">
          ${headerHtml}
          ${filterHtml}
          <div class="reviewhub-grid-container">
            ${reviewCardsHtml}
          </div>
          ${loadMoreButtonsHtml}
        </div>
      `;

      container.innerHTML = gridHtml;
      this.syncReadMoreButtons(container);
      this.attachModalEventListeners(container, filteredReviews, data, config);
      this.attachLoadMoreEventListeners(container, data, config);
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
      if (!document.getElementById('rh-grid-filter-styles')) {
        const style = document.createElement('style');
        style.id = 'rh-grid-filter-styles';
        style.textContent = `
          .reviewhub-grid-filter { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 20px; }
          .reviewhub-grid-chip { appearance: none; border: 1px solid #E5E7EB; background: #fff; color: #374151; border-radius: 999px; padding: 6px 14px; font: inherit; font-size: 14px; line-height: 1.3; cursor: pointer; transition: background .15s, color .15s, border-color .15s; }
          .reviewhub-grid-chip:hover { border-color: #D1D5DB; background: #F9FAFB; }
          .reviewhub-grid-chip-count { margin-left: 6px; font-size: 12px; color: #6B7280; }
          .reviewhub-grid-chip.is-active { background: var(--grid-theme-color, #3B82F6); border-color: var(--grid-theme-color, #3B82F6); color: #fff; }
          .reviewhub-grid-chip.is-active:hover { background: var(--grid-theme-color-dark, #2563EB); }
          .reviewhub-grid-chip.is-active .reviewhub-grid-chip-count { color: rgba(255,255,255,.85); }
        `;
        document.head.appendChild(style);
      }
      const current = config.category || '';
      const chip = (key, label, count) => {
        const active = current === key;
        const n = typeof count === 'number' ? `<span class="reviewhub-grid-chip-count">${count}</span>` : '';
        return `<button type="button" class="reviewhub-grid-chip${active ? ' is-active' : ''}" data-category="${this.escapeHtml(key)}" aria-pressed="${active}">${this.escapeHtml(label)}${n}</button>`;
      };
      const allCount = typeof data.allCount === 'number' ? data.allCount : data.totalFilteredReviewCount;
      return `
        <div class="reviewhub-grid-filter" role="group" aria-label="Filter reviews by service">
          ${chip('', 'All', allCount)}
          ${categories.map((c) => chip(c.key, c.label, c.count)).join('')}
        </div>
      `;
    },

    markActiveCategory: function (bar, category) {
      const current = category || '';
      bar.querySelectorAll('.reviewhub-grid-chip').forEach((chip) => {
        const active = (chip.getAttribute('data-category') || '') === current;
        chip.classList.toggle('is-active', active);
        chip.setAttribute('aria-pressed', String(active));
      });
    },

    attachCategoryFilterListeners: function (container, config) {
      const bar = container.querySelector('.reviewhub-grid-filter');
      if (!bar) return;
      bar.addEventListener('click', (event) => {
        const chip = event.target.closest('.reviewhub-grid-chip');
        if (!chip || !bar.contains(chip)) return;
        const key = chip.getAttribute('data-category') || undefined;
        if ((config.category || '') === (key || '')) return;
        config.category = key;
        // Fresh state: the reviews loaded so far were the previous service's.
        this.widgetStates.delete(config.widgetId);
        this.initWidget(config);
      });
    },

    /**
     * Shows "Read More" only on reviews whose text the clamp actually cut. Whether
     * four lines hold the text depends on the card's width and the page's font,
     * so it is measured rather than guessed from the character count, and
     * measured again when the page resizes or its fonts finish loading.
     */
    syncReadMoreButtons: function (root) {
      (root || document).querySelectorAll('.rh-grid-card-content').forEach((text) => {
        // The button sits after the text's wrapper, inside the card.
        const card = text.parentElement ? text.parentElement.parentElement : null;
        const button = card ? card.querySelector('.rh-grid-read-more') : null;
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

    attachModalEventListeners: function (container, reviews, allData, config) {
      container.querySelectorAll('.rh-grid-read-more').forEach(button => {
        button.addEventListener('click', (e) => {
          e.preventDefault();
          const reviewIndex = parseInt(button.getAttribute('data-review-index'));
          if (!isNaN(reviewIndex) && reviews[reviewIndex]) {
            this.showReviewModal(reviews[reviewIndex], allData, config);
          }
        });
      });
    },

    attachLoadMoreEventListeners: function (container, data, config) {
      const loadMoreBtn = container.querySelector('.reviewhub-grid-load-more-btn');
      const showLessBtn = container.querySelector('.reviewhub-grid-show-less-btn');

      if (loadMoreBtn) {
        loadMoreBtn.addEventListener('click', async (e) => {
          e.preventDefault();
          const widgetState = this.widgetStates.get(config.widgetId);

          // Show loading state
          loadMoreBtn.textContent = 'Loading...';
          loadMoreBtn.disabled = true;

          try {
            // Fetch more reviews from the database
            const newData = await this.fetchReviewsWithPagination(
              config.widgetId,
              widgetState.currentOffset,
              CONFIG.GRID_SETTINGS.LOAD_MORE_INCREMENT,
              undefined,
              undefined,
              config.category
            );

            if (newData && newData.reviews && newData.reviews.length > 0) {
              // Add new reviews to the state
              // renderWidget adds the batch to loadedReviews and moves the offset on;
              // doing it here as well showed each batch twice and skipped the next.
              widgetState.displayCount += CONFIG.GRID_SETTINGS.LOAD_MORE_INCREMENT;
              widgetState.isExpanded = true;

              // Update the widget with new data
              this.renderWidget(container, newData, config, widgetState.displayCount);

              // Check if there are more reviews to load
              const hasMoreReviews = (typeof data.totalFilteredReviewCount === 'number' ? data.totalFilteredReviewCount : data.totalReviewCount) > widgetState.loadedReviews.length;
              if (!hasMoreReviews) {
                loadMoreBtn.textContent = 'No More Reviews';
                loadMoreBtn.disabled = true;
              } else {
                loadMoreBtn.textContent = 'Load More Reviews';
                loadMoreBtn.disabled = false;
              }
            } else {
              // No more reviews to load
              loadMoreBtn.textContent = 'No More Reviews';
              loadMoreBtn.disabled = true;
            }

          } catch (error) {
            console.error('Error loading more reviews:', error);
            loadMoreBtn.textContent = 'Load More Reviews';
            loadMoreBtn.disabled = false;
          }
        });
      }

      if (showLessBtn) {
        showLessBtn.addEventListener('click', (e) => {
          e.preventDefault();
          const widgetState = this.widgetStates.get(config.widgetId);
          const initialCount = data.widgetSettings.initialReviewCount || CONFIG.GRID_SETTINGS.INITIAL_REVIEW_COUNT;
          widgetState.displayCount = initialCount;
          widgetState.isExpanded = false;
          // No reviews passed: collapsing must not add the last batch again.
          this.renderWidget(container, { ...data, reviews: [] }, config, initialCount);

          // Smooth scroll to top of widget
          container.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      }
    },

    showReviewModal: function (review, allData, config) {
      if (document.querySelector('.reviewhub-grid-modal-overlay')) return;

      const { widgetSettings } = allData;

      // Detect review source
      const reviewSource = this.detectReviewSource(review, widgetSettings);
      const platformLogo = this.getPlatformLogo(reviewSource);
      const platformName = reviewSource === 'facebook' ? 'Facebook' : 'Google';

      const author = this.escapeHtml(review.author || 'Anonymous');
      const initials = this.escapeHtml(this.getInitials(review.author));
      const profilePicture = review.profilePicture;
      const date = this.formatDate(review.postedAt);
      const rating = parseFloat(review.rating) || 0;
      const stars = this.generateStars(rating);
      const content = this.escapeHtml(this.stripHtml(review.content || review.text || ''));
      const displayContent = content.replace(/\n/g, '<br>');
      const isVerified = true;

      const modalOverlay = document.createElement('div');
      modalOverlay.className = 'reviewhub-grid-modal-overlay';

      const showAvatarsSetting = widgetSettings.showProfilePictures !== false;
      const showDatesSetting = widgetSettings.showDates !== false;
      const showRatingsSetting = widgetSettings.showRatings !== false;

      // Generate rating display for modal based on platform
      let modalRatingDisplay = '';
      if (showRatingsSetting) {
        if (reviewSource === 'facebook') {
          modalRatingDisplay = this.generateRecommendationStatus(review);
        } else if (rating > 0) {
          modalRatingDisplay = `<div class="reviewhub-grid-modal-rating">${stars}</div>`;
        }
      }

      const modalHTML = `
            <div class="reviewhub-grid-modal">
                <button class="reviewhub-grid-modal-close" aria-label="Close modal">&times;</button>
                <div class="reviewhub-grid-modal-header">
                    <div class="reviewhub-grid-modal-avatar">
                        ${profilePicture && showAvatarsSetting ?
          `<span>${initials}</span>` :
          `<span>${initials}</span>`
        }
                    </div>
                    <div class="reviewhub-grid-modal-author-details">
                        <div class="reviewhub-grid-modal-author-line">
                            <p class="reviewhub-grid-modal-author-name">${author}</p>
                            ${isVerified ? '<span class="reviewhub-grid-modal-verified-badge"><i class="rh-fas rh-fa-check-circle"></i></span>' : ''}
                        </div>
                         ${showDatesSetting && date ? `
                           <p class="reviewhub-grid-modal-review-meta">
                             ${date}
                           </p>` : ''}
                         ${modalRatingDisplay}
                    </div>
                </div>
                <div class="reviewhub-grid-modal-content">
                    ${displayContent}
                </div>
            </div>
        `;
      modalOverlay.innerHTML = modalHTML;
      document.body.appendChild(modalOverlay);
      document.body.style.overflow = 'hidden';

      // Trigger transition
      setTimeout(() => modalOverlay.classList.add('visible'), 10);

      const closeModal = () => {
        modalOverlay.classList.remove('visible');
        setTimeout(() => {
          document.body.removeChild(modalOverlay);
          document.body.style.overflow = '';
        }, 300);
        document.removeEventListener('keydown', handleEscape);
      };

      modalOverlay.querySelector('.reviewhub-grid-modal-close').addEventListener('click', closeModal);
      modalOverlay.addEventListener('click', (e) => {
        if (e.target === modalOverlay) {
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
      const config = {
        widgetId: null,
        containerId: null,
        themeColor: '#3B82F6',
        layout: 'grid',
        ...userConfig
      };

      this.injectStyles();

      if (config._container) {
        // A reload in place (the visitor chose a service): the same box, not a new one.
        container = config._container;
      } else if (config.containerId) {
        container = document.getElementById(config.containerId);
        if (!container) {
          const errDiv = document.createElement('div');
          errDiv.className = 'reviewhub-grid-widget-container';
          this.showError(errDiv, new Error(`Container #${config.containerId} not found.`), config, null);
          document.body.insertAdjacentElement('beforeend', errDiv);
          return;
        }
      } else if (config._scriptTag) {
        container = document.createElement('div');
        config._scriptTag.parentNode.insertBefore(container, config._scriptTag.nextSibling);
      } else {
        return;
      }

      container.className = 'reviewhub-grid-widget-container';
      this.applyShadowSetting(container, config.shadow);
      config._container = container;
      const loadingHtml = `
        <div class="reviewhub-grid-loading">
          <div class="reviewhub-grid-spinner"></div>
          <div>Loading reviews...</div>
        </div>
      `;
      // On a reload the service buttons stay where they are, with the chosen one
      // highlighted, and only the reviews below them show the spinner.
      const filterBar = container.querySelector('.reviewhub-grid-filter');
      const reviewsBox = container.querySelector('.reviewhub-grid-container');
      if (filterBar && reviewsBox) {
        this.markActiveCategory(filterBar, config.category);
        reviewsBox.style.display = 'block';
        reviewsBox.innerHTML = loadingHtml;
        const loadMore = container.querySelector('.reviewhub-grid-load-more-container');
        if (loadMore) loadMore.remove();
      } else {
        container.innerHTML = loadingHtml;
      }

      container.style.setProperty('--grid-theme-color', config.themeColor);
      container.style.setProperty('--grid-theme-color-dark', this.darkenColor(config.themeColor, 15));
      container.style.setProperty('--grid-theme-color-light', this.lightenColor(config.themeColor, 90));

      if (!config.widgetId) {
        this.showError(container, new Error('Widget ID is missing.'), config, null);
        return;
      }

      const retryLoad = () => {
        container.innerHTML = '';
        this.initWidget(config);
      };

      // For grid layout, use pagination for initial load. Inside a try: a failed
      // fetch used to escape, leaving "Loading reviews..." on screen for good.
      let data;
      try {
        const widgetId = config.widgetId;

        // Check for pre-fetched data from widget.js
        // The loader's pre-fetched copy is unfiltered, so a widget pinned to one
        // service fetches its own.
        if (!config.category && window.ReviewHubMain && window.ReviewHubMain.dataCache && window.ReviewHubMain.dataCache.has(widgetId)) {
          try {
        
            data = await window.ReviewHubMain.dataCache.get(widgetId);
          } catch (e) {
            console.warn(`[ReviewHubGrid] Pre-fetch lookup failed for ${widgetId}, falling back...`);
          }
        }

        if (!data) {
          if (config.layout === 'grid') {
            try {
              // Use API default for initial fetch
              data = await this.fetchReviewsWithPagination(config.widgetId, 0, null, config.nocache, config.t, config.category);
            } catch (error) {
              // Fallback to old method if pagination fails
              const params = new URLSearchParams();
              const queryString = params.toString();
              const apiUrl = `${CONFIG.API_DOMAIN}/api/public/widget-data/${config.widgetId}${queryString ? '?' + queryString : ''}`;
              data = await this.fetchWithRetry(apiUrl);
            }
          } else {
            // For other layouts, use the old method
            const params = new URLSearchParams();
            const queryString = params.toString();
            const apiUrl = `${CONFIG.API_DOMAIN}/api/public/widget-data/${config.widgetId}${queryString ? '?' + queryString : ''}`;
            data = await this.fetchWithRetry(apiUrl);
          }
        }
      } catch (error) {
        this.showError(container, error, config, retryLoad);
        return;
      }

      try {
        if (data && data.reviews) {
          data.widgetSettings = data.widgetSettings || {};

          // Log the number of reviews fetched from database
          const reviewCount = data.reviews.length;
         

          this.renderWidget(container, data, config);
        } else {
          throw new Error('No reviews data received from API.');
        }
      } catch (error) {
        this.showError(container, error, config, retryLoad);
      }
    },

    // Public init method
    init: function (userConfig) {
      const config = typeof userConfig === 'string' ? { widgetId: userConfig } : userConfig;

      if (document.readyState === 'loading') {
        window.ReviewHubGrid._pendingInitializations = window.ReviewHubGrid._pendingInitializations || [];
        window.ReviewHubGrid._pendingInitializations.push(config);
      } else {
        this.initWidget(config);
      }
    }
  };

  // Auto-initialize widgets from script tags
  function initializeWidgetsFromScripts() {
    const scriptTags = document.querySelectorAll('script[data-widget-id][src*="widget-grid.js"]');
    // Start each widget once. This runs up to three times while a page loads
    // (now, DOMContentLoaded, load); without the guard a widget fetched its reviews
    // and redrew itself each time. A container that isn't in the page yet is left
    // for a later pass, as before.
    const started = window.__reviewhubStarted || (window.__reviewhubStarted = new WeakSet());
    scriptTags.forEach(script => {
      if (started.has(script)) return;
      const waitFor = script.getAttribute('data-container-id');
      if (waitFor && !document.getElementById(waitFor) && document.readyState === 'loading') return;
      started.add(script);
      const config = {
        widgetId: script.getAttribute('data-widget-id'),
        containerId: script.getAttribute('data-container-id') || null,
        themeColor: script.getAttribute('data-theme-color') || undefined,
        shadow: script.getAttribute('data-shadow') || undefined,
        layout: script.getAttribute('data-layout') || 'grid',
        nocache: script.getAttribute('data-nocache') === 'true',
        t: script.getAttribute('data-t') || undefined,
        // Service filter: data-category="boiler" shows one service's reviews;
        // data-category-filter="true" adds buttons for the visitor to choose.
        category: script.getAttribute('data-category') || undefined,
        categoryFilter: script.getAttribute('data-category-filter') || undefined,
        _scriptTag: script
      };

      Object.keys(config).forEach(key => config[key] === undefined && delete config[key]);
      window.ReviewHubGrid.initWidget(config);
    });
  }

  function processPendingInitializations() {
    if (window.ReviewHubGrid._pendingInitializations) {
      window.ReviewHubGrid._pendingInitializations.forEach(config => window.ReviewHubGrid.initWidget(config));
      delete window.ReviewHubGrid._pendingInitializations;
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