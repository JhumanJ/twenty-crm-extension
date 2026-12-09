import type { LinkedInProfileData, LinkedInCompanyData, LinkedInData } from '../types';
import { splitPersonName } from './matching';

// Detect page type from URL
export function getLinkedInPageType(url: string): 'person' | 'company' | null {
  if (url.includes('linkedin.com/in/')) {
    return 'person';
  }
  if (url.includes('linkedin.com/company/')) {
    return 'company';
  }
  return null;
}

// Extract LinkedIn profile identifier from URL
export function getLinkedInIdentifier(url: string): string | null {
  const personMatch = url.match(/linkedin\.com\/in\/([^/?]+)/);
  if (personMatch) return personMatch[1];
  
  const companyMatch = url.match(/linkedin\.com\/company\/([^/?]+)/);
  if (companyMatch) return companyMatch[1];
  
  return null;
}

// Canonical profile or company URL, without subpages such as /home/ or /details/...
function getCanonicalUrl(pageType: 'person' | 'company'): string {
  const identifier = getLinkedInIdentifier(window.location.href);
  if (!identifier) return window.location.href.split('?')[0];
  return `https://www.linkedin.com/${pageType === 'person' ? 'in' : 'company'}/${identifier}/`;
}

// LinkedIn's 2026 redesign uses hashed class names (e.g. "fa4lje"), so the
// helpers below read the top card by structure and visible text instead.

// The profile top card is the section holding the "Contact info" link
function findPersonTopCard(): Element | null {
  return (
    document.querySelector('main a[href*="/overlay/contact-info/"]')?.closest('section') ||
    document.querySelector('main section h2')?.closest('section') ||
    null
  );
}

// Visible text of an element's paragraphs, in page order, without "·" separators
function getParagraphTexts(root: Element): string[] {
  return Array.from(root.querySelectorAll('p'))
    .map((p) => p.textContent?.trim().replace(/\s+/g, ' ') || '')
    .filter((text) => text && text !== '·');
}

// Lines of the top card that are not the headline: pronouns, connection
// degree, badges, follower counts
const NOT_A_HEADLINE =
  /^(?:·\s*)?(?:(?:she|he|they|ze|xe)\s*\/\s*\w+(?:\s*\/\s*\w+)?|(?:1st|2nd|3rd\+?)|[\d,.]+[KM]?\+?\s+(?:followers?|connections?)|\d+\+?\s+connections?|verified|premium|contact info)$/i;

// Links to people, posts or searches (mutual connections, followers): never the company
function isNetworkLink(el: Element): boolean {
  const link = el.closest('a');
  const href = link?.getAttribute('href') || '';
  const text = (link || el).textContent || '';
  return (
    /\/search\/|\/in\/|facetNetwork|followers|\/overlay\//.test(href) ||
    /mutual|connections?\b|followers?\b/i.test(text)
  );
}

// Company name and page from a link to /company/...: logo alt text, label or first text line
function companyFromLink(link: Element): { name: string; linkedinUrl?: string } | null {
  const href = link.getAttribute('href') || '';
  const match = href.match(/\/company\/([^/?#]+)/);
  const linkedinUrl = match ? `https://www.linkedin.com/company/${match[1]}/` : undefined;

  const logoAlt = link.querySelector('img')?.getAttribute('alt')?.replace(/\s*logo$/i, '').trim();
  const label = link.getAttribute('aria-label')?.replace(/^(current company|company)\s*:?\s*/i, '').trim();
  const firstLine = (link as HTMLElement).innerText
    ?.split('\n')
    .map((line) => line.split('·')[0].trim())
    .find(Boolean);
  const name = [logoAlt, label, firstLine].find((text) => text && text.length > 1 && text.length < 120);

  return name ? { name, linkedinUrl } : null;
}

// Top card of the redesigned profile: name (h2), headline, current company,
// location (last paragraph before "Contact info")
function scrapePersonTopCard(): {
  name: string;
  headline: string;
  company: string;
  companyLinkedInUrl?: string;
  location: string;
  imageUrl: string;
} | null {
  const card = findPersonTopCard();
  const nameElement = card?.querySelector('h2');
  if (!card || !nameElement) return null;

  const followsName = (el: Element) =>
    !!(nameElement.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
  const paragraphs = Array.from(card.querySelectorAll('p')).filter(
    (p) => followsName(p) && !isNetworkLink(p) && !p.querySelector('a[href*="/company/"]')
  );
  const lines = paragraphs
    .map((p) => p.textContent?.trim().replace(/\s+/g, ' ') || '')
    .filter((text) => text && text !== '·' && !NOT_A_HEADLINE.test(text));
  const headline = lines[0] || '';

  let location = '';
  const contactLink = card.querySelector('a[href*="/overlay/contact-info/"]');
  if (contactLink) {
    // Skip the paragraph that wraps the "Contact info" link itself
    const beforeContact = paragraphs.filter(
      (p) =>
        !p.contains(contactLink) &&
        !!(p.compareDocumentPosition(contactLink) & Node.DOCUMENT_POSITION_FOLLOWING)
    );
    location = beforeContact
      .map((p) => p.textContent?.trim().replace(/\s+/g, ' ') || '')
      .filter((text) => text && text !== '·' && text !== headline && !NOT_A_HEADLINE.test(text))
      .pop() || '';
  }

  // Current company: a link to its company page in the top card. A bare
  // <strong> is only trusted when it is not part of a mutual-connections line.
  const companyLink = Array.from(card.querySelectorAll('a[href*="/company/"]')).find(
    (link) => !isNetworkLink(link)
  );
  const linked = companyLink ? companyFromLink(companyLink) : null;
  const strong = Array.from(card.querySelectorAll('strong')).find(
    (el) => followsName(el) && !isNetworkLink(el) && !/mutual|connection/i.test(el.parentElement?.textContent || '')
  );

  const image = Array.from(card.querySelectorAll('img')).find((img) =>
    img.src.includes('profile-displayphoto')
  );

  return {
    name: nameElement.textContent?.trim() || '',
    headline,
    company: linked?.name || strong?.textContent?.trim() || '',
    companyLinkedInUrl: linked?.linkedinUrl,
    location,
    imageUrl: image?.src || '',
  };
}

// First company in the Experience section, which LinkedIn lists newest first
function scrapeCompanyFromExperience(): { name: string; linkedinUrl?: string } | null {
  const anchor = document.getElementById('experience');
  const section =
    anchor?.closest('section') ||
    Array.from(document.querySelectorAll('main section')).find((el) =>
      /^experience$/i.test(el.querySelector('h2')?.textContent?.trim() || '')
    );
  const link = section?.querySelector('a[href*="/company/"]');
  return link ? companyFromLink(link) : null;
}

// Scrape person profile data from LinkedIn page
export function scrapePersonProfile(): LinkedInProfileData | null {
  try {
    const linkedinUrl = getCanonicalUrl('person');
    const topCard = scrapePersonTopCard();

    // Get name - LinkedIn uses h1 for the profile name with various class combinations
    // Try multiple selectors as LinkedIn frequently changes their DOM
    const nameElement =
      document.querySelector('h1.text-heading-xlarge') ||  // Old format
      document.querySelector('h1.inline.t-24') ||          // New format (2024+)
      document.querySelector('h1.t-24.v-align-middle') ||  // Another variant
      document.querySelector('.pv-top-card h1') ||         // Fallback: h1 in top card
      document.querySelector('h1[class*="break-words"]');  // Generic fallback
    
    const fullName = nameElement?.textContent?.trim() || topCard?.name || '';
    if (!fullName) {
      console.warn('Could not find name element - tried multiple selectors');
      return null;
    }

    console.log('Scraped name:', fullName);
    // Without credentials, pronouns or emoji: "Derek Toups, AICP" -> Derek / Toups
    const nameParts = splitPersonName(fullName);

    // Get headline/title - div with text-body-medium class that has job title
    // Use data-generated-suggestion-target attribute as it's more reliable
    const headlineElement =
      document.querySelector('div[data-generated-suggestion-target]') ||
      document.querySelector('div.text-body-medium.break-words');
    const oldHeadline = headlineElement?.textContent?.trim() || '';
    const headline = (!NOT_A_HEADLINE.test(oldHeadline) && oldHeadline) || topCard?.headline || '';
    console.log('Scraped headline:', headline);

    // Get current company info
    // Prefer sources that link to the company page: they give the exact
    // company and its LinkedIn URL, which is how Twenty matches it
    const oldLayout = scrapeCurrentCompanyFromProfile();
    const experience = scrapeCompanyFromExperience();
    const linkedSources = [
      topCard?.companyLinkedInUrl ? { name: topCard.company, linkedinUrl: topCard.companyLinkedInUrl } : null,
      oldLayout?.linkedinUrl ? oldLayout : null,
      experience?.linkedinUrl ? experience : null,
    ];
    const companyData =
      linkedSources.find((source) => source?.name) ||
      (oldLayout?.name ? oldLayout : null) ||
      (topCard?.company ? { name: topCard.company } : null) ||
      experience;
    const currentCompany = companyData?.name || extractCompanyFromHeadline(headline);
    console.log('Scraped company data:', companyData);
    console.log('Current company:', currentCompany);

    // Get profile image - try to get high quality version
    // Top card first: the old fallbacks can match photos in the "More profiles" sidebar
    const profileImageUrl = topCard?.imageUrl || scrapeProfileImage();

    // Get location - span with location info
    const locationElement =
      document.querySelector('span.text-body-small.inline.t-black--light.break-words') ||
      document.querySelector('.text-body-small.inline.t-black--light.break-words') ||
      document.querySelector('.pv-top-card--list-bullet li:last-child');
    const location = locationElement?.textContent?.trim() || topCard?.location || '';
    console.log('Scraped location:', location);
    
    const result = {
      type: 'person' as const,
      linkedinUrl,
      firstName: nameParts.firstName,
      lastName: nameParts.lastName,
      headline,
      currentCompany,
      currentCompanyLinkedInUrl: companyData && 'linkedinUrl' in companyData ? companyData.linkedinUrl : undefined,
      profileImageUrl: profileImageUrl || undefined,
      location: location || undefined,
    };
    
    console.log('Scraped profile data:', {
      fullName,
      firstName: result.firstName,
      lastName: result.lastName,
      headline: result.headline,
    });
    
    return result;
  } catch (error) {
    console.error('Error scraping person profile:', error);
    return null;
  }
}

// Scrape profile image
function scrapeProfileImage(): string {
  // Try multiple selectors - LinkedIn changes DOM frequently
  const selectors = [
    '.pv-top-card-profile-picture__container img',  // New format with button wrapper
    '.pv-top-card-profile-picture__image',          // Old format
    'img.profile-photo-edit__preview',
    '.pv-top-card__photo img',
    'button[aria-label*="image"] img',              // Button with image label
    '.EntityPhoto-circle-9 img',                    // Entity photo class
    'img[title]',                                   // Fallback: img with title (usually name)
  ];
  
  for (const selector of selectors) {
    const img = document.querySelector(selector) as HTMLImageElement;
    if (img?.src && !img.src.includes('ghost') && img.src.includes('profile')) {
      // Use the URL as-is - LinkedIn URLs have signed params that break if modified
      console.log('Scraped profile image:', img.src);
      return img.src;
    }
  }
  
  return '';
}

// Scrape company info from current profile page
function scrapeCurrentCompanyFromProfile(): { name: string; linkedinUrl?: string; logoUrl?: string } | null {
  try {
    // Best method: Find button with aria-label containing "Entreprise actuelle" or "Current company"
    // This button contains company name, logo, and links to company page
    const companyButton = 
      document.querySelector('button[aria-label*="Entreprise actuelle"]') ||
      document.querySelector('button[aria-label*="Current company"]') ||
      document.querySelector('button[aria-label*="Empresa actual"]') ||  // Spanish
      document.querySelector('button[aria-label*="Aktuelles Unternehmen"]');  // German
    
    if (companyButton) {
      // Extract company name from aria-label (format: "Entreprise actuelle: CompanyName. ...")
      const ariaLabel = companyButton.getAttribute('aria-label') || '';
      const nameMatch = ariaLabel.match(/:\s*([^.]+)/);
      const name = nameMatch ? nameMatch[1].trim() : '';
      
      // Get company logo URL
      const logoImg = companyButton.querySelector('img');
      const logoUrl = logoImg?.src || undefined;
      
      // Try to get company LinkedIn URL from nearby link or page navigation
      // The button itself doesn't have the URL, but we can try to find it elsewhere
      let linkedinUrl: string | undefined;
      
      if (name) {
        console.log('Found company from button:', { name, logoUrl });
        return { name, linkedinUrl, logoUrl };
      }
    }
    
    // Fallback: Try to find company link in the experience section or top card
    const companyLink = 
      document.querySelector('.pv-text-details__right-panel-item-text a[href*="/company/"]') ||
      document.querySelector('a[data-field="experience_company_logo"]') ||
      document.querySelector('.experience-item a[href*="/company/"]');
    
    if (companyLink) {
      const href = companyLink.getAttribute('href') || '';
      const match = href.match(/\/company\/([^/?]+)/);
      const linkedinUrl = match ? `https://www.linkedin.com/company/${match[1]}/` : undefined;
      
      const name = companyLink.textContent?.trim() || 
        companyLink.closest('.pv-text-details__right-panel-item-text')?.textContent?.trim() ||
        '';
      
      if (name) {
        return { name, linkedinUrl };
      }
    }
    
    // Last fallback: just get company name without URL
    const companyElement = 
      document.querySelector('.pv-text-details__right-panel-item-text') ||
      document.querySelector('[aria-label*="Current company"]');
    
    if (companyElement) {
      return { name: companyElement.textContent?.trim() || '' };
    }
    
    return null;
  } catch (error) {
    console.error('Error scraping company from profile:', error);
    return null;
  }
}

// Scrape company page data from LinkedIn
export function scrapeCompanyPage(): LinkedInCompanyData | null {
  try {
    const linkedinUrl = getCanonicalUrl('company');
    
    // Company name
    // Redesigned page: the first h2 in main, in a card whose paragraphs read
    // "Industry · Location · 29M followers · 10K+ employees"
    const topCardHeading = document.querySelector('main h2');
    const nameElement =
      document.querySelector('h1.org-top-card-summary__title') ||
      document.querySelector('h1[title]') ||
      topCardHeading;

    if (!nameElement) {
      console.warn('Could not find company name element');
      return null;
    }

    const name = nameElement.textContent?.trim() || '';

    const topCard = nameElement === topCardHeading ? findCompanyTopCard(topCardHeading) : null;
    const topCardTexts = topCard ? getParagraphTexts(topCard) : [];

    // Industry
    const industryElement = document.querySelector('.org-top-card-summary-info-list__info-item');
    const industry = industryElement?.textContent?.trim() || topCardTexts[0] || '';

    // Employee count
    const employeeElements = document.querySelectorAll('.org-top-card-summary-info-list__info-item');
    let employeeCount = '';
    employeeElements.forEach((el) => {
      const text = el.textContent || '';
      if (text.includes('employees') || text.includes('employee')) {
        employeeCount = text.trim();
      }
    });
    if (!employeeCount) {
      employeeCount = topCardTexts.find((text) => /employees?\b/i.test(text)) || '';
    }
    
    // Website - look in the about section or sidebar
    const websiteElement = 
      document.querySelector('a[data-control-name="top_card_link_website"]') ||
      document.querySelector('.link-without-visited-state.org-top-card-primary-actions__action');
    const website = websiteElement?.getAttribute('href') || '';
    
    // Logo
    const logoElement = document.querySelector('.org-top-card-primary-content__logo');
    const logoUrl =
      logoElement?.getAttribute('src') ||
      topCard?.querySelector<HTMLImageElement>('img[src*="company-logo"]')?.src ||
      '';
    
    // Description/tagline
    const descElement = document.querySelector('.org-top-card-summary__tagline');
    const description = descElement?.textContent?.trim() || '';
    
    return {
      type: 'company',
      linkedinUrl,
      name,
      website: website || undefined,
      industry: industry || undefined,
      employeeCount: employeeCount || undefined,
      logoUrl: logoUrl || undefined,
      description: description || undefined,
    };
  } catch (error) {
    console.error('Error scraping company page:', error);
    return null;
  }
}

// The redesigned company top card: the closest ancestor of the name that also
// holds the info paragraphs (industry, location, followers, employees)
function findCompanyTopCard(heading: Element): Element | null {
  let el = heading.parentElement;
  while (el && el.tagName !== 'MAIN') {
    if (getParagraphTexts(el).some((text) => /followers?\b|employees?\b/i.test(text))) {
      return el;
    }
    el = el.parentElement;
  }
  return null;
}

// Main scraper function that detects page type and scrapes accordingly
export function scrapeCurrentPage(): LinkedInData | null {
  const pageType = getLinkedInPageType(window.location.href);
  
  if (pageType === 'person') {
    return scrapePersonProfile();
  }
  
  if (pageType === 'company') {
    return scrapeCompanyPage();
  }
  
  return null;
}

// Try to extract company name from headline like "Software Engineer at Google"
function extractCompanyFromHeadline(headline: string): string {
  // Match various patterns: "at Company", "chez Company" (French), "@ Company", "for Company"
  const patterns = [
    /\bat\s+(.+?)(?:\s*\||$)/i,           // English: "at Company"
    /\bchez\s+(.+?)(?:\s*\||$)/i,         // French: "chez Company"
    /\bbei\s+(.+?)(?:\s*\||$)/i,          // German: "bei Company"
    /\b@\s*(.+?)(?:\s*\||$)/i,            // Symbol: "@ Company" or "@Company"
    /\bfor\s+(.+?)(?:\s*\||$)/i,          // English: "for Company"
    /\bà\s+(.+?)(?:\s*\||$)/i,            // French: "à Company"
    /\ben\s+(.+?)(?:\s*\||$)/i,           // Spanish: "en Company"
  ];
  
  for (const pattern of patterns) {
    const match = headline.match(pattern);
    if (match) {
      const company = match[1].trim();
      console.log('Extracted company from headline:', company, 'using pattern:', pattern);
      return company;
    }
  }
  
  return '';
}

