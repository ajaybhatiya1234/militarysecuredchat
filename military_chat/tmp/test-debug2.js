const puppeteer = require('puppeteer');

(async () => {
    const browser = await puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
    const page = await browser.newPage();
    page.on('console', msg => console.log(`[${msg.type()}]`, msg.text()));
    page.on('pageerror', err => console.log('[ERR]', err.message));
    page.on('requestfailed', req => console.log('[REQ FAILED]', req.url(), req.failure()?.errorText));
    
    await page.goto('http://localhost:8765/');
    await page.waitForSelector('#usernameInput');
    
    // Patch console.log to capture everything
    await page.evaluate(() => {
        const orig = console.log;
        window.__logs = [];
        console.log = (...args) => {
            window.__logs.push(args.join(' '));
            orig.apply(console, args);
        };
        window.addEventListener('error', e => console.log('WINDOW ERROR:', e.message));
        window.addEventListener('unhandledrejection', e => console.log('UNHANDLED:', e.reason));
    });
    
    await page.type('#usernameInput', 'Alice');
    await page.type('#roomInput', 'roomABC');
    await page.type('#passwordInput', 'p1234');
    await page.click('#enterBtn');
    
    // Wait long enough
    await new Promise(r => setTimeout(r, 10000));
    
    const info = await page.evaluate(() => {
        return {
            logs: window.__logs || [],
            toasts: [...document.querySelectorAll('.toast')].map(e => e.textContent),
            audit: [...document.querySelectorAll('.audit-entry')].map(e => e.textContent.trim()),
            chatActive: document.getElementById('chatScreen').classList.contains('active'),
            loginDisplay: document.getElementById('loginScreen').style.display,
            connStatus: document.getElementById('connStatus')?.textContent.trim(),
            peerId: document.getElementById('myPeerId')?.textContent.trim(),
            role: document.getElementById('myRole')?.textContent.trim(),
        };
    });
    console.log('Info:', JSON.stringify(info, null, 2));
    
    await browser.close();
})().catch(err => console.error('ERROR:', err.message));
