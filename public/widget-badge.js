(function () {
  if (window.ReviewHubBadge && window.ReviewHubBadge.isInitialized) {
    if (typeof window.ReviewHubBadge.scanAndInitializeWidgets === 'function') {
      window.ReviewHubBadge.scanAndInitializeWidgets();
    }
    return;
  }

  const CONFIG = {
    // Where the API and the sibling widget scripts live. Resolved in this order so a
    // caching or minify plugin that copies this file onto the host site can't hijack it:
    //   1. an explicit data-api-domain attribute or window.REVIEWHUB_API_DOMAIN
    //   2. this script's own origin, but only when it is still served from the root of
    //      our domain. A copy at /wp-content/cache/min/1/widget-badge.js points every
    //      request back at the client's own server, which answers 404 for all of them.
    //   3. localhost during development
    //   4. the production default
    API_DOMAIN: (function () {
      const FILENAME = 'widget-badge.js';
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
    BADGE_SETTINGS: {
      INITIAL_REVIEW_COUNT: 12, // Show first 8 reviews initially in modal
      LOAD_MORE_INCREMENT: 6   // Load 6 more reviews each time
    }
  };

  window.ReviewHubBadge = {
    isInitialized: true,
    version: '1.0.0',
    buildId: Date.now(),
    _initializedWidgetIds: new Set(),

    // State tracking for modal pagination
    modalStates: new Map(),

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

    getDisplayAverageRating: function (data, reviews, platformSource) {
      const reviewList = reviews || [];

      if (platformSource === 'facebook') {
        if (data && data.averageRating !== undefined && data.averageRating !== null && data.averageRating !== '') {
          const avg = data.averageRating;
          return typeof avg === 'string' && avg.includes('%') ? avg : `${avg}%`;
        }
        const recommendedReviews = reviewList.filter(r => r.recommendationStatus === 'recommended').length;
        const percentage = reviewList.length > 0
          ? Math.round((recommendedReviews / reviewList.length) * 100)
          : 100;
        return `${percentage}%`;
      }

      if (data && data.averageRating !== undefined && data.averageRating !== null && data.averageRating !== '') {
        const parsed = parseFloat(data.averageRating);
        if (!isNaN(parsed)) return parsed.toFixed(1);
      }

      const ratedReviews = reviewList.filter(r => r.rating !== undefined && r.rating !== null && r.rating !== '');
      if (ratedReviews.length === 0) return '0.0';
      const sum = ratedReviews.reduce((acc, r) => acc + (parseFloat(r.rating) || 0), 0);
      return (sum / ratedReviews.length).toFixed(1);
    },

    generateRecommendationStatus: function (review) {
      // For Facebook reviews, show recommendation status instead of stars
      const recommendationStatus = review.recommendationStatus || '';
      if (recommendationStatus === 'recommended') {
        return '<div class="rh-badge-recommendation-status rh-badge-recommended"><i class="rh-fas rh-fa-thumbs-up"></i> Recommended</div>';
      } else if (recommendationStatus === 'not_recommended') {
        return '<div class="rh-badge-recommendation-status rh-badge-not-recommended"><i class="rh-fas rh-fa-thumbs-down"></i> Not Recommended</div>';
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

    // New function to fetch reviews with pagination
    fetchReviewsWithPagination: async function (widgetId, offset = 0, limit = 8) {
      const params = new URLSearchParams();
      params.append('limit', limit.toString());
      params.append('offset', offset.toString());
      params.append('layout', 'badge');

      const queryString = params.toString();
      const apiUrl = `${CONFIG.API_DOMAIN}/api/public/widget-data/${widgetId}?${queryString}`;
      const data = await this.fetchWithRetry(apiUrl);
      return data;
    },

    // New function to fetch all reviews for initial load
    fetchAllReviews: async function (widgetId) {
      const params = new URLSearchParams();
      params.append('limit', '100'); // Fetch a large number to get all reviews
      params.append('offset', '0');
      params.append('layout', 'badge');

      const queryString = params.toString();
      const apiUrl = `${CONFIG.API_DOMAIN}/api/public/widget-data/${widgetId}?${queryString}`;
      const data = await this.fetchWithRetry(apiUrl);
      return data;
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

    // Helper function to generate reviews HTML
    generateReviewsHtml: function (reviews, widgetSettings) {
      return reviews.map((review) => {
        const formattedDate = this.formatDate(review.postedAt);
        const initials = this.escapeHtml(this.getInitials(review.author));

        // Detect individual review source
        const reviewSource = this.detectReviewSource(review, widgetSettings);
        const reviewPlatformLogo = this.getPlatformLogo(reviewSource);
        const reviewPlatformName = reviewSource === 'facebook' ? 'Facebook' : 'Google';

        // Generate rating display based on platform
        let reviewRatingDisplay = '';
        if (reviewSource === 'facebook') {
          reviewRatingDisplay = this.generateRecommendationStatus(review);
        } else {
          const reviewStars = this.generateStars(review.rating || 0);
          reviewRatingDisplay = `<div class="reviewhub-badge-modal-review-rating">${reviewStars}</div>`;
        }

        return `
           <div class="reviewhub-badge-modal-review">
             <div class="reviewhub-badge-modal-review-header">
               ${review.profilePicture ?
            `<div class="reviewhub-badge-modal-review-avatar">${initials}</div>` :
            `<div class="reviewhub-badge-modal-review-avatar">${initials}</div>`
          }
               <div class="reviewhub-badge-modal-review-info">
                 <div class="reviewhub-badge-modal-review-author">${this.escapeHtml(review.author)}</div>
                 <div class="reviewhub-badge-modal-review-date-label">${widgetSettings.showDates}</div>
                   ${widgetSettings.showDates !== false && formattedDate ? `
                   <div class="reviewhub-badge-modal-review-date">
                  ${formattedDate}
                   </div>` : ''}
               </div>
             </div>
             ${reviewRatingDisplay}
            <div class="reviewhub-badge-modal-review-content">${this.escapeHtml(this.stripHtml(review.content || review.text || ''))}</div>
             <div class="reviewhub-badge-modal-review-source">
               <img src="${reviewPlatformLogo}" alt="${reviewPlatformName}" class="reviewhub-badge-modal-review-source-logo" />
               Posted on ${reviewPlatformName}
             </div>
           </div>
         `;
      }).join('');
    },

    injectStyles: function () {
      if (document.getElementById('reviewhub-badge-widget-styles')) return;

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
      style.id = 'reviewhub-badge-widget-styles';
      style.textContent = `
        /* Global styles */
        /* Only inside our own widget, never the client's page. */
        [class^="reviewhub-"] i, [class*=" reviewhub-"] i, [class^="rh-"] i, [class*=" rh-"] i {
            font-style: normal !important;
        }
        .reviewhub-badge-widget-container h1,
        .reviewhub-badge-widget-container h2,
        .reviewhub-badge-widget-container h3,
        .reviewhub-badge-widget-container h4,
        .reviewhub-badge-widget-container h5,
        .reviewhub-badge-widget-container h6 {
          margin: 0 !important;
          padding: 0 !important;
          font-weight: inherit !important;
          font-size: inherit !important;
          line-height: inherit !important;
          color: inherit !important;
        }
        
        .reviewhub-badge-widget-container p {
          margin: 0 !important;
          padding: 0 !important;
          font-size: inherit !important;
          line-height: inherit !important;
          color: inherit !important;
        }
        
        .reviewhub-badge-widget-container button {
          background: none !important;
          border: none !important;
          padding: 0 !important;
          margin: 0 !important;
          font-family: inherit !important;
          font-size: inherit !important;
          line-height: inherit !important;
          color: inherit !important;
          cursor: pointer !important;
        }
        
        .reviewhub-badge-widget-container a {
          color: inherit !important;
          text-decoration: none !important;
          background: none !important;
          border: none !important;
          padding: 0 !important;
          margin: 0 !important;
        }
        
        .reviewhub-badge-widget-container i {
          font-style: normal !important;
        }

        .reviewhub-badge-widget-container,
        .single-content .reviewhub-badge-widget-container {
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
          box-sizing: border-box;
          color: #111827;
          line-height: 1.5;
          margin: 0 auto !important;
          margin-left: auto !important;
          margin-right: auto !important;
          padding: 0 !important;
          padding-left: 0 !important;
          max-width: 100%;
          width: auto;
          display: block;
          float: none;
          -webkit-font-smoothing: antialiased;
          -moz-osx-font-smoothing: grayscale;
        }
        .single-content .reviewhub-badge-widget-container .reviewhub-badge-widget,
        .reviewhub-badge-widget-container .reviewhub-badge-widget {
          margin-left: auto !important;
          margin-right: auto !important;
        }
        .single-content .reviewhub-badge-widget-container img.reviewhub-badge-compact-logo,
        .reviewhub-badge-widget-container img.reviewhub-badge-compact-logo {
          width: 24px !important;
          height: 24px !important;
          max-width: 24px !important;
          margin: 0 !important;
          padding: 0 !important;
          float: none !important;
          display: inline-block !important;
          vertical-align: middle;
        }
        .single-content .reviewhub-badge-widget-container .reviewhub-badge-compact-stars,
        .reviewhub-badge-widget-container .reviewhub-badge-compact-stars {
          display: flex !important;
          justify-content: center !important;
          width: 100% !important;
          padding: 0 !important;
          margin: 0 !important;
        }
        .single-content .reviewhub-badge-widget-container .reviewhub-badge-compact-stars i,
        .reviewhub-badge-widget-container .reviewhub-badge-compact-stars i {
          font-style: normal !important;
          margin: 0 !important;
          padding: 0 !important;
        }
        .reviewhub-badge-widget-container *::before,
        .reviewhub-badge-widget-container *::after,
        .reviewhub-badge-widget-container * {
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
        .reviewhub-badge-loading {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          padding: 40px 20px;
          text-align: center;
          color: #6B7280;
        }
        .reviewhub-badge-spinner {
          width: 28px;
          height: 28px;
          border: 2px solid #F3F4F6;
          border-top: 2px solid var(--badge-theme-color, #3B82F6);
          border-radius: 50%;
          animation: rh-badge-spin 0.8s linear infinite;
          margin-bottom: 12px;
        }
        @keyframes rh-badge-spin {
          0% { transform: rotate(0deg); }
          100% { transform: rotate(360deg); }
        }

        /* Error state */
        .reviewhub-badge-error {
          padding: 30px 20px;
          text-align: center;
          background-color: #FEF2F2;
          border: 1px solid #FECACA;
          color: #DC2626;
          border-radius: 12px;
          font-weight: 500;
          font-size: 14px;
        }
        .reviewhub-badge-error-title {
          font-size: 1em;
          font-weight: 600;
          margin-bottom: 6px;
        }
        .reviewhub-badge-error-message {
          font-size: 0.85em;
          margin-bottom: 12px;
          opacity: 0.9;
        }
        .reviewhub-badge-retry-button {
          background-color: #DC2626;
          color: white;
          border: none;
          padding: 8px 16px;
          border-radius: 6px;
          cursor: pointer;
          font-weight: 500;
          font-size: 0.85em;
          transition: all 0.2s ease;
        }
        .reviewhub-badge-retry-button:hover {
          background-color: #B91C1C;
          transform: translateY(-1px);
        }

        /* Badge Widget Styles */
        .reviewhub-badge-widget {
          background: #FFFFFF;
          border-radius: 12px;
          box-shadow: 0 2px 5px rgba(0, 0, 0, 0.06), 0 1px 3px rgba(0, 0, 0, 0.04);
          margin: 10px;
          padding: 16px 20px;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          border: 1px solid #E5E7EB;
          width: 210px;
          min-width: 210px;
          max-width: 210px;
          height: 108px;
          min-height: 108px;
          max-height: 108px;
          box-sizing: border-box;
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
          transition: all 0.2s ease;
          position: relative;
          cursor: pointer;
        }

        .reviewhub-badge-widget:hover {
          transform: translateY(-1px);
          box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15), 0 2px 6px rgba(0, 0, 0, 0.08);
        }

        .reviewhub-badge-compact-header {
          display: flex;
          align-items: center;
          gap: 8px;
          margin-bottom: 8px;
          width: 100%;
          justify-content: center;
        }

        .reviewhub-badge-compact-logo {
          width: 24px;
          height: 24px;
          border-radius: 4px;
          flex-shrink: 0;
        }

        .reviewhub-badge-compact-title {
          font-weight: 500;
          font-size: 0.9rem;
          color: #374151;
          margin: 0;
        }

        .reviewhub-badge-compact-rating {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 8px;
          width: 100%;
          min-height: 48px;
          justify-content: center;
        }

        .reviewhub-badge-compact-rating-visual {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 100%;
          height: 24px;
          min-height: 24px;
        }

        .reviewhub-badge-compact-stars {
          color: #f5ca0b;
          font-size: 1.1rem;
          letter-spacing: 1px;
          line-height: 1;
          display: flex;
          gap: 1px;
          align-items: center;
          justify-content: center;
        }

        .reviewhub-badge-compact-text {
          font-size: 0.85rem;
          font-weight: 600;
          color: #111827;
          line-height: 1.2;
          text-align: center;
          min-height: 34px;
          max-height: 34px;
          display: flex;
          align-items: center;
          justify-content: center;
          width: 100%;
        }

        .reviewhub-badge-compact-number {
          font-size: 1.2rem;
          font-weight: 700;
          color: #111827;
          line-height: 1;
        }

        .reviewhub-badge-compact-number-visual {
          font-size: 1.1rem;
          font-weight: 700;
          line-height: 24px;
        }

        .reviewhub-badge-compact-label {
          font-size: 0.8rem;
          font-weight: 500;
          color: #6B7280;
          margin-top: 2px;
        }

        /* Legacy styles - keeping for backwards compatibility but unused in compact design */
        .reviewhub-badge-header {
          display: flex;
          align-items: center;
          gap: 10px;
          margin-bottom: 8px;
        }

        .reviewhub-badge-logo {
          width: 32px;
          height: 32px;
          border-radius: 6px;
          display: flex;
          align-items: center;
          justify-content: center;
        }

        .reviewhub-badge-title {
          font-weight: 600;
          font-size: 1.1rem;
          color: #1F2937;
          margin: 0;
        }

        .reviewhub-badge-divider {
          width: 100%;
          height: 1px;
          background: linear-gradient(90deg, transparent 0%, #E5E7EB 50%, transparent 100%);
          margin: 12px 0 16px 0;
        }

        .reviewhub-badge-rating-container {
          display: flex;
          align-items: center;
          justify-content: center;
          margin-bottom: 6px;
          gap: 8px;
        }

        .reviewhub-badge-rating-number {
          font-size: 1.5rem;
          font-weight: 700;
          color: #1F2937;
          line-height: 1;
        }

        .reviewhub-badge-stars {
          color: rgb(245, 202, 11);
          font-size: 1.4rem;
          letter-spacing: 1px;
          line-height: 1;
          display: flex;
          gap: 2px;
        }

        /* Facebook recommendation status styles */
        .rh-badge-recommendation-status {
          display: flex;
          align-items: center;
          justify-content: start;
          gap: 6px;
          font-size: 1rem;
          font-weight: 600;
          letter-spacing: 0.5px;
          line-height: 1;
          padding: 4px 0;
          gap: 4px;

        }

        .rh-badge-recommended {
          color: #16A34A;
        }

        .rh-badge-not-recommended {
          color: #DC2626;
        }

        .rh-badge-recommendation-status i {
          font-size: 1.1rem;
          text-decoration: none;
        }

        .reviewhub-badge-actions {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 12px;
          margin-bottom: 12px;
          width: 100%;
        }

        .reviewhub-badge-review-link {
          color: #6B7280;
          text-decoration: none;
          font-size: 0.85rem;
          font-weight: 500;
          background: none;
          border: none;
          cursor: pointer;
          padding: 8px 16px;
          border-radius: 8px;
          transition: all 0.2s ease;
          display: inline-flex;
          align-items: center;
          gap: 4px;
          border: 1px solid #E5E7EB;
          background: #FAFBFC;
        }

        .reviewhub-badge-review-link:hover {
          color: var(--badge-theme-color, #3B82F6);
          background: var(--badge-theme-color-light, #EFF6FF);
          border-color: var(--badge-theme-color, #3B82F6);
          transform: translateY(-1px);
        }

        .reviewhub-badge-write-review {
          background: var(--badge-theme-color, #3B82F6);
          color: white;
          text-decoration: none;
          font-size: 0.9rem;
          font-weight: 600;
          padding: 10px 20px;
          border-radius: 8px;
          transition: all 0.2s ease;
          display: inline-block;
          text-align: center;
          width: 100%;
          border: none;
          cursor: pointer;
        }

        .reviewhub-badge-write-review:hover {
          background: var(--badge-theme-color-dark, #2563EB);
          transform: translateY(-1px);
          box-shadow: 0 4px 12px rgba(59, 130, 246, 0.3);
        }

        /* Modal styles */
        .reviewhub-badge-modal-overlay {
          position: fixed;
          top: 0;
          left: 0;
          width: 100%;
          height: 100%;
          background-color: rgba(0, 0, 0, 0.6);
          backdrop-filter: blur(4px);
          display: flex;
          align-items: stretch;
          justify-content: flex-start;
          z-index: 9999;
          opacity: 0;
          visibility: hidden;
          transition: all 0.3s ease;
        }
        .reviewhub-badge-modal-overlay.visible {
          opacity: 1;
          visibility: visible;
        }

        .reviewhub-badge-modal-panel {
          background: #fff;
          border-radius: 0 20px 20px 0;
          max-width: 440px;
          width: 100%;
          height: 100vh;
          overflow-y: auto;
          box-shadow: 4px 0 32px rgba(0,0,0,0.15);
          position: relative;
          padding: 32px 24px;
          transform: translateX(-100%);
          transition: transform 0.35s cubic-bezier(0.4,0,0.2,1);
          display: flex;
          flex-direction: column;
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
        }

        .reviewhub-badge-modal-overlay.visible .reviewhub-badge-modal-panel {
          transform: translateX(0);
        }

        .reviewhub-badge-modal-close {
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

        .reviewhub-badge-modal-close:hover {
          background-color: #E5E7EB;
          color: #374151;
          transform: scale(1.05);
          padding: 20px !important;
        }

        .reviewhub-badge-modal-panel .reviewhub-badge-modal-title {
            font-size: 1.4rem !important;
            line-height: 1.2 !important;
            font-weight: 700;
            margin-top: 0 !important;
            margin-bottom: 24px !important;
            color: #1F2937;
        }

        .reviewhub-badge-modal-summary {
          background: #F9FAFB;
          border-radius: 12px;
          padding: 20px;
          margin-bottom: 24px;
          border: 1px solid #E5E7EB;
        }

        .reviewhub-badge-modal-summary-header {
          display: flex;
          align-items: center;
          margin-bottom: 12px;
          gap: 10px;
        }

        .reviewhub-badge-modal-summary-logo {
          width: 28px;
          height: 28px;
        }

        .reviewhub-badge-modal-panel .reviewhub-badge-modal-summary-title {
          font-weight: 600;
          font-size: 1.1rem !important;
          color: #1F2937;
          margin: 0 !important;
        }

        .reviewhub-badge-modal-summary-rating {
          display: flex;
          align-items: center;
          gap: 8px;
          margin-bottom: 16px;
        }

        .reviewhub-badge-modal-summary-number {
          font-size: 1.2rem;
          font-weight: 700;
          color: #1F2937;
        }

        .reviewhub-badge-modal-summary-stars {
          color: rgb(245, 202, 11);
          font-size: 1.1rem;
          letter-spacing: 2px;
          display: flex;
          gap: 2px;
        }

        .reviewhub-badge-modal-summary-count {
          color: #6B7280;
          font-size: 0.95rem;
        }

        .reviewhub-badge-modal-cta {
          background: var(--badge-theme-color, #3B82F6);
          color: #fff;
          border-radius: 10px;
          font-weight: 600;
          font-size: 1rem;
          text-decoration: none;
          transition: background 0.2s ease-in-out;
          text-align: center;
          width: 100%;
          padding: 12px 0px;
          display: none;
          border: none;
          cursor: pointer;
        }

        .reviewhub-badge-modal-cta:hover {
          background: var(--badge-theme-color-dark, #2563EB);
        }

        .reviewhub-badge-modal-reviews {
          max-height: 60vh;
          overflow-y: auto;
          padding-right: 8px;
        }

        .reviewhub-badge-modal-review {
          background: #fff;
          border-radius: 12px;
          padding: 18px;
          border: 1px solid #F3F4F6;
          margin-bottom: 16px;
          box-shadow: 0 2px 8px rgba(0,0,0,0.04);
          transition: all 0.2s ease;
        }
        .reviewhub-badge-modal-review-date-label{
          display: none;
        }
        
        .reviewhub-badge-modal-review:hover {
          box-shadow: 0 4px 12px rgba(0,0,0,0.08);
          transform: translateY(-1px);
        }

        .reviewhub-badge-modal-review-header {
          display: flex;
          align-items: center;
          margin-bottom: 10px;
          gap: 12px;
        }

        .reviewhub-badge-modal-review-avatar {
          width: 40px;
          height: 40px;
          border-radius: 50%;
          border: 2px solid #E5E7EB;
          object-fit: cover;
          background: linear-gradient(135deg, #667EEA 0%, #764BA2 100%);
          display: flex;
          align-items: center;
          justify-content: center;
          font-weight: 600;
          color: white;
          font-size: 0.9rem;
        }

        .reviewhub-badge-modal-review-info {
          flex: 1;
        }

        .reviewhub-badge-modal-review-author {
          font-weight: 600;
          color: #1F2937;
          font-size: 1rem;
          margin: 0 0 2px 0;
        }

        .reviewhub-badge-modal-review-date {
          font-size: 0.85rem;
          color: #6B7280;
          margin: 0;
        }

        .reviewhub-badge-modal-review-rating {
          color: rgb(245, 202, 11);
          font-size: 1rem;
          margin-bottom: 8px;
          letter-spacing: 2px;
          display: flex;
          gap: 2px;
        }

        .reviewhub-badge-modal-review-content {
          color: #374151;
          font-size: 0.95rem;
          margin-bottom: 8px;
          line-height: 1.6;
        }

        .reviewhub-badge-modal-review-source {
          display: flex;
          align-items: center;
          font-size: 0.8rem;
          color: #6B7280;
          gap: 4px;
        }

        .reviewhub-badge-modal-review-source-logo {
          width: 14px;
          height: 14px;
        }

        /* Load More Button Styles for Modal */
        .reviewhub-badge-modal-load-more-container {
          display: flex;
          justify-content: center;
          margin-top: 24px;
          padding-top: 16px;
          border-top: 1px solid #E5E7EB;
        }

        .reviewhub-badge-modal-load-more-btn {
          background: var(--badge-theme-color, #3B82F6);
          color: white;
          border: none;
          padding: 12px 24px;
          border-radius: 8px;
          font-size: 0.9rem;
          font-weight: 600;
          cursor: pointer;
          transition: all 0.3s ease;
          box-shadow: 0 2px 8px rgba(59, 130, 246, 0.15);
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
        }

        .reviewhub-badge-modal-load-more-btn:hover {
          background: var(--badge-theme-color-dark, #2563EB);
          transform: translateY(-1px);
          box-shadow: 0 4px 12px rgba(59, 130, 246, 0.25);
        }

        .reviewhub-badge-modal-load-more-btn:disabled {
          opacity: 0.7 !important;
          cursor: not-allowed !important;
          transform: none !important;
          background: #9CA3AF !important;
          color: #6B7280 !important;
        }

        .reviewhub-badge-modal-load-more-btn:disabled:hover {
          background: #9CA3AF !important;
          transform: none !important;
          box-shadow: 0 2px 8px rgba(156, 163, 175, 0.15) !important;
          color: #6B7280 !important;
        }

        /* Mobile responsive */
        @media (max-width: 640px) {
          .reviewhub-badge-widget {
            width: 210px;
            min-width: 210px;
            max-width: 210px;
            height: 108px;
            min-height: 108px;
            max-height: 108px;
            padding: 14px 16px;
            margin: 8px;
          }

          .reviewhub-badge-compact-header {
            margin-bottom: 8px;
          }

          .reviewhub-badge-compact-logo {
            width: 20px;
            height: 20px;
          }

          .reviewhub-badge-compact-title {
            font-size: 0.85rem;
          }

          .reviewhub-badge-compact-stars {
            font-size: 1rem;
          }

          .reviewhub-badge-compact-text {
            font-size: 0.8rem;
          }

          .reviewhub-badge-compact-number {
            font-size: 1.1rem;
          }

          .reviewhub-badge-modal-panel {
            max-width: 100%;
            border-radius: 0;
            padding: 24px 20px;
          }

          .reviewhub-badge-modal-panel .reviewhub-badge-modal-title {
            font-size: 1.2rem;
          }

          .reviewhub-badge-modal-reviews {
            max-height: 55vh;
          }

          .reviewhub-badge-modal-review {
            padding: 14px;
          }

          .reviewhub-badge-modal-review-avatar {
            width: 36px;
            height: 36px;
            font-size: 0.8rem;
          }
        }
          /* Only inside our own widget, never the client's page. */
          [class^="reviewhub-"] i, [class*=" reviewhub-"] i, [class^="rh-"] i, [class*=" rh-"] i {
          font-style: normal !important;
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
      const themeColor = config.themeColor || '#3B82F6';
      container.style.setProperty('--badge-theme-color', themeColor);
      container.style.setProperty('--badge-theme-color-dark', this.darkenColor(themeColor, 15));
      container.style.setProperty('--badge-theme-color-light', this.lightenColor(themeColor, 80));

      container.innerHTML = `
        <div class="reviewhub-badge-error">
          <div class="reviewhub-badge-error-title">⚠️ Oops! Something went wrong.</div>
          <div class="reviewhub-badge-error-message">We couldn't load the reviews at the moment. Please try again later.</div>
          ${retryCallback ? '<button class="reviewhub-badge-retry-button">Try Again</button>' : ''}
        </div>
      `;
      if (retryCallback) {
        const retryButton = container.querySelector('.reviewhub-badge-retry-button');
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

    renderWidget: function (container, data, config) {
      const { widgetSettings, reviews, businessName, businessUrlLink, totalReviewCount, totalFilteredReviewCount } = data;
      // Filter reviews based on widget settings
      const filteredReviews = this.filterReviews(reviews, widgetSettings);
      const hasRawReviews = Array.isArray(reviews) && reviews.length > 0;
      const reviewsForDisplay = (Array.isArray(filteredReviews) && filteredReviews.length > 0)
        ? filteredReviews
        : (hasRawReviews ? reviews : filteredReviews);
      // Detect platform from first review or widget settings
      const platformSource = reviewsForDisplay.length > 0 ? this.detectReviewSource(reviewsForDisplay[0], widgetSettings) : 'google';
      const platformLogo = this.getPlatformLogo(platformSource);
      const platformName = platformSource === 'facebook' ? 'Facebook' : 'Google';

      // Get appropriate theme color
      const userThemeColor = config.themeColor || widgetSettings.themeColor;
      const themeColor = this.getPlatformThemeColor(platformSource, userThemeColor);

      container.style.setProperty('--badge-theme-color', themeColor);
      container.style.setProperty('--badge-theme-color-dark', this.darkenColor(themeColor, 15));
      container.style.setProperty('--badge-theme-color-light', this.lightenColor(themeColor, 90));

      if (!reviewsForDisplay || reviewsForDisplay.length === 0) {
        container.innerHTML = '<div class="reviewhub-badge-error"><div class="reviewhub-badge-error-title">No reviews to display.</div><div class="reviewhub-badge-error-message">Check back later or add some reviews!</div></div>';
        return;
      }

      let avgRating, reviewCount, displayText;
      reviewCount = (typeof totalReviewCount === 'number') ? totalReviewCount : reviewsForDisplay.length;
      avgRating = this.getDisplayAverageRating(data, reviews, platformSource);
      displayText = 'Stars';

      const reviewText = reviewCount === 1 ? 'review' : 'reviews';

      let ratingVisual = '';
      if (platformSource === 'google') {
        ratingVisual = `<div class="reviewhub-badge-compact-stars">${this.generateStars(parseFloat(avgRating))}</div>`;
      } else {
        ratingVisual = `<span class="reviewhub-badge-compact-number reviewhub-badge-compact-number-visual">${avgRating}</span>`;
      }

      const ratingSubtext = platformSource === 'google'
        ? `${avgRating} ${displayText} | ${reviewCount} ${reviewText}`
        : `${reviewCount} ${reviewText}`;

      const ratingDisplay = `
        <div class="reviewhub-badge-compact-rating">
          <div class="reviewhub-badge-compact-rating-visual">${ratingVisual}</div>
          <span class="reviewhub-badge-compact-text">${ratingSubtext}</span>
        </div>
      `;

      const badgeHtml = `
        <div class="reviewhub-badge-widget reviewhub-badge-modal-btn" role="button" tabindex="0" aria-label="View ${reviewCount} reviews">
          <div class="reviewhub-badge-compact-header">
            <img src="${platformLogo}" alt="${platformName}" class="reviewhub-badge-compact-logo" />
            <span class="reviewhub-badge-compact-title">${platformName} Reviews</span>
          </div>
          ${ratingDisplay}
        </div>
      `;

      container.innerHTML = badgeHtml;
      this.attachModalEventListener(container, { ...data, reviews: reviewsForDisplay }, config);
    },

    attachModalEventListener: function (container, data, config) {
      const modalBtn = container.querySelector('.reviewhub-badge-modal-btn');
      if (!modalBtn) return;

      const openModal = async (e) => {
        e.preventDefault();
        await this.showReviewsModal(data, config);
      };

      modalBtn.addEventListener('click', openModal);

      // Add keyboard support for accessibility
      modalBtn.addEventListener('keydown', async (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          await openModal(e);
        }
      });
    },

    showReviewsModal: async function (data, config) {
      const { widgetSettings, reviews, businessName, businessUrlLink, totalReviewCount, totalFilteredReviewCount } = data;

      // Initialize modal state for pagination
      const modalId = `modal-${config.widgetId}`;
      const initialCount = (widgetSettings && typeof widgetSettings.initialReviewCount === 'number' && widgetSettings.initialReviewCount > 0)
        ? widgetSettings.initialReviewCount
        : CONFIG.BADGE_SETTINGS.INITIAL_REVIEW_COUNT;

      if (!this.modalStates.has(modalId)) {
        this.modalStates.set(modalId, {
          loadedReviews: reviews || [],
          currentOffset: reviews ? reviews.length : 0,
          totalReviews: totalReviewCount || totalFilteredReviewCount || (reviews ? reviews.length : 0), // Match the badge button count (totalReviewCount) so the displayed number stays consistent
          displayCount: Math.min(initialCount, (reviews ? reviews.length : 0)),
          isFetching: false
        });
      }

      const modalState = this.modalStates.get(modalId);

      // Filter reviews based on widget settings
      const filteredReviews = this.filterReviews(modalState.loadedReviews, widgetSettings);

      // Detect platform from first review or widget settings
      const platformSource = filteredReviews.length > 0 ? this.detectReviewSource(filteredReviews[0], widgetSettings) : 'google';
      const platformLogo = this.getPlatformLogo(platformSource);
      const platformName = platformSource === 'facebook' ? 'Facebook' : 'Google';

      let avgRating, reviewCount, summaryRatingDisplay;
      reviewCount = modalState.totalReviews || filteredReviews.length;
      avgRating = this.getDisplayAverageRating(data, reviews, platformSource);

      if (platformSource === 'facebook') {
        summaryRatingDisplay = `<span class="reviewhub-badge-modal-summary-number">${avgRating}</span>`;
      } else {
        const stars = this.generateStars(parseFloat(avgRating));
        summaryRatingDisplay = `
          <span class="reviewhub-badge-modal-summary-number">${avgRating}</span>
          <span class="reviewhub-badge-modal-summary-stars">${stars}</span>
        `;
      }

      // Determine review URL
      let reviewUrl;
      if (businessUrlLink) {
        reviewUrl = businessUrlLink;
      } else if (widgetSettings.businessUrl?.url) {
        reviewUrl = widgetSettings.businessUrl.url;
      } else if (businessName) {
        const searchBase = platformSource === 'facebook' ? 'https://www.facebook.com/search/top?q=' : 'https://www.google.com/maps/search/';
        reviewUrl = `${searchBase}${encodeURIComponent(businessName)}+reviews`;
      } else {
        reviewUrl = platformSource === 'facebook' ? 'https://www.facebook.com' : 'https://www.google.com/maps';
      }

      // Keep modal behavior same as widget-bar.js:
      // show all currently loaded reviews, and use server total for "has more"
      const currentDisplayCount = modalState.loadedReviews.length;
      const reviewsToShow = modalState.loadedReviews;
      const hasMoreReviews = modalState.totalReviews > modalState.loadedReviews.length;

      const reviewsHtml = this.generateReviewsHtml(reviewsToShow, widgetSettings);

      // Generate load more button - only show if there are more reviews to load
      const loadMoreButton = hasMoreReviews ?
        `<div class="reviewhub-badge-modal-load-more-container">
           <button class="reviewhub-badge-modal-load-more-btn" data-action="load-more">Load More Reviews</button>
         </div>` :
        `<div class="reviewhub-badge-modal-load-more-container">
           <button class="reviewhub-badge-modal-load-more-btn" data-action="load-more" disabled>No More Reviews</button>
         </div>`;

      const modalHtml = `
        <div class="reviewhub-badge-modal-overlay">
          <div class="reviewhub-badge-modal-panel">
            <button class="reviewhub-badge-modal-close" aria-label="Close modal">&times;</button>
            
            <h2 class="reviewhub-badge-modal-title">What our customers say</h2>
            
            <div class="reviewhub-badge-modal-summary">
              <div class="reviewhub-badge-modal-summary-header">
                <img src="${platformLogo}" alt="${platformName}" class="reviewhub-badge-modal-summary-logo" />
                <h3 class="reviewhub-badge-modal-summary-title">${platformName} Reviews</h3>
              </div>
              <div class="reviewhub-badge-modal-summary-rating">
                ${summaryRatingDisplay}
                <span class="reviewhub-badge-modal-summary-count">(${reviewCount})</span>
              </div>
              <a href="${reviewUrl}" 
                 target="_blank" 
                 rel="noopener noreferrer" 
                 class="reviewhub-badge-modal-cta">
                Review us on ${platformName}
              </a>
            </div>
            
            <div class="reviewhub-badge-modal-reviews">
              ${reviewsHtml}
            </div>
            ${loadMoreButton}
          </div>
        </div>
      `;

      const modalElement = document.createElement('div');
      modalElement.innerHTML = modalHtml;
      document.body.appendChild(modalElement);
      document.body.style.overflow = 'hidden';

      const overlay = modalElement.querySelector('.reviewhub-badge-modal-overlay');
      const closeBtn = modalElement.querySelector('.reviewhub-badge-modal-close');
      const loadMoreBtn = modalElement.querySelector('.reviewhub-badge-modal-load-more-btn');

      // Show modal with animation
      setTimeout(() => overlay.classList.add('visible'), 10);

      const closeModal = () => {
        overlay.classList.remove('visible');
        setTimeout(() => {
          document.body.removeChild(modalElement);
          document.body.style.overflow = '';
          // Clean up modal state when closing
          this.modalStates.delete(modalId);
        }, 350);
      };

      // Load more functionality
      if (loadMoreBtn) {
        loadMoreBtn.addEventListener('click', async (e) => {
          e.preventDefault();
          if (modalState.isFetching) return;

          modalState.isFetching = true;
          loadMoreBtn.textContent = 'Loading...';
          loadMoreBtn.disabled = true;

          try {
            // Fetch more reviews from the server
            const newData = await this.fetchReviewsWithPagination(
              config.widgetId,
              modalState.loadedReviews.length, // Use current count as offset
              CONFIG.BADGE_SETTINGS.LOAD_MORE_INCREMENT
            );

            if (newData && newData.reviews && newData.reviews.length > 0) {
              // Append new reviews to the loaded reviews
              modalState.loadedReviews = [...modalState.loadedReviews, ...newData.reviews];
              modalState.displayCount = modalState.loadedReviews.length;

              // Update total if provided (keep totalReviewCount to match the badge button count)
              if (newData.totalReviewCount || newData.totalFilteredReviewCount) {
                modalState.totalReviews = newData.totalReviewCount || newData.totalFilteredReviewCount;
              }

              // Update the reviews section without recreating the modal
              const reviewsContainer = modalElement.querySelector('.reviewhub-badge-modal-reviews');
              const newReviewsHtml = this.generateReviewsHtml(
                modalState.loadedReviews,
                widgetSettings
              );
              reviewsContainer.innerHTML = newReviewsHtml;

              // Check if there are more reviews to load from server
              const hasMoreReviews = modalState.totalReviews > modalState.loadedReviews.length;

          ;

              if (!hasMoreReviews) {
                loadMoreBtn.textContent = 'No More Reviews';
                loadMoreBtn.disabled = true;
                loadMoreBtn.style.opacity = '0.7';
                loadMoreBtn.style.cursor = 'not-allowed';
              } else {
                loadMoreBtn.textContent = 'Load More Reviews';
                loadMoreBtn.disabled = false;
                loadMoreBtn.style.opacity = '1';
                loadMoreBtn.style.cursor = 'pointer';
              }
            } else {
              // No more reviews available
              loadMoreBtn.textContent = 'No More Reviews';
              loadMoreBtn.disabled = true;
            }
          } catch (error) {
            console.error('Error loading more reviews:', error);
            loadMoreBtn.textContent = 'Load More Reviews';
            loadMoreBtn.disabled = false;
          } finally {
            modalState.isFetching = false;
          }
        });
      }

      closeBtn.addEventListener('click', closeModal);
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) closeModal();
      });

      const handleEscape = (e) => {
        if (e.key === 'Escape') {
          closeModal();
          document.removeEventListener('keydown', handleEscape);
        }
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
        layout: 'badge',
        ...userConfig
      };

      if (!config.widgetId) {
        return;
      }

      if (this._initializedWidgetIds.has(config.widgetId)) {
        return;
      }

      this.injectStyles();

      if (config.containerId) {
        container = document.getElementById(config.containerId);
        if (!container) {
          const errDiv = document.createElement('div');
          errDiv.className = 'reviewhub-badge-widget-container';
          this.showError(errDiv, new Error(`Container #${config.containerId} not found.`), config, null);
          document.body.insertAdjacentElement('beforeend', errDiv);
          return;
        }
      } else if (config._scriptTag) {
        const nextEl = config._scriptTag.nextElementSibling;
        if (nextEl && nextEl.classList && nextEl.classList.contains('reviewhub-badge-widget-container')) {
          if (nextEl.getAttribute('data-rh-rendered') === 'true') {
            return;
          }
          container = nextEl;
        } else {
          container = document.createElement('div');
          config._scriptTag.parentNode.insertBefore(container, config._scriptTag.nextSibling);
        }
        config._scriptTag.setAttribute('data-rh-badge-initialized', 'true');
      } else {
        return;
      }

      container.className = 'reviewhub-badge-widget-container';
      this.applyShadowSetting(container, config.shadow);
      container.setAttribute('data-rh-widget-id', config.widgetId);
      container.innerHTML = `
        <div class="reviewhub-badge-loading">
          <div class="reviewhub-badge-spinner"></div>
          <div>Loading reviews...</div>
        </div>
      `;

      container.style.setProperty('--badge-theme-color', config.themeColor);
      container.style.setProperty('--badge-theme-color-dark', this.darkenColor(config.themeColor, 15));
      container.style.setProperty('--badge-theme-color-light', this.lightenColor(config.themeColor, 90));

      if (!config.widgetId) {
        this.showError(container, new Error('Widget ID is missing.'), config, null);
        return;
      }

      const params = new URLSearchParams();
      if (config.nocache) params.append('nocache', 'true');
      if (config.t) params.append('t', config.t);
      const queryString = params.toString();
      const apiUrl = `${CONFIG.API_DOMAIN}/api/public/widget-data/${config.widgetId}${queryString ? '?' + queryString : ''}`;

      const retryLoad = () => {
        this._initializedWidgetIds.delete(config.widgetId);
        container.innerHTML = '';
        this.initWidget(config);
      };

      try {
        let data;
        const widgetId = config.widgetId;

        // Check for pre-fetched data from widget.js
        if (window.ReviewHubMain && window.ReviewHubMain.dataCache && window.ReviewHubMain.dataCache.has(widgetId)) {
          try {
            
            data = await window.ReviewHubMain.dataCache.get(widgetId);
          } catch (e) {
            console.warn(`[ReviewHubBadge] Pre-fetch lookup failed for ${widgetId}, falling back...`);
          }
        }

        if (!data) {
          data = await this.fetchWithRetry(apiUrl);
        }

        if (data && data.reviews) {
          data.widgetSettings = data.widgetSettings || {};
          this.renderWidget(container, data, config);
          container.setAttribute('data-rh-rendered', 'true');
          this._initializedWidgetIds.add(config.widgetId);
        } else {
          throw new Error('No reviews data received from API.');
        }
      } catch (error) {
        this.showError(container, error, config, retryLoad);
      }
    },

    scanAndInitializeWidgets: function () {
      const scriptTags = document.querySelectorAll('script[data-widget-id][src*="widget-badge.js"]');

      scriptTags.forEach((script) => {
        if (script.getAttribute('data-rh-badge-initialized') === 'true') {
          return;
        }

        const widgetId = script.getAttribute('data-widget-id') || script.getAttribute('data-reviewhub-widget-id');
        if (!widgetId) {
          return;
        }

        if (window.ReviewHubBadge._initializedWidgetIds.has(widgetId)) {
          return;
        }

        const config = {
          widgetId: widgetId,
          containerId: script.getAttribute('data-container-id') || null,
          themeColor: script.getAttribute('data-theme-color') || undefined,
        shadow: script.getAttribute('data-shadow') || undefined,
          layout: script.getAttribute('data-layout') || 'badge',
          nocache: script.getAttribute('data-nocache') === 'true',
          t: script.getAttribute('data-t') || undefined,
          _scriptTag: script
        };

        Object.keys(config).forEach(key => config[key] === undefined && delete config[key]);
        window.ReviewHubBadge.initWidget(config);
      });
    },

    // Public init method
    init: function (userConfig) {
      const config = typeof userConfig === 'string' ? { widgetId: userConfig } : userConfig;

      if (document.readyState === 'loading') {
        window.ReviewHubBadge._pendingInitializations = window.ReviewHubBadge._pendingInitializations || [];
        window.ReviewHubBadge._pendingInitializations.push(config);
      } else {
        this.initWidget(config);
      }
    }
  };

  function initializeWidgetsFromScripts() {
    window.ReviewHubBadge.scanAndInitializeWidgets();
  }

  function processPendingInitializations() {
    if (window.ReviewHubBadge._pendingInitializations) {
      window.ReviewHubBadge._pendingInitializations.forEach(config => window.ReviewHubBadge.initWidget(config));
      delete window.ReviewHubBadge._pendingInitializations;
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