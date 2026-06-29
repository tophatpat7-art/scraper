const { chromium } = require('playwright-extra');
const stealth = require('puppeteer-extra-plugin-stealth')();

// Inject stealth configurations to strip automation fingerprints
chromium.use(stealth);

// Helper function to extract emails and phone numbers from any text or object string
function extractContactInfo(text, sourceContext = 'General') {
  if (!text) return;
  
  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  const phoneRegex = /(?:\+381|\b0)[1-6][0-9](?:\s|-|\/)*[0-9]{3}(?:\s|-)*[0-9]{3,4}\b/g;

  const emails = text.match(emailRegex) || [];
  const phones = text.match(phoneRegex) || [];

  const uniqueEmails = [...new Set(emails)];
  const uniquePhones = [...new Set(phones)];

  if (uniqueEmails.length > 0 || uniquePhones.length > 0) {
    console.log(`\n🔍 [Extracted Contacts from ${sourceContext}]:`);
    if (uniqueEmails.length > 0) console.log('   📧 Emails:', uniqueEmails);
    if (uniquePhones.length > 0) console.log('   📞 Phones:', uniquePhones);
  }
}

// Hardened logic to aggressively pierce and trigger accordion layout panels
async function openTabsAndExtractText(targetPageOrFrame, contextName) {
  // 🔍 EARLY VERIFICATION: Check if the business is Deleted ("Брисан")
  const baselineText = await targetPageOrFrame.innerText('body').catch(() => '');
  const isDeleted = baselineText.includes('Статус\tБрисан') || baselineText.includes('Статус Брисан');

  if (isDeleted) {
    // Throw a specific error phrase so the root execution loop can catch and redirect control flow
    throw new Error('SKIP_DELETED_BUSINESS');
  }

  // Define target keywords to match against elements
  const targetSections = ["Пословни подаци", "Подаци о адресама", "Контакт подаци"];
  const contexts = [targetPageOrFrame, ...targetPageOrFrame.frames()];

  // --- STEP 1: DEEP-INTERACTION VIA NATIVE JS & PLAYWRIGHT COMBINED ---
  for (const ctx of contexts) {
    try {
      for (const sectionName of targetSections) {
        // FIXED: Narrowed selectors to completely bypass layout wrappers / parent containers
        const sectionLocator = ctx.locator([
          `button:has-text("${sectionName}")`,
          `a:has-text("${sectionName}")`,
          `span:has-text("${sectionName}")`,
          `h4:has-text("${sectionName}")`,
          `[role="button"]:has-text("${sectionName}")`,
          `.panel-heading:has-text("${sectionName}")`,
          `div.nav-link:has-text("${sectionName}")`,
          `div.tab:has-text("${sectionName}")`
        ].join(', '));

        const matchesCount = await sectionLocator.count();
        
        for (let i = 0; i < matchesCount; i++) {
          const currentElement = sectionLocator.nth(i);
          
          if (await currentElement.isVisible()) {
            await currentElement.scrollIntoViewIfNeeded().catch(() => {});
            
            // Tier 1: Try Playwright's natural trusted click first (FIXED: removed force: true to avoid coordinate misclicks)
            await currentElement.click({ timeout: 2000 }).catch(() => {});
            
            // Tier 2: Force a native browser DOM click directly on the element (bypasses click visibility masks)
            await currentElement.evaluate((node) => {
              if (node && typeof node.click === 'function') {
                node.click();
              }
            }).catch(() => {});

            // Tier 3: Dispatch manual mouse progression events directly into the DOM node
            await currentElement.evaluate((node) => {
              if (node) {
                ['mousedown', 'mouseup', 'click'].forEach(eventType => {
                  node.dispatchEvent(new MouseEvent(eventType, {
                    bubbles: true,
                    cancelable: true,
                    view: window
                  }));
                });
              }
            }).catch(() => {});

            await targetPageOrFrame.waitForTimeout(300); // Small breathing window per tab click
          }
        }
      }
    } catch (e) {
      // Quietly ignore individual frame parsing errors
    }
  }

  // Final layout settle delay so asynchronous dropdown contents fully drop down
  await targetPageOrFrame.waitForTimeout(2000);

  // --- STEP 2: GATHER RAW TEXT FROM THE FULLY RENDERED DOM ---
  let comprehensivePageText = '';
  const frames = targetPageOrFrame.frames();
  
  for (const frame of frames) {
    try {
      const textContent = await frame.evaluate(() => {
        // Broad targets looking for typical containers used in accordion structures
        const container = document.querySelector('.card-body, #prikazPodataka, #main-content, .panel-body, .accordion-body, .collapse.in');
        return container ? container.innerText : (document.body ? document.body.innerText : '');
      });
      if (textContent) comprehensivePageText += `\n` + textContent;
    } catch (e) {}
  }

  if (!comprehensivePageText.trim()) {
    comprehensivePageText = await targetPageOrFrame.innerText('body').catch(() => '');
  }

  // --- STEP 3: CONSOLE CLEANUP HELD SEPARATELY FOR READABILITY ---
  let filteredOutputText = comprehensivePageText;

  const keyword = "РЕГИСТАР ПРЕДУЗЕТНИКА";
  if (filteredOutputText.includes(keyword)) {
    filteredOutputText = filteredOutputText.substring(filteredOutputText.indexOf(keyword));
  }
  if (filteredOutputText.includes("protected by reCAPTCHA")) {
    filteredOutputText = filteredOutputText.split("protected by reCAPTCHA")[0];
  }

  const trailingTabsBrake = ["Пословође", "Прокуристи", "Издвојена места", "Забележбе", "Обавештења", "Одлуке регистратора"];
  for (const tabName of trailingTabsBrake) {
    if (filteredOutputText.includes(tabName)) {
      filteredOutputText = filteredOutputText.split(tabName)[0];
      break;
    }
  }

  console.log(`📋 === [EXTRACTED DATA BLOCK - ${contextName}] ===`);
  console.log(filteredOutputText.trim());
  console.log(`=== [END DATA BLOCK] ===\n`);

  // Run matching against the total comprehensive string chunk so regex misses nothing
  extractContactInfo(comprehensivePageText, contextName);
}

async function runAprScraper() {
  console.log('🚀 Launching Undetected Browser instance...');
  
  const browser = await chromium.launch({ 
    headless: false,
    args: [
      '--disable-blink-features=AutomationControlled',
      '--no-sandbox'
    ]
  });

  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 }
  });

  const page = await context.newPage();

  // 📡 NETWORK LAYER INTERCEPTOR
  page.on('response', async (response) => {
    const url = response.url();
    if (url.includes('Search') || url.includes('search') || response.request().resourceType() === 'fetch') {
      try {
        const contentType = response.headers()['content-type'] || '';
        if (contentType.includes('application/json')) {
          const rawJson = await response.json();
          extractContactInfo(JSON.stringify(rawJson), 'Network Interceptor Packet');
        }
      } catch (err) {
        // Suppress errors
      }
    }
  });

  try {
    console.log('🌐 Loading target portal: https://apr.gov.rs');
    await page.goto('https://pretraga.apr.gov.rs/search', {
      waitUntil: 'domcontentloaded',
      timeout: 45000
    });

    await page.waitForTimeout(3000);

    console.log('✏️ Locating input box and entering search query...');
    const inputSelector = 'input[type="text"], input[name*="Name"], #txtNaziv, .form-control';
    await page.waitForSelector(inputSelector, { state: 'visible' });
    const searchInput = page.locator(inputSelector).first();
    
    await searchInput.click();
    await searchInput.type('milan', { delay: 150 });
    console.log('✅ Typed: "milan"');

    console.log('🔽 Running deep extraction script for the status dropdown...');
    await page.evaluate(() => {
      const selects = Array.from(document.querySelectorAll('select'));
      const statusSelect = selects.find(s => {
        const text = s.textContent || '';
        return text.includes('Изаберите status') || text.includes('Изаберите статус') || s.id.toLowerCase().includes('status') || s.name.toLowerCase().includes('status');
      });

      if (statusSelect) {
        const targetOption = Array.from(statusSelect.options).find(opt => {
          const val = opt.text ? opt.text.trim() : '';
          return val === 'Активан' || val.toLowerCase().includes('aktiv');
        });

        if (targetOption) {
          statusSelect.value = targetOption.value;
          statusSelect.dispatchEvent(new Event('change', { bubbles: true }));
          statusSelect.dispatchEvent(new Event('input', { bubbles: true }));
          statusSelect.focus();
          if (typeof statusSelect.blur === 'function') statusSelect.blur();
        }
      }
    });
    
    await page.waitForTimeout(1000);
    console.log('✅ Status updated.');

    console.log('⏳ Holding session open for bot evaluation / manual validation steps...');
    await page.waitForTimeout(4000); 

    console.log('🖱️ Clicking the search button to initiate database call...');
    const buttonSelector = 'button[type="submit"], input[type="submit"], button:has-text("Претражи"), .btn-search';
    const searchButton = page.locator(buttonSelector).first();
    await searchButton.click();

    console.log('📥 Waiting 15 seconds to receive and process streaming payloads...');
    await page.waitForTimeout(15000);

    console.log('📋 Isolating primary company rows inside results layout grid...');
    const companyRowsSelector = 'table tbody tr td:first-child, .grid-row td:first-child, table tbody tr .company-link, tr[role="row"] td:first-child';
    
    await page.waitForSelector(companyRowsSelector, { state: 'visible', timeout: 5000 }).catch(() => {
      console.log('⚠️ Primary table data rows not resolved.');
    });

    const totalRows = await page.locator(companyRowsSelector).count();
    console.log(`📊 Verified distinct company rows to process: ${totalRows}`);

    for (let i = 0; i < totalRows; i++) {
      console.log(`\n--------------------------------------------------`);
      console.log(`🔗 Processing company profile index [${i + 1} / ${totalRows}]...`);
      console.log(`--------------------------------------------------`);

      try {
        const currentTargetCell = page.locator(companyRowsSelector).nth(i);
        
        const linkInsideCell = currentTargetCell.locator('a, button').first();
        const elementToClick = (await linkInsideCell.count() > 0) ? linkInsideCell : currentTargetCell;

        await elementToClick.scrollIntoViewIfNeeded();

        const oldUrl = page.url();

        const profileTabPromise = context.waitForEvent('page', { timeout: 3500 }).catch(() => null);
        await elementToClick.click({ force: true });
        
        const profileTab = await profileTabPromise;

        if (profileTab) {
          console.log('📂 Profile opened in a new tab.');
          await profileTab.waitForLoadState('domcontentloaded').catch(() => {});
          await profileTab.waitForTimeout(2000); 

          try {
            await openTabsAndExtractText(profileTab, `New Tab Profile [Row ${i + 1}]`);
          } catch (err) {
            if (err.message === 'SKIP_DELETED_BUSINESS') {
              console.log(`⏩ Business status is "Brisan". Closing tab and skipping entry.`);
            } else {
              throw err;
            }
          } finally {
            await profileTab.close();
          }

        } else {
          console.log('🔄 Checking for in-tab navigation or layout replacement...');
          await page.waitForTimeout(2500); 

          if (page.url() !== oldUrl) {
            console.log('📥 Same-tab navigation detected. Processing content fields...');
            
            try {
              await openTabsAndExtractText(page, `Same-Tab Profile [Row ${i + 1}]`);
            } catch (err) {
              if (err.message === 'SKIP_DELETED_BUSINESS') {
                console.log(`⏩ Business status is "Brisan". Skipping entry and returning to menu.`);
              } else {
                throw err;
              }
            }

            console.log('🔙 Returning to primary search results list...');
            await page.goBack({ waitUntil: 'domcontentloaded' });
            await page.waitForTimeout(3000);
          } else {
            console.log('🕵️ URL didn\'t change. Checking if page text expanded inline...');
            try {
              await openTabsAndExtractText(page, `Inline Layout Profile [Row ${i + 1}]`);
            } catch (err) {
              if (err.message === 'SKIP_DELETED_BUSINESS') {
                console.log(`⏩ Business status is "Brisan". Skipping entry.`);
              } else {
                throw err;
              }
            }
          }
        }
      } catch (rowError) {
        console.log(`❌ Skipped row index position ${i + 1}:`, rowError.message);
      }

      await page.waitForTimeout(2500);
    }

  } catch (error) {
    console.error('❌ Pipeline broke:', error);
  } finally {
    console.log('🛑 Shutting down browser session.');
    await browser.close();
  }
}

runAprScraper();