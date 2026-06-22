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
    
    await page.type('#usernameInput', 'A');
    await page.type('#roomInput', 'roomMinimal');
    await page.type('#passwordInput', 'p1234');
    await page.click('#enterBtn');
    await new Promise(r => setTimeout(r, 10000));
    
    const info = await page.evaluate(() => ({
        chatActive: document.getElementById('chatScreen').classList.contains('active'),
        audit: [...document.querySelectorAll('.audit-entry')].map(e => e.textContent.trim()),
        connStatus: document.getElementById('connStatus')?.textContent.trim(),
    }));
    console.log('Info:', JSON.stringify(info, null, 2));
    
    await browser.close();
})().catch(err => console.error(err.message));
