const puppeteer = require('puppeteer');

(async () => {
    const browser = await puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
    const page = await browser.newPage();
    page.on('pageerror', e => console.log('[ERR]', e.message));
    page.on('console', m => console.log(`[${m.type()}]`, m.text()));
    
    await page.goto('http://localhost:8765/');
    await page.waitForSelector('#usernameInput');
    
    // Check if submit listener is attached
    const hasSubmitListener = await page.evaluate(() => {
        // Try to use getEventListeners (only in devtools, not in page)
        // Just check if submit handler exists via a workaround
        const form = document.getElementById('loginForm');
        // Override submit handler to log
        const origSubmit = form.onsubmit;
        console.log('form.onsubmit:', typeof origSubmit);
        
        // Listen for ANY submit event
        form.addEventListener('submit', e => {
            console.log('CAPTURE: submit, listeners count unknown, default prevented so far:', e.defaultPrevented);
        }, true);
        
        return 'added capture listener';
    });
    console.log('hasSubmitListener:', hasSubmitListener);
    
    await page.type('#usernameInput', 'A');
    await page.type('#roomInput', 'roomX3');
    await page.type('#passwordInput', 'p1234');
    await page.click('#enterBtn');
    
    await new Promise(r => setTimeout(r, 5000));
    
    const info = await page.evaluate(() => ({
        chatActive: document.getElementById('chatScreen').classList.contains('active'),
        audit: [...document.querySelectorAll('.audit-entry')].map(e => e.textContent.trim()),
        networkReady: typeof window.Peer !== 'undefined',
    }));
    console.log('Info:', JSON.stringify(info, null, 2));
    
    await browser.close();
})().catch(err => console.error(err.message));
