const puppeteer = require('puppeteer');

(async () => {
    const browser = await puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
    const page = await browser.newPage();
    page.on('pageerror', e => console.log('[ERR]', e.message, e.stack));
    page.on('console', m => console.log(`[${m.type()}]`, m.text()));
    page.on('crash', () => console.log('[CRASH]'));
    
    await page.goto('http://localhost:8765/');
    await page.evaluateOnNewDocument(() => {
        window.addEventListener('error', e => console.log('GLOBAL ERR:', e.message));
        window.addEventListener('unhandledrejection', e => console.log('UNHANDLED:', String(e.reason)));
    });
    await page.waitForSelector('#usernameInput');
    
    // Patch console early
    await page.evaluate(() => {
        const o = console.error;
        console.error = (...a) => { o.apply(console, a); window.__errs = (window.__errs||[]).concat([a.join(' ')]); };
    });
    
    await page.type('#usernameInput', 'A');
    await page.type('#roomInput', 'roomX1');
    await page.type('#passwordInput', 'p1234');
    await page.click('#enterBtn');
    
    await new Promise(r => setTimeout(r, 15000));
    
    const info = await page.evaluate(() => {
        return {
            errs: window.__errs || [],
            chatActive: document.getElementById('chatScreen').classList.contains('active'),
            loginDisplay: document.getElementById('loginScreen').style.display,
            connStatus: document.getElementById('connStatus')?.textContent.trim(),
            toasts: [...document.querySelectorAll('.toast')].map(e => e.textContent),
            audit: [...document.querySelectorAll('.audit-entry')].map(e => e.textContent.trim()),
        };
    });
    console.log('Info:', JSON.stringify(info, null, 2));
    
    await browser.close();
})().catch(err => console.error(err.message));
