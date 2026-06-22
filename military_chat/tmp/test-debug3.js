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
    
    // Capture ALL form events
    await page.evaluate(() => {
        const form = document.getElementById('loginForm');
        form.addEventListener('submit', e => console.log('FORM SUBMITTED, default prevented:', e.defaultPrevented), true);
        document.getElementById('enterBtn').addEventListener('click', e => {
            console.log('BUTTON CLICKED, type:', e.target.type);
        }, true);
        // Override submit to log
        const orig = HTMLFormElement.prototype.submit;
        HTMLFormElement.prototype.submit = function() {
            console.log('FORM.SUBMIT() CALLED');
            return orig.apply(this, arguments);
        };
    });
    
    await page.type('#usernameInput', 'A');
    await page.type('#roomInput', 'roomX2');
    await page.type('#passwordInput', 'p1234');
    
    console.log('--- about to click button ---');
    await page.click('#enterBtn');
    
    await new Promise(r => setTimeout(r, 8000));
    
    const info = await page.evaluate(() => {
        return {
            chatActive: document.getElementById('chatScreen').classList.contains('active'),
            loginDisplay: document.getElementById('loginScreen').style.display,
            audit: [...document.querySelectorAll('.audit-entry')].map(e => e.textContent.trim()),
            toasts: [...document.querySelectorAll('.toast')].map(e => e.textContent),
        };
    });
    console.log('Info:', JSON.stringify(info, null, 2));
    
    await browser.close();
})().catch(err => console.error(err.message));
