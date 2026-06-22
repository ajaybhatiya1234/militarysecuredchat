const puppeteer = require('puppeteer');

(async () => {
    const browser = await puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
    const page = await browser.newPage();
    page.on('console', msg => console.log(`[${msg.type()}]`, msg.text()));
    page.on('pageerror', err => console.log('[ERR]', err.message));
    
    await page.goto('http://localhost:8765/');
    await page.waitForSelector('#usernameInput');
    
    // Set values via type
    await page.type('#usernameInput', 'A');
    await page.type('#roomInput', 'r');
    await page.type('#passwordInput', 'p1234');
    
    console.log('Clicking button');
    await page.click('#enterBtn');
    
    // Wait for chat screen
    try {
        await page.waitForSelector('#chatScreen.active', { timeout: 30000 });
        console.log('Chat screen active');
    } catch (e) {
        console.log('Chat screen NOT active, checking state...');
        const state = await page.evaluate(() => ({
            warnings: [...document.querySelectorAll('.audit-entry')].map(e => e.textContent.trim()),
            connStatus: document.getElementById('connStatus')?.textContent,
            myRole: document.getElementById('myRole')?.textContent,
        }));
        console.log('State:', JSON.stringify(state, null, 2));
    }
    
    await browser.close();
})().catch(err => console.error('ERROR:', err.message));
