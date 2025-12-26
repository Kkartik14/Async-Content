import axios from 'axios';
import * as cheerio from 'cheerio';

const MIN_CONTENT_LENGTH = 100;
const MAX_CONTENT_LENGTH = 15000;
const FETCH_TIMEOUT = 30000;

export class ContentService {
  /**
   * Fetch and extract text from URL
   */
  async fetchUrlContent(url: string): Promise<string> {
    try {
      const response = await axios.get(url, {
        timeout: FETCH_TIMEOUT,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; ContentSummarizer/1.0)',
          'Accept': 'text/html,application/xhtml+xml',
        },
        maxRedirects: 5,
        maxContentLength: 5 * 1024 * 1024,
      });

      if (typeof response.data !== 'string') {
        throw new Error('URL did not return HTML');
      }

      return this.extractText(response.data);
    } catch (error) {
      throw this.handleFetchError(error);
    }
  }

  /**
   * Extract readable text from HTML
   */
  private extractText(html: string): string {
    const $ = cheerio.load(html);

    // Remove non-content elements
    const removeSelectors = [
      'script', 'style', 'nav', 'header', 'footer', 'aside',
      'noscript', 'iframe', 'img', 'svg', 'video', 'audio',
      '.nav', '.navbar', '.header', '.footer', '.sidebar',
      '.ad', '.ads', '.advertisement', '.cookie-banner',
      '[role="navigation"]', '[role="banner"]',
    ];
    $(removeSelectors.join(', ')).remove();

    // Find main content
    const contentSelectors = [
      'article', '[role="main"]', 'main',
      '.post-content', '.article-content', '.entry-content',
      '.content', '#content', 'body',
    ];

    let content = '';
    for (const selector of contentSelectors) {
      const text = $(selector).text();
      if (text.trim().length >= MIN_CONTENT_LENGTH) {
        content = text;
        break;
      }
    }

    // Clean up
    content = content.replace(/\s+/g, ' ').trim();

    if (content.length < MIN_CONTENT_LENGTH) {
      throw new Error('Could not extract meaningful content from URL');
    }

    if (content.length > MAX_CONTENT_LENGTH) {
      content = content.substring(0, MAX_CONTENT_LENGTH) + '...';
    }

    return content;
  }

  /**
   * Handle fetch errors
   */
  private handleFetchError(error: unknown): Error {
    if (axios.isAxiosError(error)) {
      if (error.code === 'ECONNABORTED') {
        return new Error('URL fetch timeout');
      }
      if (error.response?.status === 404) {
        return new Error('URL not found (404)');
      }
      if (error.response?.status === 403) {
        return new Error('Access forbidden (403)');
      }
      return new Error(`Failed to fetch URL: ${error.message}`);
    }
    return error instanceof Error ? error : new Error('Unknown fetch error');
  }
}

export const contentService = new ContentService();
